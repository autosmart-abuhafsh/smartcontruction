import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Scale,
  CheckCircle2,
  Upload,
  X,
  MessageSquarePlus,
  ShieldAlert,
  Wallet,
  Landmark,
  FileCheck2,
  PlusCircle,
  Cloud,
  Eye,
  Lock,
} from 'lucide-react';
import { EscrowDepositRecord, SmartBuildDatabase, User } from '../types/smartbuild';
import {
  calculateEscrowSummary,
  formatDateID,
  formatRupiah,
  generateUniqueId,
  readAndCompressUploadedFile,
} from '../utils/calculations';

export interface EscrowDepositSubmitPayload {
  projectId: string;
  createNewProject?: boolean;
  newProjectName?: string;
  newProjectLocation?: string;
  newProjectContractValue?: number;
  depositorName: string;
  depositorRole: string;
  amount: number;
  paymentMethod: string;
  sourceBank: string;
  sourceAccountNumber: string;
  notes: string;
  proofFileName?: string;
  proofFileSize?: string;
  proofDataUrl?: string;
}

type EscrowStateMachineCode =
  | 'H0_DEPOSIT'
  | 'H0_H180_EXECUTION_EVIDENCE'
  | 'H180_H185_VALIDATION'
  | 'BRANCH_B_H185_HELD'
  | 'BRANCH_A1_H188_MUTUAL_RELEASE'
  | 'BRANCH_A2_H190_OBJECTION_PROVEN'
  | 'BRANCH_A3_H195_REPAIR_VALIDATED';

interface EscrowWorkflowViewProps {
  db: SmartBuildDatabase;
  currentUser?: User;
  onDepositEscrow?: (payload: EscrowDepositSubmitPayload) => void;
  onSwitchToCitra?: () => void;
}

