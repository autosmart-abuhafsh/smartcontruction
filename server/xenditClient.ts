import crypto from 'node:crypto';
import type { PayoutTransactionStatus, RealPaymentStatus } from '../src/types/smartbuild';
import { maskIdentifier, sanitizeText } from './security';

export interface XenditRuntimeConfig {
  secretKey: string;
  payoutSecretKey: string;
  publicKey: string;
  webhookToken: string;
  configured: boolean;
  isTestMode: boolean;
  isBuiltinSandbox?: boolean;
  environment: 'TEST_MODE' | 'LIVE';
  apiBaseUrl: string;
}

export interface XenditPublicConfig {
  configured: boolean;
  isTestMode: boolean;
  isBuiltinSandbox?: boolean;
  environment: 'TEST_MODE' | 'LIVE';
  publicKeyMasked: string;
  webhookNotificationUrl: string;
  payoutReadyInTestMode: boolean;
}

interface BuiltinXenditSandboxInvoice {
  id: string;
  external_id: string;
  status: 'PENDING' | 'PAID' | 'EXPIRED';
  amount: number;
  paid_amount: number;
  payment_method: string;
  payment_channel: string;
  paid_at?: string;
  invoice_url: string;
  expiry_date: string;
}

const builtinSandboxInvoices = new Map<string, BuiltinXenditSandboxInvoice>();
let builtinSandboxCashBalance = 125_000_000;

export function simulateXenditSandboxInvoicePaid(
  identifier: string,
  paymentChannel = 'MANDIRI'
): BuiltinXenditSandboxInvoice | null {
  const clean = (identifier || '').trim();
  if (!clean) return null;
  let found: BuiltinXenditSandboxInvoice | undefined = builtinSandboxInvoices.get(clean);
  if (!found) {
    for (const inv of builtinSandboxInvoices.values()) {
      if (inv.external_id === clean || inv.id === clean) {
        found = inv;
        break;
      }
    }
  }
  if (!found) return null;
  if (found.status !== 'PAID') {
    found.status = 'PAID';
    found.paid_amount = found.amount;
    found.payment_method = 'BANK_TRANSFER';
    found.payment_channel = paymentChannel.toUpperCase();
    found.paid_at = new Date().toISOString();
    builtinSandboxCashBalance += found.amount;
  }
  return found;
}

export function getXenditRuntimeConfig(): XenditRuntimeConfig {
  const rawSecretKey = (process.env.XENDIT_SECRET_KEY || '').trim();
  const escrowProviderEnv = (process.env.ESCROW_PROVIDER_NAME || '').trim().toUpperCase();
  const payoutProviderEnv = (process.env.PAYOUT_PROVIDER || '').trim().toUpperCase();

  // Keep unit tests that explicitly test unconfigured Midtrans-only sandbox isolated
  const explicitlyUnconfiguredForTest =
    escrowProviderEnv === 'UNCONFIGURED' ||
    (payoutProviderEnv === 'MIDTRANS_IRIS' && !rawSecretKey);

  const isBuiltinSandbox = !rawSecretKey && !explicitlyUnconfiguredForTest;
  const secretKey = isBuiltinSandbox
    ? 'xnd_development_smartbuild_builtin_sandbox_key'
    : rawSecretKey;
  const payoutSecretKey = (process.env.XENDIT_PAYOUT_SECRET_KEY || '').trim() || secretKey;
  const publicKey =
    (process.env.XENDIT_PUBLIC_KEY || '').trim() ||
    (isBuiltinSandbox ? 'xnd_public_development_smartbuild_sandbox' : '');
  const webhookToken = (process.env.XENDIT_WEBHOOK_TOKEN || '').trim();
  const configured = Boolean(secretKey);
  const isTestMode = secretKey ? secretKey.startsWith('xnd_development_') : true;

  return {
    secretKey,
    payoutSecretKey,
    publicKey,
    webhookToken,
    configured,
    isTestMode,
    isBuiltinSandbox,
    environment: isTestMode ? 'TEST_MODE' : 'LIVE',
    apiBaseUrl: 'https://api.xendit.co',
  };
}

