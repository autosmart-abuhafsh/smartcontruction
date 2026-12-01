import React from 'react';
import { motion } from 'motion/react';
import {
  FolderKanban,
  FileSignature,
  Wallet,
  Clock,
  TrendingUp,
  CheckCircle2,
  ArrowUpRight,
  AlertCircle,
  Bell,
  Activity,
  Landmark,
  BarChart3,
  PieChart,
  HelpCircle,
} from 'lucide-react';
import { MenuId, SmartBuildDatabase, User } from '../types/smartbuild';
import {
  computeDashboardStats,
  formatDateID,
  formatRupiah,
  getRoleLabel,
} from '../utils/calculations';
import { reconcileLocalLedgerWithDatabase } from '../services/paymentApiService';

interface DashboardViewProps {
  db: SmartBuildDatabase;
  currentUser: User;
  onNavigate: (menu: MenuId, projectId?: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  db,
  currentUser,
  onNavigate,
}) => {
  const activeContractsCount = db.contracts.filter(
    (c) => c.status === 'Aktif' || c.status === 'Disetujui'
  ).length;
  const pendingVerificationsCount = db.verifications.filter(
    (v) => v.status === 'Menunggu pemeriksaan' || v.status === 'Dalam pemeriksaan'
  ).length;

  const stats = computeDashboardStats(
    db.projects,
    activeContractsCount,
    db.payment_schedules,
    pendingVerificationsCount
  );

  const upcomingPayments = db.payment_schedules.filter(
    (p) => p.status !== 'Berhasil' && p.status !== 'Dibatalkan'
  );

  const primaryProject = db.projects[0];
  const primaryMilestones = primaryProject
    ? db.contract_milestones.filter((m) => m.projectId === primaryProject.id)
    : [];
  const primarySchedules = primaryProject
    ? db.payment_schedules.filter((s) => s.projectId === primaryProject.id)
    : [];

  const primaryPaidNominal = primarySchedules
    .filter((s) => s.status === 'Berhasil')
    .reduce((acc, s) => acc + s.nominal, 0);
  const primaryPendingNominal = primarySchedules
    .filter((s) => s.status === 'Menunggu verifikasi' || s.status === 'Siap dibayarkan')
    .reduce((acc, s) => acc + s.nominal, 0);
  const primaryTotalContract = primaryProject?.contractValue || 0;
  const primaryRemainingNominal = Math.max(
    0,
    primaryTotalContract - primaryPaidNominal - primaryPendingNominal
  );

  const paidPct =
    primaryTotalContract > 0 ? Math.round((primaryPaidNominal / primaryTotalContract) * 100) : 0;
  const pendingPct =
    primaryTotalContract > 0 ? Math.round((primaryPendingNominal / primaryTotalContract) * 100) : 0;
  const remainingPct =
    primaryTotalContract > 0 ? Math.max(0, 100 - paidPct - pendingPct) : 0;

  const localLedger = reconcileLocalLedgerWithDatabase(db);
  const ledgerHeldTotal = (localLedger.payment_transactions || [])
    .filter(
      (t) =>
        t.paymentStatus === 'PAID' &&
        (t.custodyStatus === 'HELD_CONFIRMED' || t.custodyStatus === 'RELEASE_REQUESTED')
    )
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  const scDepositedTotal = db.smart_contracts.reduce((sum, sc) => {
    const depSum = (sc.escrowDeposits || []).reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
    return sum + Math.max(Number(sc.escrowTotalDeposited) || 0, depSum);
  }, 0);

  const totalEscrowDeposited = Math.max(scDepositedTotal, ledgerHeldTotal);
  const totalEscrowCurrentlyHeld = Math.max(0, totalEscrowDeposited - stats.totalPaidAmount);

  // SVG Donut chart calculations (r = 54, circumference = 339.29)
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const paidStroke = (paidPct / 100) * circumference;
  const pendingStroke = (pendingPct / 100) * circumference;

  const stage3Milestone = primaryMilestones.find((m) => m.order === 3);
  const primaryContractorUser =
    db.users.find((u) => u.id === primaryProject?.contractorId) ||
    db.users.find((u) => u.role === 'contractor') ||
    null;
  const contractorBankSummary =
    primaryContractorUser?.bankName && primaryContractorUser?.bankAccountNumber
      ? `${primaryContractorUser.bankName} · ${primaryContractorUser.bankAccountNumber}`
      : 'Belum dikonfigurasi di Profil Kontraktor';
  const contractorHolderName =
    primaryContractorUser?.bankAccountHolder ||
    primaryProject?.contractorName ||
    'Profil Kontraktor';

  const statCards = [
    {
      label: 'Total Proyek',
      value: `${stats.totalProjects} Proyek`,
      sub: stats.totalProjects === 0 ? 'Mode Input Manual (Siap diisi)' : 'Terdaftar pada sistem',
      icon: FolderKanban,
      accent: 'text-[#071D49] dark:text-slate-100',
    },
    {
      label: 'Proyek Aktif',
      value: `${stats.activeProjects} Proyek`,
      sub: 'Sedang berjalan di lapangan',
      icon: TrendingUp,
      accent: 'text-[#1264F4] dark:text-blue-400',
    },
    {
      label: 'Kontrak Digital Aktif',
      value: `${stats.activeContracts} Kontrak`,
      sub: 'Disetujui Pemilik & Kontraktor',
      icon: FileSignature,
      accent: 'text-[#1264F4] dark:text-blue-400',
    },
    {
      label: 'Dana Ditahan (Rek. 0115259976)',
      value: formatRupiah(totalEscrowCurrentlyHeld),
      sub:
        totalEscrowCurrentlyHeld > 0
          ? 'BERHASIL DITAHAN (HELD) · A.N. Ibu Indah Nilasari, S.Pd'
          : 'Rek. 0115259976 · A.N. Ibu Indah Nilasari, S.Pd',
      icon: Wallet,
      accent: 'text-[#059669] dark:text-emerald-400',
    },
    {
      label: 'Dana Sudah Cair',
      value: formatRupiah(stats.totalPaidAmount),
      sub: `${paidPct}% dari kontrak utama telah dibayarkan`,
      icon: CheckCircle2,
      accent: 'text-[#10B981] dark:text-emerald-400',
    },
    {
      label: 'Termin Siap Diajukan Cair',
      value: formatRupiah(stats.totalPendingPaymentAmount),
      sub: 'Membutuhkan Release Request & Payout terkonfirmasi',
      icon: Clock,
      accent: 'text-[#F59E0B] dark:text-amber-400',
    },
    {
      label: 'Progres Konstruksi Utama',
      value: `${primaryProject?.overallProgress ?? 0}%`,
      sub: 'Akumulasi bobot tahapan selesai',
      icon: TrendingUp,
      accent: 'text-[#1264F4] dark:text-blue-400',
    },
    {
      label: 'Antrean Verifikasi',
      value: `${stats.pendingVerificationsCount} Tahapan`,
      sub: 'Menunggu persetujuan pengawas',
      icon: AlertCircle,
      accent:
        stats.pendingVerificationsCount > 0
          ? 'text-[#F59E0B] dark:text-amber-400'
          : 'text-[#10B981] dark:text-emerald-400',
    },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-6"
    >
      {/* Context Welcome Banner — Full-Width Responsive Stack (Zero Squish on Mobile & Desktop) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-4 shadow-xs">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-[#071D49] dark:text-slate-200">
              {getRoleLabel(currentUser.role)} · {currentUser.name}
            </span>
            <span aria-hidden="true">·</span>
            <span>{currentUser.organizationName}</span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
              Mode Input Manual Aktif
            </span>
          </div>

          <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-[#071D49] dark:text-white mt-1.5 leading-snug">
            Ringkasan Eksekutif Konstruksi &amp; Pencairan Escrow
          </h1>

          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed max-w-3xl">
            Kelola proyek &amp; kontrak secara terpusat, setorkan dana proyek ke{' '}
            <strong className="text-slate-800 dark:text-slate-200">
              Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)
            </strong>
            , serta unggah bukti digital progres langsung dari HP maupun Komputer.
          </p>
        </div>

        <div className="pt-3.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="w-full px-3.5 py-2.5 text-xs font-bold border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/50 text-[#1264F4] dark:text-blue-300 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <FolderKanban className="w-4 h-4 shrink-0" />
            <span className="truncate">+ Input Proyek &amp; Kontrak</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('escrow')}
            className="w-full px-3.5 py-2.5 text-xs font-bold bg-[#059669] hover:bg-emerald-700 text-white rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
          >
            <Wallet className="w-4 h-4 shrink-0" />
            <span className="truncate">Setor Dana · Rek. 0115259976</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('progress')}
            className="w-full px-3.5 py-2.5 text-xs font-bold bg-[#1264F4] hover:bg-blue-700 text-white rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
          >
            <TrendingUp className="w-4 h-4 shrink-0" />
            <span className="truncate">+ Upload Bukti Progres</span>
          </button>
        </div>
      </div>

      {/* Ringkasan Brief Proyek Utama & Profil Rekening Kontraktor Terverifikasi */}
      <div className="bg-gradient-to-r from-[#071D49] to-[#0F2D6B] text-white rounded-xl p-4 sm:p-5 border border-blue-500/30 shadow-md">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-lg bg-white/10 border border-white/10 min-w-0">
            <div className="text-blue-200 text-[11px] font-medium">1. Nama Pekerjaan Utama</div>
            <div className="font-bold text-sm text-white mt-1 leading-snug break-words">
              {primaryProject?.name || 'Belum Ada Proyek (Siap Diinput)'}
            </div>
            <div className="text-[11px] text-blue-200/90 mt-1 truncate">
              Lokasi: {primaryProject?.location || 'Siap diinput manual'}
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-white/10 border border-white/10 min-w-0">
            <div className="text-blue-200 text-[11px] font-medium">
              2. Rekening Pihak Penengah (Escrow)
            </div>
            <div className="font-bold text-sm text-white mt-1 leading-snug break-words">
              A.N. Ibu Indah Nilasari, S.Pd · <span className="font-mono text-amber-300">0115259976</span>
            </div>
            <div className="text-[11px] text-emerald-300 font-semibold mt-1 truncate">
              PT. Autosmart Digital Solution
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-white/10 border border-white/10 min-w-0">
            <div className="text-blue-200 text-[11px] font-medium">
              3. Penyedia Jasa (Kontraktor)
            </div>
            <div className="font-bold text-sm text-white mt-1 leading-snug truncate">
              {primaryProject?.contractorName || primaryContractorUser?.name || 'Kontraktor Utama'}
            </div>
            <div className="text-[11px] text-blue-200/90 mt-1 truncate">
              Penyetor: {primaryProject?.clientName || 'Citra Ayu Deswina Maharani'}
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 min-w-0">
            <div className="flex items-center gap-1.5 text-emerald-300 text-[11px] font-bold">
              <Landmark className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Rekening Kontraktor (Payout)</span>
            </div>
            <div className="font-bold text-sm text-white mt-1 truncate">{contractorHolderName}</div>
            <div className="font-mono text-xs text-emerald-200 font-semibold mt-1 truncate">
              {contractorBankSummary}
            </div>
          </div>
        </div>
      </div>

      {/* 8 KPI Cards Grid (2 Columns Mobile / 4 Columns Desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {statCards.map((card, index) => {
          const IconComponent = card.icon;
          return (
            <motion.div
              key={card.label}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: index * 0.03 }}
              whileHover={{ y: -2 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 sm:p-4 flex flex-col justify-between shadow-2xs min-w-0"
            >
              <div className="flex items-start justify-between gap-2 text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="leading-snug">{card.label}</span>
                <IconComponent className={`w-4 h-4 shrink-0 ${card.accent}`} />
              </div>
              <div className={`text-base sm:text-xl font-bold tabular-nums leading-tight mt-2 break-words ${card.accent}`}>
                {card.value}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 leading-snug line-clamp-2">
                {card.sub}
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Corporate Charts Row: Grafik Tahapan Konstruksi & Grafik Eksekutif Pencairan Dana */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Chart 1: Corporate Grouped Column Chart & Stage Breakdown */}
        <div className="lg:col-span-7 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col justify-between shadow-2xs">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-[#1264F4] dark:text-blue-400 shrink-0">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white leading-snug">
                    Grafik Realisasi vs Target Tahapan Konstruksi
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    Proyek:{' '}
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {primaryProject?.name || 'Belum ada proyek aktif (Mode Input Manual)'}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('progress')}
                className="text-xs font-semibold text-[#1264F4] dark:text-blue-400 hover:underline flex items-center gap-1 whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
              >
                <span>Buka Progress Proyek</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-4 bg-slate-50 dark:bg-slate-800/50 px-3 py-2 rounded-lg border border-slate-200/70 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 dark:bg-slate-600 inline-block" />
                  Target (100%)
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981] inline-block" />
                  Selesai
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#1264F4] inline-block" />
                  Berjalan
                </span>
              </div>
              <span className="font-bold text-[#071D49] dark:text-blue-300 tabular-nums">
                Total Progres: {primaryProject?.overallProgress ?? 0}%
              </span>
            </div>

            {/* Visual Vertical Column Chart for the 4 Construction Stages */}
            {primaryMilestones.length === 0 ? (
              <div className="p-6 sm:p-8 text-center bg-slate-50/70 dark:bg-slate-950/50 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 space-y-2">
                <div className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
                  Belum Ada Data Proyek &amp; Tahapan Konstruksi
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  Gunakan tombol <strong>+ Input Proyek &amp; Kontrak</strong> di atas untuk mendaftarkan proyek baru, lalu setorkan dana melalui <strong>Rek. 0115259976</strong> atau unggah bukti progres.
                </p>
              </div>
            ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 pt-4 pb-3 px-3 sm:px-4 bg-slate-50/70 dark:bg-slate-950/50 rounded-xl border border-slate-200/80 dark:border-slate-800">
              {primaryMilestones.map((ms) => {
                const isDone = ms.realizedProgress >= 100;
                const isWorking = ms.realizedProgress > 0 && ms.realizedProgress < 100;
                const contribution = Math.round((ms.weightPercentage * ms.realizedProgress) / 100);
                return (
                  <div key={ms.id} className="flex flex-col items-center">
                    {/* Percentage Pill on top of bar */}
                    <div
                      className={`text-[11px] font-bold font-mono tabular-nums px-2 py-0.5 rounded-md mb-2 ${
                        isDone
                          ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300'
                          : isWorking
                          ? 'bg-blue-100 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {ms.realizedProgress}%
                    </div>

                    {/* Vertical Bar Container representing 100% Target */}
                    <div className="w-full max-w-[68px] h-36 bg-slate-200/80 dark:bg-slate-800 rounded-t-lg relative overflow-hidden flex items-end border-b-2 border-slate-400 dark:border-slate-600">
                      {/* Target Grid Lines */}
                      <div className="absolute inset-0 flex flex-col justify-between pointer-events-none opacity-30">
                        <div className="border-b border-dashed border-slate-500 w-full h-1/4" />
                        <div className="border-b border-dashed border-slate-500 w-full h-1/4" />
                        <div className="border-b border-dashed border-slate-500 w-full h-1/4" />
                      </div>

                      {/* Realized Fill Bar */}
                      <motion.div
                        initial={{ height: 0 }}
                        animate={{ height: `${Math.max(4, Math.min(100, ms.realizedProgress))}%` }}
                        transition={{ duration: 0.7, ease: 'easeOut' }}
                        className={`w-full rounded-t-md relative z-10 ${
                          isDone
                            ? 'bg-gradient-to-t from-emerald-600 to-emerald-400'
                            : isWorking
                            ? 'bg-gradient-to-t from-[#1264F4] to-cyan-400'
                            : 'bg-slate-400 dark:bg-slate-700'
                        }`}
                      />
                    </div>

                    {/* Stage Label below column */}
                    <div className="text-center mt-2.5">
                      <div className="text-xs font-bold text-[#071D49] dark:text-white">
                        Tahap {ms.order}
                      </div>
                      <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300 line-clamp-1">
                        {ms.name}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                        Bobot {ms.weightPercentage}% (+{contribution}%)
                      </div>
                      <div className="text-[10px] font-semibold text-[#1264F4] dark:text-blue-400 font-mono">
                        {formatRupiah(ms.nominalValue)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            )}

            {/* Plain-Indonesian Explanation Box for Stage 3 */}
            {stage3Milestone && (
              <div className="mt-4 p-3.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/80 text-xs">
                <div className="flex items-start gap-2.5">
                  <HelpCircle className="w-4 h-4 text-[#1264F4] dark:text-blue-400 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <div className="font-bold text-[#071D49] dark:text-white">
                      Cara Membaca Grafik Tahap 3 ({stage3Milestone.name} — Bobot{' '}
                      {stage3Milestone.weightPercentage}% /{' '}
                      {formatRupiah(stage3Milestone.nominalValue)}):
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 mt-1 leading-relaxed">
                      {stage3Milestone.realizedProgress < 100 ? (
                        <>
                          Saat ini pekerjaan fisik <strong>Tahap 3 (Dinding &amp; Atap)</strong> baru
                          tercatat selesai <strong>{stage3Milestone.realizedProgress}%</strong> dari
                          target <strong>100%</strong> (menyumbang{' '}
                          <strong>
                            +
                            {Math.round(
                              (stage3Milestone.weightPercentage *
                                stage3Milestone.realizedProgress) /
                                100
                            )}
                            %
                          </strong>{' '}
                          ke total progres proyek). Agar grafik Tahap 3 naik menjadi{' '}
                          <strong>100%</strong> dan memenuhi syarat pengajuan pencairan termin sebesar{' '}
                          <strong>{formatRupiah(stage3Milestone.nominalValue)}</strong> ke rekening
                          profil kontraktor (<strong>{contractorBankSummary}</strong>), silakan buka
                          menu <strong>Progress Proyek</strong> untuk upload bukti dan selesaikan
                          verifikasi, lalu ajukan pencairan di menu{' '}
                          <strong>Escrow Smart Contract</strong>.
                        </>
                      ) : (
                        <>
                          <strong>Tahap 3 (Dinding &amp; Atap) telah selesai 100%!</strong> Termin
                          sebesar <strong>{formatRupiah(stage3Milestone.nominalValue)}</strong>{' '}
                          memenuhi syarat verifikasi progres dan siap diproses melalui{' '}
                          <strong>Permintaan Pencairan Milestone (Release Request)</strong> ke
                          rekening kontraktor (<strong>{contractorBankSummary}</strong>). Total
                          progres proyek saat ini{' '}
                          <strong>{primaryProject?.overallProgress}%</strong>.
                        </>
                      )}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 flex sm:block items-center justify-between">
              <div className="text-slate-500 dark:text-slate-400">Total Progres Proyek</div>
              <div className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white tabular-nums sm:mt-0.5">
                {primaryProject?.overallProgress ?? 0}% dari 100%
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 flex sm:block items-center justify-between">
              <div className="text-slate-500 dark:text-slate-400">Tahapan Tuntas 100%</div>
              <div className="text-sm sm:text-base font-bold text-[#10B981] dark:text-emerald-400 tabular-nums sm:mt-0.5">
                {primaryMilestones.filter((m) => m.realizedProgress >= 100).length} dari{' '}
                {primaryMilestones.length} Tahap
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 flex sm:block items-center justify-between">
              <div className="text-slate-500 dark:text-slate-400">Nilai Kontrak Utama</div>
              <div className="text-sm sm:text-base font-bold text-[#1264F4] dark:text-blue-400 tabular-nums sm:mt-0.5">
                {formatRupiah(primaryTotalContract)}
              </div>
            </div>
          </div>
        </div>

        {/* Chart 2: Corporate Financial Donut Chart & Termin Breakdown */}
        <div className="lg:col-span-5 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col justify-between shadow-2xs">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 shrink-0">
                  <PieChart className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#071D49] dark:text-white">
                    Grafik Pencairan Dana Kontrak
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Distribusi dana kontrak {formatRupiah(primaryTotalContract)} per termin
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('payments')}
                className="text-xs font-semibold text-[#1264F4] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
              >
                Rincian Termin
              </button>
            </div>

            {/* Corporate SVG Donut Chart + Financial Summary */}
            <div className="flex flex-col sm:flex-row items-center gap-5 my-3 p-3.5 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800">
              <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
                <svg className="w-32 h-32 -rotate-90" viewBox="0 0 128 128">
                  {/* Background Ring (Remaining / Unstarted) */}
                  <circle
                    cx="64"
                    cy="64"
                    r={radius}
                    fill="transparent"
                    stroke="currentColor"
                    strokeWidth="14"
                    className="text-slate-200 dark:text-slate-800"
                  />
                  {/* Pending Segment (Amber) */}
                  {pendingPct > 0 && (
                    <circle
                      cx="64"
                      cy="64"
                      r={radius}
                      fill="transparent"
                      stroke="#F59E0B"
                      strokeWidth="14"
                      strokeDasharray={`${pendingStroke} ${circumference}`}
                      strokeDashoffset={-paidStroke}
                    />
                  )}
                  {/* Paid Segment (Emerald Green) */}
                  {paidPct > 0 && (
                    <circle
                      cx="64"
                      cy="64"
                      r={radius}
                      fill="transparent"
                      stroke="#10B981"
                      strokeWidth="14"
                      strokeDasharray={`${paidStroke} ${circumference}`}
                      strokeDashoffset={0}
                    />
                  )}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-xl font-extrabold text-[#071D49] dark:text-white tabular-nums">
                    {paidPct}%
                  </span>
                  <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                    Dana Cair
                  </span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-2 text-xs">
                <div className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#10B981] shrink-0" />
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Sudah Cair ({paidPct}%)
                    </span>
                  </div>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {formatRupiah(primaryPaidNominal)}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B] shrink-0" />
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Proses Verifikasi ({pendingPct}%)
                    </span>
                  </div>
                  <span className="font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                    {formatRupiah(primaryPendingNominal)}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-300 dark:bg-slate-700 shrink-0" />
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      Tahap Berikutnya ({remainingPct}%)
                    </span>
                  </div>
                  <span className="font-mono font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                    {formatRupiah(primaryRemainingNominal)}
                  </span>
                </div>
              </div>
            </div>

            {/* 4 Termin Payment Cards */}
            <div className="space-y-2 mt-3">
              {primarySchedules.map((sch) => {
                const isPaid = sch.status === 'Berhasil';
                const isWaiting =
                  sch.status === 'Menunggu verifikasi' || sch.status === 'Siap dibayarkan';
                return (
                  <div
                    key={sch.id}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 flex items-center justify-between text-xs gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {sch.milestoneName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                        <span>Bobot {sch.percentage}%</span>
                        <span>·</span>
                        <span
                          className={`font-semibold ${
                            isPaid
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : isWaiting
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {isPaid
                            ? `Tercatat Cair (${contractorBankSummary})`
                            : isWaiting
                            ? 'Menunggu Verifikasi / Release Request'
                            : 'Belum Jatuh Tempo'}
                        </span>
                      </div>
                    </div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums shrink-0">
                      {formatRupiah(sch.nominal)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom 2-Column Split: Daftar Proyek & Daftar Pembayaran Akan Datang */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white">
              Daftar Proyek Konstruksi
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="text-xs font-semibold text-[#1264F4] dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
            >
              Kelola Semua Proyek
            </button>
          </div>

          {db.projects.length === 0 ? (
            <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/30 text-xs text-slate-500 dark:text-slate-400">
              Belum ada proyek terdaftar. Klik <strong className="text-slate-700 dark:text-slate-200">+ Input Proyek &amp; Kontrak</strong> untuk mulai menambahkan proyek.
            </div>
          ) : (
          <>
          {/* Mobile Friendly Cards for Smartphones */}
          <div className="md:hidden space-y-3">
            {db.projects.map((prj) => (
              <div
                key={prj.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 space-y-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{prj.name}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {prj.code} · {prj.location}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-[#1264F4] dark:text-blue-300 font-bold font-mono">
                    {prj.overallProgress}%
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70 text-[11px]">
                  <div>
                    <span className="text-slate-400 block">Pemilik Proyek:</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {prj.clientName}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Kontraktor:</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {prj.contractorName}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1 text-xs">
                  <span className="font-mono font-bold text-[#071D49] dark:text-blue-300">
                    {formatRupiah(prj.contractValue)}
                  </span>
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {prj.status}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-3 font-semibold">Nama Proyek</th>
                  <th className="py-2.5 px-3 font-semibold">Pihak Terkait</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Nilai Kontrak</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Progres</th>
                  <th className="py-2.5 pl-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {db.projects.map((prj) => (
                  <tr key={prj.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50">
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{prj.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        {prj.code} · {prj.location}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      <div>Owner: {prj.clientName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Kontraktor: {prj.contractorName}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                      {formatRupiah(prj.contractValue)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-[#1264F4] dark:text-blue-400 tabular-nums">
                      {prj.overallProgress}%
                    </td>
                    <td className="py-3 pl-3 font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {prj.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
          )}
        </div>

        {/* Daftar Pembayaran yang Akan Datang */}
        <div className="lg:col-span-5 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-sm sm:text-base font-bold text-[#071D49] dark:text-white">
              Jadwal Termin Berikutnya
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('payments')}
              className="text-xs font-semibold text-[#1264F4] dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
            >
              Kelola Termin
            </button>
          </div>
          {upcomingPayments.length === 0 ? (
            <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/30 text-xs text-slate-500 dark:text-slate-400">
              Belum ada jadwal termin aktif. Jadwal termin akan muncul otomatis setelah proyek &amp; kontrak dibuat.
            </div>
          ) : (
          <div className="space-y-3">
            {upcomingPayments.slice(0, 4).map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {item.milestoneName} ({item.percentage}%)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {item.projectName} · {item.status}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-bold font-mono tabular-nums text-[#071D49] dark:text-blue-300">
                    {formatRupiah(item.nominal)}
                  </div>
                  <div className="text-[10px] text-slate-400">Escrow Penengah</div>
                </div>
              </div>
            ))}
          </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Notifikasi Pekerjaan & Aktivitas Terbaru */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#1264F4]" />
              <h2 className="text-base font-bold text-[#071D49] dark:text-white">
                Notifikasi Pekerjaan
              </h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {db.notifications.length} pemberitahuan
            </span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {db.notifications.slice(0, 4).map((n) => (
              <div key={n.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">{n.title}</span>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    {n.createdAt}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</p>
                <div className="text-[11px] text-slate-400 mt-1">
                  Kategori: {n.category} · Status: {n.read ? 'Dibaca' : 'Baru'}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#071D49] dark:text-blue-400" />
              <h2 className="text-base font-bold text-[#071D49] dark:text-white">
                Aktivitas Sistem &amp; Audit Log Terbaru
              </h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">Tertelusur</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {db.activity_logs.slice(0, 4).map((log) => (
              <div key={log.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {log.actorName} ({getRoleLabel(log.actorRole)})
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono tabular-nums shrink-0">
                    {formatDateID(log.timestamp)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{log.details}</p>
                <div className="text-[11px] text-slate-400 font-mono mt-1">
                  Modul: {log.module} · Aksi: {log.action}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
};
