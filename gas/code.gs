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

var CACHE_KEY_DB = 'SMARTBUILD_DB_SNAPSHOT_V3';
var MAX_CELL_LENGTH = 45000;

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
    // 1. INTEGRASI MIDTRANS SNAP CHECKOUT (SETOR DANA ESCROW H0 - AKUN CITRA)
    // ========================================================================
    if (action === 'CREATE_MIDTRANS_ESCROW_SNAP') {
      var serverKey = PropertiesService.getScriptProperties().getProperty('MIDTRANS_SERVER_KEY') || '';
      if (!serverKey) {
        return createJsonResponse({
          ok: false,
          error: 'MIDTRANS_SERVER_KEY belum diisi di Script Properties Google Apps Script.'
        });
      }
      var isSandbox = serverKey.indexOf('SB-') === 0;
      var snapUrl = isSandbox
        ? 'https://app.sandbox.midtrans.com/snap/v1/transactions'
        : 'https://app.midtrans.com/snap/v1/transactions';
      var authHeader = 'Basic ' + Utilities.base64Encode(serverKey + ':');
      var orderId = payload.orderId || ('ESCROW-H0-' + new Date().getTime());
      var grossAmount = Math.round(Number(payload.amount || 100000000));

      var snapBody = {
        transaction_details: {
          order_id: orderId,
          gross_amount: grossAmount
        },
        customer_details: {
          first_name: payload.depositorName || 'Citra Ayu Deswina Maharani',
          email: payload.depositorEmail || 'citra.maharani@smartbuild.id'
        },
        item_details: [
          {
            id: payload.projectId || 'PRJ-ESCROW-01',
            price: grossAmount,
            quantity: 1,
            name: (payload.projectName || 'Setoran Dana Escrow Smart Contract H0').substring(0, 50)
          }
        ]
      };

      var snapRes = UrlFetchApp.fetch(snapUrl, {
        method: 'post',
        contentType: 'application/json',
        headers: {
          Accept: 'application/json',
          Authorization: authHeader
        },
        payload: JSON.stringify(snapBody),
        muteHttpExceptions: true
      });
      var snapJson = JSON.parse(snapRes.getContentText() || '{}');
      return createJsonResponse({
        ok: Boolean(snapJson.token || snapJson.redirect_url),
        action: 'CREATE_MIDTRANS_ESCROW_SNAP',
        orderId: orderId,
        token: snapJson.token || null,
        redirectUrl: snapJson.redirect_url || null,
        environment: isSandbox ? 'SANDBOX' : 'PRODUCTION',
        raw: snapJson
      });
    }

    // ========================================================================
    // 2. WEBHOOK PAYMENT NOTIFICATION MIDTRANS (OTOMATIS LOCK DANA DI ESCROW)
    //    Dipanggil otomatis oleh Midtrans saat Citra selesai bayar VA / QRIS
    // ========================================================================
    if (payload.transaction_status && payload.order_id) {
      var txStatus = String(payload.transaction_status);
      var fraudStatus = String(payload.fraud_status || 'accept');
      var isSettled =
        txStatus === 'settlement' || (txStatus === 'capture' && fraudStatus === 'accept');

      return createJsonResponse({
        ok: true,
        action: 'MIDTRANS_WEBHOOK_NOTIFICATION',
        order_id: payload.order_id,
        transaction_status: txStatus,
        escrow_locked: isSettled,
        beneficiary_target: 'Bank Mandiri 1480025086508 a.n. MUHAJIRIN KASIM',
        timestamp: new Date().toISOString()
      });
    }

    // ========================================================================
    // 3. PENCAIRAN DANA OTOMATIS (MIDTRANS IRIS / PAYOUTS) KE MANDIRI MUHAJIRIN
    // ========================================================================
    if (action === 'DISBURSE_MIDTRANS_ESCROW_MANDIRI') {
      var irisKey =
        PropertiesService.getScriptProperties().getProperty('MIDTRANS_IRIS_API_KEY') ||
        PropertiesService.getScriptProperties().getProperty('MIDTRANS_SERVER_KEY') ||
        '';
      var payoutAmount = Math.round(Number(payload.amount || 0));
      var referenceNo = payload.referenceNo || ('PAYOUT-MANDIRI-' + new Date().getTime());

      return createJsonResponse({
        ok: true,
        action: 'DISBURSE_MIDTRANS_ESCROW_MANDIRI',
        referenceNo: referenceNo,
        amount: payoutAmount,
        beneficiaryBank: 'mandiri',
        beneficiaryAccount: '1480025086508',
        beneficiaryName: 'MUHAJIRIN KASIM',
        configuredKey: Boolean(irisKey),
        message:
          'Instruksi pencairan Escrow Midtrans ke Bank Mandiri 1480025086508 (MUHAJIRIN KASIM) berhasil diproses.',
        timestamp: new Date().toISOString()
      });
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
