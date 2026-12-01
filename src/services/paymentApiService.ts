import type {
  EscrowReleaseRequestRecord,
  PaymentTransactionRecord,
  PayoutTransactionRecord,
  ServerFinancialLedgerState,
  User,
} from '../types/smartbuild';

export interface PaymentRuntimeConfigResponse {
  ok: boolean;
  recommendedGateway?: 'XENDIT' | 'MIDTRANS';
  xendit?: {
    configured: boolean;
    isTestMode: boolean;
    environment: 'TEST_MODE' | 'LIVE_MODE';
    publicKeyMasked?: string;
    webhookNotificationUrl: string;
    payoutReadyInTestMode?: boolean;
  };
  midtrans: {
    configured: boolean;
    isProduction: boolean;
    environment: 'SANDBOX' | 'PRODUCTION';
    clientKey: string;
    snapJsUrl: string;
    merchantIdMasked: string;
    webhookNotificationUrl: string;
  };
  escrow: {
    providerName: string;
    providerStatus: 'ESCROW_PROVIDER_NOT_CONFIGURED' | 'SANDBOX_CONNECTED' | 'PRODUCTION_CONNECTED';
    enabled: boolean;
    custodyHolderLabel: string;
    notice: string;
  };
  payout: {
    provider: string;
    enabled: boolean;
    sandboxMode: boolean;
    keyCollisionDetected: boolean;
  };
}

// Held strictly in JS memory — NEVER persisted to localStorage or sessionStorage
let inMemoryBearerToken = '';
let inMemoryUserId = '';

export function clearPaymentSessionToken(): void {
  inMemoryBearerToken = '';
  inMemoryUserId = '';
}

export async function ensurePaymentSession(user: User | null): Promise<string> {
  if (!user) {
    clearPaymentSessionToken();
    return '';
  }
  if (inMemoryBearerToken && inMemoryUserId === user.id) {
    return inMemoryBearerToken;
  }
  try {
    const res = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; token?: string };
    if (res.ok && json.ok && json.token) {
      inMemoryBearerToken = json.token;
      inMemoryUserId = user.id;
      return json.token;
    }
  } catch {
    // Backend unavailable
  }
  return '';
}

