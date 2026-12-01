import React, { useEffect, useState } from 'react';
import {
  Scale,
  CheckCircle2,
  Upload,
  X,
  MessageSquarePlus,
  ShieldAlert,
  FileCheck2,
  Info,
} from 'lucide-react';
import { SmartBuildDatabase, User } from '../types/smartbuild';
import {
  formatRupiah,
  generateUniqueId,
  readAndCompressUploadedFile,
} from '../utils/calculations';
import {
  BackendPaymentSyncEvent,
  RealEscrowMidtransSection,
} from './RealEscrowMidtransSection';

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
  hasActiveDisputes?: boolean;
  onNavigateToProjects?: () => void;
  onSwitchToCitra?: () => void;
  onSyncBackendPaymentEvent?: (event: BackendPaymentSyncEvent) => void;
}

export const EscrowWorkflowView: React.FC<EscrowWorkflowViewProps> = ({
  db,
  currentUser,
  hasActiveDisputes = false,
  onNavigateToProjects,
  onSyncBackendPaymentEvent,
}) => {
  const effectiveUser = currentUser || db.users[0];
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => db.projects[0]?.id || ''
  );
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>('');
  const [stageStateOverrides, setStageStateOverrides] = useState<
    Record<string, { stateCode: EscrowStateMachineCode; positionDay: string }>
  >({});
  const [referenceNotice, setReferenceNotice] = useState<string | null>(null);

  useEffect(() => {
    if (db.projects.length > 0 && !db.projects.some((p) => p.id === selectedProjectId)) {
      setSelectedProjectId(db.projects[0].id);
    }
  }, [db.projects, selectedProjectId]);

  const activeProject =
    db.projects.find((p) => p.id === selectedProjectId) || db.projects[0] || null;
  const projectMilestones = activeProject
    ? db.contract_milestones.filter((m) => m.projectId === activeProject.id)
    : [];

  useEffect(() => {
    if (
      projectMilestones.length > 0 &&
      !projectMilestones.some((m) => m.id === selectedMilestoneId)
    ) {
      setSelectedMilestoneId(projectMilestones[0].id);
    }
  }, [projectMilestones, selectedMilestoneId]);

  const activeMilestone =
    projectMilestones.find((m) => m.id === selectedMilestoneId) || projectMilestones[0] || null;

  const defaultStateForMilestone = (
    ms: typeof activeMilestone
  ): { stateCode: EscrowStateMachineCode; positionDay: string } => {
    if (!ms) {
      return { stateCode: 'H0_DEPOSIT', positionDay: 'H0' };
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

  const triggerReferenceDiagram = (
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
      : 'Alur Referensi Kontrak';
    setReferenceNotice(
      `[Referensi Diagram Alur Kontrak] ${label} -> Posisi ${nextDay} (${nextState}): ${description} (Tidak mengubah saldo atau status pembayaran server).`
    );
  };

  return (
    <div className="space-y-6">
      {/* PRIMARY REAL MIDTRANS SNAP / XENDIT MODE TES, ESCROW CUSTODY ADAPTER, RELEASE REQUEST & PAYOUT MODULE */}
      {effectiveUser && (
        <RealEscrowMidtransSection
          db={db}
          currentUser={effectiveUser}
          hasActiveDisputes={hasActiveDisputes}
          onNavigateToProjects={onNavigateToProjects}
          onSyncBackendPaymentEvent={onSyncBackendPaymentEvent}
        />
      )}

      {/* DIAGRAM STATE MACHINE REFERENSI ALUR KONTRAK KONSTRUKSI (H0 s/d H200) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5 shadow-2xs">
        <div className="space-y-3 pb-4 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                <Info className="w-3.5 h-3.5 text-[#1264F4]" />
                <span>Diagram Referensi Alur Kontrak (Non-Transaksional)</span>
              </div>
              <h2 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-white">
                Diagram State Machine Alur Smart Contract Escrow (H0 s/d H200)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Panduan visual tahapan kontrak Cabang A (Syarat Terpenuhi) dan Cabang B (Syarat
                Tidak Terpenuhi / Sengketa). Diagram ini hanya untuk referensi alur kontrak dan
                tidak memodifikasi status pembayaran atau penahanan dana server.
              </p>
            </div>
            {db.projects.length > 0 && (
              <select
                aria-label="Pilih proyek referensi state machine"
                value={activeProject?.id || ''}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="px-3 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              >
                {db.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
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

        {referenceNotice && (
          <div
            role="status"
            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 flex items-center justify-between gap-2"
          >
            <span>{referenceNotice}</span>
            <button
              type="button"
              onClick={() => setReferenceNotice(null)}
              className="text-slate-500 hover:text-slate-800 dark:hover:text-white"
              aria-label="Tutup informasi diagram"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ROW 1: 4 State Cards (H0, H0-H180, H180-H185, CABANG B) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <button
            type="button"
            onClick={() =>
              triggerReferenceDiagram(
                'H0_DEPOSIT',
                'H0',
                'Citra Ayu Deswina Maharani menyetorkan dana proyek ke Rekening Pihak Penengah PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rekening: 0115259976) sebagai pengganti metode escrow dana ditahan.'
              )
            }
            className={`text-left p-4 rounded-xl border transition-all space-y-1.5 ${
              currentCode === 'H0_DEPOSIT'
                ? 'border-slate-500 bg-slate-100 dark:bg-slate-800 ring-2 ring-slate-400/40'
                : 'border-slate-200 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800/40 hover:bg-slate-100/70'
            }`}
          >
            <div className="font-mono font-bold text-xs text-[#0F172A] dark:text-white">
              1. H0 — Setoran Pihak Penengah (0115259976)
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Citra menyetorkan dana proyek ke Rek. <strong>0115259976 A.N. Ibu Indah Nilasari, S.Pd</strong> (PT. Autosmart Digital Solution) sebagai pengganti metode escrow.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerReferenceDiagram(
                'H0_H180_EXECUTION_EVIDENCE',
                'H180',
                'Periode pelaksanaan pekerjaan & unggah bukti digital lapangan dari HP/Komputer.'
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
              triggerReferenceDiagram(
                'H180_H185_VALIDATION',
                'H185',
                'Validasi persyaratan kontrak oleh Pengawas, Verifikator, dan Pemilik Proyek.'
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
              Validasi persyaratan kontrak, bobot 100%, dan kelengkapan bukti sebelum Release
              Request.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerReferenceDiagram(
                'BRANCH_B_H185_HELD',
                'H185 (Cabang B)',
                'Syarat tidak terpenuhi atau terdapat sengketa aktif: Release Request ditolak backend.'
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
              Pencairan diblokir backend sampai persyaratan milestone terpenuhi dan sengketa
              selesai.
            </p>
          </button>
        </div>

        {/* ROW 2: 3 Branch Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <button
            type="button"
            onClick={() =>
              triggerReferenceDiagram(
                'BRANCH_A1_H188_MUTUAL_RELEASE',
                'H188',
                'Cabang A.1: Syarat terpenuhi & kedua pihak menyetujui pengajuan Release Request.'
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
              Syarat terpenuhi &amp; kedua pihak menyetujui: Release Request diteruskan ke Mitra
              Escrow &amp; Payout Provider.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerReferenceDiagram(
                'BRANCH_A2_H190_OBJECTION_PROVEN',
                'H190',
                'Cabang A.2: Keberatan terbukti (H190) -> Wajib perbaikan & validasi bukti (H195) -> Release Request (H200).'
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
              triggerReferenceDiagram(
                'BRANCH_A3_H195_REPAIR_VALIDATED',
                'H195',
                'Cabang A.3 / H195: Perbaikan divalidasi atau keberatan tidak terbukti -> Release Request dapat dilanjutkan.'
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
              Jika ketidaksesuaian tidak terbukti: H195 proses pencairan dana dapat diajukan sesuai
              ketentuan.
            </p>
          </button>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-900 text-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
          <div>
            Tahap Referensi:{' '}
            <strong className="text-white">
              {activeMilestone
                ? `Tahap ${activeMilestone.order}: ${activeMilestone.name} (${activeMilestone.weightPercentage}%)`
                : 'Alur Kontrak H0–H200'}
            </strong>
          </div>
          <div className="font-mono font-bold text-[#38BDF8]">
            Posisi Diagram: {currentCode} ({currentDay})
          </div>
        </div>
      </div>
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
  onActiveDisputeChange?: (hasActive: boolean) => void;
  onRecordActivityLog?: (action: string, moduleName: string, details: string) => void;
}

export const DisputeManagementView: React.FC<DisputeManagementViewProps> = ({
  db,
  currentUser,
  onActiveDisputeChange,
  onRecordActivityLog,
}) => {
  const [disputes, setDisputes] = useState<ConstructionDisputeRecord[]>([]);

  useEffect(() => {
    if (onActiveDisputeChange) {
      onActiveDisputeChange(disputes.some((d) => !d.isResolved));
    }
  }, [disputes, onActiveDisputeChange]);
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
    onRecordActivityLog?.(
      'SUBMIT_DISPUTE_H185',
      'Sengketa Konstruksi',
      `Mengajukan keberatan/sengketa (${newDispute.id}) pada ${newDispute.projectName} (${newDispute.stageName}): "${newDispute.title}".`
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
    onRecordActivityLog?.(
      'RESPOND_DISPUTE',
      'Sengketa Konstruksi',
      `Menambahkan tanggapan pada sengketa ${disputeId}: "${draft}".`
    );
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
    onRecordActivityLog?.(
      'RESOLVE_DISPUTE_H195',
      'Sengketa Konstruksi',
      `Menetapkan putusan sengketa ${disputeId}: ${proven ? 'Terbukti & Selesai Perbaikan (H190–H195)' : 'Tidak Terbukti & Buka Kunci Dana (H195)'}.`
    );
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
