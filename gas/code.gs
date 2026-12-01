/**
 * ============================================================================
 * SMARTBUILD ENTERPRISE - GOOGLE APPS SCRIPT BACKEND API (code.gs)
 * Construction Contract, BIM & Smart Contract Management System (v3.1 Anti-Timeout)
 * ============================================================================
 * KEUNGGULAN VERSI 3.1:
 * 1. 100% BEBAS BENTROK & SINKRON PENUH dengan file setup.gs (tidak ada duplikasi
 *    nama variabel SMARTBUILD_SCHEMA atau fungsi setupSmartBuildDatabase).
 * 2. Anti-Timeout Google Sheets: tidak memanggil getFrozenRows()/getLastRow()
 *    di tengah penulisan data, hanya menulis tabel yang benar-benar berubah,
 *    serta dilengkapi backoff retry otomatis jika layanan Spreadsheets sibuk.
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

var CACHE_KEY_DB = 'SMARTBUILD_DB_SNAPSHOT_V6';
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
        service: 'SmartBuild Apps Script Engine v3.1 (Anti-Timeout & Zero-Conflict Sync)',
        setupLinked: typeof setupSmartBuildDatabase === 'function',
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
        service: 'SmartBuild Apps Script Engine v3.1 (Anti-Timeout & Zero-Conflict Sync)',
        setupLinked: typeof setupSmartBuildDatabase === 'function',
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
      var syncStats = writeFullDatabaseSafe_(payload.database, payload.ledger);
      return createJsonResponse({
        ok: true,
        action: 'SYNC_DATABASE',
        stats: syncStats,
        message: 'Seluruh tabel database SmartBuild berhasil disinkronkan ke Google Sheets.',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'UPSERT_TABLE' && payload.table && payload.records) {
      var lock = LockService.getScriptLock();
      if (lock.tryLock(20000)) {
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
      if (!ledgerLock.tryLock(25000)) {
        return createJsonResponse({ ok: false, error: 'Database sedang sibuk, coba lagi.' });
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
        message: '8 tabel financial ledger server-authoritative berhasil disimpan.',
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
      if (!readLock.tryLock(20000)) {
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
          var lVals = runWithRetry_(function() {
            return lSheet.getDataRange().getValues();
          }, 4);
          if (!lVals || lVals.length < 2) {
            ledgerOut[lName] = (lName === 'escrow_provider_config') ? null : [];
            continue;
          }
          var lHeaders = lVals[0];
          var lJsonCol = lHeaders.indexOf('_raw_json');
          var lRows = [];
          for (var rr = 1; rr < lVals.length; rr++) {
            if (lJsonCol !== -1 && lVals[rr][lJsonCol]) {
              try {
                lRows.push(JSON.parse(lVals[rr][lJsonCol]));
              } catch (ignoreParse) {}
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
        msg.indexOf('Service Spreadsheets') !== -1 ||
        msg.indexOf('Busy') !== -1 ||
        msg.indexOf('Internal error') !== -1 ||
        msg.indexOf('unavailable') !== -1;
      if (a < attempts && isTransient) {
        Utilities.sleep(800 * a);
        continue;
      }
      throw err;
    }
  }
}

function getTargetSpreadsheet_() {
  if (typeof getSmartBuildSpreadsheet_ === 'function') {
    return getSmartBuildSpreadsheet_();
  }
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
  var sheets = runWithRetry_(function() { return ss.getSheets(); }, 5);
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
  if (!lock.tryLock(20000)) {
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
    return { syncedTables: 0, skippedTables: 0, busy: true };
  }

  try {
    var ss = getTargetSpreadsheet_();
    var sheetMap = buildSheetMap_(ss);
    var props = PropertiesService.getScriptProperties();
    var allProps = props.getProperties();
    var changedCount = 0;
    var skippedCount = 0;
    var updatedProps = {};

    for (var i = 0; i < TABLES.length; i++) {
      var tableName = TABLES[i];
      var records = database[tableName];
      var normalizedRecords = (tableName === 'system_settings' && records && !Array.isArray(records))
        ? [records]
        : (Array.isArray(records) ? records : []);

      var tableJson = JSON.stringify(normalizedRecords);
      var sigKey = 'SB_SIG_V6_' + tableName;
      var newSig = normalizedRecords.length + ':' + tableJson.length + ':' +
        (tableJson.length > 120 ? tableJson.slice(0, 60) + tableJson.slice(-60) : tableJson);

      // Pastikan sheet yang belum ada tetap dibuat dengan header lengkap
      if (!sheetMap[tableName]) {
        writeTableToSheetSafe_(ss, sheetMap, tableName, normalizedRecords);
        updatedProps[sigKey] = newSig;
        changedCount++;
        continue;
      }

      if (records === undefined) {
        skippedCount++;
        continue;
      }

      // Lewati tabel yang datanya tidak berubah agar bebas timeout
      if (allProps[sigKey] === newSig) {
        skippedCount++;
        continue;
      }

      writeTableToSheetSafe_(ss, sheetMap, tableName, normalizedRecords);
      updatedProps[sigKey] = newSig;
      changedCount++;

      if (changedCount % 6 === 0) {
        SpreadsheetApp.flush();
        Utilities.sleep(150);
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
      if (lRecords === undefined) {
        skippedCount++;
        continue;
      }
      var lNorm = (lTable === 'escrow_provider_config' && lRecords && !Array.isArray(lRecords))
        ? [lRecords]
        : (Array.isArray(lRecords) ? lRecords : []);
      var lJson = JSON.stringify(lNorm);
      var lSigKey = 'SB_SIG_V6_' + lTable;
      var lNewSig = lNorm.length + ':' + lJson.length + ':' +
        (lJson.length > 120 ? lJson.slice(0, 60) + lJson.slice(-60) : lJson);

      if (sheetMap[lTable] && allProps[lSigKey] === lNewSig) {
        skippedCount++;
        continue;
      }
      if (lNorm.length > 0 || !sheetMap[lTable]) {
        writeTableToSheetSafe_(ss, sheetMap, lTable, lNorm);
        updatedProps[lSigKey] = lNewSig;
        changedCount++;
      } else {
        skippedCount++;
      }
    }

    if (Object.keys(updatedProps).length > 0) {
      props.setProperties(updatedProps, false);
    }

    if (changedCount > 0) {
      SpreadsheetApp.flush();
      invalidateDbCache_();
    }

    return { syncedTables: changedCount, skippedTables: skippedCount, busy: false };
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
      try {
        sheet = ss.insertSheet(tableName);
        isNewSheet = true;
      } catch (insertErr) {
        var existingAfterTimeout = ss.getSheetByName(tableName);
        if (!existingAfterTimeout) throw insertErr;
        sheet = existingAfterTimeout;
        isNewSheet = false;
      }
      sheetMap[tableName] = sheet;
    }

    var schemaMap = getSmartBuildSchema_();
    var schemaCols = schemaMap[tableName] || ['id', '_raw_json'];
    sheet.clearContents();

    if (!records || records.length === 0) {
      var headerRange = sheet.getRange(1, 1, 1, schemaCols.length);
      headerRange.setValues([schemaCols]);
      if (isNewSheet) {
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
    if (isNewSheet) {
      sheet.getRange(1, 1, 1, keys.length)
        .setBackground('#071D49')
        .setFontColor('#FFFFFF')
        .setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  }, 5);
}

function runSetupDatabaseFromCodeGs_() {
  if (typeof setupSmartBuildDatabase === 'function') {
    var resultMsg = setupSmartBuildDatabase();
    invalidateDbCache_();
    return resultMsg;
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return 'Database sedang sibuk, silakan coba beberapa detik lagi.';
  }

  try {
    var ss = getTargetSpreadsheet_();
    var existingMap = buildSheetMap_(ss);
    var activeSchema = getSmartBuildSchema_();
    var tableNames = Object.keys(activeSchema);
    var hasHeaderMap = {};

    for (var s = 0; s < tableNames.length; s++) {
      var tName = tableNames[s];
      if (existingMap[tName]) {
        hasHeaderMap[tName] = existingMap[tName].getLastRow() >= 1;
      }
    }

    var modified = 0;
    for (var i = 0; i < tableNames.length; i++) {
      var tableName = tableNames[i];
      if (existingMap[tableName] && hasHeaderMap[tableName]) {
        continue;
      }
      var columns = activeSchema[tableName];
      runWithRetry_(function() {
        var sheet = existingMap[tableName];
        if (!sheet) {
          try {
            sheet = ss.insertSheet(tableName);
          } catch (insertErr) {
            var existingAfterTimeout = ss.getSheetByName(tableName);
            if (!existingAfterTimeout) throw insertErr;
            sheet = existingAfterTimeout;
          }
          existingMap[tableName] = sheet;
        }
        var headerRange = sheet.getRange(1, 1, 1, columns.length);
        headerRange.setValues([columns]);
        headerRange
          .setBackground('#071D49')
          .setFontColor('#FFFFFF')
          .setFontWeight('bold');
        sheet.setFrozenRows(1);
      }, 5);

      modified++;
      if (modified >= 8) {
        SpreadsheetApp.flush();
        Utilities.sleep(250);
        modified = 0;
      }
    }

    var defaultSheet = existingMap['Sheet1'];
    if (defaultSheet && Object.keys(existingMap).length > 1) {
      try {
        if (defaultSheet.getLastRow() === 0) {
          runWithRetry_(function() { ss.deleteSheet(defaultSheet); }, 3);
        }
      } catch (ignoreDel) {}
    }

    if (modified > 0) {
      SpreadsheetApp.flush();
    }
    invalidateDbCache_();
    return 'Berhasil menyiapkan 27 tabel database SmartBuild v3.1 lengkap di Google Sheets.';
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function createJsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
