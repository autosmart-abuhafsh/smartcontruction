import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateEscrowSummary,
  calculateMilestoneNominal,
  calculateWeightedProjectProgress,
  canAccessMenu,
  canDeleteProject,
  canPerformAction,
  computeDashboardStats,
  deduplicateById,
  evaluateSmartContractPaymentTrigger,
  formatRupiah,
  generateNextTransactionId,
  generateUniqueId,
  sanitizeSmartBuildDatabase,
  validateMilestonesTotalPercentage,
  verifyOwnerSettingsPassword,
} from './calculations';
import { ContractMilestone, PaymentSchedule, Project, SmartContractConfig } from '../types/smartbuild';
import {
  CODE_GS_SOURCE,
  SETUP_GS_SOURCE,
  isValidAppsScriptUrl,
  prepareDatabaseForCloudSync,
  resolveInitialAppsScriptConfig,
} from '../services/appsScriptService';
import {
  buildOfficialSmartContractA4Html,
  computeEvidenceFingerprint,
  decodeDataUrlText,
  detectEvidencePreviewKind,
  parseCsvPreviewRows,
} from './evidenceA4';
import { INITIAL_DATABASE } from '../data/seedData';

test('INITIAL_DATABASE starts with demo data turned off for manual input mode', () => {
  assert.equal(INITIAL_DATABASE.projects.length, 0);
  assert.equal(INITIAL_DATABASE.contracts.length, 0);
  assert.equal(INITIAL_DATABASE.contract_milestones.length, 0);
  assert.equal(INITIAL_DATABASE.progress_reports.length, 0);
  assert.equal(INITIAL_DATABASE.transactions.length, 0);
  assert.equal(INITIAL_DATABASE.users.length, 4);
  assert.equal(INITIAL_DATABASE.organizations.length, 4);
});

test('verifyOwnerSettingsPassword validates website owner password 2026', () => {
  assert.equal(verifyOwnerSettingsPassword('2026'), true);
  assert.equal(verifyOwnerSettingsPassword(' 2026 '), true);
  assert.equal(verifyOwnerSettingsPassword('2025'), false);
  assert.equal(verifyOwnerSettingsPassword(''), false);
});

test('generateUniqueId and generateNextTransactionId never produce duplicate React keys', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const id = generateUniqueId('item');
    assert.equal(seen.has(id), false, `Duplicate ID generated: ${id}`);
    seen.add(id);
  }

  const nextTrx = generateNextTransactionId([
    { id: 'TRX-DEMO-2026-001' },
    { id: 'TRX-DEMO-2026-003' },
  ]);
  assert.equal(nextTrx, 'TRX-DEMO-2026-004');
});

test('deduplicateById and sanitizeSmartBuildDatabase remove empty rows, duplicate keys, and legacy demo rows', () => {
  const dirtyList = [
    { id: 'usr-1', name: 'A' },
    { id: 'usr-1', name: 'A-updated' },
    { id: '', name: '' },
    { id: '', name: 'No ID User' },
  ];
  const cleanList = deduplicateById(dirtyList, 'usr');
  assert.equal(cleanList.length, 2);
  assert.equal(cleanList[0].id, 'usr-1');
  assert.equal(cleanList[0].name, 'A');
  assert.equal(cleanList[1].name, 'No ID User');
  assert.ok(cleanList[1].id.startsWith('usr-'));

  const dirtyDb = {
    ...INITIAL_DATABASE,
    projects: [
      { id: 'prj-001', name: 'Legacy Demo Project', isDemo: true } as Project,
      { id: 'prj-manual-1', name: 'Proyek Manual Baru', isDemo: false } as Project,
    ],
    transactions: [
      {
        id: 'TRX-MANUAL-2026-001',
        date: '2026-11-29',
        projectId: 'prj-manual-1',
        projectName: 'Proyek Manual Baru',
        milestoneName: 'Setoran Dana Escrow',
        sender: 'Citra Ayu Deswina Maharani',
        receiver: 'Smart Contract Escrow Vault',
        nominal: 100000000,
        paymentMethod: 'Setoran Escrow Smart Contract' as const,
        status: 'Berhasil' as const,
        txHash: '0x123',
        isDemo: false,
      },
      {
        id: 'TRX-MANUAL-2026-001',
        date: '2026-11-29',
        projectId: 'prj-manual-1',
        projectName: 'Proyek Manual Baru',
        milestoneName: 'Setoran Dana Escrow',
        sender: 'Citra Ayu Deswina Maharani',
        receiver: 'Smart Contract Escrow Vault',
        nominal: 100000000,
        paymentMethod: 'Setoran Escrow Smart Contract' as const,
        status: 'Berhasil' as const,
        txHash: '0x123',
        isDemo: false,
      },
    ],
  };
  const sanitized = sanitizeSmartBuildDatabase(dirtyDb, INITIAL_DATABASE);
  assert.equal(sanitized.projects.length, 1);
  assert.equal(sanitized.projects[0].id, 'prj-manual-1');
  assert.equal(sanitized.transactions.length, 1);
});

