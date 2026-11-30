import type { PayoutTransactionStatus } from '../src/types/smartbuild';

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
  const provider = (process.env.PAYOUT_PROVIDER || 'MIDTRANS_IRIS').trim() || 'MIDTRANS_IRIS';
  const enabled = String(process.env.PAYOUT_PROVIDER_ENABLED || 'false').toLowerCase() === 'true';
  const payoutApiKey = (process.env.PAYOUT_API_KEY || '').trim();
  const midtransServerKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  const webhookSecret = (process.env.PAYOUT_WEBHOOK_SECRET || '').trim();
  const sandboxMode = String(process.env.PAYOUT_SANDBOX_MODE || 'true').toLowerCase() !== 'false';

  const keyCollisionWithMidtransServerKey =
    Boolean(payoutApiKey) && Boolean(midtransServerKey) && payoutApiKey === midtransServerKey;

  return {
    provider,
    enabled: enabled && Boolean(payoutApiKey) && !keyCollisionWithMidtransServerKey,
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
 * Executes a real payout instruction via Midtrans Iris or configured payout provider.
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
        'Pelanggaran keamanan konfigurasi: PAYOUT_API_KEY tidak boleh sama dengan MIDTRANS_SERVER_KEY. Gunakan API Key khusus Midtrans Iris / mitra payout resmi.',
    };
  }

  if (!cfg.enabled || !payoutApiKey) {
    return {
      ok: false,
      status: 'BLOCKED_NOT_CONFIGURED',
      adminFee: 0,
      transferFee: 0,
      error:
        'Layanan Payout otomatis belum aktif (PAYOUT_PROVIDER_ENABLED=false atau PAYOUT_API_KEY belum diisi). Aktivasi Midtrans Iris / mitra payout resmi diperlukan sebelum pencairan dana sungguhan dapat dijalankan.',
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
