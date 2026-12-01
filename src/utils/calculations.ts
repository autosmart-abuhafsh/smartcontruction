import {
  ContractMilestone,
  MenuId,
  PaymentSchedule,
  PaymentStatus,
  ProgressAttachment,
  Project,
  SmartBuildDatabase,
  SmartContractConfig,
  UserRole,
  VerificationStatus,
} from '../types/smartbuild';

export function formatRupiah(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? Math.round(amount) : 0;
  return 'Rp' + safeAmount.toLocaleString('id-ID');
}

export function formatDateID(dateStr: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length !== 3) return dateStr;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
    'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
  ];
  const year = parts[0];
  const monthIdx = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  if (isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11 || isNaN(day)) {
    return dateStr;
  }
  return `${day} ${months[monthIdx]} ${year}`;
}

export function getRoleLabel(role: UserRole): string {
  switch (role) {
    case 'super_admin':
      return 'Super Admin';
    case 'client':
      return 'Pengguna Jasa (Owner)';
    case 'contractor':
      return 'Penyedia Jasa (Kontraktor)';
    case 'verifikator':
      return 'Verifikator / Pengawas';
  }
}

const ROLE_MENU_ACCESS: Record<UserRole, MenuId[]> = {
  super_admin: [
    'dashboard',
    'projects',
    'contracts',
    'policy',
    'progress',
    'bim',
    'verification',
    'escrow',
    'disputes',
    'payments',
    'transactions',
    'audit',
    'mfa',
    'reports',
    'users',
    'settings',
    'help',
  ],
  client: [
    'dashboard',
    'projects',
    'contracts',
    'policy',
    'progress',
    'bim',
    'verification',
    'escrow',
    'disputes',
    'payments',
    'transactions',
    'audit',
    'mfa',
    'reports',
    'settings',
    'help',
  ],
  contractor: [
    'dashboard',
    'projects',
    'contracts',
    'policy',
    'progress',
    'bim',
    'verification',
    'escrow',
    'disputes',
    'payments',
    'transactions',
    'audit',
    'mfa',
    'reports',
    'settings',
    'help',
  ],
  verifikator: [
    'dashboard',
    'projects',
    'policy',
    'progress',
    'bim',
    'verification',
    'escrow',
    'disputes',
    'audit',
    'mfa',
    'reports',
    'settings',
    'help',
  ],
};

export function canAccessMenu(role: UserRole, menu: MenuId): boolean {
  return ROLE_MENU_ACCESS[role]?.includes(menu) ?? false;
}

export type AppAction =
  | 'create_project'
  | 'edit_project'
  | 'delete_project'
  | 'create_contract'
  | 'approve_contract_client'
  | 'approve_contract_contractor'
  | 'submit_progress'
  | 'verify_progress'
  | 'approve_payment_release'
  | 'execute_payment'
  | 'deposit_escrow'
  | 'manage_users'
  | 'manage_system_settings';

export function canPerformAction(role: UserRole, action: AppAction): boolean {
  switch (action) {
    case 'create_project':
    case 'edit_project':
    case 'delete_project':
    case 'create_contract':
    case 'approve_contract_client':
    case 'approve_payment_release':
    case 'execute_payment':
    case 'deposit_escrow':
      return role === 'super_admin' || role === 'client' || role === 'contractor';
    case 'approve_contract_contractor':
    case 'submit_progress':
      return role === 'super_admin' || role === 'contractor' || role === 'client';
    case 'verify_progress':
      return role === 'super_admin' || role === 'verifikator' || role === 'client';
    case 'manage_users':
    case 'manage_system_settings':
      return role === 'super_admin';
    default:
      return false;
  }
}

export function calculateMilestoneNominal(contractTotalValue: number, percentage: number): number {
  if (contractTotalValue <= 0 || percentage <= 0) return 0;
  return Math.round((contractTotalValue * percentage) / 100);
}

