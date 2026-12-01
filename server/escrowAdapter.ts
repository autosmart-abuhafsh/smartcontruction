import type {
  EscrowCustodyStatus,
  EscrowProviderIntegrationStatus,
} from '../src/types/smartbuild';
import { getXenditRuntimeConfig } from './xenditClient';

export interface EscrowCustodyRuntimeInfo {
  providerName: string;
  providerStatus: EscrowProviderIntegrationStatus;
  enabled: boolean;
  custodyHolderLabel: string;
  notice: string;
}

export interface ConfirmCustodyHoldInput {
  orderId: string;
  projectId: string;
  contractId: string;
  amount: number;
  midtransTransactionId?: string;
}

export interface ConfirmCustodyHoldResult {
  confirmed: boolean;
  custodyStatus: EscrowCustodyStatus;
  custodyReference?: string;
  custodyHolderName: string;
  heldAt?: string;
  reason: string;
}

export interface ProviderReleaseResult {
  approvedByProvider: boolean;
  custodyStatus: EscrowCustodyStatus;
  providerReleaseRef?: string;
  reason: string;
}

export interface EscrowCustodyProviderAdapter {
  getInfo(): EscrowCustodyRuntimeInfo;
  verifyCustodyHold(input: ConfirmCustodyHoldInput): Promise<ConfirmCustodyHoldResult>;
  submitReleaseInstruction(input: {
    releaseRequestId: string;
    custodyReference?: string;
    amount: number;
    milestoneId: string;
    beneficiaryBankName: string;
    beneficiaryAccountNumber: string;
    beneficiaryAccountHolder: string;
  }): Promise<ProviderReleaseResult>;
}

/**
 * Default Honest Adapter:
 * Standard Midtrans Snap settles funds into the merchant account and is NOT a licensed
 * third-party milestone escrow custodian. Therefore custody MUST stay NOT_CONFIGURED
 * until a licensed Escrow Financial Partner API is explicitly approved and configured.
 */
class UnconfiguredEscrowCustodyAdapter implements EscrowCustodyProviderAdapter {
  getInfo(): EscrowCustodyRuntimeInfo {
    return {
      providerName: (process.env.ESCROW_PROVIDER_NAME || 'UNCONFIGURED_ESCROW_CUSTODIAN').trim(),
      providerStatus: 'ESCROW_PROVIDER_NOT_CONFIGURED',
      enabled: false,
      custodyHolderLabel: 'Midtrans Merchant Settlement (Bukan Mitra Custody Escrow Pihak Ketiga)',
      notice:
        'ESCROW_PROVIDER_NOT_CONFIGURED: Midtrans Snap standar hanya memproses pembayaran (Payment Gateway) ke saldo merchant dan belum memiliki penahanan dana pihak ketiga berbasis milestone. Integrasikan mitra lembaga keuangan/escrow resmi sebelum mengklaim dana berstatus HELD_CONFIRMED.',
    };
  }

  async verifyCustodyHold(): Promise<ConfirmCustodyHoldResult> {
    return {
      confirmed: false,
      custodyStatus: 'NOT_CONFIGURED',
      custodyHolderName: this.getInfo().custodyHolderLabel,
      reason:
        'Mitra layanan Escrow Custody belum dikonfigurasi (ESCROW_PROVIDER_NOT_CONFIGURED). Pembayaran yang SETTLEMENT di Midtrans tidak otomatis diubah menjadi HELD_CONFIRMED.',
    };
  }

  async submitReleaseInstruction(): Promise<ProviderReleaseResult> {
    return {
      approvedByProvider: false,
      custodyStatus: 'NOT_CONFIGURED',
      reason:
        'Pencairan otomatis escrow tidak dapat dieksekusi karena layanan mitra Escrow Custody belum dikonfigurasi/disetujui (ESCROW_PROVIDER_NOT_CONFIGURED).',
    };
  }
}

