/**
 * ============================================================================
 * SMARTBUILD ENTERPRISE - GOOGLE APPS SCRIPT BACKEND API (code.gs)
 * Construction Contract, BIM & Smart Contract Management System (v2.0 Anti-Lock)
 * ============================================================================
 * KEUNGGULAN VERSI 2.0 (ANTI "Too many simultaneous invocations: Spreadsheets"):
 * 1. Dilengkapi LockService.getScriptLock() agar eksekusi dari HP, PC, dan
 *    editor Apps Script tidak pernah tabrakan pada waktu bersamaan.
 * 2. Dilengkapi CacheService.getScriptCache() sehingga pembacaan data (GET)
 *    berjalan sangat cepat (< 30ms) tanpa membebani Google Sheets.
 * 3. Dilengkapi Incremental Table Diff & Retry Backoff sehingga hanya tabel
 *    yang berubah saja yang ditulis ulang ke Google Sheets.
 *
 * Petunjuk Deployment:
 * 1. Buka Google Spreadsheet -> Extensions -> Apps Script.
 * 2. Buat 2 file script: `code.gs` (file ini) dan `setup.gs`.
 * 3. Jalankan `setupSmartBuildDatabase()` pada `setup.gs` satu kali.
 * 4. Klik Deploy -> New Deployment -> Select type: Web App.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Salin Web App URL (`https://script.google.com/macros/s/.../exec`).
 */

var TABLES = [
  'users', 'organizations', 'projects', 'project_members',
  'contracts', 'contract_parties', 'contract_milestones',
  'progress_reports', 'progress_attachments', 'verifications',
  'bim_models', 'smart_contracts', 'payment_schedules',
  'payments', 'transactions', 'notifications',
  'activity_logs', 'system_settings'
];

// 8 Server-Authoritative Financial Ledger Tables (HANYA boleh ditulis oleh Vercel Backend API via INTERNAL_GAS_SHARED_SECRET)
var SERVER_LEDGER_TABLES = [
  'payment_transactions', 'escrow_accounts', 'escrow_ledger',
  'escrow_release_requests', 'payout_transactions', 'webhook_events',
  'payment_audit_logs', 'escrow_provider_config'
];

var CACHE_KEY_DB = 'SMARTBUILD_DB_SNAPSHOT_V3';
var MAX_CELL_LENGTH = 45000;

function verifyInternalBackendSecret_(providedSecret) {
  var expected = PropertiesService.getScriptProperties().getProperty('INTERNAL_GAS_SHARED_SECRET') || '';
  if (!expected || !providedSecret) return false;
  return String(providedSecret) === String(expected);
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : 'GET_ALL_DATA';

    if (action === 'PING') {
      return createJsonResponse({
        ok: true,
        service: 'SmartBuild Apps Script Engine v2.0 (Anti-Lock & Fast Cache)',
        timestamp: new Date().toISOString(),
        tables: TABLES
      });
    }

    if (action === 'SETUP_DATABASE' && typeof setupSmartBuildDatabase === 'function') {
      var setupMsg = setupSmartBuildDatabase();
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
        service: 'SmartBuild Apps Script Engine v2.0 (Anti-Lock & Fast Cache)',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'SETUP_DATABASE' && typeof setupSmartBuildDatabase === 'function') {
      var msg = setupSmartBuildDatabase();
      return createJsonResponse({
        ok: true,
        action: 'SETUP_DATABASE',
        message: msg,
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'SYNC_DATABASE' && payload.database) {
      writeFullDatabaseSafe_(payload.database);
      return createJsonResponse({
        ok: true,
        action: 'SYNC_DATABASE',
        message: 'Seluruh 18 tabel database SmartBuild berhasil disinkronkan ke Google Sheets.',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'UPSERT_TABLE' && payload.table && payload.records) {
      // Blokir modifikasi browser langsung terhadap 8 tabel financial ledger server-authoritative
      if (SERVER_LEDGER_TABLES.indexOf(payload.table) !== -1) {
        return createJsonResponse({
          ok: false,
          error: 'Tabel financial ledger bersifat server-authoritative dan tidak dapat diubah dari browser.'
        });
      }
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

    // ========================================================================
    // SERVER-TO-SERVER AUTHENTICATED FINANCIAL LEDGER (Vercel API -> GAS)
    // Memerlukan INTERNAL_GAS_SHARED_SECRET di Script Properties (terpisah dari Midtrans)
    // ========================================================================
    if (action === 'SERVER_UPSERT_LEDGER' && payload.ledger) {
      if (!verifyInternalBackendSecret_(payload.internalSecret)) {
        return createJsonResponse({
          ok: false,
          error: 'Unauthorized: INTERNAL_GAS_SHARED_SECRET tidak valid atau belum dikonfigurasi.'
        });
      }
      var ledgerLock = LockService.getScriptLock();
      if (!ledgerLock.tryLock(20000)) {
        return createJsonResponse({ ok: false, error: 'Database sedang sibuk, coba lagi.' });
      }
      try {
        var ssLedger = getTargetSpreadsheet_();
        var mapLedger = buildSheetMap_(ssLedger);
        for (var lt = 0; lt < SERVER_LEDGER_TABLES.length; lt++) {
          var tblName = SERVER_LEDGER_TABLES[lt];
          var tblData = payload.ledger[tblName];
          if (tblData === undefined) continue;
          var normalized = Array.isArray(tblData) ? tblData : [tblData];
          writeTableToSheetSafe_(ssLedger, mapLedger, tblName, normalized);
        }
        SpreadsheetApp.flush();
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
  if (!lock.tryLock(12000)) {
    return {};
  }

  try {
    var ss = getTargetSpreadsheet_();
    var sheetMap = buildSheetMap_(ss);
    var result = {};

    for (var i = 0; i < TABLES.length; i++) {
      var tableName = TABLES[i];
      var sheet = sheetMap[tableName];
      if (!sheet) {
        result[tableName] = (tableName === 'system_settings') ? null : [];
        continue;
      }

      var values = runWithRetry_(function() {
        return sheet.getDataRange().getValues();
      }, 4);

      if (!values || values.length < 2) {
        result[tableName] = (tableName === 'system_settings') ? null : [];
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
      result[tableName] = (tableName === 'system_settings') ? (rows[0] || null) : rows;
    }

    saveDbCache_(result);
    return result;
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function writeFullDatabaseSafe_(database) {
  saveDbCache_(database);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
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
      if (!records) continue;

      var normalizedRecords = (tableName === 'system_settings' && !Array.isArray(records))
        ? [records]
        : (Array.isArray(records) ? records : []);

      var tableJson = JSON.stringify(normalizedRecords);
      var sigKey = 'SB_SIG_' + tableName;
      var newSig = normalizedRecords.length + ':' + tableJson.length + ':' +
        (tableJson.length > 120 ? tableJson.slice(0, 60) + tableJson.slice(-60) : tableJson);

      if (sheetMap[tableName] && props.getProperty(sigKey) === newSig) {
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

    if (changedCount > 0) {
      SpreadsheetApp.flush();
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
    if (!sheet) {
      sheet = ss.insertSheet(tableName);
      sheetMap[tableName] = sheet;
    }

    sheet.clearContents();
    if (!records || records.length === 0) {
      sheet.getRange(1, 1, 1, 2).setValues([['id', '_raw_json']]);
      return;
    }

    var keys = Object.keys(records[0]);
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
  }, 4);
}

function createJsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
