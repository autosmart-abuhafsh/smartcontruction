import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  computeMidtransSignature,
  mapMidtransStatusToPaymentStatus,
  verifyMidtransWebhookSignature,
  signSessionToken,
  verifySessionToken,
  validateBeneficiaryProfile,
  type AuthenticatedSessionUser,
} from './security';
import { getMidtransRuntimeConfig, createMidtransSnapTransaction } from './midtransClient';
import { getEscrowCustodyAdapter, type EscrowCustodyProviderAdapter } from './escrowAdapter';
import { executeContractorPayout, getPayoutRuntimeConfig } from './payoutAdapter';
import { FinancialLedgerEngine } from './ledgerStore';
import {
  handleCreateSession,
  handleGetPaymentConfig,
  handleGetFinancialLedger,
  handleCreateMidtransTransaction,
  handleMidtransNotification,
  handleMidtransStatus,
  handleEscrowReleaseRequest,
  handleEscrowPayout,
  handleCreateXenditInvoice,
  handleSimulateXenditPayment,
  handleXenditWebhook,
  handleXenditStatus,
  handleXenditBalance,
  handleSyncCloudState,
} from './apiHandlers';
import {
  getXenditRuntimeConfig,
  mapBankNameToXenditChannelCode,
  mapXenditInvoiceStatusToPaymentStatus,
  verifyXenditCallbackToken,
} from './xenditClient';

const TEST_ENV_SANDBOX: Record<string, string> = {
  MIDTRANS_MERCHANT_ID: 'G999888777',
  MIDTRANS_CLIENT_KEY: 'SB-Mid-client-test-key',
  MIDTRANS_SERVER_KEY: 'SB-Mid-server-test-secret-key',
  MIDTRANS_SIGNATURE_SECRET_KEY: 'SB-Mid-server-test-secret-key',
  MIDTRANS_IS_PRODUCTION: 'false',
  ESCROW_PROVIDER_NAME: 'UNCONFIGURED',
  ESCROW_PROVIDER_ENABLED: 'false',
  PAYOUT_PROVIDER: 'MIDTRANS_IRIS',
  PAYOUT_PROVIDER_ENABLED: 'false',
  PAYOUT_API_KEY: '',
  PAYOUT_SANDBOX_MODE: 'true',
  SESSION_SECRET: 'test-session-secret-0123456789abcdef',
};

async function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => Promise<T> | T): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    prev[key] = process.env[key];
    const nextVal = overrides[key];
    if (nextVal === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = nextVal;
    }
  }
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(overrides)) {
      if (prev[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev[key];
      }
    }
  }
}

const CLIENT_ACTOR: AuthenticatedSessionUser = {
  userId: 'usr-client',
  name: 'Citra Ayu Deswina Maharani',
  email: 'citra.maharani@owner.id',
  role: 'client',
  issuedAt: Date.now(),
  expiresAt: Date.now() + 3600_000,
};

const ADMIN_ACTOR: AuthenticatedSessionUser = {
  userId: 'usr-admin',
  name: 'Super Admin SmartBuild',
  email: 'admin@smartbuild.id',
  role: 'super_admin',
  issuedAt: Date.now(),
  expiresAt: Date.now() + 3600_000,
};