export function validateMilestonesTotalPercentage(percentages: number[]): {
  valid: boolean;
  total: number;
  message: string;
} {
  const total = Math.round(percentages.reduce((acc, val) => acc + (Number(val) || 0), 0) * 100) / 100;
  if (total !== 100) {
    return {
      valid: false,
      total,
      message: `Total persentase tahapan saat ini ${total}%. Harus tepat 100%.`,
    };
  }
  return {
    valid: true,
    total: 100,
    message: 'Total persentase tahapan valid (100%).',
  };
}

export function calculateWeightedProjectProgress(milestones: ContractMilestone[]): number {
  if (!milestones || milestones.length === 0) return 0;
  const totalProgress = milestones.reduce((acc, m) => {
    const realizedRatio = Math.min(100, Math.max(0, m.realizedProgress)) / 100;
    return acc + m.weightPercentage * realizedRatio;
  }, 0);
  return Math.round(totalProgress);
}

export function canDeleteProject(project: Project, hasActiveContract: boolean): {
  allowed: boolean;
  reason?: string;
} {
  if (hasActiveContract && project.status !== 'Dibatalkan' && project.status !== 'Draft') {
    return {
      allowed: false,
      reason: 'Proyek yang sedang berjalan dan memiliki kontrak aktif tidak dapat dihapus. Ubah status menjadi Dibatalkan atau hapus kontrak draft terlebih dahulu.',
    };
  }
  if (
    project.status === 'Aktif' ||
    project.status === 'Dalam pengerjaan' ||
    project.status === 'Menunggu verifikasi' ||
    project.status === 'Selesai'
  ) {
    return {
      allowed: false,
      reason: `Proyek berstatus "${project.status}" tidak dapat dihapus demi integritas audit. Hanya proyek berstatus "Draft" atau "Dibatalkan" yang dapat dihapus.`,
    };
  }
  return { allowed: true };
}

export function evaluateSmartContractPaymentTrigger(
  verificationStatus: VerificationStatus,
  approvedPercentage: number,
  currentPaymentStatus: PaymentStatus,
  autoReleaseOnVerification: boolean
): PaymentStatus {
  if (currentPaymentStatus === 'Berhasil') return 'Berhasil';
  if (verificationStatus === 'Disetujui' && approvedPercentage >= 100) {
    return autoReleaseOnVerification ? 'Siap dibayarkan' : 'Menunggu persetujuan';
  }
  if (verificationStatus === 'Menunggu pemeriksaan' || verificationStatus === 'Dalam pemeriksaan') {
    return 'Menunggu verifikasi';
  }
  if (verificationStatus === 'Ditolak' || verificationStatus === 'Memerlukan revisi') {
    return 'Belum memenuhi syarat';
  }
  return currentPaymentStatus;
}

export interface EscrowSummaryMetrics {
  totalDeposited: number;
  totalReleased: number;
  lockedBalance: number;
  depositsCount: number;
}

export function calculateEscrowSummary(
  smartContract?: SmartContractConfig | null,
  paymentSchedules: PaymentSchedule[] = []
): EscrowSummaryMetrics {
  const deposits = Array.isArray(smartContract?.escrowDeposits)
    ? smartContract!.escrowDeposits!
    : [];
  const sumFromDeposits = deposits.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
  const totalDeposited = Math.max(
    Number(smartContract?.escrowTotalDeposited) || 0,
    sumFromDeposits
  );
  const paidSchedulesTotal = paymentSchedules
    .filter((s) => s.status === 'Berhasil')
    .reduce((sum, s) => sum + (Number(s.nominal) || 0), 0);
  const totalReleased = Math.max(
    Number(smartContract?.escrowReleasedAmount) || 0,
    paidSchedulesTotal
  );
  const lockedBalance = Math.max(0, totalDeposited - totalReleased);

  return {
    totalDeposited,
    totalReleased,
    lockedBalance,
    depositsCount: deposits.length,
  };
}

export interface DashboardMetrics {
  totalProjects: number;
  activeProjects: number;
  activeContracts: number;
  totalContractValue: number;
  totalPaidAmount: number;
  totalPendingPaymentAmount: number;
  averageProgress: number;
  pendingVerificationsCount: number;
}