test('calculateEscrowSummary computes deposited, released, and locked escrow balances accurately', () => {
  const sc: SmartContractConfig = {
    id: 'sc-manual-1',
    projectId: 'prj-manual-1',
    projectName: 'Pembangunan Rumah Manual',
    contractId: 'ctr-manual-1',
    contractAddress: '0xESCROW_VAULT',
    networkName: 'SmartBuild Local Simulation Ledger (DEMO)',
    deploymentStatus: 'Active (Simulasi Fungsional MVP)',
    autoReleaseOnVerification: true,
    requireClientCoSign: false,
    escrowTotalDeposited: 100000000,
    escrowDeposits: [
      {
        id: 'esc-1',
        projectId: 'prj-manual-1',
        projectName: 'Pembangunan Rumah Manual',
        contractId: 'ctr-manual-1',
        depositorName: 'Citra Ayu Deswina Maharani',
        depositorRole: 'Pengguna Jasa / Penyedia Dana',
        amount: 100000000,
        paymentMethod: 'Transfer Escrow Smart Contract (Bank Mandiri)',
        sourceBank: 'Bank Mandiri',
        sourceAccountNumber: '1480098877665',
        escrowVaultAddress: '0xESCROW_VAULT',
        depositDate: '2026-11-29',
        notes: 'Setoran H0 100%',
        txHash: '0xESCROW123',
        status: 'Terkunci di Escrow',
      },
    ],
    lastTxHash: '0xESCROW123',
    executionLogs: [],
  };
  const schedules: PaymentSchedule[] = [
    {
      id: 'ps-1',
      contractId: 'ctr-manual-1',
      projectId: 'prj-manual-1',
      projectName: 'Pembangunan Rumah Manual',
      milestoneId: 'ms-1',
      termNumber: 1,
      milestoneName: 'Tahap 1: Pondasi',
      percentage: 25,
      nominal: 25000000,
      status: 'Berhasil',
      approvedByClient: true,
      isDemo: false,
    },
  ];
  const summary = calculateEscrowSummary(sc, schedules);
  assert.equal(summary.totalDeposited, 100000000);
  assert.equal(summary.totalReleased, 25000000);
  assert.equal(summary.lockedBalance, 75000000);
  assert.equal(summary.depositsCount, 1);
});

test('isValidAppsScriptUrl and resolveInitialAppsScriptConfig validate Google Apps Script Web App URLs', () => {
  const validUrl = 'https://script.google.com/macros/s/AKfycbz1234567890abcdef/exec';
  assert.equal(isValidAppsScriptUrl(validUrl), true);
  assert.equal(
    isValidAppsScriptUrl('https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec'),
    false
  );
  assert.equal(isValidAppsScriptUrl('https://example.com/api'), false);
  assert.equal(isValidAppsScriptUrl(''), false);

  const resolved = resolveInitialAppsScriptConfig(
    JSON.stringify({ webAppUrl: validUrl, autoSync: true })
  );
  assert.equal(resolved.webAppUrl, validUrl);
  assert.equal(resolved.autoSync, true);
});

