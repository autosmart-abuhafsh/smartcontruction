/**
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
 * Pilih fungsi `setupSmartBuildDatabase` di toolbar atas Apps Script, lalu klik Run.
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
  // Safe Migration v3.0 — 8 Server-Authoritative Financial Ledger Tables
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

      if ((i + 1) % 6 === 0) {
        SpreadsheetApp.flush();
        Utilities.sleep(120);
      }
    }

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
}
