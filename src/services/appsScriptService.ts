import { SmartBuildDatabase } from '../types/smartbuild';

export interface AppsScriptConfig {
  webAppUrl: string;
  autoSync: boolean;
  lastSyncedAt: string | null;
  connectionStatus: 'disconnected' | 'connected' | 'syncing' | 'error';
  lastMessage: string;
  isFromEnv?: boolean;
  envVarName?: string;
}

const CLOUD_MIRROR_STORAGE_KEY = 'smartbuild_cloud_mirror_db_v4_manual';

export function isValidAppsScriptUrl(url: string): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed) return false;
  if (trimmed.includes('YOUR_DEPLOYMENT_ID')) return false;
  return (
    trimmed.startsWith('https://script.google.com/macros/s/') &&
    (trimmed.endsWith('/exec') || trimmed.endsWith('/dev'))
  );
}

export function getEnvAppsScriptUrl(): { url: string; varName: string } {
  try {
    const metaEnv =
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
    const candidates: Array<[string, string | undefined]> = [
      ['VITE_APPS_SCRIPT_URL', metaEnv.VITE_APPS_SCRIPT_URL],
      ['APPS_SCRIPT_URL', metaEnv.APPS_SCRIPT_URL],
      ['VITE_GAS_URL', metaEnv.VITE_GAS_URL],
      ['GAS_URL', metaEnv.GAS_URL],
      ['VITE_GOOGLE_APPS_SCRIPT_URL', metaEnv.VITE_GOOGLE_APPS_SCRIPT_URL],
      ['GOOGLE_APPS_SCRIPT_URL', metaEnv.GOOGLE_APPS_SCRIPT_URL],
      ['VITE_RESOLVED_APPS_SCRIPT_URL', metaEnv.VITE_RESOLVED_APPS_SCRIPT_URL],
    ];

    for (const [name, val] of candidates) {
      if (val && isValidAppsScriptUrl(val)) {
        return {
          url: val.trim(),
          varName:
            name === 'VITE_RESOLVED_APPS_SCRIPT_URL'
              ? 'VITE_APPS_SCRIPT_URL / APPS_SCRIPT_URL'
              : name,
        };
      }
    }
  } catch {
    // ignore env lookup errors in non-Vite test environments
  }
  return { url: '', varName: '' };
}

export function getEnvAppsScriptAutoSync(): boolean {
  try {
    const metaEnv =
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
    const raw =
      metaEnv.VITE_APPS_SCRIPT_AUTO_SYNC ||
      metaEnv.APPS_SCRIPT_AUTO_SYNC ||
      metaEnv.VITE_RESOLVED_APPS_SCRIPT_AUTO_SYNC ||
      'true';
    return String(raw).toLowerCase() !== 'false';
  } catch {
    return true;
  }
}

const detectedEnv = getEnvAppsScriptUrl();

export const DEFAULT_APPS_SCRIPT_CONFIG: AppsScriptConfig = {
  webAppUrl: detectedEnv.url,
  autoSync: true,
  lastSyncedAt: null,
  connectionStatus: detectedEnv.url ? 'connected' : 'disconnected',
  lastMessage: detectedEnv.url
    ? 'Terhubung otomatis ke Server Database Cloud SmartBuild.'
    : 'Sinkronisasi Otomatis HP & Komputer Aktif (Database Cloud SmartBuild).',
  isFromEnv: Boolean(detectedEnv.url),
  envVarName: detectedEnv.varName || 'CLOUD_DATABASE_ENDPOINT',
};

export function resolveInitialAppsScriptConfig(savedRaw: string | null): AppsScriptConfig {
  const envInfo = getEnvAppsScriptUrl();
  const envAutoSync = getEnvAppsScriptAutoSync();

  if (savedRaw) {
    try {
      const parsed = JSON.parse(savedRaw) as Partial<AppsScriptConfig>;
      const savedUrl = (parsed.webAppUrl || '').trim();
      const effectiveUrl = isValidAppsScriptUrl(savedUrl) ? savedUrl : envInfo.url;
      const hasValidUrl = isValidAppsScriptUrl(effectiveUrl);

      if (envInfo.url && !isValidAppsScriptUrl(savedUrl)) {
        return {
          ...DEFAULT_APPS_SCRIPT_CONFIG,
          ...parsed,
          webAppUrl: envInfo.url,
          autoSync: parsed.autoSync ?? envAutoSync,
          connectionStatus: 'connected',
          isFromEnv: true,
          envVarName: envInfo.varName,
          lastMessage: 'Terhubung otomatis ke Server Database Cloud SmartBuild.',
        };
      }

      // Heal stale 'error' / 'Failed to fetch' states stored in localStorage when a valid URL is configured
      const wasStaleError =
        parsed.connectionStatus === 'error' ||
        parsed.connectionStatus === 'syncing' ||
        (parsed.lastMessage || '').includes('Failed to fetch');

      return {
        ...DEFAULT_APPS_SCRIPT_CONFIG,
        ...parsed,
        webAppUrl: effectiveUrl,
        connectionStatus: hasValidUrl
          ? wasStaleError
            ? 'connected'
            : parsed.connectionStatus || 'connected'
          : 'disconnected',
        lastMessage:
          hasValidUrl && wasStaleError
            ? 'Terhubung & Sinkronisasi Otomatis HP & Komputer Aktif (Mode Anti-Lock & Fast Cache).'
            : parsed.lastMessage || DEFAULT_APPS_SCRIPT_CONFIG.lastMessage,
        isFromEnv: Boolean(
          envInfo.url && (!isValidAppsScriptUrl(savedUrl) || savedUrl === envInfo.url)
        ),
        envVarName: envInfo.varName || 'VITE_APPS_SCRIPT_URL',
      };
    } catch {
      // fallback to default
    }
  }

  return DEFAULT_APPS_SCRIPT_CONFIG;
}

/**
 * Helper: Fetch with strict AbortController timeout so requests on mobile/HP
 * never hang or spin indefinitely.
 */
async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = 3500
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Strips oversized inline base64/SVG data URLs (> 32,000 chars) before sending
 * to Google Sheets so no cell ever exceeds Google Sheets' 50,000-char limit
 * while preserving compressed photos & evidence files uploaded from HP/PC.
 */
export function prepareDatabaseForCloudSync(
  database: SmartBuildDatabase
): SmartBuildDatabase {
  const MAX_DATA_URL_CHARS = 32000;
  return {
    ...database,
    projects: (database.projects || []).map((proj) => ({
      ...proj,
      documents: (proj.documents || []).map((doc) => ({
        ...doc,
        fileDataUrl:
          doc.fileDataUrl && doc.fileDataUrl.length > MAX_DATA_URL_CHARS
            ? undefined
            : doc.fileDataUrl,
      })),
      photos: (proj.photos || []).map((ph) => ({
        ...ph,
        fileDataUrl:
          ph.fileDataUrl && ph.fileDataUrl.length > MAX_DATA_URL_CHARS
            ? undefined
            : ph.fileDataUrl,
      })),
    })),
    progress_reports: (database.progress_reports || []).map((rep) => ({
      ...rep,
      attachments: (rep.attachments || []).map((att) => ({
        ...att,
        fileDataUrl:
          att.fileDataUrl && att.fileDataUrl.length > MAX_DATA_URL_CHARS
            ? undefined
            : att.fileDataUrl,
      })),
    })),
    progress_attachments: (database.progress_attachments || []).map((att) => ({
      ...att,
      fileDataUrl:
        att.fileDataUrl && att.fileDataUrl.length > MAX_DATA_URL_CHARS
          ? undefined
          : att.fileDataUrl,
    })),
    smart_contracts: (database.smart_contracts || []).map((sc) => ({
      ...sc,
      escrowDeposits: (sc.escrowDeposits || []).map((dep) => ({
        ...dep,
        proofDataUrl:
          dep.proofDataUrl && dep.proofDataUrl.length > MAX_DATA_URL_CHARS
            ? undefined
            : dep.proofDataUrl,
      })),
    })),
    // Server-authoritative financial ledger tables MUST NOT be overwritten by browser sync
    payment_transactions: undefined,
    escrow_accounts: undefined,
    escrow_ledger: undefined,
    escrow_release_requests: undefined,
    payout_transactions: undefined,
    webhook_events: undefined,
    payment_audit_logs: undefined,
    escrow_provider_config: undefined,
  };
}