test('formatRupiah formats Indonesian currency accurately', () => {
  assert.equal(formatRupiah(100000000), 'Rp100.000.000');
  assert.equal(formatRupiah(25000000), 'Rp25.000.000');
});

test('calculateMilestoneNominal computes exact payment termin from contract value', () => {
  assert.equal(calculateMilestoneNominal(100000000, 25), 25000000);
  assert.equal(calculateMilestoneNominal(100000000, 30), 30000000);
  assert.equal(calculateMilestoneNominal(100000000, 20), 20000000);
});

test('validateMilestonesTotalPercentage enforces 100% total weight', () => {
  const valid = validateMilestonesTotalPercentage([25, 30, 25, 20]);
  assert.equal(valid.valid, true);
  assert.equal(valid.total, 100);

  const invalid = validateMilestonesTotalPercentage([25, 30, 25, 10]);
  assert.equal(invalid.valid, false);
  assert.equal(invalid.total, 90);
});

test('calculateWeightedProjectProgress calculates 60% for Gedung Aula PRD specification', () => {
  const milestones: ContractMilestone[] = [
    {
      id: 'm1',
      contractId: 'c1',
      projectId: 'p1',
      order: 1,
      name: 'Pondasi',
      description: 'Pekerjaan pondasi',
      weightPercentage: 25,
      targetProgress: 100,
      realizedProgress: 100,
      nominalValue: 25000000,
      dueDate: '2026-09-01',
      status: 'Selesai',
    },
    {
      id: 'm2',
      contractId: 'c1',
      projectId: 'p1',
      order: 2,
      name: 'Struktur',
      description: 'Pekerjaan struktur',
      weightPercentage: 30,
      targetProgress: 100,
      realizedProgress: 100,
      nominalValue: 30000000,
      dueDate: '2026-10-01',
      status: 'Selesai',
    },
    {
      id: 'm3',
      contractId: 'c1',
      projectId: 'p1',
      order: 3,
      name: 'Dinding dan Atap',
      description: 'Pekerjaan dinding dan atap',
      weightPercentage: 25,
      targetProgress: 100,
      realizedProgress: 20,
      nominalValue: 25000000,
      dueDate: '2026-11-15',
      status: 'Dalam Proses',
    },
    {
      id: 'm4',
      contractId: 'c1',
      projectId: 'p1',
      order: 4,
      name: 'Finishing',
      description: 'Penyelesaian akhir',
      weightPercentage: 20,
      targetProgress: 100,
      realizedProgress: 0,
      nominalValue: 20000000,
      dueDate: '2026-12-20',
      status: 'Belum Dimulai',
    },
  ];
  assert.equal(calculateWeightedProjectProgress(milestones), 60);
});

test('RBAC menu and action permissions allow Citra and Contractor to deposit escrow and upload evidence', () => {
  assert.equal(canAccessMenu('super_admin', 'users'), true);
  assert.equal(canAccessMenu('client', 'users'), false);
  assert.equal(canAccessMenu('verifikator', 'payments'), false);
  assert.equal(canAccessMenu('verifikator', 'verification'), true);

  assert.equal(canPerformAction('contractor', 'submit_progress'), true);
  assert.equal(canPerformAction('client', 'submit_progress'), true);
  assert.equal(canPerformAction('client', 'deposit_escrow'), true);
  assert.equal(canPerformAction('contractor', 'deposit_escrow'), true);
  assert.equal(canPerformAction('verifikator', 'verify_progress'), true);
  assert.equal(canPerformAction('contractor', 'verify_progress'), false);
});

