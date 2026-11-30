import type { PayoutTransactionStatus } from '../src/types/smartbuild';
import { createXenditPayoutV2, getXenditRuntimeConfig } from './xenditClient';

export interface PayoutRuntimeConfig {
  provider: string;
  enabled: boolean;
  apiKeyConfigured: boolean;
  webhookSecretConfigured: boolean;
  sandboxMode: boolean;
  keyCollisionWithMidtransServerKey: boolean;
}

export interface ExecutePayoutInput {
  uniqueReference: string;
  amount: number;
  beneficiaryName: string;
  beneficiaryBank: string;
  beneficiaryAccount: string;
  notes: string;
}

export interface ExecutePayoutResult {
  ok: boolean;
  status: PayoutTransactionStatus;
  providerPayoutReference?: string;
  adminFee: number;
  transferFee: number;
  error?: string;
}

export function getPayoutRuntimeConfig(): PayoutRuntimeConfig {
  const xenditCfg = getXenditRuntimeConfig();
  const explicitProvider = (process.env.PAYOUT_PROVIDER || '').trim().toUpperCase();
  const enabledFlag = String(process.env.PAYOUT_PROVIDER_ENABLED || 'false').toLowerCase() === 'true';
  const payoutApiKey = (process.env.PAYOUT_API_KEY || '').trim();
  const midtransServerKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  const webhookSecret = (process.env.PAYOUT_WEBHOOK_SECRET || '').trim();
  const sandboxMode = String(process.env.PAYOUT_SANDBOX_MODE || 'true').toLowerCase() !== 'false';

  const keyCollisionWithMidtransServerKey =
    Boolean(payoutApiKey) && Boolean(midtransServerKey) && payoutApiKey === midtransServerKey;

  // Xendit Test Mode (xnd_development_...) enables real Xendit Payouts v2 testing out-of-the-box
  const useXenditTestMode =
    xenditCfg.configured &&
    xenditCfg.isTestMode &&
    (!explicitProvider || explicitProvider.startsWith('XENDIT'));

  if (useXenditTestMode && !keyCollisionWithMidtransServerKey) {
    return {
      provider: 'XENDIT_PAYOUTS_V2 (MODE TES)',
      enabled: true,
      apiKeyConfigured: true,
      webhookSecretConfigured: Boolean(xenditCfg.webhookToken || webhookSecret),
      sandboxMode: true,
      keyCollisionWithMidtransServerKey: false,
    };
  }

  // Xendit Live Payouts v2 requires explicit PAYOUT_PROVIDER_ENABLED=true
  if (explicitProvider.startsWith('XENDIT') && xenditCfg.configured && !xenditCfg.isTestMode) {
    return {
      provider: 'XENDIT_PAYOUTS_V2 (LIVE)',
      enabled: enabledFlag && Boolean(xenditCfg.payoutSecretKey),
      apiKeyConfigured: Boolean(xenditCfg.payoutSecretKey),
      webhookSecretConfigured: Boolean(xenditCfg.webhookToken || webhookSecret),
      sandboxMode: false,
      keyCollisionWithMidtransServerKey: false,
    };
  }

  const provider = explicitProvider || 'MIDTRANS_IRIS';
  return {
    provider,
    enabled: enabledFlag && Boolean(payoutApiKey) && !keyCollisionWithMidtransServerKey,
    apiKeyConfigured: Boolean(payoutApiKey),
    webhookSecretConfigured: Boolean(webhookSecret),
    sandboxMode,
    keyCollisionWithMidtransServerKey,
  };
}

function mapIndonesianBankCode(bankName: string): string {
  const lower = (bankName || '').toLowerCase();
  if (lower.includes('mandiri')) return 'mandiri';
  if (lower.includes('bca')) return 'bca';
  if (lower.includes('bni')) return 'bni';
  if (lower.includes('bri')) return 'bri';
  if (lower.includes('bsi') || lower.includes('syariah')) return 'bsi';
  if (lower.includes('cimb')) return 'cimb';
  if (lower.includes('permata')) return 'permata';
  return 'mandiri';
}

/**
 * Executes a real payout instruction via Xendit Payouts v2 or Midtrans Iris.
 * Strictly refuses to use MIDTRANS_SERVER_KEY and NEVER fabricates a successful transfer
 * when the payout provider is disabled or unconfigured.
 */