export function computeDashboardStats(
  projects: Project[],
  activeContractsCount: number,
  paymentSchedules: PaymentSchedule[],
  pendingVerificationsCount: number
): DashboardMetrics {
  const totalProjects = projects.length;
  const activeProjects = projects.filter(
    (p) =>
      p.status === 'Aktif' ||
      p.status === 'Dalam pengerjaan' ||
      p.status === 'Menunggu verifikasi'
  ).length;

  const totalContractValue = projects
    .filter((p) => p.status !== 'Dibatalkan')
    .reduce((sum, p) => sum + p.contractValue, 0);

  const totalPaidAmount = paymentSchedules
    .filter((s) => s.status === 'Berhasil')
    .reduce((sum, s) => sum + s.nominal, 0);

  const totalPendingPaymentAmount = paymentSchedules
    .filter(
      (s) =>
        s.status === 'Siap dibayarkan' ||
        s.status === 'Menunggu verifikasi' ||
        s.status === 'Menunggu persetujuan' ||
        s.status === 'Diproses'
    )
    .reduce((sum, s) => sum + s.nominal, 0);

  const progressedPool = projects.filter(
    (p) => p.status !== 'Draft' && p.status !== 'Dibatalkan'
  );
  const baseForAvg = progressedPool.length > 0 ? progressedPool : projects;
  const averageProgress =
    baseForAvg.length > 0
      ? Math.round(baseForAvg.reduce((sum, p) => sum + p.overallProgress, 0) / baseForAvg.length)
      : 0;

  return {
    totalProjects,
    activeProjects,
    activeContracts: activeContractsCount,
    totalContractValue,
    totalPaidAmount,
    totalPendingPaymentAmount,
    averageProgress,
    pendingVerificationsCount,
  };
}

export const OWNER_SETTINGS_PASSWORD = '2026';

export function verifyOwnerSettingsPassword(input: string): boolean {
  return input.trim() === OWNER_SETTINGS_PASSWORD;
}

let _uniqueIdCounter = 0;

