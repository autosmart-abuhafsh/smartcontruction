/**
 * ============================================================================
 * SMARTBUILD ENTERPRISE - DATABASE INITIALIZER & SCHEMA SETUP (setup.gs)
 * Construction Contract, BIM & Smart Contract Management System (v3.1 Anti-Timeout)
 * ============================================================================
 * PERBAIKAN VERSI 3.1 (SOLUSI "Service Spreadsheets timed out" & Anti-Lock):
 * 1. Membaca status seluruh sheet 1 kali di awal (sebelum menulis) agar Apps Script
 *    tidak melakukan flush berulang di tengah loop.
 * 2. Sheet yang sudah ada dan sudah memiliki header/data LANGSUNG DILEWATI (0 write RPC)
 *    sehingga eksekusi ulang selesai < 2 detik dan data lama 100% aman.
 * 3. Retry otomatis dengan backoff bertahap + pemulihan ulang otomatis jika Google
 *    Sheets mengalami timeout sesaat, serta 100% sinkron & bebas bentrok dengan code.gs.
 *
 * Cara Menjalankan:
 * Pilih fungsi 'setupSmartBuildDatabase' di toolbar atas Apps Script, lalu klik Run.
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
  // 8 Tabel Buku Besar Keuangan & Pihak Penengah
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
      var isRetryable =
        msg.indexOf('simultaneous') !== -1 ||
        msg.indexOf('Service invoked too many times') !== -1 ||
        msg.indexOf('timed out') !== -1 ||
        msg.indexOf('Service Spreadsheets') !== -1 ||
        msg.indexOf('Busy') !== -1 ||
        msg.indexOf('Internal error') !== -1 ||
        msg.indexOf('unavailable') !== -1;
      if (a < attempts && isRetryable) {
        Utilities.sleep(1000 * a);
        continue;
      }
      throw err;
    }
  }
}

function getSmartBuildSpreadsheet_() {
  return setupRetry_(function() {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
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

function initSingleTableSheet_(ss, existingMap, tableName, columns, hasExistingHeader) {
  var sheet = existingMap[tableName];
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
    existingMap[tableName] = sheet;
  }

  // Jika sheet lama sudah memiliki header/data, lewati penulisan agar tidak membebani Spreadsheet
  if (!isNewSheet && hasExistingHeader) {
    return 'skipped';
  }

  var headerRange = sheet.getRange(1, 1, 1, columns.length);
  headerRange.setValues([columns]);
  headerRange
    .setBackground('#071D49')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold');
  sheet.setFrozenRows(1);

  return isNewSheet ? 'created' : 'header_added';
}

function setupSmartBuildDatabase() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    var busyMsg = 'Database sedang disinkronkan oleh proses lain. Tunggu 5 detik lalu jalankan ulang.';
    Logger.log(busyMsg);
    return busyMsg;
  }

  try {
    var ss = getSmartBuildSpreadsheet_();

    // Tahap 1: Baca seluruh daftar sheet & status barisnya SEBELUM menulis (mencegah flush berulang)
    var existingMap = {};
    var hasHeaderMap = {};
    var sheets = setupRetry_(function() { return ss.getSheets(); }, 5);
    for (var s = 0; s < sheets.length; s++) {
      var sh = sheets[s];
      var shName = sh.getName();
      existingMap[shName] = sh;
      if (SMARTBUILD_SCHEMA[shName]) {
        hasHeaderMap[shName] = sh.getLastRow() >= 1;
      }
    }

    var tableNames = Object.keys(SMARTBUILD_SCHEMA);
    var createdCount = 0;
    var headerAddedCount = 0;
    var skippedCount = 0;
    var modifiedInBatch = 0;
    var retryQueue = [];

    // Tahap 2: Proses pembuatan hanya untuk sheet yang belum ada / masih kosong
    for (var i = 0; i < tableNames.length; i++) {
      var tableName = tableNames[i];
      var columns = SMARTBUILD_SCHEMA[tableName];

      if (existingMap[tableName] && hasHeaderMap[tableName]) {
        skippedCount++;
        continue;
      }

      try {
        var status = setupRetry_(function() {
          return initSingleTableSheet_(ss, existingMap, tableName, columns, !!hasHeaderMap[tableName]);
        }, 4);

        if (status === 'created') createdCount++;
        else if (status === 'header_added') headerAddedCount++;
        else skippedCount++;

        modifiedInBatch++;
        // Flush ringan hanya jika ada minimal 8 sheet baru/diubah agar Google Sheets tidak timeout
        if (modifiedInBatch >= 8) {
          SpreadsheetApp.flush();
          Utilities.sleep(250);
          modifiedInBatch = 0;
        }
      } catch (tableErr) {
        Logger.log('Menunda sementara tabel ' + tableName + ' karena timeout Google Sheets: ' + tableErr);
        retryQueue.push(tableName);
      }
    }

    // Tahap 3: Pemulihan otomatis untuk tabel yang sempat terkena timeout Google Sheets
    if (retryQueue.length > 0) {
      SpreadsheetApp.flush();
      Utilities.sleep(1500);
      for (var r = 0; r < retryQueue.length; r++) {
        var retryName = retryQueue[r];
        var retryCols = SMARTBUILD_SCHEMA[retryName];
        setupRetry_(function() {
          var st = initSingleTableSheet_(ss, existingMap, retryName, retryCols, false);
          if (st === 'created') createdCount++;
          else if (st === 'header_added') headerAddedCount++;
        }, 5);
        SpreadsheetApp.flush();
        Utilities.sleep(200);
      }
    }

    // Hapus Sheet1 default jika masih kosong dan jumlah tabel > 1
    var defaultSheet = existingMap['Sheet1'];
    if (defaultSheet && Object.keys(existingMap).length > 1) {
      try {
        if (defaultSheet.getLastRow() === 0) {
          setupRetry_(function() { ss.deleteSheet(defaultSheet); }, 3);
        }
      } catch (ignoreDel) {}
    }

    if (modifiedInBatch > 0) {
      SpreadsheetApp.flush();
    }

    if (typeof invalidateDbCache_ === 'function') {
      invalidateDbCache_();
    }

    var summary =
      'Berhasil menyiapkan 27 tabel database SmartBuild v3.1 (Baru: ' +
      createdCount +
      ', Header diisi: ' +
      headerAddedCount +
      ', Sudah siap: ' +
      skippedCount +
      ').';
    Logger.log(summary);
    return summary;
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}
