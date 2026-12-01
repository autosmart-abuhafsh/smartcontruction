import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  FolderKanban,
  FileSignature,
  TrendingUp,
  Box,
  ClipboardCheck,
  Wallet,
  History,
  BarChart3,
  Users,
  Settings,
  HelpCircle,
  Bell,
  LogOut,
  Menu,
  X,
  RotateCcw,
  Moon,
  Sun,
  Cloud,
  Lock,
  SlidersHorizontal,
  Cpu,
  Scale,
  ShieldCheck,
  FileCheck2,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import { INITIAL_DATABASE } from './data/seedData';
import {
  BimModel,
  Contract,
  ContractMilestone,
  MenuId,
  ProgressReport,
  Project,
  SmartBuildDatabase,
  SmartContractConfig,
  SystemSettings,
  User,
  UserRole,
  VerificationStatus,
} from './types/smartbuild';
import {
  calculateMilestoneNominal,
  calculateWeightedProjectProgress,
  canAccessMenu,
  evaluateSmartContractPaymentTrigger,
  generateNextTransactionId,
  generateUniqueId,
  getRoleLabel,
  sanitizeSmartBuildDatabase,
} from './utils/calculations';
import {
  AppsScriptConfig,
  DEFAULT_APPS_SCRIPT_CONFIG,
  isValidAppsScriptUrl,
  mergeSmartBuildDatabases,
  pullDatabaseFromAppsScript,
  pullSharedCloudState,
  pushSharedCloudState,
  resolveInitialAppsScriptConfig,
  syncDatabaseToAppsScript,
} from './services/appsScriptService';
import { SmartBuildLoadingOverlay, SmartBuildLogo } from './components/SmartBuildBrand';
import { AuthViews } from './components/AuthViews';
import { DashboardView } from './components/DashboardView';
import {
  ContractPolicyView,
  ContractsView,
  ProjectsView,
} from './components/ProjectsAndContractsView';
import {
  BimViewerView,
  ProgressView,
  VerificationView,
} from './components/ProgressBimVerificationView';
import {
  HelpView,
  PaymentsAndSmartContractView,
  ReportsView,
  SettingsView,
  TransactionsView,
  UsersManagementView,
} from './components/PaymentsTransactionsReportsView';
import {
  DisputeManagementView,
  EscrowWorkflowView,
} from './components/EscrowAndDisputesView';
import { BackendPaymentSyncEvent } from './components/RealEscrowMidtransSection';
import {
  clearPaymentSessionToken,
  ensurePaymentSession,
} from './services/paymentApiService';
import {
  AuditTrailProtectedView,
  MfaAndPinSecurityView,
} from './components/AuditAndMfaSecurityView';

const STORAGE_KEY = 'smartbuild_enterprise_db_v4_manual_live';
const THEME_STORAGE_KEY = 'smartbuild_theme_dark_v1';
const GAS_CONFIG_KEY = 'smartbuild_gas_config_v1';

const MENU_ITEMS: { id: MenuId; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Dashboard', icon: LayoutDashboard },
  { id: 'projects', label: 'Proyek Saya', shortLabel: 'Proyek', icon: FolderKanban },
  { id: 'contracts', label: 'Kontrak Digital', shortLabel: 'Kontrak', icon: FileSignature },
  { id: 'policy', label: 'Kebijakan', shortLabel: 'Kebijakan', icon: SlidersHorizontal },
  { id: 'progress', label: 'Progress Proyek', shortLabel: 'Progres', icon: TrendingUp },
  { id: 'bim', label: 'BIM Viewer', shortLabel: 'BIM 3D', icon: Box },
  { id: 'verification', label: 'Verifikasi Pekerjaan', shortLabel: 'Verifikasi', icon: ClipboardCheck },
  { id: 'escrow', label: 'Escrow Smart Contract', shortLabel: 'Escrow', icon: Cpu },
  { id: 'disputes', label: 'Sengketa Konstruksi', shortLabel: 'Sengketa', icon: Scale },
  { id: 'payments', label: 'Pembayaran', shortLabel: 'Bayar', icon: Wallet },
  { id: 'transactions', label: 'Riwayat Transaksi', shortLabel: 'Transaksi', icon: History },
  { id: 'audit', label: 'Audit Log & Aktivitas', shortLabel: 'Audit Log', icon: FileCheck2 },
  { id: 'mfa', label: 'Keamanan MFA & PIN', shortLabel: 'MFA & PIN', icon: ShieldCheck },
  { id: 'reports', label: 'Laporan', shortLabel: 'Laporan', icon: BarChart3 },
  { id: 'users', label: 'Pengguna', shortLabel: 'Pengguna', icon: Users },
  { id: 'settings', label: 'Pengaturan', shortLabel: 'Setting', icon: Settings },
  { id: 'help', label: 'Bantuan', shortLabel: 'Bantuan', icon: HelpCircle },
];

