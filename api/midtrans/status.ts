import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleMidtransStatus } from '../../server/apiHandlers';

interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const urlObj = new URL(req.url || '/', 'http://localhost');
  const query: Record<string, string> = {};
  urlObj.searchParams.forEach((v, k) => {
    query[k] = v;
  });
  const result = await handleMidtransStatus({
    method: req.method,
    headers: req.headers,
    query: { ...query, ...(req.query || {}) },
    body: req.body,
    ip: req.socket?.remoteAddress,
  });
  res.statusCode = result.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(result.body));
}