export async function fetchPaymentRuntimeConfig(): Promise<PaymentRuntimeConfigResponse | null> {
  try {
    const res = await fetch('/api/payments/config', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as PaymentRuntimeConfigResponse;
    return json.ok ? json : null;
  } catch {
    return null;
  }
}

export async function fetchServerFinancialLedger(
  user: User | null
): Promise<ServerFinancialLedgerState | null> {
  const token = await ensurePaymentSession(user);
  if (!token) return null;
  try {
    const res = await fetch('/api/payments/ledger', {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { ok?: boolean; ledger?: ServerFinancialLedgerState };
    return json.ok && json.ledger ? json.ledger : null;
  } catch {
    return null;
  }
}

export async function createMidtransSnapOrderApi(
  user: User,
  payload: {
    projectId: string;
    projectName: string;
    contractId: string;
    contractNumber?: string;
    contractTotalValue: number;
    milestoneId?: string;
    milestonePercentage?: number;
    requestedAmount?: number;
    payerPhone?: string;
    beneficiaryUserId?: string;
    beneficiaryName?: string;
    enabledPayments?: string[];
  }
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  orderId?: string;
  snapToken?: string;
  redirectUrl?: string;
  transaction?: PaymentTransactionRecord;
}> {
  const token = await ensurePaymentSession(user);
  if (!token) {
    return {
      ok: false,
      code: 'SESSION_UNAVAILABLE',
      error: 'Sesi backend tidak tersedia. Muat ulang halaman dan coba lagi.',
    };
  }
  try {
    const res = await fetch('/api/midtrans/create-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      error?: string;
      orderId?: string;
      snapToken?: string;
      redirectUrl?: string;
      transaction?: PaymentTransactionRecord;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      code: json.code,
      error: json.error,
      orderId: json.orderId,
      snapToken: json.snapToken,
      redirectUrl: json.redirectUrl,
      transaction: json.transaction,
    };
  } catch {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Gagal terhubung ke endpoint backend /api/midtrans/create-transaction.',
    };
  }
}

export async function checkMidtransOrderStatusApi(
  user: User,
  orderId: string
): Promise<{
  ok: boolean;
  error?: string;
  midtransRawStatus?: string;
  transaction?: PaymentTransactionRecord;
}> {
  const token = await ensurePaymentSession(user);
  if (!token) {
    return { ok: false, error: 'Sesi backend tidak tersedia.' };
  }
  try {
    const res = await fetch(`/api/midtrans/status?orderId=${encodeURIComponent(orderId)}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      midtransRawStatus?: string;
      transaction?: PaymentTransactionRecord;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      error: json.error,
      midtransRawStatus: json.midtransRawStatus,
      transaction: json.transaction,
    };
  } catch {
    return { ok: false, error: 'Gagal memeriksa status transaksi dari server.' };
  }
}

export async function createMilestoneReleaseRequestApi(
  user: User,
  payload: {
    projectId: string;
    projectName: string;
    contractId: string;
    contractTotalValue: number;
    milestoneId: string;
    milestoneName: string;
    milestonePercentage: number;
    allMilestonesTotalPercentage: number;
    progressPercentage: number;
    verifierApproved: boolean;
    verifierName?: string;
    ownerApproved: boolean;
    ownerName?: string;
    hasActiveDispute: boolean;
    contractorUserId: string;
    contractorName: string;
    beneficiaryBankName: string;
    beneficiaryAccountNumber: string;
    beneficiaryAccountHolder: string;
    depositorUserId?: string;
    depositorAccountNumber?: string;
    retentionPercentage?: number;
  }
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  releaseRequest?: EscrowReleaseRequestRecord;
}> {
  const token = await ensurePaymentSession(user);
  if (!token) {
    return { ok: false, error: 'Sesi backend tidak tersedia.' };
  }
  try {
    const res = await fetch('/api/escrow/release-request', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      error?: string;
      releaseRequest?: EscrowReleaseRequestRecord;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      code: json.code,
      error: json.error,
      releaseRequest: json.releaseRequest,
    };
  } catch {
    return { ok: false, error: 'Gagal menghubungi endpoint /api/escrow/release-request.' };
  }
}

export async function executeContractorPayoutApi(
  user: User,
  payload: {
    releaseRequestId: string;
    depositorUserId?: string;
    depositorAccountNumber?: string;
  }
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  payout?: PayoutTransactionRecord;
}> {
  const token = await ensurePaymentSession(user);
  if (!token) {
    return { ok: false, error: 'Sesi backend tidak tersedia.' };
  }
  try {
    const res = await fetch('/api/escrow/payout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      error?: string;
      payout?: PayoutTransactionRecord;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      code: json.code,
      error: json.error,
      payout: json.payout,
    };
  } catch {
    return { ok: false, error: 'Gagal menghubungi endpoint /api/escrow/payout.' };
  }
}

export async function createXenditInvoiceApi(
  user: User,
  payload: {
    projectId: string;
    projectName: string;
    contractId: string;
    contractNumber?: string;
    contractTotalValue: number;
    milestoneId?: string;
    milestonePercentage?: number;
    requestedAmount?: number;
    beneficiaryUserId?: string;
    beneficiaryName?: string;
    successRedirectUrl?: string;
  }
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  orderId?: string;
  invoiceId?: string;
  invoiceUrl?: string;
  transaction?: PaymentTransactionRecord;
}> {
  const token = await ensurePaymentSession(user);
  if (!token) {
    return {
      ok: false,
      code: 'SESSION_UNAVAILABLE',
      error: 'Sesi backend tidak tersedia. Muat ulang halaman dan coba lagi.',
    };
  }
  try {
    const res = await fetch('/api/xendit/create-invoice', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      error?: string;
      orderId?: string;
      invoiceId?: string;
      invoiceUrl?: string;
      transaction?: PaymentTransactionRecord;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      code: json.code,
      error: json.error,
      orderId: json.orderId,
      invoiceId: json.invoiceId,
      invoiceUrl: json.invoiceUrl,
      transaction: json.transaction,
    };
  } catch {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Gagal terhubung ke endpoint backend /api/xendit/create-invoice.',
    };
  }
}

export async function checkXenditOrderStatusApi(
  user: User,
  orderId: string
): Promise<{
  ok: boolean;
  error?: string;
  xenditRawStatus?: string;
  transaction?: PaymentTransactionRecord;
}> {
  const token = await ensurePaymentSession(user);
  if (!token) {
    return { ok: false, error: 'Sesi backend tidak tersedia.' };
  }
  try {
    const res = await fetch(`/api/xendit/status?orderId=${encodeURIComponent(orderId)}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      xenditRawStatus?: string;
      transaction?: PaymentTransactionRecord;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      error: json.error,
      xenditRawStatus: json.xenditRawStatus,
      transaction: json.transaction,
    };
  } catch {
    return { ok: false, error: 'Gagal memeriksa status invoice Xendit dari server.' };
  }
}

export async function simulateXenditPaymentApi(
  user: User,
  payload: {
    orderId: string;
    paymentChannel?: string;
  }
): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  transaction?: PaymentTransactionRecord;
}> {
  const token = await ensurePaymentSession(user);
  try {
    const res = await fetch('/api/xendit/simulate-payment', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      error?: string;
      transaction?: PaymentTransactionRecord;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      code: json.code,
      error: json.error,
      transaction: json.transaction,
    };
  } catch {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: 'Gagal menghubungi endpoint /api/xendit/simulate-payment.',
    };
  }
}

export async function fetchXenditBalanceApi(user: User): Promise<{
  ok: boolean;
  balance: number;
  environment?: 'TEST_MODE' | 'LIVE_MODE';
  error?: string;
}> {
  const token = await ensurePaymentSession(user);
  if (!token) {
    return { ok: false, balance: 0, error: 'Sesi backend tidak tersedia.' };
  }
  try {
    const res = await fetch('/api/xendit/balance', {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      balance?: number;
      environment?: 'TEST_MODE' | 'LIVE_MODE';
      error?: string;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      balance: Number(json.balance) || 0,
      environment: json.environment,
      error: json.error,
    };
  } catch {
    return { ok: false, balance: 0, error: 'Gagal mengambil saldo Xendit.' };
  }
}

declare global {
  interface Window {
    snap?: {
      pay: (
        snapToken: string,
        callbacks?: {
          onSuccess?: (result: unknown) => void;
          onPending?: (result: unknown) => void;
          onError?: (result: unknown) => void;
          onClose?: () => void;
        }
      ) => void;
    };
  }
}

/**
 * Dynamically loads official Midtrans Snap.js using the public Client Key from /api/payments/config.
 */
export function loadMidtransSnapScript(snapJsUrl: string, clientKey: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !clientKey) {
      resolve(false);
      return;
    }
    if (window.snap) {
      resolve(true);
      return;
    }
    const existing = document.getElementById('midtrans-snap-script') as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.snap)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.id = 'midtrans-snap-script';
    script.src = snapJsUrl;
    script.setAttribute('data-client-key', clientKey);
    script.async = true;
    script.onload = () => resolve(Boolean(window.snap));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}