export async function executeContractorPayout(
  input: ExecutePayoutInput,
  fetchImpl: typeof fetch = fetch
): Promise<ExecutePayoutResult> {
  const cfg = getPayoutRuntimeConfig();
  const payoutApiKey = (process.env.PAYOUT_API_KEY || '').trim();
  const midtransServerKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();

  if (payoutApiKey && midtransServerKey && payoutApiKey === midtransServerKey) {
    return {
      ok: false,
      status: 'FAILED',
      adminFee: 0,
      transferFee: 0,
      error:
        'Pelanggaran keamanan konfigurasi: PAYOUT_API_KEY tidak boleh sama dengan MIDTRANS_SERVER_KEY. Gunakan API Key khusus Midtrans Iris / Xendit Payout resmi.',
    };
  }

  // Real Xendit Payouts v2 route (Mode Tes or explicitly enabled Live)
  if (cfg.provider.startsWith('XENDIT') && cfg.enabled) {
    const xenditRes = await createXenditPayoutV2(
      {
        referenceId: input.uniqueReference,
        amount: input.amount,
        bankName: input.beneficiaryBank,
        accountHolderName: input.beneficiaryName,
        accountNumber: input.beneficiaryAccount,
        description: input.notes,
      },
      fetchImpl
    );

    return {
      ok: xenditRes.ok,
      status: xenditRes.status,
      providerPayoutReference: xenditRes.payoutId || xenditRes.referenceId,
      adminFee: 0,
      transferFee: xenditRes.ok ? 2500 : 0,
      error: xenditRes.error,
    };
  }

  if (!cfg.enabled || !payoutApiKey) {
    return {
      ok: false,
      status: 'BLOCKED_NOT_CONFIGURED',
      adminFee: 0,
      transferFee: 0,
      error:
        'Layanan Payout otomatis belum aktif. Untuk simulasi nyata hari ini, pasang XENDIT_SECRET_KEY Mode Tes (xnd_development_...) di Server Environment, atau aktifkan Midtrans Iris resmi.',
    };
  }

  // Real Midtrans Iris API call when explicitly enabled with dedicated Iris Creator API Key
  const irisUrl = cfg.sandboxMode
    ? 'https://app.sandbox.midtrans.com/iris/api/v1/payouts'
    : 'https://app.midtrans.com/iris/api/v1/payouts';

  const authHeader = `Basic ${Buffer.from(`${payoutApiKey}:`, 'utf8').toString('base64')}`;

  try {
    const response = await fetchImpl(irisUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: authHeader,
        'X-Idempotency-Key': input.uniqueReference,
      },
      body: JSON.stringify({
        payouts: [
          {
            beneficiary_name: input.beneficiaryName,
            beneficiary_account: input.beneficiaryAccount,
            beneficiary_bank: mapIndonesianBankCode(input.beneficiaryBank),
            amount: String(Math.round(input.amount)),
            notes: input.notes.slice(0, 120),
          },
        ],
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      payouts?: Array<{ status?: string; reference_no?: string }>;
      error_message?: string;
      errors?: Record<string, string[]>;
    };

    const created = Array.isArray(data.payouts) ? data.payouts[0] : undefined;
    if (!response.ok || !created?.reference_no) {
      return {
        ok: false,
        status: 'FAILED',
        adminFee: 0,
        transferFee: 0,
        error:
          data.error_message ||
          `Provider payout (${cfg.provider}) menolak instruksi transfer (HTTP ${response.status}).`,
      };
    }

    const mappedStatus: PayoutTransactionStatus =
      created.status === 'completed'
        ? 'COMPLETED'
        : created.status === 'queued' || created.status === 'processed'
          ? 'PROCESSING'
          : 'PENDING_PROVIDER';

    return {
      ok: true,
      status: mappedStatus,
      providerPayoutReference: created.reference_no,
      adminFee: 0,
      transferFee: 5000,
    };
  } catch {
    return {
      ok: false,
      status: 'FAILED',
      adminFee: 0,
      transferFee: 0,
      error: `Gagal menghubungi API provider payout (${cfg.provider}). Dana belum ditransfer.`,
    };
  }
}