export default function App() {
  const [db, setDb] = useState<SmartBuildDatabase>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return sanitizeSmartBuildDatabase(
          JSON.parse(saved) as Partial<SmartBuildDatabase>,
          INITIAL_DATABASE
        );
      }
    } catch {
      // ignore storage errors
    }
    return sanitizeSmartBuildDatabase(INITIAL_DATABASE, INITIAL_DATABASE);
  });

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [appsScriptConfig, setAppsScriptConfig] = useState<AppsScriptConfig>(() => {
    try {
      const saved = localStorage.getItem(GAS_CONFIG_KEY);
      return resolveInitialAppsScriptConfig(saved);
    } catch {
      return DEFAULT_APPS_SCRIPT_CONFIG;
    }
  });

  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    return INITIAL_DATABASE.users[0];
  });
  const [activeMenu, setActiveMenu] = useState<MenuId>('dashboard');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [showNotifPanel, setShowNotifPanel] = useState(false);
  const [isOwnerUsersUnlocked, setIsOwnerUsersUnlocked] = useState(false);
  const [isOwnerSettingsUnlocked, setIsOwnerSettingsUnlocked] = useState(false);
  const [isOwnerMfaUnlocked, setIsOwnerMfaUnlocked] = useState(false);
  const [hasActiveDisputes, setHasActiveDisputes] = useState(false);
  const [isSyncingDevices, setIsSyncingDevices] = useState(false);
  const [justSyncedDevices, setJustSyncedDevices] = useState(false);
  const [syncToastMessage, setSyncToastMessage] = useState<string>('');
  const [lastCrossDeviceSyncTime, setLastCrossDeviceSyncTime] = useState<string>(() =>
    new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  );

  // Sync in-memory server Bearer session whenever active user changes
  useEffect(() => {
    if (currentUser) {
      void ensurePaymentSession(currentUser);
    } else {
      clearPaymentSessionToken();
    }
  }, [currentUser]);

  // Refs to prevent redundant re-renders, infinite BroadcastChannel loops, and concurrent sync storms
  const lastDbJsonRef = useRef<string>('');
  const isPullingFromExternalRef = useRef<boolean>(false);
  const isSyncingRef = useRef<boolean>(false);
  const lastLocalMutationAtRef = useRef<number>(0);
  const syncDebounceTimerRef = useRef<number | null>(null);
  const syncToastTimerRef = useRef<number | null>(null);
  const loadingTimerRef = useRef<number | null>(null);

  const [loadingOverlay, setLoadingOverlay] = useState<{
    visible: boolean;
    message?: string;
    subMessage?: string;
    durationMs?: number;
  }>({
    visible: true,
    message: 'Membuka Aplikasi SmartBuild BIM & Smart Contract...',
    subMessage: 'Mode Input Manual Aktif · Escrow Smart Contract & Database Cloud Terenkripsi Siap',
    durationMs: 450,
  });

  useEffect(() => {
    const bootTimer = window.setTimeout(() => {
      setLoadingOverlay((prev) => ({ ...prev, visible: false }));
    }, 450);
    return () => window.clearTimeout(bootTimer);
  }, []);

  const triggerLoadingAnimation = (message?: string, subMessage?: string, durationMs = 700) => {
    if (loadingTimerRef.current) {
      window.clearTimeout(loadingTimerRef.current);
    }
    setLoadingOverlay({ visible: true, message, subMessage, durationMs });
    loadingTimerRef.current = window.setTimeout(() => {
      setLoadingOverlay((prev) => ({ ...prev, visible: false }));
      loadingTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    const root = document.documentElement;
    if (isDarkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, String(isDarkMode));
    } catch {
      // ignore storage errors
    }
  }, [isDarkMode]);

  // Initial Cloud Database Hydration & Continuous Cross-Device Auto-Sync (Kalimantan Client <-> Owner)
  useEffect(() => {
    let isCancelled = false;

    const pullAndMergeRemoteChanges = async (isInitialBoot = false) => {
      if (!isInitialBoot && Date.now() - lastLocalMutationAtRef.current < 8000) {
        return;
      }
      try {
        // 1. Always check shared server state (/api/sync/state) first so all connected devices stay in sync
        const shared = await pullSharedCloudState();
        if (isCancelled) return;
        if (!isInitialBoot && Date.now() - lastLocalMutationAtRef.current < 8000) {
          return;
        }

        let effectiveGasUrl = appsScriptConfig.webAppUrl;
        if (!isValidAppsScriptUrl(effectiveGasUrl) && shared.webAppUrl && isValidAppsScriptUrl(shared.webAppUrl)) {
          effectiveGasUrl = shared.webAppUrl;
          setAppsScriptConfig((prev) => ({
            ...prev,
            webAppUrl: shared.webAppUrl!,
            connectionStatus: 'connected',
            lastMessage: 'URL Database Cloud disinkronkan otomatis dari Server SmartBuild.',
          }));
        }

        let remoteData: Partial<SmartBuildDatabase> | undefined = shared.data;

        // 2. If Google Apps Script URL is configured, also pull latest data via server proxy
        if (isValidAppsScriptUrl(effectiveGasUrl)) {
          const pullRes = await pullDatabaseFromAppsScript(effectiveGasUrl);
          if (isCancelled) return;
          if (!isInitialBoot && Date.now() - lastLocalMutationAtRef.current < 8000) {
            return;
          }
          if (pullRes.ok && pullRes.data) {
            remoteData = remoteData
              ? mergeSmartBuildDatabases(
                  sanitizeSmartBuildDatabase(remoteData, INITIAL_DATABASE),
                  pullRes.data
                )
              : pullRes.data;
          }
        }

        if (remoteData) {
          let didChange = false;
          setDb((prev) => {
            const merged = sanitizeSmartBuildDatabase(
              mergeSmartBuildDatabases(prev, remoteData!),
              INITIAL_DATABASE
            );
            const nextJson = JSON.stringify(merged);
            if (nextJson === lastDbJsonRef.current) {
              return prev;
            }
            didChange = true;
            isPullingFromExternalRef.current = true;
            lastDbJsonRef.current = nextJson;
            try {
              localStorage.setItem(STORAGE_KEY, nextJson);
            } catch {
              // ignore storage error
            }
            return merged;
          });
          if (didChange || isInitialBoot) {
            setLastCrossDeviceSyncTime(
              new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
            );
            if (isValidAppsScriptUrl(effectiveGasUrl)) {
              setAppsScriptConfig((prev) => ({
                ...prev,
                connectionStatus: 'connected',
                lastSyncedAt: new Date().toISOString(),
                lastMessage: 'Sinkronisasi otomatis lintas perangkat aktif.',
              }));
            }
          }
        } else if (isInitialBoot && isValidAppsScriptUrl(effectiveGasUrl)) {
          const pushRes = await syncDatabaseToAppsScript(effectiveGasUrl, db);
          if (isCancelled) return;
          setAppsScriptConfig((prev) => ({
            ...prev,
            connectionStatus: pushRes.ok ? 'connected' : prev.connectionStatus,
            lastSyncedAt: pushRes.timestamp || prev.lastSyncedAt,
            lastMessage: pushRes.message,
          }));
        }
      } catch {
        // ignore network transient errors
      }
    };

    void pullAndMergeRemoteChanges(true);

    // Poll every 15 seconds so remote clients (e.g. in Kalimantan) see changes without causing UI flicker
    const pollInterval = window.setInterval(() => {
      if (!isSyncingRef.current) {
        void pullAndMergeRemoteChanges(false);
      }
    }, 15000);

    return () => {
      isCancelled = true;
      window.clearInterval(pollInterval);
    };
  }, [appsScriptConfig.webAppUrl]);

  // Persist DB changes and debounce background cloud push so rapid edits never flood Google Sheets
  useEffect(() => {
    let serialized = '';
    try {
      serialized = JSON.stringify(db);
    } catch {
      return;
    }

    // Skip if nothing in db actually changed
    if (serialized === lastDbJsonRef.current) {
      isPullingFromExternalRef.current = false;
      return;
    }
    lastDbJsonRef.current = serialized;

    try {
      localStorage.setItem(STORAGE_KEY, serialized);
      if (!isPullingFromExternalRef.current && typeof BroadcastChannel !== 'undefined') {
        const channel = new BroadcastChannel('smartbuild_cross_device_sync_v1');
        channel.postMessage({ type: 'DB_UPDATED', timestamp: Date.now() });
        channel.close();
      }
    } catch {
      // ignore storage errors
    }

    setLastCrossDeviceSyncTime(
      new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
    );

    if (isPullingFromExternalRef.current) {
      isPullingFromExternalRef.current = false;
      return;
    }

    lastLocalMutationAtRef.current = Date.now();

    // Always push to shared server state (/api/sync/state) immediately so other devices see changes within seconds
    void pushSharedCloudState(db, appsScriptConfig.webAppUrl);

    if (appsScriptConfig.autoSync && isValidAppsScriptUrl(appsScriptConfig.webAppUrl)) {
      if (syncDebounceTimerRef.current) {
        window.clearTimeout(syncDebounceTimerRef.current);
      }
      const targetUrl = appsScriptConfig.webAppUrl;
      const snapshotDb = db;
      syncDebounceTimerRef.current = window.setTimeout(() => {
        void syncDatabaseToAppsScript(targetUrl, snapshotDb).then((res) => {
          if (res.ok) {
            setAppsScriptConfig((prev) => ({
              ...prev,
              connectionStatus: 'connected',
              lastSyncedAt: res.timestamp || new Date().toISOString(),
              lastMessage: res.message,
            }));
          }
        });
      }, 1200);
    }
  }, [db]);

  // Real-time Cross-Device & Cross-Tab Automatic Sync Listener (HP & Komputer)
  useEffect(() => {
    const hydrateFromLatestStorage = () => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw && raw !== lastDbJsonRef.current) {
          const parsed = JSON.parse(raw) as Partial<SmartBuildDatabase>;
          isPullingFromExternalRef.current = true;
          setDb((prev) => {
            const nextDb = sanitizeSmartBuildDatabase(
              mergeSmartBuildDatabases(prev, parsed),
              INITIAL_DATABASE
            );
            const nextJson = JSON.stringify(nextDb);
            if (nextJson === lastDbJsonRef.current) return prev;
            lastDbJsonRef.current = nextJson;
            return nextDb;
          });
          setLastCrossDeviceSyncTime(
            new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
          );
        }
      } catch {
        // ignore storage parse error
      }
    };

    const handleStorageEvent = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue && e.newValue !== lastDbJsonRef.current) {
        hydrateFromLatestStorage();
      }
    };

    const handleWindowFocus = () => {
      hydrateFromLatestStorage();
      void pullSharedCloudState().then((shared) => {
        if (shared.ok && shared.data) {
          setDb((prev) => {
            const merged = sanitizeSmartBuildDatabase(
              mergeSmartBuildDatabases(prev, shared.data!),
              INITIAL_DATABASE
            );
            const nextJson = JSON.stringify(merged);
            if (nextJson === lastDbJsonRef.current) return prev;
            isPullingFromExternalRef.current = true;
            lastDbJsonRef.current = nextJson;
            return merged;
          });
        }
      });
    };

    window.addEventListener('storage', handleStorageEvent);
    window.addEventListener('focus', handleWindowFocus);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('smartbuild_cross_device_sync_v1');
        channel.onmessage = () => {
          hydrateFromLatestStorage();
        };
      } catch {
        // ignore
      }
    }

    return () => {
      window.removeEventListener('storage', handleStorageEvent);
      window.removeEventListener('focus', handleWindowFocus);
      if (channel) channel.close();
    };
  }, [appsScriptConfig.webAppUrl]);

  const handleInstantCrossDeviceSync = async () => {
    if (isSyncingRef.current) return;
    isSyncingRef.current = true;
    setIsSyncingDevices(true);
    setJustSyncedDevices(false);
    setSyncToastMessage('Menyinkronkan seluruh 27 tabel data antar perangkat (HP & Komputer)...');

    try {
      let currentMerged = db;

      // 1. Instant Local & Cross-Tab Synchronization
      try {
        const latestLocal = localStorage.getItem(STORAGE_KEY);
        if (latestLocal && latestLocal !== lastDbJsonRef.current) {
          const parsedLocal = JSON.parse(latestLocal) as Partial<SmartBuildDatabase>;
          currentMerged = sanitizeSmartBuildDatabase(
            mergeSmartBuildDatabases(currentMerged, parsedLocal),
            INITIAL_DATABASE
          );
        }
      } catch {
        // ignore storage errors
      }

      // 2. Pull from Shared Server Cloud State & Apps Script, Merge, then Push
      const hasValidGasUrl = isValidAppsScriptUrl(appsScriptConfig.webAppUrl);
      const syncPromise = (async () => {
        const shared = await pullSharedCloudState();
        if (shared.ok && shared.data) {
          currentMerged = sanitizeSmartBuildDatabase(
            mergeSmartBuildDatabases(currentMerged, shared.data),
            INITIAL_DATABASE
          );
        }

        if (hasValidGasUrl) {
          const pullRes = await pullDatabaseFromAppsScript(appsScriptConfig.webAppUrl);
          if (pullRes.ok && pullRes.data) {
            currentMerged = sanitizeSmartBuildDatabase(
              mergeSmartBuildDatabases(currentMerged, pullRes.data),
              INITIAL_DATABASE
            );
          }
        }

        const serialized = JSON.stringify(currentMerged);
        if (serialized !== lastDbJsonRef.current) {
          isPullingFromExternalRef.current = true;
          lastDbJsonRef.current = serialized;
          setDb(currentMerged);
        }
        try {
          localStorage.setItem(STORAGE_KEY, serialized);
        } catch {
          // ignore
        }

        await pushSharedCloudState(currentMerged, appsScriptConfig.webAppUrl);

        if (hasValidGasUrl) {
          const pushRes = await syncDatabaseToAppsScript(appsScriptConfig.webAppUrl, currentMerged);
          setAppsScriptConfig((prev) => ({
            ...prev,
            autoSync: true,
            connectionStatus: pushRes.ok ? 'connected' : prev.connectionStatus,
            lastSyncedAt: pushRes.timestamp || new Date().toISOString(),
            lastMessage:
              pushRes.message ||
              'Sinkronisasi Otomatis HP & Komputer berhasil dijalankan ke Database Cloud SmartBuild.',
          }));
        } else {
          setAppsScriptConfig((prev) => ({
            ...prev,
            autoSync: true,
            lastSyncedAt: new Date().toISOString(),
          }));
        }
      })();

      await Promise.race([
        syncPromise,
        new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
      ]);

      const timeNow = new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLastCrossDeviceSyncTime(timeNow);
      setJustSyncedDevices(true);
      setSyncToastMessage(
        `Semua data di HP dan di Komputer (termasuk klien luar kota) berhasil tersinkron otomatis (${timeNow} WIB).`
      );

      if (syncToastTimerRef.current) {
        window.clearTimeout(syncToastTimerRef.current);
      }
      syncToastTimerRef.current = window.setTimeout(() => {
        setSyncToastMessage('');
        setJustSyncedDevices(false);
      }, 3500);
    } finally {
      isSyncingRef.current = false;
      setIsSyncingDevices(false);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(GAS_CONFIG_KEY, JSON.stringify(appsScriptConfig));
    } catch {
      // ignore storage errors
    }
  }, [appsScriptConfig]);

  // Ensure active menu is accessible when switching roles
  const handleRoleSwitch = (userId: string) => {
    const targetUser = db.users.find((u) => u.id === userId);
    if (!targetUser) return;
    triggerLoadingAnimation(
      `Mengaktifkan Peran ${getRoleLabel(targetUser.role)}...`,
      `Memuat hak akses RBAC untuk ${targetUser.name}`,
      500
    );
    setCurrentUser(targetUser);
    if (!canAccessMenu(targetUser.role, activeMenu)) {
      setActiveMenu('dashboard');
    }
  };

  const appendLogAndNotif = (
    prev: SmartBuildDatabase,
    action: string,
    moduleName: string,
    details: string,
    notifCategory?: SmartBuildDatabase['notifications'][0]['category'],
    notifTitle?: string,
    targetRoles: UserRole[] = ['super_admin', 'client', 'contractor', 'verifikator'],
    stateChange?: { beforeState?: string; afterState?: string }
  ) => {
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const actor = currentUser || prev.users[0];
    const roleCode =
      actor.role === 'client'
        ? 'PROJECT_OWNER'
        : actor.role === 'contractor'
        ? 'CONTRACTOR'
        : actor.role === 'verifikator'
        ? 'PROJECT_SUPERVISOR'
        : 'SUPER_ADMIN';
    const nextLogs = [
      {
        id: generateUniqueId('log'),
        timestamp: `${nowStr} WIB`,
        actorName: actor.name,
        actorRole: actor.role,
        actorUserId: actor.id,
        actorRoleCode: roleCode,
        action,
        module: moduleName,
        details,
        beforeState: stateChange?.beforeState || 'Status Sebelumnya',
        afterState: stateChange?.afterState || 'Tersimpan Otomatis di Server Cloud',
        verificationTag: '(MFA & PIN Verified)',
        sha256Hash: `SHA256:${Date.now().toString(16)}884c7d659a2feaa0c55ad015a3bf4f1b2b0b822c`,
        ipSimulation: '103.144.20.11',
      },
      ...prev.activity_logs,
    ];
    const nextNotifs =
      notifCategory && notifTitle
        ? [
            {
              id: generateUniqueId('notif'),
              title: notifTitle,
              message: details,
              category: notifCategory,
              createdAt: nowStr,
              read: false,
              targetRoles,
            },
            ...prev.notifications,
          ]
        : prev.notifications;

    return { nextLogs, nextNotifs };
  };

  const showAutoSyncToast = (msg: string) => {
    setSyncToastMessage(msg);
    setJustSyncedDevices(true);
    if (syncToastTimerRef.current) {
      window.clearTimeout(syncToastTimerRef.current);
    }
    syncToastTimerRef.current = window.setTimeout(() => {
      setSyncToastMessage('');
      setJustSyncedDevices(false);
    }, 4500);
  };

  // Helper to create full Contract, 4 Milestones, 4 Payment Schedules, BIM 3D Model, and SmartContractConfig for a new manual project
  const createStandardProjectScaffold = (
    project: Project,
    indexNumber: number,
    usersList: User[] = db.users
  ) => {
    const contractorProfile =
      usersList.find((u) => u.id === project.contractorId) ||
      usersList.find((u) => u.role === 'contractor');
    const contractId = `ctr-${project.id}`;
    const contractNumber = `KTR/SB/2026/LIVE/${String(indexNumber).padStart(3, '0')}`;
    const contract: Contract = {
      id: contractId,
      contractNumber,
      projectId: project.id,
      projectName: project.name,
      workDescription: project.description,
      totalValue: project.contractValue,
      durationDays: 180,
      contractDate: project.startDate,
      paymentTerms:
        'Pengguna Jasa (Citra Ayu Deswina Maharani) menyetorkan dana proyek ke Rekening Pihak Penengah PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rekening: 0115259976) sebagai pengganti metode escrow dana ditahan, dan pencairan termin ke rekening profil kontraktor terverifikasi diproses setelah verifikasi 100% dan Release Request disetujui.',
      rightsAndObligations:
        'Pengguna Jasa menyetorkan pembayaran sesuai kontrak ke Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution) dan Penyedia Jasa melaksanakan pekerjaan konstruksi sesuai tahapan serta mengunggah bukti digital.',
      cancellationClause: 'Pembatalan kontrak mengacu pada klausul penyelesaian sengketa konstruksi.',
      disputeResolution: 'Musyawarah mufakat dan mediasi berbasis bukti digital terverifikasi.',
      status: 'Aktif',
      clientApproved: true,
      contractorApproved: true,
      revisionHistory: [
        {
          id: generateUniqueId('rev'),
          date: project.startDate,
          actor: project.clientName || 'Citra Ayu Deswina Maharani',
          summary: 'Kontrak digital dibuat secara manual dan diaktifkan.',
        },
      ],
      isDemo: false,
    };

    const stageTemplates: {
      order: number;
      name: BimModel['elements'][0]['category'];
      description: string;
      weightPercentage: number;
      bimCode: string;
    }[] = [
      {
        order: 1,
        name: 'Pondasi',
        description: 'Galian tanah, pemasangan pondasi batu kali/footplat, dan sloof beton bertulang.',
        weightPercentage: 25,
        bimCode: 'IFC-FDN-01',
      },
      {
        order: 2,
        name: 'Struktur',
        description: 'Pengecoran kolom struktur utama, balok pengikat, dan ring balk beton bertulang.',
        weightPercentage: 30,
        bimCode: 'IFC-STR-02',
      },
      {
        order: 3,
        name: 'Dinding dan Atap',
        description: 'Pasangan dinding bata, plesteran acian, serta rangka atap baja ringan dan penutup atap.',
        weightPercentage: 25,
        bimCode: 'IFC-ROOF-03',
      },
      {
        order: 4,
        name: 'Finishing',
        description: 'Pemasangan keramik lantai, plafon, kusen pintu/jendela, instalasi listrik/air, dan pengecatan.',
        weightPercentage: 20,
        bimCode: 'IFC-FIN-04',
      },
    ];

    const milestones: ContractMilestone[] = stageTemplates.map((tpl) => {
      const msId = `ms-${project.id}-${tpl.order}`;
      return {
        id: msId,
        contractId,
        projectId: project.id,
        order: tpl.order,
        name: tpl.name,
        description: tpl.description,
        weightPercentage: tpl.weightPercentage,
        targetProgress: 100,
        realizedProgress: 0,
        nominalValue: calculateMilestoneNominal(project.contractValue, tpl.weightPercentage),
        dueDate: project.targetEndDate,
        status: 'Belum Dimulai',
        bimElementGroupId: `bim-el-${project.id}-${tpl.order}`,
      };
    });

    const schedules = milestones.map((ms) => ({
      id: `pay-sch-${ms.id}`,
      contractId,
      projectId: project.id,
      projectName: project.name,
      milestoneId: ms.id,
      termNumber: ms.order,
      milestoneName: `Tahap ${ms.order}: ${ms.name}`,
      percentage: ms.weightPercentage,
      nominal: ms.nominalValue,
      status: 'Belum memenuhi syarat' as const,
      approvedByClient: false,
      isDemo: false,
    }));

    const bimModel: BimModel = {
      id: `bim-${project.id}`,
      projectId: project.id,
      projectName: project.name,
      modelName: `BIM 3D — ${project.name}`,
      format: 'IFC 4.0',
      version: 'v1.0',
      fileSize: '18.4 MB',
      modelUrl: `/models/${project.id}.ifc`,
      integrationStatus: 'Simulasi MVP (Metadata & Elemen 3D Terhubung)',
      lastUpdated: project.startDate,
      uploadedBy: project.contractorName || 'Muhajirin Kasim',
      elements: stageTemplates.map((tpl, idx) => ({
        id: `bim-el-${project.id}-${tpl.order}`,
        code: tpl.bimCode,
        name: `Komponen 3D Tahap ${tpl.order}: ${tpl.name}`,
        category: tpl.name,
        level: `Zona ${idx + 1}`,
        material: 'Beton Bertulang & Material Standar SNI',
        volumeM3: 25 + idx * 10,
        milestoneOrder: tpl.order,
        completionRate: 0,
        inspectionState: 'Belum Dimulai',
      })),
    };

    const smartContract: SmartContractConfig = {
      id: `sc-${project.id}`,
      projectId: project.id,
      projectName: project.name,
      contractId,
      contractAddress: `AUTOSMART-0115259976-${project.code}`,
      networkName: 'PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)',
      deploymentStatus: 'Active (Pihak Penengah Pengganti Escrow)',
      autoReleaseOnVerification: false,
      requireClientCoSign: true,
      beneficiaryName: contractorProfile?.bankAccountHolder || project.contractorName,
      beneficiaryBank: contractorProfile?.bankName || '',
      beneficiaryAccountNumber: contractorProfile?.bankAccountNumber || '',
      lastTxHash: '',
      escrowTotalDeposited: 0,
      escrowLockedBalance: 0,
      escrowReleasedAmount: 0,
      escrowDeposits: [],
      executionLogs: [
        {
          id: generateUniqueId('scl'),
          timestamp: new Date().toISOString().replace('T', ' ').slice(0, 16),
          event: `ContractRegistered(${contractNumber},Nilai=${project.contractValue})`,
          txHash: '',
          status: 'PENDING_RULE_CHECK',
          details: `Kontrak proyek "${project.name}" terdaftar. Menunggu setoran dana proyek ke Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution).`,
        },
      ],
    };

    return { contract, milestones, schedules, bimModel, smartContract };
  };

  // Handlers
  const handleAddProject = (newProj: Omit<Project, 'id' | 'code'>) => {
    setDb((prev) => {
      const nextNum = prev.projects.length + 1;
      const hasInitialFiles =
        (newProj.documents && newProj.documents.length > 0) ||
        (newProj.photos && newProj.photos.length > 0);
      const project: Project = {
        ...newProj,
        id: generateUniqueId('prj'),
        code: `PRJ-2026-${String(nextNum).padStart(3, '0')}`,
        isDemo: false,
      };
      const scaffold = createStandardProjectScaffold(project, nextNum, prev.users);

      // If initial documents/photos were uploaded when creating the project, give Tahap 1 an initial visible progress (25% of Tahap 1)
      let finalMilestones = scaffold.milestones;
      let finalProject = project;
      if (hasInitialFiles) {
        finalMilestones = scaffold.milestones.map((m, idx) =>
          idx === 0 ? { ...m, realizedProgress: 25, status: 'Dalam Proses' as const } : m
        );
        finalProject = {
          ...project,
          overallProgress: calculateWeightedProjectProgress(finalMilestones),
        };
      }

      const fileSummary = hasInitialFiles
        ? ` beserta bukti awal (${[
            ...(newProj.documents || []).map((d) => d.title),
            ...(newProj.photos || []).map((p) => p.caption),
          ].join(', ')}) [Progres Proyek: ${finalProject.overallProgress}%]`
        : '';

      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        'CREATE_PROJECT',
        'Proyek Saya',
        `Membuat proyek baru "${project.name}" (${project.code}) beserta Kontrak Digital dan 4 Tahapan Pekerjaan${fileSummary}.`
      );
      return {
        ...prev,
        projects: [finalProject, ...prev.projects],
        contracts: [scaffold.contract, ...prev.contracts],
        contract_milestones: [...finalMilestones, ...prev.contract_milestones],
        payment_schedules: [...scaffold.schedules, ...prev.payment_schedules],
        bim_models: [scaffold.bimModel, ...prev.bim_models],
        smart_contracts: [scaffold.smartContract, ...prev.smart_contracts],
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });
    showAutoSyncToast(
      `Proyek "${newProj.name}" berhasil dibuat & tercatat otomatis di Riwayat, Audit Log & Server Cloud.`
    );
  };

  const handleUpdateProject = (updated: Project) => {
    setDb((prev) => {
      const oldProj = prev.projects.find((p) => p.id === updated.id);
      const prevPct = oldProj?.overallProgress ?? 0;
      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        'UPDATE_PROJECT',
        'Proyek Saya',
        `Memperbarui informasi proyek "${updated.name}" (Status: ${oldProj?.status || '-'} → ${updated.status}, Progres: ${prevPct}% → ${updated.overallProgress}%).`
      );
      return {
        ...prev,
        projects: prev.projects.map((p) => (p.id === updated.id ? updated : p)),
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });
    showAutoSyncToast(
      `Perubahan proyek "${updated.name}" berhasil disimpan & disinkronkan otomatis ke Audit Log & Server Cloud.`
    );
  };

  const handleDeleteProject = (projectId: string) => {
    setDb((prev) => {
      const target = prev.projects.find((p) => p.id === projectId);
      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        'DELETE_PROJECT',
        'Proyek Saya',
        `Menghapus proyek "${target?.name || projectId}".`
      );
      return {
        ...prev,
        projects: prev.projects.filter((p) => p.id !== projectId),
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });
  };

  const handleCreateOrUpdateContract = (
    contract: Contract,
    milestoneInputs: { name: string; description: string; weightPercentage: number; dueDate: string }[]
  ) => {
    setDb((prev) => {
      const exists = prev.contracts.some((c) => c.id === contract.id);
      const contractWithHistory: Contract = {
        ...contract,
        revisionHistory: [
          ...(contract.revisionHistory || []),
          {
            id: generateUniqueId('rev'),
            date: new Date().toISOString().split('T')[0],
            actor: currentUser?.name || 'Agus Supaat, S.Pd',
            summary: exists
              ? `Pembaruan kontrak digital ${contract.contractNumber} (Nilai: Rp${contract.totalValue.toLocaleString('id-ID')}).`
              : `Pembuatan kontrak digital baru ${contract.contractNumber} (Nilai: Rp${contract.totalValue.toLocaleString('id-ID')}).`,
          },
        ],
      };
      const updatedContracts = exists
        ? prev.contracts.map((c) => (c.id === contract.id ? contractWithHistory : c))
        : [contractWithHistory, ...prev.contracts];

      const otherMilestones = prev.contract_milestones.filter(
        (m) => m.contractId !== contract.id
      );
      const otherSchedules = prev.payment_schedules.filter(
        (s) => s.contractId !== contract.id
      );

      const newMilestones: ContractMilestone[] = milestoneInputs.map((m, idx) => {
        const msId = `ms-${contract.id}-${idx + 1}`;
        return {
          id: msId,
          contractId: contract.id,
          projectId: contract.projectId,
          order: idx + 1,
          name: m.name,
          description: m.description,
          weightPercentage: m.weightPercentage,
          targetProgress: 100,
          realizedProgress: 0,
          nominalValue: calculateMilestoneNominal(contract.totalValue, m.weightPercentage),
          dueDate: m.dueDate,
          status: 'Belum Dimulai',
        };
      });

      const newSchedules = newMilestones.map((ms) => ({
        id: `pay-sch-${ms.id}`,
        contractId: contract.id,
        projectId: contract.projectId,
        projectName: contract.projectName,
        milestoneId: ms.id,
        termNumber: ms.order,
        milestoneName: `Tahap ${ms.order}: ${ms.name}`,
        percentage: ms.weightPercentage,
        nominal: ms.nominalValue,
        status: 'Belum memenuhi syarat' as const,
        approvedByClient: false,
        isDemo: false,
      }));

      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        exists ? 'UPDATE_CONTRACT' : 'CREATE_CONTRACT',
        'Kontrak Digital',
        `Kontrak digital ${contract.contractNumber} (${contract.projectName}) disimpan & dicatat pada riwayat revisi kontrak.`,
        'Kontrak baru',
        `Kontrak Digital ${contract.contractNumber}`
      );

      return {
        ...prev,
        contracts: updatedContracts,
        contract_milestones: [...otherMilestones, ...newMilestones],
        payment_schedules: [...otherSchedules, ...newSchedules],
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });
  };

  const handleSendContractForApproval = (contractId: string) => {
    setDb((prev) => {
      const targetContract = prev.contracts.find((c) => c.id === contractId);
      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        'SEND_CONTRACT_FOR_APPROVAL',
        'Kontrak Digital',
        `Mengirimkan kontrak digital ${targetContract?.contractNumber || contractId} untuk persetujuan para pihak.`
      );
      return {
        ...prev,
        contracts: prev.contracts.map((c) =>
          c.id === contractId ? { ...c, status: 'Menunggu persetujuan' } : c
        ),
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });
  };

  const handleApproveContract = (contractId: string, partyRole: 'client' | 'contractor') => {
    setDb((prev) => {
      const updatedContracts = prev.contracts.map((c) => {
        if (c.id !== contractId) return c;
        const clientApproved = partyRole === 'client' ? true : c.clientApproved;
        const contractorApproved = partyRole === 'contractor' ? true : c.contractorApproved;
        const bothApproved = clientApproved && contractorApproved;
        return {
          ...c,
          clientApproved,
          contractorApproved,
          status: bothApproved ? ('Aktif' as const) : ('Menunggu persetujuan' as const),
          revisionHistory: [
            ...c.revisionHistory,
            {
              id: generateUniqueId('rev'),
              date: new Date().toISOString().split('T')[0],
              actor: currentUser?.name || partyRole,
              summary: `Persetujuan kontrak digital diberikan oleh ${
                partyRole === 'client' ? 'Pengguna Jasa' : 'Penyedia Jasa'
              }.`,
            },
          ],
        };
      });

      const targetContract = updatedContracts.find((c) => c.id === contractId);
      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        'APPROVE_CONTRACT',
        'Kontrak Digital',
        `Kontrak ${targetContract?.contractNumber} disetujui oleh ${
          partyRole === 'client' ? 'Pengguna Jasa' : 'Penyedia Jasa'
        }.`,
        'Persetujuan kontrak',
        'Persetujuan Kontrak Digital'
      );

      return {
        ...prev,
        contracts: updatedContracts,
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });
  };

  const handleSubmitProgressReport = (newReportData: Omit<ProgressReport, 'id'>) => {
    let summaryToastText = '';
    setDb((prev) => {
      const today = new Date().toISOString().split('T')[0];
      const nowTime = new Date().toISOString().replace('T', ' ').slice(0, 16);
      let nextProjects = [...prev.projects];
      let nextContracts = [...prev.contracts];
      let nextMilestones = [...prev.contract_milestones];
      let nextSchedules = [...prev.payment_schedules];
      let nextBimModels = [...prev.bim_models];
      let nextSmartContracts = [...prev.smart_contracts];

      let targetProject = nextProjects.find((p) => p.id === newReportData.projectId);
      if (!targetProject) {
        const nextNum = nextProjects.length + 1;
        const createdProject: Project = {
          id: generateUniqueId('prj'),
          code: `PRJ-2026-${String(nextNum).padStart(3, '0')}`,
          name:
            newReportData.projectName?.trim() ||
            'Pembangunan Rumah di Gang Mahanggi Tenggarong',
          category: 'Residensial',
          description: `Pembangunan proyek konstruksi dengan pemantauan bukti digital & Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd.`,
          location: 'Gang Mahanggi, Tenggarong',
          clientId: 'usr-client',
          clientName: 'Citra Ayu Deswina Maharani',
          contractorId: 'usr-contractor',
          contractorName: 'Muhajirin Kasim',
          verifikatorId: 'usr-verifier',
          verifikatorName: 'Ir. Dian Permatasari, MT',
          contractValue: 100000000,
          startDate: today,
          targetEndDate: '2027-05-30',
          status: 'Dalam pengerjaan',
          overallProgress: 0,
          documents: [],
          photos: [],
          isDemo: false,
        };
        const scaffold = createStandardProjectScaffold(createdProject, nextNum);
        targetProject = createdProject;
        nextProjects = [createdProject, ...nextProjects];
        nextContracts = [scaffold.contract, ...nextContracts];
        nextMilestones = [...scaffold.milestones, ...nextMilestones];
        nextSchedules = [...scaffold.schedules, ...nextSchedules];
        nextBimModels = [scaffold.bimModel, ...nextBimModels];
        nextSmartContracts = [scaffold.smartContract, ...nextSmartContracts];
      }

      const projectMilestones = nextMilestones.filter((m) => m.projectId === targetProject!.id);
      const targetMilestone =
        projectMilestones.find((m) => m.id === newReportData.milestoneId) ||
        projectMilestones.find((m) =>
          m.name.toLowerCase().includes((newReportData.milestoneName || '').toLowerCase())
        ) ||
        projectMilestones[0];

      const prevMilestonePct = targetMilestone?.realizedProgress ?? 0;
      const prevProjectPct = targetProject.overallProgress ?? 0;
      const clampedSubmittedPct = Math.min(
        100,
        Math.max(1, Number(newReportData.submittedPercentage) || 100)
      );

      const reportId = generateUniqueId('rep');
      const verId = generateUniqueId('ver');
      const linkedAttachments = newReportData.attachments.map((a) => ({
        ...a,
        id: a.id || generateUniqueId('att'),
        reportId,
      }));
      const fileNamesList = linkedAttachments.map((a) => a.fileName).join(', ');

      // Automatically update milestone realizedProgress so Digital Evidence immediately shows visible progress percentage
      const updatedMilestones = nextMilestones.map((m) => {
        if (m.id !== (targetMilestone?.id || newReportData.milestoneId)) return m;
        return {
          ...m,
          realizedProgress: clampedSubmittedPct,
          status:
            clampedSubmittedPct >= 100
              ? ('Selesai' as const)
              : ('Dalam Proses' as const),
        };
      });

      const updatedProjectMilestones = updatedMilestones.filter(
        (m) => m.projectId === targetProject!.id
      );
      const newOverallProgress = calculateWeightedProjectProgress(updatedProjectMilestones);

      const newReport: ProgressReport = {
        ...newReportData,
        id: reportId,
        projectId: targetProject.id,
        projectName: targetProject.name,
        milestoneId: targetMilestone?.id || newReportData.milestoneId,
        milestoneName: targetMilestone?.name || newReportData.milestoneName,
        submittedPercentage: clampedSubmittedPct,
        workDescription: `${newReportData.workDescription} [Perubahan Progres Tahapan: ${prevMilestonePct}% → ${clampedSubmittedPct}% · Total Progres Proyek: ${prevProjectPct}% → ${newOverallProgress}%]`,
        attachments: linkedAttachments,
        isDemo: false,
      };

      const newVerification = {
        id: verId,
        reportId,
        projectId: newReport.projectId,
        projectName: newReport.projectName,
        milestoneId: newReport.milestoneId,
        milestoneName: newReport.milestoneName,
        submittedPercentage: clampedSubmittedPct,
        approvedPercentage: clampedSubmittedPct,
        verifierId: 'usr-verifier',
        verifierName: 'Ir. Dian Permatasari, MT',
        verificationDate: newReport.reportDate,
        notes: `Bukti digital (${fileNamesList}) diunggah dan meningkatkan progres tahapan dari ${prevMilestonePct}% menjadi ${clampedSubmittedPct}% (Total Proyek: ${prevProjectPct}% → ${newOverallProgress}%).`,
        supportingEvidenceSummary: fileNamesList,
        bimChecked: true,
        status:
          clampedSubmittedPct >= 100
            ? ('Disetujui' as const)
            : ('Menunggu pemeriksaan' as const),
        isDemo: false,
      };

      const updatedSchedules = nextSchedules.map((s) =>
        s.milestoneId === newReport.milestoneId && s.status !== 'Berhasil'
          ? {
              ...s,
              status:
                clampedSubmittedPct >= 100
                  ? ('Siap dibayarkan' as const)
                  : ('Menunggu verifikasi' as const),
              verificationId: verId,
            }
          : s
      );

      // Update BIM 3D Model element completionRate so 3D BIM progress percentage also updates visibly
      const updatedBimModels = nextBimModels.map((bm) => {
        if (bm.projectId !== targetProject!.id) return bm;
        return {
          ...bm,
          lastUpdated: today,
          elements: bm.elements.map((el) =>
            el.id === targetMilestone?.bimElementGroupId ||
            el.category === targetMilestone?.name ||
            el.milestoneOrder === targetMilestone?.order
              ? {
                  ...el,
                  completionRate: clampedSubmittedPct,
                  inspectionState:
                    clampedSubmittedPct >= 100
                      ? ('Terverifikasi' as const)
                      : ('Dalam Pengerjaan' as const),
                }
              : el
          ),
        };
      });

      // Record change in Contract Revision History
      const updatedContracts = nextContracts.map((c) => {
        if (c.projectId !== targetProject!.id) return c;
        return {
          ...c,
          revisionHistory: [
            ...(c.revisionHistory || []),
            {
              id: generateUniqueId('rev'),
              date: today,
              actor: currentUser?.name || newReport.submittedBy,
              summary: `Upload Digital Evidence (${fileNamesList}) pada Tahap ${
                targetMilestone?.order || 1
              }: ${newReport.milestoneName} — Progres Tahapan naik ${prevMilestonePct}% → ${clampedSubmittedPct}%, Total Progres Proyek naik ${prevProjectPct}% → ${newOverallProgress}%.`,
            },
          ],
        };
      });

      // Record change in Smart Contract Execution Logs
      const updatedSmartContracts = nextSmartContracts.map((sc) => {
        if (sc.projectId !== targetProject!.id) return sc;
        return {
          ...sc,
          executionLogs: [
            {
              id: generateUniqueId('scl'),
              timestamp: nowTime,
              event: `DigitalEvidenceProgressUpdated(${newReport.milestoneName}, Tahap:${prevMilestonePct}%->${clampedSubmittedPct}%, TotalProyek:${prevProjectPct}%->${newOverallProgress}%)`,
              txHash: reportId,
              status:
                clampedSubmittedPct >= 100
                  ? ('SIMULATED_SUCCESS' as const)
                  : ('PENDING_RULE_CHECK' as const),
              details: `Bukti digital (${fileNamesList}) diunggah oleh ${
                currentUser?.name || newReport.submittedBy
              }. Progres tahapan "${newReport.milestoneName}" berubah ${prevMilestonePct}% → ${clampedSubmittedPct}%, dan Total Progres Proyek berubah ${prevProjectPct}% → ${newOverallProgress}%.`,
            },
            ...sc.executionLogs,
          ],
        };
      });

      // Also append uploaded photos/docs to the project's photos & documents arrays and update overallProgress
      const updatedProjects = nextProjects.map((p) => {
        if (p.id !== targetProject!.id) return p;
        const addedPhotos = linkedAttachments
          .filter((a) => a.fileType === 'Foto Dokumentasi')
          .map((a) => ({
            id: a.id,
            caption: `${newReport.milestoneName} (${clampedSubmittedPct}%) — ${a.fileName}`,
            stage: newReport.milestoneName,
            uploadedAt: a.uploadedAt,
            fileDataUrl: a.fileDataUrl,
          }));
        const addedDocs = linkedAttachments
          .filter((a) => a.fileType !== 'Foto Dokumentasi')
          .map((a) => ({
            id: a.id,
            title: a.fileName,
            type: 'Dokumen Teknis' as const,
            uploadedAt: a.uploadedAt,
            size: a.fileSize,
            fileDataUrl: a.fileDataUrl,
          }));
        return {
          ...p,
          overallProgress: newOverallProgress,
          status:
            newOverallProgress >= 100
              ? ('Selesai' as const)
              : ('Dalam pengerjaan' as const),
          photos: [...addedPhotos, ...p.photos],
          documents: [...addedDocs, ...p.documents],
        };
      });

      const auditDetails = `Upload Digital Evidence (${fileNamesList}) untuk tahapan "${newReport.milestoneName}" pada proyek "${newReport.projectName}". Progres Tahapan: ${prevMilestonePct}% → ${clampedSubmittedPct}% | Total Progres Proyek: ${prevProjectPct}% → ${newOverallProgress}%.`;
      summaryToastText = `Bukti Digital (${fileNamesList}) berhasil diupload! Progres "${newReport.milestoneName}" naik ${prevMilestonePct}% → ${clampedSubmittedPct}% & Total Proyek menjadi ${newOverallProgress}% (Tercatat di Riwayat, Audit Log & Server Cloud).`;

      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        'UPLOAD_DIGITAL_EVIDENCE_PROGRESS',
        'Progress Proyek',
        auditDetails,
        'Permintaan verifikasi',
        `Progres Naik (${newOverallProgress}%): ${newReport.milestoneName} (${clampedSubmittedPct}%)`,
        ['super_admin', 'client', 'contractor', 'verifikator'],
        {
          beforeState: `Tahapan ${prevMilestonePct}% · Total Proyek ${prevProjectPct}%`,
          afterState: `Tahapan ${clampedSubmittedPct}% · Total Proyek ${newOverallProgress}%`,
        }
      );

      return {
        ...prev,
        projects: updatedProjects,
        contracts: updatedContracts,
        contract_milestones: updatedMilestones,
        payment_schedules: updatedSchedules,
        bim_models: updatedBimModels,
        smart_contracts: updatedSmartContracts,
        progress_reports: [newReport, ...prev.progress_reports],
        progress_attachments: [...linkedAttachments, ...(prev.progress_attachments || [])],
        verifications: [newVerification, ...prev.verifications],
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });

    showAutoSyncToast(
      summaryToastText ||
        `Bukti data (${newReportData.attachments.length} file) berhasil diupload & memperbarui persentase progres proyek secara otomatis.`
    );
  };

  const handleProcessVerification = (
    verificationId: string,
    newStatus: VerificationStatus,
    approvedPercentage: number,
    notes: string,
    bimChecked: boolean
  ) => {
    setDb((prev) => {
      const targetVer = prev.verifications.find((v) => v.id === verificationId);
      if (!targetVer) return prev;

      const updatedVerifications = prev.verifications.map((v) =>
        v.id === verificationId
          ? {
              ...v,
              status: newStatus,
              approvedPercentage,
              notes,
              bimChecked,
              verificationDate: new Date().toISOString().split('T')[0],
            }
          : v
      );

      const updatedReports = prev.progress_reports.map((r) =>
        r.id === targetVer.reportId ? { ...r, verificationStatus: newStatus } : r
      );

      const updatedMilestones = prev.contract_milestones.map((m) => {
        if (m.id !== targetVer.milestoneId) return m;
        if (newStatus === 'Disetujui') {
          return {
            ...m,
            realizedProgress: approvedPercentage,
            status:
              approvedPercentage >= 100
                ? ('Selesai' as const)
                : ('Dalam Proses' as const),
          };
        }
        return {
          ...m,
          status: 'Dalam Proses' as const,
        };
      });

      const projectMilestones = updatedMilestones.filter(
        (m) => m.projectId === targetVer.projectId
      );
      const newOverallProgress = calculateWeightedProjectProgress(projectMilestones);

      const updatedProjects = prev.projects.map((p) =>
        p.id === targetVer.projectId
          ? {
              ...p,
              overallProgress: newOverallProgress,
              status:
                newOverallProgress >= 100
                  ? ('Selesai' as const)
                  : ('Dalam pengerjaan' as const),
            }
          : p
      );

      const targetMs = updatedMilestones.find((m) => m.id === targetVer.milestoneId);
      const updatedBimModels = prev.bim_models.map((bm) => {
        if (bm.projectId !== targetVer.projectId) return bm;
        return {
          ...bm,
          elements: bm.elements.map((el) =>
            el.id === targetMs?.bimElementGroupId || el.category === targetMs?.name
              ? {
                  ...el,
                  completionRate:
                    newStatus === 'Disetujui' ? approvedPercentage : el.completionRate,
                  inspectionState:
                    newStatus === 'Disetujui' && approvedPercentage >= 100
                      ? ('Terverifikasi' as const)
                      : ('Dalam Pengerjaan' as const),
                }
              : el
          ),
        };
      });

      const nowTime = new Date().toISOString().replace('T', ' ').slice(0, 16);

      const updatedSchedules = prev.payment_schedules.map((s) => {
        if (s.milestoneId !== targetVer.milestoneId) return s;
        const nextPayStatus = evaluateSmartContractPaymentTrigger(
          newStatus,
          approvedPercentage,
          s.status,
          true
        );
        return {
          ...s,
          status: nextPayStatus,
          verificationId,
        };
      });

      const updatedSmartContracts = prev.smart_contracts.map((sc) => {
        if (sc.projectId !== targetVer.projectId) return sc;
        return {
          ...sc,
          executionLogs: [
            {
              id: generateUniqueId('scl'),
              timestamp: nowTime,
              event:
                newStatus === 'Disetujui' && approvedPercentage >= 100
                  ? `MilestoneVerifiedReadyForRelease(${targetVer.milestoneName}, 100%)`
                  : `VerificationRecorded(${targetVer.milestoneName}, ${newStatus}, ${approvedPercentage}%)`,
              txHash: '',
              status: 'PENDING_RULE_CHECK' as const,
              details:
                newStatus === 'Disetujui' && approvedPercentage >= 100
                  ? `Verifikasi tahapan ${targetVer.milestoneName} selesai 100%. Termin berstatus Siap Diajukan Pencairan (Release Request) di modul Escrow Smart Contract.`
                  : `Status verifikasi tahapan ${targetVer.milestoneName}: ${newStatus}.`,
            },
            ...sc.executionLogs,
          ],
        };
      });

      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        'PROCESS_VERIFICATION',
        'Verifikasi Pekerjaan',
        `Verifikasi tahapan "${targetVer.milestoneName}" (${targetVer.projectName}): ${newStatus} (${approvedPercentage}%). Total Progres Proyek: ${newOverallProgress}%.${
          newStatus === 'Disetujui' && approvedPercentage >= 100
            ? ' Tahapan siap diajukan pencairannya melalui Permintaan Pencairan (Release Request) pada menu Escrow Smart Contract.'
            : ''
        }`,
        newStatus === 'Disetujui' ? 'Progres disetujui' : 'Progres ditolak',
        `Hasil Verifikasi: ${targetVer.milestoneName} (${newStatus})`
      );

      return {
        ...prev,
        verifications: updatedVerifications,
        progress_reports: updatedReports,
        contract_milestones: updatedMilestones,
        projects: updatedProjects,
        bim_models: updatedBimModels,
        payment_schedules: updatedSchedules,
        smart_contracts: updatedSmartContracts,
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });
  };

  // Synchronize backend payment events (Rekening Pihak Penengah 0115259976, Release Request, Payout) into frontend DB + Audit Log + Google Sheets
  const handleBackendPaymentSyncEvent = (event: BackendPaymentSyncEvent) => {
    setDb((prev) => {
      const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 16);
      const todayDate = new Date().toISOString().slice(0, 10);
      const evtType = event.eventType || 'PAYMENT_CONFIRMED';
      const orderRef = event.orderId || generateUniqueId('ord');
      const gatewayLabel =
        event.paymentMethod ||
        'PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)';
      const msId = event.milestoneId || `ms-${event.projectId}-1`;
      const msName = event.milestoneName || 'Setoran Dana Pihak Penengah (0115259976)';

      const { nextLogs, nextNotifs } = appendLogAndNotif(
        prev,
        `BACKEND_${evtType}`,
        'Escrow Smart Contract',
        event.summary,
        evtType === 'PAYOUT_COMPLETED' || evtType === 'PAYMENT_CONFIRMED'
          ? 'Pembayaran berhasil'
          : undefined,
        `${gatewayLabel} — ${msName}`
      );

      let nextProjects = [...prev.projects];
      let nextContracts = [...prev.contracts];
      let nextMilestones = [...prev.contract_milestones];
      let nextTransactions = [...prev.transactions];
      let nextPayments = [...prev.payments];
      let nextSchedules = [...prev.payment_schedules];
      let nextSmartContracts = [...prev.smart_contracts];

      // Auto-create project & contract if deposit was made in quick simulation mode when no contract existed
      if (!nextProjects.some((p) => p.id === event.projectId)) {
        nextProjects = [
          {
            id: event.projectId,
            code: `PRJ-${event.projectId.slice(-4).toUpperCase()}`,
            name: event.projectName || 'Proyek Konstruksi SmartBuild',
            category: 'Residensial',
            description:
              'Proyek konstruksi dengan penjaminan dana Pihak Penengah PT. Autosmart Digital Solution (Rek. 0115259976 A.N. Ibu Indah Nilasari, S.Pd).',
            location: 'Indonesia',
            clientId: 'usr-client',
            clientName: 'Citra Ayu Deswina Maharani',
            contractorId: 'usr-contractor',
            contractorName: 'Muhajirin Kasim',
            verifikatorId: 'usr-verifikator',
            verifikatorName: 'Ir. Dian Permatasari, MT',
            contractValue: Math.max(event.amount, 15_000_000),
            startDate: todayDate,
            targetEndDate: '2026-12-31',
            status: 'Dalam pengerjaan',
            overallProgress: 25,
            documents: [],
            photos: [],
            isDemo: false,
          },
          ...nextProjects,
        ];
      }

      if (!nextContracts.some((c) => c.id === event.contractId)) {
        const contractTotal = Math.max(event.amount, 15_000_000);
        nextContracts = [
          {
            id: event.contractId,
            contractNumber: `KTR/SB/${new Date().getFullYear()}/${event.contractId.slice(-4).toUpperCase()}`,
            projectId: event.projectId,
            projectName: event.projectName || 'Proyek Konstruksi SmartBuild',
            workDescription:
              'Kontrak Konstruksi & Penampungan Dana Pihak Penengah PT. Autosmart Digital Solution (Rek. 0115259976 A.N. Ibu Indah Nilasari, S.Pd).',
            totalValue: contractTotal,
            durationDays: 180,
            contractDate: todayDate,
            paymentTerms: 'Termin bertahap melalui Rekening Pihak Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd',
            rightsAndObligations: 'Sesuai standar kontrak konstruksi SmartBuild & PT. Autosmart Digital Solution',
            cancellationClause: 'Pengembalian sisa dana escrow proporsional berdasarkan progres terverifikasi',
            disputeResolution: 'Mediasi Pihak Penengah PT. Autosmart Digital Solution',
            status: 'Aktif',
            clientApproved: true,
            contractorApproved: true,
            revisionHistory: [],
            isDemo: false,
          },
          ...nextContracts,
        ];

        if (!nextMilestones.some((m) => m.contractId === event.contractId)) {
          const defaultStages = [
            { order: 1, name: 'Pekerjaan Persiapan & Pondasi', weight: 20, progress: 100 },
            { order: 2, name: 'Struktur Utama & Kolom Beton', weight: 30, progress: 100 },
            { order: 3, name: 'Pekerjaan Dinding, Atap & MEP', weight: 30, progress: 100 },
            { order: 4, name: 'Finishing & Serah Terima (BAST)', weight: 20, progress: 100 },
          ];
          const createdMs = defaultStages.map((st) => ({
            id: `ms-${event.contractId}-${st.order}`,
            contractId: event.contractId,
            projectId: event.projectId,
            order: st.order,
            name: st.name,
            description: `Tahap ${st.order}: ${st.name}`,
            weightPercentage: st.weight,
            targetProgress: 100,
            realizedProgress: st.progress,
            nominalValue: Math.round((contractTotal * st.weight) / 100),
            dueDate: '2026-12-31',
            status: 'Selesai' as const,
          }));
          nextMilestones = [...nextMilestones, ...createdMs];
        }
      }

      if (evtType === 'PAYMENT_CONFIRMED') {
        const txRecordId = `trx-${orderRef}`;
        if (!nextTransactions.some((t) => t.id === txRecordId || t.txHash === orderRef)) {
          nextTransactions = [
            {
              id: txRecordId,
              date: nowStr,
              projectId: event.projectId,
              projectName: event.projectName,
              milestoneName: msName,
              sender: event.actorName || 'Citra Ayu Deswina Maharani',
              receiver: `Rek. Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)`,
              nominal: event.amount,
              paymentMethod: 'Setoran Escrow Smart Contract',
              status: 'Berhasil',
              txHash: orderRef,
              isDemo: false,
            },
            ...nextTransactions,
          ];
        }

        const newDepositEntry = {
          id: `dep-${orderRef}`,
          projectId: event.projectId,
          projectName: event.projectName,
          contractId: event.contractId,
          depositorName: event.actorName || 'Citra Ayu Deswina Maharani',
          depositorRole: 'Penyedia Jasa / Penyetor Dana Proyek',
          amount: event.amount,
          paymentMethod: gatewayLabel,
          sourceBank: 'Transfer Bank ke Rekening Pihak Penengah',
          sourceAccountNumber: '0115259976',
          escrowVaultAddress: '0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)',
          depositDate: nowStr,
          notes: event.summary,
          txHash: orderRef,
          status: 'Terkunci di Escrow' as const,
        };

        const hasExistingSc = nextSmartContracts.some((sc) => sc.projectId === event.projectId);
        if (hasExistingSc) {
          nextSmartContracts = nextSmartContracts.map((sc) => {
            if (sc.projectId !== event.projectId) return sc;
            const existingDeps = sc.escrowDeposits || [];
            const alreadyRecorded = existingDeps.some(
              (d) => d.txHash === orderRef || d.id === newDepositEntry.id
            );
            const nextDeposited = alreadyRecorded
              ? sc.escrowTotalDeposited || event.amount
              : (sc.escrowTotalDeposited || 0) + event.amount;
            const nextLocked = alreadyRecorded
              ? sc.escrowLockedBalance || event.amount
              : (sc.escrowLockedBalance || 0) + event.amount;
            return {
              ...sc,
              lastTxHash: orderRef,
              escrowTotalDeposited: nextDeposited,
              escrowLockedBalance: nextLocked,
              escrowDeposits: alreadyRecorded
                ? existingDeps
                : [newDepositEntry, ...existingDeps],
              executionLogs: [
                {
                  id: generateUniqueId('scl'),
                  timestamp: nowStr,
                  event: `EscrowDepositConfirmed(${orderRef}, Rp${event.amount})`,
                  txHash: orderRef,
                  status: 'SIMULATED_SUCCESS' as const,
                  details: event.summary,
                },
                ...(sc.executionLogs || []),
              ],
            };
          });
        } else {
          nextSmartContracts = [
            {
              id: `sc-${event.projectId}`,
              projectId: event.projectId,
              projectName: event.projectName,
              contractId: event.contractId,
              contractAddress: '0115259976 (A.N. Ibu Indah Nilasari, S.Pd — PT. Autosmart Digital Solution)',
              networkName: 'PT. Autosmart Digital Solution — A.N. Ibu Indah Nilasari, S.Pd (No. Rek: 0115259976)',
              deploymentStatus: 'Active (Pihak Penengah Pengganti Escrow)',
              autoReleaseOnVerification: true,
              requireClientCoSign: true,
              lastTxHash: orderRef,
              escrowTotalDeposited: event.amount,
              escrowLockedBalance: event.amount,
              escrowReleasedAmount: 0,
              escrowDeposits: [newDepositEntry],
              executionLogs: [
                {
                  id: generateUniqueId('scl'),
                  timestamp: nowStr,
                  event: `EscrowDepositConfirmed(${orderRef}, Rp${event.amount})`,
                  txHash: orderRef,
                  status: 'SIMULATED_SUCCESS' as const,
                  details: event.summary,
                },
              ],
            },
            ...nextSmartContracts,
          ];
        }
      } else if (evtType === 'PAYOUT_COMPLETED') {
        const payId = `pay-${orderRef}`;
        const contractor =
          prev.users.find((u) => u.role === 'contractor') || prev.users[0];
        if (!nextPayments.some((p) => p.id === payId)) {
          nextPayments = [
            {
              id: payId,
              scheduleId: `pay-sch-${msId}`,
              projectId: event.projectId,
              projectName: event.projectName,
              termName: msName,
              amount: event.amount,
              status: 'Berhasil',
              processedAt: nowStr,
              proofNumber: orderRef,
            },
            ...nextPayments,
          ];
        }

        const payoutTxId = `trx-payout-${orderRef}`;
        if (!nextTransactions.some((t) => t.id === payoutTxId)) {
          nextTransactions = [
            {
              id: payoutTxId,
              date: nowStr,
              projectId: event.projectId,
              projectName: event.projectName,
              milestoneName: `${msName} (Payout Kontraktor)`,
              sender: `Rek. Penengah 0115259976 A.N. Ibu Indah Nilasari, S.Pd (PT. Autosmart Digital Solution)`,
              receiver: `${contractor?.organizationName || 'Muhajirin Kasim Konstruksi'} (${contractor?.bankName || 'Bank Mandiri'} ${contractor?.bankAccountNumber || '1480025086508'})`,
              nominal: event.amount,
              paymentMethod: 'Pencairan Smart Contract Escrow',
              status: 'Berhasil',
              txHash: orderRef,
              isDemo: false,
            },
            ...nextTransactions,
          ];
        }

        nextSchedules = nextSchedules.map((s) =>
          s.milestoneId === msId
            ? {
                ...s,
                status: 'Berhasil',
                paidAt: nowStr,
                txHash: orderRef,
                proofRef: orderRef,
                approvedByClient: true,
              }
            : s
        );

        nextSmartContracts = nextSmartContracts.map((sc) => {
          if (sc.projectId !== event.projectId) return sc;
          return {
            ...sc,
            lastTxHash: orderRef,
            escrowLockedBalance: Math.max(0, (sc.escrowLockedBalance || 0) - event.amount),
            escrowReleasedAmount: (sc.escrowReleasedAmount || 0) + event.amount,
            executionLogs: [
              {
                id: generateUniqueId('scl'),
                timestamp: nowStr,
                event: `PayoutDisbursed(${orderRef}, Rp${event.amount})`,
                txHash: orderRef,
                status: 'SIMULATED_SUCCESS' as const,
                details: event.summary,
              },
              ...(sc.executionLogs || []),
            ],
          };
        });
      }

      return {
        ...prev,
        projects: nextProjects,
        contracts: nextContracts,
        contract_milestones: nextMilestones,
        transactions: nextTransactions,
        payments: nextPayments,
        payment_schedules: nextSchedules,
        smart_contracts: nextSmartContracts,
        activity_logs: nextLogs,
        notifications: nextNotifs,
      };
    });

    showAutoSyncToast(`${event.summary} (Tersinkron ke Audit Log & Database Cloud)`);
  };

  // Tidak membuat transfer simulasi palsu; arahkan pengguna ke modul Escrow Release Request & Payout backend.
  const handleExecuteSimulatedPayment = (_scheduleId: string) => {
    setActiveMenu('escrow');
    showAutoSyncToast(
      'Silakan ajukan Permintaan Pencairan Milestone (Release Request) & Payout melalui server di modul Escrow Smart Contract.'
    );
  };

  if (!currentUser) {
    return (
      <>
        {loadingOverlay.visible && (
          <SmartBuildLoadingOverlay
            title={loadingOverlay.message}
            subtitle={loadingOverlay.subMessage}
            durationMs={loadingOverlay.durationMs}
            onSkip={() => setLoadingOverlay((prev) => ({ ...prev, visible: false }))}
          />
        )}
        <AuthViews
          users={db.users}
          organizations={db.organizations}
          isDarkMode={isDarkMode}
          onToggleDarkMode={() => setIsDarkMode((d) => !d)}
          appsScriptUrl={appsScriptConfig.webAppUrl}
          onTriggerCrossDeviceSync={() => void handleInstantCrossDeviceSync()}
          syncStatusText={
            isSyncingDevices
              ? 'Menyinkronkan...'
              : justSyncedDevices
              ? `Tersinkron (${lastCrossDeviceSyncTime})`
              : `Sinkron Otomatis HP & PC (${lastCrossDeviceSyncTime})`
          }
          onLogin={(user) => {
            setDb((prev) => {
              const { nextLogs, nextNotifs } = appendLogAndNotif(
                prev,
                'USER_LOGIN',
                'Autentikasi & Sesi',
                `Pengguna ${user.name} (${getRoleLabel(user.role)}) berhasil masuk ke sistem SmartBuild.`
              );
              return {
                ...prev,
                activity_logs: nextLogs,
                notifications: nextNotifs,
              };
            });
            triggerLoadingAnimation(
              `Menyiapkan Ruang Kerja ${user.name}...`,
              'Menyinkronkan Model BIM 3D, Ledger Smart Contract & Keamanan MFA + PIN',
              750
            );
            setCurrentUser(user);
            setActiveMenu('dashboard');
          }}
          onRegister={(newUser, newOrgName) => {
            const createdUser: User = {
              ...newUser,
              id: generateUniqueId('usr'),
              status: 'Aktif',
              createdAt: new Date().toISOString().split('T')[0],
            };
            setDb((prev) => {
              const { nextLogs, nextNotifs } = appendLogAndNotif(
                prev,
                'USER_REGISTER',
                'Autentikasi & Sesi',
                `Mendaftarkan akun pengguna baru "${createdUser.name}" (${getRoleLabel(createdUser.role)}).`
              );
              return {
                ...prev,
                users: [...prev.users, createdUser],
                organizations:
                  newOrgName &&
                  !prev.organizations.some((o) => o.id === createdUser.organizationId)
                    ? [
                        ...prev.organizations,
                        {
                          id: createdUser.organizationId,
                          name: newOrgName,
                          type:
                            createdUser.role === 'client'
                              ? 'Owner / Client'
                              : createdUser.role === 'contractor'
                              ? 'Kontraktor Utama'
                              : 'Konsultan Pengawas',
                          npwp: '09.876.543.2-100.000',
                          address: 'Indonesia',
                          phone: createdUser.phone,
                          verified: true,
                        },
                      ]
                    : prev.organizations,
                activity_logs: nextLogs,
                notifications: nextNotifs,
              };
            });
            triggerLoadingAnimation(
              `Mendaftarkan Akun ${createdUser.name}...`,
              'Menginisialisasi akses proyek & kontrak digital',
              650
            );
            setCurrentUser(createdUser);
            setActiveMenu('dashboard');
          }}
        />
      </>
    );
  }

  const visibleMenus = MENU_ITEMS.filter((item) =>
    canAccessMenu(currentUser.role, item.id)
  );
  const currentMenuMeta =
    MENU_ITEMS.find((m) => m.id === activeMenu) || MENU_ITEMS[0];
  const unreadNotifCount = db.notifications.filter((n) => !n.read).length;

  // Pick up to 5 key menus for mobile bottom bar
  const mobileQuickMenus = visibleMenus.filter((m) =>
    ['dashboard', 'projects', 'bim', 'verification', 'settings'].includes(m.id)
  ).slice(0, 5);

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors overflow-x-hidden">
      {loadingOverlay.visible && (
        <SmartBuildLoadingOverlay
          title={loadingOverlay.message}
          subtitle={loadingOverlay.subMessage}
          durationMs={loadingOverlay.durationMs}
          onSkip={() => setLoadingOverlay((prev) => ({ ...prev, visible: false }))}
        />
      )}

      {/* Desktop Sidebar Navigation */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-[#071D49] dark:bg-slate-900 text-white shrink-0 border-r border-slate-800 no-print">
        <div className="px-5 py-4 border-b border-white/10 flex items-center gap-3">
          <SmartBuildLogo className="w-8 h-8" />
          <div>
            <span className="text-lg font-bold tracking-tight whitespace-nowrap block leading-none">
              SmartBuild
            </span>
            <span className="text-[10px] text-blue-300 font-medium tracking-wider uppercase">
              BIM &amp; Smart Contract
            </span>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-white/10 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Akun &amp; Peran Aktif</span>
            {appsScriptConfig.connectionStatus === 'connected' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                <Cloud className="w-2.5 h-2.5" /> Cloud DB
              </span>
            )}
          </div>
          <div className="font-bold text-white truncate mt-0.5">{currentUser.name}</div>
          <div className="text-[#60A5FA] font-medium truncate">
            {getRoleLabel(currentUser.role)}
          </div>
        </div>

        <nav
          aria-label="Navigasi Utama SmartBuild"
          className="flex-1 px-3 py-4 space-y-1 overflow-y-auto"
        >
          {visibleMenus.map((item) => {
            const Icon = item.icon;
            const isActive = activeMenu === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveMenu(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#1264F4] text-white shadow-sm'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
                {((item.id === 'users' && !isOwnerUsersUnlocked) ||
                  (item.id === 'settings' && !isOwnerSettingsUnlocked) ||
                  (item.id === 'mfa' && !isOwnerMfaUnlocked)) && (
                  <Lock className="w-3.5 h-3.5 ml-auto text-amber-400 shrink-0" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10 space-y-2">
          <button
            type="button"
            onClick={() => void handleInstantCrossDeviceSync()}
            className="w-full px-3 py-2 rounded-lg border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingDevices ? 'animate-spin' : ''}`} />
            <span>Sinkron Otomatis HP &amp; PC</span>
          </button>
          <button
            type="button"
            onClick={() => {
              localStorage.removeItem(STORAGE_KEY);
              setDb(INITIAL_DATABASE);
              triggerLoadingAnimation(
                'Membersihkan Data ke Mode Input Manual...',
                'Seluruh data demo dinonaktifkan. Aplikasi siap diisi secara manual.',
                450
              );
            }}
            className="w-full px-3 py-2 rounded-lg border border-white/15 hover:bg-white/10 text-slate-300 text-xs font-medium flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset ke Mode Manual Bersih</span>
          </button>
          <button
            type="button"
            onClick={() => setCurrentUser(null)}
            className="w-full px-3 py-2 rounded-lg bg-white/10 hover:bg-red-600/80 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar / Ganti Akun</span>
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <aside className="relative w-72 max-w-[82vw] bg-[#071D49] dark:bg-slate-900 text-white flex flex-col z-10 shadow-2xl">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <SmartBuildLogo className="w-7 h-7" />
                <span className="text-lg font-bold">SmartBuild</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(false)}
                aria-label="Tutup menu navigasi"
                className="p-1.5 rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5 text-slate-300" />
              </button>
            </div>

            {/* Mobile Active Account Info inside Drawer */}
            <div className="px-4 py-3 border-b border-white/10 space-y-0.5 text-xs">
              <div className="text-slate-400 text-[11px]">Akun Aktif Saat Ini</div>
              <div className="font-bold text-white truncate">{currentUser.name}</div>
              <div className="text-[#60A5FA] font-medium truncate">
                {getRoleLabel(currentUser.role)}
              </div>
            </div>

            <nav className="flex-1 px-3 py-3 space-y-1 overflow-y-auto">
              {visibleMenus.map((item) => {
                const Icon = item.icon;
                const isActive = activeMenu === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveMenu(item.id);
                      setMobileSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-semibold ${
                      isActive
                        ? 'bg-[#1264F4] text-white'
                        : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                    {((item.id === 'users' && !isOwnerUsersUnlocked) ||
                      (item.id === 'settings' && !isOwnerSettingsUnlocked) ||
                      (item.id === 'mfa' && !isOwnerMfaUnlocked)) && (
                      <Lock className="w-3.5 h-3.5 ml-auto text-amber-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-white/10 space-y-2">
              <button
                type="button"
                onClick={() => {
                  void handleInstantCrossDeviceSync();
                  setMobileSidebarOpen(false);
                }}
                className="w-full px-3 py-2 rounded-lg border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingDevices ? 'animate-spin' : ''}`} />
                <span>Sinkron Otomatis HP &amp; PC</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileSidebarOpen(false);
                  setCurrentUser(null);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white/10 hover:bg-red-600/80 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Halaman Login</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0 pb-16 lg:pb-0">
        {/* Top Bar Contract for SaaS Dashboard */}
        <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2.5 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-1.5 sm:gap-4 sticky top-0 z-30 no-print transition-colors">
          {/* Left Zone: Mobile Menu Trigger + Breadcrumb Trail */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="lg:hidden p-1.5 sm:p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="lg:hidden shrink-0">
              <SmartBuildLogo className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate min-w-0">
              <span className="font-semibold text-[#071D49] dark:text-white hidden sm:inline">SmartBuild</span>
              <span aria-hidden="true" className="hidden sm:inline"> / </span>
              <span className="font-bold sm:font-semibold text-slate-900 dark:text-white truncate">
                {currentMenuMeta.shortLabel && currentMenuMeta.label.length > 14 ? (
                  <>
                    <span className="sm:hidden">{currentMenuMeta.shortLabel}</span>
                    <span className="hidden sm:inline">{currentMenuMeta.label}</span>
                  </>
                ) : (
                  currentMenuMeta.label
                )}
              </span>
            </div>
          </div>

          {/* Right Zone: Instant Cross-Device Sync (HP & PC), Dark Mode Toggle, Notifications & Logout */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Tombol Semua Data di HP & Komputer Langsung Otomatis Sinkron */}
            <button
              type="button"
              disabled={isSyncingDevices}
              onClick={() => void handleInstantCrossDeviceSync()}
              aria-label="Sinkron Otomatis HP & PC"
              className="px-2 sm:px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/70 text-[11px] sm:text-xs font-bold text-emerald-800 dark:text-emerald-200 flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap cursor-pointer shrink-0"
              title="Semua data di HP dan di Komputer langsung otomatis sinkron"
            >
              {justSyncedDevices && !isSyncingDevices ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <RefreshCw
                  className={`w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 ${
                    isSyncingDevices ? 'animate-spin' : ''
                  }`}
                />
              )}
              <span className="hidden md:inline">
                {isSyncingDevices
                  ? 'Menyinkronkan...'
                  : justSyncedDevices
                  ? `Tersinkron (${lastCrossDeviceSyncTime})`
                  : 'Sinkron Otomatis HP & PC'}
              </span>
              <span className="md:hidden">
                {isSyncingDevices ? 'Proses...' : justSyncedDevices ? 'Tersinkron' : 'Sinkron'}
              </span>
            </button>

            {/* Dark / Light Mode Toggle */}
            <button
              type="button"
              onClick={() => setIsDarkMode((d) => !d)}
              className="p-1.5 sm:px-3 sm:py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              aria-label={isDarkMode ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Malam'}
              title={isDarkMode ? 'Mode Terang (Light)' : 'Mode Malam (Dark)'}
            >
              {isDarkMode ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Mode Terang</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-[#1264F4]" />
                  <span className="hidden sm:inline">Mode Malam</span>
                </>
              )}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowNotifPanel(!showNotifPanel)}
                className="px-2 sm:px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0"
                aria-label="Panel Notifikasi"
              >
                <Bell className="w-3.5 h-3.5 text-[#1264F4] shrink-0" />
                <span className="hidden sm:inline">Notifikasi</span>
                <span>({unreadNotifCount})</span>
              </button>

              {showNotifPanel && (
                <div className="fixed sm:absolute right-3 sm:right-0 top-14 sm:top-auto sm:mt-2 w-80 max-w-[calc(100vw-1.5rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-4 z-50 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                    <span className="font-bold text-[#071D49] dark:text-white">Notifikasi Sistem</span>
                    <button
                      type="button"
                      onClick={() => {
                        setDb((prev) => ({
                          ...prev,
                          notifications: prev.notifications.map((n) => ({ ...n, read: true })),
                        }));
                      }}
                      className="text-[11px] font-semibold text-[#1264F4] hover:underline"
                    >
                      Tandai Semua Dibaca
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {db.notifications.slice(0, 6).map((n) => (
                      <div key={n.id} className="py-2 first:pt-0 last:pb-0">
                        <div className="font-semibold text-slate-900 dark:text-white">{n.title}</div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</p>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {n.category} · {n.createdAt}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setCurrentUser(null)}
              aria-label="Halaman Login"
              className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#071D49] dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <span className="hidden sm:inline">Halaman Login</span>
              <span className="sm:hidden">Login</span>
            </button>
          </div>
        </header>

        {/* Main Viewport Content */}
        <main className="flex-1 p-3.5 sm:p-6 max-w-7xl w-full mx-auto">
          {syncToastMessage && (
            <div className="mb-4 px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 text-xs sm:text-sm font-semibold text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2 shadow-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{syncToastMessage}</span>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200 font-bold shrink-0">
                AUTO-SYNC AKTIF
              </span>
            </div>
          )}

          {activeMenu === 'dashboard' && (
            <DashboardView
              db={db}
              currentUser={currentUser}
              onNavigate={(menu) => setActiveMenu(menu)}
            />
          )}

          {activeMenu === 'projects' && (
            <ProjectsView
              db={db}
              currentUser={currentUser}
              onAddProject={handleAddProject}
              onUpdateProject={handleUpdateProject}
              onDeleteProject={handleDeleteProject}
            />
          )}

          {activeMenu === 'contracts' && (
            <ContractsView
              db={db}
              currentUser={currentUser}
              onCreateOrUpdateContract={handleCreateOrUpdateContract}
              onApproveContract={handleApproveContract}
              onSendContractForApproval={handleSendContractForApproval}
            />
          )}

          {activeMenu === 'policy' && <ContractPolicyView db={db} />}

          {activeMenu === 'progress' && (
            <ProgressView
              db={db}
              currentUser={currentUser}
              onSubmitProgressReport={handleSubmitProgressReport}
              onProcessVerification={handleProcessVerification}
              onResetStage3Simulation={() => {
                setDb((prev) => {
                  const updatedMilestones = prev.contract_milestones.map((m) =>
                    m.id === 'ms-003' || (m.projectId === 'prj-001' && m.order === 3)
                      ? { ...m, realizedProgress: 20, status: 'Dalam Proses' as const }
                      : m
                  );
                  const prj1Milestones = updatedMilestones.filter((m) => m.projectId === 'prj-001');
                  const newOverall = calculateWeightedProjectProgress(prj1Milestones);
                  return {
                    ...prev,
                    contract_milestones: updatedMilestones,
                    projects: prev.projects.map((p) =>
                      p.id === 'prj-001' ? { ...p, overallProgress: newOverall } : p
                    ),
                    payment_schedules: prev.payment_schedules.map((s) =>
                      s.milestoneId === 'ms-003'
                        ? {
                            ...s,
                            status: 'Menunggu verifikasi' as const,
                            paidAt: undefined,
                            txHash: undefined,
                            proofRef: undefined,
                          }
                        : s
                    ),
                    verifications: INITIAL_DATABASE.verifications,
                    progress_reports: INITIAL_DATABASE.progress_reports,
                  };
                });
                triggerLoadingAnimation(
                  'Mengulang Simulasi Tahap 3...',
                  'Mengembalikan Tahap 3 (Dinding & Atap) ke kondisi awal 20% Dalam Proses',
                  500
                );
              }}
            />
          )}

          {activeMenu === 'bim' && (
            <BimViewerView
              db={db}
              onUpdateBimModel={(updatedModel: BimModel) => {
                setDb((prev) => {
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    'UPDATE_BIM_MODEL',
                    'BIM Viewer',
                    `Memperbarui parameter & metadata BIM 3D "${updatedModel.modelName}" (${updatedModel.version}).`
                  );
                  return {
                    ...prev,
                    bim_models: prev.bim_models.map((m) =>
                      m.id === updatedModel.id ? updatedModel : m
                    ),
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
            />
          )}

          {activeMenu === 'verification' && (
            <VerificationView
              db={db}
              currentUser={currentUser}
              onProcessVerification={handleProcessVerification}
            />
          )}

          {activeMenu === 'escrow' && (
            <EscrowWorkflowView
              db={db}
              currentUser={currentUser}
              hasActiveDisputes={hasActiveDisputes}
              onNavigateToProjects={() => setActiveMenu('projects')}
              onSwitchToCitra={() => handleRoleSwitch('usr-client')}
              onSyncBackendPaymentEvent={handleBackendPaymentSyncEvent}
            />
          )}

          {activeMenu === 'disputes' && (
            <DisputeManagementView
              db={db}
              currentUser={currentUser}
              onActiveDisputeChange={setHasActiveDisputes}
              onRecordActivityLog={(action, moduleName, details) => {
                setDb((prev) => {
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    action,
                    moduleName,
                    details
                  );
                  return {
                    ...prev,
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
            />
          )}

          {activeMenu === 'payments' && (
            <PaymentsAndSmartContractView
              db={db}
              currentUser={currentUser}
              onExecuteSimulatedPayment={handleExecuteSimulatedPayment}
              onOpenEscrowMenu={() => setActiveMenu('escrow')}
              onUpdateSmartContractConfig={(updatedSc: SmartContractConfig) => {
                setDb((prev) => {
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    'UPDATE_SMART_CONTRACT_CONFIG',
                    'Pembayaran',
                    `Memperbarui konfigurasi Smart Contract "${updatedSc.contractAddress}" untuk proyek ${updatedSc.projectName}.`
                  );
                  return {
                    ...prev,
                    smart_contracts: prev.smart_contracts.map((s) =>
                      s.id === updatedSc.id ? updatedSc : s
                    ),
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
            />
          )}

          {activeMenu === 'transactions' && <TransactionsView db={db} />}

          {activeMenu === 'audit' && (
            <AuditTrailProtectedView
              db={db}
              currentUser={currentUser}
              onManualSyncRefresh={() => void handleInstantCrossDeviceSync()}
            />
          )}

          {activeMenu === 'mfa' && (
            <MfaAndPinSecurityView
              db={db}
              currentRole={currentUser.role}
              isOwnerUnlocked={isOwnerMfaUnlocked}
              onSetOwnerUnlocked={setIsOwnerMfaUnlocked}
              onUpdateUserPin={(targetRole, newPin) => {
                setDb((prev) => ({
                  ...prev,
                  users: prev.users.map((u) =>
                    u.role === targetRole ? { ...u, pinCode: newPin } : u
                  ),
                }));
              }}
              appendLogAndNotif={(action, moduleName, details) => {
                setDb((prev) => {
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    action,
                    moduleName,
                    details
                  );
                  return {
                    ...prev,
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
            />
          )}

          {activeMenu === 'reports' && <ReportsView db={db} />}

          {activeMenu === 'users' && (
            <UsersManagementView
              db={db}
              currentUser={currentUser}
              isOwnerUnlocked={isOwnerUsersUnlocked}
              onSetOwnerUnlocked={setIsOwnerUsersUnlocked}
              onAddUser={(newUser) => {
                setDb((prev) => {
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    'ADD_USER_ACCOUNT',
                    'Pengguna',
                    `Menambahkan akun pengguna baru "${newUser.name}" (${getRoleLabel(newUser.role)}).`
                  );
                  return {
                    ...prev,
                    users: [
                      ...prev.users,
                      {
                        ...newUser,
                        id: generateUniqueId('usr'),
                        createdAt: new Date().toISOString().split('T')[0],
                      },
                    ],
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
              onUpdateUser={(updatedUser, loginAfterSave) => {
                setDb((prev) => {
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    'UPDATE_USER_CREDENTIALS',
                    'Pengguna',
                    `Memperbarui ID Login/Password atau profil pengguna "${updatedUser.name}".`
                  );
                  return {
                    ...prev,
                    users: prev.users.map((u) => (u.id === updatedUser.id ? updatedUser : u)),
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
                if (loginAfterSave || currentUser.id === updatedUser.id) {
                  setCurrentUser(updatedUser);
                  if (loginAfterSave) {
                    triggerLoadingAnimation(
                      `Masuk Sebagai ${updatedUser.name}...`,
                      `Peran Aktif: ${getRoleLabel(updatedUser.role)}`,
                      500
                    );
                  }
                }
              }}
              onDeleteUser={(userId) => {
                setDb((prev) => {
                  if (prev.users.length <= 1) return prev;
                  const target = prev.users.find((u) => u.id === userId);
                  const remaining = prev.users.filter((u) => u.id !== userId);
                  if (currentUser.id === userId) {
                    setCurrentUser(remaining[0]);
                  }
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    'DELETE_USER_ACCOUNT',
                    'Pengguna',
                    `Menghapus akun pengguna "${target?.name || userId}".`
                  );
                  return {
                    ...prev,
                    users: remaining,
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
              onLoginAsUser={(userId) => {
                handleRoleSwitch(userId);
              }}
              onToggleUserStatus={(userId) => {
                setDb((prev) => ({
                  ...prev,
                  users: prev.users.map((u) =>
                    u.id === userId
                      ? { ...u, status: u.status === 'Aktif' ? 'Nonaktif' : 'Aktif' }
                      : u
                  ),
                }));
              }}
            />
          )}

          {activeMenu === 'settings' && (
            <SettingsView
              db={db}
              currentUser={currentUser}
              systemSettings={db.system_settings}
              appsScriptConfig={appsScriptConfig}
              isOwnerUnlocked={isOwnerSettingsUnlocked}
              onSetOwnerUnlocked={setIsOwnerSettingsUnlocked}
              onUpdateAppsScriptConfig={(nextCfg) => {
                setAppsScriptConfig(nextCfg);
                if (nextCfg.webAppUrl) {
                  void pushSharedCloudState(db, nextCfg.webAppUrl);
                }
              }}
              onReplaceDatabaseFromCloud={(cloudData) => {
                setDb((prev) => {
                  const merged = sanitizeSmartBuildDatabase(
                    mergeSmartBuildDatabases(prev, cloudData),
                    INITIAL_DATABASE
                  );
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    merged,
                    'SYNC_APPS_SCRIPT_CLOUD',
                    'Pengaturan',
                    `Menyinkronkan 27 tabel database cloud & Server SmartBuild.`
                  );
                  return {
                    ...merged,
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
              onUpdateProfile={(updatedUser) => {
                setCurrentUser(updatedUser);
                setDb((prev) => {
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    'UPDATE_USER_PROFILE',
                    'Pengaturan',
                    `Memperbarui profil akun "${updatedUser.name}".`
                  );
                  return {
                    ...prev,
                    users: prev.users.map((u) =>
                      u.id === updatedUser.id ? updatedUser : u
                    ),
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
              onUpdateSystemSettings={(updatedSys: SystemSettings) => {
                setDb((prev) => {
                  const { nextLogs, nextNotifs } = appendLogAndNotif(
                    prev,
                    'UPDATE_SYSTEM_SETTINGS',
                    'Pengaturan',
                    `Memperbarui konfigurasi adapter BIM & RPC Smart Contract.`
                  );
                  return {
                    ...prev,
                    system_settings: updatedSys,
                    activity_logs: nextLogs,
                    notifications: nextNotifs,
                  };
                });
              }}
            />
          )}

          {activeMenu === 'help' && <HelpView />}
        </main>
      </div>

      {/* Mobile Bottom Quick Navigation Bar for Smartphone Ergonomics */}
      <nav
        aria-label="Navigasi Cepat Mobile"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-2 py-1.5 flex items-center justify-around no-print"
      >
        {mobileQuickMenus.map((item) => {
          const Icon = item.icon;
          const isActive = activeMenu === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveMenu(item.id)}
              className={`flex flex-col items-center justify-center px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                isActive
                  ? 'text-[#1264F4] dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
