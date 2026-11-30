import type { UserRole } from '../src/types/smartbuild';
import { getEscrowCustodyAdapter } from './escrowAdapter';
import { globalFinancialLedger, FinancialLedgerEngine } from './ledgerStore';
import { getMidtransPublicConfig } from './midtransClient';
import { getPayoutRuntimeConfig } from './payoutAdapter';
import { fetchXenditBalance, getXenditPublicConfig } from './xenditClient';
import {
  checkRateLimit,
  sanitizeText,
  signSessionToken,
  verifySessionToken,
} from './security';

export interface GenericHttpRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  ip?: string;
}

export interface GenericHttpResponse {
  status: number;
  body: Record<string, unknown>;
}

function getHeader(req: GenericHttpRequest, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(req.headers || {})) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    }
  }
  return '';
}

function getClientKey(req: GenericHttpRequest): string {
  const fwd = getHeader(req, 'x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.ip || 'local';
}

function parseBody(body: unknown): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      return JSON.parse(body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (typeof body === 'object') {
    return body as Record<string, unknown>;
  }
  return {};
}

const VALID_ROLES: UserRole[] = ['super_admin', 'client', 'contractor', 'verifikator'];

export async function handleCreateSession(
  req: GenericHttpRequest
): Promise<GenericHttpResponse> {
  if ((req.method || 'POST').toUpperCase() !== 'POST') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }
  const rl = checkRateLimit(`session:${getClientKey(req)}`, 60, 60_000);
  if (!rl.allowed) {
    return { status: 429, body: { ok: false, error: 'Too many requests. Please retry shortly.' } };
  }

  const body = parseBody(req.body);
  const userId = sanitizeText(body.userId, 64);
  const name = sanitizeText(body.name, 120);
  const email = sanitizeText(body.email, 160);
  const role = sanitizeText(body.role, 32) as UserRole;

  if (!userId || !name || !email || !VALID_ROLES.includes(role)) {
    return {
      status: 400,
      body: { ok: false, error: 'Data sesi pengguna tidak valid.' },
    };
  }

  const token = signSessionToken({ userId, name, email, role });
  return {
    status: 200,
    body: {
      ok: true,
      token,
      user: { userId, name, email, role },
    },
  };
}

export async function handleGetPaymentConfig(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger
): Promise<GenericHttpResponse> {
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const midtrans = getMidtransPublicConfig();
  const xendit = getXenditPublicConfig();
  const escrow = getEscrowCustodyAdapter().getInfo();
  const payout = getPayoutRuntimeConfig();

  return {
    status: 200,
    body: {
      ok: true,
      recommendedGateway: xendit.configured ? 'XENDIT' : midtrans.configured ? 'MIDTRANS' : 'XENDIT',
      xendit,
      midtrans,
      escrow: {
        providerName: escrow.providerName,
        providerStatus: escrow.providerStatus,
        enabled: escrow.enabled,
        custodyHolderLabel: escrow.custodyHolderLabel,
        notice: escrow.notice,
      },
      payout: {
        provider: payout.provider,
        enabled: payout.enabled,
        sandboxMode: payout.sandboxMode,
        keyCollisionDetected: payout.keyCollisionWithMidtransServerKey,
      },
      providerConfig: ledger.getProviderConfig(),
    },
  };
}

