/**
 * @file server.ts
 * Main entry point for HambakTech Enterprise Portal.
 * Runs Express with API endpoints and Vite middlewares in development.
 */

import express from 'express';
import http from 'http';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { authRouter } from './server/routes/auth.js';
import { systemRouter } from './server/routes/system.js';
import { walletRouter } from './server/routes/wallet.js';
import { verificationRouter } from './server/routes/verification.js';
import { identityWebhookRouter } from './server/routes/identityWebhooks.js';
import { telecomRouter } from './server/routes/telecom.js';
import { cpanelRouter } from './server/routes/cpanel.js';
import { cmsRouter } from './server/routes/cms.js';
import { customerRouter } from './server/routes/customer.js';
import { adminRouter } from './server/routes/admin.js';
import { adminOpsRouter } from './server/routes/adminOps.js';
import { privateAiStudioRouter, nodeQueueRouter } from './server/routes/privateAiStudio.js';
import { kycRouter } from './server/routes/kyc.js';
import { printingRouter, adminPrintingRouter } from './server/routes/printing.js';
import { academyRouter, customerAcademyRouter, adminAcademyRouter } from './server/routes/academy.js';
import { hacosRouter, mobileV1Router } from './server/routes/hacos.js';
import { publicApiRouter } from './server/routes/publicApi.js';
import { devPortalRouter } from './server/routes/devPortal.js';
import {
  routingRouter,
  manualCostsRouter,
  manualFulfilmentRouter,
  handleManualCancel,
  pricingSafeguardRouter,
  availabilityPublicRouter,
  adminAvailabilityRouter,
} from './server/routes/routingAndManual.js';
import {
  modificationsRouter,
  adminModificationsRouter,
  enrolmentsRouter,
  adminEnrolmentsRouter,
  additionalServicesRouter,
  adminAdditionalServicesRouter,
  necoRouter,
  adminNecoRouter,
} from './server/routes/identityServices.js';
import {
  referralsRouter,
  adminReferralsRouter,
  adminWithdrawalsRouter,
  handleReferralGrowthReport,
} from './server/routes/referralsAndWithdrawals.js';
import { listCustomerApprovedKnowledge } from './server/services/hacosKnowledgeService.js';
import { supportAssistantRouter } from './server/routes/supportAssistant.js';
import { parseToken } from './server/routes/auth.js';
import { getDashboardConfig, normalizeDashboardKey } from './server/services/dashboardConfig.js';
import { db } from './server/db/database.js';
import { CREDENTIALS } from './server/config/credentials.js';

