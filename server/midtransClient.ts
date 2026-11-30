import { maskIdentifier, sanitizeText } from './security';

export interface MidtransRuntimeConfig {
  merchantId: string;
  clientKey: string;
  serverKey: string;
  signatureSecretKey: string;
  isProduction: boolean;
  snapApiUrl: string;
  coreApiBaseUrl: string;
  snapJsUrl: string;
  configured: boolean;
}

export interface MidtransPublicConfig {
  configured: boolean;
  isProduction: boolean;
  environment: 'SANDBOX' | 'PRODUCTION';
  clientKey: string;
  snapJsUrl: string;
  merchantIdMasked: string;
  webhookNotificationUrl: string;
}

export function getMidtransRuntimeConfig(): MidtransRuntimeConfig {
  const merchantId = (process.env.MIDTRANS_MERCHANT_ID || '').trim();
  const clientKey = (process.env.MIDTRANS_CLIENT_KEY || '').trim();
  const serverKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  const signatureSecretKey = (process.env.MIDTRANS_SIGNATURE_SECRET_KEY || '').trim();
  const isProduction = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';

  const snapApiUrl = isProduction
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';

  const coreApiBaseUrl = isProduction
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';

  const snapJsUrl = isProduction
    ? 'https://app.midtrans.com/snap/snap.js'
    : 'https://app.sandbox.midtrans.com/snap/snap.js';

  return {
    merchantId,
    clientKey,
    serverKey,
    signatureSecretKey,
    isProduction,
    snapApiUrl,
    coreApiBaseUrl,
    snapJsUrl,
    configured: Boolean(serverKey && clientKey),
  };
}

export function getMidtransPublicConfig(): MidtransPublicConfig {
  const cfg = getMidtransRuntimeConfig();
  return {
    configured: cfg.configured,
    isProduction: cfg.isProduction,
    environment: cfg.isProduction ? 'PRODUCTION' : 'SANDBOX',
    clientKey: cfg.clientKey,
    snapJsUrl: cfg.snapJsUrl,
    merchantIdMasked: maskIdentifier(cfg.merchantId),
    webhookNotificationUrl: 'https://smartcontracthouse.vercel.app/api/midtrans/notification',
  };
}

export interface CreateSnapTransactionInput {
  orderId: string;
  grossAmount: number;
  projectId: string;
  projectName: string;
  contractNumber: string;
  payerName: string;
  payerEmail: string;
  payerPhone?: string;
  enabledPayments?: string[];
}

export interface CreateSnapTransactionResult {
  ok: boolean;
  code?: string;
  token?: string;
  redirectUrl?: string;
  error?: string;
  httpStatus?: number;
}

export function buildMidtransSnapPayload(input: CreateSnapTransactionInput) {
  const safeAmount = Math.round(Number(input.grossAmount));
  const itemName = sanitizeText(
    `${input.contractNumber ? `${input.contractNumber} - ` : ''}${input.projectName}`,
    50
  );

  const payload: Record<string, unknown> = {
    transaction_details: {
      order_id: input.orderId,
      gross_amount: safeAmount,
    },
    item_details: [
      {
        id: sanitizeText(input.projectId, 48) || 'PRJ-CONTRACT',
        price: safeAmount,
        quantity: 1,
        name: itemName || 'Pembayaran Kontrak Proyek SmartBuild',
      },
    ],
    customer_details: {
      first_name: sanitizeText(input.payerName, 60) || 'Pemilik Proyek',
      email: sanitizeText(input.payerEmail, 120) || 'owner@smartbuild.id',
      phone: sanitizeText(input.payerPhone || '', 24) || undefined,
    },
    callbacks: {
      finish: 'https://smartcontracthouse.vercel.app/',
    },
  };

  if (Array.isArray(input.enabledPayments) && input.enabledPayments.length > 0) {
    payload.enabled_payments = input.enabledPayments;
  }

  return payload;
}

