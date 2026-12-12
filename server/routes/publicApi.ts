/**
 * @file server/routes/publicApi.ts
 * Express router strictly for Phase Q Inbound Public API Gateway (`/api/v1/public/*`).
 * Never exposes `/api/v1/hacos/*` or `/api/admin/*` routes.
 */

import { Router } from 'express';
import { dispatchPublicApiRequest } from '../services/publicApiGatewayService.js';
import { buildOpenApiSpec } from '../services/devPortalService.js';

export const publicApiRouter = Router();

publicApiRouter.get('/openapi.json', (_req, res) => {
  return res.status(200).json(buildOpenApiSpec());
});

publicApiRouter.all('*', (req: any, res) => {
  const forwarded = req.headers['x-forwarded-for'];
  const clientIp =
    (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : null) ||
    req.socket?.remoteAddress ||
    '127.0.0.1';
  const rawLength = req.rawBody ? Buffer.byteLength(req.rawBody) : 0;

  const result = dispatchPublicApiRequest({
    method: req.method,
    path: `/api/v1/public${req.path === '/' ? '' : req.path}`,
    query: req.query || {},
    headers: req.headers || {},
    body: req.body || {},
    clientIp,
    rawLength,
  });

  for (const [k, v] of Object.entries(result.headers)) {
    res.setHeader(k, v);
  }
  return res.status(result.status).json(result.body);
});
