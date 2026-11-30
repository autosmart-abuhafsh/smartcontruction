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
} from './apiHandlers';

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