/**
 * Calls real Midtrans Snap API from backend using Basic Auth (Server Key).
 * Never exposes MIDTRANS_SERVER_KEY in responses or error messages.
 */
export async function createMidtransSnapTransaction(
  input: CreateSnapTransactionInput,
  fetchImpl: typeof fetch = fetch
): Promise<CreateSnapTransactionResult> {
  const cfg = getMidtransRuntimeConfig();
  if (!cfg.serverKey || !cfg.clientKey) {
    return {
      ok: false,
      code: 'MIDTRANS_NOT_CONFIGURED',
      httpStatus: 503,
      error:
        'Kredensial Midtrans backend (MIDTRANS_SERVER_KEY & MIDTRANS_CLIENT_KEY) belum dikonfigurasi pada environment variables server / Vercel.',
    };
  }

  const authHeader = `Basic ${Buffer.from(`${cfg.serverKey}:`, 'utf8').toString('base64')}`;
  const body = buildMidtransSnapPayload(input);

  try {
    const response = await fetchImpl(cfg.snapApiUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify(body),
    });

    const data = (await response.json().catch(() => ({}))) as {
      token?: string;
      redirect_url?: string;
      error_messages?: string[];
      status_message?: string;
    };

    if (!response.ok || !data.token) {
      const reason =
        Array.isArray(data.error_messages) && data.error_messages.length > 0
          ? data.error_messages.join('; ')
          : data.status_message || `Midtrans Snap API mengembalikan HTTP ${response.status}.`;
      return {
        ok: false,
        code: 'MIDTRANS_SNAP_ERROR',
        httpStatus: response.status >= 400 ? response.status : 502,
        error: reason,
      };
    }

    return {
      ok: true,
      token: data.token,
      redirectUrl: data.redirect_url,
      httpStatus: 200,
    };
  } catch {
    return {
      ok: false,
      code: 'MIDTRANS_NETWORK_ERROR',
      httpStatus: 502,
      error: 'Gagal menghubungi Midtrans Snap API. Periksa koneksi jaringan backend dan status Sandbox Midtrans.',
    };
  }
}

export interface MidtransStatusApiResult {
  ok: boolean;
  code?: string;
  httpStatus?: number;
  error?: string;
  data?: {
    order_id: string;
    transaction_id?: string;
    transaction_status: string;
    fraud_status?: string;
    payment_type?: string;
    gross_amount?: string;
    status_code?: string;
    settlement_time?: string;
    transaction_time?: string;
    merchant_id?: string;
  };
}

/**
 * Queries official Midtrans Status API (/v2/{order_id}/status) to verify payment server-side.
 */
export async function fetchMidtransTransactionStatus(
  orderId: string,
  fetchImpl: typeof fetch = fetch
): Promise<MidtransStatusApiResult> {
  const cfg = getMidtransRuntimeConfig();
  if (!cfg.serverKey) {
    return {
      ok: false,
      code: 'MIDTRANS_NOT_CONFIGURED',
      httpStatus: 503,
      error: 'MIDTRANS_SERVER_KEY belum dikonfigurasi pada backend.',
    };
  }

  const safeOrderId = encodeURIComponent(sanitizeText(orderId, 80));
  const url = `${cfg.coreApiBaseUrl}/v2/${safeOrderId}/status`;
  const authHeader = `Basic ${Buffer.from(`${cfg.serverKey}:`, 'utf8').toString('base64')}`;

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: authHeader,
      },
    });

    const data = (await response.json().catch(() => ({}))) as MidtransStatusApiResult['data'] & {
      status_message?: string;
    };

    if (!response.ok || !data || !data.transaction_status) {
      return {
        ok: false,
        code: 'MIDTRANS_STATUS_ERROR',
        httpStatus: response.status >= 400 ? response.status : 502,
        error: data?.status_message || `Status transaksi ${orderId} belum ditemukan di Midtrans.`,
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
      code: 'MIDTRANS_NETWORK_ERROR',
      httpStatus: 502,
      error: 'Gagal menghubungi Midtrans Status API.',
    };
  }
}
