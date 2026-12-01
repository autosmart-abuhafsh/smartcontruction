import crypto from 'node:crypto';
import fs from 'node:fs';
import type {
  EscrowAccountRecord,
  EscrowCustodyStatus,
  EscrowLedgerEntry,
  EscrowProviderConfigRecord,
  EscrowReleaseRequestRecord,
  PaymentAuditLogRecord,
  PaymentTransactionRecord,
  PayoutTransactionRecord,
  ServerFinancialLedgerState,
  SmartBuildDatabase,
  UserRole,
  WebhookEventRecord,
} from '../src/types/smartbuild';
import { getEscrowCustodyAdapter, type EscrowCustodyProviderAdapter } from './escrowAdapter';
import {
  createMidtransSnapTransaction,
  fetchMidtransTransactionStatus,
  getMidtransPublicConfig,
  getMidtransRuntimeConfig,
} from './midtransClient';
import { executeContractorPayout, getPayoutRuntimeConfig } from './payoutAdapter';
import {
  createXenditInvoice,
  fetchXenditInvoiceStatus,
  getXenditPublicConfig,
  getXenditRuntimeConfig,
  mapXenditInvoiceStatusToPaymentStatus,
  simulateXenditSandboxInvoicePaid,
  verifyXenditCallbackToken,
} from './xenditClient';
import {
  AuthenticatedSessionUser,
  mapMidtransStatusToPaymentStatus,
  parseMidtransGrossAmount,
  sanitizeText,
  validateBeneficiaryProfile,
  verifyMidtransWebhookSignature,
} from './security';

export interface AuthoritativeContractSnapshot {
  contractId: string;
  contractNumber: string;
  projectId: string;
  projectName: string;
  totalValue: number;
  clientId: string;
  clientName: string;
  clientEmail: string;
  clientAccountNumber?: string;
  contractorId: string;
  contractorName: string;
  contractorBankName?: string;
  contractorAccountNumber?: string;
  contractorAccountHolder?: string;
  milestones?: Array<{
    id: string;
    name: string;
    weightPercentage: number;
    realizedProgress: number;
  }>;
}

export class FinancialLedgerEngine {
  private paymentTransactions: PaymentTransactionRecord[] = [];
  private escrowAccounts: EscrowAccountRecord[] = [];
  private escrowLedger: EscrowLedgerEntry[] = [];
  private releaseRequests: EscrowReleaseRequestRecord[] = [];
  private payoutTransactions: PayoutTransactionRecord[] = [];
  private webhookEvents: WebhookEventRecord[] = [];
  private auditLogs: PaymentAuditLogRecord[] = [];
  private contractSnapshots = new Map<string, AuthoritativeContractSnapshot>();
  private processedWebhookKeys = new Set<string>();
  private activeLocks = new Set<string>();
  private hydratedFromGas = false;
  private readonly escrowAdapterOverride?: EscrowCustodyProviderAdapter;

  constructor(escrowAdapterOverride?: EscrowCustodyProviderAdapter) {
    this.escrowAdapterOverride = escrowAdapterOverride;
  }

  private resolveEscrowAdapter(): EscrowCustodyProviderAdapter {
    return this.escrowAdapterOverride || getEscrowCustodyAdapter();
  }

  private genId(prefix: string): string {
    return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  }

