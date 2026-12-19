/**
 * @file server/routes/devPortal.ts
 * Authenticated customer self-service router mounted at `/api/developer-portal`.
 */

import { Router } from 'express';
import { parseToken } from './auth.js';
import { db } from '../db/database.js';
import {
  createSelfServiceDeveloperApp,
  getDeveloperPortalOverview,
  issueOrRotateSelfServiceKey,
  revokeSelfServiceKey,
  saveDeveloperPortalProfile,
  submitDeveloperDocFeedback,
} from '../services/devPortalService.js';
import { getCustomerBillingSummary } from '../services/commercialBillingService.js';
import {
  createWebhookForDeveloper,
  listIncidentsForDeveloper,
  listWebhooksForDeveloper,
  retryWebhookDelivery,
  submitDeveloperSupportIncident,
  updateWebhookForDeveloper,
} from '../services/hacosPhase5aService.js';

export const devPortalRouter = Router();

function requirePortalUser(req: any, res: any) {
  const session = parseToken(req.headers?.authorization);
  if (!session) {
    res.status(401).json({ success: false, error: 'Authentication required.' });
    return null;
  }
  const user = db.findUserById(session.userId);
  if (!user || user.status !== 'active') {
    res.status(401).json({ success: false, error: 'User account not found or inactive.' });
    return null;
  }
  return user;
}

function sendOut(res: any, out: { status: number; code?: string; error?: string; data?: any }) {
  if (out.status >= 400) {
    return res.status(out.status).json({ success: false, code: out.code, error: out.error });
  }
  return res.status(out.status).json({ success: true, ...(out.data || {}) });
}

devPortalRouter.get('/overview', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return res.json(getDeveloperPortalOverview(user.id));
});

devPortalRouter.put('/profile', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return sendOut(res, saveDeveloperPortalProfile(user.id, req.body || {}));
});

devPortalRouter.post('/apps', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return sendOut(res, createSelfServiceDeveloperApp(user.id, req.body || {}));
});

devPortalRouter.post('/keys', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return sendOut(res, issueOrRotateSelfServiceKey(user.id, req.body || {}));
});

devPortalRouter.delete('/keys/:id', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return sendOut(res, revokeSelfServiceKey(user.id, req.params.id));
});

devPortalRouter.post('/feedback', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return sendOut(res, submitDeveloperDocFeedback(user.id, req.body || {}));
});

devPortalRouter.get('/billing', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return res.json(getCustomerBillingSummary(user.id));
});

// Phase 5A — Outbound Developer Webhooks & Support Incidents (strictly tenant-isolated)
devPortalRouter.get('/webhooks', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return res.json({ success: true, ...listWebhooksForDeveloper(user.id) });
});

devPortalRouter.post('/webhooks', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return sendOut(res, createWebhookForDeveloper(user.id, req.body || {}));
});

devPortalRouter.put('/webhooks/:id', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return sendOut(res, updateWebhookForDeveloper(user.id, req.params.id, req.body || {}));
});

devPortalRouter.post('/webhook-deliveries/:id/retry', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  const r = retryWebhookDelivery(req.params.id, user.id);
  return res.status(r.status).json({ success: r.ok, error: r.error, delivery: r.delivery });
});

devPortalRouter.get('/incidents', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return res.json({ success: true, incidents: listIncidentsForDeveloper(user.id) });
});

devPortalRouter.post('/incidents', (req, res) => {
  const user = requirePortalUser(req, res);
  if (!user) return;
  return sendOut(res, submitDeveloperSupportIncident(user.id, req.body || {}));
});

