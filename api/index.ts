import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  handleCreateSession,
  handleGetPaymentConfig,
  handleGetFinancialLedger,
  handleCreateMidtransTransaction,
  handleMidtransNotification,
  handleMidtransStatus,
  handleCreateXenditInvoice,
  handleSimulateXenditPayment,
  handleXenditWebhook,
  handleXenditStatus,
  handleXenditBalance,
  handleEscrowReleaseRequest,
  handleEscrowPayout,
  handleSyncCloudState,
  handleAppsScriptProxy,
  type GenericHttpRequest,
  type GenericHttpResponse,
} from '../server/apiHandlers';

type VercelRequest = IncomingMessage & {
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
};

export function resolveNormalizedApiPath(req: {
  url?: string;
  query?: Record<string, string | string[] | undefined>;
}): string {
  const rawQueryPath = req.query?.__path;
  if (rawQueryPath) {
    const joined = Array.isArray(rawQueryPath)
      ? rawQueryPath.join('/')
      : String(rawQueryPath);
    const cleaned = joined.replace(/^\/+|\/+$/g, '');
    if (cleaned && cleaned !== 'index') {
      return `/api/${cleaned}`;
    }
  }

  const rawUrl = String(req.url || '');
  const pathname = rawUrl.split('?')[0].replace(/\/+$/g, '');
  if (pathname && pathname !== '/api/index' && pathname !== '/api') {
    return pathname.startsWith('/api/') ? pathname : `/api/${pathname.replace(/^\/+/, '')}`;
  }

  return '/api';
}

export async function dispatchUnifiedApiRequest(
  req: GenericHttpRequest & { url?: string }
): Promise<GenericHttpResponse> {
  const route = resolveNormalizedApiPath(req);

  switch (route) {
    case '/api/auth/session':
      return handleCreateSession(req);
    case '/api/payments/config':
      return handleGetPaymentConfig(req);
    case '/api/payments/ledger':
      return handleGetFinancialLedger(req);
    case '/api/midtrans/create-transaction':
      return handleCreateMidtransTransaction(req);
    case '/api/midtrans/notification':
      return handleMidtransNotification(req);
    case '/api/midtrans/status':
      return handleMidtransStatus(req);
    case '/api/xendit/create-invoice':
      return handleCreateXenditInvoice(req);
    case '/api/xendit/simulate-payment':
      return handleSimulateXenditPayment(req);
    case '/api/xendit/webhook':
      return handleXenditWebhook(req);
    case '/api/xendit/status':
      return handleXenditStatus(req);
    case '/api/xendit/balance':
      return handleXenditBalance(req);
    case '/api/escrow/release-request':
      return handleEscrowReleaseRequest(req);
    case '/api/escrow/payout':
      return handleEscrowPayout(req);
    case '/api/sync/state':
      return handleSyncCloudState(req);
    case '/api/gas/proxy':
      return handleAppsScriptProxy(req);
    default:
      return {
        status: 404,
        body: {
          ok: false,
          error: `Endpoint API tidak ditemukan: ${route}`,
        },
      };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Parse query parameters from req.url if req.query doesn't have them
  const mergedQuery: Record<string, string | string[] | undefined> = {
    ...(req.query || {}),
  };
  if (req.url && req.url.includes('?')) {
    const qs = req.url.split('?')[1];
    const searchParams = new URLSearchParams(qs);
    searchParams.forEach((value, key) => {
      if (mergedQuery[key] === undefined) {
        mergedQuery[key] = value;
      }
    });
  }

  const result = await dispatchUnifiedApiRequest({
    url: req.url,
    method: req.method,
    headers: req.headers,
    query: mergedQuery,
    body: req.body,
  });
  res.status(result.status).json(result.body);
}