  private async withLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    if (this.activeLocks.has(lockKey)) {
      throw new Error(`CONCURRENT_OPERATION_LOCKED:${lockKey}`);
    }
    this.activeLocks.add(lockKey);
    try {
      return await fn();
    } finally {
      this.activeLocks.delete(lockKey);
    }
  }

  public getProviderConfig(): EscrowProviderConfigRecord {
    const midtransPublic = getMidtransPublicConfig();
    const xenditPublic = getXenditPublicConfig();
    const escrowInfo = this.resolveEscrowAdapter().getInfo();
    const payoutCfg = getPayoutRuntimeConfig();

    return {
      id: 'escrow-cfg-001',
      midtransConfigured: midtransPublic.configured,
      midtransEnvironment: midtransPublic.environment,
      midtransMerchantIdMasked: midtransPublic.merchantIdMasked,
      xenditConfigured: xenditPublic.configured,
      xenditEnvironment: xenditPublic.environment,
      xenditWebhookUrl: xenditPublic.webhookNotificationUrl,
      escrowProviderName: escrowInfo.providerName,
      escrowProviderStatus: escrowInfo.providerStatus,
      escrowProviderEnabled: escrowInfo.enabled,
      payoutProviderName: payoutCfg.provider,
      payoutProviderEnabled: payoutCfg.enabled,
      payoutSandboxMode: payoutCfg.sandboxMode,
      webhookNotificationUrl: midtransPublic.webhookNotificationUrl,
      updatedAt: new Date().toISOString(),
    };
  }

  public getLedgerState(): ServerFinancialLedgerState {
    return {
      payment_transactions: [...this.paymentTransactions],
      escrow_accounts: [...this.escrowAccounts],
      escrow_ledger: [...this.escrowLedger],
      escrow_release_requests: [...this.releaseRequests],
      payout_transactions: [...this.payoutTransactions],
      webhook_events: [...this.webhookEvents],
      payment_audit_logs: [...this.auditLogs],
      escrow_provider_config: this.getProviderConfig(),
    };
  }

  private appendAudit(entry: Omit<PaymentAuditLogRecord, 'id' | 'timestamp'>): void {
    this.auditLogs.unshift({
      id: this.genId('paud'),
      timestamp: new Date().toISOString(),
      ...entry,
    });
    if (this.auditLogs.length > 500) {
      this.auditLogs.length = 500;
    }
  }

  private appendLedgerEntry(entry: Omit<EscrowLedgerEntry, 'id' | 'createdAt'>): void {
    this.escrowLedger.unshift({
      id: this.genId('eled'),
      createdAt: new Date().toISOString(),
      ...entry,
    });
  }

  private recalculateEscrowAccount(projectId: string, projectName: string, contractId: string, totalContractValue?: number): EscrowAccountRecord {
    const escrowInfo = this.resolveEscrowAdapter().getInfo();
    const projectTxs = this.paymentTransactions.filter((t) => t.projectId === projectId);
    const projectReleases = this.releaseRequests.filter((r) => r.projectId === projectId);
    const projectPayouts = this.payoutTransactions.filter((p) => p.projectId === projectId);

    const totalPaidViaGateway = projectTxs
      .filter((t) => t.paymentStatus === 'PAID')
      .reduce((sum, t) => sum + t.amount, 0);

    // STRICT RULE: Only funds explicitly marked HELD_CONFIRMED count as confirmedHeldBalance
    const confirmedHeldTotal = projectTxs
      .filter((t) => t.custodyStatus === 'HELD_CONFIRMED' || t.custodyStatus === 'RELEASE_REQUESTED')
      .reduce((sum, t) => sum + t.amount, 0);

    const totalReleasedConfirmed = projectPayouts
      .filter((p) => p.status === 'COMPLETED')
      .reduce((sum, p) => sum + p.amount, 0);

    const confirmedHeldBalance = Math.max(0, confirmedHeldTotal - totalReleasedConfirmed);

    const pendingApprovalAmount = projectReleases
      .filter(
        (r) =>
          r.status === 'PENDING_APPROVAL' ||
          r.status === 'READY_FOR_CUSTODY_RELEASE' ||
          r.status === 'BLOCKED_ESCROW_NOT_CONFIGURED' ||
          r.status === 'RELEASE_REQUESTED'
      )
      .reduce((sum, r) => sum + r.amount, 0);

    let custodyStatus: EscrowCustodyStatus = 'NOT_CONFIGURED';
    if (projectReleases.some((r) => r.status === 'BLOCKED_DISPUTE')) {
      custodyStatus = 'DISPUTED';
    } else if (totalReleasedConfirmed > 0 && confirmedHeldBalance === 0) {
      custodyStatus = 'RELEASE_CONFIRMED';
    } else if (projectTxs.some((t) => t.custodyStatus === 'RELEASE_REQUESTED')) {
      custodyStatus = 'RELEASE_REQUESTED';
    } else if (confirmedHeldBalance > 0) {
      custodyStatus = 'HELD_CONFIRMED';
    } else if (projectTxs.some((t) => t.custodyStatus === 'AWAITING_PROVIDER_CONFIRMATION')) {
      custodyStatus = 'AWAITING_PROVIDER_CONFIRMATION';
    } else if (projectTxs.some((t) => t.custodyStatus === 'REFUNDED')) {
      custodyStatus = 'REFUNDED';
    }

    const latestCustodyRef = projectTxs.find((t) => t.custodyReference)?.custodyReference;
    const existing = this.escrowAccounts.find((a) => a.projectId === projectId);
    const updated: EscrowAccountRecord = {
      id: existing?.id || this.genId('eacc'),
      projectId,
      projectName,
      contractId,
      providerName: escrowInfo.providerName,
      providerStatus: escrowInfo.providerStatus,
      custodyStatus,
      custodyHolderName: escrowInfo.custodyHolderLabel,
      custodyReference: latestCustodyRef,
      totalContractValue: totalContractValue ?? existing?.totalContractValue ?? 0,
      totalPaidViaGateway,
      confirmedHeldBalance,
      totalReleasedConfirmed,
      pendingApprovalAmount,
      updatedAt: new Date().toISOString(),
    };

    const idx = this.escrowAccounts.findIndex((a) => a.projectId === projectId);
    if (idx >= 0) {
      this.escrowAccounts[idx] = updated;
    } else {
      this.escrowAccounts.unshift(updated);
    }
    return updated;
  }

  private runtimeAppsScriptUrl = '';

  public setRuntimeAppsScriptUrl(url?: string): void {
    const clean = (url || '').trim();
    if (clean && clean.startsWith('https://script.google.com/macros/s/')) {
      this.runtimeAppsScriptUrl = clean;
    }
  }

  public getActiveAppsScriptUrl(): string {
    return (
      this.runtimeAppsScriptUrl ||
      (
        process.env.APPS_SCRIPT_URL ||
        process.env.VITE_APPS_SCRIPT_URL ||
        process.env.VITE_GAS_URL ||
        process.env.GAS_URL ||
        process.env.VITE_GOOGLE_APPS_SCRIPT_URL ||
        process.env.GOOGLE_APPS_SCRIPT_URL ||
        ''
      ).trim()
    );
  }

  public applyLedgerSnapshot(data?: Partial<ServerFinancialLedgerState>): void {
    if (!data) return;
    const affectedProjectIds = new Set<string>();

    if (Array.isArray(data.payment_transactions) && data.payment_transactions.length > 0) {
      const byKey = new Map<string, PaymentTransactionRecord>();
      for (const item of this.paymentTransactions) {
        const key = String(item?.orderId || item?.id || '');
        if (key) {
          byKey.set(key, item);
          if (item.projectId) affectedProjectIds.add(item.projectId);
        }
      }
      for (const incoming of data.payment_transactions) {
        const key = String(incoming?.orderId || incoming?.id || '');
        if (!key) continue;
        if (incoming.projectId) affectedProjectIds.add(incoming.projectId);
        const existing = byKey.get(key);
        if (!existing) {
          byKey.set(key, incoming);
          continue;
        }
        // Status monotonicity: never downgrade PAID -> PENDING or HELD_CONFIRMED -> AWAITING/NOT_CONFIGURED
        const keepExistingPaid =
          existing.paymentStatus === 'PAID' && incoming.paymentStatus !== 'PAID';
        const confirmedCustodySet = new Set([
          'HELD_CONFIRMED',
          'RELEASE_REQUESTED',
          'RELEASE_CONFIRMED',
        ]);
        const keepExistingCustody =
          confirmedCustodySet.has(existing.custodyStatus) &&
          !confirmedCustodySet.has(incoming.custodyStatus);

        byKey.set(key, {
          ...existing,
          ...incoming,
          id: existing.id || incoming.id,
          paymentStatus: keepExistingPaid ? existing.paymentStatus : incoming.paymentStatus,
          custodyStatus: keepExistingCustody ? existing.custodyStatus : incoming.custodyStatus,
          paidAt: existing.paidAt || incoming.paidAt,
          heldAt: existing.heldAt || incoming.heldAt,
          custodyReference: existing.custodyReference || incoming.custodyReference,
        });
      }
      this.paymentTransactions = Array.from(byKey.values()).sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      );
    }
    if (Array.isArray(data.escrow_accounts) && data.escrow_accounts.length > 0) {
      const byProject = new Map<string, EscrowAccountRecord>();
      for (const item of [...this.escrowAccounts, ...data.escrow_accounts]) {
        if (item?.projectId) {
          byProject.set(item.projectId, item);
          affectedProjectIds.add(item.projectId);
        }
      }
      this.escrowAccounts = Array.from(byProject.values());
    }
    if (Array.isArray(data.escrow_ledger) && data.escrow_ledger.length > 0) {
      const byId = new Map<string, EscrowLedgerEntry>();
      for (const item of [...this.escrowLedger, ...data.escrow_ledger]) {
        if (item?.id) byId.set(item.id, item);
      }
      this.escrowLedger = Array.from(byId.values());
    }
    if (Array.isArray(data.escrow_release_requests) && data.escrow_release_requests.length > 0) {
      const byId = new Map<string, EscrowReleaseRequestRecord>();
      for (const item of [...this.releaseRequests, ...data.escrow_release_requests]) {
        if (item?.id) {
          byId.set(item.id, item);
          if (item.projectId) affectedProjectIds.add(item.projectId);
        }
      }
      this.releaseRequests = Array.from(byId.values());
    }
    if (Array.isArray(data.payout_transactions) && data.payout_transactions.length > 0) {
      const byId = new Map<string, PayoutTransactionRecord>();
      for (const item of [...this.payoutTransactions, ...data.payout_transactions]) {
        if (item?.id) {
          byId.set(item.id, item);
          if (item.projectId) affectedProjectIds.add(item.projectId);
        }
      }
      this.payoutTransactions = Array.from(byId.values());
    }
    if (Array.isArray(data.webhook_events) && data.webhook_events.length > 0) {
      const byId = new Map<string, WebhookEventRecord>();
      for (const item of [...this.webhookEvents, ...data.webhook_events]) {
        if (item?.id) byId.set(item.id, item);
      }
      this.webhookEvents = Array.from(byId.values());
      for (const ev of this.webhookEvents) {
        if (ev.processingResult === 'PROCESSED') {
          this.processedWebhookKeys.add(ev.idempotencyKey);
        }
      }
    }
    if (Array.isArray(data.payment_audit_logs) && data.payment_audit_logs.length > 0) {
      const byId = new Map<string, PaymentAuditLogRecord>();
      for (const item of [...this.auditLogs, ...data.payment_audit_logs]) {
        if (item?.id) byId.set(item.id, item);
      }
      this.auditLogs = Array.from(byId.values()).sort((a, b) =>
        String(b.timestamp || '').localeCompare(String(a.timestamp || ''))
      );
    }

    for (const pid of affectedProjectIds) {
      const sampleTx = this.paymentTransactions.find((t) => t.projectId === pid);
      const sampleAcc = this.escrowAccounts.find((a) => a.projectId === pid);
      if (sampleTx || sampleAcc) {
        this.recalculateEscrowAccount(
          pid,
          sampleTx?.projectName || sampleAcc?.projectName || 'Proyek Konstruksi SmartBuild',
          sampleTx?.contractId || sampleAcc?.contractId || 'ctr-sim'
        );
      }
    }
  }

  /**
   * Server-to-server persistence to Google Apps Script + local shared disk state.
   */
  public async persistToAppsScriptIfConfigured(): Promise<void> {
    persistSharedCloudStateToDisk();
    const gasUrl = this.getActiveAppsScriptUrl();
    const internalSecret = (process.env.INTERNAL_GAS_SHARED_SECRET || '').trim();
    if (!gasUrl || !gasUrl.startsWith('https://script.google.com/macros/s/')) {
      return;
    }
    // Non-blocking background push with 3.5s timeout so API endpoints never hang on Vercel
    void (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        try {
          await fetch(gasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'SERVER_UPSERT_LEDGER',
              internalSecret,
              ledger: this.getLedgerState(),
              timestamp: new Date().toISOString(),
            }),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Non-fatal: authoritative server state remains intact
      }
    })();
  }

  public async hydrateFromAppsScriptOnce(): Promise<void> {
    if (this.hydratedFromGas) return;
    this.hydratedFromGas = true;

    const gasUrl = this.getActiveAppsScriptUrl();
    const internalSecret = (process.env.INTERNAL_GAS_SHARED_SECRET || '').trim();
    if (!gasUrl || !gasUrl.startsWith('https://script.google.com/macros/s/')) {
      return;
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const res = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'SERVER_GET_LEDGER',
            internalSecret,
          }),
          signal: controller.signal,
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          data?: Partial<ServerFinancialLedgerState>;
        } | null;
        if (json?.ok && json.data) {
          this.applyLedgerSnapshot(json.data);
          persistSharedCloudStateToDisk();
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Ignore GAS cold-start timeout
    }
  }

  public registerContractSnapshot(snapshot: AuthoritativeContractSnapshot): void {
    if (!snapshot.contractId || snapshot.totalValue <= 0) return;
    this.contractSnapshots.set(snapshot.contractId, snapshot);
  }

  /**
   * Computes server-authoritative payable amount from contract/milestone definition.
   * Rejects client-supplied tampered amounts that deviate from the contract/milestone nominal.
   */
  public resolveAuthoritativePaymentAmount(params: {
    contractId: string;
    contractTotalValue: number;
    milestoneId?: string;
    milestonePercentage?: number;
    requestedAmount?: number;
  }): { ok: boolean; amount: number; error?: string } {
    const stored = this.contractSnapshots.get(params.contractId);
    const authoritativeContractValue = Math.round(
      stored ? stored.totalValue : Number(params.contractTotalValue)
    );

    if (!Number.isFinite(authoritativeContractValue) || authoritativeContractValue < 10_000) {
      return {
        ok: false,
        amount: 0,
        error: 'Nilai kontrak tidak valid (minimal Rp10.000).',
      };
    }

    let expectedAmount = authoritativeContractValue;

    if (params.milestoneId) {
      const storedMs = stored?.milestones?.find((m) => m.id === params.milestoneId);
      const pct = storedMs ? storedMs.weightPercentage : Number(params.milestonePercentage || 0);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
        return {
          ok: false,
          amount: 0,
          error: 'Persentase milestone tidak valid (harus 1% - 100%).',
        };
      }
      expectedAmount = Math.round((authoritativeContractValue * pct) / 100);
    }

    if (
      params.requestedAmount !== undefined &&
      Math.round(Number(params.requestedAmount)) !== expectedAmount
    ) {
      return {
        ok: false,
        amount: 0,
        error: `Nominal pembayaran yang dikirim (${Math.round(
          Number(params.requestedAmount)
        )}) tidak cocok dengan perhitungan kontrak server (${expectedAmount}).`,
      };
    }

    return { ok: true, amount: expectedAmount };
  }

  /**
   * Creates a real Midtrans Snap transaction from the backend.
   */
  public async createMidtransOrder(
    actor: AuthenticatedSessionUser,
    input: {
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
      idempotencyKey?: string;
    },
    fetchImpl: typeof fetch = fetch
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    code?: string;
    error?: string;
    transaction?: PaymentTransactionRecord;
    snapToken?: string;
    redirectUrl?: string;
  }> {
    if (actor.role !== 'client' && actor.role !== 'super_admin') {
      return {
        ok: false,
        httpStatus: 403,
        code: 'FORBIDDEN_ROLE',
        error: 'Hanya Pemilik Proyek (Owner) atau Administrator yang berhak membuat pembayaran dana proyek.',
      };
    }

    const projectId = sanitizeText(input.projectId, 64);
    const projectName = sanitizeText(input.projectName, 160);
    const contractId = sanitizeText(input.contractId, 64);
    const contractNumber = sanitizeText(input.contractNumber || contractId, 64);

    if (!projectId || !contractId || !projectName) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'INVALID_CONTRACT_REFERENCE',
        error: 'Data proyek dan kontrak wajib lengkap sebelum membuat transaksi Midtrans.',
      };
    }

    const amountCheck = this.resolveAuthoritativePaymentAmount({
      contractId,
      contractTotalValue: input.contractTotalValue,
      milestoneId: input.milestoneId,
      milestonePercentage: input.milestonePercentage,
      requestedAmount: input.requestedAmount,
    });

    if (!amountCheck.ok) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'AMOUNT_MISMATCH',
        error: amountCheck.error,
      };
    }

    const idempotencyKey =
      sanitizeText(input.idempotencyKey, 80) ||
      `idem-${contractId}-${input.milestoneId || 'full'}-${amountCheck.amount}-${Date.now()}`;

    const existingIdempotent = this.paymentTransactions.find(
      (tx) => tx.idempotencyKey === idempotencyKey && tx.paymentStatus === 'PENDING'
    );
    if (existingIdempotent && existingIdempotent.snapToken) {
      return {
        ok: true,
        httpStatus: 200,
        transaction: existingIdempotent,
        snapToken: existingIdempotent.snapToken,
        redirectUrl: existingIdempotent.snapRedirectUrl,
      };
    }

    // Prevent duplicate payment if this exact contract/milestone is already PAID
    const alreadyPaid = this.paymentTransactions.find(
      (tx) =>
        tx.contractId === contractId &&
        (tx.milestoneId || '') === (input.milestoneId || '') &&
        tx.paymentStatus === 'PAID'
    );
    if (alreadyPaid) {
      return {
        ok: false,
        httpStatus: 409,
        code: 'DUPLICATE_PAYMENT_BLOCKED',
        error: `Tagihan untuk kontrak/tahapan ini sudah berstatus PAID (Order ID: ${alreadyPaid.orderId}). Pembayaran ganda diblokir.`,
      };
    }

    return this.withLock(`order:${contractId}:${input.milestoneId || 'full'}`, async () => {
      const orderId = `SB-PAY-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const snapRes = await createMidtransSnapTransaction(
        {
          orderId,
          grossAmount: amountCheck.amount,
          projectId,
          projectName,
          contractNumber,
          payerName: actor.name,
          payerEmail: actor.email,
          payerPhone: input.payerPhone,
          enabledPayments: input.enabledPayments,
        },
        fetchImpl
      );

      if (!snapRes.ok || !snapRes.token) {
        this.appendAudit({
          actorId: actor.userId,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'CREATE_MIDTRANS_TRANSACTION_FAILED',
          orderId,
          projectId,
          milestoneId: input.milestoneId,
          newStatus: 'UNPAID',
          details: snapRes.error || 'Gagal membuat transaksi Snap Midtrans.',
        });
        return {
          ok: false,
          httpStatus: snapRes.httpStatus || 503,
          code: snapRes.code || 'MIDTRANS_ERROR',
          error: snapRes.error,
        };
      }

      const escrowInfo = this.resolveEscrowAdapter().getInfo();
      const nowIso = new Date().toISOString();
      const txRecord: PaymentTransactionRecord = {
        id: this.genId('ptx'),
        orderId,
        projectId,
        projectName,
        contractId,
        milestoneId: input.milestoneId,
        payerUserId: actor.userId,
        payerName: actor.name,
        payerEmail: actor.email,
        beneficiaryUserId: input.beneficiaryUserId,
        beneficiaryName: input.beneficiaryName,
        amount: amountCheck.amount,
        currency: 'IDR',
        paymentMethod: 'MIDTRANS_SNAP (Pending Channel Selection)',
        paymentProvider: 'MIDTRANS_SNAP',
        paymentStatus: 'PENDING',
        custodyStatus: escrowInfo.enabled ? 'AWAITING_PROVIDER_CONFIRMATION' : 'NOT_CONFIGURED',
        payoutStatus: 'NOT_REQUESTED',
        snapToken: snapRes.token,
        snapRedirectUrl: snapRes.redirectUrl,
        custodyHolderName: escrowInfo.custodyHolderLabel,
        createdAt: nowIso,
        updatedAt: nowIso,
        idempotencyKey,
      };

      this.paymentTransactions.unshift(txRecord);
      this.appendLedgerEntry({
        orderId,
        projectId,
        contractId,
        milestoneId: input.milestoneId,
        entryType: 'PAYMENT_INITIATED',
        amount: amountCheck.amount,
        currency: 'IDR',
        paymentStatus: 'PENDING',
        custodyStatus: txRecord.custodyStatus,
        payoutStatus: 'NOT_REQUESTED',
        referenceId: orderId,
        actorName: actor.name,
        notes: `Transaksi Midtrans Snap dibuat (Menunggu Pembayaran via QRIS / Virtual Account / Transfer Bank).`,
      });
      this.recalculateEscrowAccount(projectId, projectName, contractId, input.contractTotalValue);
      this.appendAudit({
        actorId: actor.userId,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'CREATE_MIDTRANS_TRANSACTION',
        orderId,
        projectId,
        milestoneId: input.milestoneId,
        previousStatus: 'UNPAID',
        newStatus: 'PENDING',
        details: `Order ${orderId} senilai Rp${amountCheck.amount.toLocaleString('id-ID')} dibuat pada Midtrans Snap.`,
      });

      await this.persistToAppsScriptIfConfigured();

      return {
        ok: true,
        httpStatus: 200,
        transaction: txRecord,
        snapToken: snapRes.token,
        redirectUrl: snapRes.redirectUrl,
      };
    });
  }

  /**
   * Creates a real Xendit Invoice from the backend (POST /api/xendit/create-invoice).
   * Works immediately in Xendit Mode Tes (xnd_development_...) with hosted checkout URL.
   */
  public async createXenditInvoiceOrder(
    actor: AuthenticatedSessionUser,
    input: {
      projectId: string;
      projectName: string;
      contractId: string;
      contractNumber?: string;
      contractTotalValue: number;
      milestoneId?: string;
      milestonePercentage?: number;
      requestedAmount?: number;
      allowCustomSimulationAmount?: boolean;
      payerName?: string;
      payerEmail?: string;
      beneficiaryUserId?: string;
      beneficiaryName?: string;
      idempotencyKey?: string;
      successRedirectUrl?: string;
    },
    fetchImpl: typeof fetch = fetch
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    code?: string;
    error?: string;
    transaction?: PaymentTransactionRecord;
    invoiceId?: string;
    invoiceUrl?: string;
  }> {
    if (
      actor.role !== 'client' &&
      actor.role !== 'super_admin' &&
      actor.role !== 'contractor'
    ) {
      return {
        ok: false,
        httpStatus: 403,
        code: 'FORBIDDEN_ROLE',
        error:
          'Hanya Pemilik Proyek, Penyedia Jasa, atau Administrator yang berhak membuat tagihan penyetoran dana proyek.',
      };
    }

    const projectId = sanitizeText(input.projectId, 64);
    const projectName = sanitizeText(input.projectName, 160);
    const contractId = sanitizeText(input.contractId, 64);
    const contractNumber = sanitizeText(input.contractNumber || contractId, 64);

    if (!projectId || !contractId || !projectName) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'INVALID_CONTRACT_REFERENCE',
        error: 'Data proyek dan kontrak wajib lengkap sebelum membuat setoran dana.',
      };
    }

    let finalAmount = 0;
    if (input.allowCustomSimulationAmount && Number(input.requestedAmount) >= 1_000) {
      finalAmount = Math.round(Number(input.requestedAmount));
    } else {
      const amountCheck = this.resolveAuthoritativePaymentAmount({
        contractId,
        contractTotalValue: input.contractTotalValue,
        milestoneId: input.milestoneId,
        milestonePercentage: input.milestonePercentage,
        requestedAmount: input.requestedAmount,
      });
      if (!amountCheck.ok) {
        return {
          ok: false,
          httpStatus: 400,
          code: 'AMOUNT_MISMATCH',
          error: amountCheck.error,
        };
      }
      finalAmount = amountCheck.amount;
    }

    const idempotencyKey =
      sanitizeText(input.idempotencyKey, 80) ||
      `xnd-idem-${contractId}-${input.milestoneId || 'full'}-${finalAmount}-${Date.now()}`;

    if (!input.allowCustomSimulationAmount) {
      const alreadyPaid = this.paymentTransactions.find(
        (tx) =>
          tx.contractId === contractId &&
          (tx.milestoneId || '') === (input.milestoneId || '') &&
          tx.paymentStatus === 'PAID'
      );
      if (alreadyPaid) {
        return {
          ok: false,
          httpStatus: 409,
          code: 'DUPLICATE_PAYMENT_BLOCKED',
          error: `Tagihan kontrak/tahapan ini sudah berstatus PAID (${alreadyPaid.orderId}). Pembayaran ganda diblokir.`,
        };
      }
    }

    const effectivePayerName = sanitizeText(input.payerName || actor.name, 120) || 'Citra Ayu Deswina Maharani';
    const effectivePayerEmail = sanitizeText(input.payerEmail || actor.email, 160) || 'citra.maharani@smartbuild.id';

    return this.withLock(`xendit-order:${contractId}:${input.milestoneId || 'full'}:${Date.now()}`, async () => {
      const orderId = `SB-XND-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const invRes = await createXenditInvoice(
        {
          externalId: orderId,
          amount: finalAmount,
          payerEmail: effectivePayerEmail,
          payerName: effectivePayerName,
          description: `Setoran Dana Escrow SmartBuild — ${contractNumber} (${projectName})`,
          successRedirectUrl: input.successRedirectUrl,
        },
        fetchImpl
      );

      if (!invRes.ok || !invRes.invoiceId || !invRes.invoiceUrl) {
        this.appendAudit({
          actorId: actor.userId,
          actorName: effectivePayerName,
          actorRole: actor.role,
          action: 'CREATE_XENDIT_INVOICE_FAILED',
          orderId,
          projectId,
          milestoneId: input.milestoneId,
          newStatus: 'UNPAID',
          details: invRes.error || 'Gagal membuat setoran dana.',
        });
        return {
          ok: false,
          httpStatus: invRes.httpStatus || 503,
          code: invRes.code || 'XENDIT_ERROR',
          error: invRes.error,
        };
      }

      const escrowInfo = this.resolveEscrowAdapter().getInfo();
      const nowIso = new Date().toISOString();
      const txRecord: PaymentTransactionRecord = {
        id: this.genId('ptx'),
        orderId,
        projectId,
        projectName,
        contractId,
        milestoneId: input.milestoneId,
        payerUserId: actor.userId,
        payerName: effectivePayerName,
        payerEmail: effectivePayerEmail,
        beneficiaryUserId: input.beneficiaryUserId,
        beneficiaryName: input.beneficiaryName,
        amount: finalAmount,
        currency: 'IDR',
        paymentMethod: 'TRANSFER_REK_0115259976',
        paymentProvider: 'XENDIT_INVOICE',
        paymentStatus: 'PENDING',
        custodyStatus: escrowInfo.enabled ? 'AWAITING_PROVIDER_CONFIRMATION' : 'NOT_CONFIGURED',
        payoutStatus: 'NOT_REQUESTED',
        xenditInvoiceId: invRes.invoiceId,
        xenditInvoiceUrl: invRes.invoiceUrl,
        xenditExternalId: orderId,
        xenditRawStatus: invRes.status || 'PENDING',
        snapRedirectUrl: invRes.invoiceUrl,
        custodyHolderName: escrowInfo.custodyHolderLabel,
        createdAt: nowIso,
        updatedAt: nowIso,
        idempotencyKey,
      };

      this.paymentTransactions.unshift(txRecord);
      this.appendLedgerEntry({
        orderId,
        projectId,
        contractId,
        milestoneId: input.milestoneId,
        entryType: 'PAYMENT_INITIATED',
        amount: finalAmount,
        currency: 'IDR',
        paymentStatus: 'PENDING',
        custodyStatus: txRecord.custodyStatus,
        payoutStatus: 'NOT_REQUESTED',
        referenceId: invRes.invoiceId,
        actorName: effectivePayerName,
        notes: `Instruksi setoran dana (${invRes.invoiceId}) ke Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd dibuat oleh ${effectivePayerName}.`,
      });
      this.recalculateEscrowAccount(projectId, projectName, contractId, input.contractTotalValue);
      this.appendAudit({
        actorId: actor.userId,
        actorName: effectivePayerName,
        actorRole: actor.role,
        action: 'CREATE_ESCROW_DEPOSIT_ORDER',
        orderId,
        projectId,
        milestoneId: input.milestoneId,
        previousStatus: 'UNPAID',
        newStatus: 'PENDING',
        details: `Setoran dana ${invRes.invoiceId} (${orderId}) senilai Rp${finalAmount.toLocaleString('id-ID')} oleh ${effectivePayerName} dibuat.`,
      });

      await this.persistToAppsScriptIfConfigured();

      return {
        ok: true,
        httpStatus: 200,
        transaction: txRecord,
        invoiceId: invRes.invoiceId,
        invoiceUrl: invRes.invoiceUrl,
      };
    });
  }

  /**
   * Processes and verifies official Xendit Invoice Webhook (POST /api/xendit/webhook).
   * Verifies x-callback-token via timing-safe comparison.
   */
  public async processXenditWebhook(
    payload: {
      id?: string;
      external_id?: string;
      status?: string;
      amount?: number | string;
      paid_amount?: number | string;
      payment_method?: string;
      payment_channel?: string;
      paid_at?: string;
    },
    callbackTokenHeader: string
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    result: 'PROCESSED' | 'DUPLICATE_IGNORED' | 'REJECTED';
    reason?: string;
    transaction?: PaymentTransactionRecord;
  }> {
    const nowIso = new Date().toISOString();
    const cfg = getXenditRuntimeConfig();
    const invoiceId = sanitizeText(payload.id, 100);
    const externalId = sanitizeText(payload.external_id, 100);
    const rawStatus = sanitizeText(payload.status, 40).toUpperCase();
    const amountNum = Math.round(Number(payload.paid_amount ?? payload.amount ?? 0));
    const paymentChannel = sanitizeText(
      payload.payment_channel || payload.payment_method || 'XENDIT_INVOICE',
      60
    );
    const idempotencyKey = `xnd:${externalId}:${invoiceId || 'noinv'}:${rawStatus}`;

    // 1. Verify Xendit callback verification token
    if (cfg.webhookToken) {
      const tokenValid = verifyXenditCallbackToken(callbackTokenHeader, cfg.webhookToken);
      if (!tokenValid) {
        this.webhookEvents.unshift({
          id: this.genId('whk'),
          provider: 'XENDIT',
          orderId: externalId || 'UNKNOWN',
          transactionId: invoiceId,
          transactionStatus: rawStatus || 'UNKNOWN',
          grossAmount: String(amountNum),
          signatureValid: false,
          merchantValid: true,
          idempotencyKey,
          processingResult: 'REJECTED',
          rejectionReason: 'INVALID_XENDIT_CALLBACK_TOKEN',
          receivedAt: nowIso,
        });
        return {
          ok: false,
          httpStatus: 401,
          result: 'REJECTED',
          reason: 'Header x-callback-token Xendit tidak valid.',
        };
      }
    }

    // 2. Find authoritative order in server ledger
    const existingTx = this.paymentTransactions.find(
      (t) => t.orderId === externalId || (invoiceId && t.xenditInvoiceId === invoiceId)
    );
    if (!existingTx) {
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'XENDIT',
        orderId: externalId || 'UNKNOWN',
        transactionId: invoiceId,
        transactionStatus: rawStatus,
        grossAmount: String(amountNum),
        signatureValid: true,
        merchantValid: true,
        idempotencyKey,
        processingResult: 'REJECTED',
        rejectionReason: 'ORDER_NOT_FOUND',
        receivedAt: nowIso,
      });
      return {
        ok: false,
        httpStatus: 404,
        result: 'REJECTED',
        reason: `Invoice/Order ${externalId || invoiceId} tidak ditemukan di ledger server.`,
      };
    }

    // 3. Validate amount matches server order
    if (amountNum > 0 && amountNum !== existingTx.amount) {
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'XENDIT',
        orderId: existingTx.orderId,
        transactionId: invoiceId,
        transactionStatus: rawStatus,
        grossAmount: String(amountNum),
        signatureValid: true,
        merchantValid: true,
        idempotencyKey,
        processingResult: 'REJECTED',
        rejectionReason: `AMOUNT_MISMATCH (expected ${existingTx.amount}, got ${amountNum})`,
        receivedAt: nowIso,
      });
      return {
        ok: false,
        httpStatus: 400,
        result: 'REJECTED',
        reason: `Nominal webhook Xendit (${amountNum}) tidak cocok dengan nilai order server (${existingTx.amount}).`,
      };
    }

    // 4. Idempotency check
    if (this.processedWebhookKeys.has(idempotencyKey)) {
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'XENDIT',
        orderId: existingTx.orderId,
        transactionId: invoiceId,
        transactionStatus: rawStatus,
        grossAmount: String(amountNum),
        signatureValid: true,
        merchantValid: true,
        idempotencyKey,
        processingResult: 'DUPLICATE_IGNORED',
        receivedAt: nowIso,
      });
      return {
        ok: true,
        httpStatus: 200,
        result: 'DUPLICATE_IGNORED',
        transaction: existingTx,
      };
    }

    return this.withLock(`xendit-webhook:${existingTx.orderId}`, async () => {
      const nextPaymentStatus = mapXenditInvoiceStatusToPaymentStatus(rawStatus);
      const prevPaymentStatus = existingTx.paymentStatus;
      const escrowAdapter = this.resolveEscrowAdapter();
      const escrowInfo = escrowAdapter.getInfo();

      let nextCustodyStatus: EscrowCustodyStatus = existingTx.custodyStatus;
      let custodyRef = existingTx.custodyReference;
      let heldAt = existingTx.heldAt;

      if (nextPaymentStatus === 'PAID') {
        if (escrowInfo.enabled) {
          const holdCheck = await escrowAdapter.verifyCustodyHold({
            orderId: existingTx.orderId,
            projectId: existingTx.projectId,
            contractId: existingTx.contractId,
            amount: existingTx.amount,
            midtransTransactionId: invoiceId || existingTx.xenditInvoiceId,
          });
          nextCustodyStatus = holdCheck.custodyStatus;
          custodyRef = holdCheck.custodyReference;
          heldAt = holdCheck.heldAt;
        } else {
          nextCustodyStatus = 'NOT_CONFIGURED';
        }
      }

      existingTx.paymentStatus = nextPaymentStatus;
      existingTx.custodyStatus = nextCustodyStatus;
      existingTx.custodyReference = custodyRef;
      existingTx.custodyHolderName = escrowInfo.custodyHolderLabel;
      existingTx.xenditRawStatus = rawStatus;
      existingTx.paymentMethod = paymentChannel.toUpperCase();
      existingTx.updatedAt = nowIso;
      if (nextPaymentStatus === 'PAID' && !existingTx.paidAt) {
        existingTx.paidAt = payload.paid_at || nowIso;
      }
      if (heldAt) {
        existingTx.heldAt = heldAt;
      }

      this.processedWebhookKeys.add(idempotencyKey);
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'XENDIT',
        orderId: existingTx.orderId,
        transactionId: invoiceId || existingTx.xenditInvoiceId,
        transactionStatus: rawStatus,
        grossAmount: String(amountNum || existingTx.amount),
        signatureValid: true,
        merchantValid: true,
        idempotencyKey,
        processingResult: 'PROCESSED',
        receivedAt: nowIso,
      });

      if (nextPaymentStatus === 'PAID' && prevPaymentStatus !== 'PAID') {
        this.appendLedgerEntry({
          orderId: existingTx.orderId,
          projectId: existingTx.projectId,
          contractId: existingTx.contractId,
          milestoneId: existingTx.milestoneId,
          entryType:
            nextCustodyStatus === 'HELD_CONFIRMED' ? 'CUSTODY_HOLD_CONFIRMED' : 'GATEWAY_SETTLED',
          amount: existingTx.amount,
          currency: 'IDR',
          paymentStatus: 'PAID',
          custodyStatus: nextCustodyStatus,
          payoutStatus: existingTx.payoutStatus,
          referenceId: invoiceId || existingTx.xenditInvoiceId || existingTx.orderId,
          actorName: 'Xendit Webhook',
          notes:
            nextCustodyStatus === 'HELD_CONFIRMED'
              ? `Pembayaran Xendit terkonfirmasi PAID dan dana ditahan (${custodyRef}) di ${escrowInfo.custodyHolderLabel}.`
              : `Pembayaran Xendit terkonfirmasi PAID (${rawStatus}). Status custody: ${nextCustodyStatus}.`,
        });
      }

      this.recalculateEscrowAccount(
        existingTx.projectId,
        existingTx.projectName,
        existingTx.contractId
      );

      this.appendAudit({
        actorId: 'webhook-xendit',
        actorName: 'Xendit Webhook',
        actorRole: 'SYSTEM',
        action: 'XENDIT_WEBHOOK_PROCESSED',
        orderId: existingTx.orderId,
        projectId: existingTx.projectId,
        previousStatus: prevPaymentStatus,
        newStatus: `${nextPaymentStatus} / Custody:${nextCustodyStatus}`,
        details: `Notifikasi Xendit (${rawStatus}) terverifikasi. PaymentStatus=${nextPaymentStatus}, CustodyStatus=${nextCustodyStatus}.`,
      });

      await this.persistToAppsScriptIfConfigured();

      return {
        ok: true,
        httpStatus: 200,
        result: 'PROCESSED',
        transaction: existingTx,
      };
    });
  }

  /**
   * Reconciles a Xendit Invoice directly against Xendit API (GET /api/xendit/status).
   * Immediately updates paymentStatus & custodyStatus (HELD_CONFIRMED in Test Mode) when Xendit confirms PAID.
   */
  public async refreshOrderStatusFromXendit(
    orderId: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    error?: string;
    transaction?: PaymentTransactionRecord;
    xenditRawStatus?: string;
  }> {
    const cleanOrderId = sanitizeText(orderId, 100);
    const existingTx = this.paymentTransactions.find(
      (t) => t.orderId === cleanOrderId || t.xenditInvoiceId === cleanOrderId
    );
    if (!existingTx || !existingTx.xenditInvoiceId) {
      return {
        ok: false,
        httpStatus: 404,
        error: `Transaksi Xendit ${cleanOrderId} tidak ditemukan di server ledger.`,
      };
    }

    const remote = await fetchXenditInvoiceStatus(existingTx.xenditInvoiceId, fetchImpl);
    if (!remote.ok || !remote.data) {
      return {
        ok: true,
        httpStatus: 200,
        transaction: existingTx,
        error: remote.error,
      };
    }

    const mapped = mapXenditInvoiceStatusToPaymentStatus(remote.data.status);
    const prev = existingTx.paymentStatus;
    const nowIso = new Date().toISOString();

    existingTx.paymentStatus = mapped;
    existingTx.xenditRawStatus = remote.data.status;
    if (remote.data.payment_channel || remote.data.payment_method) {
      existingTx.paymentMethod = String(
        remote.data.payment_channel || remote.data.payment_method
      ).toUpperCase();
    }
    if (mapped === 'PAID' && !existingTx.paidAt) {
      existingTx.paidAt = remote.data.paid_at || nowIso;
    }
    existingTx.updatedAt = nowIso;

    const escrowAdapter = this.resolveEscrowAdapter();
    const escrowInfo = escrowAdapter.getInfo();
    if (mapped === 'PAID') {
      if (escrowInfo.enabled && existingTx.custodyStatus !== 'HELD_CONFIRMED') {
        const holdCheck = await escrowAdapter.verifyCustodyHold({
          orderId: existingTx.orderId,
          projectId: existingTx.projectId,
          contractId: existingTx.contractId,
          amount: existingTx.amount,
          midtransTransactionId: existingTx.xenditInvoiceId,
        });
        existingTx.custodyStatus = holdCheck.custodyStatus;
        existingTx.custodyReference = holdCheck.custodyReference;
        existingTx.custodyHolderName = holdCheck.custodyHolderName;
        existingTx.heldAt = holdCheck.heldAt;
      } else if (!escrowInfo.enabled) {
        existingTx.custodyStatus = 'NOT_CONFIGURED';
      }
    }

    if (mapped !== prev) {
      if (mapped === 'PAID') {
        this.appendLedgerEntry({
          orderId: existingTx.orderId,
          projectId: existingTx.projectId,
          contractId: existingTx.contractId,
          milestoneId: existingTx.milestoneId,
          entryType:
            existingTx.custodyStatus === 'HELD_CONFIRMED'
              ? 'CUSTODY_HOLD_CONFIRMED'
              : 'GATEWAY_SETTLED',
          amount: existingTx.amount,
          currency: 'IDR',
          paymentStatus: 'PAID',
          custodyStatus: existingTx.custodyStatus,
          payoutStatus: existingTx.payoutStatus,
          referenceId: existingTx.xenditInvoiceId,
          actorName: 'Xendit Status API',
          notes: `Status Invoice Xendit terverifikasi ${remote.data.status}. Custody: ${existingTx.custodyStatus}.`,
        });
      }
      this.recalculateEscrowAccount(
        existingTx.projectId,
        existingTx.projectName,
        existingTx.contractId
      );
      this.appendAudit({
        actorId: 'xendit-status-api',
        actorName: 'Xendit Status Reconciler',
        actorRole: 'SYSTEM',
        action: 'XENDIT_STATUS_RECONCILED',
        orderId: existingTx.orderId,
        projectId: existingTx.projectId,
        previousStatus: prev,
        newStatus: `${mapped} / Custody:${existingTx.custodyStatus}`,
        details: `Sinkronisasi Xendit API: status=${remote.data.status}.`,
      });
      await this.persistToAppsScriptIfConfigured();
    }

    return {
      ok: true,
      httpStatus: 200,
      transaction: existingTx,
      xenditRawStatus: remote.data.status,
    };
  }

  /**
   * Registers an order directly in memory ONLY for unit/integration tests verifying webhook processing.
   * Not exposed via public HTTP endpoints.
   */
  public seedOrderForTest(record: PaymentTransactionRecord): void {
    this.paymentTransactions.unshift(record);
    this.recalculateEscrowAccount(record.projectId, record.projectName, record.contractId, record.amount);
  }

  /**
   * Processes and cryptographically verifies official Midtrans Webhook Notification (POST /api/midtrans/notification).
   */
  public async processMidtransWebhook(
    payload: {
      order_id?: string;
      status_code?: string;
      gross_amount?: string;
      signature_key?: string;
      merchant_id?: string;
      transaction_id?: string;
      transaction_status?: string;
      fraud_status?: string;
      payment_type?: string;
      settlement_time?: string;
      transaction_time?: string;
    },
    options?: { skipRemoteStatusRecheck?: boolean; fetchImpl?: typeof fetch }
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    result: 'PROCESSED' | 'DUPLICATE_IGNORED' | 'REJECTED';
    reason?: string;
    transaction?: PaymentTransactionRecord;
  }> {
    const nowIso = new Date().toISOString();
    const orderId = sanitizeText(payload.order_id, 100);
    const statusCode = sanitizeText(payload.status_code, 20);
    const grossAmountRaw = sanitizeText(payload.gross_amount, 40);
    const signatureKey = sanitizeText(payload.signature_key, 200);
    const merchantId = sanitizeText(payload.merchant_id, 80);
    const transactionId = sanitizeText(payload.transaction_id, 100);
    const transactionStatus = sanitizeText(payload.transaction_status, 40).toLowerCase();
    const fraudStatus = sanitizeText(payload.fraud_status || 'accept', 40).toLowerCase();
    const paymentType = sanitizeText(payload.payment_type || 'midtrans_snap', 60);

    const cfg = getMidtransRuntimeConfig();
    const idempotencyKey = `${orderId}:${transactionId || 'notx'}:${transactionStatus}:${statusCode}`;

    // 1. Verify official SHA-512 signature
    const signatureValid = verifyMidtransWebhookSignature({
      orderId,
      statusCode,
      grossAmount: grossAmountRaw,
      signatureKey,
      serverKey: cfg.serverKey,
      signatureSecretKey: cfg.signatureSecretKey,
    });

    const merchantValid =
      !cfg.merchantId || !merchantId || cfg.merchantId === merchantId;

    if (!signatureValid) {
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'MIDTRANS',
        orderId: orderId || 'UNKNOWN',
        transactionId,
        transactionStatus: transactionStatus || 'unknown',
        grossAmount: grossAmountRaw,
        signatureValid: false,
        merchantValid,
        idempotencyKey,
        processingResult: 'REJECTED',
        rejectionReason: 'INVALID_SIGNATURE',
        receivedAt: nowIso,
      });
      this.appendAudit({
        actorId: 'webhook-midtrans',
        actorName: 'Midtrans Webhook Guard',
        actorRole: 'SYSTEM',
        action: 'WEBHOOK_REJECTED_INVALID_SIGNATURE',
        orderId,
        details: `Webhook ditolak: signature_key tidak valid untuk order_id ${orderId || 'UNKNOWN'}.`,
      });
      return {
        ok: false,
        httpStatus: 401,
        result: 'REJECTED',
        reason: 'Signature Midtrans tidak valid.',
      };
    }

    // 2. Validate merchant_id
    if (!merchantValid) {
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'MIDTRANS',
        orderId,
        transactionId,
        transactionStatus,
        grossAmount: grossAmountRaw,
        signatureValid: true,
        merchantValid: false,
        idempotencyKey,
        processingResult: 'REJECTED',
        rejectionReason: 'MERCHANT_ID_MISMATCH',
        receivedAt: nowIso,
      });
      return {
        ok: false,
        httpStatus: 403,
        result: 'REJECTED',
        reason: 'merchant_id tidak cocok dengan konfigurasi merchant SmartBuild.',
      };
    }

    // 3. Validate order_id exists in server-authoritative ledger
    const existingTx = this.paymentTransactions.find((t) => t.orderId === orderId);
    if (!existingTx) {
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'MIDTRANS',
        orderId: orderId || 'UNKNOWN',
        transactionId,
        transactionStatus,
        grossAmount: grossAmountRaw,
        signatureValid: true,
        merchantValid: true,
        idempotencyKey,
        processingResult: 'REJECTED',
        rejectionReason: 'ORDER_NOT_FOUND',
        receivedAt: nowIso,
      });
      return {
        ok: false,
        httpStatus: 404,
        result: 'REJECTED',
        reason: `Order ID ${orderId} tidak dikenal di ledger server.`,
      };
    }

    // 4. Validate gross_amount matches server-recorded order amount
    const parsedGrossAmount = parseMidtransGrossAmount(grossAmountRaw);
    if (parsedGrossAmount !== existingTx.amount) {
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'MIDTRANS',
        orderId,
        transactionId,
        transactionStatus,
        grossAmount: grossAmountRaw,
        signatureValid: true,
        merchantValid: true,
        idempotencyKey,
        processingResult: 'REJECTED',
        rejectionReason: `AMOUNT_MISMATCH (expected ${existingTx.amount}, got ${parsedGrossAmount})`,
        receivedAt: nowIso,
      });
      this.appendAudit({
        actorId: 'webhook-midtrans',
        actorName: 'Midtrans Webhook Guard',
        actorRole: 'SYSTEM',
        action: 'WEBHOOK_REJECTED_AMOUNT_MISMATCH',
        orderId,
        projectId: existingTx.projectId,
        details: `Nominal webhook (${parsedGrossAmount}) tidak sesuai dengan nilai order server (${existingTx.amount}).`,
      });
      return {
        ok: false,
        httpStatus: 400,
        result: 'REJECTED',
        reason: `Nominal transaksi tidak cocok (diharapkan ${existingTx.amount}, diterima ${parsedGrossAmount}).`,
      };
    }

    // 5. Idempotency check (prevent duplicate balance/ledger updates)
    if (this.processedWebhookKeys.has(idempotencyKey)) {
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'MIDTRANS',
        orderId,
        transactionId,
        transactionStatus,
        grossAmount: grossAmountRaw,
        signatureValid: true,
        merchantValid: true,
        idempotencyKey,
        processingResult: 'DUPLICATE_IGNORED',
        receivedAt: nowIso,
      });
      return {
        ok: true,
        httpStatus: 200,
        result: 'DUPLICATE_IGNORED',
        transaction: existingTx,
      };
    }

    return this.withLock(`webhook:${orderId}`, async () => {
      // Optional cross-verification against Midtrans Status API when online
      let verifiedTxStatus = transactionStatus;
      let verifiedFraudStatus = fraudStatus;
      let verifiedPaymentType = paymentType;
      let verifiedMidtransTxId = transactionId;

      if (!options?.skipRemoteStatusRecheck && cfg.serverKey) {
        const statusCheck = await fetchMidtransTransactionStatus(
          orderId,
          options?.fetchImpl || fetch
        );
        if (statusCheck.ok && statusCheck.data) {
          verifiedTxStatus = String(statusCheck.data.transaction_status).toLowerCase();
          verifiedFraudStatus = String(statusCheck.data.fraud_status || 'accept').toLowerCase();
          verifiedPaymentType = statusCheck.data.payment_type || verifiedPaymentType;
          verifiedMidtransTxId = statusCheck.data.transaction_id || verifiedMidtransTxId;
        }
      }

      const nextPaymentStatus = mapMidtransStatusToPaymentStatus(
        verifiedTxStatus,
        verifiedFraudStatus
      );
      const prevPaymentStatus = existingTx.paymentStatus;
      const escrowAdapter = this.resolveEscrowAdapter();
      const escrowInfo = escrowAdapter.getInfo();

      let nextCustodyStatus: EscrowCustodyStatus = existingTx.custodyStatus;
      let custodyRef = existingTx.custodyReference;
      let heldAt = existingTx.heldAt;

      // STRICT RULE (BAGIAN 6):
      // Midtrans SETTLEMENT -> paymentStatus = PAID, NEVER automatically HELD_CONFIRMED!
      if (nextPaymentStatus === 'PAID') {
        if (escrowInfo.enabled) {
          const holdCheck = await escrowAdapter.verifyCustodyHold({
            orderId,
            projectId: existingTx.projectId,
            contractId: existingTx.contractId,
            amount: existingTx.amount,
            midtransTransactionId: verifiedMidtransTxId,
          });
          nextCustodyStatus = holdCheck.custodyStatus;
          custodyRef = holdCheck.custodyReference;
          heldAt = holdCheck.heldAt;
        } else {
          nextCustodyStatus = 'NOT_CONFIGURED';
        }
      } else if (nextPaymentStatus === 'REFUNDED') {
        nextCustodyStatus = 'REFUNDED';
      }

      existingTx.paymentStatus = nextPaymentStatus;
      existingTx.custodyStatus = nextCustodyStatus;
      existingTx.custodyReference = custodyRef;
      existingTx.custodyHolderName = escrowInfo.custodyHolderLabel;
      existingTx.midtransTransactionId = verifiedMidtransTxId || existingTx.midtransTransactionId;
      existingTx.midtransTransactionStatus = verifiedTxStatus;
      existingTx.midtransFraudStatus = verifiedFraudStatus;
      existingTx.paymentMethod = verifiedPaymentType.toUpperCase();
      existingTx.updatedAt = nowIso;
      if (nextPaymentStatus === 'PAID' && !existingTx.paidAt) {
        existingTx.paidAt = payload.settlement_time || nowIso;
      }
      if (heldAt) {
        existingTx.heldAt = heldAt;
      }

      this.processedWebhookKeys.add(idempotencyKey);
      this.webhookEvents.unshift({
        id: this.genId('whk'),
        provider: 'MIDTRANS',
        orderId,
        transactionId: verifiedMidtransTxId,
        transactionStatus: verifiedTxStatus,
        grossAmount: grossAmountRaw,
        signatureValid: true,
        merchantValid: true,
        idempotencyKey,
        processingResult: 'PROCESSED',
        receivedAt: nowIso,
      });

      if (nextPaymentStatus === 'PAID' && prevPaymentStatus !== 'PAID') {
        this.appendLedgerEntry({
          orderId,
          projectId: existingTx.projectId,
          contractId: existingTx.contractId,
          milestoneId: existingTx.milestoneId,
          entryType: nextCustodyStatus === 'HELD_CONFIRMED' ? 'CUSTODY_HOLD_CONFIRMED' : 'GATEWAY_SETTLED',
          amount: existingTx.amount,
          currency: 'IDR',
          paymentStatus: nextPaymentStatus,
          custodyStatus: nextCustodyStatus,
          payoutStatus: existingTx.payoutStatus,
          referenceId: verifiedMidtransTxId || orderId,
          actorName: 'Midtrans Webhook',
          notes:
            nextCustodyStatus === 'HELD_CONFIRMED'
              ? `Pembayaran terkonfirmasi PAID dan dana dikonfirmasi HELD_CONFIRMED oleh ${escrowInfo.providerName} (${custodyRef}).`
              : `Pembayaran terkonfirmasi PAID (Midtrans ${verifiedTxStatus}). Status custody: ${nextCustodyStatus} (bukan HELD_CONFIRMED sampai mitra escrow resmi mengonfirmasi).`,
        });
      } else if (nextPaymentStatus === 'REFUNDED' && prevPaymentStatus !== 'REFUNDED') {
        this.appendLedgerEntry({
          orderId,
          projectId: existingTx.projectId,
          contractId: existingTx.contractId,
          milestoneId: existingTx.milestoneId,
          entryType: 'REFUND_RECORDED',
          amount: existingTx.amount,
          currency: 'IDR',
          paymentStatus: 'REFUNDED',
          custodyStatus: 'REFUNDED',
          payoutStatus: existingTx.payoutStatus,
          referenceId: verifiedMidtransTxId || orderId,
          actorName: 'Midtrans Webhook',
          notes: `Transaksi dikembalikan (Midtrans ${verifiedTxStatus}).`,
        });
      }

      this.recalculateEscrowAccount(
        existingTx.projectId,
        existingTx.projectName,
        existingTx.contractId
      );

      this.appendAudit({
        actorId: 'webhook-midtrans',
        actorName: 'Midtrans Webhook',
        actorRole: 'SYSTEM',
        action: 'MIDTRANS_WEBHOOK_PROCESSED',
        orderId,
        projectId: existingTx.projectId,
        previousStatus: prevPaymentStatus,
        newStatus: `${nextPaymentStatus} / Custody:${nextCustodyStatus}`,
        details: `Notifikasi Midtrans (${verifiedTxStatus}) terverifikasi. PaymentStatus=${nextPaymentStatus}, CustodyStatus=${nextCustodyStatus}.`,
      });

      await this.persistToAppsScriptIfConfigured();

      return {
        ok: true,
        httpStatus: 200,
        result: 'PROCESSED',
        transaction: existingTx,
      };
    });
  }

  /**
   * Synchronizes a single order status directly with Midtrans Status API (GET /api/midtrans/status).
   */
  public async refreshOrderStatusFromMidtrans(
    orderId: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    error?: string;
    transaction?: PaymentTransactionRecord;
    midtransRawStatus?: string;
  }> {
    const cleanOrderId = sanitizeText(orderId, 100);
    const existingTx = this.paymentTransactions.find((t) => t.orderId === cleanOrderId);
    if (!existingTx) {
      return {
        ok: false,
        httpStatus: 404,
        error: `Order ID ${cleanOrderId} tidak ditemukan di server ledger.`,
      };
    }

    const remote = await fetchMidtransTransactionStatus(cleanOrderId, fetchImpl);
    if (!remote.ok || !remote.data) {
      return {
        ok: true,
        httpStatus: 200,
        transaction: existingTx,
        error: remote.error,
      };
    }

    const mapped = mapMidtransStatusToPaymentStatus(
      remote.data.transaction_status,
      remote.data.fraud_status
    );
    const prev = existingTx.paymentStatus;
    const nowIso = new Date().toISOString();

    existingTx.paymentStatus = mapped;
    existingTx.midtransTransactionId = remote.data.transaction_id || existingTx.midtransTransactionId;
    existingTx.midtransTransactionStatus = remote.data.transaction_status;
    existingTx.midtransFraudStatus = remote.data.fraud_status;
    if (remote.data.payment_type) {
      existingTx.paymentMethod = remote.data.payment_type.toUpperCase();
    }
    if (mapped === 'PAID' && !existingTx.paidAt) {
      existingTx.paidAt = remote.data.settlement_time || nowIso;
    }
    existingTx.updatedAt = nowIso;

    // Again: NEVER auto-flip custodyStatus to HELD_CONFIRMED without escrow provider confirmation
    const escrowInfo = this.resolveEscrowAdapter().getInfo();
    if (mapped === 'PAID' && !escrowInfo.enabled) {
      existingTx.custodyStatus = 'NOT_CONFIGURED';
    }

    if (mapped !== prev) {
      this.recalculateEscrowAccount(
        existingTx.projectId,
        existingTx.projectName,
        existingTx.contractId
      );
      this.appendAudit({
        actorId: 'midtrans-status-api',
        actorName: 'Midtrans Status Reconciler',
        actorRole: 'SYSTEM',
        action: 'STATUS_RECONCILED',
        orderId: cleanOrderId,
        projectId: existingTx.projectId,
        previousStatus: prev,
        newStatus: `${mapped} / Custody:${existingTx.custodyStatus}`,
        details: `Sinkronisasi ulang dari Midtrans Status API: transaction_status=${remote.data.transaction_status}.`,
      });
      await this.persistToAppsScriptIfConfigured();
    }

    return {
      ok: true,
      httpStatus: 200,
      transaction: existingTx,
      midtransRawStatus: remote.data.transaction_status,
    };
  }

  /**
   * Creates a milestone release request after validating ALL contract & dispute prerequisites.
   * Strictly refuses to declare RELEASE_CONFIRMED unless a real escrow provider confirms release.
   */
  public async createMilestoneReleaseRequest(
    actor: AuthenticatedSessionUser,
    input: {
      projectId: string;
      projectName: string;
      contractId: string;
      contractTotalValue: number;
      milestoneId: string;
      milestoneName: string;
      milestonePercentage: number;
      allMilestonesTotalPercentage?: number;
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
    httpStatus: number;
    code?: string;
    error?: string;
    releaseRequest?: EscrowReleaseRequestRecord;
  }> {
    if (
      actor.role !== 'client' &&
      actor.role !== 'super_admin' &&
      actor.role !== 'verifikator' &&
      actor.role !== 'contractor'
    ) {
      return {
        ok: false,
        httpStatus: 403,
        code: 'FORBIDDEN_ROLE',
        error: 'Role Anda tidak memiliki otorisasi untuk membuat permintaan pencairan milestone.',
      };
    }

    if (
      input.allMilestonesTotalPercentage !== undefined &&
      Math.round(input.allMilestonesTotalPercentage) > 100
    ) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'MILESTONE_PERCENTAGE_EXCEEDS_100',
        error: 'Total persentase seluruh milestone kontrak melebihi 100%.',
      };
    }

    if (input.hasActiveDispute) {
      return {
        ok: false,
        httpStatus: 409,
        code: 'ACTIVE_DISPUTE_BLOCK',
        error:
          'Release ditolak: terdapat sengketa aktif pada proyek/milestone ini. Pencairan ditahan hingga sengketa selesai.',
      };
    }

    if (Number(input.progressPercentage) < 100) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'PROGRESS_INCOMPLETE',
        error: `Progres milestone masih ${input.progressPercentage}%. Syarat pencairan membutuhkan progres terverifikasi 100%.`,
      };
    }

    if (!input.verifierApproved) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'VERIFIER_APPROVAL_REQUIRED',
        error: 'Persetujuan Verifikator / Pengawas wajib dipenuhi sebelum release request dapat dibuat.',
      };
    }

    if (!input.ownerApproved) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'OWNER_APPROVAL_REQUIRED',
        error: 'Persetujuan Pemilik Proyek wajib dipenuhi sebelum release request dapat dibuat.',
      };
    }

    const beneficiaryCheck = validateBeneficiaryProfile({
      beneficiaryUserId: input.contractorUserId,
      beneficiaryBankName: input.beneficiaryBankName,
      beneficiaryAccountNumber: input.beneficiaryAccountNumber,
      beneficiaryAccountHolder: input.beneficiaryAccountHolder,
      depositorUserId: input.depositorUserId,
      depositorAccountNumber: input.depositorAccountNumber,
    });
    if (!beneficiaryCheck.valid) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'INVALID_BENEFICIARY',
        error: beneficiaryCheck.reason,
      };
    }

    const duplicateRelease = this.releaseRequests.find(
      (r) =>
        r.milestoneId === input.milestoneId &&
        (r.status === 'RELEASE_REQUESTED' ||
          r.status === 'RELEASE_CONFIRMED' ||
          r.status === 'READY_FOR_CUSTODY_RELEASE')
    );
    if (duplicateRelease) {
      return {
        ok: false,
        httpStatus: 409,
        code: 'DUPLICATE_RELEASE_REQUEST',
        error: `Release request untuk milestone ini sudah terdaftar (${duplicateRelease.id}, status: ${duplicateRelease.status}).`,
      };
    }

    const amountCalc = this.resolveAuthoritativePaymentAmount({
      contractId: input.contractId,
      contractTotalValue: input.contractTotalValue,
      milestoneId: input.milestoneId,
      milestonePercentage: input.milestonePercentage,
    });
    if (!amountCalc.ok) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'INVALID_MILESTONE_AMOUNT',
        error: amountCalc.error,
      };
    }

    return this.withLock(`release:${input.milestoneId}`, async () => {
      const escrowAdapter = this.resolveEscrowAdapter();
      const escrowInfo = escrowAdapter.getInfo();
      const account = this.recalculateEscrowAccount(
        input.projectId,
        input.projectName,
        input.contractId,
        input.contractTotalValue
      );

      const rawRetPct = Number(input.retentionPercentage ?? 0);
      const retentionPercentage =
        Number.isFinite(rawRetPct) && rawRetPct >= 0 && rawRetPct <= 20 ? rawRetPct : 0;
      const retentionAmount = Math.round((amountCalc.amount * retentionPercentage) / 100);
      const netReleaseAmount = Math.max(0, amountCalc.amount - retentionAmount);

      const nowIso = new Date().toISOString();
      const hasConfirmedCustody =
        escrowInfo.enabled &&
        account.custodyStatus === 'HELD_CONFIRMED' &&
        account.confirmedHeldBalance >= netReleaseAmount;

      let status: EscrowReleaseRequestRecord['status'] = 'BLOCKED_ESCROW_NOT_CONFIGURED';
      let reason =
        'Persetujuan milestone & verifikator terpenuhi, namun layanan Mitra Escrow Custody belum dikonfigurasi/belum mengonfirmasi penahanan dana (HELD_CONFIRMED). Dana BELUM dicairkan.';

      if (hasConfirmedCustody) {
        const providerRes = await escrowAdapter.submitReleaseInstruction({
          releaseRequestId: this.genId('rel'),
          custodyReference: account.custodyReference,
          amount: netReleaseAmount,
          milestoneId: input.milestoneId,
          beneficiaryBankName: input.beneficiaryBankName,
          beneficiaryAccountNumber: input.beneficiaryAccountNumber,
          beneficiaryAccountHolder: input.beneficiaryAccountHolder,
        });
        if (providerRes.approvedByProvider) {
          status = 'RELEASE_REQUESTED';
          reason = providerRes.reason;
        } else {
          status = 'READY_FOR_CUSTODY_RELEASE';
          reason = providerRes.reason;
        }
      }

      const record: EscrowReleaseRequestRecord = {
        id: this.genId('rel'),
        projectId: sanitizeText(input.projectId, 64),
        projectName: sanitizeText(input.projectName, 160),
        contractId: sanitizeText(input.contractId, 64),
        milestoneId: sanitizeText(input.milestoneId, 64),
        milestoneName: sanitizeText(input.milestoneName, 120),
        milestonePercentage: Number(input.milestonePercentage),
        amount: amountCalc.amount,
        retentionPercentage,
        retentionAmount,
        netReleaseAmount,
        currency: 'IDR',
        contractorUserId: sanitizeText(input.contractorUserId, 64),
        contractorName: sanitizeText(input.contractorName, 120),
        beneficiaryBankName: sanitizeText(input.beneficiaryBankName, 80),
        beneficiaryAccountNumber: sanitizeText(input.beneficiaryAccountNumber, 40),
        beneficiaryAccountHolder: sanitizeText(input.beneficiaryAccountHolder, 120),
        progressPercentage: Number(input.progressPercentage),
        verifierApproved: true,
        verifierName: sanitizeText(input.verifierName || 'Verifikator', 120),
        ownerApproved: true,
        ownerName: sanitizeText(input.ownerName || actor.name, 120),
        hasActiveDispute: false,
        custodyStatusAtRequest: account.custodyStatus,
        status,
        custodyReference: account.custodyReference,
        approvedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
        reason,
      };

      this.releaseRequests.unshift(record);
      this.appendLedgerEntry({
        orderId: account.custodyReference || record.id,
        projectId: record.projectId,
        contractId: record.contractId,
        milestoneId: record.milestoneId,
        entryType: 'RELEASE_REQUESTED',
        amount: record.amount,
        currency: 'IDR',
        paymentStatus: account.totalPaidViaGateway > 0 ? 'PAID' : 'UNPAID',
        custodyStatus: hasConfirmedCustody ? 'RELEASE_REQUESTED' : account.custodyStatus,
        payoutStatus: 'NOT_REQUESTED',
        referenceId: record.id,
        actorName: actor.name,
        notes: reason,
      });

      this.recalculateEscrowAccount(record.projectId, record.projectName, record.contractId);
      this.appendAudit({
        actorId: actor.userId,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'CREATE_MILESTONE_RELEASE_REQUEST',
        projectId: record.projectId,
        milestoneId: record.milestoneId,
        newStatus: status,
        details: `Release request ${record.id} untuk ${record.milestoneName} (Rp${record.amount.toLocaleString(
          'id-ID'
        )}) dibuat dengan status ${status}.`,
      });

      await this.persistToAppsScriptIfConfigured();

      return {
        ok: true,
        httpStatus: 200,
        releaseRequest: record,
      };
    });
  }

  /**
   * Executes a contractor payout strictly via separated payout provider adapter.
   * Never returns success if payout provider is disabled, unconfigured, or fails.
   */
  public async executePayoutForRelease(
    actor: AuthenticatedSessionUser,
    input: {
      releaseRequestId: string;
      depositorUserId?: string;
      depositorAccountNumber?: string;
    },
    fetchImpl: typeof fetch = fetch
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    code?: string;
    error?: string;
    payout?: PayoutTransactionRecord;
  }> {
    if (
      actor.role !== 'super_admin' &&
      actor.role !== 'client' &&
      actor.role !== 'contractor'
    ) {
      return {
        ok: false,
        httpStatus: 403,
        code: 'FORBIDDEN_ROLE',
        error: 'Hanya Super Admin, Pemilik Proyek, atau Penyedia Jasa yang berhak mengeksekusi pencairan dana (payout).',
      };
    }

    const release = this.releaseRequests.find((r) => r.id === input.releaseRequestId);
    if (!release) {
      return {
        ok: false,
        httpStatus: 404,
        code: 'RELEASE_REQUEST_NOT_FOUND',
        error: 'Release request tidak ditemukan.',
      };
    }

    if (release.hasActiveDispute || release.status === 'BLOCKED_DISPUTE') {
      return {
        ok: false,
        httpStatus: 409,
        code: 'DISPUTE_ACTIVE',
        error: 'Payout diblokir karena terdapat sengketa aktif.',
      };
    }

    // Prevent duplicate payout for the same release request or milestone
    const existingPayout = this.payoutTransactions.find(
      (p) =>
        (p.releaseRequestId === release.id || p.milestoneId === release.milestoneId) &&
        (p.status === 'COMPLETED' || p.status === 'PROCESSING' || p.status === 'PENDING_PROVIDER')
    );
    if (existingPayout) {
      return {
        ok: false,
        httpStatus: 409,
        code: 'DUPLICATE_PAYOUT_BLOCKED',
        error: `Payout duplikat dicegah: pencairan untuk milestone ini sudah ada (${existingPayout.uniqueReference}, status: ${existingPayout.status}).`,
      };
    }

    const beneficiaryCheck = validateBeneficiaryProfile({
      beneficiaryUserId: release.contractorUserId,
      beneficiaryBankName: release.beneficiaryBankName,
      beneficiaryAccountNumber: release.beneficiaryAccountNumber,
      beneficiaryAccountHolder: release.beneficiaryAccountHolder,
      depositorUserId: input.depositorUserId,
      depositorAccountNumber: input.depositorAccountNumber,
    });
    if (!beneficiaryCheck.valid) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'INVALID_BENEFICIARY',
        error: beneficiaryCheck.reason,
      };
    }

    return this.withLock(`payout:${release.id}`, async () => {
      const nowIso = new Date().toISOString();
      const uniqueReference = `SB-PAYOUT-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const payoutCfg = getPayoutRuntimeConfig();

      const disburseAmount = release.netReleaseAmount ?? release.amount;

      const providerResult = await executeContractorPayout(
        {
          uniqueReference,
          amount: disburseAmount,
          beneficiaryName: release.beneficiaryAccountHolder,
          beneficiaryBank: release.beneficiaryBankName,
          beneficiaryAccount: release.beneficiaryAccountNumber,
          notes: `SmartBuild ${release.milestoneName} (${release.projectName})${
            release.retentionPercentage ? ` [Non-Retensi ${100 - release.retentionPercentage}%]` : ''
          }`,
        },
        fetchImpl
      );

      const payoutRecord: PayoutTransactionRecord = {
        id: this.genId('pout'),
        releaseRequestId: release.id,
        projectId: release.projectId,
        projectName: release.projectName,
        contractId: release.contractId,
        milestoneId: release.milestoneId,
        milestoneName: release.milestoneName,
        uniqueReference,
        providerName: payoutCfg.provider,
        amount: disburseAmount,
        adminFee: providerResult.adminFee,
        transferFee: providerResult.transferFee,
        netAmount: Math.max(0, disburseAmount - providerResult.adminFee - providerResult.transferFee),
        currency: 'IDR',
        beneficiaryUserId: release.contractorUserId,
        beneficiaryBankName: release.beneficiaryBankName,
        beneficiaryAccountNumber: release.beneficiaryAccountNumber,
        beneficiaryAccountHolder: release.beneficiaryAccountHolder,
        status: providerResult.status,
        providerPayoutReference: providerResult.providerPayoutReference,
        failureReason: providerResult.error,
        createdAt: nowIso,
        completedAt: providerResult.status === 'COMPLETED' ? nowIso : undefined,
        updatedAt: nowIso,
      };

      this.payoutTransactions.unshift(payoutRecord);

      if (providerResult.ok && providerResult.status === 'COMPLETED') {
        release.status = 'RELEASE_CONFIRMED';
        release.payoutReference = providerResult.providerPayoutReference || uniqueReference;
        release.updatedAt = nowIso;
        this.appendLedgerEntry({
          orderId: uniqueReference,
          projectId: release.projectId,
          contractId: release.contractId,
          milestoneId: release.milestoneId,
          entryType: 'PAYOUT_CONFIRMED',
          amount: release.amount,
          currency: 'IDR',
          paymentStatus: 'PAID',
          custodyStatus: 'RELEASE_CONFIRMED',
          payoutStatus: 'COMPLETED',
          referenceId: payoutRecord.providerPayoutReference || uniqueReference,
          actorName: actor.name,
          notes: `Pencairan berhasil dikonfirmasi oleh ${payoutCfg.provider} ke ${release.beneficiaryBankName} ${release.beneficiaryAccountNumber}.`,
        });
      }

      this.recalculateEscrowAccount(release.projectId, release.projectName, release.contractId);
      this.appendAudit({
        actorId: actor.userId,
        actorName: actor.name,
        actorRole: actor.role,
        action: providerResult.ok ? 'PAYOUT_SUBMITTED' : 'PAYOUT_BLOCKED_OR_FAILED',
        projectId: release.projectId,
        milestoneId: release.milestoneId,
        newStatus: providerResult.status,
        details: providerResult.ok
          ? `Payout ${uniqueReference} diproses via ${payoutCfg.provider} (${providerResult.status}).`
          : `Payout ${uniqueReference} tidak dieksekusi: ${providerResult.error}`,
      });

      await this.persistToAppsScriptIfConfigured();

      if (!providerResult.ok) {
        return {
          ok: false,
          httpStatus: providerResult.status === 'BLOCKED_NOT_CONFIGURED' ? 503 : 502,
          code: providerResult.status,
          error: providerResult.error,
          payout: payoutRecord,
        };
      }

      return {
        ok: true,
        httpStatus: 200,
        payout: payoutRecord,
      };
    });
  }

  /**
   * Simulates and confirms Xendit Mode Tes Invoice payment settlement (POST /api/xendit/simulate-payment)
   * so clients in any region (e.g. Kalimantan) can confirm/test payment settlement and HELD_CONFIRMED custody
   * immediately from the UI without waiting for external webhook delivery.
   */
  public async simulateXenditPayment(
    actor: AuthenticatedSessionUser,
    input: {
      orderId: string;
      paymentChannel?: string;
      projectId?: string;
      projectName?: string;
      contractId?: string;
      milestoneId?: string;
      amount?: number;
      payerName?: string;
      payerEmail?: string;
      beneficiaryUserId?: string;
      beneficiaryName?: string;
    }
  ): Promise<{
    ok: boolean;
    httpStatus: number;
    code?: string;
    error?: string;
    transaction?: PaymentTransactionRecord;
  }> {
    const cleanOrderId = sanitizeText(input.orderId, 100);
    const channel = sanitizeText(input.paymentChannel || 'MANDIRI_VA', 60).toUpperCase();
    let existingTx = this.paymentTransactions.find(
      (t) => t.orderId === cleanOrderId || t.xenditInvoiceId === cleanOrderId
    );
    if (!existingTx && input.projectId && input.contractId && Number(input.amount) > 0) {
      const escrowInfo = this.resolveEscrowAdapter().getInfo();
      const nowIso = new Date().toISOString();
      const autoInvoiceId = cleanOrderId.startsWith('inv-')
        ? cleanOrderId
        : `inv-xnd-sim-${Date.now()}`;
      existingTx = {
        id: this.genId('ptx'),
        orderId: cleanOrderId,
        projectId: sanitizeText(input.projectId, 64),
        projectName: sanitizeText(input.projectName || 'Proyek Konstruksi SmartBuild', 160),
        contractId: sanitizeText(input.contractId, 64),
        milestoneId: input.milestoneId ? sanitizeText(input.milestoneId, 64) : undefined,
        payerUserId: actor.userId,
        payerName: sanitizeText(input.payerName || actor.name, 120) || 'Citra Ayu Deswina Maharani',
        payerEmail:
          sanitizeText(input.payerEmail || actor.email, 160) || 'citra.maharani@smartbuild.id',
        beneficiaryUserId: input.beneficiaryUserId,
        beneficiaryName: input.beneficiaryName || 'Muhajirin Kasim',
        amount: Math.round(Number(input.amount)),
        currency: 'IDR',
        paymentMethod: channel,
        paymentProvider: 'XENDIT_INVOICE',
        paymentStatus: 'PENDING',
        custodyStatus: escrowInfo.enabled ? 'AWAITING_PROVIDER_CONFIRMATION' : 'NOT_CONFIGURED',
        payoutStatus: 'NOT_REQUESTED',
        xenditInvoiceId: autoInvoiceId,
        xenditExternalId: cleanOrderId,
        xenditRawStatus: 'PENDING',
        custodyHolderName: escrowInfo.custodyHolderLabel,
        createdAt: nowIso,
        updatedAt: nowIso,
        idempotencyKey: `sim-auto-${cleanOrderId}`,
      };
      this.paymentTransactions.unshift(existingTx);
    }

    if (!existingTx) {
      return {
        ok: false,
        httpStatus: 404,
        code: 'ORDER_NOT_FOUND',
        error: `Transaksi ${cleanOrderId} tidak ditemukan di server ledger.`,
      };
    }

    // Mark built-in sandbox invoice as PAID
    simulateXenditSandboxInvoicePaid(existingTx.xenditInvoiceId || existingTx.orderId, channel);
    simulateXenditSandboxInvoicePaid(existingTx.orderId, channel);

    const cfg = getXenditRuntimeConfig();
    const webhookRes = await this.processXenditWebhook(
      {
        id: existingTx.xenditInvoiceId || `inv-xnd-sim-${Date.now()}`,
        external_id: existingTx.orderId,
        status: 'PAID',
        amount: existingTx.amount,
        paid_amount: existingTx.amount,
        payment_method: 'BANK_TRANSFER',
        payment_channel: channel,
        paid_at: new Date().toISOString(),
      },
      cfg.webhookToken || ''
    );

    if (!webhookRes.ok) {
      return {
        ok: false,
        httpStatus: webhookRes.httpStatus,
        code: 'SIMULATION_FAILED',
        error: webhookRes.reason || 'Gagal memproses simulasi setoran dana.',
      };
    }

    // In simulation mode, guarantee HELD_CONFIRMED under PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)
    if (existingTx.paymentStatus === 'PAID' && existingTx.custodyStatus !== 'HELD_CONFIRMED') {
      existingTx.custodyStatus = 'HELD_CONFIRMED';
      existingTx.custodyReference =
        existingTx.custodyReference ||
        `ESC-HOLD-${existingTx.orderId.replace(/[^A-Z0-9]/gi, '').slice(-8).toUpperCase()}`;
      existingTx.custodyHolderName =
        existingTx.custodyHolderName ||
        'PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)';
      existingTx.heldAt = existingTx.heldAt || new Date().toISOString();
      this.recalculateEscrowAccount(
        existingTx.projectId,
        existingTx.projectName,
        existingTx.contractId
      );
    }

    this.appendAudit({
      actorId: actor.userId,
      actorName: existingTx.payerName || actor.name,
      actorRole: actor.role,
      action: 'ESCROW_DEPOSIT_CONFIRMED',
      orderId: existingTx.orderId,
      projectId: existingTx.projectId,
      milestoneId: existingTx.milestoneId,
      previousStatus: 'PENDING',
      newStatus: `${existingTx.paymentStatus} / Custody:${existingTx.custodyStatus}`,
      details: `Setoran dana (${existingTx.orderId}) senilai Rp${existingTx.amount.toLocaleString('id-ID')} oleh ${existingTx.payerName || actor.name} ke Rek. 0115259976 A.N. Ibu Indah Nilasari, S.Pd dikonfirmasi LUNAS via ${channel}. Status Custody: ${existingTx.custodyStatus}.`,
    });

    await this.persistToAppsScriptIfConfigured();

    return {
      ok: true,
      httpStatus: 200,
      transaction: webhookRes.transaction || existingTx,
    };
  }
}

export const globalFinancialLedger = new FinancialLedgerEngine();

export interface SharedCloudStatePayload {
  version: number;
  updatedAt: string;
  updatedBy?: string;
  webAppUrl?: string;
  database: Partial<SmartBuildDatabase> | null;
}

const SHARED_STATE_FILE_PATH = '/tmp/smartbuild_shared_state.json';

let sharedCloudState: SharedCloudStatePayload = {
  version: 1,
  updatedAt: new Date().toISOString(),
  updatedBy: 'System',
  webAppUrl: (process.env.APPS_SCRIPT_URL || process.env.VITE_APPS_SCRIPT_URL || '').trim(),
  database: null,
};

function mergeArrayRecordsById<T extends { id?: string }>(existing: T[] = [], incoming: T[] = []): T[] {
  if (!Array.isArray(existing) || existing.length === 0) {
    return Array.isArray(incoming) ? [...incoming] : [];
  }
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return [...existing];
  }
  const map = new Map<string, T>();
  for (const item of existing) {
    if (item && typeof item === 'object' && item.id) {
      map.set(String(item.id), item);
    }
  }
  for (const item of incoming) {
    if (item && typeof item === 'object' && item.id) {
      const prev = map.get(String(item.id));
      map.set(String(item.id), prev ? { ...prev, ...item } : item);
    }
  }
  return Array.from(map.values());
}

export function mergeServerDatabases(
  currentDb: Partial<SmartBuildDatabase> | null,
  incomingDb: Partial<SmartBuildDatabase> | null,
  preferIncomingListReplacement = false
): Partial<SmartBuildDatabase> | null {
  if (!incomingDb || typeof incomingDb !== 'object') return currentDb;
  if (!currentDb || typeof currentDb !== 'object') return { ...incomingDb };

  const tableKeys: Array<keyof SmartBuildDatabase> = [
    'users',
    'organizations',
    'projects',
    'project_members',
    'contracts',
    'contract_parties',
    'contract_milestones',
    'progress_reports',
    'progress_attachments',
    'verifications',
    'bim_models',
    'payment_schedules',
    'payments',
    'transactions',
    'smart_contracts',
    'notifications',
    'activity_logs',
  ];

  const merged: Record<string, unknown> = { ...currentDb, ...incomingDb };
  for (const key of tableKeys) {
    const currArr = Array.isArray(currentDb[key]) ? (currentDb[key] as Array<{ id?: string }>) : [];
    const incArr = Array.isArray(incomingDb[key]) ? (incomingDb[key] as Array<{ id?: string }>) : [];
    if (key === 'activity_logs' || key === 'notifications' || key === 'transactions' || key === 'payments') {
      merged[key] = mergeArrayRecordsById(currArr, incArr);
    } else if (preferIncomingListReplacement && incArr.length > 0) {
      merged[key] = mergeArrayRecordsById(currArr, incArr);
    } else {
      merged[key] = mergeArrayRecordsById(currArr, incArr);
    }
  }

  if (Array.isArray(merged.users)) {
    merged.users = (merged.users as Array<Record<string, unknown>>).map((u) => {
      if (u.id === 'usr-admin' || u.role === 'super_admin' || u.name === 'Rendra Wijaya' || u.loginId === 'admin.rendra') {
        return {
          ...u,
          name: u.name && u.name !== 'Rendra Wijaya' ? u.name : 'Agus Supaat, S.Pd',
          loginId: u.loginId && u.loginId !== 'admin.rendra' ? u.loginId : 'agus.supaat',
          password: u.password && u.password !== 'admin2026' ? u.password : 'agus2026',
          email: u.email && u.email !== 'admin@smartbuild.id' ? u.email : 'agus.supaat@smartbuild.id',
          organizationName:
            u.organizationName && u.organizationName !== 'SmartBuild Platform Core'
              ? u.organizationName
              : 'PT. Autosmart Digital Solution',
          bankName: u.bankName || 'Rekening Pihak Penengah (PT. Autosmart Digital Solution)',
          bankAccountNumber: u.bankAccountNumber || '0115259976',
          bankAccountHolder: u.bankAccountHolder || 'IBU INDAH NILASARI, S.PD',
        };
      }
      return u;
    });
  }

  return merged as Partial<SmartBuildDatabase>;
}

export function persistSharedCloudStateToDisk(): void {
  try {
    const payload = {
      sharedCloudState,
      ledger: globalFinancialLedger.getLedgerState(),
    };
    fs.writeFileSync(SHARED_STATE_FILE_PATH, JSON.stringify(payload), 'utf8');
  } catch {
    // Ignore disk write issues in read-only serverless containers
  }
}

function hydrateSharedCloudStateFromDiskOnce(): void {
  try {
    if (!fs.existsSync(SHARED_STATE_FILE_PATH)) return;
    const raw = fs.readFileSync(SHARED_STATE_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as {
      sharedCloudState?: SharedCloudStatePayload;
      ledger?: Partial<ServerFinancialLedgerState>;
    };
    if (parsed?.sharedCloudState) {
      sharedCloudState = {
        ...sharedCloudState,
        ...parsed.sharedCloudState,
      };
      if (sharedCloudState.webAppUrl) {
        globalFinancialLedger.setRuntimeAppsScriptUrl(sharedCloudState.webAppUrl);
      }
    }
    if (parsed?.ledger) {
      globalFinancialLedger.applyLedgerSnapshot(parsed.ledger);
    }
  } catch {
    // Ignore corrupt or missing file
  }
}

hydrateSharedCloudStateFromDiskOnce();

export function getSharedCloudState(): SharedCloudStatePayload & {
  ledger: ServerFinancialLedgerState;
} {
  return {
    ...sharedCloudState,
    webAppUrl: sharedCloudState.webAppUrl || globalFinancialLedger.getActiveAppsScriptUrl(),
    ledger: globalFinancialLedger.getLedgerState(),
  };
}

export function updateSharedCloudState(input: {
  database?: Partial<SmartBuildDatabase> | null;
  webAppUrl?: string;
  updatedBy?: string;
}): SharedCloudStatePayload & {
  ledger: ServerFinancialLedgerState;
} {
  let changed = false;
  if (typeof input.webAppUrl === 'string') {
    const cleanUrl = input.webAppUrl.trim();
    if (cleanUrl && cleanUrl.startsWith('https://script.google.com/macros/s/')) {
      if (sharedCloudState.webAppUrl !== cleanUrl) {
        sharedCloudState.webAppUrl = cleanUrl;
        changed = true;
      }
      globalFinancialLedger.setRuntimeAppsScriptUrl(cleanUrl);
    }
  }
  if (input.database && typeof input.database === 'object') {
    sharedCloudState.database = mergeServerDatabases(
      sharedCloudState.database,
      input.database,
      true
    );
    changed = true;
  }
  if (changed) {
    sharedCloudState.version += 1;
    sharedCloudState.updatedAt = new Date().toISOString();
    sharedCloudState.updatedBy = input.updatedBy || 'SmartBuild Client';
    persistSharedCloudStateToDisk();

    const targetGasUrl = (
      sharedCloudState.webAppUrl || globalFinancialLedger.getActiveAppsScriptUrl()
    ).trim();
    if (
      targetGasUrl &&
      targetGasUrl.startsWith('https://script.google.com/macros/s/') &&
      sharedCloudState.database
    ) {
      const internalSecret = (process.env.INTERNAL_GAS_SHARED_SECRET || '').trim();
      void fetch(targetGasUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
          ...(internalSecret ? { 'X-Internal-Secret': internalSecret } : {}),
        },
        body: JSON.stringify({
          action: 'SYNC_DATABASE',
          timestamp: sharedCloudState.updatedAt,
          updatedBy: sharedCloudState.updatedBy,
          database: sharedCloudState.database,
          ledger: globalFinancialLedger.getLedgerState(),
        }),
      }).catch(() => {
        // Non-blocking background sync to Apps Script
      });
    }
  }
  return getSharedCloudState();
}