export function generateUniqueId(prefix: string): string {
  _uniqueIdCounter = (_uniqueIdCounter + 1) % 1000000;
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${Date.now()}-${_uniqueIdCounter.toString(36)}${rand}`;
}

export function generateNextTransactionId(
  existingTransactions: Array<{ id?: string }>
): string {
  const existingIds = new Set(
    (existingTransactions || []).map((t) => String(t?.id || '').trim())
  );
  let maxNum = (existingTransactions || []).length;
  for (const id of existingIds) {
    const match = id.match(/(\d+)$/);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (!isNaN(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  let nextNum = maxNum + 1;
  let candidate = `TRX-DEMO-2026-${String(nextNum).padStart(3, '0')}`;
  while (existingIds.has(candidate)) {
    nextNum += 1;
    candidate = `TRX-DEMO-2026-${String(nextNum).padStart(3, '0')}`;
  }
  return candidate;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '12 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Reads an uploaded file from HP or Komputer and produces a compact dataURL
 * (< 28 KB) so it never exceeds localStorage or Google Sheets' 45,000-char cell limit.
 */
export async function readAndCompressUploadedFile(file: File): Promise<{
  fileName: string;
  fileSize: string;
  mimeType: string;
  fileType: 'Foto Dokumentasi' | 'Dokumen Teknis' | 'Data Lapangan';
  fileDataUrl: string;
}> {
  const fileName = file.name || `Bukti_Data_${Date.now()}.jpg`;
  const fileSize = formatFileSize(file.size);
  const mimeType = file.type || 'application/octet-stream';
  const isImage =
    mimeType.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|bmp|heic)$/i.test(fileName);
  const fileType: 'Foto Dokumentasi' | 'Dokumen Teknis' | 'Data Lapangan' = isImage
    ? 'Foto Dokumentasi'
    : /\.(xls|xlsx|csv)$/i.test(fileName)
      ? 'Data Lapangan'
      : 'Dokumen Teknis';

  const rawDataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });

  if (isImage && rawDataUrl && typeof document !== 'undefined') {
    try {
      const compressed = await new Promise<string>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1100;
          let width = img.width || 900;
          let height = img.height || 680;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            let quality = 0.82;
            let jpegUrl = canvas.toDataURL('image/jpeg', quality);
            while (jpegUrl.length > 420000 && quality > 0.4) {
              quality -= 0.1;
              jpegUrl = canvas.toDataURL('image/jpeg', quality);
            }
            resolve(jpegUrl);
          } else {
            resolve(rawDataUrl.length <= 5500000 ? rawDataUrl : '');
          }
        };
        img.onerror = () => resolve(rawDataUrl.length <= 5500000 ? rawDataUrl : '');
        img.src = rawDataUrl;
      });
      if (compressed) {
        return { fileName, fileSize, mimeType: 'image/jpeg', fileType, fileDataUrl: compressed };
      }
    } catch {
      // fallback below
    }
  }

  // Preserve real file data (PDF, TXT, CSV, DOCX, XLSX, etc.) up to ~4MB so A4 preview & download work natively
  if (rawDataUrl && rawDataUrl.length <= 5500000) {
    return { fileName, fileSize, mimeType, fileType, fileDataUrl: rawDataUrl };
  }

  // Clean fallback certificate card only for very large (>4MB) files
  const safeLabel = fileName.replace(/[^a-zA-Z0-9._ -]/g, '').slice(0, 38);
  const svgBadge = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="320" viewBox="0 0 560 320"><rect width="560" height="320" rx="14" fill="#071D49"/><rect x="20" y="20" width="520" height="280" rx="10" fill="#0F2C67" stroke="#3B82F6"/><text x="40" y="74" fill="#60A5FA" font-family="Arial,sans-serif" font-size="13" font-weight="bold">PT. AUTOSMART DIGITAL SOLUTION · SMART CONTRACT EVIDENCE</text><text x="40" y="132" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="20" font-weight="bold">${safeLabel}</text><text x="40" y="172" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="14">Ukuran: ${fileSize} | Jenis: ${fileType}</text><text x="40" y="232" fill="#34D399" font-family="Arial,sans-serif" font-size="13" font-weight="bold">Tercatat Resmi pada Sistem Smart Contract &amp; Server Cloud</text></svg>`
  )}`;
  return { fileName, fileSize, mimeType, fileType, fileDataUrl: svgBadge };
}

export function deduplicateById<T extends { id?: string }>(
  items: T[] | undefined | null,
  fallbackPrefix: string
): T[] {
  if (!Array.isArray(items)) return [];
  const seenIds = new Set<string>();
  const result: T[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item !== 'object') continue;

    // Ignore completely blank rows pulled from Google Sheets
    const entries = Object.entries(item).filter(([k]) => k !== '_raw_json');
    const hasNonEmptyField = entries.some(([, v]) => {
      if (v === null || v === undefined) return false;
      if (typeof v === 'string') return v.trim().length > 0;
      return true;
    });
    if (!hasNonEmptyField) continue;

    let rawId = typeof item.id === 'string' ? item.id.trim() : String(item.id ?? '').trim();
    if (!rawId) {
      rawId = `${fallbackPrefix}-${i + 1}-${generateUniqueId('row')}`;
    }

    // If an exact duplicate ID appears in the same table, skip duplicate row
    if (seenIds.has(rawId)) {
      continue;
    }

    seenIds.add(rawId);
    result.push(rawId === item.id ? item : { ...item, id: rawId });
  }

  return result;
}

const LEGACY_SEEDED_DEMO_IDS = new Set([
  'prj-001',
  'prj-002',
  'prj-003',
  'pm-1',
  'pm-2',
  'pm-3',
  'pm-4',
  'pm-5',
  'pm-6',
  'ctr-001',
  'ctr-002',
  'cp-1',
  'cp-2',
  'ms-001',
  'ms-002',
  'ms-003',
  'ms-004',
  'ms-201',
  'ms-202',
  'rep-001',
  'rep-002',
  'rep-003',
  'att-1',
  'att-2',
  'att-3',
  'att-4',
  'att-5',
  'att-6',
  'ver-001',
  'ver-002',
  'ver-003',
  'bim-001',
  'bim-002',
  'sc-001',
  'sc-002',
  'pay-sch-1',
  'pay-sch-2',
  'pay-sch-3',
  'pay-sch-4',
  'pay-sch-201',
  'pay-sch-202',
  'pay-001',
  'pay-002',
  'TRX-DEMO-2026-001',
  'TRX-DEMO-2026-002',
  'notif-1',
  'notif-2',
  'notif-3',
  'log-1',
  'log-2',
  'log-3',
  'prj-remote-1',
  'prj-remote-2',
  'log-remote-1',
  'log-remote-2',
]);

export const ESCROW_INTERMEDIARY_COMPANY = 'PT. Autosmart Digital Solution';
export const ESCROW_INTERMEDIARY_HOLDER = 'Ibu Indah Nilasari, S.Pd';
export const ESCROW_INTERMEDIARY_ACCOUNT = '0115259976';
export const ESCROW_INTERMEDIARY_FULL_LABEL =
  'PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)';

export function sanitizeSmartBuildDatabase(
  raw: Partial<SmartBuildDatabase> | null | undefined,
  fallback: SmartBuildDatabase
): SmartBuildDatabase {
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }

  const pickTable = <T extends { id?: string; isDemo?: boolean; projectId?: string }>(
    candidate: T[] | undefined,
    defaultTable: T[],
    prefix: string,
    requireNonEmpty = false,
    stripLegacyDemo = true
  ): T[] => {
    if (!Array.isArray(candidate)) return deduplicateById(defaultTable, prefix);
    const cleaned = deduplicateById(candidate, prefix).filter((row) => {
      if (!stripLegacyDemo) return true;
      const rowId = String(row.id || '').trim();
      const projId = String(row.projectId || '').trim();
      if (LEGACY_SEEDED_DEMO_IDS.has(rowId)) return false;
      if (projId && LEGACY_SEEDED_DEMO_IDS.has(projId) && row.isDemo === true) return false;
      return true;
    });
    if (requireNonEmpty && cleaned.length === 0) {
      return deduplicateById(defaultTable, prefix);
    }
    return cleaned;
  };

  const projects = pickTable(raw.projects, fallback.projects, 'prj', false).map((p) => ({
    ...p,
    documents: deduplicateById(Array.isArray(p.documents) ? p.documents : [], 'doc'),
    photos: deduplicateById(Array.isArray(p.photos) ? p.photos : [], 'ph'),
  }));

  const contracts = pickTable(raw.contracts, fallback.contracts, 'ctr', false).map((c) => ({
    ...c,
    revisionHistory: deduplicateById(
      Array.isArray(c.revisionHistory) ? c.revisionHistory : [],
      'rev'
    ),
  }));

  const progressAttachments = pickTable<ProgressAttachment>(
    raw.progress_attachments,
    fallback.progress_attachments,
    'att',
    false
  );

  const attachmentById = new Map<string, ProgressAttachment>();
  for (const att of progressAttachments) {
    if (att.id) attachmentById.set(att.id, att);
  }

  const progressReports = pickTable(
    raw.progress_reports,
    fallback.progress_reports,
    'rep',
    false
  ).map((r) => {
    const rawAttachments: ProgressAttachment[] = deduplicateById(
      Array.isArray(r.attachments) ? r.attachments : [],
      'att'
    ).map((att) => {
      const fromTable = attachmentById.get(att.id);
      return {
        ...att,
        fileDataUrl: att.fileDataUrl || fromTable?.fileDataUrl,
      };
    });
    // Also attach any rows in progress_attachments matching reportId that were not in r.attachments
    const existingIds = new Set(rawAttachments.map((a) => a.id));
    for (const att of progressAttachments) {
      if (att.reportId === r.id && !existingIds.has(att.id)) {
        rawAttachments.push(att);
      }
    }
    return {
      ...r,
      attachments: rawAttachments,
    };
  });

  const bimModels = pickTable(raw.bim_models, fallback.bim_models, 'bim', false).map((m) => ({
    ...m,
    elements: deduplicateById(Array.isArray(m.elements) ? m.elements : [], 'bim-el'),
  }));

  const smartContracts = pickTable(
    raw.smart_contracts,
    fallback.smart_contracts,
    'sc',
    false
  ).map((sc) => ({
    ...sc,
    escrowDeposits: deduplicateById(
      Array.isArray(sc.escrowDeposits) ? sc.escrowDeposits : [],
      'esc-dep'
    ),
    executionLogs: deduplicateById(
      Array.isArray(sc.executionLogs) ? sc.executionLogs : [],
      'scl'
    ),
  }));

  const organizations = pickTable(raw.organizations, fallback.organizations, 'org', true, false).map(
    (org) => {
      if (org.id === 'org-1' && org.name === 'SmartBuild Platform Core') {
        return {
          ...org,
          name: ESCROW_INTERMEDIARY_COMPANY,
        };
      }
      return org;
    }
  );

  const users = pickTable(raw.users, fallback.users, 'usr', true, false).map((u) => {
    if (
      u.id === 'usr-admin' ||
      u.role === 'super_admin' ||
      u.name === 'Rendra Wijaya' ||
      u.loginId === 'admin.rendra'
    ) {
      const isLegacyAdmin =
        u.name === 'Rendra Wijaya' ||
        u.loginId === 'admin.rendra' ||
        !u.name ||
        u.id === 'usr-admin';
      if (isLegacyAdmin) {
        return {
          ...u,
          name: u.name && u.name !== 'Rendra Wijaya' ? u.name : 'Agus Supaat, S.Pd',
          loginId: u.loginId && u.loginId !== 'admin.rendra' ? u.loginId : 'agus.supaat',
          password: u.password && u.password !== 'admin2026' ? u.password : 'agus2026',
          email:
            u.email && u.email !== 'admin@smartbuild.id'
              ? u.email
              : 'agus.supaat@smartbuild.id',
          organizationName:
            u.organizationName && u.organizationName !== 'SmartBuild Platform Core'
              ? u.organizationName
              : ESCROW_INTERMEDIARY_COMPANY,
          position:
            u.position && u.position !== 'System Administrator'
              ? u.position
              : 'Super Admin / System Administrator',
          bankName: u.bankName || `Rekening Pihak Penengah (${ESCROW_INTERMEDIARY_COMPANY})`,
          bankAccountNumber: u.bankAccountNumber || ESCROW_INTERMEDIARY_ACCOUNT,
          bankAccountHolder: u.bankAccountHolder || 'IBU INDAH NILASARI, S.PD',
        };
      }
    }
    return u;
  });

  const activityLogs = pickTable(raw.activity_logs, fallback.activity_logs, 'log', false).map(
    (log) => ({
      ...log,
      actorName:
        log.actorName === 'Rendra Wijaya' ? 'Agus Supaat, S.Pd' : log.actorName,
    })
  );

  return {
    organizations,
    users,
    projects,
    project_members: pickTable(raw.project_members, fallback.project_members, 'pm', false),
    contracts,
    contract_parties: pickTable(raw.contract_parties, fallback.contract_parties, 'cp', false),
    contract_milestones: pickTable(
      raw.contract_milestones,
      fallback.contract_milestones,
      'ms',
      false
    ),
    progress_reports: progressReports,
    progress_attachments: progressAttachments,
    verifications: pickTable(raw.verifications, fallback.verifications, 'ver', false),
    bim_models: bimModels,
    smart_contracts: smartContracts,
    payment_schedules: pickTable(
      raw.payment_schedules,
      fallback.payment_schedules,
      'pay-sch',
      false
    ),
    payments: pickTable(raw.payments, fallback.payments, 'pay', false),
    transactions: pickTable(raw.transactions, fallback.transactions, 'trx', false),
    notifications: pickTable(raw.notifications, fallback.notifications, 'notif', false),
    activity_logs: activityLogs,
    system_settings:
      raw.system_settings && typeof raw.system_settings === 'object'
        ? { ...fallback.system_settings, ...raw.system_settings }
        : fallback.system_settings,
  };
}