function makeSuccessMidtransFetch(statusOverride = 'settlement'): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/snap/v1/transactions')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        transaction_details?: { order_id?: string };
      };
      return new Response(
        JSON.stringify({
          token: `snap-token-${body.transaction_details?.order_id || 'test'}`,
          redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${
            body.transaction_details?.order_id || 'test'
          }`,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/status')) {
      const orderId = url.split('/v2/')[1]?.split('/status')[0] || 'SB-UNKNOWN';
      return new Response(
        JSON.stringify({
          order_id: orderId,
          merchant_id: 'G999888777',
          status_code: statusOverride === 'pending' ? '201' : '200',
          transaction_status: statusOverride,
          fraud_status: 'accept',
          gross_amount: '100000000.00',
          payment_type: 'bank_transfer',
          transaction_id: `mt-tx-${orderId}`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ status_message: 'Not Found' }), { status: 404 });
  }) as typeof fetch;
}

function makeMockConfirmedEscrowAdapter(): EscrowCustodyProviderAdapter {
  return {
    getInfo() {
      return {
        providerName: 'BANK_ESCROW_SANDBOX_MOCK',
        providerStatus: 'SANDBOX_CONNECTED',
        enabled: true,
        custodyHolderLabel: 'Bank Mitra Escrow Sandbox',
        notice: 'Mitra Escrow Sandbox terhubung untuk pengujian otomatis.',
      };
    },
    async verifyCustodyHold(input) {
      return {
        confirmed: true,
        custodyStatus: 'HELD_CONFIRMED',
        custodyReference: `ESC-HOLD-${input.orderId}`,
        custodyHolderName: 'Bank Mitra Escrow Sandbox',
        heldAt: new Date().toISOString(),
        reason: 'Dana terkonfirmasi ditahan di rekening escrow mitra.',
      };
    },
    async submitReleaseInstruction(input) {
      return {
        approvedByProvider: true,
        custodyStatus: 'RELEASE_REQUESTED',
        providerReleaseRef: `ESC-REL-${input.releaseRequestId}`,
        reason: 'Permintaan pencairan disetujui mitra escrow.',
      };
    },
  };
}

test('1. Midtrans config defaults to Sandbox URLs when MIDTRANS_IS_PRODUCTION=false', async () => {
  await withEnv(TEST_ENV_SANDBOX, () => {
    const cfg = getMidtransRuntimeConfig();
    assert.equal(cfg.configured, true);
    assert.equal(cfg.isProduction, false);
    assert.equal(cfg.snapApiUrl, 'https://app.sandbox.midtrans.com/snap/v1/transactions');
    assert.equal(cfg.coreApiBaseUrl, 'https://api.sandbox.midtrans.com');
    assert.equal(cfg.snapJsUrl, 'https://app.sandbox.midtrans.com/snap/snap.js');
  });

  await withEnv({ ...TEST_ENV_SANDBOX, MIDTRANS_IS_PRODUCTION: 'true' }, () => {
    const prodCfg = getMidtransRuntimeConfig();
    assert.equal(prodCfg.isProduction, true);
    assert.equal(prodCfg.snapApiUrl, 'https://app.midtrans.com/snap/v1/transactions');
  });
});

test('2. Midtrans Snap order rejects client-tampered requestedAmount and computes authoritative server amount', async () => {
  await withEnv(TEST_ENV_SANDBOX, async () => {
    const engine = new FinancialLedgerEngine();

    // Tampered requestedAmount=1 vs 25% of 100,000,000 (25,000,000) MUST be rejected
    const tampered = await engine.createMidtransOrder(
      CLIENT_ACTOR,
      {
        projectId: 'prj-001',
        projectName: 'Pembangunan Rumah Gang Mahanggi',
        contractId: 'ctr-001',
        contractNumber: 'KTR/SB/2026/001',
        contractTotalValue: 100000000,
        milestoneId: 'ms-1',
        milestonePercentage: 25,
        requestedAmount: 1,
      },
      makeSuccessMidtransFetch()
    );
    assert.equal(tampered.ok, false);
    assert.equal(tampered.code, 'AMOUNT_MISMATCH');

    // Valid server-computed amount succeeds and returns real snapToken
    const valid = await engine.createMidtransOrder(
      CLIENT_ACTOR,
      {
        projectId: 'prj-001',
        projectName: 'Pembangunan Rumah Gang Mahanggi',
        contractId: 'ctr-001',
        contractNumber: 'KTR/SB/2026/001',
        contractTotalValue: 100000000,
        milestoneId: 'ms-1',
        milestonePercentage: 25,
        enabledPayments: ['qris', 'echannel'],
      },
      makeSuccessMidtransFetch()
    );
    assert.equal(valid.ok, true);
    assert.ok(valid.transaction?.orderId.startsWith('SB-PAY-'));
    assert.ok(valid.snapToken?.startsWith('snap-token-SB-PAY-'));
    assert.equal(valid.transaction?.amount, 25000000);
    assert.equal(valid.transaction?.paymentStatus, 'PENDING');
    assert.equal(valid.transaction?.custodyStatus, 'NOT_CONFIGURED');
    assert.equal(valid.transaction?.payoutStatus, 'NOT_REQUESTED');
  });
});

test('3. Midtrans SHA-512 signature verification accepts valid and rejects tampered signatures', () => {
  const sig = computeMidtransSignature(
    'SB-ORDER-1',
    '200',
    '25000000.00',
    'SB-Mid-server-test-secret-key'
  );
  assert.equal(
    verifyMidtransWebhookSignature({
      orderId: 'SB-ORDER-1',
      statusCode: '200',
      grossAmount: '25000000.00',
      signatureKey: sig,
      serverKey: 'SB-Mid-server-test-secret-key',
    }),
    true
  );
  assert.equal(
    verifyMidtransWebhookSignature({
      orderId: 'SB-ORDER-1',
      statusCode: '200',
      grossAmount: '25000000.00',
      signatureKey: 'deadbeef'.repeat(16),
      serverKey: 'SB-Mid-server-test-secret-key',
    }),
    false
  );
});

test('4. All 9 Midtrans statuses map accurately including capture challenge vs accept', () => {
  assert.equal(mapMidtransStatusToPaymentStatus('pending'), 'PENDING');
  assert.equal(mapMidtransStatusToPaymentStatus('settlement'), 'PAID');
  assert.equal(mapMidtransStatusToPaymentStatus('capture', 'accept'), 'PAID');
  assert.equal(mapMidtransStatusToPaymentStatus('capture', 'challenge'), 'PENDING');
  assert.equal(mapMidtransStatusToPaymentStatus('deny'), 'FAILED');
  assert.equal(mapMidtransStatusToPaymentStatus('cancel'), 'FAILED');
  assert.equal(mapMidtransStatusToPaymentStatus('failure'), 'FAILED');
  assert.equal(mapMidtransStatusToPaymentStatus('expire'), 'EXPIRED');
  assert.equal(mapMidtransStatusToPaymentStatus('refund'), 'REFUNDED');
  assert.equal(mapMidtransStatusToPaymentStatus('partial_refund'), 'REFUNDED');
});

test('5. Webhook rejects invalid signature, wrong merchant_id, mismatched gross_amount, and unknown order_id', async () => {
  await withEnv(TEST_ENV_SANDBOX, async () => {
    const engine = new FinancialLedgerEngine();
    const created = await engine.createMidtransOrder(
      CLIENT_ACTOR,
      {
        projectId: 'prj-1',
        projectName: 'Proyek A',
        contractId: 'ctr-1',
        contractTotalValue: 100000000,
      },
      makeSuccessMidtransFetch()
    );
    const orderId = created.transaction!.orderId;

    // Invalid signature -> 401
    const badSig = await engine.processMidtransWebhook(
      {
        order_id: orderId,
        merchant_id: 'G999888777',
        status_code: '200',
        gross_amount: '100000000.00',
        transaction_status: 'settlement',
        signature_key: '0'.repeat(128),
      },
      { skipRemoteStatusRecheck: true }
    );
    assert.equal(badSig.ok, false);
    assert.equal(badSig.httpStatus, 401);

    // Wrong merchant_id -> 403
    const sigMerchant = computeMidtransSignature(
      orderId,
      '200',
      '100000000.00',
      TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY
    );
    const badMerchant = await engine.processMidtransWebhook(
      {
        order_id: orderId,
        merchant_id: 'G000000000',
        status_code: '200',
        gross_amount: '100000000.00',
        transaction_status: 'settlement',
        signature_key: sigMerchant,
      },
      { skipRemoteStatusRecheck: true }
    );
    assert.equal(badMerchant.ok, false);
    assert.equal(badMerchant.httpStatus, 403);

    // Mismatched gross_amount -> 400
    const sigBadAmt = computeMidtransSignature(
      orderId,
      '200',
      '50000.00',
      TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY
    );
    const badAmount = await engine.processMidtransWebhook(
      {
        order_id: orderId,
        merchant_id: 'G999888777',
        status_code: '200',
        gross_amount: '50000.00',
        transaction_status: 'settlement',
        signature_key: sigBadAmt,
      },
      { skipRemoteStatusRecheck: true }
    );
    assert.equal(badAmount.ok, false);
    assert.equal(badAmount.httpStatus, 400);

    // Unknown order_id -> 404
    const sigUnknown = computeMidtransSignature(
      'SB-DOES-NOT-EXIST',
      '200',
      '100000000.00',
      TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY
    );
    const unknownOrder = await engine.processMidtransWebhook(
      {
        order_id: 'SB-DOES-NOT-EXIST',
        merchant_id: 'G999888777',
        status_code: '200',
        gross_amount: '100000000.00',
        transaction_status: 'settlement',
        signature_key: sigUnknown,
      },
      { skipRemoteStatusRecheck: true }
    );
    assert.equal(unknownOrder.ok, false);
    assert.equal(unknownOrder.httpStatus, 404);
  });
});

test('6. Pending stays PENDING, settlement sets PAID but NEVER fakes HELD_CONFIRMED without escrow provider, and duplicate webhook is idempotent', async () => {
  await withEnv(TEST_ENV_SANDBOX, async () => {
    const engine = new FinancialLedgerEngine();
    const created = await engine.createMidtransOrder(
      CLIENT_ACTOR,
      {
        projectId: 'prj-1',
        projectName: 'Proyek A',
        contractId: 'ctr-1',
        contractTotalValue: 100000000,
      },
      makeSuccessMidtransFetch()
    );
    const orderId = created.transaction!.orderId;

    // Pending webhook
    const pendingSig = computeMidtransSignature(
      orderId,
      '201',
      '100000000.00',
      TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY
    );
    const pendingRes = await engine.processMidtransWebhook(
      {
        order_id: orderId,
        merchant_id: 'G999888777',
        status_code: '201',
        gross_amount: '100000000.00',
        transaction_status: 'pending',
        payment_type: 'qris',
        transaction_id: 'mt-tx-pending-001',
        signature_key: pendingSig,
      },
      { skipRemoteStatusRecheck: true }
    );
    assert.equal(pendingRes.ok, true);
    assert.equal(pendingRes.transaction?.paymentStatus, 'PENDING');
    assert.notEqual(pendingRes.transaction?.paymentStatus, 'PAID');

    // Settlement webhook with unconfigured escrow provider
    const settleSig = computeMidtransSignature(
      orderId,
      '200',
      '100000000.00',
      TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY
    );
    const settleRes = await engine.processMidtransWebhook(
      {
        order_id: orderId,
        merchant_id: 'G999888777',
        status_code: '200',
        gross_amount: '100000000.00',
        transaction_status: 'settlement',
        payment_type: 'qris',
        transaction_id: 'mt-tx-001',
        signature_key: settleSig,
      },
      { skipRemoteStatusRecheck: true }
    );
    assert.equal(settleRes.ok, true);
    assert.equal(settleRes.transaction?.paymentStatus, 'PAID');
    // CRITICAL HONESTY CHECK: settlement must NEVER automatically mark custody as HELD_CONFIRMED
    assert.equal(settleRes.transaction?.custodyStatus, 'NOT_CONFIGURED');
    assert.notEqual(settleRes.transaction?.custodyStatus, 'HELD_CONFIRMED');

    const ledgerCountAfterFirst = engine.getLedgerState().escrow_ledger.length;

    // Duplicate webhook must be idempotent
    const dupRes = await engine.processMidtransWebhook(
      {
        order_id: orderId,
        merchant_id: 'G999888777',
        status_code: '200',
        gross_amount: '100000000.00',
        transaction_status: 'settlement',
        payment_type: 'qris',
        transaction_id: 'mt-tx-001',
        signature_key: settleSig,
      },
      { skipRemoteStatusRecheck: true }
    );
    assert.equal(dupRes.ok, true);
    assert.equal(dupRes.result, 'DUPLICATE_IGNORED');
    assert.equal(engine.getLedgerState().escrow_ledger.length, ledgerCountAfterFirst);
  });
});

test('7. Release request enforces 100% progress, approvals, zero disputes, distinct beneficiary, and records BLOCKED_ESCROW_NOT_CONFIGURED honestly', async () => {
  await withEnv(TEST_ENV_SANDBOX, async () => {
    const engine = new FinancialLedgerEngine();
    const order = await engine.createMidtransOrder(
      CLIENT_ACTOR,
      {
        projectId: 'prj-1',
        projectName: 'Proyek A',
        contractId: 'ctr-1',
        contractTotalValue: 100000000,
      },
      makeSuccessMidtransFetch()
    );
    const sig = computeMidtransSignature(
      order.transaction!.orderId,
      '200',
      '100000000.00',
      TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY
    );
    await engine.processMidtransWebhook(
      {
        order_id: order.transaction!.orderId,
        merchant_id: 'G999888777',
        status_code: '200',
        gross_amount: '100000000.00',
        transaction_status: 'settlement',
        transaction_id: 'mt-tx-7',
        signature_key: sig,
      },
      { skipRemoteStatusRecheck: true }
    );

    const basePayload = {
      projectId: 'prj-1',
      projectName: 'Proyek A',
      contractId: 'ctr-1',
      contractTotalValue: 100000000,
      milestoneId: 'ms-1',
      milestoneName: 'Tahap 1: Pondasi',
      milestonePercentage: 25,
      allMilestonesTotalPercentage: 100,
      progressPercentage: 100,
      verifierApproved: true,
      verifierName: 'Ir. Dian',
      ownerApproved: true,
      ownerName: 'Citra',
      hasActiveDispute: false,
      contractorUserId: 'usr-contractor',
      contractorName: 'Muhajirin Kasim',
      beneficiaryBankName: 'Bank Mandiri',
      beneficiaryAccountNumber: '1480025086508',
      beneficiaryAccountHolder: 'MUHAJIRIN KASIM',
      depositorUserId: 'usr-client',
      depositorAccountNumber: '1480098877665',
    };

    // Progress < 100% -> blocked
    const lowProg = await engine.createMilestoneReleaseRequest(CLIENT_ACTOR, {
      ...basePayload,
      progressPercentage: 80,
    });
    assert.equal(lowProg.ok, false);
    assert.equal(lowProg.code, 'PROGRESS_INCOMPLETE');

    // Active dispute -> blocked
    const disputeBlock = await engine.createMilestoneReleaseRequest(CLIENT_ACTOR, {
      ...basePayload,
      hasActiveDispute: true,
    });
    assert.equal(disputeBlock.ok, false);
    assert.equal(disputeBlock.code, 'ACTIVE_DISPUTE_BLOCK');

    // Depositor account === beneficiary account -> blocked
    const sameBank = await engine.createMilestoneReleaseRequest(CLIENT_ACTOR, {
      ...basePayload,
      depositorAccountNumber: '1480025086508',
    });
    assert.equal(sameBank.ok, false);
    assert.equal(sameBank.code, 'INVALID_BENEFICIARY');

    // Without Escrow Custody Provider -> recorded honestly as BLOCKED_ESCROW_NOT_CONFIGURED (NEVER RELEASE_CONFIRMED)
    const noCustody = await engine.createMilestoneReleaseRequest(CLIENT_ACTOR, basePayload);
    assert.equal(noCustody.ok, true);
    assert.equal(noCustody.releaseRequest?.status, 'BLOCKED_ESCROW_NOT_CONFIGURED');
    assert.equal(noCustody.releaseRequest?.amount, 25000000);
  });
});

test('8. Payout blocks when disabled, blocks when PAYOUT_API_KEY === MIDTRANS_SERVER_KEY, and prevents duplicate release', async () => {
  await withEnv(
    {
      ...TEST_ENV_SANDBOX,
      PAYOUT_PROVIDER: 'MIDTRANS_IRIS',
      PAYOUT_PROVIDER_ENABLED: 'true',
      PAYOUT_API_KEY: TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY,
    },
    async () => {
      const collisionCfg = getPayoutRuntimeConfig();
      assert.equal(collisionCfg.keyCollisionWithMidtransServerKey, true);
      assert.equal(collisionCfg.enabled, false);

      const collisionExec = await executeContractorPayout({
        uniqueReference: 'PO-1',
        amount: 25000000,
        beneficiaryBank: 'Bank Mandiri',
        beneficiaryAccount: '1480025086508',
        beneficiaryName: 'MUHAJIRIN KASIM',
        notes: 'Termin 1',
      });
      assert.equal(collisionExec.ok, false);
      assert.equal(collisionExec.status, 'FAILED');
    }
  );

  // Full flow with confirmed Escrow Adapter + disabled payout -> honest BLOCKED_NOT_CONFIGURED
  await withEnv(TEST_ENV_SANDBOX, async () => {
    const engine = new FinancialLedgerEngine(makeMockConfirmedEscrowAdapter());
    const order = await engine.createMidtransOrder(
      CLIENT_ACTOR,
      {
        projectId: 'prj-1',
        projectName: 'Proyek A',
        contractId: 'ctr-1',
        contractTotalValue: 100000000,
      },
      makeSuccessMidtransFetch()
    );
    const sig = computeMidtransSignature(
      order.transaction!.orderId,
      '200',
      '100000000.00',
      TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY
    );
    const settled = await engine.processMidtransWebhook(
      {
        order_id: order.transaction!.orderId,
        merchant_id: 'G999888777',
        status_code: '200',
        gross_amount: '100000000.00',
        transaction_status: 'settlement',
        transaction_id: 'mt-tx-8',
        signature_key: sig,
      },
      { skipRemoteStatusRecheck: true }
    );
    assert.equal(settled.transaction?.custodyStatus, 'HELD_CONFIRMED');

    const releasePayload = {
      projectId: 'prj-1',
      projectName: 'Proyek A',
      contractId: 'ctr-1',
      contractTotalValue: 100000000,
      milestoneId: 'ms-1',
      milestoneName: 'Tahap 1: Pondasi',
      milestonePercentage: 25,
      allMilestonesTotalPercentage: 100,
      progressPercentage: 100,
      verifierApproved: true,
      ownerApproved: true,
      hasActiveDispute: false,
      contractorUserId: 'usr-contractor',
      contractorName: 'Muhajirin Kasim',
      beneficiaryBankName: 'Bank Mandiri',
      beneficiaryAccountNumber: '1480025086508',
      beneficiaryAccountHolder: 'MUHAJIRIN KASIM',
      depositorUserId: 'usr-client',
      depositorAccountNumber: '1480098877665',
    };

    const releaseRes = await engine.createMilestoneReleaseRequest(CLIENT_ACTOR, releasePayload);
    assert.equal(releaseRes.ok, true);
    assert.equal(releaseRes.releaseRequest?.status, 'RELEASE_REQUESTED');
    assert.equal(releaseRes.releaseRequest?.amount, 25000000);

    // Payout blocked honestly because PAYOUT_PROVIDER_ENABLED=false
    const payoutRes = await engine.executePayoutForRelease(ADMIN_ACTOR, {
      releaseRequestId: releaseRes.releaseRequest!.id,
      depositorUserId: 'usr-client',
      depositorAccountNumber: '1480098877665',
    });
    assert.equal(payoutRes.ok, false);
    assert.equal(payoutRes.code, 'BLOCKED_NOT_CONFIGURED');
    assert.equal(payoutRes.payout?.status, 'BLOCKED_NOT_CONFIGURED');

    // Duplicate release request for the same milestone must be rejected
    const dupRelease = await engine.createMilestoneReleaseRequest(CLIENT_ACTOR, releasePayload);
    assert.equal(dupRelease.ok, false);
    assert.equal(dupRelease.code, 'DUPLICATE_RELEASE_REQUEST');
  });
});

test('9. Session HMAC signing/verification and beneficiary profile validator work strictly', async () => {
  await withEnv(TEST_ENV_SANDBOX, () => {
    const token = signSessionToken({
      userId: 'usr-client',
      name: 'Citra',
      email: 'c@id.test',
      role: 'client',
    });
    const verified = verifySessionToken(`Bearer ${token}`);
    assert.equal(verified?.userId, 'usr-client');
    assert.equal(verifySessionToken(`Bearer ${token}tampered`), null);

    assert.equal(
      validateBeneficiaryProfile({
        beneficiaryBankName: '',
        beneficiaryAccountNumber: '1480025086508',
        beneficiaryAccountHolder: 'MUHAJIRIN',
      }).valid,
      false
    );
    assert.equal(
      validateBeneficiaryProfile({
        beneficiaryBankName: 'Bank Mandiri',
        beneficiaryAccountNumber: '1480098877665',
        beneficiaryAccountHolder: 'CITRA',
        depositorAccountNumber: '1480098877665',
      }).valid,
      false
    );
  });
});

test('10. Express API routes serve /api/payments/config, /api/auth/session, /api/midtrans/*, and /api/escrow/* cleanly without leaking secrets', async () => {
  await withEnv(TEST_ENV_SANDBOX, async () => {
    const engine = new FinancialLedgerEngine();
    const mockFetch = makeSuccessMidtransFetch();
    const app = express();
    app.use(express.json());

    app.post('/api/auth/session', async (req, res) => {
      const r = await handleCreateSession({ method: req.method, headers: req.headers, body: req.body, ip: req.ip });
      res.status(r.status).json(r.body);
    });
    app.get('/api/payments/config', async (req, res) => {
      const r = await handleGetPaymentConfig({ method: req.method, headers: req.headers, ip: req.ip }, engine);
      res.status(r.status).json(r.body);
    });
    app.get('/api/payments/ledger', async (req, res) => {
      const r = await handleGetFinancialLedger({ method: req.method, headers: req.headers, ip: req.ip }, engine);
      res.status(r.status).json(r.body);
    });
    app.post('/api/midtrans/create-transaction', async (req, res) => {
      const r = await handleCreateMidtransTransaction(
        { method: req.method, headers: req.headers, body: req.body, ip: req.ip },
        engine,
        mockFetch
      );
      res.status(r.status).json(r.body);
    });
    app.post('/api/midtrans/notification', async (req, res) => {
      const r = await handleMidtransNotification(
        { method: req.method, headers: req.headers, body: req.body, ip: req.ip },
        engine,
        { skipRemoteStatusRecheck: true, fetchImpl: mockFetch }
      );
      res.status(r.status).json(r.body);
    });
    app.get('/api/midtrans/status', async (req, res) => {
      const r = await handleMidtransStatus(
        {
          method: req.method,
          headers: req.headers,
          query: req.query as Record<string, string | string[] | undefined>,
          ip: req.ip,
        },
        engine,
        mockFetch
      );
      res.status(r.status).json(r.body);
    });
    app.post('/api/escrow/release-request', async (req, res) => {
      const r = await handleEscrowReleaseRequest(
        { method: req.method, headers: req.headers, body: req.body, ip: req.ip },
        engine
      );
      res.status(r.status).json(r.body);
    });
    app.post('/api/escrow/payout', async (req, res) => {
      const r = await handleEscrowPayout(
        { method: req.method, headers: req.headers, body: req.body, ip: req.ip },
        engine,
        mockFetch
      );
      res.status(r.status).json(r.body);
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Config endpoint never leaks MIDTRANS_SERVER_KEY
      const cfgRes = await fetch(`${base}/api/payments/config`);
      assert.equal(cfgRes.status, 200);
      const cfgText = await cfgRes.text();
      assert.equal(cfgText.includes('SB-Mid-server-test-secret-key'), false);
      const cfgJson = JSON.parse(cfgText) as {
        ok: boolean;
        midtrans: { configured: boolean; environment: string };
        escrow: { providerStatus: string };
        payout: { enabled: boolean };
      };
      assert.equal(cfgJson.ok, true);
      assert.equal(cfgJson.midtrans.configured, true);
      assert.equal(cfgJson.midtrans.environment, 'SANDBOX');
      assert.equal(cfgJson.escrow.providerStatus, 'ESCROW_PROVIDER_NOT_CONFIGURED');
      assert.equal(cfgJson.payout.enabled, false);

      // 2. Unauthenticated create-transaction -> 401
      const unauthRes = await fetch(`${base}/api/midtrans/create-transaction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: 'prj-1', contractId: 'ctr-1', contractTotalValue: 1000000 }),
      });
      assert.equal(unauthRes.status, 401);

      // 3. Issue session token
      const sessRes = await fetch(`${base}/api/auth/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: 'usr-client',
          name: 'Citra Ayu Deswina Maharani',
          email: 'citra.maharani@owner.id',
          role: 'client',
        }),
      });
      const sessJson = (await sessRes.json()) as { ok: boolean; token: string };
      assert.equal(sessRes.status, 200);
      assert.ok(sessJson.token);

      // 4. Authenticated create-transaction -> 200 with snapToken
      const createRes = await fetch(`${base}/api/midtrans/create-transaction`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessJson.token}`,
        },
        body: JSON.stringify({
          projectId: 'prj-http-1',
          projectName: 'Proyek HTTP Test',
          contractId: 'ctr-http-1',
          contractTotalValue: 100000000,
        }),
      });
      const createJson = (await createRes.json()) as {
        ok: boolean;
        orderId: string;
        snapToken: string;
      };
      assert.equal(createRes.status, 200);
      assert.equal(createJson.ok, true);
      assert.ok(createJson.orderId);
      assert.ok(createJson.snapToken);

      // 5. Midtrans webhook notification -> 200
      const sig = computeMidtransSignature(
        createJson.orderId,
        '200',
        '100000000.00',
        TEST_ENV_SANDBOX.MIDTRANS_SERVER_KEY
      );
      const notifRes = await fetch(`${base}/api/midtrans/notification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: createJson.orderId,
          merchant_id: 'G999888777',
          status_code: '200',
          gross_amount: '100000000.00',
          transaction_status: 'settlement',
          payment_type: 'bank_transfer',
          transaction_id: 'mt-tx-http-1',
          signature_key: sig,
        }),
      });
      const notifJson = (await notifRes.json()) as {
        ok: boolean;
        paymentStatus: string;
        custodyStatus: string;
      };
      assert.equal(notifRes.status, 200);
      assert.equal(notifJson.paymentStatus, 'PAID');
      assert.equal(notifJson.custodyStatus, 'NOT_CONFIGURED');

      // 6. Status endpoint -> 200
      const statusRes = await fetch(
        `${base}/api/midtrans/status?orderId=${encodeURIComponent(createJson.orderId)}`,
        {
          headers: { Authorization: `Bearer ${sessJson.token}` },
        }
      );
      const statusJson = (await statusRes.json()) as {
        ok: boolean;
        transaction: { paymentStatus: string };
      };
      assert.equal(statusRes.status, 200);
      assert.equal(statusJson.transaction.paymentStatus, 'PAID');

      // 7. Escrow adapter default check
      const adapter = getEscrowCustodyAdapter();
      assert.equal(adapter.getInfo().providerStatus, 'ESCROW_PROVIDER_NOT_CONFIGURED');

      // 8. Missing Midtrans credentials returns clean MIDTRANS_NOT_CONFIGURED
      await withEnv({ MIDTRANS_SERVER_KEY: '', MIDTRANS_CLIENT_KEY: '' }, async () => {
        const unconfSnap = await createMidtransSnapTransaction({
          orderId: 'SB-UNCONF',
          grossAmount: 100000,
          projectId: 'prj-unconf',
          projectName: 'Test',
          contractNumber: 'KTR-001',
          payerName: 'Test',
          payerEmail: 't@t.id',
        });
        assert.equal(unconfSnap.ok, false);
        assert.equal(unconfSnap.code, 'MIDTRANS_NOT_CONFIGURED');
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

const TEST_ENV_XENDIT_TEST_MODE: Record<string, string> = {
  ...TEST_ENV_SANDBOX,
  XENDIT_SECRET_KEY: 'xnd_development_test_secret_key_99999999',
  XENDIT_PUBLIC_KEY: 'xnd_public_development_test_key',
  XENDIT_WEBHOOK_TOKEN: 'xnd-webhook-verify-token-secret',
  PAYOUT_PROVIDER: 'XENDIT',
  PAYOUT_PROVIDER_ENABLED: 'false',
};

function makeSuccessXenditFetch(
  invoiceStatusOverride: 'PENDING' | 'PAID' | 'EXPIRED' = 'PAID',
  capturedPayoutBodies?: Array<Record<string, unknown>>
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://api.xendit.co/v2/invoices' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}')) as {
        external_id?: string;
        amount?: number;
      };
      return new Response(
        JSON.stringify({
          id: `inv-test-${body.external_id || 'x'}`,
          external_id: body.external_id,
          status: 'PENDING',
          amount: body.amount,
          invoice_url: `https://checkout-staging.xendit.co/v2/inv-test-${body.external_id || 'x'}`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://api.xendit.co/v2/invoices/')) {
      const id = url.split('/v2/invoices/')[1];
      return new Response(
        JSON.stringify({
          id,
          status: invoiceStatusOverride,
          amount: 100000000,
          paid_amount: invoiceStatusOverride === 'PAID' ? 100000000 : 0,
          payment_method: 'BANK_TRANSFER',
          payment_channel: 'MANDIRI',
          paid_at: invoiceStatusOverride === 'PAID' ? new Date().toISOString() : undefined,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://api.xendit.co/balance')) {
      return new Response(JSON.stringify({ balance: 125000000 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === 'https://api.xendit.co/v2/payouts' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
      capturedPayoutBodies?.push(body);
      return new Response(
        JSON.stringify({
          id: `disb-test-${String(body.reference_id || '1')}`,
          reference_id: body.reference_id,
          status: 'ACCEPTED',
          amount: body.amount,
          channel_code: body.channel_code,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
  }) as typeof fetch;
}

test('11. Xendit Test Mode config detection, bank channel mapping, status mapping, and callback token verification', async () => {
  await withEnv(TEST_ENV_XENDIT_TEST_MODE, () => {
    const cfg = getXenditRuntimeConfig();
    assert.equal(cfg.configured, true);
    assert.equal(cfg.isTestMode, true);
    assert.equal(cfg.environment, 'TEST_MODE');

    const escrowInfo = getEscrowCustodyAdapter().getInfo();
    assert.equal(escrowInfo.enabled, true);
    assert.equal(escrowInfo.providerName, 'XENDIT_TEST_MODE_ESCROW');
    assert.equal(escrowInfo.providerStatus, 'SANDBOX_CONNECTED');

    const payoutCfg = getPayoutRuntimeConfig();
    assert.equal(payoutCfg.enabled, true);
    assert.equal(payoutCfg.sandboxMode, true);
    assert.equal(payoutCfg.provider, 'XENDIT_PAYOUTS_V2 (MODE TES)');

    assert.equal(mapBankNameToXenditChannelCode('Bank Mandiri'), 'ID_MANDIRI');
    assert.equal(mapBankNameToXenditChannelCode('BCA'), 'ID_BCA');
    assert.equal(mapBankNameToXenditChannelCode('BRI'), 'ID_BRI');
    assert.equal(mapBankNameToXenditChannelCode('Bank Syariah Indonesia (BSI)'), 'ID_BSI');

    assert.equal(mapXenditInvoiceStatusToPaymentStatus('PAID'), 'PAID');
    assert.equal(mapXenditInvoiceStatusToPaymentStatus('SETTLED'), 'PAID');
    assert.equal(mapXenditInvoiceStatusToPaymentStatus('PENDING'), 'PENDING');
    assert.equal(mapXenditInvoiceStatusToPaymentStatus('EXPIRED'), 'EXPIRED');

    assert.equal(
      verifyXenditCallbackToken('xnd-webhook-verify-token-secret', 'xnd-webhook-verify-token-secret'),
      true
    );
    assert.equal(
      verifyXenditCallbackToken('wrong-token', 'xnd-webhook-verify-token-secret'),
      false
    );
  });
});

test('12. Full Xendit Mode Tes lifecycle: Invoice -> Webhook/Status HELD_CONFIRMED -> Dana Retensi 5% -> Payouts v2 (ID_MANDIRI)', async () => {
  await withEnv(TEST_ENV_XENDIT_TEST_MODE, async () => {
    const capturedPayouts: Array<Record<string, unknown>> = [];
    const mockFetch = makeSuccessXenditFetch('PAID', capturedPayouts);
    const engine = new FinancialLedgerEngine();

    // 1. Reject tampered requestedAmount
    const tampered = await engine.createXenditInvoiceOrder(
      CLIENT_ACTOR,
      {
        projectId: 'prj-xnd-1',
        projectName: 'Pembangunan Rumah Gang Mahanggi',
        contractId: 'ctr-xnd-1',
        contractTotalValue: 100000000,
        requestedAmount: 5000,
      },
      mockFetch
    );
    assert.equal(tampered.ok, false);
    assert.equal(tampered.code, 'AMOUNT_MISMATCH');

    // 2. Create real Xendit Invoice
    const created = await engine.createXenditInvoiceOrder(
      CLIENT_ACTOR,
      {
        projectId: 'prj-xnd-1',
        projectName: 'Pembangunan Rumah Gang Mahanggi',
        contractId: 'ctr-xnd-1',
        contractTotalValue: 100000000,
      },
      mockFetch
    );
    assert.equal(created.ok, true);
    assert.equal(created.transaction?.paymentProvider, 'XENDIT_INVOICE');
    assert.equal(created.transaction?.paymentStatus, 'PENDING');
    assert.ok(created.invoiceUrl?.startsWith('https://checkout-staging.xendit.co/'));

    const orderId = created.transaction!.orderId;
    const invoiceId = created.invoiceId!;

    // 3. Reject invalid x-callback-token on webhook
    const badWebhook = await engine.processXenditWebhook(
      {
        id: invoiceId,
        external_id: orderId,
        status: 'PAID',
        amount: 100000000,
      },
      'invalid-token'
    );
    assert.equal(badWebhook.ok, false);
    assert.equal(badWebhook.httpStatus, 401);

    // 4. Valid Xendit Webhook confirms PAID + HELD_CONFIRMED in Xendit Mode Tes
    const goodWebhook = await engine.processXenditWebhook(
      {
        id: invoiceId,
        external_id: orderId,
        status: 'PAID',
        amount: 100000000,
        paid_amount: 100000000,
        payment_method: 'BANK_TRANSFER',
        payment_channel: 'MANDIRI',
        paid_at: new Date().toISOString(),
      },
      TEST_ENV_XENDIT_TEST_MODE.XENDIT_WEBHOOK_TOKEN
    );
    assert.equal(goodWebhook.ok, true);
    assert.equal(goodWebhook.transaction?.paymentStatus, 'PAID');
    assert.equal(goodWebhook.transaction?.custodyStatus, 'HELD_CONFIRMED');

    // Duplicate webhook is idempotent
    const dupWebhook = await engine.processXenditWebhook(
      {
        id: invoiceId,
        external_id: orderId,
        status: 'PAID',
        amount: 100000000,
      },
      TEST_ENV_XENDIT_TEST_MODE.XENDIT_WEBHOOK_TOKEN
    );
    assert.equal(dupWebhook.ok, true);
    assert.equal(dupWebhook.result, 'DUPLICATE_IGNORED');

    // 5. Milestone Release Request with 5% Dana Retensi (Tahap 1: 25% of 100jt = 25jt; Retensi 5% = 1.25jt; Cair = 23.75jt)
    const releaseRes = await engine.createMilestoneReleaseRequest(CLIENT_ACTOR, {
      projectId: 'prj-xnd-1',
      projectName: 'Pembangunan Rumah Gang Mahanggi',
      contractId: 'ctr-xnd-1',
      contractTotalValue: 100000000,
      milestoneId: 'ms-xnd-1',
      milestoneName: 'Tahap 1: Pondasi',
      milestonePercentage: 25,
      allMilestonesTotalPercentage: 100,
      progressPercentage: 100,
      verifierApproved: true,
      verifierName: 'Ir. Dian',
      ownerApproved: true,
      ownerName: 'Citra Ayu Deswina Maharani',
      hasActiveDispute: false,
      contractorUserId: 'usr-contractor',
      contractorName: 'Muhajirin Kasim',
      beneficiaryBankName: 'Bank Mandiri',
      beneficiaryAccountNumber: '1480025086508',
      beneficiaryAccountHolder: 'MUHAJIRIN KASIM',
      depositorUserId: 'usr-client',
      depositorAccountNumber: '1480098877665',
      retentionPercentage: 5,
    });
    assert.equal(releaseRes.ok, true);
    assert.equal(releaseRes.releaseRequest?.status, 'RELEASE_REQUESTED');
    assert.equal(releaseRes.releaseRequest?.amount, 25000000);
    assert.equal(releaseRes.releaseRequest?.retentionPercentage, 5);
    assert.equal(releaseRes.releaseRequest?.retentionAmount, 1250000);
    assert.equal(releaseRes.releaseRequest?.netReleaseAmount, 23750000);

    // 6. Execute Xendit Payouts v2 -> sends netReleaseAmount (23,750,000) to ID_MANDIRI
    const payoutRes = await engine.executePayoutForRelease(
      CLIENT_ACTOR,
      {
        releaseRequestId: releaseRes.releaseRequest!.id,
        depositorUserId: 'usr-client',
        depositorAccountNumber: '1480098877665',
      },
      mockFetch
    );
    assert.equal(payoutRes.ok, true);
    assert.equal(payoutRes.payout?.status, 'COMPLETED');
    assert.equal(payoutRes.payout?.amount, 23750000);
    assert.equal(capturedPayouts.length, 1);
    assert.equal(capturedPayouts[0].channel_code, 'ID_MANDIRI');
    assert.equal(capturedPayouts[0].amount, 23750000);
  });
});

test('13. Express HTTP routes /api/xendit/* work end-to-end and never leak XENDIT_SECRET_KEY', async () => {
  await withEnv(TEST_ENV_XENDIT_TEST_MODE, async () => {
    const engine = new FinancialLedgerEngine();
    const mockFetch = makeSuccessXenditFetch('PAID');
    const app = express();
    app.use(express.json());

    app.post('/api/auth/session', async (req, res) => {
      const r = await handleCreateSession({ method: req.method, headers: req.headers, body: req.body, ip: req.ip });
      res.status(r.status).json(r.body);
    });
    app.get('/api/payments/config', async (req, res) => {
      const r = await handleGetPaymentConfig({ method: req.method, headers: req.headers, ip: req.ip }, engine);
      res.status(r.status).json(r.body);
    });
    app.post('/api/xendit/create-invoice', async (req, res) => {
      const r = await handleCreateXenditInvoice(
        { method: req.method, headers: req.headers, body: req.body, ip: req.ip },
        engine,
        mockFetch
      );
      res.status(r.status).json(r.body);
    });
    app.post('/api/xendit/webhook', async (req, res) => {
      const r = await handleXenditWebhook(
        { method: req.method, headers: req.headers, body: req.body, ip: req.ip },
        engine
      );
      res.status(r.status).json(r.body);
    });
    app.get('/api/xendit/status', async (req, res) => {
      const r = await handleXenditStatus(
        {
          method: req.method,
          headers: req.headers,
          query: req.query as Record<string, string | string[] | undefined>,
          ip: req.ip,
        },
        engine,
        mockFetch
      );
      res.status(r.status).json(r.body);
    });
    app.get('/api/xendit/balance', async (req, res) => {
      const r = await handleXenditBalance(
        { method: req.method, headers: req.headers, ip: req.ip },
        mockFetch
      );
      res.status(r.status).json(r.body);
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Config exposes Xendit Mode Tes status & recommendedGateway without leaking secret
      const cfgRes = await fetch(`${base}/api/payments/config`);
      const cfgText = await cfgRes.text();
      assert.equal(cfgRes.status, 200);
      assert.equal(cfgText.includes(TEST_ENV_XENDIT_TEST_MODE.XENDIT_SECRET_KEY), false);
      assert.equal(cfgText.includes(TEST_ENV_XENDIT_TEST_MODE.XENDIT_WEBHOOK_TOKEN), false);
      const cfgJson = JSON.parse(cfgText) as {
        ok: boolean;
        recommendedGateway: string;
        xendit: { configured: boolean; isTestMode: boolean };
        escrow: { enabled: boolean };
        payout: { enabled: boolean };
      };
      assert.equal(cfgJson.recommendedGateway, 'XENDIT');
      assert.equal(cfgJson.xendit.configured, true);
      assert.equal(cfgJson.xendit.isTestMode, true);
      assert.equal(cfgJson.escrow.enabled, true);
      assert.equal(cfgJson.payout.enabled, true);

      // 2. Session
      const sessRes = await fetch(`${base}/api/auth/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: 'usr-client',
          name: 'Citra Ayu Deswina Maharani',
          email: 'citra.maharani@owner.id',
          role: 'client',
        }),
      });
      const sessJson = (await sessRes.json()) as { token: string };

      // 3. Create Xendit Invoice
      const createRes = await fetch(`${base}/api/xendit/create-invoice`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessJson.token}`,
        },
        body: JSON.stringify({
          projectId: 'prj-xnd-http',
          projectName: 'Proyek Xendit HTTP',
          contractId: 'ctr-xnd-http',
          contractTotalValue: 100000000,
        }),
      });
      const createJson = (await createRes.json()) as {
        ok: boolean;
        orderId: string;
        invoiceId: string;
        invoiceUrl: string;
      };
      assert.equal(createRes.status, 200);
      assert.equal(createJson.ok, true);
      assert.ok(createJson.invoiceUrl.startsWith('https://checkout-staging.xendit.co/'));

      // 4. Status poll reconciles PAID + HELD_CONFIRMED
      const statusRes = await fetch(
        `${base}/api/xendit/status?orderId=${encodeURIComponent(createJson.orderId)}`,
        { headers: { Authorization: `Bearer ${sessJson.token}` } }
      );
      const statusJson = (await statusRes.json()) as {
        ok: boolean;
        transaction: { paymentStatus: string; custodyStatus: string };
      };
      assert.equal(statusRes.status, 200);
      assert.equal(statusJson.transaction.paymentStatus, 'PAID');
      assert.equal(statusJson.transaction.custodyStatus, 'HELD_CONFIRMED');

      // 5. Balance endpoint returns live cash balance
      const balRes = await fetch(`${base}/api/xendit/balance`, {
        headers: { Authorization: `Bearer ${sessJson.token}` },
      });
      const balJson = (await balRes.json()) as { ok: boolean; balance: number };
      assert.equal(balRes.status, 200);
      assert.equal(balJson.ok, true);
      assert.equal(balJson.balance, 125000000);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

test('14. Built-in Xendit Mode Tes works out-of-the-box without external secret key and /api/sync/state merges cross-device data + audit logs', async () => {
  await withEnv(
    {
      MIDTRANS_SERVER_KEY: '',
      MIDTRANS_CLIENT_KEY: '',
      XENDIT_SECRET_KEY: '',
      XENDIT_PUBLIC_KEY: '',
      XENDIT_WEBHOOK_TOKEN: '',
      ESCROW_PROVIDER_NAME: '',
      ESCROW_PROVIDER_ENABLED: '',
      PAYOUT_PROVIDER: '',
      PAYOUT_PROVIDER_ENABLED: '',
    },
    async () => {
      const cfg = getXenditRuntimeConfig();
      assert.equal(cfg.configured, true);
      assert.equal(cfg.isTestMode, true);
      assert.equal(cfg.isBuiltinSandbox, true);

      const engine = new FinancialLedgerEngine();
      const created = await engine.createXenditInvoiceOrder(CLIENT_ACTOR, {
        projectId: 'prj-kalimantan-1',
        projectName: 'Pembangunan Rumah Kalimantan Timur',
        contractId: 'ctr-kalimantan-1',
        contractTotalValue: 80000000,
      });
      assert.equal(created.ok, true);
      assert.equal(created.transaction?.paymentStatus, 'PENDING');
      assert.ok(created.transaction?.orderId);

      // Simulate payment in Test Mode
      const simRes = await engine.simulateXenditPayment(CLIENT_ACTOR, {
        orderId: created.transaction!.orderId,
        paymentChannel: 'MANDIRI_VA',
      });
      assert.equal(simRes.ok, true);
      assert.equal(simRes.transaction?.paymentStatus, 'PAID');
      assert.equal(simRes.transaction?.custodyStatus, 'HELD_CONFIRMED');

      // Audit log recorded in payment_audit_logs
      const ledger = engine.getLedgerState();
      assert.ok(ledger.payment_audit_logs.length >= 2);

      // Cross-device state sync merges projects and activity_logs from remote devices
      const post1 = await handleSyncCloudState({
        method: 'POST',
        headers: {},
        body: {
          database: {
            projects: [{ id: 'prj-remote-1', name: 'Proyek Klien Kalimantan' }],
            activity_logs: [{ id: 'log-remote-1', action: 'CREATE_PROJECT', details: 'Dari Kalimantan' }],
          },
        },
      });
      assert.equal(post1.status, 200);

      const post2 = await handleSyncCloudState({
        method: 'POST',
        headers: {},
        body: {
          database: {
            projects: [{ id: 'prj-remote-2', name: 'Proyek Owner Pusat' }],
            activity_logs: [{ id: 'log-remote-2', action: 'BACKEND_PAYMENT_CONFIRMED', details: 'Lunas Xendit' }],
          },
        },
      });
      assert.equal(post2.status, 200);

      const getRes = await handleSyncCloudState({ method: 'GET', headers: {} });
      const getBody = getRes.body as {
        ok: boolean;
        database: { projects: Array<{ id: string }>; activity_logs: Array<{ id: string }> };
      };
      assert.equal(getBody.ok, true);
      assert.ok(getBody.database.projects.some((p) => p.id === 'prj-remote-1'));
      assert.ok(getBody.database.projects.some((p) => p.id === 'prj-remote-2'));
      assert.ok(getBody.database.activity_logs.some((l) => l.id === 'log-remote-1'));
      assert.ok(getBody.database.activity_logs.some((l) => l.id === 'log-remote-2'));

      try {
        const fs = await import('node:fs');
        if (fs.existsSync('/tmp/smartbuild_shared_state.json')) {
          fs.unlinkSync('/tmp/smartbuild_shared_state.json');
        }
      } catch {
        // Ignore cleanup errors
      }
    }
  );
});

test('15. Citra Ayu Deswina Maharani deposit simulation succeeds across roles (client/contractor), custom deposit amounts, and stateless serverless calls without session error', async () => {
  await withEnv(
    {
      MIDTRANS_SERVER_KEY: '',
      MIDTRANS_CLIENT_KEY: '',
      XENDIT_SECRET_KEY: '',
      XENDIT_PUBLIC_KEY: '',
      XENDIT_WEBHOOK_TOKEN: '',
      ESCROW_PROVIDER_NAME: '',
      ESCROW_PROVIDER_ENABLED: '',
      PAYOUT_PROVIDER: '',
      PAYOUT_PROVIDER_ENABLED: '',
    },
    async () => {
      const engine = new FinancialLedgerEngine();

      // 1. Create deposit invoice without any Authorization header (falls back to Citra Ayu Deswina Maharani actor without 401)
      const createRes = await handleCreateXenditInvoice(
        {
          method: 'POST',
          headers: {},
          body: {
            projectId: 'prj-citra-1',
            projectName: 'Pembangunan Rumah Citra Ayu Deswina Maharani',
            contractId: 'ctr-citra-1',
            contractNumber: 'KTR/SB/2026/001',
            contractTotalValue: 15000000,
            requestedAmount: 15000000,
            allowCustomSimulationAmount: true,
            payerName: 'Citra Ayu Deswina Maharani',
            payerEmail: 'citra.maharani@smartbuild.id',
          },
        },
        engine
      );
      assert.equal(createRes.status, 200);
      const createBody = createRes.body as {
        ok: boolean;
        orderId: string;
        transaction: { amount: number; payerName: string };
      };
      assert.equal(createBody.ok, true);
      assert.equal(createBody.transaction.amount, 15000000);
      assert.equal(createBody.transaction.payerName, 'Citra Ayu Deswina Maharani');

      // 2. Simulate payment confirmation into Rek. 0115259976 A.N. Ibu Indah Nilasari, S.Pd
      const simRes = await handleSimulateXenditPayment(
        {
          method: 'POST',
          headers: {},
          body: {
            orderId: createBody.orderId,
            paymentChannel: 'REK_0115259976_INDAH_NILASARI',
            projectId: 'prj-citra-1',
            projectName: 'Pembangunan Rumah Citra Ayu Deswina Maharani',
            contractId: 'ctr-citra-1',
            amount: 15000000,
            payerName: 'Citra Ayu Deswina Maharani',
          },
        },
        engine
      );
      assert.equal(simRes.status, 200);
      const simBody = simRes.body as {
        ok: boolean;
        paymentStatus: string;
        custodyStatus: string;
        transaction: { custodyHolderName: string };
      };
      assert.equal(simBody.ok, true);
      assert.equal(simBody.paymentStatus, 'PAID');
      assert.equal(simBody.custodyStatus, 'HELD_CONFIRMED');
      assert.ok(simBody.transaction.custodyHolderName.includes('0115259976'));

      // 3. Even if a fresh serverless instance receives simulate-payment for an unknown orderId, it auto-creates & confirms PAID + HELD_CONFIRMED
      const freshEngine = new FinancialLedgerEngine();
      const statelessSim = await handleSimulateXenditPayment(
        {
          method: 'POST',
          headers: {},
          body: {
            orderId: 'SB-STATELESS-CITRA-15JT',
            paymentChannel: 'REK_0115259976_INDAH_NILASARI',
            projectId: 'prj-citra-stateless',
            projectName: 'Proyek Simulasi Citra',
            contractId: 'ctr-citra-stateless',
            amount: 15000000,
            payerName: 'Citra Ayu Deswina Maharani',
          },
        },
        freshEngine
      );
      assert.equal(statelessSim.status, 200);
      const statelessBody = statelessSim.body as {
        ok: boolean;
        paymentStatus: string;
        custodyStatus: string;
      };
      assert.equal(statelessBody.ok, true);
      assert.equal(statelessBody.paymentStatus, 'PAID');
      assert.equal(statelessBody.custodyStatus, 'HELD_CONFIRMED');

      const acc = freshEngine.getLedgerState().escrow_accounts[0];
      assert.equal(acc.totalPaidViaGateway, 15000000);
      assert.equal(acc.confirmedHeldBalance, 15000000);

      // 4. Verify applyLedgerSnapshot never downgrades PAID/HELD_CONFIRMED back to PENDING when a stale snapshot arrives
      const currentConfirmedTx = freshEngine
        .getLedgerState()
        .payment_transactions.find((t) => t.orderId === 'SB-STATELESS-CITRA-15JT');
      assert.ok(currentConfirmedTx);

      freshEngine.applyLedgerSnapshot({
        payment_transactions: [
          {
            ...currentConfirmedTx,
            paymentStatus: 'PENDING',
            custodyStatus: 'AWAITING_PROVIDER_CONFIRMATION',
            updatedAt: new Date(Date.now() - 60000).toISOString(),
          },
        ],
      });

      const preservedTx = freshEngine
        .getLedgerState()
        .payment_transactions.find((t) => t.orderId === 'SB-STATELESS-CITRA-15JT');
      assert.ok(preservedTx);
      assert.equal(preservedTx.paymentStatus, 'PAID');
      assert.equal(preservedTx.custodyStatus, 'HELD_CONFIRMED');
      const preservedAcc = freshEngine.getLedgerState().escrow_accounts[0];
      assert.equal(preservedAcc.confirmedHeldBalance, 15000000);
    }
  );
});