test('evaluateSmartContractPaymentTrigger transitions payment state after verification approval', () => {
  assert.equal(
    evaluateSmartContractPaymentTrigger('Disetujui', 100, 'Menunggu verifikasi', true),
    'Siap dibayarkan'
  );
  assert.equal(
    evaluateSmartContractPaymentTrigger('Ditolak', 0, 'Menunggu verifikasi', true),
    'Belum memenuhi syarat'
  );
});

test('canDeleteProject blocks active projects and allows Draft/Dibatalkan projects', () => {
  const activeProject = { status: 'Dalam pengerjaan' } as Project;
  assert.equal(canDeleteProject(activeProject, true).allowed, false);

  const draftProject = { status: 'Draft' } as Project;
  assert.equal(canDeleteProject(draftProject, false).allowed, true);
});

test('computeDashboardStats aggregates financial and progress KPIs correctly', () => {
  const projects = [
    { status: 'Dalam pengerjaan', contractValue: 100000000, overallProgress: 60 },
    { status: 'Aktif', contractValue: 200000000, overallProgress: 20 },
  ] as Project[];
  const schedules = [
    { nominal: 25000000, status: 'Berhasil' },
    { nominal: 30000000, status: 'Berhasil' },
    { nominal: 25000000, status: 'Menunggu verifikasi' },
  ] as PaymentSchedule[];

  const stats = computeDashboardStats(projects, 2, schedules, 1);
  assert.equal(stats.totalProjects, 2);
  assert.equal(stats.activeProjects, 2);
  assert.equal(stats.totalContractValue, 300000000);
  assert.equal(stats.totalPaidAmount, 55000000);
  assert.equal(stats.totalPendingPaymentAmount, 25000000);
  assert.equal(stats.averageProgress, 40);
  assert.equal(stats.pendingVerificationsCount, 1);
});

test('CODE_GS_SOURCE and SETUP_GS_SOURCE are valid JS, use LockService, and preserve uploaded evidence within 32KB', () => {
  assert.doesNotThrow(() => new Function(CODE_GS_SOURCE));
  assert.doesNotThrow(() => new Function(SETUP_GS_SOURCE));

  assert.equal(CODE_GS_SOURCE.includes('LockService.getScriptLock()'), true);
  assert.equal(CODE_GS_SOURCE.includes('CacheService.getScriptCache()'), true);
  assert.equal(SETUP_GS_SOURCE.includes('LockService.getScriptLock()'), true);
  assert.equal(SETUP_GS_SOURCE.includes('SpreadsheetApp.flush()'), true);

  const healed = resolveInitialAppsScriptConfig(
    JSON.stringify({
      webAppUrl:
        'https://script.google.com/macros/s/AKfycbwdv2cp5gQ40SLV82md2QxuuVnYQKX52HOJm9qn8g4LIWjUGOnEGXRPVimSyM0C5HRd7A/exec',
      autoSync: true,
      connectionStatus: 'error',
      lastMessage: 'Koneksi ke Google Apps Script gagal: Failed to fetch',
    })
  );
  assert.equal(healed.connectionStatus, 'connected');
  assert.equal(healed.lastMessage.includes('Failed to fetch'), false);

  const dbWithAttachment = {
    ...INITIAL_DATABASE,
    progress_attachments: [
      {
        id: 'att-real-1',
        reportId: 'rep-real-1',
        fileName: 'Bukti_Foto_HP.jpg',
        fileType: 'Foto Dokumentasi' as const,
        fileSize: '45 KB',
        uploadedAt: '2026-11-29',
        fileDataUrl: 'data:image/jpeg;base64,ABC123DEF456',
      },
    ],
  };
  const compacted = prepareDatabaseForCloudSync(dbWithAttachment);
  assert.equal(
    compacted.progress_attachments[0].fileDataUrl,
    'data:image/jpeg;base64,ABC123DEF456'
  );

  // Verify zero duplicate global symbols when pasting BOTH code.gs and setup.gs into Google Apps Script
  assert.equal(CODE_GS_SOURCE.includes('var SMARTBUILD_SCHEMA'), false);
  assert.equal(CODE_GS_SOURCE.includes('function setupSmartBuildDatabase('), false);
  assert.equal(SETUP_GS_SOURCE.includes('var SMARTBUILD_SCHEMA'), true);
  assert.equal(SETUP_GS_SOURCE.includes('function setupSmartBuildDatabase('), true);
  assert.doesNotThrow(() => new Function(`${CODE_GS_SOURCE}\n\n${SETUP_GS_SOURCE}`));
});