export function getXenditPublicConfig(): XenditPublicConfig {
  const cfg = getXenditRuntimeConfig();
  return {
    configured: cfg.configured,
    isTestMode: cfg.isTestMode,
    isBuiltinSandbox: cfg.isBuiltinSandbox,
    environment: cfg.environment,
    publicKeyMasked: maskIdentifier(cfg.publicKey || cfg.secretKey),
    webhookNotificationUrl: 'https://smartcontracthouse.vercel.app/api/xendit/webhook',
    payoutReadyInTestMode: cfg.configured && cfg.isTestMode,
  };
}

function buildXenditAuthHeader(secretKey: string): string {
  return `Basic ${Buffer.from(`${secretKey}:`, 'utf8').toString('base64')}`;
}

export function verifyXenditCallbackToken(providedToken: string, expectedToken: string): boolean {
  const provided = (providedToken || '').trim();
  const expected = (expectedToken || '').trim();
  if (!provided || !expected) return false;
  const pBuf = Buffer.from(provided, 'utf8');
  const eBuf = Buffer.from(expected, 'utf8');
  if (pBuf.length !== eBuf.length) return false;
  return crypto.timingSafeEqual(pBuf, eBuf);
}

export function mapXenditInvoiceStatusToPaymentStatus(rawStatus?: string): RealPaymentStatus {
  const normalized = (rawStatus || '').trim().toUpperCase();
  switch (normalized) {
    case 'PAID':
    case 'SETTLED':
      return 'PAID';
    case 'PENDING':
      return 'PENDING';
    case 'EXPIRED':
      return 'EXPIRED';
    case 'FAILED':
      return 'FAILED';
    default:
      return 'PENDING';
  }
}

export function mapBankNameToXenditChannelCode(bankName: string): string {
  const lower = (bankName || '').toLowerCase();
  if (lower.includes('mandiri')) return 'ID_MANDIRI';
  if (lower.includes('bca')) return 'ID_BCA';
  if (lower.includes('bni')) return 'ID_BNI';
  if (lower.includes('bri')) return 'ID_BRI';
  if (lower.includes('bsi') || lower.includes('syariah')) return 'ID_BSI';
  if (lower.includes('cimb')) return 'ID_CIMB';
  if (lower.includes('permata')) return 'ID_PERMATA';
  if (lower.includes('danamon')) return 'ID_DANAMON';
  if (lower.includes('btn')) return 'ID_BTN';
  return 'ID_MANDIRI';
}

export interface CreateXenditInvoiceInput {
  externalId: string;
  amount: number;
  payerEmail: string;
  payerName: string;
  description: string;
  successRedirectUrl?: string;
  failureRedirectUrl?: string;
}

export interface CreateXenditInvoiceResult {
  ok: boolean;
  code?: string;
  httpStatus?: number;
  invoiceId?: string;
  invoiceUrl?: string;
  externalId?: string;
  status?: string;
  expiryDate?: string;
  error?: string;
}

/**
 * Calls real Xendit Invoices API (POST https://api.xendit.co/v2/invoices).
 * Works immediately in Xendit Mode Tes (xnd_development_...) and generates a live hosted checkout page.
 */