export const EscrowWorkflowView: React.FC<EscrowWorkflowViewProps> = ({
  db,
  currentUser,
  onDepositEscrow,
  onSwitchToCitra,
}) => {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => db.projects[0]?.id || ''
  );
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>('');
  const [stageStateOverrides, setStageStateOverrides] = useState<
    Record<string, { stateCode: EscrowStateMachineCode; positionDay: string }>
  >({});
  const [simulationNotice, setSimulationNotice] = useState<string | null>(null);

  // Escrow Deposit Modal / Form State for Citra
  const [showDepositModal, setShowDepositModal] = useState<boolean>(false);
  const [createNewProjectInEscrow, setCreateNewProjectInEscrow] = useState<boolean>(
    () => db.projects.length === 0
  );
  const [newProjectName, setNewProjectName] = useState<string>(
    'Pembangunan Rumah di Gang Mahanggi Tenggarong'
  );
  const [newProjectLocation, setNewProjectLocation] = useState<string>(
    'Gang Mahanggi, Tenggarong, Kutai Kartanegara'
  );
  const [newProjectValue, setNewProjectValue] = useState<number>(100000000);
  const [depositorName, setDepositorName] = useState<string>('Citra Ayu Deswina Maharani');
  const [depositorRole, setDepositorRole] = useState<string>(
    'Akun Citra (Pengguna Jasa / Penyedia Dana Escrow)'
  );
  const [depositAmount, setDepositAmount] = useState<number>(100000000);
  const [paymentMethod, setPaymentMethod] = useState<string>(
    'Midtrans Snap Checkout — Escrow Virtual Account Bank Mandiri'
  );
  const [sourceBank, setSourceBank] = useState<string>('Bank Mandiri');
  const [sourceAccountNumber, setSourceAccountNumber] = useState<string>(
    '1480098877665 a.n. CITRA AYU DESWINA MAHARANI'
  );
  const [depositNotes, setDepositNotes] = useState<string>(
    'Setoran dana metode Escrow H0 ke Smart Contract untuk penjaminan pembayaran tahapan konstruksi.'
  );
  const [proofFile, setProofFile] = useState<{
    fileName: string;
    fileSize: string;
    fileDataUrl: string;
  } | null>(null);
  const [isUploadingProof, setIsUploadingProof] = useState<boolean>(false);
  const [depositError, setDepositError] = useState<string | null>(null);
  const [previewDeposit, setPreviewDeposit] = useState<EscrowDepositRecord | null>(null);

  useEffect(() => {
    if (db.projects.length > 0 && !db.projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(db.projects[0].id);
    }
    if (db.projects.length > 0) {
      setCreateNewProjectInEscrow(false);
    } else {
      setCreateNewProjectInEscrow(true);
    }
  }, [db.projects, selectedProjectId]);

  const activeProject =
    db.projects.find((p) => p.id === selectedProjectId) || db.projects[0] || null;
  const activeSmartContract = activeProject
    ? db.smart_contracts.find((sc) => sc.projectId === activeProject.id) || null
    : db.smart_contracts[0] || null;
  const projectMilestones = activeProject
    ? db.contract_milestones.filter((m) => m.projectId === activeProject.id)
    : [];
  const projectSchedules = activeProject
    ? db.payment_schedules.filter((s) => s.projectId === activeProject.id)
    : [];

  useEffect(() => {
    if (
      projectMilestones.length > 0 &&
      !projectMilestones.some((m) => m.id === selectedMilestoneId)
    ) {
      setSelectedMilestoneId(projectMilestones[0].id);
    }
  }, [projectMilestones, selectedMilestoneId]);

  const escrowMetrics = calculateEscrowSummary(activeSmartContract, projectSchedules);
  const allEscrowDeposits: EscrowDepositRecord[] = db.smart_contracts.flatMap(
    (sc) => sc.escrowDeposits || []
  );
  const activeProjectDeposits: EscrowDepositRecord[] =
    activeSmartContract?.escrowDeposits || allEscrowDeposits;

  const activeMilestone =
    projectMilestones.find((m) => m.id === selectedMilestoneId) || projectMilestones[0] || null;

  const defaultStateForMilestone = (
    ms: typeof activeMilestone
  ): { stateCode: EscrowStateMachineCode; positionDay: string } => {
    if (!ms) {
      return {
        stateCode: escrowMetrics.totalDeposited > 0 ? 'H0_DEPOSIT' : 'H0_DEPOSIT',
        positionDay: 'H0',
      };
    }
    if (ms.status === 'Selesai' || ms.realizedProgress >= 100) {
      return { stateCode: 'BRANCH_A1_H188_MUTUAL_RELEASE', positionDay: 'H188' };
    }
    if (ms.status === 'Menunggu Verifikasi') {
      return { stateCode: 'H180_H185_VALIDATION', positionDay: 'H185' };
    }
    if (ms.status === 'Dalam Proses') {
      return { stateCode: 'H0_H180_EXECUTION_EVIDENCE', positionDay: 'H180' };
    }
    return { stateCode: 'H0_DEPOSIT', positionDay: 'H0' };
  };

  const currentStageOverride = activeMilestone
    ? stageStateOverrides[activeMilestone.id] || defaultStateForMilestone(activeMilestone)
    : stageStateOverrides['global'] || { stateCode: 'H0_DEPOSIT', positionDay: 'H0' };

  const currentCode = currentStageOverride.stateCode;
  const currentDay = currentStageOverride.positionDay;

  const triggerStateSimulation = (
    nextState: EscrowStateMachineCode,
    nextDay: string,
    description: string
  ) => {
    const key = activeMilestone?.id || 'global';
    setStageStateOverrides((prev) => ({
      ...prev,
      [key]: { stateCode: nextState, positionDay: nextDay },
    }));
    const label = activeMilestone
      ? `Tahap ${activeMilestone.order}: ${activeMilestone.name}`
      : 'Escrow Smart Contract';
    setSimulationNotice(
      `[State Machine Updated] ${label} -> Posisi ${nextDay} (${nextState}): ${description}`
    );
  };

  const handleOpenDepositModal = () => {
    setDepositError(null);
    if (activeProject) {
      setCreateNewProjectInEscrow(false);
      setDepositAmount(activeProject.contractValue || 100000000);
    } else {
      setCreateNewProjectInEscrow(true);
      setDepositAmount(newProjectValue || 100000000);
    }
    setShowDepositModal(true);
  };

  const handleProofFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingProof(true);
    setDepositError(null);
    try {
      const processed = await readAndCompressUploadedFile(file);
      setProofFile({
        fileName: processed.fileName,
        fileSize: processed.fileSize,
        fileDataUrl: processed.fileDataUrl,
      });
    } catch {
      setDepositError('Gagal membaca file bukti transfer. Silakan coba pilih file lain.');
    } finally {
      setIsUploadingProof(false);
      e.target.value = '';
    }
  };

  const handleSubmitEscrowDeposit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!depositAmount || depositAmount <= 0) {
      setDepositError('Masukkan nominal setoran dana Escrow yang valid (lebih dari Rp 0).');
      return;
    }
    if (createNewProjectInEscrow && !newProjectName.trim()) {
      setDepositError('Masukkan nama proyek konstruksi untuk kontrak Escrow ini.');
      return;
    }

    if (onDepositEscrow) {
      onDepositEscrow({
        projectId: createNewProjectInEscrow ? '' : activeProject?.id || '',
        createNewProject: createNewProjectInEscrow || !activeProject,
        newProjectName: newProjectName.trim(),
        newProjectLocation: newProjectLocation.trim() || 'Tenggarong, Kutai Kartanegara',
        newProjectContractValue: Math.max(depositAmount, Number(newProjectValue) || depositAmount),
        depositorName: depositorName.trim() || 'Citra Ayu Deswina Maharani',
        depositorRole: depositorRole.trim() || 'Akun Citra (Penyedia Dana Escrow)',
        amount: Number(depositAmount),
        paymentMethod,
        sourceBank: sourceBank.trim() || 'Bank Mandiri',
        sourceAccountNumber: sourceAccountNumber.trim() || '1480098877665',
        notes:
          depositNotes.trim() ||
          'Setoran dana metode Escrow ke Smart Contract oleh Citra Ayu Deswina Maharani.',
        proofFileName: proofFile?.fileName,
        proofFileSize: proofFile?.fileSize,
        proofDataUrl: proofFile?.fileDataUrl,
      });
    }

    setShowDepositModal(false);
    setProofFile(null);
    setSimulationNotice(
      `Setoran Dana Escrow sebesar ${formatRupiah(
        Number(depositAmount)
      )} oleh ${depositorName} berhasil dikunci di Smart Contract Escrow & tersimpan otomatis ke Google Apps Script!`
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Header Bar + Tombol Setor Dana Escrow Citra */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-2xs">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-white">
                Escrow Management &amp; Setoran Dana Smart Contract (H0–H200)
              </h1>
              <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                METODE ESCROW AKTIF
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Setorkan dana proyek ke Smart Contract dengan metode Escrow (Akun Citra Ayu Deswina
              Maharani). Dana dikunci aman di Smart Contract dan otomatis cair bertahap setelah
              verifikasi pekerjaan selesai.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {db.projects.length > 0 && (
            <select
              aria-label="Pilih Proyek Escrow Smart Contract"
              value={activeProject?.id || ''}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="px-3.5 py-2.5 text-xs sm:text-sm font-semibold border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white min-w-[220px]"
            >
              {db.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({formatRupiah(p.contractValue)})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={handleOpenDepositModal}
            className="px-4 py-2.5 rounded-xl bg-[#059669] hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
          >
            <Wallet className="w-4 h-4 shrink-0" />
            <span>+ Setor Dana ke Smart Contract (Escrow Citra)</span>
          </button>
        </div>
      </div>

      {/* Panel Khusus Akun Citra — Setoran Dana Metode Escrow */}
      <div className="bg-gradient-to-r from-[#071D49] via-[#0B2B68] to-[#064E3B] text-white rounded-xl p-4 sm:p-5 border border-emerald-500/30 shadow-md">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-400/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold">
              <Lock className="w-3 h-3" />
              <span>FITUR SETOR DANA METODE ESCROW — AKUN CITRA AYU DESWINA MAHARANI</span>
            </div>
            <h2 className="text-sm sm:text-base font-bold text-white">
              Penyetoran Dana Konstruksi ke Smart Contract Escrow Vault (H0)
            </h2>
            <p className="text-xs text-blue-100 leading-relaxed max-w-3xl">
              Melalui fitur ini, akun <strong>Citra Ayu Deswina Maharani</strong> dapat menyetorkan
              dana kontrak ke dalam <strong>Smart Contract Escrow</strong> beserta upload bukti
              setoran dari HP atau Komputer. Seluruh transaksi setoran Escrow otomatis tercatat di
              Blockchain Ledger dan tersimpan otomatis di <strong>Google Apps Script</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {currentUser && currentUser.id !== 'usr-client' && onSwitchToCitra && (
              <button
                type="button"
                onClick={onSwitchToCitra}
                className="px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Aktifkan Akun Citra Sekarang
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenDepositModal}
              className="px-4 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shadow-md transition-colors cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Setor Dana Escrow Sekarang</span>
            </button>
          </div>
        </div>
      </div>

      {/* Panel Panduan & Status Integrasi Resmi Midtrans (Akses Key, Webhook & Pencairan Otomatis Mandiri) */}
      <div className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900/70 rounded-xl p-4 sm:p-5 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="px-2.5 py-1 rounded-md bg-[#071D49] text-white font-mono text-[11px] font-bold">
              MIDTRANS ESCROW GATEWAY
            </span>
            <h3 className="text-xs sm:text-sm font-bold text-[#0F172A] dark:text-white">
              Alur Integrasi Midtrans (Merchant: Smart Contract) → Rekening Mandiri Pak Muhajirin
            </h3>
          </div>
          <span className="text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-400">
            Target Payout: Bank Mandiri 1480025086508 a.n. MUHAJIRIN KASIM
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
            <div className="font-bold text-[#071D49] dark:text-blue-300">
              1. Pengaturan → Akses Key (Midtrans)
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Salin <strong>Server Key</strong> (<code>SB-Mid-server-...</code> atau{' '}
              <code>Mid-server-...</code>) dari menu <strong>Pengaturan → Akses Key</strong> di
              Dashboard Midtrans, lalu simpan di <strong>Script Properties</strong> Google Apps
              Script dengan nama <code>MIDTRANS_SERVER_KEY</code>.
            </p>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
            <div className="font-bold text-[#071D49] dark:text-blue-300">
              2. Pengaturan → Pembayaran (Webhook URL)
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Tempel <strong>URL Web App Google Apps Script</strong> Anda pada kolom{' '}
              <strong>Payment Notification URL</strong> di Midtrans agar saat{' '}
              <strong>Citra</strong> menyetor dana via VA/QRIS, status dana otomatis{' '}
              <strong>Terkunci di Escrow (H0)</strong>.
            </p>
          </div>

          <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1">
            <div className="font-bold text-emerald-900 dark:text-emerald-300">
              3. Pengaturan → Penarikan Dana (Payout Mandiri)
            </div>
            <p className="text-emerald-800 dark:text-emerald-200 leading-relaxed">
              Daftarkan rekening <strong>Bank Mandiri 1480025086508 a.n. MUHAJIRIN KASIM</strong>{' '}
              pada menu <strong>Pengaturan → Penarikan Dana</strong> di Midtrans. Saat progres
              diverifikasi 100%, dana cair ke rekening Pak Muhajirin.
            </p>
          </div>
        </div>
      </div>

      {simulationNotice && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold">{simulationNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setSimulationNotice(null)}
            className="text-emerald-700 dark:text-emerald-300 font-bold"
            aria-label="Tutup pesan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 shadow-2xs space-y-1.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Total Setoran Escrow (H0 — Citra)
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-[#0F172A] dark:text-white">
            {formatRupiah(escrowMetrics.totalDeposited)}
          </div>
          <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
            {escrowMetrics.depositsCount}x Transaksi Setoran Escrow
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 shadow-2xs space-y-1.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Saldo Dana Ditahan (Terkunci di Escrow)
          </div>
          <div className="text-lg sm:text-xl font-bold font-mono text-[#D97706]">
            {formatRupiah(escrowMetrics.lockedBalance)}
          </div>
          <div className="text-[11px] text-slate-400">Dijaga oleh Smart Contract Rule Engine</div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 shadow-2xs space-y-1.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Dana Dicairkan</div>
          <div className="text-lg sm:text-xl font-bold font-mono text-[#059669]">
            {formatRupiah(escrowMetrics.totalReleased)}
          </div>
          <div className="text-[11px] text-slate-400">
            Ke Bank Mandiri 1480025086508 (Muhajirin Kasim)
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 shadow-2xs space-y-1.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Alamat Smart Contract Escrow
          </div>
          <div className="text-xs font-mono font-bold text-[#0369A1] dark:text-sky-400 truncate pt-1">
            {activeSmartContract?.contractAddress ||
              '0xESCROW_VAULT_MANDIRI_1480025086508 (Siap Setor)'}
          </div>
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {escrowMetrics.totalDeposited > 0
              ? escrowMetrics.totalReleased > 0
                ? 'SEBAGIAN_DICAIRKAN'
                : 'DANA_ESCROW_TERKUNCI_H0'
              : 'MENUNGGU_SETORAN_ESCROW_H0'}
          </div>
        </div>
      </div>

      {/* Tabel Riwayat Setoran Dana Escrow (Citra) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-800">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <Landmark className="w-4 h-4 text-emerald-600" />
              <span>Riwayat Setoran Dana ke Smart Contract (Metode Escrow — Citra)</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Daftar setoran dana Escrow yang telah disetorkan ke dalam Smart Contract dan
              tersimpan otomatis di Google Apps Script.
            </p>
          </div>
          <button
            type="button"
            onClick={handleOpenDepositModal}
            className="px-3.5 py-2 rounded-lg bg-[#071D49] dark:bg-blue-600 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Tambah Setoran Escrow</span>
          </button>
        </div>

        {activeProjectDeposits.length === 0 ? (
          <div className="p-6 text-center rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 space-y-2.5">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
              Belum Ada Setoran Dana Escrow pada Proyek Ini
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              Klik tombol <strong>+ Setor Dana ke Smart Contract (Escrow Citra)</strong> untuk
              menyetorkan dana ke aplikasi Smart Contract dengan metode Escrow.
            </p>
            <button
              type="button"
              onClick={handleOpenDepositModal}
              className="px-4 py-2 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>Setor Dana Escrow Sekarang</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/50">
                  <th className="py-2.5 px-3 font-semibold">ID &amp; Tanggal</th>
                  <th className="py-2.5 px-3 font-semibold">Penyetor Dana</th>
                  <th className="py-2.5 px-3 font-semibold">Proyek &amp; Metode Escrow</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Nominal Setoran</th>
                  <th className="py-2.5 px-3 font-semibold">Bukti Upload</th>
                  <th className="py-2.5 px-3 font-semibold">Status &amp; TxHash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeProjectDeposits.map((dep) => (
                  <tr key={dep.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-3 font-mono">
                      <div className="font-bold text-slate-900 dark:text-white">{dep.id}</div>
                      <div className="text-[11px] text-slate-500">
                        {formatDateID(dep.depositDate)}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {dep.depositorName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {dep.sourceBank} · {dep.sourceAccountNumber}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {dep.projectName}
                      </div>
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                        {dep.paymentMethod}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                      {formatRupiah(dep.amount)}
                    </td>
                    <td className="py-3 px-3">
                      {dep.proofFileName ? (
                        <button
                          type="button"
                          onClick={() => setPreviewDeposit(dep)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-[#1264F4] dark:text-blue-300 font-semibold hover:underline cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span className="truncate max-w-[140px]">{dep.proofFileName}</span>
                        </button>
                      ) : (
                        <span className="text-slate-400">Tercatat Digital</span>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold text-[10px]">
                        <CheckCircle2 className="w-3 h-3" />
                        {dep.status}
                      </span>
                      <div className="font-mono text-[10px] text-slate-400 truncate max-w-[140px] mt-0.5">
                        {dep.txHash}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* DIAGRAM STATE MACHINE ALUR SMART CONTRACT (H0 s/d H200) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5 shadow-2xs">
        <div className="space-y-3 pb-4 border-b border-slate-200/80 dark:border-slate-800">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-white">
              Diagram State Machine Alur Smart Contract Escrow (H0 s/d H200)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pilih tahapan pembayaran untuk melihat posisi state machine dan menguji cabang
              keputusan Cabang A (Syarat Terpenuhi) maupun Cabang B (Syarat Tidak Terpenuhi).
            </p>
          </div>

          {projectMilestones.length > 0 && (
            <select
              aria-label="Pilih tahapan pembayaran state machine"
              value={activeMilestone?.id || ''}
              onChange={(e) => setSelectedMilestoneId(e.target.value)}
              className="w-full md:w-[520px] px-3.5 py-2.5 text-xs sm:text-sm font-semibold border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
            >
              {projectMilestones.map((ms) => {
                const st = stageStateOverrides[ms.id] || defaultStateForMilestone(ms);
                return (
                  <option key={ms.id} value={ms.id}>
                    Tahap {ms.order}: {ms.name} ({ms.weightPercentage}% /{' '}
                    {formatRupiah(ms.nominalValue)}) — Posisi: {st.positionDay} ({st.stateCode})
                  </option>
                );
              })}
            </select>
          )}
        </div>

        {/* ROW 1: 4 State Cards (H0, H0-H180, H180-H185, CABANG B) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <button
            type="button"
            onClick={() =>
              triggerStateSimulation(
                'H0_DEPOSIT',
                'H0',
                'Citra menyetorkan dana ke Smart Contract dengan metode Escrow.'
              )
            }
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              currentCode === 'H0_DEPOSIT'
                ? 'border-slate-500 bg-slate-100 dark:bg-slate-800 ring-2 ring-slate-400/40'
                : 'border-slate-200 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/40 hover:bg-slate-100/70'
            }`}
          >
            <div className="font-mono font-bold text-xs text-[#0F172A] dark:text-white">
              1. H0 — Setoran Dana Escrow (Citra)
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Citra menyetorkan dana ke Smart Contract menggunakan metode Escrow.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerStateSimulation(
                'H0_H180_EXECUTION_EVIDENCE',
                'H180',
                'Periode pelaksanaan pekerjaan & maksimal H180 penilaian bukti digital.'
              )
            }
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              currentCode === 'H0_H180_EXECUTION_EVIDENCE'
                ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/50 ring-2 ring-blue-400/40'
                : 'border-slate-200 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/40 hover:bg-slate-100/70'
            }`}
          >
            <div className="font-mono font-bold text-xs text-[#0F172A] dark:text-white">
              2. H0–H180 — Pelaksanaan &amp; Upload Bukti
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Periode pelaksanaan pekerjaan &amp; upload bukti digital dari HP/Komputer.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerStateSimulation(
                'H180_H185_VALIDATION',
                'H185',
                'Validasi persyaratan kontrak oleh Pengawas, Verifikator, dan Rule Engine.'
              )
            }
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              currentCode === 'H180_H185_VALIDATION'
                ? 'border-[#38BDF8] bg-[#F0F9FF] dark:bg-sky-950/50 ring-2 ring-sky-400/40'
                : 'border-[#BAE6FD] dark:border-sky-800 bg-[#F0F9FF]/60 dark:bg-sky-950/20 hover:bg-[#F0F9FF]'
            }`}
          >
            <div className="font-mono font-bold text-xs text-[#0F172A] dark:text-white">
              3. H180–H185 — Proses Validasi
            </div>
            <p className="text-xs text-[#0369A1] dark:text-sky-300 leading-relaxed">
              Validasi persyaratan kontrak oleh Pengawas, Verifikator, dan Rule Engine.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerStateSimulation(
                'BRANCH_B_H185_HELD',
                'H185 (Cabang B)',
                'Syarat tidak terpenuhi: Dana tetap tertahan di Smart Contract Escrow.'
              )
            }
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              currentCode === 'BRANCH_B_H185_HELD'
                ? 'border-[#F59E0B] bg-[#FEF3C7] dark:bg-amber-950/60 ring-2 ring-amber-400/50'
                : 'border-[#FCD34D] dark:border-amber-800 bg-[#FFFBEB] dark:bg-amber-950/25 hover:bg-[#FEF3C7]/70'
            }`}
          >
            <div className="font-mono font-bold text-xs text-[#0F172A] dark:text-white">
              CABANG B (H185) — Syarat Tidak Terpenuhi
            </div>
            <p className="text-xs text-[#B45309] dark:text-amber-300 leading-relaxed">
              Dana tetap tertahan. Pencairan tidak dilakukan sampai persyaratan terpenuhi.
            </p>
          </button>
        </div>

        {/* ROW 2: 3 Branch Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <button
            type="button"
            onClick={() =>
              triggerStateSimulation(
                'BRANCH_A1_H188_MUTUAL_RELEASE',
                'H188',
                'Cabang A.1: Syarat terpenuhi & kedua pihak menyetujui pencairan dana H188.'
              )
            }
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              currentCode === 'BRANCH_A1_H188_MUTUAL_RELEASE'
                ? 'border-[#10B981] bg-[#D1FAE5] dark:bg-emerald-950/60 ring-2 ring-emerald-400/50'
                : 'border-[#6EE7B7] dark:border-emerald-800 bg-[#ECFDF5] dark:bg-emerald-950/25 hover:bg-[#D1FAE5]/60'
            }`}
          >
            <div className="font-mono font-bold text-xs text-[#0F172A] dark:text-white">
              CABANG A.1 (H188) — Kedua Pihak Setuju
            </div>
            <p className="text-xs text-[#047857] dark:text-emerald-300 leading-relaxed">
              Syarat terpenuhi &amp; kedua pihak menyetujui: H188 proses pencairan dana sesuai
              ketentuan.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerStateSimulation(
                'BRANCH_A2_H190_OBJECTION_PROVEN',
                'H190',
                'Cabang A.2: Keberatan terbukti (H190) -> Wajib perbaikan & validasi bukti (H195) -> Pencairan (H200).'
              )
            }
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              currentCode === 'BRANCH_A2_H190_OBJECTION_PROVEN'
                ? 'border-[#A855F7] bg-[#F3E8FF] dark:bg-purple-950/60 ring-2 ring-purple-400/50'
                : 'border-[#E9D5FF] dark:border-purple-800 bg-[#FAF5FF] dark:bg-purple-950/25 hover:bg-[#F3E8FF]/60'
            }`}
          >
            <div className="font-mono font-bold text-xs text-[#0F172A] dark:text-white">
              CABANG A.2 (H190 → H195 → H200) — Keberatan Terbukti
            </div>
            <p className="text-xs text-[#7E22CE] dark:text-purple-300 leading-relaxed">
              Pembuktian ketidaksesuaian terbukti (H190) → Perbaikan &amp; validasi bukti (H195) →
              Pencairan (H200).
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerStateSimulation(
                'BRANCH_A3_H195_REPAIR_VALIDATED',
                'H195',
                'Cabang A.3 / H195: Perbaikan divalidasi atau keberatan tidak terbukti -> Proses pencairan dana.'
              )
            }
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              currentCode === 'BRANCH_A3_H195_REPAIR_VALIDATED'
                ? 'border-[#14B8A6] bg-[#CCFBF1] dark:bg-teal-950/60 ring-2 ring-teal-400/50'
                : 'border-[#99F6E4] dark:border-teal-800 bg-[#F0FDFA] dark:bg-teal-950/25 hover:bg-[#CCFBF1]/60'
            }`}
          >
            <div className="font-mono font-bold text-xs text-[#0F172A] dark:text-white">
              CABANG A.3 (H195) — Keberatan Tidak Terbukti
            </div>
            <p className="text-xs text-[#0F766E] dark:text-teal-300 leading-relaxed">
              Jika ketidaksesuaian tidak terbukti: H195 proses pencairan dana sesuai ketentuan.
            </p>
          </button>
        </div>

        {/* DARK SIMULATION CONTROL BAR */}
        <div className="p-4 sm:p-5 rounded-xl bg-[#0F172A] text-white space-y-3.5 border border-slate-800">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
            <div className="text-slate-300">
              Tahap Aktif:{' '}
              <strong className="text-white font-bold">
                {activeMilestone
                  ? `Tahap ${activeMilestone.order}: ${activeMilestone.name} (${activeMilestone.weightPercentage}%)`
                  : 'Escrow Smart Contract H0'}
              </strong>
            </div>
            <div className="font-mono font-bold text-[#38BDF8]">
              State Saat Ini: {currentCode} ({currentDay})
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                triggerStateSimulation(
                  'H0_H180_EXECUTION_EVIDENCE',
                  'H180',
                  'Simulasi H180: Penilaian Bukti Digital oleh Pengawas & Rule Engine.'
                )
              }
              className="px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-white font-mono font-bold text-xs transition-colors"
            >
              Simulasi H180: Penilaian Bukti
            </button>

            <button
              type="button"
              onClick={() =>
                triggerStateSimulation(
                  'H180_H185_VALIDATION',
                  'H185',
                  'Simulasi H185: Validasi Syarat Kontrak (Evaluasi Cabang A / Cabang B).'
                )
              }
              className="px-3.5 py-2 rounded-lg bg-[#0369A1] hover:bg-sky-600 text-white font-mono font-bold text-xs transition-colors"
            >
              Simulasi H185: Validasi Syarat (Cabang A/B)
            </button>

            <button
              type="button"
              onClick={() =>
                triggerStateSimulation(
                  'BRANCH_B_H185_HELD',
                  'H185 (Sengketa/Hold)',
                  'Simulasi Keberatan Salah Satu Pihak: Pencairan ditahan otomatis oleh Smart Contract.'
                )
              }
              className="px-3.5 py-2 rounded-lg bg-[#D97706] hover:bg-amber-600 text-white font-mono font-bold text-xs transition-colors"
            >
              Simulasi Keberatan Salah Satu Pihak
            </button>

            <button
              type="button"
              onClick={() =>
                triggerStateSimulation(
                  'BRANCH_A2_H190_OBJECTION_PROVEN',
                  'H190',
                  'Simulasi H190: Ketidaksesuaian terbukti, kontraktor wajib melakukan perbaikan lapangan.'
                )
              }
              className="px-3.5 py-2 rounded-lg bg-[#7E22CE] hover:bg-purple-600 text-white font-mono font-bold text-xs transition-colors"
            >
              Simulasi H190: Terbukti Tidak Sesuai
            </button>

            <button
              type="button"
              onClick={() =>
                triggerStateSimulation(
                  'BRANCH_A3_H195_REPAIR_VALIDATED',
                  'H195',
                  'Simulasi H195: Perbaikan lapangan selesai & bukti divalidasi -> Dana siap dicairkan (H200).'
                )
              }
              className="px-3.5 py-2 rounded-lg bg-[#0F766E] hover:bg-teal-600 text-white font-mono font-bold text-xs transition-colors"
            >
              Simulasi H195: Perbaikan &amp; Validasi Bukti
            </button>
          </div>
        </div>
      </div>

      {/* MODAL SETOR DANA KE SMART CONTRACT (METODE ESCROW — AKUN CITRA) */}
      {showDepositModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-xl w-full p-5 sm:p-6 space-y-4 shadow-2xl my-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  METODE ESCROW SMART CONTRACT (H0)
                </span>
                <h2 className="text-base sm:text-lg font-bold text-[#071D49] dark:text-white">
                  Setor Dana ke Smart Contract — Akun Citra
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowDepositModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {depositError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 font-semibold flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{depositError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitEscrowDeposit} className="space-y-4 text-xs">
              {/* Project Selection or Instant New Project Creation */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    1. Proyek Tujuan Setoran Escrow
                  </span>
                  {db.projects.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCreateNewProjectInEscrow((v) => !v)}
                      className="text-[11px] font-bold text-[#1264F4] dark:text-blue-400 hover:underline"
                    >
                      {createNewProjectInEscrow
                        ? 'Pilih Proyek yang Sudah Ada'
                        : '+ Buat Proyek Baru Sekaligus Setor'}
                    </button>
                  )}
                </div>

                {!createNewProjectInEscrow && db.projects.length > 0 ? (
                  <div>
                    <label
                      htmlFor="escrow-project-select"
                      className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Pilih Proyek Konstruksi
                    </label>
                    <select
                      id="escrow-project-select"
                      value={activeProject?.id || ''}
                      onChange={(e) => {
                        setSelectedProjectId(e.target.value);
                        const found = db.projects.find((p) => p.id === e.target.value);
                        if (found) setDepositAmount(found.contractValue);
                      }}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                    >
                      {db.projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — Nilai Kontrak: {formatRupiah(p.contractValue)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div>
                      <label
                        htmlFor="escrow-new-project-name"
                        className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Nama Proyek Konstruksi Baru
                      </label>
                      <input
                        id="escrow-new-project-name"
                        type="text"
                        required
                        value={newProjectName}
                        onChange={(e) => setNewProjectName(e.target.value)}
                        placeholder="Contoh: Pembangunan Rumah di Gang Mahanggi Tenggarong"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor="escrow-new-project-loc"
                          className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Lokasi Proyek
                        </label>
                        <input
                          id="escrow-new-project-loc"
                          type="text"
                          value={newProjectLocation}
                          onChange={(e) => setNewProjectLocation(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="escrow-new-project-val"
                          className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Nilai Kontrak Proyek (Rp)
                        </label>
                        <input
                          id="escrow-new-project-val"
                          type="number"
                          min={1000000}
                          value={newProjectValue}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0;
                            setNewProjectValue(val);
                            setDepositAmount(val);
                          }}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono font-bold"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Depositor Info (Citra) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="escrow-depositor-name"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Nama Akun Penyetor Dana Escrow
                  </label>
                  <input
                    id="escrow-depositor-name"
                    type="text"
                    required
                    value={depositorName}
                    onChange={(e) => setDepositorName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-bold"
                  />
                </div>
                <div>
                  <label
                    htmlFor="escrow-depositor-role"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Peran Penyetor
                  </label>
                  <input
                    id="escrow-depositor-role"
                    type="text"
                    value={depositorRole}
                    onChange={(e) => setDepositorRole(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Nominal & Quick Presets */}
              <div>
                <label
                  htmlFor="escrow-deposit-amount"
                  className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Nominal Setoran Dana ke Smart Contract Escrow (Rp)
                </label>
                <input
                  id="escrow-deposit-amount"
                  type="number"
                  min={100000}
                  required
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-emerald-400 dark:border-emerald-700 bg-emerald-50/40 dark:bg-emerald-950/30 text-slate-900 dark:text-white font-mono text-base font-extrabold"
                />
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  <span className="text-[11px] text-slate-500">Pilih Cepat:</span>
                  {[25000000, 30000000, 50000000, 100000000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setDepositAmount(amt)}
                      className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-emerald-50 text-[11px] font-mono font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {formatRupiah(amt)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Payment Method & Source Bank */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="escrow-method"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Metode Setoran Escrow
                  </label>
                  <select
                    id="escrow-method"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                  >
                    <option value="Midtrans Snap Checkout — Escrow Virtual Account Bank Mandiri">
                      Midtrans Snap Checkout — Escrow Virtual Account Bank Mandiri
                    </option>
                    <option value="Midtrans Core API — Mandiri Bill Payment / QRIS Escrow">
                      Midtrans Core API — Mandiri Bill Payment / QRIS Escrow
                    </option>
                    <option value="Escrow Smart Contract Vault (Transfer Bank Mandiri)">
                      Escrow Smart Contract Vault (Transfer Bank Mandiri)
                    </option>
                    <option value="Escrow Smart Contract Vault (Virtual Account Konstruksi)">
                      Escrow Smart Contract Vault (Virtual Account Konstruksi)
                    </option>
                    <option value="Escrow Smart Contract Ledger H0 (Auto-Lock Multi-Termin)">
                      Escrow Smart Contract Ledger H0 (Auto-Lock Multi-Termin)
                    </option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="escrow-source-account"
                    className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Rekening Sumber Penyetor (Citra)
                  </label>
                  <input
                    id="escrow-source-account"
                    type="text"
                    value={sourceAccountNumber}
                    onChange={(e) => setSourceAccountNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>

              {/* Upload Bukti Setoran / Transfer dari HP atau Komputer */}
              <div className="p-3.5 rounded-xl border-2 border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#071D49] dark:text-white flex items-center gap-1.5">
                      <Upload className="w-4 h-4 text-emerald-600" />
                      <span>Upload Bukti Setoran / Transfer Escrow (HP / Komputer)</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Opsional: Unggah foto/resi bukti setoran dana Escrow (JPG, PNG, PDF). Otomatis
                      tersimpan ke Google Apps Script.
                    </p>
                  </div>
                  <label
                    htmlFor="escrow-proof-file-input"
                    className="px-3.5 py-2 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isUploadingProof ? 'Memproses...' : 'Pilih File dari HP / PC'}</span>
                    <input
                      id="escrow-proof-file-input"
                      type="file"
                      accept="image/*,.pdf,.doc,.docx"
                      onChange={handleProofFileChange}
                      className="sr-only"
                    />
                  </label>
                </div>

                {proofFile && (
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {proofFile.fileDataUrl.startsWith('data:image/') && (
                        <img
                          src={proofFile.fileDataUrl}
                          alt={proofFile.fileName}
                          className="w-10 h-10 rounded object-cover border border-slate-200 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white truncate">
                          {proofFile.fileName}
                        </div>
                        <div className="text-[11px] text-emerald-600 font-semibold">
                          {proofFile.fileSize} · Siap disimpan otomatis ke Apps Script
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setProofFile(null)}
                      className="p-1 text-red-600 hover:bg-red-50 rounded"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="escrow-notes"
                  className="block font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Catatan Setoran Escrow
                </label>
                <input
                  id="escrow-notes"
                  type="text"
                  value={depositNotes}
                  onChange={(e) => setDepositNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 gap-2">
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                  <Cloud className="w-3.5 h-3.5" />
                  <span>Auto-Save ke Database &amp; Google Apps Script</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDepositModal(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2.5 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 shadow-md cursor-pointer"
                  >
                    <Wallet className="w-4 h-4" />
                    <span>Setorkan Dana ke Smart Contract Escrow</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Preview Bukti Setoran Escrow */}
      {previewDeposit && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase text-emerald-600">
                  BUKTI SETORAN DANA ESCROW
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {previewDeposit.proofFileName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDeposit(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {previewDeposit.proofDataUrl ? (
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-center max-h-80">
                <img
                  src={previewDeposit.proofDataUrl}
                  alt={previewDeposit.proofFileName}
                  className="max-h-72 w-auto object-contain"
                />
              </div>
            ) : (
              <div className="p-6 text-center text-xs text-slate-500">
                File bukti tercatat di database ({previewDeposit.proofFileName}).
              </div>
            )}
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div>
                <strong>Penyetor:</strong> {previewDeposit.depositorName}
              </div>
              <div>
                <strong>Nominal Setoran Escrow:</strong> {formatRupiah(previewDeposit.amount)}
              </div>
              <div>
                <strong>TxHash:</strong>{' '}
                <span className="font-mono text-[11px]">{previewDeposit.txHash}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * MODUL SENGKETA: MANAJEMEN KEBERATAN & PENYELESAIAN SENGKETA KONSTRUKSI (PRD 15)
 * ========================================================================== */

interface DisputeResponseItem {
  id: string;
  actorName: string;
  actorOrgAndRole: string;
  timestamp: string;
  message: string;
}

interface ConstructionDisputeRecord {
  id: string;
  projectName: string;
  stageName: string;
  title: string;
  statusLabel:
    | 'Selesai (Menahan Pencairan)'
    | 'Aktif (Menahan Pencairan)'
    | 'Selesai (Dana Dicairkan)';
  isResolved: boolean;
  submittedBy: string;
  submittedRole: string;
  submittedAt: string;
  evidenceFileName: string;
  evidenceDataUrl?: string;
  responses: DisputeResponseItem[];
  finalDecision?: {
    verdictTitle: string;
    basisText: string;
    authorityText: string;
  };
}

interface DisputeManagementViewProps {
  db: SmartBuildDatabase;
  currentUser: User;
}

export const DisputeManagementView: React.FC<DisputeManagementViewProps> = ({
  db,
  currentUser,
}) => {
  const [disputes, setDisputes] = useState<ConstructionDisputeRecord[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>(
    () => db.projects[0]?.name || 'Pembangunan Rumah di Gang Mahanggi Tenggarong'
  );
  const [selectedStage, setSelectedStage] = useState<string>(
    () =>
      db.contract_milestones[0]
        ? `Tahap ${db.contract_milestones[0].order}: ${db.contract_milestones[0].name} (${db.contract_milestones[0].weightPercentage}%)`
        : 'Tahap 1: Pondasi (25%)'
  );
  const [reasonInput, setReasonInput] = useState<string>('');
  const [evidenceInput, setEvidenceInput] = useState<string>('');
  const [evidenceDataUrl, setEvidenceDataUrl] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [responseDrafts, setResponseDrafts] = useState<Record<string, string>>({});

  const handleEvidenceFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await readAndCompressUploadedFile(file);
      setEvidenceInput(compressed.fileName);
      setEvidenceDataUrl(compressed.fileDataUrl);
    } catch {
      setEvidenceInput(file.name);
    }
    e.target.value = '';
  };

  const handleSubmitDispute = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonInput.trim()) {
      setFormError('Mohon isi alasan keberatan atau ketidaksesuaian spesifikasi kontrak.');
      return;
    }

    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' WIB';
    const nextNum = disputes.length + 1;

    const newDispute: ConstructionDisputeRecord = {
      id: `dsp-${nextNum}`,
      projectName: selectedProject.trim() || 'Proyek Konstruksi',
      stageName: selectedStage.trim() || 'Tahap Pekerjaan',
      title: reasonInput.trim(),
      statusLabel: 'Aktif (Menahan Pencairan)',
      isResolved: false,
      submittedBy: currentUser.name,
      submittedRole:
        currentUser.role === 'client'
          ? 'PROJECT_OWNER'
          : currentUser.role === 'contractor'
            ? 'CONTRACTOR'
            : 'PROJECT_SUPERVISOR',
      submittedAt: nowStr,
      evidenceFileName: evidenceInput.trim() || 'bukti_keberatan_lapangan.pdf',
      evidenceDataUrl: evidenceDataUrl || undefined,
      responses: [
        {
          id: generateUniqueId('resp'),
          actorName: 'Smart Contract Rule Engine',
          actorOrgAndRole: 'AUTOMATED_ESCROW_GUARD',
          timestamp: nowStr,
          message:
            'Pencairan dana tahapan ini otomatis dikunci (HOLD H185) hingga pemeriksaan teknis dan keputusan sengketa ditetapkan.',
        },
      ],
    };

    setDisputes((prev) => [newDispute, ...prev]);
    setReasonInput('');
    setEvidenceInput('');
    setEvidenceDataUrl('');
    setFormError(null);
    setFeedback(
      `Keberatan baru (${newDispute.id}) untuk "${newDispute.projectName} — ${newDispute.stageName}" berhasil diajukan. Smart Contract otomatis menahan pencairan dana tahapan terkait.`
    );
  };

  const handleAddDisputeResponse = (disputeId: string) => {
    const draft = (responseDrafts[disputeId] || '').trim();
    if (!draft) return;
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' WIB';

    setDisputes((prev) =>
      prev.map((d) =>
        d.id === disputeId
          ? {
              ...d,
              responses: [
                ...d.responses,
                {
                  id: generateUniqueId('resp'),
                  actorName: `${currentUser.name} (${currentUser.organizationName})`,
                  actorOrgAndRole:
                    currentUser.role === 'contractor'
                      ? 'CONTRACTOR'
                      : currentUser.role === 'verifikator'
                        ? 'PROJECT_SUPERVISOR'
                        : 'PROJECT_OWNER',
                  timestamp: nowStr,
                  message: draft,
                },
              ],
            }
          : d
      )
    );
    setResponseDrafts((prev) => ({ ...prev, [disputeId]: '' }));
  };

  const handleResolveDispute = (disputeId: string, proven: boolean) => {
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' WIB';
    setDisputes((prev) =>
      prev.map((d) =>
        d.id === disputeId
          ? {
              ...d,
              isResolved: true,
              statusLabel: proven ? 'Selesai (Menahan Pencairan)' : 'Selesai (Dana Dicairkan)',
              finalDecision: proven
                ? {
                    verdictTitle: 'Keputusan Akhir: Terbukti (Wajib Perbaikan H190–H195)',
                    basisText:
                      'Dasar Keputusan: Perbaikan H195 telah dilaksanakan oleh kontraktor dan divalidasi oleh Pengawas Independen sehingga pencairan dilanjutkan.',
                    authorityText: `Ditetapkan oleh Pihak Berwenang: ${currentUser.name} (${nowStr})`,
                  }
                : {
                    verdictTitle:
                      'Keputusan Akhir: Keberatan Tidak Terbukti — Pencairan Dilanjutkan (H195)',
                    basisText:
                      'Dasar Keputusan: Hasil pemeriksaan menunjukkan pekerjaan telah sesuai spesifikasi kontrak awal.',
                    authorityText: `Ditetapkan oleh Pihak Berwenang: ${currentUser.name} (${nowStr})`,
                  },
            }
          : d
      )
    );
    setFeedback(`Keputusan akhir untuk sengketa ${disputeId} berhasil ditetapkan.`);
  };

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex items-start sm:items-center gap-3.5 shadow-2xs">
        <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center justify-center shrink-0">
          <Scale className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-base sm:text-lg font-bold text-[#0F172A] dark:text-white">
            Manajemen Keberatan &amp; Penyelesaian Sengketa Konstruksi (Bagian 15 PRD)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Apabila terdapat sengketa aktif pada tahapan pembayaran, Smart Contract otomatis
            menahan proses pencairan dana sampai ada keputusan pihak berwenang.
          </p>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2"
        >
          <span className="font-medium">{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 dark:text-emerald-300 font-bold"
            aria-label="Tutup pesan sengketa"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-4">
          {disputes.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
              <FileCheck2 className="w-8 h-8 text-emerald-500 mx-auto" />
              <div className="text-sm font-bold text-slate-800 dark:text-white">
                Tidak Ada Sengketa Konstruksi Aktif (Mode Input Manual)
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Anda dapat mengajukan keberatan atau sengketa baru melalui formulir di sebelah
                kanan apabila ditemukan ketidaksesuaian pekerjaan di lapangan.
              </p>
            </div>
          ) : (
            disputes.map((dsp) => (
              <div
                key={dsp.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-2xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-3.5 border-b border-slate-200/80 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      ID: {dsp.id} · Proyek: {dsp.projectName} · {dsp.stageName}
                    </div>
                    <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-white leading-snug">
                      {dsp.title}
                    </h2>
                  </div>
                  <span
                    className={`font-bold text-xs shrink-0 ${
                      dsp.isResolved
                        ? 'text-[#059669] dark:text-emerald-400'
                        : 'text-[#D97706] dark:text-amber-400'
                    }`}
                  >
                    {dsp.statusLabel}
                  </span>
                </div>

                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Diajukan oleh:{' '}
                  <strong className="text-slate-900 dark:text-white">{dsp.submittedBy}</strong> (
                  {dsp.submittedRole}) pada <span className="font-mono">{dsp.submittedAt}</span> ·
                  Bukti:{' '}
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {dsp.evidenceFileName}
                  </span>
                </div>

                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-[#0F172A] dark:text-white">
                    Tanggapan &amp; Pemeriksaan:
                  </div>

                  {dsp.responses.map((resp) => (
                    <div
                      key={resp.id}
                      className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-800/70 border border-slate-200/90 dark:border-slate-700 space-y-1"
                    >
                      <div className="text-xs font-bold text-[#0F172A] dark:text-white">
                        {resp.actorName} ({resp.actorOrgAndRole}) ·{' '}
                        <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                          {resp.timestamp}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {resp.message}
                      </p>
                    </div>
                  ))}
                </div>

                {dsp.finalDecision ? (
                  <div className="p-4 rounded-xl bg-[#ECFDF5] dark:bg-emerald-950/35 border border-[#A7F3D0] dark:border-emerald-800/80 space-y-1.5">
                    <div className="text-xs font-bold text-[#064E3B] dark:text-emerald-200">
                      {dsp.finalDecision.verdictTitle}
                    </div>
                    <p className="text-xs text-[#047857] dark:text-emerald-300 leading-relaxed">
                      {dsp.finalDecision.basisText}
                    </p>
                    <div className="font-mono text-[11px] text-[#065F46] dark:text-emerald-400 pt-0.5">
                      {dsp.finalDecision.authorityText}
                    </div>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={responseDrafts[dsp.id] || ''}
                        onChange={(e) =>
                          setResponseDrafts((prev) => ({ ...prev, [dsp.id]: e.target.value }))
                        }
                        placeholder="Tambahkan tanggapan kontraktor atau hasil pemeriksaan pengawas..."
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddDisputeResponse(dsp.id)}
                        className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                        <span>Kirim Tanggapan</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleResolveDispute(dsp.id, true)}
                        className="px-3.5 py-2 rounded-lg bg-[#059669] hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Tetapkan Terbukti &amp; Selesai Perbaikan (H190–H195)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResolveDispute(dsp.id, false)}
                        className="px-3.5 py-2 rounded-lg bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-bold"
                      >
                        Tetapkan Tidak Terbukti &amp; Buka Kunci Dana (H195)
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* RIGHT COLUMN: Ajukan Keberatan / Sengketa Baru (H185) */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-2xs">
          <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-white">
              Ajukan Keberatan / Sengketa Baru (H185)
            </h2>
          </div>

          {formError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handleSubmitDispute} className="space-y-4 text-xs">
            <div>
              <label
                htmlFor="dsp-project"
                className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Nama Proyek
              </label>
              {db.projects.length > 0 ? (
                <select
                  id="dsp-project"
                  value={selectedProject}
                  onChange={(e) => setSelectedProject(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                >
                  {db.projects.map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="dsp-project"
                  type="text"
                  value={selectedProject}
                  onChange={(e) => setSelectedProject(e.target.value)}
                  placeholder="Ketik nama proyek..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
                />
              )}
            </div>

            <div>
              <label
                htmlFor="dsp-stage"
                className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Tahap Pembayaran yang Dikeberatkan
              </label>
              <input
                id="dsp-stage"
                type="text"
                value={selectedStage}
                onChange={(e) => setSelectedStage(e.target.value)}
                placeholder="Contoh: Tahap 2: Struktur (30%)"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
              />
            </div>

            <div>
              <label
                htmlFor="dsp-reason"
                className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Alasan Keberatan / Ketidaksesuaian Kontrak
              </label>
              <textarea
                id="dsp-reason"
                rows={4}
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="Jelaskan ketidaksesuaian spesifikasi pekerjaan terhadap kontrak awal..."
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white leading-relaxed"
              />
            </div>

            <div>
              <label
                htmlFor="dsp-evidence"
                className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Lampiran Bukti Pendukung (HP / Komputer)
              </label>
              <div className="flex gap-2">
                <input
                  id="dsp-evidence"
                  type="text"
                  value={evidenceInput}
                  onChange={(e) => setEvidenceInput(e.target.value)}
                  placeholder="Pilih file bukti dari HP/PC..."
                  className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                />
                <label
                  htmlFor="dsp-evidence-file-input"
                  className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Pilih File</span>
                  <input
                    id="dsp-evidence-file-input"
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
                    onChange={handleEvidenceFilePick}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-3 px-4 rounded-xl bg-[#D97706] hover:bg-amber-700 text-white font-bold text-xs sm:text-sm transition-colors shadow-xs cursor-pointer"
            >
              Ajukan Keberatan &amp; Tahan Pencairan
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