test('evidenceA4 detects file preview types, decodes CSV/text, and generates official PT. Autosmart Digital Solution A4 certificate', () => {
  assert.equal(detectEvidencePreviewKind('foto_lapangan.jpg', 'image/jpeg', ''), 'image');
  assert.equal(detectEvidencePreviewKind('berita_acara.pdf', 'application/pdf', ''), 'pdf');
  assert.equal(detectEvidencePreviewKind('rab_tahap1.csv', 'text/csv', ''), 'csv');
  assert.equal(detectEvidencePreviewKind('catatan_inspeksi.txt', 'text/plain', ''), 'text');
  assert.equal(detectEvidencePreviewKind('gambar_kerja.dwg', 'application/acad', ''), 'document');

  const csvBase64 = Buffer.from('Item,Volume,Satuan\nPondasi Batu Kali,45,m3\nSloof Beton,12,m3', 'utf8').toString('base64');
  const decodedCsv = decodeDataUrlText(`data:text/csv;base64,${csvBase64}`);
  assert.ok(decodedCsv && decodedCsv.includes('Pondasi Batu Kali'));
  const rows = parseCsvPreviewRows(decodedCsv || '');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], ['Item', 'Volume', 'Satuan']);

  const fp = computeEvidenceFingerprint('att-1|berita_acara.pdf|2026-12-01');
  assert.ok(fp.startsWith('0x'));
  assert.ok(fp.length >= 26);

  const html = buildOfficialSmartContractA4Html({
    attachment: {
      id: 'att-sc-001',
      reportId: 'rep-sc-001',
      fileName: 'Berita_Acara_Tahap1.pdf',
      fileType: 'Dokumen Teknis',
      fileSize: '128 KB',
      uploadedAt: '2026-12-01',
      uploadedBy: 'Muhajirin Kasim',
    },
    projectName: 'Pembangunan Rumah di Gang Mahanggi Tenggarong',
    milestoneName: 'Tahap 1: Pondasi',
    milestoneProgress: 100,
    termNominal: 25000000,
    clientName: 'Citra Ayu Deswina Maharani',
    contractorName: 'Muhajirin Kasim',
    verificationStatus: 'Disetujui',
    verifierName: 'Ir. Dian Permatasari, MT',
    smartContractTxHash: '0xSMARTCONTRACT999888777',
    paymentStatus: 'Berhasil',
  });

  assert.ok(html.includes('PT. AUTOSMART DIGITAL SOLUTION'));
  assert.ok(html.includes('0115259976'));
  assert.ok(html.includes('Ibu Indah Nilasari, S.Pd'));
  assert.ok(html.includes('Agus Supaat, S.Pd'));
  assert.ok(html.includes('TERVERIFIKASI &amp; DISAHKAN SMART CONTRACT'));
  assert.ok(html.includes('Berita_Acara_Tahap1.pdf'));
  assert.ok(html.includes('size: A4 portrait'));
});

