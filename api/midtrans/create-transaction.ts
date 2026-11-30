import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleCreateMidtransTransaction } from '../../server/apiHandlers';

interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelLikeResponse extends ServerResponse {
  status?: (code: number) => VercelLikeResponse;
  json?: (payload: unknown) => void;
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const result = await handleCreateMidtransTransaction({
    method: req.method,
    headers: req.headers,
    query: req.query,
    body: req.body,
    ip: req.socket?.remoteAddress,
  });
  res.statusCode = result.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(result.body));
}
