import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  handleAppsScriptProxy,
  handleCreateMidtransTransaction,
  handleCreateSession,
  handleCreateXenditInvoice,
  handleEscrowPayout,
  handleEscrowReleaseRequest,
  handleGetFinancialLedger,
  handleGetPaymentConfig,
  handleMidtransNotification,
  handleMidtransStatus,
  handleSimulateXenditPayment,
  handleSyncCloudState,
  handleXenditBalance,
  handleXenditStatus,
  handleXenditWebhook,
  GenericHttpRequest,
  GenericHttpResponse,
} from './server/apiHandlers';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function toGenericReq(req: express.Request): GenericHttpRequest {
  return {
    method: req.method,
    headers: req.headers as Record<string, string | string[] | undefined>,
    query: req.query as Record<string, string | string[] | undefined>,
    body: req.body,
    ip: req.ip || req.socket?.remoteAddress,
  };
}

function sendGenericRes(res: express.Response, result: GenericHttpResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(result.status).json(result.body);
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.post('/api/auth/session', async (req, res) => {
    sendGenericRes(res, await handleCreateSession(toGenericReq(req)));
  });

  app.get('/api/payments/config', async (req, res) => {
    sendGenericRes(res, await handleGetPaymentConfig(toGenericReq(req)));
  });

  app.get('/api/payments/ledger', async (req, res) => {
    sendGenericRes(res, await handleGetFinancialLedger(toGenericReq(req)));
  });

  app.post('/api/midtrans/create-transaction', async (req, res) => {
    sendGenericRes(res, await handleCreateMidtransTransaction(toGenericReq(req)));
  });

  app.post('/api/midtrans/notification', async (req, res) => {
    sendGenericRes(res, await handleMidtransNotification(toGenericReq(req)));
  });

  app.get('/api/midtrans/status', async (req, res) => {
    sendGenericRes(res, await handleMidtransStatus(toGenericReq(req)));
  });

  app.post('/api/xendit/create-invoice', async (req, res) => {
    sendGenericRes(res, await handleCreateXenditInvoice(toGenericReq(req)));
  });

  app.post('/api/xendit/simulate-payment', async (req, res) => {
    sendGenericRes(res, await handleSimulateXenditPayment(toGenericReq(req)));
  });

  app.post('/api/xendit/webhook', async (req, res) => {
    sendGenericRes(res, await handleXenditWebhook(toGenericReq(req)));
  });

  app.get('/api/xendit/status', async (req, res) => {
    sendGenericRes(res, await handleXenditStatus(toGenericReq(req)));
  });

  app.get('/api/xendit/balance', async (req, res) => {
    sendGenericRes(res, await handleXenditBalance(toGenericReq(req)));
  });

  app.post('/api/escrow/release-request', async (req, res) => {
    sendGenericRes(res, await handleEscrowReleaseRequest(toGenericReq(req)));
  });

  app.post('/api/escrow/payout', async (req, res) => {
    sendGenericRes(res, await handleEscrowPayout(toGenericReq(req)));
  });

  app.get('/api/sync/state', async (req, res) => {
    sendGenericRes(res, await handleSyncCloudState(toGenericReq(req)));
  });

  app.post('/api/sync/state', async (req, res) => {
    sendGenericRes(res, await handleSyncCloudState(toGenericReq(req)));
  });

  app.post('/api/gas/proxy', async (req, res) => {
    sendGenericRes(res, await handleAppsScriptProxy(toGenericReq(req)));
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT || 3000);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SmartBuild Enterprise Server listening on http://0.0.0.0:${port}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  void startServer();
}