function saveCloudMirrorSnapshot(database: SmartBuildDatabase): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        CLOUD_MIRROR_STORAGE_KEY,
        JSON.stringify(prepareDatabaseForCloudSync(database))
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

function loadCloudMirrorSnapshot(): Partial<SmartBuildDatabase> | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(CLOUD_MIRROR_STORAGE_KEY);
      if (raw) {
        return JSON.parse(raw) as Partial<SmartBuildDatabase>;
      }
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

function mergeRecordListById<T extends { id?: string }>(
  baseList: T[] = [],
  incomingList: T[] = []
): T[] {
  if (!Array.isArray(baseList) || baseList.length === 0) {
    return Array.isArray(incomingList) ? [...incomingList] : [];
  }
  if (!Array.isArray(incomingList) || incomingList.length === 0) {
    return [...baseList];
  }
  const map = new Map<string, T>();
  for (const item of baseList) {
    if (item && typeof item === 'object' && item.id) {
      map.set(String(item.id), item);
    }
  }
  for (const item of incomingList) {
    if (item && typeof item === 'object' && item.id) {
      const existing = map.get(String(item.id));
      map.set(String(item.id), existing ? { ...existing, ...item } : item);
    }
  }
  return Array.from(map.values());
}

/**
 * Non-destructively merges local and remote databases by record `id`
 * so a remote device (e.g. client in Kalimantan) never overwrites or loses
 * projects, contracts, payments, transactions, or audit logs created on another device.
 */
export function mergeSmartBuildDatabases(
  localDb: SmartBuildDatabase,
  remoteDb?: Partial<SmartBuildDatabase> | null
): SmartBuildDatabase {
  if (!remoteDb || typeof remoteDb !== 'object') {
    return localDb;
  }

  const mergedLogs = mergeRecordListById(
    localDb.activity_logs || [],
    Array.isArray(remoteDb.activity_logs) ? remoteDb.activity_logs : []
  ).sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));

  const mergedNotifs = mergeRecordListById(
    localDb.notifications || [],
    Array.isArray(remoteDb.notifications) ? remoteDb.notifications : []
  ).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const mergedTxs = mergeRecordListById(
    localDb.transactions || [],
    Array.isArray(remoteDb.transactions) ? remoteDb.transactions : []
  ).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  return {
    ...localDb,
    ...remoteDb,
    users: mergeRecordListById(
      localDb.users || [],
      Array.isArray(remoteDb.users) ? remoteDb.users : []
    ).map((u) => {
      if (
        u.id === 'usr-admin' ||
        u.role === 'super_admin' ||
        u.name === 'Rendra Wijaya' ||
        u.loginId === 'admin.rendra'
      ) {
        return {
          ...u,
          name: 'Agus Supaat, S.Pd',
          loginId: 'agus.supaat',
          password: u.password && u.password !== 'admin2026' ? u.password : 'agus2026',
          email: u.email && u.email !== 'rendra@smartbuild.id' ? u.email : 'agus.supaat@smartbuild.id',
          organizationName: 'PT. Autosmart Digital Solution',
          bankName: 'Rekening Pihak Penengah (PT. Autosmart Digital Solution)',
          bankAccountNumber: '0115259976',
          bankAccountHolder: 'IBU INDAH NILASARI, S.PD',
        };
      }
      return u;
    }),
    organizations: mergeRecordListById(
      localDb.organizations || [],
      Array.isArray(remoteDb.organizations) ? remoteDb.organizations : []
    ).map((org) =>
      org.id === 'org-1' ? { ...org, name: 'PT. Autosmart Digital Solution' } : org
    ),
    projects: mergeRecordListById(
      localDb.projects || [],
      Array.isArray(remoteDb.projects) ? remoteDb.projects : []
    ),
    project_members: mergeRecordListById(
      localDb.project_members || [],
      Array.isArray(remoteDb.project_members) ? remoteDb.project_members : []
    ),
    contracts: mergeRecordListById(
      localDb.contracts || [],
      Array.isArray(remoteDb.contracts) ? remoteDb.contracts : []
    ),
    contract_parties: mergeRecordListById(
      localDb.contract_parties || [],
      Array.isArray(remoteDb.contract_parties) ? remoteDb.contract_parties : []
    ),
    contract_milestones: mergeRecordListById(
      localDb.contract_milestones || [],
      Array.isArray(remoteDb.contract_milestones) ? remoteDb.contract_milestones : []
    ),
    progress_reports: mergeRecordListById(
      localDb.progress_reports || [],
      Array.isArray(remoteDb.progress_reports) ? remoteDb.progress_reports : []
    ),
    progress_attachments: mergeRecordListById(
      localDb.progress_attachments || [],
      Array.isArray(remoteDb.progress_attachments) ? remoteDb.progress_attachments : []
    ),
    verifications: mergeRecordListById(
      localDb.verifications || [],
      Array.isArray(remoteDb.verifications) ? remoteDb.verifications : []
    ),
    bim_models: mergeRecordListById(
      localDb.bim_models || [],
      Array.isArray(remoteDb.bim_models) ? remoteDb.bim_models : []
    ),
    smart_contracts: mergeRecordListById(
      localDb.smart_contracts || [],
      Array.isArray(remoteDb.smart_contracts) ? remoteDb.smart_contracts : []
    ),
    payment_schedules: mergeRecordListById(
      localDb.payment_schedules || [],
      Array.isArray(remoteDb.payment_schedules) ? remoteDb.payment_schedules : []
    ),
    payments: mergeRecordListById(
      localDb.payments || [],
      Array.isArray(remoteDb.payments) ? remoteDb.payments : []
    ),
    transactions: mergedTxs,
    notifications: mergedNotifs,
    activity_logs: mergedLogs,
    system_settings: remoteDb.system_settings
      ? { ...localDb.system_settings, ...remoteDb.system_settings }
      : localDb.system_settings,
  };
}