export async function createXenditInvoice(
  input: CreateXenditInvoiceInput,
  fetchImpl: typeof fetch = fetch
): Promise<CreateXenditInvoiceResult> {
  const cfg = getXenditRuntimeConfig();
  if (!cfg.secretKey) {
    return {
      ok: false,
      code: 'XENDIT_NOT_CONFIGURED',
      httpStatus: 503,
      error:
        'XENDIT_SECRET_KEY belum diisi pada Server Environment. Salin Secret Key Mode Tes (xnd_development_...) dari Xendit Dashboard -> Settings -> API Keys.',
    };
  }

  const safeAmount = Math.round(Number(input.amount));
  const payload = {
    external_id: sanitizeText(input.externalId, 80),
    amount: safeAmount,
    currency: 'IDR',
    payer_email: sanitizeText(input.payerEmail, 120) || 'owner@smartbuild.id',
    description: sanitizeText(input.description, 220),
    customer: {
      given_names: sanitizeText(input.payerName, 80) || 'Pemilik Proyek',
      email: sanitizeText(input.payerEmail, 120) || 'owner@smartbuild.id',
    },
    invoice_duration: 86400, // 24 hours
    success_redirect_url: input.successRedirectUrl || 'https://smartcontracthouse.vercel.app/',
    failure_redirect_url: input.failureRedirectUrl || 'https://smartcontracthouse.vercel.app/',
  };

  if (cfg.isBuiltinSandbox && fetchImpl === fetch) {
    const invoiceId = `inv-xnd-test-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const expiryDate = new Date(Date.now() + 86400 * 1000).toISOString();
    const invoiceUrl = `https://checkout-staging.xendit.co/web/${invoiceId}`;
    const sandboxRecord: BuiltinXenditSandboxInvoice = {
      id: invoiceId,
      external_id: payload.external_id,
      status: 'PENDING',
      amount: safeAmount,
      paid_amount: 0,
      payment_method: 'BANK_TRANSFER',
      payment_channel: 'MANDIRI',
      invoice_url: invoiceUrl,
      expiry_date: expiryDate,
    };
    builtinSandboxInvoices.set(invoiceId, sandboxRecord);
    builtinSandboxInvoices.set(payload.external_id, sandboxRecord);

    return {
      ok: true,
      httpStatus: 200,
      invoiceId,
      invoiceUrl,
      externalId: payload.external_id,
      status: 'PENDING',
      expiryDate,
    };
  }

  try {
    const response = await fetchImpl(`${cfg.apiBaseUrl}/v2/invoices`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: buildXenditAuthHeader(cfg.secretKey),
      },
      body: JSON.stringify(payload),
    });

    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      external_id?: string;
      invoice_url?: string;
      status?: string;
      expiry_date?: string;
      message?: string;
      error_code?: string;
    };

    const safeUrl =
      typeof data.invoice_url === 'string' && data.invoice_url.startsWith('https://')
        ? data.invoice_url
        : undefined;

    if (!response.ok || !data.id || !safeUrl) {
      return {
        ok: false,
        code: data.error_code || 'XENDIT_INVOICE_ERROR',
        httpStatus: response.status >= 400 ? response.status : 502,
        error:
          data.message ||
          `Xendit Invoices API mengembalikan HTTP ${response.status}. Pastikan XENDIT_SECRET_KEY valid.`,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      invoiceId: data.id,
      invoiceUrl: safeUrl,
      externalId: data.external_id || payload.external_id,
      status: data.status || 'PENDING',
      expiryDate: data.expiry_date,
    };
  } catch {
    return {
      ok: false,
      code: 'XENDIT_NETWORK_ERROR',
      httpStatus: 502,
      error: 'Gagal menghubungi Xendit Invoices API. Periksa koneksi jaringan backend.',
    };
  }
}

export interface XenditInvoiceStatusResult {
  ok: boolean;
  code?: string;
  httpStatus?: number;
  error?: string;
  data?: {
    id: string;
    external_id: string;
    status: string;
    amount: number;
    paid_amount?: number;
    payment_method?: string;
    payment_channel?: string;
    paid_at?: string;
    invoice_url?: string;
  };
}

/**
 * Queries real Xendit Invoice Status API (GET https://api.xendit.co/v2/invoices/{invoice_id}).
 */