import { rateLimiter, sanitizeBody, csrfProtection } from './server/services/security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Process-level exception handling to prevent dev server exit
process.on('uncaughtException', (err) => {
  console.error('[HambakTech] Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('[HambakTech] Unhandled Rejection at:', promise, 'reason:', reason);
});

async function startServer() {
  const app = express();
  const portArgIndex = process.argv.indexOf('--port');
  const cliPort = portArgIndex !== -1 && process.argv[portArgIndex + 1] ? Number(process.argv[portArgIndex + 1]) : null;
  // AI Studio requires port 3000. In Cloud Run containers, process.env.PORT is 8080 (reserved for container ingress).
  const PORT = cliPort || (process.env.PORT && process.env.PORT !== '8080' ? Number(process.env.PORT) : 3000);
  const isProd = process.env.NODE_ENV === 'production';

  const configuredCorsOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOriginSet = new Set<string>([
    'https://hambaktech.com.ng',
    'https://www.hambaktech.com.ng',
    'http://hambaktech.com.ng',
    'http://www.hambaktech.com.ng',
    'https://staging.hambaktech.com.ng',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5173',
    ...(process.env.APP_URL ? [process.env.APP_URL.trim().replace(/\/+$/, '')] : []),
    ...configuredCorsOrigins,
  ]);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOriginSet.has(origin)) return callback(null, true);
        try {
          const parsed = new URL(origin);
          if (
            parsed.hostname === 'localhost' ||
            parsed.hostname === '127.0.0.1' ||
            parsed.hostname.endsWith('.hambaktech.com.ng') ||
            parsed.hostname.endsWith('.run.app')
          ) {
            return callback(null, true);
          }
        } catch {
          // fall through to deny
        }
        return callback(null, false);
      },
      credentials: true,
    })
  );
  app.use(express.json({
    limit: '10mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  const multipartRaw = express.raw({ type: 'multipart/form-data', limit: '25mb' });
  app.use('/api/admin/manual-fulfilment', multipartRaw);
  app.use('/api/modifications', multipartRaw);
  app.use('/api/admin/modifications', multipartRaw);
  app.use('/api/enrolments', multipartRaw);
  app.use('/api/admin/enrolments', multipartRaw);
  app.use('/api/additional-services', multipartRaw);
  app.use('/api/admin/additional-services', multipartRaw);
  app.use('/api/neco', multipartRaw);
  app.use('/api/admin/neco', multipartRaw);
  app.use('/api/customer/avatar', multipartRaw);

  // Security Headers & XSS Prevention
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      req.body = sanitizeBody(req.body);
    }
    next();
  });

  // CSRF Header Protection
  app.use(csrfProtection);

  // Health and root API ping
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      service: CREDENTIALS.app.name,
      domain: CREDENTIALS.app.domain,
      timestamp: new Date().toISOString(),
    });
  });

  // Rate limit sensitive endpoints
  app.use('/api/auth/login', rateLimiter('auth', 30, 60000));
  app.use('/api/auth/register', rateLimiter('auth', 20, 60000));
  app.use('/api/verification/verify', rateLimiter('financial', 50, 60000));
  app.use('/api/customer/upload', rateLimiter('upload', 20, 60000));
  app.use('/api/customer/avatar', rateLimiter('upload', 20, 60000));
  app.use('/api/printing/upload', rateLimiter('upload', 30, 60000));

  // Mount API modules
  app.use('/api/auth', authRouter);
  app.use('/api/system', systemRouter);
  app.use('/api/wallet', walletRouter);
  app.use('/api/verification', verificationRouter);
  app.use('/api/webhooks', identityWebhookRouter);
  app.use('/api/telecom', telecomRouter);
  app.use('/api/cpanel', cpanelRouter);
  app.use('/api/cms', cmsRouter);
  app.use('/api/academy', academyRouter);
  app.use('/api/customer', customerAcademyRouter);
  app.use('/api/customer', customerRouter);
  app.use('/api/admin', adminAcademyRouter);
  app.use('/api/admin/ai', privateAiStudioRouter);
  app.use('/api/node/v1', nodeQueueRouter);
  app.use('/api/admin/ops', adminOpsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/kyc', kycRouter);
  app.use('/api/printing', printingRouter);
  app.use('/api/admin/printing', adminPrintingRouter);
  app.use('/api/admin/routing', routingRouter);
  app.use('/api/admin', manualCostsRouter);
  app.use('/api/admin/manual-fulfilment', manualFulfilmentRouter);
  app.post('/api/manual-orders/:domain/:id/cancel', handleManualCancel);
  app.use('/api/admin/pricing/safeguard', pricingSafeguardRouter);
  app.use('/api/availability', availabilityPublicRouter);
  app.use('/api/admin/availability', adminAvailabilityRouter);
  app.use('/api/modifications', modificationsRouter);
  app.use('/api/admin/modifications', adminModificationsRouter);
  app.use('/api/enrolments', enrolmentsRouter);
  app.use('/api/admin/enrolments', adminEnrolmentsRouter);
  app.use('/api/additional-services', additionalServicesRouter);
  app.use('/api/admin/additional-services', adminAdditionalServicesRouter);
  app.use('/api/neco', necoRouter);
  app.use('/api/admin/neco', adminNecoRouter);
  app.use('/api/referrals', referralsRouter);
  app.use('/api/admin/referrals', adminReferralsRouter);
  app.use('/api/admin/withdrawals', adminWithdrawalsRouter);
  app.get('/api/admin/reports/referral-growth', handleReferralGrowthReport);
  app.use('/api/v1/hacos', hacosRouter);
  app.use('/api/v1/mobile/v1', mobileV1Router);
  app.use('/api/v1/public', publicApiRouter);
  app.use('/api/developer-portal', devPortalRouter);
  app.use('/api/support/assistant', supportAssistantRouter);
  app.get('/api/v1/knowledge/public', (req, res) => {
    const data = listCustomerApprovedKnowledge(String(req.query.q || ''), String(req.query.department || ''));
    return res.json({ success: true, ...data });
  });
  app.get('/api/dashboard/config', (req, res) => {
    const session = parseToken(req.headers.authorization);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const user = db.findUserById(session.userId);
    if (!user) {
      return res.status(401).json({ error: 'User does not exist' });
    }
    const dashKey = normalizeDashboardKey(user.assigned_dashboard, user.role);
    return res.json({
      success: true,
      dashboard_key: dashKey,
      config: getDashboardConfig(dashKey, 'published'),
    });
  });

  app.get('/api/app/version', (_req, res) => {
    res.json({
      available: true,
      android: {
        available: true,
        version_code: 3,
        latest_version_code: 3,
        min_version_code: 2,
        version_name: '1.0.2',
        download_url: '/downloads/hambaktech-v1.0.2.apk',
        size_label: '82 KB',
        min_android: 'Android 7.0+',
        force_update: false,
        reinstall_required: true,
        cert_sha256: '2A:1A:C0:0D:69:48:0B:7B:0A:99:FB:F5:82:27:25:A4:11:6C:6C:72:47:20:4A:16:75:CB:2F:73:62:56:24:0C',
        release_notes:
          'HAMBAKTECH v1.0.2: Full camera, microphone, speech dictation, notification, and media/file permission support on Android 7-15, improved offline recovery, and security hardening. One-time upgrade: uninstall the old app first, then install v1.0.2 and log back in (all server-side account data, wallet balances, and history stay completely safe).',
      },
      pwa: {
        version: '1.0.3',
      },
    });
  });

  // Never expose uploaded AI Studio attachment files via static serving or SPA fallback
  app.all('/assets/aistudio/*', (_req, res) => {
    res.status(404).type('text/plain').send('Not Found');
  });

  // Ensure unmatched /api/* endpoints return JSON 404 instead of SPA HTML
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      success: false,
      error: `API endpoint ${req.method} ${req.path} is not available in preview mode.`,
    });
  });

  const httpServer = http.createServer(app);

  httpServer.on('error', (err: any) => {
    console.error('[HambakTech Server Error]:', err);
  });

  // Development: Vite middleware mode / Production: Static bundle
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (transformed?.code) {
          const code = transformed.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled: WebSocket transport connect skipped */'
            )
            .replace('console.debug("[vite] connecting...");', '');
          res.status(200).setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.end(code);
          return;
        }
      } catch (err) {
        return next(err);
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[HambakTech Enterprise] Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