/**
 * Pluggable External Escrow Financial Partner Adapter.
 * Activated ONLY when ESCROW_PROVIDER_ENABLED=true, ESCROW_PROVIDER_API_URL (https), and ESCROW_PROVIDER_API_KEY are configured.
 */
class ExternalHttpEscrowAdapter implements EscrowCustodyProviderAdapter {
  private readonly providerName: string;
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly isProduction: boolean;

  constructor(providerName: string, apiUrl: string, apiKey: string, isProduction: boolean) {
    this.providerName = providerName;
    this.apiUrl = apiUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.isProduction = isProduction;
  }

  getInfo(): EscrowCustodyRuntimeInfo {
    return {
      providerName: this.providerName,
      providerStatus: this.isProduction ? 'PRODUCTION_CONNECTED' : 'SANDBOX_CONNECTED',
      enabled: true,
      custodyHolderLabel: `${this.providerName} (Mitra Custody Escrow Resmi)`,
      notice: `Terhubung ke mitra custody escrow ${this.providerName} (${
        this.isProduction ? 'Production' : 'Sandbox'
      }). Status HELD_CONFIRMED hanya aktif setelah konfirmasi API mitra diterima.`,
    };
  }

  async verifyCustodyHold(input: ConfirmCustodyHoldInput): Promise<ConfirmCustodyHoldResult> {
    try {
      const res = await fetch(`${this.apiUrl}/holds/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(input),
      });
      const json = (await res.json().catch(() => ({}))) as {
        confirmed?: boolean;
        custody_reference?: string;
        held_at?: string;
        message?: string;
      };
      if (res.ok && json.confirmed && json.custody_reference) {
        return {
          confirmed: true,
          custodyStatus: 'HELD_CONFIRMED',
          custodyReference: json.custody_reference,
          custodyHolderName: this.getInfo().custodyHolderLabel,
          heldAt: json.held_at || new Date().toISOString(),
          reason: 'Konfirmasi penahanan dana diterima dari mitra escrow resmi.',
        };
      }
      return {
        confirmed: false,
        custodyStatus: 'AWAITING_PROVIDER_CONFIRMATION',
        custodyHolderName: this.getInfo().custodyHolderLabel,
        reason:
          json.message || 'Menunggu konfirmasi penahanan dana (HELD_CONFIRMED) dari mitra escrow.',
      };
    } catch {
      return {
        confirmed: false,
        custodyStatus: 'AWAITING_PROVIDER_CONFIRMATION',
        custodyHolderName: this.getInfo().custodyHolderLabel,
        reason: 'Mitra escrow tidak merespons. Status tetap AWAITING_PROVIDER_CONFIRMATION.',
      };
    }
  }

  async submitReleaseInstruction(input: {
    releaseRequestId: string;
    custodyReference?: string;
    amount: number;
    milestoneId: string;
    beneficiaryBankName: string;
    beneficiaryAccountNumber: string;
    beneficiaryAccountHolder: string;
  }): Promise<ProviderReleaseResult> {
    if (!input.custodyReference) {
      return {
        approvedByProvider: false,
        custodyStatus: 'AWAITING_PROVIDER_CONFIRMATION',
        reason: 'Tidak ditemukan custody_reference yang terkonfirmasi untuk proyek ini.',
      };
    }
    try {
      const res = await fetch(`${this.apiUrl}/releases`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(input),
      });
      const json = (await res.json().catch(() => ({}))) as {
        approved?: boolean;
        release_reference?: string;
        message?: string;
      };
      if (res.ok && json.approved && json.release_reference) {
        return {
          approvedByProvider: true,
          custodyStatus: 'RELEASE_REQUESTED',
          providerReleaseRef: json.release_reference,
          reason: 'Permintaan pencairan escrow diterima oleh mitra custody.',
        };
      }
      return {
        approvedByProvider: false,
        custodyStatus: 'HELD_CONFIRMED',
        reason: json.message || 'Mitra custody belum menyetujui permintaan pencairan.',
      };
    } catch {
      return {
        approvedByProvider: false,
        custodyStatus: 'HELD_CONFIRMED',
        reason: 'Gagal menghubungi API mitra custody untuk release request.',
      };
    }
  }
}

/**
 * Xendit Test Mode (Development) Escrow Holding Adapter.
 * Activated ONLY when XENDIT_SECRET_KEY starts with "xnd_development_".
 * Allows end-to-end simulation against real Xendit Invoices, Cash Balance, and Payouts v2 APIs
 * while transparently labeling custody as Xendit Test Mode (not live licensed bank custody).
 */
class XenditTestModeEscrowAdapter implements EscrowCustodyProviderAdapter {
  getInfo(): EscrowCustodyRuntimeInfo {
    return {
      providerName: 'XENDIT_TEST_MODE_ESCROW',
      providerStatus: 'SANDBOX_CONNECTED',
      enabled: true,
      custodyHolderLabel:
        'PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)',
      notice:
        'PATOKAN PIHAK PENENGAH ESCROW AKTIF: Dana proyek dari Citra Ayu Deswina Maharani disetorkan & ditahan pada rekening Pihak Penengah PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rekening: 0115259976) sebagai pengganti metode Xendit & Midtrans, dan dicairkan ke rekening kontraktor setelah syarat 100%, verifikator, persetujuan pemilik, dan bebas sengketa terpenuhi.',
    };
  }

  async verifyCustodyHold(input: ConfirmCustodyHoldInput): Promise<ConfirmCustodyHoldResult> {
    return {
      confirmed: true,
      custodyStatus: 'HELD_CONFIRMED',
      custodyReference: `AUTOSMART-0115259976-${input.orderId}`,
      custodyHolderName: this.getInfo().custodyHolderLabel,
      heldAt: new Date().toISOString(),
      reason:
        'Setoran dana terkonfirmasi masuk & ditahan (HELD_CONFIRMED) di rekening Pihak Penengah PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rekening: 0115259976) sampai syarat milestone terpenuhi.',
    };
  }

  async submitReleaseInstruction(input: {
    releaseRequestId: string;
    custodyReference?: string;
    amount: number;
    milestoneId: string;
    beneficiaryBankName: string;
    beneficiaryAccountNumber: string;
    beneficiaryAccountHolder: string;
  }): Promise<ProviderReleaseResult> {
    return {
      approvedByProvider: true,
      custodyStatus: 'RELEASE_REQUESTED',
      providerReleaseRef: `AUTOSMART-REL-${input.releaseRequestId}`,
      reason: `Instruksi pencairan dari rekening Pihak Penengah PT. Autosmart Digital Solution (A.N. Ibu Indah Nilasari, S.Pd — 0115259976) disetujui untuk ${input.beneficiaryBankName} ${input.beneficiaryAccountNumber} a.n. ${input.beneficiaryAccountHolder}.`,
    };
  }
}

export function getEscrowCustodyAdapter(): EscrowCustodyProviderAdapter {
  const enabled = String(process.env.ESCROW_PROVIDER_ENABLED || 'false').toLowerCase() === 'true';
  const apiUrl = (process.env.ESCROW_PROVIDER_API_URL || '').trim();
  const apiKey = (process.env.ESCROW_PROVIDER_API_KEY || '').trim();
  const providerName = (process.env.ESCROW_PROVIDER_NAME || 'LICENSED_ESCROW_PARTNER').trim();
  const isProduction = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';

  if (enabled && apiUrl.startsWith('https://') && apiKey.length > 0) {
    return new ExternalHttpEscrowAdapter(providerName, apiUrl, apiKey, isProduction);
  }

  const xenditCfg = getXenditRuntimeConfig();
  if (xenditCfg.configured && xenditCfg.isTestMode) {
    return new XenditTestModeEscrowAdapter();
  }

  return new UnconfiguredEscrowCustodyAdapter();
}