export async function handleGetFinancialLedger(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger
): Promise<GenericHttpResponse> {
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const user = verifySessionToken(getHeader(req, 'authorization'));
  if (!user) {
    return {
      status: 401,
      body: { ok: false, error: 'Autentikasi sesi diperlukan untuk mengakses ledger keuangan.' },
    };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const fullState = ledger.getLedgerState();

  // Role-based scoping: non-admin users still see project payment & escrow state relevant to contracts,
  // while raw webhook events and system audit details are restricted to super_admin.
  const isAdmin = user.role === 'super_admin';

  return {
    status: 200,
    body: {
      ok: true,
      ledger: {
        ...fullState,
        webhook_events: isAdmin ? fullState.webhook_events : [],
      },
    },
  };
}

export async function handleCreateMidtransTransaction(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger,
  fetchImpl: typeof fetch = fetch
): Promise<GenericHttpResponse> {
  if ((req.method || 'POST').toUpperCase() !== 'POST') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const rl = checkRateLimit(`create-tx:${getClientKey(req)}`, 20, 60_000);
  if (!rl.allowed) {
    return {
      status: 429,
      body: {
        ok: false,
        error: `Terlalu banyak permintaan pembayaran. Coba lagi dalam ${rl.retryAfterSeconds} detik.`,
      },
    };
  }

  const actor = verifySessionToken(getHeader(req, 'authorization'));
  if (!actor) {
    return {
      status: 401,
      body: { ok: false, error: 'Sesi login tidak valid. Silakan login ulang.' },
    };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const body = parseBody(req.body);

  const result = await ledger.createMidtransOrder(
    actor,
    {
      projectId: String(body.projectId || ''),
      projectName: String(body.projectName || ''),
      contractId: String(body.contractId || ''),
      contractNumber: body.contractNumber ? String(body.contractNumber) : undefined,
      contractTotalValue: Number(body.contractTotalValue || 0),
      milestoneId: body.milestoneId ? String(body.milestoneId) : undefined,
      milestonePercentage: body.milestonePercentage ? Number(body.milestonePercentage) : undefined,
      requestedAmount:
        body.requestedAmount !== undefined ? Number(body.requestedAmount) : undefined,
      payerPhone: body.payerPhone ? String(body.payerPhone) : undefined,
      beneficiaryUserId: body.beneficiaryUserId ? String(body.beneficiaryUserId) : undefined,
      beneficiaryName: body.beneficiaryName ? String(body.beneficiaryName) : undefined,
      enabledPayments: Array.isArray(body.enabledPayments)
        ? body.enabledPayments.map(String)
        : undefined,
      idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
    },
    fetchImpl
  );

  return {
    status: result.httpStatus,
    body: {
      ok: result.ok,
      code: result.code,
      error: result.error,
      orderId: result.transaction?.orderId,
      snapToken: result.snapToken,
      redirectUrl: result.redirectUrl,
      transaction: result.transaction,
    },
  };
}

export async function handleMidtransNotification(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger,
  options?: { skipRemoteStatusRecheck?: boolean; fetchImpl?: typeof fetch }
): Promise<GenericHttpResponse> {
  if ((req.method || 'POST').toUpperCase() !== 'POST') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const rl = checkRateLimit(`midtrans-webhook:${getClientKey(req)}`, 120, 60_000);
  if (!rl.allowed) {
    return { status: 429, body: { ok: false, error: 'Rate limit exceeded' } };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const body = parseBody(req.body);

  const result = await ledger.processMidtransWebhook(
    {
      order_id: body.order_id ? String(body.order_id) : undefined,
      status_code: body.status_code ? String(body.status_code) : undefined,
      gross_amount: body.gross_amount ? String(body.gross_amount) : undefined,
      signature_key: body.signature_key ? String(body.signature_key) : undefined,
      merchant_id: body.merchant_id ? String(body.merchant_id) : undefined,
      transaction_id: body.transaction_id ? String(body.transaction_id) : undefined,
      transaction_status: body.transaction_status ? String(body.transaction_status) : undefined,
      fraud_status: body.fraud_status ? String(body.fraud_status) : undefined,
      payment_type: body.payment_type ? String(body.payment_type) : undefined,
      settlement_time: body.settlement_time ? String(body.settlement_time) : undefined,
      transaction_time: body.transaction_time ? String(body.transaction_time) : undefined,
    },
    options
  );

  return {
    status: result.httpStatus,
    body: {
      ok: result.ok,
      result: result.result,
      reason: result.reason,
      orderId: result.transaction?.orderId,
      paymentStatus: result.transaction?.paymentStatus,
      custodyStatus: result.transaction?.custodyStatus,
    },
  };
}

export async function handleMidtransStatus(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger,
  fetchImpl: typeof fetch = fetch
): Promise<GenericHttpResponse> {
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const actor = verifySessionToken(getHeader(req, 'authorization'));
  if (!actor) {
    return { status: 401, body: { ok: false, error: 'Autentikasi diperlukan.' } };
  }

  const rawOrderId = req.query?.orderId || req.query?.order_id;
  const orderId = Array.isArray(rawOrderId) ? String(rawOrderId[0] || '') : String(rawOrderId || '');
  if (!orderId.trim()) {
    return { status: 400, body: { ok: false, error: 'Parameter orderId wajib diisi.' } };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const result = await ledger.refreshOrderStatusFromMidtrans(orderId, fetchImpl);
  return {
    status: result.httpStatus,
    body: {
      ok: result.ok,
      error: result.error,
      midtransRawStatus: result.midtransRawStatus,
      transaction: result.transaction,
    },
  };
}

export async function handleEscrowReleaseRequest(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger
): Promise<GenericHttpResponse> {
  if ((req.method || 'POST').toUpperCase() !== 'POST') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const rl = checkRateLimit(`release-req:${getClientKey(req)}`, 30, 60_000);
  if (!rl.allowed) {
    return { status: 429, body: { ok: false, error: 'Rate limit exceeded' } };
  }

  const actor = verifySessionToken(getHeader(req, 'authorization'));
  if (!actor) {
    return { status: 401, body: { ok: false, error: 'Autentikasi diperlukan.' } };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const body = parseBody(req.body);

  const result = await ledger.createMilestoneReleaseRequest(actor, {
    projectId: String(body.projectId || ''),
    projectName: String(body.projectName || ''),
    contractId: String(body.contractId || ''),
    contractTotalValue: Number(body.contractTotalValue || 0),
    milestoneId: String(body.milestoneId || ''),
    milestoneName: String(body.milestoneName || ''),
    milestonePercentage: Number(body.milestonePercentage || 0),
    allMilestonesTotalPercentage:
      body.allMilestonesTotalPercentage !== undefined
        ? Number(body.allMilestonesTotalPercentage)
        : undefined,
    progressPercentage: Number(body.progressPercentage || 0),
    verifierApproved: Boolean(body.verifierApproved),
    verifierName: body.verifierName ? String(body.verifierName) : undefined,
    ownerApproved: Boolean(body.ownerApproved),
    ownerName: body.ownerName ? String(body.ownerName) : undefined,
    hasActiveDispute: Boolean(body.hasActiveDispute),
    contractorUserId: String(body.contractorUserId || ''),
    contractorName: String(body.contractorName || ''),
    beneficiaryBankName: String(body.beneficiaryBankName || ''),
    beneficiaryAccountNumber: String(body.beneficiaryAccountNumber || ''),
    beneficiaryAccountHolder: String(body.beneficiaryAccountHolder || ''),
    depositorUserId: body.depositorUserId ? String(body.depositorUserId) : undefined,
    depositorAccountNumber: body.depositorAccountNumber
      ? String(body.depositorAccountNumber)
      : undefined,
    retentionPercentage:
      body.retentionPercentage !== undefined ? Number(body.retentionPercentage) : undefined,
  });

  return {
    status: result.httpStatus,
    body: {
      ok: result.ok,
      code: result.code,
      error: result.error,
      releaseRequest: result.releaseRequest,
    },
  };
}

export async function handleEscrowPayout(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger,
  fetchImpl: typeof fetch = fetch
): Promise<GenericHttpResponse> {
  if ((req.method || 'POST').toUpperCase() !== 'POST') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const rl = checkRateLimit(`payout:${getClientKey(req)}`, 15, 60_000);
  if (!rl.allowed) {
    return { status: 429, body: { ok: false, error: 'Rate limit exceeded' } };
  }

  const actor = verifySessionToken(getHeader(req, 'authorization'));
  if (!actor) {
    return { status: 401, body: { ok: false, error: 'Autentikasi diperlukan.' } };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const body = parseBody(req.body);

  const result = await ledger.executePayoutForRelease(
    actor,
    {
      releaseRequestId: String(body.releaseRequestId || ''),
      depositorUserId: body.depositorUserId ? String(body.depositorUserId) : undefined,
      depositorAccountNumber: body.depositorAccountNumber
        ? String(body.depositorAccountNumber)
        : undefined,
    },
    fetchImpl
  );

  return {
    status: result.httpStatus,
    body: {
      ok: result.ok,
      code: result.code,
      error: result.error,
      payout: result.payout,
    },
  };
}

export async function handleCreateXenditInvoice(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger,
  fetchImpl: typeof fetch = fetch
): Promise<GenericHttpResponse> {
  if ((req.method || 'POST').toUpperCase() !== 'POST') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const rl = checkRateLimit(`xendit-create:${getClientKey(req)}`, 20, 60_000);
  if (!rl.allowed) {
    return {
      status: 429,
      body: {
        ok: false,
        error: `Terlalu banyak permintaan pembayaran Xendit. Coba lagi dalam ${rl.retryAfterSeconds} detik.`,
      },
    };
  }

  const actor = verifySessionToken(getHeader(req, 'authorization'));
  if (!actor) {
    return { status: 401, body: { ok: false, error: 'Sesi login tidak valid.' } };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const body = parseBody(req.body);

  const result = await ledger.createXenditInvoiceOrder(
    actor,
    {
      projectId: String(body.projectId || ''),
      projectName: String(body.projectName || ''),
      contractId: String(body.contractId || ''),
      contractNumber: body.contractNumber ? String(body.contractNumber) : undefined,
      contractTotalValue: Number(body.contractTotalValue || 0),
      milestoneId: body.milestoneId ? String(body.milestoneId) : undefined,
      milestonePercentage: body.milestonePercentage ? Number(body.milestonePercentage) : undefined,
      requestedAmount:
        body.requestedAmount !== undefined ? Number(body.requestedAmount) : undefined,
      beneficiaryUserId: body.beneficiaryUserId ? String(body.beneficiaryUserId) : undefined,
      beneficiaryName: body.beneficiaryName ? String(body.beneficiaryName) : undefined,
      idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
      successRedirectUrl: body.successRedirectUrl ? String(body.successRedirectUrl) : undefined,
    },
    fetchImpl
  );

  return {
    status: result.httpStatus,
    body: {
      ok: result.ok,
      code: result.code,
      error: result.error,
      orderId: result.transaction?.orderId,
      invoiceId: result.invoiceId,
      invoiceUrl: result.invoiceUrl,
      transaction: result.transaction,
    },
  };
}

export async function handleXenditWebhook(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger
): Promise<GenericHttpResponse> {
  if ((req.method || 'POST').toUpperCase() !== 'POST') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const rl = checkRateLimit(`xendit-webhook:${getClientKey(req)}`, 120, 60_000);
  if (!rl.allowed) {
    return { status: 429, body: { ok: false, error: 'Rate limit exceeded' } };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const body = parseBody(req.body);
  const callbackToken = getHeader(req, 'x-callback-token');

  const result = await ledger.processXenditWebhook(
    {
      id: body.id ? String(body.id) : undefined,
      external_id: body.external_id ? String(body.external_id) : undefined,
      status: body.status ? String(body.status) : undefined,
      amount: body.amount !== undefined ? Number(body.amount) : undefined,
      paid_amount: body.paid_amount !== undefined ? Number(body.paid_amount) : undefined,
      payment_method: body.payment_method ? String(body.payment_method) : undefined,
      payment_channel: body.payment_channel ? String(body.payment_channel) : undefined,
      paid_at: body.paid_at ? String(body.paid_at) : undefined,
    },
    callbackToken
  );

  return {
    status: result.httpStatus,
    body: {
      ok: result.ok,
      result: result.result,
      reason: result.reason,
      orderId: result.transaction?.orderId,
      paymentStatus: result.transaction?.paymentStatus,
      custodyStatus: result.transaction?.custodyStatus,
    },
  };
}

export async function handleXenditStatus(
  req: GenericHttpRequest,
  ledger: FinancialLedgerEngine = globalFinancialLedger,
  fetchImpl: typeof fetch = fetch
): Promise<GenericHttpResponse> {
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const actor = verifySessionToken(getHeader(req, 'authorization'));
  if (!actor) {
    return { status: 401, body: { ok: false, error: 'Autentikasi diperlukan.' } };
  }

  const rawOrderId = req.query?.orderId || req.query?.invoiceId;
  const orderId = Array.isArray(rawOrderId) ? String(rawOrderId[0] || '') : String(rawOrderId || '');
  if (!orderId.trim()) {
    return { status: 400, body: { ok: false, error: 'Parameter orderId wajib diisi.' } };
  }

  await ledger.hydrateFromAppsScriptOnce();
  const result = await ledger.refreshOrderStatusFromXendit(orderId, fetchImpl);
  return {
    status: result.httpStatus,
    body: {
      ok: result.ok,
      error: result.error,
      xenditRawStatus: result.xenditRawStatus,
      transaction: result.transaction,
    },
  };
}

export async function handleXenditBalance(
  req: GenericHttpRequest,
  fetchImpl: typeof fetch = fetch
): Promise<GenericHttpResponse> {
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    return { status: 405, body: { ok: false, error: 'Method Not Allowed' } };
  }

  const actor = verifySessionToken(getHeader(req, 'authorization'));
  if (!actor) {
    return { status: 401, body: { ok: false, error: 'Autentikasi diperlukan.' } };
  }

  const bal = await fetchXenditBalance(fetchImpl);
  return {
    status: bal.ok ? 200 : 503,
    body: {
      ok: bal.ok,
      balance: bal.balance ?? 0,
      environment: bal.environment || 'TEST_MODE',
      error: bal.error,
    },
  };
}
