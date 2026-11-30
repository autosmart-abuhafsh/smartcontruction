import crypto from 'node:crypto';
import type { RealPaymentStatus, UserRole } from '../src/types/smartbuild';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = (process.env.SESSION_SECRET || '').trim();
  return configured.length >= 16 ? configured : EPHEMERAL_SESSION_SECRET;
}

export interface AuthenticatedSessionUser {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  issuedAt: number;
  expiresAt: number;
}

export function sanitizeText(value: unknown, maxLength = 240): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function maskIdentifier(value: string): string {
  const clean = (value || '').trim();
  if (!clean) return 'NOT_CONFIGURED';
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 2)}${'*'.repeat(Math.max(2, clean.length - 4))}${clean.slice(-2)}`;
}

/**
 * Issues a signed HMAC-SHA256 Bearer session token held in client memory.
 */
export function signSessionToken(payload: {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
}): string {
  const now = Date.now();
  const body: AuthenticatedSessionUser = {
    userId: sanitizeText(payload.userId, 64),
    name: sanitizeText(payload.name, 120),
    email: sanitizeText(payload.email, 160),
    role: payload.role,
    issuedAt: now,
    expiresAt: now + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encodedBody = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedBody)
    .digest('base64url');
  return `${encodedBody}.${signature}`;
}

export function verifySessionToken(authHeader?: string | null): AuthenticatedSessionUser | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedBody, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedBody)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedBody, 'base64url').toString('utf8')
    ) as AuthenticatedSessionUser;
    if (!parsed || !parsed.userId || !parsed.role) return null;
    if (Date.now() > parsed.expiresAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Official Midtrans Webhook Signature Verification:
 * signature_key = SHA512(order_id + status_code + gross_amount + ServerKey)
 * Supports optional MIDTRANS_SIGNATURE_SECRET_KEY if merchant uses a separate notification secret.
 */
export function computeMidtransSignature(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  secretKey: string
): string {
  return crypto
    .createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${secretKey}`)
    .digest('hex');
}

export function verifyMidtransWebhookSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey: string;
  serverKey: string;
  signatureSecretKey?: string;
}): boolean {
  const { orderId, statusCode, grossAmount, signatureKey, serverKey, signatureSecretKey } = params;
  if (!orderId || !statusCode || !grossAmount || !signatureKey) {
    return false;
  }

  const candidateSecrets = [serverKey, signatureSecretKey]
    .map((s) => (s || '').trim())
    .filter((s, idx, arr) => s.length > 0 && arr.indexOf(s) === idx);

  if (candidateSecrets.length === 0) {
    return false;
  }

  const providedNormalized = signatureKey.trim().toLowerCase();
  const providedBuf = Buffer.from(providedNormalized, 'utf8');

  for (const secret of candidateSecrets) {
    const expected = computeMidtransSignature(orderId, statusCode, grossAmount, secret);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      providedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Maps all 9 Midtrans transaction_status values to SmartBuild's authoritative RealPaymentStatus.
 * Note: PAID (settlement/capture accept) strictly represents payment gateway confirmation,
 * NEVER automatic Escrow Custody confirmation.
 */
export function mapMidtransStatusToPaymentStatus(
  transactionStatus: string,
  fraudStatus?: string
): RealPaymentStatus {
  const tx = (transactionStatus || '').trim().toLowerCase();
  const fraud = (fraudStatus || 'accept').trim().toLowerCase();

  switch (tx) {
    case 'settlement':
      return 'PAID';
    case 'capture':
      if (fraud === 'accept') return 'PAID';
      if (fraud === 'challenge') return 'PENDING';
      return 'FAILED';
    case 'pending':
      return 'PENDING';
    case 'expire':
      return 'EXPIRED';
    case 'deny':
    case 'cancel':
    case 'failure':
      return 'FAILED';
    case 'refund':
    case 'partial_refund':
      return 'REFUNDED';
    default:
      return 'PENDING';
  }
}

export function parseMidtransGrossAmount(rawAmount: string | number): number {
  const numeric = typeof rawAmount === 'number' ? rawAmount : Number(String(rawAmount).trim());
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.round(numeric);
}

/**
 * Validates that contractor beneficiary bank details are complete and never belong to the depositor.
 */
export function validateBeneficiaryProfile(params: {
  beneficiaryUserId?: string;
  beneficiaryBankName?: string;
  beneficiaryAccountNumber?: string;
  beneficiaryAccountHolder?: string;
  depositorUserId?: string;
  depositorAccountNumber?: string;
}): { valid: boolean; reason?: string } {
  const bankName = sanitizeText(params.beneficiaryBankName, 80);
  const accNumber = sanitizeText(params.beneficiaryAccountNumber, 40).replace(/\s+/g, '');
  const accHolder = sanitizeText(params.beneficiaryAccountHolder, 120);

  if (!bankName || !accNumber || !accHolder) {
    return {
      valid: false,
      reason:
        'Profil rekening penerima kontraktor belum lengkap (bank, nomor rekening, dan atas nama wajib diisi di profil kontraktor terverifikasi).',
    };
  }
  if (!/^\d{6,24}$/.test(accNumber)) {
    return {
      valid: false,
      reason: 'Format nomor rekening penerima kontraktor tidak valid (harus 6–24 digit angka).',
    };
  }
  if (
    params.depositorUserId &&
    params.beneficiaryUserId &&
    params.depositorUserId === params.beneficiaryUserId
  ) {
    return {
      valid: false,
      reason: 'Penerima pencairan tidak boleh sama dengan akun penyetor dana (depositor).',
    };
  }
  const cleanDepositorAcc = sanitizeText(params.depositorAccountNumber, 40).replace(/\s+/g, '');
  if (cleanDepositorAcc && cleanDepositorAcc === accNumber) {
    return {
      valid: false,
      reason: 'Nomor rekening penerima pencairan tidak boleh sama dengan rekening penyetor dana.',
    };
  }
  return { valid: true };
}

// Simple in-memory sliding-window rate limiter per IP / key
const rateLimitBuckets = new Map<string, number[]>();

export function checkRateLimit(
  key: string,
  maxRequests = 40,
  windowMs = 60_000
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const now = Date.now();
  const windowStart = now - windowMs;
  const existing = (rateLimitBuckets.get(key) || []).filter((ts) => ts > windowStart);

  if (existing.length >= maxRequests) {
    const oldest = existing[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitBuckets.set(key, existing);
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  existing.push(now);
  rateLimitBuckets.set(key, existing);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.length),
    retryAfterSeconds: 0,
  };
}