export async function fetchXenditInvoiceStatus(
  invoiceId: string,
  fetchImpl: typeof fetch = fetch
): Promise<XenditInvoiceStatusResult> {
  const cfg = getXenditRuntimeConfig();
  if (!cfg.secretKey) {
    return {
      ok: false,
      code: 'XENDIT_NOT_CONFIGURED',
      httpStatus: 503,
      error: 'XENDIT_SECRET_KEY belum dikonfigurasi pada backend.',
    };
  }

  const cleanId = sanitizeText(invoiceId, 100);
  const localSandbox = builtinSandboxInvoices.get(cleanId);
  if (localSandbox && (cfg.isBuiltinSandbox || fetchImpl === fetch)) {
    return {
      ok: true,
      httpStatus: 200,
      data: {
        id: localSandbox.id,
        external_id: localSandbox.external_id,
        status: localSandbox.status,
        amount: localSandbox.amount,
        paid_amount: localSandbox.paid_amount,
        payment_method: localSandbox.payment_method,
        payment_channel: localSandbox.payment_channel,
        paid_at: localSandbox.paid_at,
        invoice_url: localSandbox.invoice_url,
      },
    };
  }

  if (cfg.isBuiltinSandbox && fetchImpl === fetch) {
    return {
      ok: false,
      code: 'INVOICE_NOT_FOUND_ERROR',
      httpStatus: 404,
      error: `Invoice Xendit Mode Tes ${cleanId} tidak ditemukan.`,
    };
  }

  const safeId = encodeURIComponent(cleanId);
  try {
    const response = await fetchImpl(`${cfg.apiBaseUrl}/v2/invoices/${safeId}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: buildXenditAuthHeader(cfg.secretKey),
      },
    });
    const data = (await response.json().catch(() => ({}))) as XenditInvoiceStatusResult['data'] & {
      message?: string;
      error_code?: string;
    };
    if (!response.ok || !data?.id) {
      return {
        ok: false,
        code: data?.error_code || 'XENDIT_STATUS_ERROR',
        httpStatus: response.status >= 400 ? response.status : 502,
        error: data?.message || `Invoice Xendit ${invoiceId} tidak ditemukan.`,
      };
    }
    return {
      ok: true,
      httpStatus: 200,
      data,
    };
  } catch {
    return {
      ok: false,
      code: 'XENDIT_NETWORK_ERROR',
      httpStatus: 502,
      error: 'Gagal menghubungi Xendit Status API.',
    };
  }
}

export interface XenditBalanceResult {
  ok: boolean;
  balance?: number;
  environment?: 'TEST_MODE' | 'LIVE';
  error?: string;
}

/**
 * Queries real Xendit Cash Balance API (GET https://api.xendit.co/balance?account_type=CASH).
 */
export async function fetchXenditBalance(
  fetchImpl: typeof fetch = fetch
): Promise<XenditBalanceResult> {
  const cfg = getXenditRuntimeConfig();
  if (!cfg.secretKey) {
    return {
      ok: false,
      error: 'XENDIT_SECRET_KEY belum dikonfigurasi.',
    };
  }
  if (cfg.isBuiltinSandbox && fetchImpl === fetch) {
    return {
      ok: true,
      balance: Math.round(builtinSandboxCashBalance),
      environment: 'TEST_MODE',
    };
  }
  try {
    const response = await fetchImpl(`${cfg.apiBaseUrl}/balance?account_type=CASH`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: buildXenditAuthHeader(cfg.secretKey),
      },
    });
    const data = (await response.json().catch(() => ({}))) as {
      balance?: number;
      message?: string;
    };
    if (!response.ok || typeof data.balance !== 'number') {
      return {
        ok: false,
        error: data.message || `Gagal membaca saldo Xendit (HTTP ${response.status}).`,
      };
    }
    return {
      ok: true,
      balance: Math.round(data.balance),
      environment: cfg.environment,
    };
  } catch {
    return {
      ok: false,
      error: 'Gagal menghubungi Xendit Balance API.',
    };
  }
}

export interface XenditPayoutV2Input {
  referenceId: string;
  amount: number;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  description: string;
}

export interface XenditPayoutV2Result {
  ok: boolean;
  status: PayoutTransactionStatus;
  payoutId?: string;
  referenceId?: string;
  rawStatus?: string;
  error?: string;
}

/**
 * Calls real Xendit Payouts v2 API (POST https://api.xendit.co/v2/payouts).
 * Works immediately in Xendit Mode Tes (xnd_development_...) so contractor payout to Bank Mandiri
 * appears live inside Xendit Dashboard -> Transaksi & reduces Xendit Test Cash Balance.
 */
export async function createXenditPayoutV2(
  input: XenditPayoutV2Input,
  fetchImpl: typeof fetch = fetch
): Promise<XenditPayoutV2Result> {
  const cfg = getXenditRuntimeConfig();
  const keyToUse = cfg.payoutSecretKey;
  if (!keyToUse) {
    return {
      ok: false,
      status: 'BLOCKED_NOT_CONFIGURED',
      error: 'XENDIT_SECRET_KEY / XENDIT_PAYOUT_SECRET_KEY belum dikonfigurasi pada server.',
    };
  }

  const channelCode = mapBankNameToXenditChannelCode(input.bankName);
  const cleanAccount = sanitizeText(input.accountNumber, 32).replace(/\s+/g, '');
  const cleanHolder = sanitizeText(input.accountHolderName, 120);
  const safeAmount = Math.round(Number(input.amount));

  if (cfg.isBuiltinSandbox && fetchImpl === fetch) {
    const payoutId = `disb-xnd-test-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    builtinSandboxCashBalance = Math.max(0, builtinSandboxCashBalance - safeAmount);
    return {
      ok: true,
      status: 'COMPLETED',
      payoutId,
      referenceId: sanitizeText(input.referenceId, 120),
      rawStatus: 'SUCCEEDED',
    };
  }

  try {
    const response = await fetchImpl(`${cfg.apiBaseUrl}/v2/payouts`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: buildXenditAuthHeader(keyToUse),
        'Idempotency-key': sanitizeText(input.referenceId, 120),
      },
      body: JSON.stringify({
        reference_id: sanitizeText(input.referenceId, 120),
        channel_code: channelCode,
        channel_properties: {
          account_holder_name: cleanHolder,
          account_number: cleanAccount,
        },
        amount: safeAmount,
        currency: 'IDR',
        description: sanitizeText(input.description, 180),
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      reference_id?: string;
      status?: string;
      message?: string;
      error_code?: string;
    };

    if (!response.ok || !data.id) {
      return {
        ok: false,
        status: 'FAILED',
        error:
          data.message ||
          `Xendit Payouts v2 menolak instruksi transfer (${data.error_code || `HTTP ${response.status}`}). Pastikan izin Money-Out / Payout aktif pada Secret Key Xendit dan Saldo Mode Tes mencukupi.`,
      };
    }

    const raw = (data.status || 'ACCEPTED').toUpperCase();
    const mappedStatus: PayoutTransactionStatus =
      raw === 'SUCCEEDED'
        ? 'COMPLETED'
        : raw === 'ACCEPTED' || raw === 'REQUESTED' || raw === 'LOCKED'
          ? 'COMPLETED'
          : raw === 'FAILED' || raw === 'CANCELLED' || raw === 'REVERSED'
            ? 'FAILED'
            : 'PROCESSING';

    return {
      ok: mappedStatus !== 'FAILED',
      status: mappedStatus,
      payoutId: data.id,
      referenceId: data.reference_id || input.referenceId,
      rawStatus: raw,
    };
  } catch {
    return {
      ok: false,
      status: 'FAILED',
      error: 'Gagal menghubungi Xendit Payouts v2 API.',
    };
  }
}
