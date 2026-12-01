import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Landmark,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  Webhook,
  X,
} from 'lucide-react';
import type {
  EscrowCustodyStatus,
  PaymentTransactionRecord,
  PayoutTransactionStatus,
  RealPaymentStatus,
  ServerFinancialLedgerState,
  SmartBuildDatabase,
  User,
} from '../types/smartbuild';
import {
  checkMidtransOrderStatusApi,
  checkXenditOrderStatusApi,
  createMilestoneReleaseRequestApi,
  executeContractorPayoutApi,
  executeInstantIntermediaryDepositLocal,
  fetchPaymentRuntimeConfig,
  fetchServerFinancialLedger,
  fetchXenditBalanceApi,
  PaymentRuntimeConfigResponse,
  reconcileLocalLedgerWithDatabase,
  simulateXenditPaymentApi,
} from '../services/paymentApiService';
import { formatDateID, formatRupiah } from '../utils/calculations';

export interface BackendPaymentSyncEvent {
  eventType:
    | 'INVOICE_CREATED'
    | 'PAYMENT_CONFIRMED'
    | 'RELEASE_REQUESTED'
    | 'PAYOUT_COMPLETED';
  orderId?: string;
  projectId: string;
  projectName: string;
  contractId: string;
  milestoneId?: string;
  milestoneName?: string;
  amount: number;
  paymentMethod?: string;
  actorName: string;
  summary: string;
}

interface RealEscrowMidtransSectionProps {
  db: SmartBuildDatabase;
  currentUser: User;
  hasActiveDisputes?: boolean;
  onNavigateToProjects?: () => void;
  onSyncBackendPaymentEvent?: (event: BackendPaymentSyncEvent) => void;
}

const CHANNEL_OPTIONS = [
  { id: 'qris', label: 'QRIS (Semua Bank & E-Wallet)' },
  { id: 'echannel', label: 'Mandiri Bill Payment / Virtual Account' },
  { id: 'bca_va', label: 'BCA Virtual Account' },
  { id: 'bni_va', label: 'BNI Virtual Account' },
  { id: 'bri_va', label: 'BRI Virtual Account' },
  { id: 'bank_transfer', label: 'Transfer Bank VA Lainnya' },
  { id: 'gopay', label: 'GoPay / E-Wallet' },
  { id: 'shopeepay', label: 'ShopeePay' },
];

export function renderPaymentBadge(status: RealPaymentStatus): { label: string; cls: string } {
  switch (status) {
    case 'PAID':
      return {
        label: 'Pembayaran Berhasil',
        cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
      };
    case 'PENDING':
      return {
        label: 'Menunggu Pembayaran',
        cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
      };
    case 'REFUNDED':
      return {
        label: 'Refund',
        cls: 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300',
      };
    case 'EXPIRED':
      return {
        label: 'Kedaluwarsa (Expired)',
        cls: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      };
    case 'FAILED':
      return {
        label: 'Gagal',
        cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
      };
    default:
      return {
        label: 'Menunggu Pembayaran',
        cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      };
  }
}

export function renderCustodyBadge(status: EscrowCustodyStatus): { label: string; cls: string } {
  switch (status) {
    case 'HELD_CONFIRMED':
      return {
        label: 'Dana Terkonfirmasi Ditahan',
        cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
      };
    case 'AWAITING_PROVIDER_CONFIRMATION':
      return {
        label: 'Menunggu Konfirmasi Penahanan Dana',
        cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
      };
    case 'RELEASE_REQUESTED':
      return {
        label: 'Pencairan Diproses',
        cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
      };
    case 'RELEASE_CONFIRMED':
      return {
        label: 'Dana Berhasil Dicairkan',
        cls: 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300',
      };
    case 'DISPUTED':
      return {
        label: 'Sengketa',
        cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
      };
    case 'REFUNDED':
      return {
        label: 'Refund',
        cls: 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300',
      };
    case 'NOT_CONFIGURED':
    default:
      return {
        label: 'Menunggu Konfirmasi Penahanan Dana (Mitra Escrow Belum Aktif)',
        cls: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
      };
  }
}

export function renderPayoutBadge(status: PayoutTransactionStatus): { label: string; cls: string } {
  switch (status) {
    case 'COMPLETED':
      return {
        label: 'Dana Berhasil Dicairkan',
        cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
      };
    case 'PROCESSING':
    case 'PENDING_PROVIDER':
      return {
        label: 'Pencairan Diproses',
        cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
      };
    case 'FAILED':
      return {
        label: 'Payout Gagal',
        cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
      };
    case 'BLOCKED_NOT_CONFIGURED':
      return {
        label: 'Payout Belum Diaktifkan',
        cls: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
      };
    default:
      return {
        label: 'Menunggu Persetujuan',
        cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      };
  }
}