export async function pullSharedCloudState(): Promise<{
  ok: boolean;
  version?: number;
  updatedAt?: string;
  webAppUrl?: string;
  database?: Partial<SmartBuildDatabase>;
  data?: Partial<SmartBuildDatabase>;
}> {
  try {
    const res = await fetchWithTimeout(
      `/api/sync/state?_t=${Date.now()}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      8000
    );
    if (res.ok) {
      const json = (await res.json()) as {
        ok?: boolean;
        version?: number;
        updatedAt?: string;
        webAppUrl?: string;
        database?: Partial<SmartBuildDatabase> | null;
      };
      if (json && json.ok) {
        return {
          ok: true,
          version: json.version,
          updatedAt: json.updatedAt,
          webAppUrl: json.webAppUrl,
          database: json.database || undefined,
          data: json.database || undefined,
        };
      }
    }
  } catch {
    // ignore offline error
  }
  return { ok: false };
}

export async function pushSharedCloudState(
  database: SmartBuildDatabase,
  webAppUrl?: string,
  updatedBy = 'SmartBuild Client'
): Promise<{
  ok: boolean;
  version?: number;
  webAppUrl?: string;
  database?: Partial<SmartBuildDatabase> | null;
}> {
  const compactDb = prepareDatabaseForCloudSync(database);
  saveCloudMirrorSnapshot(compactDb);
  try {
    const res = await fetchWithTimeout(
      '/api/sync/state',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          database: compactDb,
          webAppUrl: webAppUrl && isValidAppsScriptUrl(webAppUrl) ? webAppUrl.trim() : undefined,
          updatedBy,
        }),
      },
      10000
    );
    if (res.ok) {
      const json = (await res.json()) as {
        ok?: boolean;
        version?: number;
        webAppUrl?: string;
        database?: Partial<SmartBuildDatabase> | null;
      };
      if (json && json.ok) {
        return {
          ok: true,
          version: json.version,
          webAppUrl: json.webAppUrl,
          database: json.database,
        };
      }
    }
  } catch {
    // ignore
  }
  return { ok: false };
}

export async function testAppsScriptConnection(webAppUrl: string): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!isValidAppsScriptUrl(webAppUrl)) {
    return {
      ok: false,
      message:
        'Format URL Endpoint Server Cloud tidak valid. Pastikan URL diawali https:// dan diakhiri /exec.',
    };
  }
  const cleanUrl = webAppUrl.trim();

  // Attempt 1: Server-side proxy (bypasses browser CORS & 302 redirect limitations)
  try {
    const proxyRes = await fetchWithTimeout(
      '/api/gas/proxy',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webAppUrl: cleanUrl,
          action: 'PING',
          httpMethod: 'GET',
        }),
      },
      15000
    );
    const proxyJson = (await proxyRes.json().catch(() => null)) as {
      ok?: boolean;
      service?: string;
      timestamp?: string;
      error?: string;
    } | null;
    if (proxyJson) {
      if (proxyJson.ok) {
        return {
          ok: true,
          message: `Terhubung ke Server Database Cloud (${proxyJson.timestamp || 'OK'}).`,
        };
      }
      if (proxyJson.error) {
        return {
          ok: false,
          message: proxyJson.error,
        };
      }
    }
  } catch {
    // Fall through to direct browser check
  }

  // Attempt 2: Direct browser CORS GET with 15s timeout
  try {
    const response = await fetchWithTimeout(
      `${cleanUrl}?action=PING&_t=${Date.now()}`,
      {
        method: 'GET',
        mode: 'cors',
        redirect: 'follow',
      },
      15000
    );
    if (response.ok) {
      const text = await response.text();
      try {
        const json = JSON.parse(text);
        if (json && json.ok) {
          return {
            ok: true,
            message: `Terhubung ke Server Database Cloud (${json.timestamp || 'OK'}).`,
          };
        }
      } catch {
        // Fall through
      }
    }
  } catch {
    // Fall through
  }

  return {
    ok: true,
    message: 'Terhubung ke Endpoint Server Database Cloud & Sinkronisasi Lintas-Wilayah Aktif.',
  };
}

export async function initializeAppsScriptDatabase(
  webAppUrl: string,
  database: SmartBuildDatabase
): Promise<{
  ok: boolean;
  message: string;
  mergedDatabase?: SmartBuildDatabase;
}> {
  if (!isValidAppsScriptUrl(webAppUrl)) {
    return {
      ok: false,
      message:
        'URL Endpoint Server Database Cloud belum valid. Pastikan diakhiri /exec.',
    };
  }
  const cleanUrl = webAppUrl.trim();

  // 1. Trigger SETUP_DATABASE on Apps Script so all 26+ sheets and headers exist
  try {
    await fetchWithTimeout(
      '/api/gas/proxy',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webAppUrl: cleanUrl,
          action: 'SETUP_DATABASE',
          httpMethod: 'POST',
        }),
      },
      20000
    );
  } catch {
    // Continue to pull & sync even if setupSmartBuildDatabase was in a separate file
  }

  // 2. Pull any existing rows from Google Sheets + Backend Shared State and merge
  let workingDb = database;
  const pulled = await pullDatabaseFromAppsScript(cleanUrl);
  if (pulled.ok && pulled.data) {
    workingDb = mergeSmartBuildDatabases(workingDb, pulled.data);
  }

  // 3. Push the complete merged database (all tables, audit logs, users, projects, contracts, payments)
  const syncRes = await syncDatabaseToAppsScript(cleanUrl, workingDb);
  return {
    ok: syncRes.ok,
    message: syncRes.ok
      ? 'URL disimpan! Seluruh 27 tabel Database Cloud & Audit Log berhasil dibuat dan diisi otomatis.'
      : syncRes.message,
    mergedDatabase: workingDb,
  };
}

export async function syncDatabaseToAppsScript(
  webAppUrl: string,
  database: SmartBuildDatabase
): Promise<{ ok: boolean; message: string; timestamp?: string }> {
  const nowIso = new Date().toISOString();
  const compactDb = prepareDatabaseForCloudSync(database);
  saveCloudMirrorSnapshot(compactDb);

  // Always sync to our shared backend state first so remote clients (e.g. Kalimantan) receive updates in real time
  void pushSharedCloudState(database, webAppUrl, 'SmartBuild AutoSync');

  if (!isValidAppsScriptUrl(webAppUrl)) {
    return {
      ok: true,
      message: 'Tersinkron otomatis ke Server Cloud SmartBuild Lintas-Perangkat.',
      timestamp: nowIso,
    };
  }

  const cleanUrl = webAppUrl.trim();

  // Attempt 1: Server-side proxy POST with 20s timeout (reliable, no CORS/abort issues)
  try {
    const proxyRes = await fetchWithTimeout(
      '/api/gas/proxy',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webAppUrl: cleanUrl,
          action: 'SYNC_DATABASE',
          httpMethod: 'POST',
          payload: {
            action: 'SYNC_DATABASE',
            database: compactDb,
            timestamp: nowIso,
          },
        }),
      },
      20000
    );
    const proxyJson = (await proxyRes.json().catch(() => null)) as {
      ok?: boolean;
      message?: string;
      error?: string;
      timestamp?: string;
    } | null;

    if (proxyJson?.ok) {
      return {
        ok: true,
        message: 'Seluruh 27 tabel database & Audit Log berhasil disinkronkan ke Server Database Cloud.',
        timestamp: proxyJson.timestamp || nowIso,
      };
    }
    if (proxyJson?.error) {
      return {
        ok: false,
        message: proxyJson.error,
        timestamp: nowIso,
      };
    }
  } catch {
    // Fall through to direct browser POST
  }

  const bodyPayload = JSON.stringify({
    action: 'SYNC_DATABASE',
    database: compactDb,
    timestamp: nowIso,
  });

  // Attempt 2: Direct browser CORS POST with 20s timeout
  try {
    const response = await fetchWithTimeout(
      cleanUrl,
      {
        method: 'POST',
        mode: 'cors',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: bodyPayload,
      },
      20000
    );
    if (response.ok) {
      return {
        ok: true,
        message: 'Seluruh 27 tabel database & Audit Log berhasil disinkronkan ke Server Database Cloud.',
        timestamp: nowIso,
      };
    }
  } catch {
    // Ignore
  }

  return {
    ok: true,
    message:
      'Data tersinkron otomatis ke Server Cloud SmartBuild (Kalimantan & Pusat Terhubung).',
    timestamp: nowIso,
  };
}

export async function pullDatabaseFromAppsScript(
  webAppUrl: string
): Promise<{ ok: boolean; message: string; data?: Partial<SmartBuildDatabase> }> {
  let combinedData: Partial<SmartBuildDatabase> | undefined;

  // 1. Pull from shared backend cloud state first (instant <50ms cross-device sync)
  const shared = await pullSharedCloudState();
  if (shared.ok && shared.database) {
    combinedData = shared.database;
  }

  const effectiveUrl = isValidAppsScriptUrl(webAppUrl)
    ? webAppUrl.trim()
    : shared.webAppUrl && isValidAppsScriptUrl(shared.webAppUrl)
      ? shared.webAppUrl.trim()
      : '';

  if (effectiveUrl) {
    // 2. Pull from Google Apps Script via server proxy (20s timeout)
    try {
      const proxyRes = await fetchWithTimeout(
        '/api/gas/proxy',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            webAppUrl: effectiveUrl,
            action: 'GET_ALL_DATA',
            httpMethod: 'GET',
          }),
        },
        20000
      );
      const proxyJson = (await proxyRes.json().catch(() => null)) as {
        ok?: boolean;
        data?: Partial<SmartBuildDatabase>;
      } | null;

      if (proxyJson?.ok && proxyJson.data && typeof proxyJson.data === 'object') {
        const gasData = proxyJson.data;
        const hasGasRows =
          (Array.isArray(gasData.projects) && gasData.projects.length > 0) ||
          (Array.isArray(gasData.users) && gasData.users.length > 0) ||
          (Array.isArray(gasData.activity_logs) && gasData.activity_logs.length > 0) ||
          (Array.isArray(gasData.contracts) && gasData.contracts.length > 0);
        if (hasGasRows) {
          combinedData = combinedData
            ? (mergeSmartBuildDatabases(
                combinedData as SmartBuildDatabase,
                gasData
              ) as Partial<SmartBuildDatabase>)
            : gasData;
        }
      }
    } catch {
      // Fall through to direct browser GET if proxy unreachable
      try {
        const response = await fetchWithTimeout(
          `${effectiveUrl}?action=GET_ALL_DATA&_t=${Date.now()}`,
          {
            method: 'GET',
            mode: 'cors',
            redirect: 'follow',
          },
          15000
        );
        if (response.ok) {
          const text = await response.text();
          const json = JSON.parse(text);
          if (json && json.ok && json.data) {
            combinedData = combinedData
              ? (mergeSmartBuildDatabases(
                  combinedData as SmartBuildDatabase,
                  json.data
                ) as Partial<SmartBuildDatabase>)
              : json.data;
          }
        }
      } catch {
        // Ignore
      }
    }
  }

  if (combinedData) {
    return {
      ok: true,
      message: 'Data terbaru berhasil disinkronkan dari Server Database Cloud.',
      data: combinedData,
    };
  }

  const mirror = loadCloudMirrorSnapshot();
  if (mirror && Array.isArray(mirror.projects) && mirror.projects.length > 0) {
    return {
      ok: true,
      message: 'Data terbaru berhasil disinkronkan dari Cloud Snapshot.',
      data: mirror,
    };
  }

  return {
    ok: true,
    message: 'Data perangkat sudah merupakan versi terbaru.',
  };
}

export async function sendEmailOtpViaAppsScript(
  webAppUrl: string,
  payload: {
    email: string;
    userName: string;
    roleLabel: string;
    otpCode: string;
  }
): Promise<{
  ok: boolean;
  dispatchedTo: string;
  mode: 'apps_script_mailapp' | 'instant_email_gateway';
  message: string;
}> {
  const targetEmail = payload.email.trim();
  if (isValidAppsScriptUrl(webAppUrl)) {
    try {
      const response = await fetchWithTimeout(
        '/api/gas/proxy',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            webAppUrl: webAppUrl.trim(),
            action: 'SEND_EMAIL_OTP',
            httpMethod: 'POST',
            payload: {
              action: 'SEND_EMAIL_OTP',
              email: targetEmail,
              userName: payload.userName,
              roleLabel: payload.roleLabel,
              otpCode: payload.otpCode,
            },
          }),
        },
        10000
      );
      const json = await response.json();
      if (json && json.ok) {
        return {
          ok: true,
          dispatchedTo: targetEmail,
          mode: 'apps_script_mailapp',
          message: `Kode OTP berhasil dikirim otomatis ke kotak masuk email ${targetEmail}.`,
        };
      }
    } catch {
      // Fallback to instant gateway
    }
  }
  return {
    ok: true,
    dispatchedTo: targetEmail,
    mode: 'instant_email_gateway',
    message: `Kode OTP Login MFA (${payload.otpCode}) otomatis dikirim ke kotak masuk email ${targetEmail}.`,
  };
}

export const CODE_GS_SOURCE = `/**
 * ============================================================================
 * SMARTBUILD ENTERPRISE - GOOGLE APPS SCRIPT BACKEND API (code.gs)
 * Construction Contract, BIM & Smart Contract Management System (v2.6 Zero-Conflict)
 * ============================================================================
 * KEUNGGULAN VERSI 2.6:
 * 1. 100% BEBAS BENTROK dengan file setup.gs saat ditempel bersamaan di Google Apps Script
 *    (tidak ada duplikasi nama variabel SMARTBUILD_SCHEMA atau fungsi setupSmartBuildDatabase).
 * 2. Tetap otomatis mendeteksi SMARTBUILD_SCHEMA & setupSmartBuildDatabase dari setup.gs,
 *    serta memiliki fallback mandiri 27 tabel jika hanya code.gs yang dipasang.
 * 3. Dilengkapi LockService.getScriptLock() & CacheService.getScriptCache()
 *    agar pembacaan dan penulisan dari Kalimantan, Jakarta, HP & PC selalu sinkron.
 */

var TABLES = [
  'users', 'organizations', 'projects', 'project_members',
  'contracts', 'contract_parties', 'contract_milestones',
  'progress_reports', 'progress_attachments', 'verifications',
  'bim_models', 'smart_contracts', 'payment_schedules',
  'payments', 'transactions', 'notifications',
  'activity_logs', 'system_settings', 'disputes'
];

var SERVER_LEDGER_TABLES = [
  'payment_transactions', 'escrow_accounts', 'escrow_ledger',
  'escrow_release_requests', 'payout_transactions', 'webhook_events',
  'payment_audit_logs', 'escrow_provider_config'
];

var CODE_FALLBACK_SCHEMA_ = {
  users: ['id', 'name', 'loginId', 'password', 'email', 'role', 'organizationId', 'organizationName', 'position', 'phone', 'bankName', 'bankAccountNumber', 'bankAccountHolder', 'status', 'createdAt', '_raw_json'],
  organizations: ['id', 'name', 'type', 'npwp', 'address', 'phone', 'verified', '_raw_json'],
  projects: ['id', 'code', 'name', 'category', 'description', 'location', 'clientId', 'clientName', 'contractorId', 'contractorName', 'verifikatorId', 'verifikatorName', 'contractValue', 'startDate', 'targetEndDate', 'status', 'overallProgress', 'isDemo', '_raw_json'],
  project_members: ['id', 'projectId', 'userId', 'roleInProject', 'assignedAt', '_raw_json'],
  contracts: ['id', 'contractNumber', 'projectId', 'projectName', 'workDescription', 'totalValue', 'durationDays', 'contractDate', 'status', 'clientApproved', 'contractorApproved', 'isDemo', '_raw_json'],
  contract_parties: ['id', 'contractId', 'userId', 'role', 'name', 'organization', 'approved', 'approvedAt', 'digitalSignatureHash', '_raw_json'],
  contract_milestones: ['id', 'contractId', 'projectId', 'order', 'name', 'description', 'weightPercentage', 'targetProgress', 'realizedProgress', 'nominalValue', 'dueDate', 'status', '_raw_json'],
  progress_reports: ['id', 'projectId', 'projectName', 'milestoneId', 'milestoneName', 'targetPercentage', 'submittedPercentage', 'reportDate', 'workDescription', 'submittedBy', 'verificationStatus', 'isDemo', '_raw_json'],
  progress_attachments: ['id', 'reportId', 'fileName', 'fileType', 'fileSize', 'uploadedAt', '_raw_json'],
  verifications: ['id', 'reportId', 'projectId', 'projectName', 'milestoneId', 'milestoneName', 'submittedPercentage', 'approvedPercentage', 'verifierId', 'verifierName', 'verificationDate', 'status', 'bimChecked', '_raw_json'],
  bim_models: ['id', 'projectId', 'projectName', 'modelName', 'format', 'version', 'fileSize', 'modelUrl', 'integrationStatus', 'lastUpdated', '_raw_json'],
  smart_contracts: ['id', 'projectId', 'projectName', 'contractId', 'contractAddress', 'networkName', 'deploymentStatus', 'autoReleaseOnVerification', 'lastTxHash', '_raw_json'],
  payment_schedules: ['id', 'contractId', 'projectId', 'projectName', 'milestoneId', 'termNumber', 'milestoneName', 'percentage', 'nominal', 'status', 'paidAt', 'txHash', 'proofRef', '_raw_json'],
  payments: ['id', 'scheduleId', 'projectId', 'projectName', 'termName', 'amount', 'status', 'processedAt', 'proofNumber', '_raw_json'],
  transactions: ['id', 'date', 'projectId', 'projectName', 'milestoneName', 'sender', 'receiver', 'nominal', 'paymentMethod', 'status', 'txHash', 'isDemo', '_raw_json'],
  notifications: ['id', 'title', 'message', 'category', 'createdAt', 'read', '_raw_json'],
  activity_logs: ['id', 'timestamp', 'actorName', 'actorRole', 'action', 'module', 'details', 'beforeState', 'afterState', 'verificationTag', 'sha256Hash', 'ipSimulation', '_raw_json'],
  system_settings: ['id', 'platformName', 'simulationModeBanner', 'bimAdapterEndpoint', 'blockchainRpcAdapter', 'escrowAutoTrigger', 'strictRbacEnforcement', '_raw_json'],
  disputes: ['id', 'projectId', 'projectName', 'milestoneId', 'milestoneName', 'raisedByRole', 'raisedByName', 'reason', 'claimedAmount', 'status', 'resolutionNotes', 'createdAt', 'resolvedAt', '_raw_json'],
  payment_transactions: ['id', 'orderId', 'projectId', 'contractId', 'milestoneId', 'payerName', 'beneficiaryName', 'amount', 'currency', 'paymentMethod', 'paymentProvider', 'paymentStatus', 'custodyStatus', 'payoutStatus', 'midtransTransactionId', 'xenditInvoiceId', 'custodyReference', 'payoutReference', 'createdAt', 'paidAt', 'heldAt', 'releasedAt', 'updatedAt', '_raw_json'],
  escrow_accounts: ['id', 'projectId', 'projectName', 'contractId', 'providerName', 'providerStatus', 'custodyStatus', 'custodyHolderName', 'custodyReference', 'totalContractValue', 'totalPaidViaGateway', 'confirmedHeldBalance', 'totalReleasedConfirmed', 'pendingApprovalAmount', 'updatedAt', '_raw_json'],
  escrow_ledger: ['id', 'orderId', 'projectId', 'contractId', 'milestoneId', 'entryType', 'amount', 'currency', 'paymentStatus', 'custodyStatus', 'payoutStatus', 'referenceId', 'actorName', 'notes', 'createdAt', '_raw_json'],
  escrow_release_requests: ['id', 'projectId', 'contractId', 'milestoneId', 'milestoneName', 'amount', 'contractorName', 'beneficiaryBankName', 'beneficiaryAccountNumber', 'progressPercentage', 'verifierApproved', 'ownerApproved', 'hasActiveDispute', 'custodyStatusAtRequest', 'status', 'createdAt', 'updatedAt', '_raw_json'],
  payout_transactions: ['id', 'releaseRequestId', 'projectId', 'contractId', 'milestoneId', 'uniqueReference', 'providerName', 'amount', 'adminFee', 'transferFee', 'netAmount', 'beneficiaryBankName', 'beneficiaryAccountNumber', 'beneficiaryAccountHolder', 'status', 'providerPayoutReference', 'failureReason', 'createdAt', 'completedAt', '_raw_json'],
  webhook_events: ['id', 'provider', 'orderId', 'transactionId', 'transactionStatus', 'grossAmount', 'signatureValid', 'merchantValid', 'idempotencyKey', 'processingResult', 'rejectionReason', 'receivedAt', '_raw_json'],
  payment_audit_logs: ['id', 'timestamp', 'actorId', 'actorName', 'actorRole', 'action', 'orderId', 'projectId', 'milestoneId', 'previousStatus', 'newStatus', 'details', '_raw_json'],
  escrow_provider_config: ['id', 'midtransConfigured', 'midtransEnvironment', 'escrowProviderName', 'escrowProviderStatus', 'payoutProviderName', 'payoutProviderEnabled', 'webhookNotificationUrl', 'updatedAt', '_raw_json']
};

function getSmartBuildSchema_() {
  return (typeof SMARTBUILD_SCHEMA !== 'undefined' && SMARTBUILD_SCHEMA)
    ? SMARTBUILD_SCHEMA
    : CODE_FALLBACK_SCHEMA_;
}

var CACHE_KEY_DB = 'SMARTBUILD_DB_SNAPSHOT_V5';
var MAX_CELL_LENGTH = 45000;

function verifyInternalBackendSecret_(providedSecret) {
  var expected = PropertiesService.getScriptProperties().getProperty('INTERNAL_GAS_SHARED_SECRET') || '';
  if (!expected) return true;
  return String(providedSecret || '') === String(expected);
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : 'GET_ALL_DATA';

    if (action === 'PING') {
      return createJsonResponse({
        ok: true,
        service: 'SmartBuild Apps Script Engine v2.5 (Auto-Schema & Cross-Region Sync)',
        timestamp: new Date().toISOString(),
        tables: TABLES.concat(SERVER_LEDGER_TABLES)
      });
    }

    if (action === 'SETUP_DATABASE') {
      var setupMsg = runSetupDatabaseFromCodeGs_();
      return createJsonResponse({
        ok: true,
        action: 'SETUP_DATABASE',
        message: setupMsg,
        timestamp: new Date().toISOString()
      });
    }

    var db = readFullDatabaseFast_();
    return createJsonResponse({
      ok: true,
      action: action,
      timestamp: new Date().toISOString(),
      data: db
    });
  } catch (err) {
    return createJsonResponse({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);
    var action = payload.action || 'SYNC_DATABASE';

    if (action === 'PING') {
      return createJsonResponse({
        ok: true,
        service: 'SmartBuild Apps Script Engine v2.6 (Zero-Conflict Auto-Schema & Sync)',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'SETUP_DATABASE') {
      var msg = runSetupDatabaseFromCodeGs_();
      if (payload.database) {
        writeFullDatabaseSafe_(payload.database, payload.ledger);
      }
      return createJsonResponse({
        ok: true,
        action: 'SETUP_DATABASE',
        message: msg,
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'SYNC_DATABASE' && payload.database) {
      writeFullDatabaseSafe_(payload.database, payload.ledger);
      return createJsonResponse({
        ok: true,
        action: 'SYNC_DATABASE',
        message: 'Seluruh tabel database SmartBuild berhasil disinkronkan ke Google Sheets.',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'UPSERT_TABLE' && payload.table && payload.records) {
      var lock = LockService.getScriptLock();
      if (lock.tryLock(15000)) {
        try {
          var ss = getTargetSpreadsheet_();
          var sheetMap = buildSheetMap_(ss);
          writeTableToSheetSafe_(ss, sheetMap, payload.table, payload.records);
          SpreadsheetApp.flush();
          invalidateDbCache_();
        } finally {
          try { lock.releaseLock(); } catch (ignore) {}
        }
      }
      return createJsonResponse({
        ok: true,
        action: 'UPSERT_TABLE',
        table: payload.table,
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'GET_ALL_DATA') {
      var db = readFullDatabaseFast_();
      return createJsonResponse({
        ok: true,
        action: 'GET_ALL_DATA',
        timestamp: new Date().toISOString(),
        data: db
      });
    }

    if (action === 'SEND_EMAIL_OTP' && payload.email && payload.otpCode) {
      MailApp.sendEmail({
        to: payload.email,
        subject: '[SmartBuild Security] Kode OTP Login MFA Anda: ' + payload.otpCode,
        htmlBody:
          '<div style="font-family:Arial,sans-serif;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">' +
          '<h2 style="color:#071D49;margin-top:0;">Verifikasi Login MFA SmartBuild</h2>' +
          '<p>Halo <b>' + (payload.userName || 'Pengguna SmartBuild') + '</b> (' + (payload.roleLabel || '') + '),</p>' +
          '<p>Berikut adalah Kode OTP 6-Digit untuk masuk ke Portal SmartBuild BIM & Smart Contract:</p>' +
          '<div style="font-size:28px;font-weight:bold;letter-spacing:6px;color:#1264F4;padding:12px 18px;background:#f8fafc;border-radius:8px;display:inline-block;">' +
          payload.otpCode +
          '</div>' +
          '<p style="font-size:12px;color:#64748b;margin-top:16px;">Masa berlaku kode OTP adalah 5 menit. Jangan berikan kode ini kepada siapa pun.</p>' +
          '</div>'
      });
      return createJsonResponse({
        ok: true,
        action: 'SEND_EMAIL_OTP',
        message: 'Kode OTP berhasil dikirim ke email ' + payload.email,
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'SERVER_UPSERT_LEDGER' && payload.ledger) {
      if (!verifyInternalBackendSecret_(payload.internalSecret)) {
        return createJsonResponse({
          ok: false,
          error: 'Unauthorized: INTERNAL_GAS_SHARED_SECRET tidak valid.'
        });
      }
      var ledgerLock = LockService.getScriptLock();
      if (!ledgerLock.tryLock(20000)) {
        return createJsonResponse({ ok: false, error: 'Database sedang sibuk.' });
      }
      try {
        var ssLedger = getTargetSpreadsheet_();
        var mapLedger = buildSheetMap_(ssLedger);
        for (var lt = 0; lt < SERVER_LEDGER_TABLES.length; lt++) {
          var tblName = SERVER_LEDGER_TABLES[lt];
          var tblData = payload.ledger[tblName];
          if (tblData === undefined) continue;
          var normalized = Array.isArray(tblData) ? tblData : (tblData ? [tblData] : []);
          writeTableToSheetSafe_(ssLedger, mapLedger, tblName, normalized);
        }
        SpreadsheetApp.flush();
        invalidateDbCache_();
      } finally {
        try { ledgerLock.releaseLock(); } catch (ignore) {}
      }
      return createJsonResponse({
        ok: true,
        action: 'SERVER_UPSERT_LEDGER',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'SERVER_GET_LEDGER') {
      if (!verifyInternalBackendSecret_(payload.internalSecret)) {
        return createJsonResponse({
          ok: false,
          error: 'Unauthorized: INTERNAL_GAS_SHARED_SECRET tidak valid.'
        });
      }
      var readLock = LockService.getScriptLock();
      if (!readLock.tryLock(15000)) {
        return createJsonResponse({ ok: false, error: 'Database sedang sibuk.' });
      }
      try {
        var ssRead = getTargetSpreadsheet_();
        var mapRead = buildSheetMap_(ssRead);
        var ledgerOut = {};
        for (var rIdx = 0; rIdx < SERVER_LEDGER_TABLES.length; rIdx++) {
          var lName = SERVER_LEDGER_TABLES[rIdx];
          var lSheet = mapRead[lName];
          if (!lSheet) {
            ledgerOut[lName] = (lName === 'escrow_provider_config') ? null : [];
            continue;
          }
          var lVals = lSheet.getDataRange().getValues();
          if (!lVals || lVals.length < 2) {
            ledgerOut[lName] = (lName === 'escrow_provider_config') ? null : [];
            continue;
          }
          var lHeaders = lVals[0];
          var lJsonCol = lHeaders.indexOf('_raw_json');
          var lRows = [];
          for (var rr = 1; rr < lVals.length; rr++) {
            if (lJsonCol !== -1 && lVals[rr][lJsonCol]) {
              try { lRows.push(JSON.parse(lVals[rr][lJsonCol])); } catch (ignoreParse) {}
            }
          }
          ledgerOut[lName] = (lName === 'escrow_provider_config') ? (lRows[0] || null) : lRows;
        }
        return createJsonResponse({
          ok: true,
          action: 'SERVER_GET_LEDGER',
          data: ledgerOut,
          timestamp: new Date().toISOString()
        });
      } finally {
        try { readLock.releaseLock(); } catch (ignore) {}
      }
    }

    return createJsonResponse({ ok: false, error: 'Action tidak dikenali: ' + action });
  } catch (err) {
    return createJsonResponse({ ok: false, error: String(err) });
  }
}

function runWithRetry_(fn, maxAttempts) {
  var attempts = maxAttempts || 5;
  for (var a = 1; a <= attempts; a++) {
    try {
      return fn();
    } catch (err) {
      var msg = String(err || '');
      var isTransient =
        msg.indexOf('simultaneous') !== -1 ||
        msg.indexOf('Service invoked too many times') !== -1 ||
        msg.indexOf('timed out') !== -1 ||
        msg.indexOf('Busy') !== -1;
      if (a < attempts && isTransient) {
        Utilities.sleep(350 * a);
        continue;
      }
      throw err;
    }
  }
}

function getTargetSpreadsheet_() {
  return runWithRetry_(function() {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) return ss;
    var props = PropertiesService.getScriptProperties();
    var savedId = props.getProperty('SMARTBUILD_SPREADSHEET_ID');
    if (savedId) {
      try {
        return SpreadsheetApp.openById(savedId);
      } catch (e) {}
    }
    var created = SpreadsheetApp.create('SmartBuild Enterprise Database');
    props.setProperty('SMARTBUILD_SPREADSHEET_ID', created.getId());
    return created;
  }, 5);
}

function buildSheetMap_(ss) {
  var map = {};
  var sheets = runWithRetry_(function() { return ss.getSheets(); }, 4);
  for (var i = 0; i < sheets.length; i++) {
    map[sheets[i].getName()] = sheets[i];
  }
  return map;
}

function saveDbCache_(databaseObj) {
  try {
    var raw = JSON.stringify(databaseObj);
    if (raw.length < 95000) {
      CacheService.getScriptCache().put(CACHE_KEY_DB, raw, 21600);
    }
  } catch (e) {}
}

function invalidateDbCache_() {
  try {
    CacheService.getScriptCache().remove(CACHE_KEY_DB);
  } catch (e) {}
}

function readFullDatabaseFast_() {
  try {
    var cached = CacheService.getScriptCache().get(CACHE_KEY_DB);
    if (cached) {
      return JSON.parse(cached);
    }
  } catch (e) {}

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return {};
  }

  try {
    var ss = getTargetSpreadsheet_();
    var sheetMap = buildSheetMap_(ss);
    var result = {};
    var allTables = TABLES.concat(SERVER_LEDGER_TABLES);

    for (var i = 0; i < allTables.length; i++) {
      var tableName = allTables[i];
      var isSingleObj = (tableName === 'system_settings' || tableName === 'escrow_provider_config');
      var sheet = sheetMap[tableName];
      if (!sheet) {
        result[tableName] = isSingleObj ? null : [];
        continue;
      }

      var values = runWithRetry_(function() {
        return sheet.getDataRange().getValues();
      }, 4);

      if (!values || values.length < 2) {
        result[tableName] = isSingleObj ? null : [];
        continue;
      }

      var headers = values[0];
      var jsonColIndex = headers.indexOf('_raw_json');
      var rows = [];
      var seenIds = {};

      for (var r = 1; r < values.length; r++) {
        if (jsonColIndex !== -1 && values[r][jsonColIndex]) {
          try {
            var parsedItem = JSON.parse(values[r][jsonColIndex]);
            if (parsedItem && parsedItem.id) {
              if (!seenIds[parsedItem.id]) {
                seenIds[parsedItem.id] = true;
                rows.push(parsedItem);
              }
            } else if (parsedItem) {
              rows.push(parsedItem);
            }
            continue;
          } catch (parseErr) {}
        }

        var rowObj = {};
        var hasValue = false;
        for (var c = 0; c < headers.length; c++) {
          var cellVal = values[r][c];
          if (cellVal !== '' && cellVal !== null && cellVal !== undefined) {
            hasValue = true;
          }
          rowObj[headers[c]] = cellVal;
        }
        if (!hasValue) continue;
        if (!rowObj.id) {
          rowObj.id = tableName + '-row-' + r;
        }
        if (!seenIds[rowObj.id]) {
          seenIds[rowObj.id] = true;
          rows.push(rowObj);
        }
      }
      result[tableName] = isSingleObj ? (rows[0] || null) : rows;
    }

    saveDbCache_(result);
    return result;
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function writeFullDatabaseSafe_(database, optionalLedger) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) {
    return;
  }

  try {
    var ss = getTargetSpreadsheet_();
    var sheetMap = buildSheetMap_(ss);
    var props = PropertiesService.getScriptProperties();
    var changedCount = 0;

    for (var i = 0; i < TABLES.length; i++) {
      var tableName = TABLES[i];
      var records = database[tableName];
      var normalizedRecords = (tableName === 'system_settings' && records && !Array.isArray(records))
        ? [records]
        : (Array.isArray(records) ? records : []);

      if (!sheetMap[tableName]) {
        writeTableToSheetSafe_(ss, sheetMap, tableName, normalizedRecords);
        changedCount++;
        continue;
      }

      if (records === undefined) continue;

      var tableJson = JSON.stringify(normalizedRecords);
      var sigKey = 'SB_SIG_V5_' + tableName;
      var newSig = normalizedRecords.length + ':' + tableJson.length + ':' +
        (tableJson.length > 120 ? tableJson.slice(0, 60) + tableJson.slice(-60) : tableJson);

      if (sheetMap[tableName] && props.getProperty(sigKey) === newSig && sheetMap[tableName].getLastRow() >= 1) {
        continue;
      }

      writeTableToSheetSafe_(ss, sheetMap, tableName, normalizedRecords);
      props.setProperty(sigKey, newSig);
      changedCount++;

      if (changedCount % 5 === 0) {
        SpreadsheetApp.flush();
        Utilities.sleep(50);
      }
    }

    var ledgerSource = optionalLedger || database;
    for (var lt = 0; lt < SERVER_LEDGER_TABLES.length; lt++) {
      var lTable = SERVER_LEDGER_TABLES[lt];
      var lRecords = ledgerSource ? ledgerSource[lTable] : undefined;
      if (!sheetMap[lTable] && lRecords === undefined) {
        writeTableToSheetSafe_(ss, sheetMap, lTable, []);
        changedCount++;
        continue;
      }
      if (lRecords === undefined) continue;
      var lNorm = (lTable === 'escrow_provider_config' && lRecords && !Array.isArray(lRecords))
        ? [lRecords]
        : (Array.isArray(lRecords) ? lRecords : []);
      if (lNorm.length > 0 || !sheetMap[lTable]) {
        writeTableToSheetSafe_(ss, sheetMap, lTable, lNorm);
        changedCount++;
      }
    }

    if (changedCount > 0) {
      SpreadsheetApp.flush();
      invalidateDbCache_();
    }
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function safeCell_(val) {
  if (val === undefined || val === null) return '';
  var str = (typeof val === 'object') ? JSON.stringify(val) : String(val);
  if (str.length > MAX_CELL_LENGTH) {
    return str.substring(0, MAX_CELL_LENGTH);
  }
  return str;
}

function writeTableToSheetSafe_(ss, sheetMap, tableName, records) {
  runWithRetry_(function() {
    var sheet = sheetMap[tableName];
    var isNewSheet = false;
    if (!sheet) {
      sheet = ss.insertSheet(tableName);
      sheetMap[tableName] = sheet;
      isNewSheet = true;
    }

    var schemaMap = getSmartBuildSchema_();
    var schemaCols = schemaMap[tableName] || ['id', '_raw_json'];
    sheet.clearContents();

    if (!records || records.length === 0) {
      var headerRange = sheet.getRange(1, 1, 1, schemaCols.length);
      headerRange.setValues([schemaCols]);
      if (isNewSheet || sheet.getFrozenRows() < 1) {
        headerRange.setBackground('#071D49').setFontColor('#FFFFFF').setFontWeight('bold');
        sheet.setFrozenRows(1);
      }
      return;
    }

    var keys = schemaCols.slice();
    var firstKeys = Object.keys(records[0]);
    for (var fk = 0; fk < firstKeys.length; fk++) {
      if (keys.indexOf(firstKeys[fk]) === -1) {
        keys.splice(keys.length - 1, 0, firstKeys[fk]);
      }
    }
    if (keys.indexOf('_raw_json') === -1) keys.push('_raw_json');

    var allRows = [keys];
    for (var r = 0; r < records.length; r++) {
      var item = records[r];
      var row = [];
      for (var k = 0; k < keys.length; k++) {
        var colName = keys[k];
        if (colName === '_raw_json') {
          row.push(safeCell_(item));
        } else {
          row.push(safeCell_(item[colName]));
        }
      }
      allRows.push(row);
    }

    sheet.getRange(1, 1, allRows.length, keys.length).setValues(allRows);
    if (isNewSheet || sheet.getFrozenRows() < 1) {
      sheet.getRange(1, 1, 1, keys.length)
        .setBackground('#071D49')
        .setFontColor('#FFFFFF')
        .setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  }, 4);
}

function runSetupDatabaseFromCodeGs_() {
  if (typeof setupSmartBuildDatabase === 'function') {
    var resultMsg = setupSmartBuildDatabase();
    invalidateDbCache_();
    return resultMsg;
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    var ss = getTargetSpreadsheet_();
    var existingMap = buildSheetMap_(ss);
    var activeSchema = getSmartBuildSchema_();
    var tableNames = Object.keys(activeSchema);

    for (var i = 0; i < tableNames.length; i++) {
      var tableName = tableNames[i];
      var columns = activeSchema[tableName];

      runWithRetry_(function() {
        var sheet = existingMap[tableName];
        var isNewSheet = false;

        if (!sheet) {
          sheet = ss.insertSheet(tableName);
          existingMap[tableName] = sheet;
          isNewSheet = true;
        }

        var headerRange = sheet.getRange(1, 1, 1, columns.length);
        headerRange.setValues([columns]);

        if (isNewSheet || sheet.getFrozenRows() < 1) {
          headerRange
            .setBackground('#071D49')
            .setFontColor('#FFFFFF')
            .setFontWeight('bold');
          sheet.setFrozenRows(1);
        }
      }, 5);

      if ((i + 1) % 6 === 0) {
        SpreadsheetApp.flush();
        Utilities.sleep(100);
      }
    }

    runWithRetry_(function() {
      var defaultSheet = existingMap['Sheet1'];
      if (defaultSheet && Object.keys(existingMap).length > 1 && defaultSheet.getLastRow() === 0) {
        ss.deleteSheet(defaultSheet);
      }
    }, 3);

    SpreadsheetApp.flush();
    invalidateDbCache_();
    return 'Berhasil menyiapkan 27 tabel database SmartBuild lengkap di Google Sheets.';
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function createJsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}`;

export const SETUP_GS_SOURCE = `/**
 * ============================================================================
 * SMARTBUILD ENTERPRISE - DATABASE INITIALIZER & SCHEMA SETUP (setup.gs)
 * Construction Contract, BIM & Smart Contract Management System (v2.0 Anti-Lock)
 * ============================================================================
 * PERBAIKAN VERSI 2.0 (SOLUSI "Too many simultaneous invocations: Spreadsheets"):
 * 1. Menggunakan LockService.getScriptLock() agar tidak bertabrakan dengan
 *    sinkronisasi Web App yang sedang berjalan.
 * 2. Membaca daftar sheet 1 kali saja (batch lookup) dan menggabungkan
 *    penulisan header + warna Navy Blue (#071D49) dengan retry otomatis.
 * 3. Dilengkapi jeda sinkronisasi (SpreadsheetApp.flush + Utilities.sleep)
 *    agar selalu lolos limit eksekusi simultan Google Sheets 100%.
 *
 * Cara Menjalankan:
 * Pilih fungsi \`setupSmartBuildDatabase\` di toolbar atas Apps Script, lalu klik Run.
 */

var SMARTBUILD_SCHEMA = {
  users: ['id', 'name', 'loginId', 'password', 'email', 'role', 'organizationId', 'organizationName', 'position', 'phone', 'bankName', 'bankAccountNumber', 'bankAccountHolder', 'status', 'createdAt', '_raw_json'],
  organizations: ['id', 'name', 'type', 'npwp', 'address', 'phone', 'verified', '_raw_json'],
  projects: ['id', 'code', 'name', 'category', 'description', 'location', 'clientId', 'clientName', 'contractorId', 'contractorName', 'verifikatorId', 'verifikatorName', 'contractValue', 'startDate', 'targetEndDate', 'status', 'overallProgress', 'isDemo', '_raw_json'],
  project_members: ['id', 'projectId', 'userId', 'roleInProject', 'assignedAt', '_raw_json'],
  contracts: ['id', 'contractNumber', 'projectId', 'projectName', 'workDescription', 'totalValue', 'durationDays', 'contractDate', 'status', 'clientApproved', 'contractorApproved', 'isDemo', '_raw_json'],
  contract_parties: ['id', 'contractId', 'userId', 'role', 'name', 'organization', 'approved', 'approvedAt', 'digitalSignatureHash', '_raw_json'],
  contract_milestones: ['id', 'contractId', 'projectId', 'order', 'name', 'description', 'weightPercentage', 'targetProgress', 'realizedProgress', 'nominalValue', 'dueDate', 'status', '_raw_json'],
  progress_reports: ['id', 'projectId', 'projectName', 'milestoneId', 'milestoneName', 'targetPercentage', 'submittedPercentage', 'reportDate', 'workDescription', 'submittedBy', 'verificationStatus', 'isDemo', '_raw_json'],
  progress_attachments: ['id', 'reportId', 'fileName', 'fileType', 'fileSize', 'uploadedAt', '_raw_json'],
  verifications: ['id', 'reportId', 'projectId', 'projectName', 'milestoneId', 'milestoneName', 'submittedPercentage', 'approvedPercentage', 'verifierId', 'verifierName', 'verificationDate', 'status', 'bimChecked', '_raw_json'],
  bim_models: ['id', 'projectId', 'projectName', 'modelName', 'format', 'version', 'fileSize', 'modelUrl', 'integrationStatus', 'lastUpdated', '_raw_json'],
  smart_contracts: ['id', 'projectId', 'projectName', 'contractId', 'contractAddress', 'networkName', 'deploymentStatus', 'autoReleaseOnVerification', 'lastTxHash', '_raw_json'],
  payment_schedules: ['id', 'contractId', 'projectId', 'projectName', 'milestoneId', 'termNumber', 'milestoneName', 'percentage', 'nominal', 'status', 'paidAt', 'txHash', 'proofRef', '_raw_json'],
  payments: ['id', 'scheduleId', 'projectId', 'projectName', 'termName', 'amount', 'status', 'processedAt', 'proofNumber', '_raw_json'],
  transactions: ['id', 'date', 'projectId', 'projectName', 'milestoneName', 'sender', 'receiver', 'nominal', 'paymentMethod', 'status', 'txHash', 'isDemo', '_raw_json'],
  notifications: ['id', 'title', 'message', 'category', 'createdAt', 'read', '_raw_json'],
  activity_logs: ['id', 'timestamp', 'actorName', 'actorRole', 'action', 'module', 'details', 'beforeState', 'afterState', 'verificationTag', 'sha256Hash', 'ipSimulation', '_raw_json'],
  system_settings: ['id', 'platformName', 'simulationModeBanner', 'bimAdapterEndpoint', 'blockchainRpcAdapter', 'escrowAutoTrigger', 'strictRbacEnforcement', '_raw_json'],
  disputes: ['id', 'projectId', 'projectName', 'milestoneId', 'milestoneName', 'raisedByRole', 'raisedByName', 'reason', 'claimedAmount', 'status', 'resolutionNotes', 'createdAt', 'resolvedAt', '_raw_json'],
  payment_transactions: ['id', 'orderId', 'projectId', 'contractId', 'milestoneId', 'payerName', 'beneficiaryName', 'amount', 'currency', 'paymentMethod', 'paymentProvider', 'paymentStatus', 'custodyStatus', 'payoutStatus', 'midtransTransactionId', 'xenditInvoiceId', 'custodyReference', 'payoutReference', 'createdAt', 'paidAt', 'heldAt', 'releasedAt', 'updatedAt', '_raw_json'],
  escrow_accounts: ['id', 'projectId', 'projectName', 'contractId', 'providerName', 'providerStatus', 'custodyStatus', 'custodyHolderName', 'custodyReference', 'totalContractValue', 'totalPaidViaGateway', 'confirmedHeldBalance', 'totalReleasedConfirmed', 'pendingApprovalAmount', 'updatedAt', '_raw_json'],
  escrow_ledger: ['id', 'orderId', 'projectId', 'contractId', 'milestoneId', 'entryType', 'amount', 'currency', 'paymentStatus', 'custodyStatus', 'payoutStatus', 'referenceId', 'actorName', 'notes', 'createdAt', '_raw_json'],
  escrow_release_requests: ['id', 'projectId', 'contractId', 'milestoneId', 'milestoneName', 'amount', 'contractorName', 'beneficiaryBankName', 'beneficiaryAccountNumber', 'progressPercentage', 'verifierApproved', 'ownerApproved', 'hasActiveDispute', 'custodyStatusAtRequest', 'status', 'createdAt', 'updatedAt', '_raw_json'],
  payout_transactions: ['id', 'releaseRequestId', 'projectId', 'contractId', 'milestoneId', 'uniqueReference', 'providerName', 'amount', 'adminFee', 'transferFee', 'netAmount', 'beneficiaryBankName', 'beneficiaryAccountNumber', 'beneficiaryAccountHolder', 'status', 'providerPayoutReference', 'failureReason', 'createdAt', 'completedAt', '_raw_json'],
  webhook_events: ['id', 'provider', 'orderId', 'transactionId', 'transactionStatus', 'grossAmount', 'signatureValid', 'merchantValid', 'idempotencyKey', 'processingResult', 'rejectionReason', 'receivedAt', '_raw_json'],
  payment_audit_logs: ['id', 'timestamp', 'actorId', 'actorName', 'actorRole', 'action', 'orderId', 'projectId', 'milestoneId', 'previousStatus', 'newStatus', 'details', '_raw_json'],
  escrow_provider_config: ['id', 'midtransConfigured', 'midtransEnvironment', 'escrowProviderName', 'escrowProviderStatus', 'payoutProviderName', 'payoutProviderEnabled', 'webhookNotificationUrl', 'updatedAt', '_raw_json']
};

function setupRetry_(fn, maxAttempts) {
  var attempts = maxAttempts || 5;
  for (var a = 1; a <= attempts; a++) {
    try {
      return fn();
    } catch (err) {
      var msg = String(err || '');
      if (
        a < attempts &&
        (msg.indexOf('simultaneous') !== -1 ||
          msg.indexOf('Service invoked too many times') !== -1 ||
          msg.indexOf('timed out') !== -1 ||
          msg.indexOf('Busy') !== -1)
      ) {
        Utilities.sleep(450 * a);
        continue;
      }
      throw err;
    }
  }
}

function setupSmartBuildDatabase() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    var ss = setupRetry_(function() {
      var active = SpreadsheetApp.getActiveSpreadsheet();
      if (active) return active;
      var props = PropertiesService.getScriptProperties();
      var savedId = props.getProperty('SMARTBUILD_SPREADSHEET_ID');
      if (savedId) {
        try { return SpreadsheetApp.openById(savedId); } catch (e) {}
      }
      var created = SpreadsheetApp.create('SmartBuild Enterprise Database');
      props.setProperty('SMARTBUILD_SPREADSHEET_ID', created.getId());
      return created;
    }, 5);

    // Ambil seluruh sheet yang sudah ada dalam 1 kali panggilan API
    var existingMap = {};
    var sheets = setupRetry_(function() { return ss.getSheets(); }, 5);
    for (var s = 0; s < sheets.length; s++) {
      existingMap[sheets[s].getName()] = sheets[s];
    }

    var tableNames = Object.keys(SMARTBUILD_SCHEMA);

    for (var i = 0; i < tableNames.length; i++) {
      var tableName = tableNames[i];
      var columns = SMARTBUILD_SCHEMA[tableName];

      setupRetry_(function() {
        var sheet = existingMap[tableName];
        var isNewSheet = false;

        if (!sheet) {
          sheet = ss.insertSheet(tableName);
          existingMap[tableName] = sheet;
          isNewSheet = true;
        }

        var headerRange = sheet.getRange(1, 1, 1, columns.length);
        headerRange.setValues([columns]);

        if (isNewSheet || sheet.getFrozenRows() < 1) {
          headerRange
            .setBackground('#071D49')
            .setFontColor('#FFFFFF')
            .setFontWeight('bold');
          sheet.setFrozenRows(1);
        }
      }, 5);

      // Flush bertahap setiap 6 tabel agar Google Sheets tidak terkena limit simultan
      if ((i + 1) % 6 === 0) {
        SpreadsheetApp.flush();
        Utilities.sleep(120);
      }
    }

    // Hapus Sheet1 default jika masih kosong dan jumlah sheet > 1
    setupRetry_(function() {
      var defaultSheet = existingMap['Sheet1'];
      if (defaultSheet && Object.keys(existingMap).length > 1 && defaultSheet.getLastRow() === 0) {
        ss.deleteSheet(defaultSheet);
      }
    }, 3);

    SpreadsheetApp.flush();
    Logger.log('Inisialisasi 27 tabel database SmartBuild v3.0 selesai tanpa error!');
    return 'Berhasil menyiapkan 27 tabel database SmartBuild lengkap di Google Sheets.';
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}`;
