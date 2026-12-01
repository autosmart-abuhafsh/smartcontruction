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
  createMidtransSnapOrderApi,
  createMilestoneReleaseRequestApi,
  createXenditInvoiceApi,
  executeContractorPayoutApi,
  fetchPaymentRuntimeConfig,
  fetchServerFinancialLedger,
  fetchXenditBalanceApi,
  loadMidtransSnapScript,
  PaymentRuntimeConfigResponse,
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
  const [ledger, setLedger] = useState<ServerFinancialLedgerState | null>(null);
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

  const refreshServerData = async (silent = false) => {
    if (!silent) setIsLoadingLedger(true);
    try {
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
      if (led) setLedger(led);
    } finally {
      if (!silent) setIsLoadingLedger(false);
    }
  };

  useEffect(() => {
    void refreshServerData(false);
    // Automatic background refresh every 6 seconds so remote clients (e.g. Kalimantan) see payment & payout changes live
    const timer = window.setInterval(() => {
      void refreshServerData(true);
    }, 6000);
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

  const calculatedBillAmount = useMemo(() => {
    if (!activeContract) return 0;
    if (selectedMilestoneId === 'FULL_CONTRACT') {
      return Math.round(activeContract.totalValue);
    }
    const ms = contractMilestones.find((m) => m.id === selectedMilestoneId);
    if (!ms) return Math.round(activeContract.totalValue);
    return Math.round((activeContract.totalValue * ms.weightPercentage) / 100);
  }, [activeContract, selectedMilestoneId, contractMilestones]);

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
    if (!activeContract || !activeProject) {
      setActionBanner({
        type: 'warning',
        text: 'Belum ada kontrak proyek aktif. Silakan buat proyek & kontrak terlebih dahulu di menu Proyek Saya / Kontrak Digital.',
      });
      return;
    }

    setIsCreatingOrder(true);
    setActionBanner(null);
    setCreatedXenditOrder(null);
    setCopiedXenditUrl(false);

    const ms =
      selectedMilestoneId !== 'FULL_CONTRACT'
        ? contractMilestones.find((m) => m.id === selectedMilestoneId)
        : undefined;

    try {
      const res = await createXenditInvoiceApi(currentUser, {
        projectId: activeProject.id,
        projectName: activeProject.name,
        contractId: activeContract.id,
        contractNumber: activeContract.contractNumber,
        contractTotalValue: activeContract.totalValue,
        milestoneId: ms?.id,
        milestonePercentage: ms?.weightPercentage,
        requestedAmount: calculatedBillAmount,
        beneficiaryUserId: contractorUser?.id,
        beneficiaryName: contractorUser?.name,
        successRedirectUrl:
          typeof window !== 'undefined' && window.location.origin.startsWith('https://')
            ? window.location.origin
            : undefined,
      });

      if (!res.ok || !res.invoiceUrl || !res.orderId) {
        setActionBanner({
          type: res.code === 'XENDIT_NOT_CONFIGURED' ? 'warning' : 'error',
          text:
            res.error ||
            'Invoice Xendit gagal dibuat. Pastikan konfigurasi Xendit Mode Tes aktif.',
        });
        await refreshServerData();
        return;
      }

      const finalAmount = res.transaction?.amount || calculatedBillAmount;
      setCreatedXenditOrder({
        orderId: res.orderId,
        invoiceId: res.invoiceId || res.transaction?.xenditInvoiceId || '-',
        invoiceUrl: res.invoiceUrl,
        amount: finalAmount,
        projectName: activeProject.name,
      });
      setActionBanner({
        type: 'success',
        text: `Invoice Xendit ${res.orderId} berhasil dibuat. Klik tombol "Simulasikan Pembayaran Lunas (Mode Tes)" untuk langsung mengonfirmasi pembayaran dan penahanan dana (HELD_CONFIRMED) secara otomatis.`,
      });
      onSyncBackendPaymentEvent?.({
        eventType: 'INVOICE_CREATED',
        orderId: res.orderId,
        projectId: activeProject.id,
        projectName: activeProject.name,
        contractId: activeContract.id,
        milestoneId: ms?.id,
        milestoneName: ms ? `Tahap ${ms.order}: ${ms.name}` : 'Setoran Kontrak Penuh (100%)',
        amount: finalAmount,
        paymentMethod: 'XENDIT_INVOICE (Mode Tes)',
        actorName: currentUser.name,
        summary: `Membuat Invoice Xendit Mode Tes ${res.orderId} (${res.invoiceId}) senilai ${formatRupiah(finalAmount)} untuk proyek ${activeProject.name}.`,
      });
      await refreshServerData();
    } finally {
      setIsCreatingOrder(false);
    }
  };

  const handleSimulateXenditPaid = async (orderId: string, channel = 'MANDIRI_VA') => {
    setSimulatingOrderId(orderId);
    setActionBanner(null);
    try {
      const res = await simulateXenditPaymentApi(currentUser, {
        orderId,
        paymentChannel: channel,
      });
      if (res.ok && res.transaction) {
        const tx = res.transaction;
        const ms = tx.milestoneId
          ? db.contract_milestones.find((m) => m.id === tx.milestoneId)
          : undefined;
        setActionBanner({
          type: 'success',
          text: `Pembayaran Xendit Mode Tes untuk ${tx.orderId} (${formatRupiah(tx.amount)}) berhasil dikonfirmasi LUNAS (${tx.paymentStatus}) dan dana ditahan (${tx.custodyStatus}) di Saldo Penampungan Xendit!`,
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
          paymentMethod: `Xendit Mode Tes (${channel})`,
          actorName: currentUser.name,
          summary: `Pembayaran Xendit Mode Tes ${tx.orderId} senilai ${formatRupiah(tx.amount)} terkonfirmasi LUNAS (PAID) & Dana Ditahan (HELD_CONFIRMED) di Saldo Penampungan Xendit.`,
        });
        if (createdXenditOrder?.orderId === orderId) {
          setShowPayModal(false);
          setCreatedXenditOrder(null);
        }
      } else {
        setActionBanner({
          type: 'error',
          text: res.error || `Gagal mensimulasikan pembayaran untuk ${orderId}.`,
        });
      }
      await refreshServerData();
    } finally {
      setSimulatingOrderId(null);
    }
  };

  const handleStartMidtransPayment = async () => {
    if (!activeContract || !activeProject) {
      setActionBanner({
        type: 'warning',
        text: 'Belum ada kontrak proyek aktif. Silakan buat proyek & kontrak terlebih dahulu di menu Proyek Saya / Kontrak Digital.',
      });
      return;
    }

    setIsCreatingOrder(true);
    setActionBanner(null);

    const ms =
      selectedMilestoneId !== 'FULL_CONTRACT'
        ? contractMilestones.find((m) => m.id === selectedMilestoneId)
        : undefined;

    try {
      const res = await createMidtransSnapOrderApi(currentUser, {
        projectId: activeProject.id,
        projectName: activeProject.name,
        contractId: activeContract.id,
        contractNumber: activeContract.contractNumber,
        contractTotalValue: activeContract.totalValue,
        milestoneId: ms?.id,
        milestonePercentage: ms?.weightPercentage,
        requestedAmount: calculatedBillAmount,
        payerPhone: currentUser.phone,
        beneficiaryUserId: contractorUser?.id,
        beneficiaryName: contractorUser?.name,
        enabledPayments: selectedChannels,
      });

      if (!res.ok || !res.snapToken) {
        setActionBanner({
          type: res.code === 'MIDTRANS_NOT_CONFIGURED' ? 'warning' : 'error',
          text:
            res.error ||
            'Transaksi Midtrans gagal dibuat. Pastikan MIDTRANS_SERVER_KEY dan MIDTRANS_CLIENT_KEY sudah dikonfigurasi pada Server Environment.',
        });
        await refreshServerData();
        return;
      }

      onSyncBackendPaymentEvent?.({
        eventType: 'INVOICE_CREATED',
        orderId: res.orderId,
        projectId: activeProject.id,
        projectName: activeProject.name,
        contractId: activeContract.id,
        milestoneId: ms?.id,
        milestoneName: ms ? `Tahap ${ms.order}: ${ms.name}` : 'Setoran Kontrak Penuh (100%)',
        amount: calculatedBillAmount,
        paymentMethod: 'MIDTRANS_SNAP',
        actorName: currentUser.name,
        summary: `Membuat Order Midtrans Snap ${res.orderId} senilai ${formatRupiah(calculatedBillAmount)} untuk proyek ${activeProject.name}.`,
      });

      setShowPayModal(false);
      await refreshServerData();

      // Load official Midtrans Snap.js using public Client Key returned by backend
      const snapJsUrl =
        runtimeConfig?.midtrans.snapJsUrl || 'https://app.sandbox.midtrans.com/snap/snap.js';
      const clientKey = runtimeConfig?.midtrans.clientKey || '';
      const loaded = await loadMidtransSnapScript(snapJsUrl, clientKey);

      if (loaded && window.snap) {
        setActionBanner({
          type: 'info',
          text: `Order ${res.orderId} berhasil dibuat (Status: Menunggu Pembayaran). Selesaikan pembayaran pada jendela Midtrans Snap; status final hanya diperbarui setelah webhook Midtrans terverifikasi.`,
        });
        window.snap.pay(res.snapToken, {
          onSuccess: () => {
            setActionBanner({
              type: 'info',
              text: `Transaksi ${res.orderId} dikirim dari browser. Memverifikasi status resmi melalui backend Midtrans Status API & Webhook...`,
            });
            if (res.orderId) void handleCheckOrderStatus(res.orderId, 'MIDTRANS_SNAP');
          },
          onPending: () => {
            setActionBanner({
              type: 'info',
              text: `Order ${res.orderId} berstatus Menunggu Pembayaran (Pending). Silakan selesaikan pembayaran di Virtual Account / QRIS Sandbox Midtrans.`,
            });
            if (res.orderId) void handleCheckOrderStatus(res.orderId, 'MIDTRANS_SNAP');
          },
          onError: () => {
            setActionBanner({
              type: 'error',
              text: `Pembayaran untuk order ${res.orderId} gagal atau dibatalkan pada Snap Midtrans.`,
            });
            if (res.orderId) void handleCheckOrderStatus(res.orderId, 'MIDTRANS_SNAP');
          },
          onClose: () => {
            setActionBanner({
              type: 'info',
              text: `Jendela Snap ditutup untuk order ${res.orderId}. Status pembayaran tetap Menunggu Pembayaran hingga terkonfirmasi oleh webhook Midtrans.`,
            });
            void refreshServerData();
          },
        });
      } else if (res.redirectUrl) {
        setActionBanner({
          type: 'info',
          text: `Order ${res.orderId} berhasil dibuat. Gunakan tautan halaman pembayaran Midtrans Snap pada riwayat transaksi untuk menyelesaikan pembayaran.`,
        });
      }
    } finally {
      setIsCreatingOrder(false);
    }
  };

  const handlePaymentFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedGateway === 'XENDIT') {
      await handleStartXenditPayment();
    } else {
      await handleStartMidtransPayment();
    }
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
        progressPercentage: ms.realizedProgress,
        verifierApproved: Boolean(approvedVer),
        verifierName: approvedVer?.verifierName,
        ownerApproved: Boolean(ownerApprovals[ms.id]),
        ownerName: ownerUser?.name || currentUser.name,
        hasActiveDispute: hasActiveDisputes,
        contractorUserId: contractorUser?.id || '',
        contractorName: contractorUser?.name || activeProject.contractorName,
        beneficiaryBankName: contractorUser?.bankName || '',
        beneficiaryAccountNumber: contractorUser?.bankAccountNumber || '',
        beneficiaryAccountHolder: contractorUser?.bankAccountHolder || '',
        depositorUserId: ownerUser?.id,
        depositorAccountNumber: ownerUser?.bankAccountNumber,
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
      {/* Top Banner: Xendit Mode Tes & Midtrans Payment + Honest Escrow Custody Status */}
      <div className="bg-gradient-to-r from-[#071D49] via-[#0B2B68] to-[#0E3A5D] text-white rounded-xl p-5 border border-blue-500/30 shadow-md space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded text-[11px] font-mono font-bold ${
                  runtimeConfig?.xendit?.configured
                    ? 'bg-emerald-500/25 border border-emerald-400/50 text-emerald-200'
                    : 'bg-sky-500/25 border border-sky-300/40 text-sky-100'
                }`}
              >
                XENDIT ({runtimeConfig?.xendit?.configured
                  ? runtimeConfig.xendit.isTestMode
                    ? 'MODE TES AKTIF'
                    : 'LIVE MODE'
                  : 'SIAP AKTIVASI MODE TES'})
              </span>
              <span className="px-2.5 py-0.5 rounded bg-blue-400/20 border border-blue-300/40 text-blue-100 text-[11px] font-mono font-bold">
                MIDTRANS ({runtimeConfig?.midtrans.environment || 'SANDBOX'})
              </span>
              <span
                className={`px-2.5 py-0.5 rounded text-[11px] font-mono font-bold ${
                  runtimeConfig?.escrow.enabled
                    ? 'bg-emerald-500/25 border border-emerald-400/40 text-emerald-200'
                    : 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                }`}
              >
                {runtimeConfig?.escrow.providerStatus || 'ESCROW_PROVIDER_NOT_CONFIGURED'}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded text-[11px] font-mono font-bold ${
                  runtimeConfig?.payout.enabled
                    ? 'bg-emerald-500/25 border border-emerald-400/40 text-emerald-200'
                    : 'bg-slate-500/30 border border-slate-400/40 text-slate-200'
                }`}
              >
                PAYOUT: {runtimeConfig?.payout.enabled ? runtimeConfig.payout.provider : 'NONAKTIF'}
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-bold">
              Sistem Escrow Smart Contract: Xendit Mode Tes (Invoice + Saldo + Payout) &amp; Midtrans Snap
            </h2>
            <p className="text-xs text-blue-100 leading-relaxed max-w-3xl">
              Pemilik proyek menyetor dana melalui <strong>Xendit Mode Tes</strong> (atau Midtrans Snap),
              dana ditahan pada <strong>Saldo Penampungan Xendit</strong> selama pelaksanaan &amp;
              verifikasi bukti digital (H0–H185), dan dicairkan (<strong>Bukan Dana Retensi</strong>)
              langsung ke rekening kontraktor melalui <strong>Xendit Payouts v2</strong> setelah syarat terpenuhi.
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
              <span>Bayar Dana Proyek (Xendit / Midtrans)</span>
            </button>
          </div>
        </div>

        {/* Live Xendit Mode Tes Cash Balance Card when configured */}
        {runtimeConfig?.xendit?.configured && (
          <div className="p-3.5 rounded-lg bg-emerald-950/55 border border-emerald-400/40 text-emerald-100 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Landmark className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-emerald-200">
                  Saldo Penampungan Xendit ({runtimeConfig.xendit.isTestMode ? 'Mode Tes — Real API' : 'Live Mode'})
                </div>
                <div className="text-sm sm:text-base font-extrabold font-mono text-white mt-0.5">
                  {xenditBalance?.ok
                    ? formatRupiah(xenditBalance.balance)
                    : isLoadingBalance
                      ? 'Memuat saldo Xendit...'
                      : xenditBalance?.error || 'Saldo belum tersedia'}
                </div>
                <div className="text-[11px] text-emerald-200/90 mt-0.5">
                  Custody: {runtimeConfig.escrow.custodyHolderLabel} · Payout: {runtimeConfig.payout.provider}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refreshXenditBalance()}
              disabled={isLoadingBalance}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/40 text-white text-[11px] font-bold flex items-center gap-1.5 self-start sm:self-center cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBalance ? 'animate-spin' : ''}`} />
              <span>Segarkan Saldo Xendit</span>
            </button>
          </div>
        )}

        {/* Honest Setup Notice when Xendit Mode Tes / Escrow is not yet configured */}
        {(!runtimeConfig || !runtimeConfig.escrow.enabled) && (
          <div className="p-3.5 rounded-lg bg-amber-950/60 border border-amber-400/50 text-amber-100 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-amber-200">
                Aktivasi Xendit Mode Tes (Simulasi Real Invoice + Saldo Penampungan + Payout Bank Mandiri)
              </div>
              <p className="leading-relaxed">
                Untuk mengaktifkan simulasi lengkap <strong>Setor Dana → Dana Ditahan → Cair ke Rekening Kontraktor</strong> hari ini,
                buat <strong>Secret Key Mode Tes</strong> (<code className="font-mono">xnd_development_...</code>) di Xendit Dashboard
                (<em>Settings → Developers → API Keys</em> dengan izin <strong>Money-in: Write</strong> &amp; <strong>Money-out: Write</strong>),
                lalu simpan sebagai <code className="font-mono font-bold">XENDIT_SECRET_KEY</code> pada konfigurasi Server Environment.
              </p>
            </div>
          </div>
        )}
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

      {/* Role-Specific Financial Dashboard Selector (Pemilik Proyek / Kontraktor / Administrator) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white">
              Dashboard Keuangan Real-Time &amp; Rekonsiliasi Ledger
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Data keuangan bersifat server-authoritative — browser tidak dapat memalsukan status
              pembayaran, penahanan dana, atau payout.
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
                Dibayarkan via Gateway (PAID)
              </div>
              <div className="text-base font-bold font-mono text-[#1264F4] dark:text-blue-400 mt-1">
                {formatRupiah(totalPaidGateway)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Terkonfirmasi Server</div>
            </div>
            <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                Dana Terkonfirmasi Ditahan (HELD)
              </div>
              <div className="text-base font-bold font-mono text-emerald-700 dark:text-emerald-400 mt-1">
                {formatRupiah(totalConfirmedHeld)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {runtimeConfig?.escrow.enabled ? runtimeConfig.escrow.providerName : 'Mitra Escrow Belum Aktif'}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800">
              <div className="text-[11px] text-teal-700 dark:text-teal-300">
                Dana Sudah Dicairkan
              </div>
              <div className="text-base font-bold font-mono text-teal-700 dark:text-teal-400 mt-1">
                {formatRupiah(totalReleasedConfirmed)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">Payout terkonfirmasi</div>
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
                <div className="text-[11px] text-slate-500">Total Pembayaran / Pending / Gagal</div>
                <div className="text-sm font-bold font-mono text-slate-900 dark:text-white mt-1">
                  {transactions.length} Order · {pendingTxCount} Pending · {failedTxCount} Gagal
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
                  Status Xendit &amp; Midtrans
                </div>
                <div className="text-xs font-bold mt-1 text-slate-900 dark:text-white">
                  Xendit: {runtimeConfig?.xendit?.configured ? runtimeConfig.xendit.environment : 'Belum Aktif'} ·
                  Midtrans: {runtimeConfig?.midtrans.configured ? runtimeConfig.midtrans.environment : 'Belum Aktif'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                <div className="text-[11px] text-amber-800 dark:text-amber-300">
                  Mitra Escrow &amp; Payout
                </div>
                <div className="text-xs font-bold mt-1 text-slate-900 dark:text-white">
                  Escrow: {runtimeConfig?.escrow.enabled ? 'Aktif' : 'Belum Aktif'} · Payout:{' '}
                  {runtimeConfig?.payout.enabled ? 'Aktif' : 'Nonaktif'}
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Webhook className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Xendit Webhook Endpoint (Invoices):
                  </span>
                  <code className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-emerald-800 dark:text-emerald-300">
                    /api/xendit/webhook
                  </code>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  Webhook Events: {webhookEvents.length} · Audit Logs: {auditLogs.length}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Webhook className="w-4 h-4 text-[#1264F4] shrink-0" />
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Midtrans Notification Endpoint:
                </span>
                <code className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-[#071D49] dark:text-blue-300">
                  /api/midtrans/notification
                </code>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Real Payment Transactions Table (Xendit & Midtrans) + Digital Invoice */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[#1264F4]" />
              <span>Riwayat Pembayaran Xendit / Midtrans &amp; Status Custody (Server Ledger)</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Setiap transaksi mencantumkan gateway pembayaran, status pembayaran terverifikasi server,
              status custody escrow terpisah, dan invoice digital resmi.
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
            <span>Buat Tagihan Pembayaran Baru</span>
          </button>
        </div>

        {transactions.length === 0 ? (
          <div className="p-6 text-center rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 space-y-2">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
              Belum Ada Transaksi Pembayaran pada Server Ledger
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              Klik <strong>Bayar Dana Proyek (Xendit / Midtrans)</strong> untuk membuat tagihan resmi
              di backend dan melakukan pembayaran (Virtual Account / QRIS / E-Wallet / Simulate Payment Mode Tes).
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-800/50">
                  <th className="py-2.5 px-3 font-semibold">Order ID &amp; Gateway</th>
                  <th className="py-2.5 px-3 font-semibold">Proyek &amp; Penyetor</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Nominal</th>
                  <th className="py-2.5 px-3 font-semibold">Payment Status</th>
                  <th className="py-2.5 px-3 font-semibold">Custody Status &amp; Pemegang Dana</th>
                  <th className="py-2.5 px-3 font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {transactions.map((tx) => {
                  const pBadge = renderPaymentBadge(tx.paymentStatus);
                  const cBadge = renderCustodyBadge(tx.custodyStatus);
                  const isXendit = tx.paymentProvider === 'XENDIT_INVOICE';
                  const payUrl = safeHttpsUrl(isXendit ? tx.xenditInvoiceUrl : tx.snapRedirectUrl);
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-3 font-mono">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900 dark:text-white">{tx.orderId}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                              isXendit
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                            }`}
                          >
                            {isXendit ? 'XENDIT' : 'MIDTRANS'}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {formatDateID(tx.createdAt)} ·{' '}
                          {tx.xenditInvoiceId || tx.midtransTransactionId || 'Menunggu Konfirmasi'}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {tx.projectName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {tx.payerName} · {tx.paymentMethod}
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
                          {isXendit && tx.paymentStatus === 'PENDING' && (
                            <button
                              type="button"
                              onClick={() => void handleSimulateXenditPaid(tx.orderId, 'MANDIRI_VA')}
                              disabled={simulatingOrderId === tx.orderId}
                              className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>
                                {simulatingOrderId === tx.orderId
                                  ? 'Memproses...'
                                  : 'Simulasikan Lunas (Mode Tes)'}
                              </span>
                            </button>
                          )}
                          {payUrl && tx.paymentStatus === 'PENDING' && (
                            <a
                              href={payUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-1 rounded border border-emerald-600 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-[11px] font-bold inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>{isXendit ? 'Checkout Xendit' : 'Bayar'}</span>
                            </a>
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
                            <span>Invoice</span>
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

      {/* Milestone-Based Release Request & Contractor Payout Module (Bagian 7 & 8) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Release Request Milestone &amp; Pencairan Dana Kontraktor</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Syarat wajib: Progres 100%, disetujui Verifikator, disetujui Pemilik Proyek, bebas
              sengketa aktif, dan dana berstatus HELD_CONFIRMED di penyedia escrow.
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
              const ownerChecked = Boolean(ownerApprovals[ms.id]);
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
                        {existingReq.retentionAmount ? ` (Retensi ${formatRupiah(existingReq.retentionAmount)})` : ''} —{' '}
                        {existingReq.reason}
                      </div>
                    )}
                    {existingPayout && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        Payout ({existingPayout.uniqueReference}):{' '}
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
                            : runtimeConfig?.xendit?.configured
                              ? 'Cairkan Dana (Xendit Payout)'
                              : 'Eksekusi Payout'}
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

      {/* Admin Webhook Events & Payout History Log */}
      {roleViewTab === 'admin' && (webhookEvents.length > 0 || payoutTransactions.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5 text-xs">
            <h4 className="font-bold text-[#071D49] dark:text-white flex items-center gap-1.5">
              <Webhook className="w-4 h-4 text-[#1264F4]" />
              <span>Daftar Webhook Midtrans ({webhookEvents.length})</span>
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
                      Sig: {ev.signatureValid ? 'VALID' : 'INVALID'} · Merchant:{' '}
                      {ev.merchantValid ? 'VALID' : 'MISMATCH'}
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
              <span>Riwayat Payout Kontraktor ({payoutTransactions.length})</span>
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

      {/* Modal: Bayar Dana Proyek via Xendit Mode Tes atau Midtrans Snap */}
      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Bayar Dana Proyek via Xendit atau Midtrans"
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-xl w-full p-5 sm:p-6 space-y-4 shadow-2xl my-6 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  {selectedGateway === 'XENDIT'
                    ? `XENDIT CHECKOUT (${runtimeConfig?.xendit?.isTestMode === false ? 'LIVE MODE' : 'MODE TES'})`
                    : `MIDTRANS SNAP (${runtimeConfig?.midtrans.environment || 'SANDBOX'})`}
                </span>
                <h3 className="text-base sm:text-lg font-bold text-[#071D49] dark:text-white">
                  Bayar Dana Proyek ke Smart Contract Escrow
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

            {/* Gateway Switcher */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedGateway('XENDIT');
                  setGatewayManuallyChosen(true);
                  setCreatedXenditOrder(null);
                }}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  selectedGateway === 'XENDIT'
                    ? 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/50 text-slate-900 dark:text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 text-slate-600 dark:text-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-extrabold">Xendit Mode Tes</span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold">
                    DISARANKAN
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Invoice + Saldo Penampungan + Payout Bank Mandiri
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedGateway('MIDTRANS');
                  setGatewayManuallyChosen(true);
                  setCreatedXenditOrder(null);
                }}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  selectedGateway === 'MIDTRANS'
                    ? 'border-[#1264F4] bg-blue-50/80 dark:bg-blue-950/50 text-slate-900 dark:text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 text-slate-600 dark:text-slate-300'
                }`}
              >
                <div className="text-xs font-extrabold">Midtrans Snap (Sandbox)</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  QRIS &amp; Virtual Account via Midtrans Snap Pop-up
                </div>
              </button>
            </div>

            {db.contracts.length === 0 ? (
              <div className="p-5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-3">
                <div className="font-bold">Belum Ada Kontrak Digital yang Terdaftar</div>
                <p>
                  Nominal tagihan pembayaran harus dihitung oleh server berdasarkan Kontrak Digital
                  yang sah (tidak dapat diinput bebas). Silakan buat Proyek &amp; Kontrak terlebih
                  dahulu di menu Proyek Saya.
                </p>
                {onNavigateToProjects && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowPayModal(false);
                      onNavigateToProjects();
                    }}
                    className="px-4 py-2 rounded-lg bg-[#1264F4] text-white font-bold cursor-pointer"
                  >
                    Buka Menu Proyek Saya
                  </button>
                )}
              </div>
            ) : createdXenditOrder ? (
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 space-y-3 text-xs">
                <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-200 font-extrabold text-sm">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Invoice Xendit Mode Tes Siap Dibayar</span>
                </div>
                <div className="space-y-1 text-slate-700 dark:text-slate-200">
                  <div>
                    Order ID: <strong className="font-mono">{createdXenditOrder.orderId}</strong>
                  </div>
                  <div>
                    Xendit Invoice ID:{' '}
                    <strong className="font-mono">{createdXenditOrder.invoiceId}</strong>
                  </div>
                  <div>
                    Proyek: <strong>{createdXenditOrder.projectName}</strong> · Nominal:{' '}
                    <strong className="font-mono">{formatRupiah(createdXenditOrder.amount)}</strong>
                  </div>
                </div>
                <p className="text-[11px] text-emerald-900 dark:text-emerald-200 leading-relaxed">
                  1. Klik <strong>Simulasikan Pembayaran Lunas (Mode Tes)</strong> di bawah untuk langsung mengonfirmasi pembayaran VA Mandiri/QRIS di backend &amp; menahan dana di Saldo Penampungan Xendit (<strong>HELD_CONFIRMED</strong>).<br />
                  2. Atau buka halaman Xendit Checkout eksternal lalu klik <strong>Cek Status Xendit Sekarang</strong>.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={simulatingOrderId === createdXenditOrder.orderId}
                    onClick={() =>
                      void handleSimulateXenditPaid(createdXenditOrder.orderId, 'MANDIRI_VA')
                    }
                    className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {simulatingOrderId === createdXenditOrder.orderId
                        ? 'Mengonfirmasi Lunas...'
                        : 'Simulasikan Pembayaran Lunas (Mode Tes)'}
                    </span>
                  </button>
                  {safeHttpsUrl(createdXenditOrder.invoiceUrl) && (
                    <a
                      href={createdXenditOrder.invoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 rounded-lg border border-emerald-600 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/60 font-bold inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Buka Halaman Checkout Xendit</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (navigator.clipboard) {
                        void navigator.clipboard.writeText(createdXenditOrder.invoiceUrl);
                        setCopiedXenditUrl(true);
                      }
                    }}
                    className="px-3 py-2 rounded-lg border border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedXenditUrl ? 'Link Tersalin' : 'Salin Link'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={checkingOrderId === createdXenditOrder.orderId}
                    onClick={() =>
                      void handleCheckOrderStatus(createdXenditOrder.orderId, 'XENDIT_INVOICE')
                    }
                    className="px-3.5 py-2 rounded-lg bg-[#071D49] hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        checkingOrderId === createdXenditOrder.orderId ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {checkingOrderId === createdXenditOrder.orderId
                        ? 'Memeriksa...'
                        : 'Cek Status Xendit Sekarang'}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handlePaymentFormSubmit} className="space-y-4 text-xs">
                <div>
                  <label
                    htmlFor="midtrans-contract-select"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    1. Pilih Kontrak Proyek
                  </label>
                  <select
                    id="midtrans-contract-select"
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
                    htmlFor="midtrans-milestone-select"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    2. Cakupan Tagihan (Dihitung Otomatis dari Kontrak Server)
                  </label>
                  <select
                    id="midtrans-milestone-select"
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
                  </select>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                  <div>
                    <div className="text-[11px] text-slate-500">
                      Nominal Tagihan Tervalidasi Server
                    </div>
                    <div className="text-lg font-extrabold font-mono text-[#071D49] dark:text-white">
                      {formatRupiah(calculatedBillAmount)}
                    </div>
                  </div>
                  <div className="text-right text-[11px] text-slate-500">
                    <div>Pembayar: {currentUser.name}</div>
                    <div>Mata Uang: IDR</div>
                  </div>
                </div>

                {selectedGateway === 'MIDTRANS' ? (
                  <div>
                    <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      3. Kanal Pembayaran Midtrans yang Diaktifkan
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {CHANNEL_OPTIONS.map((ch) => (
                        <label
                          key={ch.id}
                          className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selectedChannels.includes(ch.id)}
                            onChange={() => toggleChannel(ch.id)}
                          />
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {ch.label}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200 leading-relaxed space-y-1">
                    <div className="font-bold">Kanal Pembayaran Xendit Checkout (Otomatis)</div>
                    <p>
                      Halaman Xendit Mode Tes menyediakan Virtual Account (Mandiri, BCA, BNI, BRI, BSI),
                      QRIS, dan E-Wallet lengkap dengan tombol <strong>Simulate Payment</strong> agar dana
                      langsung masuk ke Saldo Penampungan Xendit dan siap dicairkan ke rekening kontraktor.
                    </p>
                  </div>
                )}

                <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-[11px] text-blue-900 dark:text-blue-200 leading-relaxed flex items-start gap-2">
                  <Clock className="w-4 h-4 shrink-0 mt-0.5 text-[#1264F4]" />
                  <span>
                    Redirect browser <strong>tidak dianggap bukti lunas</strong>. Status transaksi baru
                    berubah menjadi <strong>Pembayaran Berhasil (PAID)</strong> setelah backend
                    memverifikasi Webhook resmi atau Status API{' '}
                    {selectedGateway === 'XENDIT' ? 'Xendit' : 'Midtrans'}.
                  </span>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowPayModal(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isCreatingOrder}
                    className="px-4 py-2.5 rounded-lg bg-[#10B981] hover:bg-emerald-600 text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>
                      {isCreatingOrder
                        ? selectedGateway === 'XENDIT'
                          ? 'Membuat Invoice Xendit...'
                          : 'Membuat Snap Token...'
                        : selectedGateway === 'XENDIT'
                          ? 'Buat Invoice Xendit (Mode Tes)'
                          : 'Lanjutkan ke Pembayaran Midtrans'}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Digital Invoice & Bukti Pembayaran Modal */}
      {invoiceTx && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Invoice Digital dan Bukti Pembayaran SmartBuild"
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#1264F4]">
                  INVOICE DIGITAL &amp; BUKTI PEMBAYARAN SMARTBUILD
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
                <span className="text-slate-500">Pembayar</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {invoiceTx.payerName} ({invoiceTx.payerEmail})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Nominal Tagihan</span>
                <span className="font-mono font-extrabold text-sm text-[#071D49] dark:text-white">
                  {formatRupiah(invoiceTx.amount)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment Provider &amp; Kanal</span>
                <span className="font-mono font-semibold">
                  {invoiceTx.paymentProvider} · {invoiceTx.paymentMethod}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">
                  {invoiceTx.paymentProvider === 'XENDIT_INVOICE'
                    ? 'Xendit Invoice ID'
                    : 'Midtrans Transaction ID'}
                </span>
                <span className="font-mono">
                  {invoiceTx.xenditInvoiceId || invoiceTx.midtransTransactionId || '-'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Status Pembayaran</span>
                <span
                  className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                    renderPaymentBadge(invoiceTx.paymentStatus).cls
                  }`}
                >
                  {renderPaymentBadge(invoiceTx.paymentStatus).label}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">Status Custody Escrow</span>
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
                <span className="text-slate-500">Custody Reference</span>
                <span className="font-mono">{invoiceTx.custodyReference || 'Belum ada'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Waktu Dibuat / Terbayar</span>
                <span className="font-mono">
                  {formatDateID(invoiceTx.createdAt)} /{' '}
                  {invoiceTx.paidAt ? formatDateID(invoiceTx.paidAt) : '-'}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
              {(() => {
                const isXendit = invoiceTx.paymentProvider === 'XENDIT_INVOICE';
                const checkoutHref = safeHttpsUrl(
                  isXendit ? invoiceTx.xenditInvoiceUrl : invoiceTx.snapRedirectUrl
                );
                if (checkoutHref && invoiceTx.paymentStatus === 'PENDING') {
                  return (
                    <a
                      href={checkoutHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 rounded-lg bg-[#10B981] text-white font-bold inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>
                        {isXendit ? 'Buka Halaman Xendit Checkout' : 'Buka Halaman Midtrans Snap'}
                      </span>
                    </a>
                  );
                }
                return <span className="text-[10px] text-slate-400">Tercatat pada Server Ledger</span>;
              })()}
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-2 rounded-lg bg-[#071D49] text-white font-bold cursor-pointer"
              >
                Cetak Invoice
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