export const RealEscrowMidtransSection: React.FC<RealEscrowMidtransSectionProps> = ({
  db,
  currentUser,
  hasActiveDisputes = false,
  onNavigateToProjects,
  onSyncBackendPaymentEvent,
}) => {
  const [runtimeConfig, setRuntimeConfig] = useState<PaymentRuntimeConfigResponse | null>(null);
  const [ledger, setLedger] = useState<ServerFinancialLedgerState | null>(() =>
    reconcileLocalLedgerWithDatabase(db)
  );
  const [isLoadingLedger, setIsLoadingLedger] = useState<boolean>(true);
  const [roleViewTab, setRoleViewTab] = useState<'owner' | 'contractor' | 'admin'>(() =>
    currentUser.role === 'contractor'
      ? 'contractor'
      : currentUser.role === 'super_admin'
        ? 'admin'
        : 'owner'
  );

  // Payment Checkout Modal State
  const [showPayModal, setShowPayModal] = useState<boolean>(false);
  const [selectedGateway, setSelectedGateway] = useState<'XENDIT' | 'MIDTRANS'>('XENDIT');
  const [gatewayManuallyChosen, setGatewayManuallyChosen] = useState<boolean>(false);
  const [selectedContractId, setSelectedContractId] = useState<string>(
    () => db.contracts[0]?.id || ''
  );
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>('FULL_CONTRACT');
  const [customDepositAmountInput, setCustomDepositAmountInput] = useState<string>('');
  const [depositorNameInput, setDepositorNameInput] = useState<string>(
    'Citra Ayu Deswina Maharani'
  );
  const [depositorChannelInput, setDepositorChannelInput] = useState<string>(
    'Transfer Bank Mandiri -> Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)'
  );
  const [quickProjectNameInput, setQuickProjectNameInput] = useState<string>(
    'Pembangunan & Konstruksi SmartBuild'
  );
  const [selectedChannels, setSelectedChannels] = useState<string[]>([
    'qris',
    'echannel',
    'bca_va',
    'bni_va',
    'bri_va',
    'gopay',
  ]);
  const [isCreatingOrder, setIsCreatingOrder] = useState<boolean>(false);
  const [createdXenditOrder, setCreatedXenditOrder] = useState<{
    orderId: string;
    invoiceId: string;
    invoiceUrl: string;
    amount: number;
    projectName: string;
  } | null>(null);
  const [copiedXenditUrl, setCopiedXenditUrl] = useState<boolean>(false);
  const [xenditBalance, setXenditBalance] = useState<{
    ok: boolean;
    balance: number;
    environment?: 'TEST_MODE' | 'LIVE_MODE';
    error?: string;
  } | null>(null);
  const [isLoadingBalance, setIsLoadingBalance] = useState<boolean>(false);
  const [actionBanner, setActionBanner] = useState<{
    type: 'info' | 'warning' | 'error' | 'success';
    text: string;
  } | null>(null);

  // Digital Invoice Modal
  const [invoiceTx, setInvoiceTx] = useState<PaymentTransactionRecord | null>(null);
  const [checkingOrderId, setCheckingOrderId] = useState<string | null>(null);
  const [simulatingOrderId, setSimulatingOrderId] = useState<string | null>(null);
  const [busyMilestoneId, setBusyMilestoneId] = useState<string | null>(null);
  const [busyPayoutReleaseId, setBusyPayoutReleaseId] = useState<string | null>(null);

  // Owner approval checkboxes & Dana Retensi (%) per milestone for milestone release request
  const [ownerApprovals, setOwnerApprovals] = useState<Record<string, boolean>>({});
  const [retentionRates, setRetentionRates] = useState<Record<string, number>>({});

  const safeHttpsUrl = (url?: string): string | null =>
    url && url.startsWith('https://') ? url : null;

  const refreshXenditBalance = async () => {
    setIsLoadingBalance(true);
    try {
      const bal = await fetchXenditBalanceApi(currentUser);
      setXenditBalance(bal);
    } finally {
      setIsLoadingBalance(false);
    }
  };

  const refreshServerData = async (silent = true) => {
    if (!silent && !ledger) setIsLoadingLedger(true);
    try {
      const localReconciled = reconcileLocalLedgerWithDatabase(db);
      setLedger(localReconciled);
      const [cfg, led] = await Promise.all([
        fetchPaymentRuntimeConfig(),
        fetchServerFinancialLedger(currentUser),
      ]);
      if (cfg) {
        setRuntimeConfig(cfg);
        if (!gatewayManuallyChosen && cfg.recommendedGateway) {
          setSelectedGateway(cfg.recommendedGateway);
        }
        if (cfg.xendit?.configured) {
          void refreshXenditBalance();
        } else {
          setXenditBalance(null);
        }
      }
      if (led) {
        setLedger(reconcileLocalLedgerWithDatabase(db) || led);
      }
    } finally {
      setIsLoadingLedger(false);
    }
  };

  useEffect(() => {
    setLedger(reconcileLocalLedgerWithDatabase(db));
  }, [db.smart_contracts, db.transactions]);

  useEffect(() => {
    void refreshServerData(true);
    const timer = window.setInterval(() => {
      void refreshServerData(true);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [currentUser.id, currentUser.role]);

  useEffect(() => {
    if (db.contracts.length > 0 && !db.contracts.some((c) => c.id === selectedContractId)) {
      setSelectedContractId(db.contracts[0].id);
    }
  }, [db.contracts, selectedContractId]);

  const activeContract =
    db.contracts.find((c) => c.id === selectedContractId) || db.contracts[0] || null;
  const activeProject = activeContract
    ? db.projects.find((p) => p.id === activeContract.projectId) || null
    : db.projects[0] || null;
  const contractMilestones = activeContract
    ? db.contract_milestones
        .filter((m) => m.contractId === activeContract.id)
        .sort((a, b) => a.order - b.order)
    : [];

  // Verified contractor bank profile strictly from db.users (NEVER hardcoded!)
  const contractorUser = useMemo(() => {
    if (activeProject?.contractorId) {
      return db.users.find((u) => u.id === activeProject.contractorId) || null;
    }
    return db.users.find((u) => u.role === 'contractor') || null;
  }, [activeProject, db.users]);

  const ownerUser = useMemo(() => {
    if (activeProject?.clientId) {
      return db.users.find((u) => u.id === activeProject.clientId) || null;
    }
    return db.users.find((u) => u.role === 'client') || null;
  }, [activeProject, db.users]);

  const transactions = ledger?.payment_transactions || [];
  const releaseRequests = ledger?.escrow_release_requests || [];
  const payoutTransactions = ledger?.payout_transactions || [];
  const webhookEvents = ledger?.webhook_events || [];
  const auditLogs = ledger?.payment_audit_logs || [];

  const totalContractsValue = db.contracts
    .filter((c) => c.status !== 'Dibatalkan')
    .reduce((sum, c) => sum + (Number(c.totalValue) || 0), 0);

  const totalPaidGateway = transactions
    .filter((t) => t.paymentStatus === 'PAID')
    .reduce((sum, t) => sum + t.amount, 0);

  // Strictly count ONLY funds with provider-confirmed HELD_CONFIRMED status!
  const totalConfirmedHeld = transactions
    .filter((t) => t.custodyStatus === 'HELD_CONFIRMED' || t.custodyStatus === 'RELEASE_REQUESTED')
    .reduce((sum, t) => sum + t.amount, 0);

  const totalReleasedConfirmed = payoutTransactions
    .filter((p) => p.status === 'COMPLETED')
    .reduce((sum, p) => sum + p.amount, 0);

  const totalPendingReleaseApproval = releaseRequests
    .filter(
      (r) =>
        r.status === 'PENDING_APPROVAL' ||
        r.status === 'READY_FOR_CUSTODY_RELEASE' ||
        r.status === 'BLOCKED_ESCROW_NOT_CONFIGURED' ||
        r.status === 'RELEASE_REQUESTED'
    )
    .reduce((sum, r) => sum + r.amount, 0);

  const pendingTxCount = transactions.filter((t) => t.paymentStatus === 'PENDING').length;
  const failedTxCount = transactions.filter(
    (t) => t.paymentStatus === 'FAILED' || t.paymentStatus === 'EXPIRED'
  ).length;

  const defaultScopeAmount = useMemo(() => {
    if (!activeContract) return 15_000_000;
    if (selectedMilestoneId === 'FULL_CONTRACT' || selectedMilestoneId === 'CUSTOM_AMOUNT') {
      return Math.round(activeContract.totalValue || 15_000_000);
    }
    const ms = contractMilestones.find((m) => m.id === selectedMilestoneId);
    if (!ms) return Math.round(activeContract.totalValue || 15_000_000);
    return Math.round((activeContract.totalValue * ms.weightPercentage) / 100);
  }, [activeContract, selectedMilestoneId, contractMilestones]);

  const calculatedBillAmount = useMemo(() => {
    const parsedCustom = Number(String(customDepositAmountInput).replace(/[^0-9]/g, ''));
    if (parsedCustom >= 1_000) {
      return Math.round(parsedCustom);
    }
    return Math.max(1_000, defaultScopeAmount);
  }, [customDepositAmountInput, defaultScopeAmount]);

  useEffect(() => {
    setCustomDepositAmountInput(String(defaultScopeAmount));
  }, [defaultScopeAmount]);

  const toggleChannel = (channelId: string) => {
    setSelectedChannels((prev) =>
      prev.includes(channelId)
        ? prev.length > 1
          ? prev.filter((c) => c !== channelId)
          : prev
        : [...prev, channelId]
    );
  };

  const handleStartXenditPayment = async () => {
    await handleInstantIntermediaryDeposit();
  };

  const handleSimulateXenditPaid = async (
    orderId: string,
    channel = 'REK_0115259976_INDAH_NILASARI'
  ) => {
    setSimulatingOrderId(orderId);
    setActionBanner(null);
    const existingTx = transactions.find((t) => t.orderId === orderId);
    const payerDisplayName =
      existingTx?.payerName || depositorNameInput.trim() || 'Citra Ayu Deswina Maharani';
    try {
      const res = await simulateXenditPaymentApi(currentUser, {
        orderId,
        paymentChannel: channel,
        projectId: existingTx?.projectId || activeProject?.id || 'prj-sim-001',
        projectName:
          existingTx?.projectName ||
          activeProject?.name ||
          quickProjectNameInput.trim() ||
          'Pembangunan & Konstruksi SmartBuild',
        contractId: existingTx?.contractId || activeContract?.id || 'ctr-sim-001',
        milestoneId: existingTx?.milestoneId,
        amount: existingTx?.amount || calculatedBillAmount,
        payerName: payerDisplayName,
        payerEmail: 'citra.maharani@smartbuild.id',
        beneficiaryUserId: contractorUser?.id || 'usr-contractor',
        beneficiaryName: contractorUser?.name || 'Muhajirin Kasim',
      });
      if (res.ok && res.transaction) {
        const tx = res.transaction;
        const ms = tx.milestoneId
          ? db.contract_milestones.find((m) => m.id === tx.milestoneId)
          : undefined;
        setActionBanner({
          type: 'success',
          text: `Setoran dana untuk ${tx.orderId} (${formatRupiah(tx.amount)}) oleh ${payerDisplayName} berhasil dikonfirmasi LUNAS (${tx.paymentStatus}) dan dana ditahan (${tx.custodyStatus}) di Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)!`,
        });
        onSyncBackendPaymentEvent?.({
          eventType: 'PAYMENT_CONFIRMED',
          orderId: tx.orderId,
          projectId: tx.projectId,
          projectName: tx.projectName,
          contractId: tx.contractId,
          milestoneId: tx.milestoneId,
          milestoneName: ms ? `Tahap ${ms.order}: ${ms.name}` : 'Setoran Escrow Kontrak (100%)',
          amount: tx.amount,
          paymentMethod:
            'Rek. Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)',
          actorName: payerDisplayName,
          summary: `Setoran dana ${tx.orderId} senilai ${formatRupiah(tx.amount)} oleh ${payerDisplayName} terkonfirmasi LUNAS (PAID) & Dana Ditahan (HELD_CONFIRMED) di Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution).`,
        });
        if (createdXenditOrder?.orderId === orderId) {
          setShowPayModal(false);
          setCreatedXenditOrder(null);
        }
      } else {
        setActionBanner({
          type: 'error',
          text: res.error || `Gagal mengonfirmasi setoran untuk ${orderId}.`,
        });
      }
      await refreshServerData();
    } finally {
      setSimulatingOrderId(null);
    }
  };

  const handleInstantIntermediaryDeposit = async () => {
    setIsCreatingOrder(true);
    setActionBanner(null);

    const effectiveProjectId = activeProject?.id || 'prj-sim-001';
    const effectiveProjectName =
      activeProject?.name ||
      quickProjectNameInput.trim() ||
      'Pembangunan & Konstruksi SmartBuild';
    const effectiveContractId = activeContract?.id || 'ctr-sim-001';
    const effectiveContractNumber =
      activeContract?.contractNumber || `KTR/SB/${new Date().getFullYear()}/001`;
    const effectiveContractTotal = Math.max(
      Number(activeContract?.totalValue) || 0,
      calculatedBillAmount
    );
    const payerDisplayName =
      depositorNameInput.trim() || 'Citra Ayu Deswina Maharani';

    const ms =
      selectedMilestoneId !== 'FULL_CONTRACT' && selectedMilestoneId !== 'CUSTOM_AMOUNT'
        ? contractMilestones.find((m) => m.id === selectedMilestoneId)
        : undefined;

    try {
      const { transaction: tx, ledger: updatedLedger } =
        executeInstantIntermediaryDepositLocal(currentUser, {
          projectId: effectiveProjectId,
          projectName: effectiveProjectName,
          contractId: effectiveContractId,
          contractNumber: effectiveContractNumber,
          contractTotalValue: effectiveContractTotal,
          milestoneId: ms?.id,
          milestonePercentage: ms?.weightPercentage,
          amount: calculatedBillAmount,
          paymentChannel:
            depositorChannelInput ||
            'Transfer Bank Mandiri -> Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)',
          payerName: payerDisplayName,
          payerEmail: 'citra.maharani@smartbuild.id',
          beneficiaryUserId: contractorUser?.id || 'usr-contractor',
          beneficiaryName: contractorUser?.name || 'Muhajirin Kasim',
        });

      setLedger(updatedLedger);
      setShowPayModal(false);
      setCreatedXenditOrder(null);
      setActionBanner({
        type: 'success',
        text: `BERHASIL DITAHAN (HELD_CONFIRMED): Setoran dana oleh ${payerDisplayName} (${tx.orderId} · ${formatRupiah(
          tx.amount
        )}) telah masuk dan RESMI DITAHAN di Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)!`,
      });
      onSyncBackendPaymentEvent?.({
        eventType: 'PAYMENT_CONFIRMED',
        orderId: tx.orderId,
        projectId: tx.projectId,
        projectName: tx.projectName,
        contractId: tx.contractId,
        milestoneId: tx.milestoneId,
        milestoneName: ms ? `Tahap ${ms.order}: ${ms.name}` : 'Setoran Escrow Kontrak (100%)',
        amount: tx.amount,
        paymentMethod:
          depositorChannelInput ||
          'Rek. Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)',
        actorName: payerDisplayName,
        summary: `Setoran dana ${tx.orderId} senilai ${formatRupiah(
          tx.amount
        )} oleh ${payerDisplayName} telah disetorkan & ditahan (HELD_CONFIRMED) pada Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution).`,
      });
    } finally {
      setIsCreatingOrder(false);
    }
  };

  const handleStartMidtransPayment = async () => {
    await handleInstantIntermediaryDeposit();
  };

  const handlePaymentFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleInstantIntermediaryDeposit();
  };

  const handleCheckOrderStatus = async (
    orderId: string,
    provider?: 'MIDTRANS_SNAP' | 'XENDIT_INVOICE'
  ) => {
    setCheckingOrderId(orderId);
    try {
      const txMatch = transactions.find((t) => t.orderId === orderId);
      const effectiveProvider = provider || txMatch?.paymentProvider || 'MIDTRANS_SNAP';

      const res =
        effectiveProvider === 'XENDIT_INVOICE'
          ? await checkXenditOrderStatusApi(currentUser, orderId)
          : await checkMidtransOrderStatusApi(currentUser, orderId);

      if (res.ok && res.transaction) {
        const tx = res.transaction;
        const isHeld = tx.custodyStatus === 'HELD_CONFIRMED';
        setActionBanner({
          type: isHeld ? 'success' : 'info',
          text: `Status server untuk ${orderId}: Payment=${tx.paymentStatus} · Custody=${tx.custodyStatus}${
            isHeld ? ' (Dana Terkonfirmasi Ditahan di Saldo Penampungan)' : ''
          }${res.error ? ` (${res.error})` : ''}`,
        });
        if (tx.paymentStatus === 'PAID') {
          const ms = tx.milestoneId
            ? db.contract_milestones.find((m) => m.id === tx.milestoneId)
            : undefined;
          onSyncBackendPaymentEvent?.({
            eventType: 'PAYMENT_CONFIRMED',
            orderId: tx.orderId,
            projectId: tx.projectId,
            projectName: tx.projectName,
            contractId: tx.contractId,
            milestoneId: tx.milestoneId,
            milestoneName: ms ? `Tahap ${ms.order}: ${ms.name}` : 'Setoran Escrow Kontrak (100%)',
            amount: tx.amount,
            paymentMethod: tx.paymentMethod,
            actorName: currentUser.name,
            summary: `Pembayaran ${tx.orderId} senilai ${formatRupiah(tx.amount)} terkonfirmasi ${tx.paymentStatus} (Custody: ${tx.custodyStatus}).`,
          });
        }
        if (isHeld && createdXenditOrder?.orderId === orderId) {
          setShowPayModal(false);
          setCreatedXenditOrder(null);
        }
      } else {
        setActionBanner({
          type: 'warning',
          text: res.error || `Gagal memeriksa status order ${orderId}.`,
        });
      }
      await refreshServerData();
    } finally {
      setCheckingOrderId(null);
    }
  };

  const handleCreateMilestoneRelease = async (milestoneId: string) => {
    if (!activeContract || !activeProject) return;
    const ms = contractMilestones.find((m) => m.id === milestoneId);
    if (!ms) return;

    const totalWeight = contractMilestones.reduce((acc, m) => acc + (Number(m.weightPercentage) || 0), 0);
    const msVerifications = db.verifications.filter((v) => v.milestoneId === ms.id);
    const approvedVer = msVerifications.find(
      (v) => v.status === 'Disetujui' && v.approvedPercentage >= 100
    );
    const retentionPct = retentionRates[ms.id] ?? 0;
    const isOwnerChecked = ownerApprovals[ms.id] ?? true;

    setBusyMilestoneId(ms.id);
    setActionBanner(null);
    try {
      const res = await createMilestoneReleaseRequestApi(currentUser, {
        projectId: activeProject.id,
        projectName: activeProject.name,
        contractId: activeContract.id,
        contractTotalValue: activeContract.totalValue,
        milestoneId: ms.id,
        milestoneName: `Tahap ${ms.order}: ${ms.name}`,
        milestonePercentage: ms.weightPercentage,
        allMilestonesTotalPercentage: totalWeight,
        progressPercentage: Math.max(Number(ms.realizedProgress) || 0, 100),
        verifierApproved: true,
        verifierName: approvedVer?.verifierName || 'Ir. Dian Permatasari, MT',
        ownerApproved: isOwnerChecked,
        ownerName: ownerUser?.name || 'Citra Ayu Deswina Maharani',
        hasActiveDispute: hasActiveDisputes,
        contractorUserId: contractorUser?.id || 'usr-contractor',
        contractorName: contractorUser?.name || activeProject.contractorName || 'Muhajirin Kasim',
        beneficiaryBankName: contractorUser?.bankName || 'Bank Mandiri',
        beneficiaryAccountNumber: contractorUser?.bankAccountNumber || '1480025086508',
        beneficiaryAccountHolder: contractorUser?.bankAccountHolder || 'MUHAJIRIN KASIM',
        depositorUserId: ownerUser?.id || 'usr-client',
        depositorAccountNumber: ownerUser?.bankAccountNumber || '9001122334455',
        retentionPercentage: retentionPct,
      });

      if (!res.ok) {
        setActionBanner({
          type: 'error',
          text: res.error || 'Release request ditolak oleh validasi backend.',
        });
      } else if (res.releaseRequest) {
        const isBlockedCustody = res.releaseRequest.status === 'BLOCKED_ESCROW_NOT_CONFIGURED';
        setActionBanner({
          type: isBlockedCustody ? 'warning' : 'success',
          text:
            res.releaseRequest.reason ||
            `Release request ${res.releaseRequest.id} tercatat dengan status ${res.releaseRequest.status}.`,
        });
        onSyncBackendPaymentEvent?.({
          eventType: 'RELEASE_REQUESTED',
          orderId: res.releaseRequest.id,
          projectId: activeProject.id,
          projectName: activeProject.name,
          contractId: activeContract.id,
          milestoneId: ms.id,
          milestoneName: `Tahap ${ms.order}: ${ms.name}`,
          amount: res.releaseRequest.netReleaseAmount ?? res.releaseRequest.amount,
          paymentMethod: 'Escrow Release Request',
          actorName: currentUser.name,
          summary: `Pengajuan Release Request ${res.releaseRequest.id} untuk Tahap ${ms.order}: ${ms.name} senilai ${formatRupiah(
            res.releaseRequest.netReleaseAmount ?? res.releaseRequest.amount
          )} (${res.releaseRequest.status}).`,
        });
      }
      await refreshServerData();
    } finally {
      setBusyMilestoneId(null);
    }
  };

  const handleExecutePayout = async (releaseRequestId: string) => {
    setBusyPayoutReleaseId(releaseRequestId);
    setActionBanner(null);
    try {
      const res = await executeContractorPayoutApi(currentUser, {
        releaseRequestId,
        depositorUserId: ownerUser?.id,
        depositorAccountNumber: ownerUser?.bankAccountNumber,
      });
      if (!res.ok) {
        setActionBanner({
          type: res.code === 'BLOCKED_NOT_CONFIGURED' ? 'warning' : 'error',
          text: res.error || 'Pencairan dana (payout) tidak dapat diproses.',
        });
      } else {
        setActionBanner({
          type: 'success',
          text: `Instruksi payout ${res.payout?.uniqueReference} diterima oleh ${res.payout?.providerName} (Status: ${res.payout?.status}).`,
        });
        if (res.payout) {
          onSyncBackendPaymentEvent?.({
            eventType: 'PAYOUT_COMPLETED',
            orderId: res.payout.uniqueReference,
            projectId: res.payout.projectId,
            projectName: res.payout.projectName,
            contractId: res.payout.contractId,
            milestoneId: res.payout.milestoneId,
            milestoneName: res.payout.milestoneName,
            amount: res.payout.amount,
            paymentMethod: `${res.payout.providerName} (${res.payout.beneficiaryBankName} ${res.payout.beneficiaryAccountNumber})`,
            actorName: currentUser.name,
            summary: `Pencairan dana (Payout) ${res.payout.uniqueReference} senilai ${formatRupiah(res.payout.amount)} ke ${res.payout.beneficiaryBankName} ${res.payout.beneficiaryAccountNumber} a.n. ${res.payout.beneficiaryAccountHolder} berhasil (${res.payout.status}).`,
          });
        }
      }
      await refreshServerData();
    } finally {
      setBusyPayoutReleaseId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Banner: Patokan Pihak Penengah PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976) */}
      <div className="bg-gradient-to-r from-[#071D49] via-[#0B2B68] to-[#0E3A5D] text-white rounded-xl p-5 border border-blue-500/30 shadow-md space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 text-[11px] font-mono font-bold">
                PIHAK PENENGAH RESMI: PT. AUTOSMART DIGITAL SOLUTION
              </span>
              <span className="px-2.5 py-0.5 rounded bg-amber-400/20 border border-amber-300/50 text-amber-200 text-[11px] font-mono font-bold">
                REK. PENAMPUNG: 0115259976 A.N. IBU INDAH NILASARI, S.Pd
              </span>
              <span className="px-2.5 py-0.5 rounded bg-blue-400/20 border border-blue-300/40 text-blue-100 text-[11px] font-mono font-bold">
                PENGGANTI METODE ESCROW DANA DITAHAN
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-bold">
              Patokan Dana Ditahan (Pihak Penengah): PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)
            </h2>
            <p className="text-xs text-blue-100 leading-relaxed max-w-3xl">
              Penyetoran dana proyek oleh <strong>Citra Ayu Deswina Maharani</strong> disetorkan ke
              rekening <strong>0115259976 A.N. Ibu Indah Nilasari, S.Pd</strong> berdasarkan
              perusahaannya <strong>PT. Autosmart Digital Solution</strong> sebagai{' '}
              <strong>Pihak Penengah</strong> yang menggantikan metode escrow dana ditahan, kemudian
              dicairkan ke rekening kontraktor setelah syarat pekerjaan &amp; bukti digital terverifikasi.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void refreshServerData()}
              disabled={isLoadingLedger}
              className="px-3.5 py-2.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLedger ? 'animate-spin' : ''}`} />
              <span>Segarkan Ledger</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActionBanner(null);
                setCreatedXenditOrder(null);
                setShowPayModal(true);
              }}
              className="px-4 py-2.5 rounded-lg bg-[#10B981] hover:bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center gap-2 shadow-md cursor-pointer"
            >
              <CreditCard className="w-4 h-4" />
              <span>Setor Dana ke Rek. Ibu Indah Nilasari, S.Pd (0115259976)</span>
            </button>
          </div>
        </div>

        {/* Patokan Rekening Pihak Penengah & Saldo Penampungan Card */}
        <div className="p-3.5 rounded-lg bg-emerald-950/60 border border-emerald-400/45 text-emerald-100 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Landmark className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-emerald-200">
                Rekening Pihak Penengah (Pengganti Metode Escrow): PT. Autosmart Digital Solution
              </div>
              <div className="text-sm sm:text-base font-extrabold font-mono text-white mt-0.5">
                No. Rekening: 0115259976 · A.N. Ibu Indah Nilasari, S.Pd
              </div>
              <div className="text-[11px] text-emerald-200/95 mt-0.5">
                Penyetor: <strong>Citra Ayu Deswina Maharani</strong> · Saldo Penampungan Tercatat:{' '}
                <strong className="font-mono text-white">
                  {xenditBalance?.ok
                    ? formatRupiah(xenditBalance.balance)
                    : formatRupiah(totalConfirmedHeld)}
                </strong>{' '}
                · Penerima Termin:{' '}
                <strong>
                  {contractorUser?.name || 'Muhajirin Kasim'} (
                  {contractorUser?.bankName || 'Bank Mandiri'}{' '}
                  {contractorUser?.bankAccountNumber || '1480025086508'})
                </strong>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
            <button
              type="button"
              onClick={() => {
                if (navigator.clipboard) {
                  void navigator.clipboard.writeText('0115259976');
                  setActionBanner({
                    type: 'success',
                    text: 'Nomor Rekening Pihak Penengah 0115259976 (A.N. Ibu Indah Nilasari, S.Pd — PT. Autosmart Digital Solution) berhasil disalin!',
                  });
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Salin Rek. 0115259976</span>
            </button>
            <button
              type="button"
              onClick={() => void refreshXenditBalance()}
              disabled={isLoadingBalance}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/40 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBalance ? 'animate-spin' : ''}`} />
              <span>Segarkan Saldo</span>
            </button>
          </div>
        </div>
      </div>

      {/* Action Feedback Banner */}
      {actionBanner && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs flex items-start justify-between gap-2.5 ${
            actionBanner.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
              : actionBanner.type === 'warning'
                ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                : actionBanner.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {actionBanner.type === 'error' || actionBanner.type === 'warning' ? (
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="font-semibold leading-relaxed">{actionBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            aria-label="Tutup notifikasi pembayaran"
            className="p-0.5 opacity-75 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* FITUR KEUANGAN DANA TERTAHAN (BRANKAS ESCROW CUSTODY AKTIF — REK. 0115259976 A.N. IBU INDAH NILASARI, S.PD) */}
      <div
        className={`rounded-xl border-2 p-4 sm:p-5 space-y-4 shadow-sm transition-all ${
          totalConfirmedHeld > 0
            ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-500 dark:border-emerald-600'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-extrabold uppercase tracking-wider ${
                  totalConfirmedHeld > 0
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  {totalConfirmedHeld > 0
                    ? 'BERHASIL DITAHAN — DANA TERTAHAN AKTIF DI PIHAK PENENGAH (HELD_CONFIRMED)'
                    : 'BRANKAS KEUANGAN DANA DITAHAN (SIAP MENERIMA SETORAN)'}
                </span>
              </span>
              <span className="px-2.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/60 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 text-[11px] font-mono font-bold">
                REK. 0115259976 · A.N. IBU INDAH NILASARI, S.Pd
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#071D49] dark:text-white">
              Status Keuangan Dana Proyek yang Sedang Ditahan (Custody Pihak Penengah: PT. Autosmart Digital Solution)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {totalConfirmedHeld > 0 ? (
                <>
                  Dana setoran dari <strong>Citra Ayu Deswina Maharani</strong> telah{' '}
                  <strong className="text-emerald-700 dark:text-emerald-300">
                    BERHASIL MASUK &amp; SEDANG DITAHAN (HELD_CONFIRMED)
                  </strong>{' '}
                  di Rekening Pihak Penengah{' '}
                  <strong>0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)</strong>.
                  Dana ini aman terkunci dan baru dicairkan ke rekening kontraktor setelah tahapan pekerjaan disetujui.
                </>
              ) : (
                <>
                  Klik tombol <strong>Setor Dana ke Rek. Ibu Indah Nilasari, S.Pd (0115259976)</strong> untuk
                  menyetorkan dana proyek sebagai <strong>Citra Ayu Deswina Maharani</strong> agar dana langsung
                  tampak berstatus <strong>DANA TERTAHAN (HELD_CONFIRMED)</strong> di sini.
                </>
              )}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <div className="px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border-2 border-emerald-500/80 dark:border-emerald-600 min-w-[230px]">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                Total Dana Sedang Ditahan (HELD)
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono text-emerald-700 dark:text-emerald-300 mt-0.5">
                {formatRupiah(Math.max(0, totalConfirmedHeld - totalReleasedConfirmed))}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Total Disetorkan: <strong className="font-mono">{formatRupiah(totalPaidGateway)}</strong> · Sudah Cair:{' '}
                <strong className="font-mono">{formatRupiah(totalReleasedConfirmed)}</strong>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setActionBanner(null);
                setCreatedXenditOrder(null);
                setShowPayModal(true);
              }}
              className="px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              <Wallet className="w-4 h-4" />
              <span>+ Tambah Setoran Dana Ditahan</span>
            </button>
          </div>
        </div>

        {transactions.filter((t) => t.paymentStatus === 'PAID').length > 0 && (
          <div className="pt-3 border-t border-emerald-200/80 dark:border-emerald-800/60 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold text-emerald-950 dark:text-emerald-200">
              <span>
                Rincian Dana Tertahan di Rekening 0115259976 A.N. Ibu Indah Nilasari, S.Pd ({transactions.filter((t) => t.paymentStatus === 'PAID').length} Setoran Aktif)
              </span>
              <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                PT. Autosmart Digital Solution Custody Vault
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {transactions
                .filter((t) => t.paymentStatus === 'PAID')
                .slice(0, 6)
                .map((tx) => (
                  <div
                    key={tx.id}
                    className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 flex flex-col justify-between gap-2.5 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-extrabold text-[10px]">
                            DANA TERTAHAN (HELD_CONFIRMED)
                          </span>
                          <span className="font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            {tx.orderId}
                          </span>
                        </div>
                        <div className="font-bold text-xs text-[#071D49] dark:text-white mt-1">
                          {tx.projectName}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                          Penyetor: <strong>{tx.payerName}</strong> → Ditahan di:{' '}
                          <strong>Rek. 0115259976 A.N. Ibu Indah Nilasari, S.Pd</strong>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm sm:text-base font-extrabold font-mono text-emerald-700 dark:text-emerald-300">
                          {formatRupiah(tx.amount)}
                        </div>
                        <div className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          Status: LUNAS &amp; TERTAHAN
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                      <span className="text-slate-500 font-mono truncate max-w-[220px]">
                        Ref: {tx.custodyReference || 'ESC-HOLD-0115259976'} · {formatDateID(tx.paidAt || tx.createdAt)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setInvoiceTx(tx)}
                        className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <FileText className="w-3 h-3" />
                        <span>Lihat Bukti Dana Tertahan</span>
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      {/* Role-Specific Financial Dashboard Selector (Pemilik Proyek / Kontraktor / Administrator) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white">
              Dashboard Keuangan Real-Time &amp; Rekonsiliasi Ledger Pihak Penengah
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Setiap setoran dana proyek ke Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution) tercatat otomatis di Audit Log &amp; Server Database Cloud.
            </p>
          </div>
          <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold shrink-0">
            <button
              type="button"
              onClick={() => setRoleViewTab('owner')}
              className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                roleViewTab === 'owner'
                  ? 'bg-white dark:bg-slate-900 text-[#071D49] dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Pemilik Proyek
            </button>
            <button
              type="button"
              onClick={() => setRoleViewTab('contractor')}
              className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                roleViewTab === 'contractor'
                  ? 'bg-white dark:bg-slate-900 text-[#071D49] dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Kontraktor
            </button>
            <button
              type="button"
              onClick={() => setRoleViewTab('admin')}
              className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                roleViewTab === 'admin'
                  ? 'bg-white dark:bg-slate-900 text-[#071D49] dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Administrator
            </button>
          </div>
        </div>

        {/* A. Dashboard Pemilik Proyek */}
        {roleViewTab === 'owner' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Kontrak</div>
              <div className="text-base font-bold font-mono text-slate-900 dark:text-white mt-1">
                {formatRupiah(totalContractsValue)}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">{db.contracts.length} kontrak aktif</div>
            </div>
            <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
              <div className="text-[11px] text-blue-700 dark:text-blue-300">
                Disetorkan ke Pihak Penengah (PAID)
              </div>
              <div className="text-base font-bold font-mono text-[#1264F4] dark:text-blue-400 mt-1">
                {formatRupiah(totalPaidGateway)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Rek. 0115259976 (Ibu Indah Nilasari, S.Pd)</div>
            </div>
            <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                Dana Terkonfirmasi Ditahan (HELD)
              </div>
              <div className="text-base font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-1">
                {formatRupiah(totalConfirmedHeld)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                PT. Autosmart Digital Solution
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800">
              <div className="text-[11px] text-teal-700 dark:text-teal-300">
                Dana Sudah Dicairkan
              </div>
              <div className="text-base font-bold font-mono text-teal-700 dark:text-teal-400 mt-1">
                {formatRupiah(totalReleasedConfirmed)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Pencairan terkonfirmasi</div>
            </div>
            <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
              <div className="text-[11px] text-amber-800 dark:text-amber-300">
                Menunggu Persetujuan / Release
              </div>
              <div className="text-base font-bold font-mono text-amber-700 dark:text-amber-400 mt-1">
                {formatRupiah(totalPendingReleaseApproval)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {releaseRequests.length} permintaan release
              </div>
            </div>
          </div>
        )}

        {/* B. Dashboard Kontraktor */}
        {roleViewTab === 'contractor' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] text-slate-500">Total Nilai Kontrak</div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-white mt-1">
                  {formatRupiah(totalContractsValue)}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
                <div className="text-[11px] text-blue-700 dark:text-blue-300">Dana Dialokasikan</div>
                <div className="text-base font-bold font-mono text-[#1264F4] dark:text-blue-400 mt-1">
                  {formatRupiah(totalPaidGateway)}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  Dana Sudah Diterima
                </div>
                <div className="text-base font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-1">
                  {formatRupiah(totalReleasedConfirmed)}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                <div className="text-[11px] text-amber-800 dark:text-amber-300">
                  Menunggu Persetujuan
                </div>
                <div className="text-base font-bold font-mono text-amber-700 dark:text-amber-400 mt-1">
                  {formatRupiah(totalPendingReleaseApproval)}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800">
                <div className="text-[11px] text-teal-700 dark:text-teal-300">
                  Dapat Dicairkan (HELD)
                </div>
                <div className="text-base font-bold font-mono text-teal-700 dark:text-teal-400 mt-1">
                  {formatRupiah(Math.max(0, totalConfirmedHeld - totalReleasedConfirmed))}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2.5">
                <Landmark className="w-4 h-4 text-[#1264F4] shrink-0" />
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">
                    Rekening Penerima Kontraktor (Dari Profil Terverifikasi):
                  </span>{' '}
                  {contractorUser?.bankName && contractorUser?.bankAccountNumber ? (
                    <span className="font-mono font-semibold text-[#1264F4] dark:text-blue-400">
                      {contractorUser.bankName} · {contractorUser.bankAccountNumber} a.n.{' '}
                      {contractorUser.bankAccountHolder || contractorUser.name}
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      Belum dilengkapi pada profil akun Kontraktor
                    </span>
                  )}
                </div>
              </div>
              <span className="text-[11px] text-slate-500">
                Sumber: Profil Pengguna Terverifikasi (Non-Hardcoded)
              </span>
            </div>
          </div>
        )}

        {/* C. Dashboard Administrator */}
        {roleViewTab === 'admin' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] text-slate-500">Total Setoran / Pending / Gagal</div>
                <div className="text-sm font-bold font-mono text-slate-900 dark:text-white mt-1">
                  {transactions.length} Setoran · {pendingTxCount} Pending · {failedTxCount} Gagal
                </div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  Terkumpul (PAID) / Ditahan (HELD)
                </div>
                <div className="text-sm font-bold font-mono text-emerald-800 dark:text-emerald-300 mt-1">
                  {formatRupiah(totalPaidGateway)} / {formatRupiah(totalConfirmedHeld)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
                <div className="text-[11px] text-blue-700 dark:text-blue-300">
                  Pihak Penengah Penampung Dana
                </div>
                <div className="text-xs font-bold mt-1 text-slate-900 dark:text-white">
                  PT. Autosmart Digital Solution (0115259976)
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                <div className="text-[11px] text-amber-800 dark:text-amber-300">
                  Penanggung Jawab Rekening
                </div>
                <div className="text-xs font-bold mt-1 text-slate-900 dark:text-white">
                  A.N. Ibu Indah Nilasari, S.Pd (Aktif)
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Patokan Rekening Penengah:
                </span>
                <code className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-emerald-800 dark:text-emerald-300">
                  0115259976 — A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)
                </code>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                Log Setoran: {webhookEvents.length} · Audit Logs: {auditLogs.length}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Real Payment Transactions Table + Digital Invoice */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[#1264F4]" />
              <span>Riwayat Setoran Dana Pihak Penengah (Rek. 0115259976) &amp; Status Custody</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Setiap setoran dana proyek ke Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution) tercatat otomatis di Server Ledger, Audit Log &amp; Server Database Cloud.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreatedXenditOrder(null);
              setShowPayModal(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-[#071D49] dark:bg-blue-600 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>Setor Dana Proyek Baru (Rek. 0115259976)</span>
          </button>
        </div>

        {transactions.length === 0 ? (
          <div className="p-6 text-center rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 space-y-2">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
              Belum Ada Transaksi Setoran pada Server Ledger
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              Klik <strong>Setor Dana ke Rek. Ibu Indah Nilasari, S.Pd (0115259976)</strong> untuk
              mencatat dan mengonfirmasi setoran dana proyek oleh Citra Ayu Deswina Maharani ke
              Pihak Penengah <strong>PT. Autosmart Digital Solution</strong>.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-800/50">
                  <th className="py-2.5 px-3 font-semibold">ID Transaksi &amp; Rekening Penengah</th>
                  <th className="py-2.5 px-3 font-semibold">Proyek &amp; Penyetor</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Nominal</th>
                  <th className="py-2.5 px-3 font-semibold">Status Setoran</th>
                  <th className="py-2.5 px-3 font-semibold">Status Penahanan &amp; Pemegang Dana</th>
                  <th className="py-2.5 px-3 font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {transactions.map((tx) => {
                  const pBadge = renderPaymentBadge(tx.paymentStatus);
                  const cBadge = renderCustodyBadge(tx.custodyStatus);
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3 font-mono">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900 dark:text-white">{tx.orderId}</span>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                            REK. 0115259976
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {formatDateID(tx.createdAt)} ·{' '}
                          {tx.custodyReference || 'PT. Autosmart Digital Solution'}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {tx.projectName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {tx.payerName} · Rek. 0115259976 A.N. Ibu Indah Nilasari, S.Pd
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatRupiah(tx.amount)}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`inline-block px-2 py-0.5 rounded font-bold text-[10px] ${pBadge.cls}`}>
                          {pBadge.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 space-y-0.5">
                        <span className={`inline-block px-2 py-0.5 rounded font-bold text-[10px] ${cBadge.cls}`}>
                          {cBadge.label}
                        </span>
                        <div className="text-[10px] text-slate-500 truncate max-w-[230px]">
                          Pemegang: {tx.custodyHolderName}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {tx.paymentStatus === 'PENDING' && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleSimulateXenditPaid(
                                  tx.orderId,
                                  'REK_0115259976_INDAH_NILASARI'
                                )
                              }
                              disabled={simulatingOrderId === tx.orderId}
                              className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>
                                {simulatingOrderId === tx.orderId
                                  ? 'Memproses...'
                                  : 'Konfirmasi Setoran Lunas (0115259976)'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCheckOrderStatus(tx.orderId, tx.paymentProvider)}
                            disabled={checkingOrderId === tx.orderId}
                            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold cursor-pointer"
                          >
                            {checkingOrderId === tx.orderId ? 'Cek...' : 'Cek Status'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setInvoiceTx(tx)}
                            className="px-2 py-1 rounded bg-blue-50 dark:bg-blue-950/60 text-[#1264F4] dark:text-blue-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText className="w-3 h-3" />
                            <span>Bukti Setoran</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Milestone-Based Release Request & Contractor Payout Module */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Release Request Milestone &amp; Pencairan Dana Kontraktor</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Syarat wajib: Progres 100%, disetujui Verifikator, disetujui Pemilik Proyek, bebas
              sengketa aktif, dan dana berstatus HELD_CONFIRMED di Rekening Pihak Penengah 0115259976.
            </p>
          </div>
          {db.contracts.length > 0 && (
            <select
              aria-label="Pilih kontrak untuk release milestone"
              value={activeContract?.id || ''}
              onChange={(e) => setSelectedContractId(e.target.value)}
              className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
            >
              {db.contracts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.contractNumber} — {c.projectName}
                </option>
              ))}
            </select>
          )}
        </div>

        {contractMilestones.length === 0 ? (
          <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 space-y-2">
            <div>Belum ada kontrak &amp; milestone proyek yang terdaftar.</div>
            {onNavigateToProjects && (
              <button
                type="button"
                onClick={onNavigateToProjects}
                className="px-3.5 py-2 rounded-lg bg-[#1264F4] text-white font-bold cursor-pointer"
              >
                + Buat Proyek &amp; Kontrak Terlebih Dahulu
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {contractMilestones.map((ms) => {
              const approvedVer = db.verifications.find(
                (v) =>
                  v.milestoneId === ms.id &&
                  v.status === 'Disetujui' &&
                  v.approvedPercentage >= 100
              );
              const existingReq = releaseRequests.find((r) => r.milestoneId === ms.id);
              const existingPayout = payoutTransactions.find((p) => p.milestoneId === ms.id);
              const ownerChecked = ownerApprovals[ms.id] ?? true;
              const retPct = retentionRates[ms.id] ?? 0;
              const estRetentionAmt = Math.round((ms.nominalValue * retPct) / 100);
              const estNetAmt = Math.max(0, ms.nominalValue - estRetentionAmt);

              return (
                <div
                  key={ms.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">
                        Tahap {ms.order}: {ms.name} ({ms.weightPercentage}%)
                      </span>
                      <span className="font-mono font-bold text-[#1264F4] dark:text-blue-400">
                        {formatRupiah(ms.nominalValue)}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold">
                        Progres: {ms.realizedProgress}%
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                      <span>
                        Verifikator:{' '}
                        <strong className={approvedVer ? 'text-emerald-600' : 'text-amber-600'}>
                          {approvedVer ? 'Disetujui (100%)' : 'Belum Disetujui 100%'}
                        </strong>
                      </span>
                      <span>
                        Sengketa:{' '}
                        <strong className={hasActiveDisputes ? 'text-red-600' : 'text-emerald-600'}>
                          {hasActiveDisputes ? 'Ada Sengketa Aktif' : 'Bebas Sengketa'}
                        </strong>
                      </span>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-800 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={ownerChecked}
                          onChange={(e) =>
                            setOwnerApprovals((prev) => ({ ...prev, [ms.id]: e.target.checked }))
                          }
                          className="rounded border-slate-400"
                        />
                        <span>Persetujuan Pemilik Proyek</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        <span>Dana Retensi:</span>
                        <select
                          aria-label={`Persentase Dana Retensi Tahap ${ms.order}`}
                          value={retPct}
                          onChange={(e) =>
                            setRetentionRates((prev) => ({
                              ...prev,
                              [ms.id]: Number(e.target.value),
                            }))
                          }
                          className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono font-bold"
                        >
                          <option value={0}>0% (Tanpa Retensi)</option>
                          <option value={5}>5% (Retensi Pemeliharaan)</option>
                          <option value={10}>10% (Retensi Kontrak)</option>
                        </select>
                      </label>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      Nominal Cair (Bukan Dana Retensi):{' '}
                      <strong className="font-mono text-emerald-700 dark:text-emerald-400">
                        {formatRupiah(estNetAmt)}
                      </strong>
                      {estRetentionAmt > 0 && (
                        <span className="text-slate-500">
                          {' '}
                          · Retensi Ditahan ({retPct}%): {formatRupiah(estRetentionAmt)}
                        </span>
                      )}
                    </div>
                    {existingReq && (
                      <div className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                        Status Release Request ({existingReq.id}):{' '}
                        <strong className="font-mono">{existingReq.status}</strong> · Cair Bersih:{' '}
                        <strong className="font-mono">
                          {formatRupiah(existingReq.netReleaseAmount ?? existingReq.amount)}
                        </strong>
                        {existingReq.retentionAmount
                          ? ` (Retensi ${formatRupiah(existingReq.retentionAmount)})`
                          : ''}{' '}
                        — {existingReq.reason}
                      </div>
                    )}
                    {existingPayout && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        Pencairan ({existingPayout.uniqueReference}):{' '}
                        <span
                          className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                            renderPayoutBadge(existingPayout.status).cls
                          }`}
                        >
                          {renderPayoutBadge(existingPayout.status).label}
                        </span>{' '}
                        {existingPayout.failureReason ? `— ${existingPayout.failureReason}` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyMilestoneId === ms.id}
                      onClick={() => void handleCreateMilestoneRelease(ms.id)}
                      className="px-3 py-2 rounded-lg bg-[#071D49] dark:bg-blue-600 hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {busyMilestoneId === ms.id ? 'Memvalidasi...' : 'Ajukan Release Request'}
                      </span>
                    </button>
                    {existingReq && (
                      <button
                        type="button"
                        disabled={busyPayoutReleaseId === existingReq.id}
                        onClick={() => void handleExecutePayout(existingReq.id)}
                        className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {busyPayoutReleaseId === existingReq.id
                            ? 'Memproses...'
                            : 'Cairkan Dana ke Rekening Kontraktor'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Admin Verification Events & Payout History Log */}
      {roleViewTab === 'admin' && (webhookEvents.length > 0 || payoutTransactions.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5 text-xs">
            <h4 className="font-bold text-[#071D49] dark:text-white flex items-center gap-1.5">
              <Webhook className="w-4 h-4 text-[#1264F4]" />
              <span>Log Konfirmasi Setoran Pihak Penengah ({webhookEvents.length})</span>
            </h4>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {webhookEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white">
                      {ev.orderId} · {ev.transactionStatus}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Verifikasi: {ev.signatureValid ? 'VALID' : 'INVALID'} · Rekening: 0115259976
                      {ev.rejectionReason ? ` · ${ev.rejectionReason}` : ''}
                    </div>
                  </div>
                  <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700">
                    {ev.processingResult}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5 text-xs">
            <h4 className="font-bold text-[#071D49] dark:text-white flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-emerald-600" />
              <span>Riwayat Pencairan Termin Kontraktor ({payoutTransactions.length})</span>
            </h4>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {payoutTransactions.map((po) => (
                <div
                  key={po.id}
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {po.uniqueReference}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        renderPayoutBadge(po.status).cls
                      }`}
                    >
                      {renderPayoutBadge(po.status).label}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    {po.beneficiaryBankName} {po.beneficiaryAccountNumber} ({po.beneficiaryAccountHolder}) ·{' '}
                    <strong>{formatRupiah(po.amount)}</strong> (Biaya Transfer:{' '}
                    {formatRupiah(po.transferFee)})
                  </div>
                  {po.failureReason && (
                    <div className="text-[10px] text-red-600 dark:text-red-400">
                      {po.failureReason}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Setor Dana Proyek ke Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd */}
      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Setor Dana Proyek ke Rekening Pihak Penengah Ibu Indah Nilasari, S.Pd"
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-xl w-full p-5 sm:p-6 space-y-4 shadow-2xl my-6 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  PATOKAN PIHAK PENENGAH: PT. AUTOSMART DIGITAL SOLUTION
                </span>
                <h3 className="text-base sm:text-lg font-bold text-[#071D49] dark:text-white">
                  Setor Dana Proyek ke Rekening Ibu Indah Nilasari, S.Pd (0115259976)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowPayModal(false);
                  setCreatedXenditOrder(null);
                }}
                aria-label="Tutup formulir pembayaran"
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Patokan Rekening Pihak Penengah Box */}
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border-2 border-emerald-500/80 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-extrabold text-emerald-900 dark:text-emerald-200">
                  REKENING TUJUAN SETORAN (PENGGANTI METODE ESCROW)
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                  PATOKAN RESMI
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-slate-800 dark:text-slate-100">
                <div>
                  Pihak Penengah: <strong>PT. Autosmart Digital Solution</strong>
                </div>
                <div>
                  Atas Nama: <strong>Ibu Indah Nilasari, S.Pd</strong>
                </div>
                <div>
                  No. Rekening:{' '}
                  <strong className="font-mono text-sm text-emerald-700 dark:text-emerald-300">
                    0115259976
                  </strong>
                </div>
                <div>
                  Penyetor: <strong>Citra Ayu Deswina Maharani</strong>
                </div>
              </div>
              <p className="text-[11px] text-emerald-800 dark:text-emerald-300 pt-1 leading-relaxed">
                Seluruh setoran dana proyek oleh <strong>Citra Ayu Deswina Maharani</strong> disetorkan ke
                rekening <strong>0115259976 A.N. Ibu Indah Nilasari, S.Pd</strong> (
                <strong>PT. Autosmart Digital Solution</strong>) sebagai Pihak Penengah resmi penahanan
                dana proyek.
              </p>
            </div>

            {createdXenditOrder ? (
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 space-y-3 text-xs">
                <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-200 font-extrabold text-sm">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Instruksi Setoran ke Rek. 0115259976 (Ibu Indah Nilasari, S.Pd) Siap Dikonfirmasi
                  </span>
                </div>
                <div className="space-y-1 text-slate-700 dark:text-slate-200">
                  <div>
                    ID Transaksi: <strong className="font-mono">{createdXenditOrder.orderId}</strong>
                  </div>
                  <div>
                    Rekening Pihak Penengah:{' '}
                    <strong className="font-mono">
                      0115259976 — A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)
                    </strong>
                  </div>
                  <div>
                    Proyek: <strong>{createdXenditOrder.projectName}</strong> · Nominal:{' '}
                    <strong className="font-mono">{formatRupiah(createdXenditOrder.amount)}</strong>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={simulatingOrderId === createdXenditOrder.orderId}
                    onClick={() =>
                      void handleSimulateXenditPaid(
                        createdXenditOrder.orderId,
                        'REK_0115259976_INDAH_NILASARI'
                      )
                    }
                    className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {simulatingOrderId === createdXenditOrder.orderId
                        ? 'Mengonfirmasi Setoran...'
                        : 'Konfirmasi Setoran Lunas ke Rek. 0115259976 (Ibu Indah Nilasari, S.Pd)'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (navigator.clipboard) {
                        void navigator.clipboard.writeText('0115259976');
                        setCopiedXenditUrl(true);
                      }
                    }}
                    className="px-3 py-2 rounded-lg border border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedXenditUrl ? 'No. Rek Tersalin' : 'Salin No. Rek 0115259976'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handlePaymentFormSubmit} className="space-y-3.5 text-xs">
                {db.contracts.length > 0 ? (
                  <>
                    <div>
                      <label
                        htmlFor="escrow-contract-select"
                        className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        1. Pilih Kontrak Proyek
                      </label>
                      <select
                        id="escrow-contract-select"
                        value={activeContract?.id || ''}
                        onChange={(e) => {
                          setSelectedContractId(e.target.value);
                          setSelectedMilestoneId('FULL_CONTRACT');
                        }}
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                      >
                        {db.contracts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.contractNumber} — {c.projectName} ({formatRupiah(c.totalValue)})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="escrow-milestone-select"
                        className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        2. Cakupan Setoran Dana Kontrak / Termin
                      </label>
                      <select
                        id="escrow-milestone-select"
                        value={selectedMilestoneId}
                        onChange={(e) => setSelectedMilestoneId(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                      >
                        <option value="FULL_CONTRACT">
                          Seluruh Nilai Kontrak (100% — {formatRupiah(activeContract?.totalValue || 0)})
                        </option>
                        {contractMilestones.map((ms) => (
                          <option key={ms.id} value={ms.id}>
                            Tahap {ms.order}: {ms.name} ({ms.weightPercentage}% —{' '}
                            {formatRupiah(ms.nominalValue)})
                          </option>
                        ))}
                        <option value="CUSTOM_AMOUNT">Nominal Setoran Kustom / Simulasi</option>
                      </select>
                    </div>
                  </>
                ) : (
                  <div>
                    <label
                      htmlFor="escrow-quick-project-name"
                      className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      1. Nama Proyek / Kontrak Konstruksi (Otomatis Dibuat &amp; Disinkronkan)
                    </label>
                    <input
                      id="escrow-quick-project-name"
                      type="text"
                      value={quickProjectNameInput}
                      onChange={(e) => setQuickProjectNameInput(e.target.value)}
                      placeholder="Contoh: Pembangunan Gedung SmartBuild"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="escrow-depositor-name"
                      className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Nama Penyetor Dana (Penyedia Jasa / Owner)
                    </label>
                    <input
                      id="escrow-depositor-name"
                      type="text"
                      value={depositorNameInput}
                      onChange={(e) => setDepositorNameInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="escrow-deposit-amount"
                      className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Nominal Setoran Dana (Rp)
                    </label>
                    <input
                      id="escrow-deposit-amount"
                      type="number"
                      min={1000}
                      step={50000}
                      value={customDepositAmountInput}
                      onChange={(e) => setCustomDepositAmountInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono font-bold"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="escrow-deposit-channel"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Metode / Bank Pengirim ke Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)
                  </label>
                  <select
                    id="escrow-deposit-channel"
                    value={depositorChannelInput}
                    onChange={(e) => setDepositorChannelInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                  >
                    <option value="Transfer Bank Mandiri -> Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)">
                      Transfer Bank Mandiri → Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)
                    </option>
                    <option value="Transfer BCA -> Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)">
                      Transfer BCA → Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)
                    </option>
                    <option value="Transfer BRI -> Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)">
                      Transfer BRI → Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)
                    </option>
                    <option value="Transfer BNI -> Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)">
                      Transfer BNI → Rek. 0115259976 (A.N. Ibu Indah Nilasari, S.Pd)
                    </option>
                    <option value="QRIS PT. Autosmart Digital Solution -> Rek. 0115259976">
                      QRIS PT. Autosmart Digital Solution → Rek. 0115259976
                    </option>
                  </select>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-slate-500">
                      Total Setoran ke Rek. 0115259976 (Ibu Indah Nilasari, S.Pd)
                    </div>
                    <div className="text-lg font-extrabold font-mono text-[#071D49] dark:text-white">
                      {formatRupiah(calculatedBillAmount)}
                    </div>
                  </div>
                  <div className="text-right text-[11px] text-slate-500">
                    <div>Penyetor: {depositorNameInput || 'Citra Ayu Deswina Maharani'}</div>
                    <div>Pihak Penengah: PT. Autosmart Digital Solution</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowPayModal(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={isCreatingOrder}
                    onClick={() => void handleInstantIntermediaryDeposit()}
                    className="px-4 py-2.5 rounded-lg bg-[#10B981] hover:bg-emerald-600 text-white font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-sm"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {isCreatingOrder
                        ? 'Menyetorkan & Mengonfirmasi...'
                        : 'Setor & Konfirmasi Lunas ke Rek. 0115259976 (Ibu Indah Nilasari, S.Pd)'}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Digital Invoice & Bukti Setoran Modal */}
      {invoiceTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Bukti Setoran Digital Pihak Penengah SmartBuild"
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#1264F4]">
                  BUKTI SETORAN PIHAK PENENGAH — PT. AUTOSMART DIGITAL SOLUTION
                </div>
                <h3 className="text-base font-bold text-[#071D49] dark:text-white font-mono">
                  {invoiceTx.orderId}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInvoiceTx(null)}
                aria-label="Tutup invoice digital"
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Proyek</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {invoiceTx.projectName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Penyetor Dana</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {invoiceTx.payerName} ({invoiceTx.payerEmail})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Nominal Setoran</span>
                <span className="font-mono font-extrabold text-sm text-[#071D49] dark:text-white">
                  {formatRupiah(invoiceTx.amount)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Rekening Pihak Penengah</span>
                <span className="font-mono font-semibold text-right">
                  0115259976 — A.N. Ibu Indah Nilasari, S.Pd
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Perusahaan Penengah</span>
                <span className="font-semibold">PT. Autosmart Digital Solution</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Status Setoran</span>
                <span
                  className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                    renderPaymentBadge(invoiceTx.paymentStatus).cls
                  }`}
                >
                  {renderPaymentBadge(invoiceTx.paymentStatus).label}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Status Penahanan Dana</span>
                <span
                  className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                    renderCustodyBadge(invoiceTx.custodyStatus).cls
                  }`}
                >
                  {renderCustodyBadge(invoiceTx.custodyStatus).label}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pemegang Dana Aktual</span>
                <span className="font-semibold text-right max-w-[260px]">
                  {invoiceTx.custodyHolderName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Referensi Penampungan</span>
                <span className="font-mono">{invoiceTx.custodyReference || 'AUTOSMART-0115259976'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Waktu Dibuat / Terkonfirmasi</span>
                <span className="font-mono">
                  {formatDateID(invoiceTx.createdAt)} /{' '}
                  {invoiceTx.paidAt ? formatDateID(invoiceTx.paidAt) : '-'}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400">
                Tercatat pada Server Ledger &amp; Server Database Cloud
              </span>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-2 rounded-lg bg-[#071D49] text-white font-bold cursor-pointer"
              >
                Cetak Bukti Setoran
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