test('gas/code.gs and gas/setup.gs are byte-for-byte identical to CODE_GS_SOURCE and SETUP_GS_SOURCE', () => {
  const diskCode = fs.readFileSync(path.resolve(process.cwd(), 'gas/code.gs'), 'utf8').trim();
  const diskSetup = fs.readFileSync(path.resolve(process.cwd(), 'gas/setup.gs'), 'utf8').trim();

  assert.equal(CODE_GS_SOURCE.trim(), diskCode);
  assert.equal(SETUP_GS_SOURCE.trim(), diskSetup);
});

test('GAS v3.1 setup.gs + code.gs recover automatically from Service Spreadsheets timed out and sync data end-to-end', () => {
  type MockSheet = {
    name: string;
    rows: unknown[][];
    frozenRows: number;
    getName: () => string;
    getLastRow: () => number;
    getFrozenRows: () => number;
    setFrozenRows: (n: number) => void;
    clearContents: () => void;
    getDataRange: () => { getValues: () => unknown[][] };
    getRange: (row: number, col: number, numRows: number, numCols: number) => {
      setValues: (vals: unknown[][]) => void;
      setBackground: (c: string) => unknown;
      setFontColor: (c: string) => unknown;
      setFontWeight: (w: string) => unknown;
    };
  };

  let injectedTimeoutsRemaining = 2;
  let totalSetValuesCalls = 0;
  const sheetStore = new Map<string, MockSheet>();

  const createSheet = (name: string): MockSheet => {
    const sh: MockSheet = {
      name,
      rows: [],
      frozenRows: 0,
      getName: () => sh.name,
      getLastRow: () => sh.rows.length,
      getFrozenRows: () => sh.frozenRows,
      setFrozenRows: (n: number) => {
        sh.frozenRows = n;
      },
      clearContents: () => {
        sh.rows = [];
      },
      getDataRange: () => ({
        getValues: () => (sh.rows.length > 0 ? sh.rows : [['']]),
      }),
      getRange: (_row: number, _col: number, _numRows: number, _numCols: number) => {
        const rangeObj = {
          setValues: (vals: unknown[][]) => {
            totalSetValuesCalls++;
            if (injectedTimeoutsRemaining > 0) {
              injectedTimeoutsRemaining--;
              throw new Error(
                'Exception: Service Spreadsheets timed out while accessing document with id 1sHiUniRNB7vhMyGYtBccjjaekp-gxTS_s5g6_yeg7ow.'
              );
            }
            sh.rows = vals.map((r) => [...r]);
          },
          setBackground: () => rangeObj,
          setFontColor: () => rangeObj,
          setFontWeight: () => rangeObj,
        };
        return rangeObj;
      },
    };
    return sh;
  };

  // Start with a default empty Sheet1 like a fresh Google Spreadsheet
  sheetStore.set('Sheet1', createSheet('Sheet1'));

  const mockSpreadsheet = {
    getId: () => '1sHiUniRNB7vhMyGYtBccjjaekp-gxTS_s5g6_yeg7ow',
    getSheets: () => Array.from(sheetStore.values()),
    getSheetByName: (name: string) => sheetStore.get(name) || null,
    insertSheet: (name: string) => {
      if (sheetStore.has(name)) {
        throw new Error(`A sheet with the name "${name}" already exists.`);
      }
      const created = createSheet(name);
      sheetStore.set(name, created);
      return created;
    },
    deleteSheet: (sh: MockSheet) => {
      sheetStore.delete(sh.getName());
    },
  };

  const propStore: Record<string, string> = {};
  const cacheStore: Record<string, string> = {};
  const logs: string[] = [];

  const mockEnv = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
      create: () => mockSpreadsheet,
      flush: () => {},
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => (k in propStore ? propStore[k] : null),
        setProperty: (k: string, v: string) => {
          propStore[k] = String(v);
        },
        getProperties: () => ({ ...propStore }),
        setProperties: (obj: Record<string, string>) => {
          Object.assign(propStore, obj);
        },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => (k in cacheStore ? cacheStore[k] : null),
        put: (k: string, v: string) => {
          cacheStore[k] = String(v);
        },
        remove: (k: string) => {
          delete cacheStore[k];
        },
      }),
    },
    Utilities: {
      sleep: () => {},
    },
    Logger: {
      log: (m: string) => logs.push(String(m)),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return text;
        },
      }),
    },
    MailApp: {
      sendEmail: () => {},
    },
  };

  const runner = new Function(
    ...Object.keys(mockEnv),
    `${CODE_GS_SOURCE}\n\n${SETUP_GS_SOURCE}\nreturn { setupSmartBuildDatabase, doGet, doPost };`
  );
  const gas = runner(...Object.values(mockEnv)) as {
    setupSmartBuildDatabase: () => string;
    doGet: (e: unknown) => { getContent: () => string };
    doPost: (e: unknown) => { getContent: () => string };
  };

  // Run 1: Should survive 2 injected Google Sheets timeouts, create all 27 sheets, and remove empty Sheet1
  const firstRunMsg = gas.setupSmartBuildDatabase();
  assert.ok(firstRunMsg.includes('SmartBuild v3.1'), firstRunMsg);
  assert.equal(sheetStore.has('Sheet1'), false);
  assert.equal(sheetStore.size, 27);
  assert.equal(injectedTimeoutsRemaining, 0);

  // Run 2: Should skip all 27 existing sheets with ZERO setValues write RPCs
  const writesBeforeSecondRun = totalSetValuesCalls;
  const secondRunMsg = gas.setupSmartBuildDatabase();
  assert.ok(secondRunMsg.includes('Sudah siap: 27'), secondRunMsg);
  assert.equal(totalSetValuesCalls, writesBeforeSecondRun);

  // PING via doGet should report setupLinked: true and 27 tables
  const pingJson = JSON.parse(gas.doGet({ parameter: { action: 'PING' } }).getContent());
  assert.equal(pingJson.ok, true);
  assert.equal(pingJson.setupLinked, true);
  assert.equal(pingJson.tables.length, 27);

  // SYNC_DATABASE via doPost + GET_ALL_DATA via doGet should round-trip records
  const syncPayload = {
    action: 'SYNC_DATABASE',
    database: {
      ...INITIAL_DATABASE,
      projects: [
        {
          id: 'prj-kalimantan-1',
          code: 'SB-KLM-01',
          name: 'Pembangunan Gedung Kalimantan',
          status: 'Aktif',
          contractValue: 250000000,
          overallProgress: 25,
          isDemo: false,
        },
      ],
      activity_logs: [
        {
          id: 'log-1',
          timestamp: '2026-12-01 10:00:00',
          actorName: 'Agus Supaat, S.Pd',
          actorRole: 'Super Admin',
          action: 'SYNC_TEST',
          module: 'Database',
          details: 'Uji sinkronisasi Kalimantan',
        },
      ],
    },
  };

  const syncRes = JSON.parse(
    gas.doPost({ postData: { contents: JSON.stringify(syncPayload) } }).getContent()
  );
  assert.equal(syncRes.ok, true);
  assert.ok(syncRes.stats.syncedTables >= 2);

  // Second identical SYNC_DATABASE should skip unchanged tables (0 writes)
  const syncRes2 = JSON.parse(
    gas.doPost({ postData: { contents: JSON.stringify(syncPayload) } }).getContent()
  );
  assert.equal(syncRes2.ok, true);
  assert.equal(syncRes2.stats.syncedTables, 0);

  const readRes = JSON.parse(gas.doGet({ parameter: { action: 'GET_ALL_DATA' } }).getContent());
  assert.equal(readRes.ok, true);
  assert.equal(readRes.data.projects.length, 1);
  assert.equal(readRes.data.projects[0].id, 'prj-kalimantan-1');
  assert.equal(readRes.data.activity_logs.length, 1);
  assert.equal(readRes.data.activity_logs[0].actorName, 'Agus Supaat, S.Pd');
});


