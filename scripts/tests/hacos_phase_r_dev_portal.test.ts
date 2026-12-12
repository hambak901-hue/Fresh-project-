/**
 * @file scripts/tests/hacos_phase_r_dev_portal.test.ts
 * Automated verification suite for HACOS Phase R — Customer Developer Portal & OpenAPI 3.1 Spec.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { publicApiRouter } from '../../server/routes/publicApi';
import { devPortalRouter } from '../../server/routes/devPortal';
import { db } from '../../server/db/database';
import { generateToken } from '../../server/routes/auth';

const ROOT = process.cwd();

test('Phase R SQL migration symmetry, PHP HambakTech namespace wiring, OpenAPI spec & Frontend safety', () => {
  const upgradeSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_r_dev_portal_upgrade.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'backend/database/migrations/2026_12_hacos_phase_r_dev_portal_rollback.sql'),
    'utf8'
  );

  assert.doesNotMatch(upgradeSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS/i);
  const createdTables = [...upgradeSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  const droppedTables = [...rollbackSql.matchAll(/DROP TABLE IF EXISTS\s+`([a-z0-9_]+)`/gi)].map((m) => m[1]);
  assert.equal(createdTables.length, 2);
  assert.equal(droppedTables.length, 2);
  assert.deepEqual([...createdTables].sort(), [...droppedTables].sort());

  const svcPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosDevPortalService.php'), 'utf8');
  const ctrlPhp = fs.readFileSync(path.join(ROOT, 'backend/controllers/HacosDevPortalController.php'), 'utf8');
  assert.match(svcPhp, /namespace HambakTech\\Services\\Hacos;/);
  assert.match(ctrlPhp, /namespace HambakTech\\Controllers;/);

  const schemaSyncPhp = fs.readFileSync(path.join(ROOT, 'backend/core/SchemaSync.php'), 'utf8');
  assert.match(schemaSyncPhp, /syncHacosPhaseRDevPortalSchema/);
  const foundationPhp = fs.readFileSync(path.join(ROOT, 'backend/services/Hacos/HacosFoundationService.php'), 'utf8');
  assert.match(foundationPhp, /syncHacosPhaseRDevPortalSchema/);
  const indexPhp = fs.readFileSync(path.join(ROOT, 'backend/index.php'), 'utf8');
  assert.match(indexPhp, /\/api\/v1\/public\/openapi\.json/);
  assert.match(indexPhp, /\/api\/developer-portal\/overview/);

  const portalTsx = fs.readFileSync(path.join(ROOT, 'src/components/developer/DeveloperPortalPage.tsx'), 'utf8');
  assert.doesNotMatch(portalTsx, /style=\{\{|window\.alert|window\.open|dangerouslySetInnerHTML/);
});

test('Express Phase R E2E: OpenAPI 3.1 driven from Phase Q, onboarding/terms gate, self-service isolation, prod approval gate, key rotate/revoke & feedback', async () => {
  const snapshot = JSON.parse(JSON.stringify(db.data));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/public', publicApiRouter);
  app.use('/api/developer-portal', devPortalRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const pubBase = `http://127.0.0.1:${port}/api/v1/public`;
  const devBase = `http://127.0.0.1:${port}/api/developer-portal`;

  try {
    const custA = { id: 'usr_pr_a', full_name: 'Dev A', email: 'deva@test.local', role: 'customer', status: 'active', token_version: 1, wallet_balance: 5000 };
    const custB = { id: 'usr_pr_b', full_name: 'Dev B', email: 'devb@test.local', role: 'customer', status: 'active', token_version: 1, wallet_balance: 5000 };
    db.data.users = [...(db.data.users || []), custA, custB];
    db.saveDatabase();

    const tokA = generateToken(custA.id, custA.role, custA.token_version);
    const tokB = generateToken(custB.id, custB.role, custB.token_version);

    const reqAs = async (token: string, urlPath: string, opts: RequestInit = {}) => {
      const r = await fetch(`${devBase}${urlPath}`, {
        ...opts,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(opts.headers || {}),
        },
      });
      return { status: r.status, data: (await r.json()) as any };
    };

    // 1. OpenAPI 3.1 spec is public & driven from Phase Q endpoints (zero Runware/admin paths)
    const specRes = await fetch(`${pubBase}/openapi.json`);
    assert.equal(specRes.status, 200);
    const spec = (await specRes.json()) as any;
    assert.equal(spec.openapi, '3.1.0');
    assert.ok(spec.paths['/api/v1/public/health']);
    assert.ok(spec.paths['/api/v1/public/identity/nin-verify']);
    assert.equal(spec.paths['/api/v1/hacos/overview'], undefined);
    assert.equal(spec.paths['/api/v1/public/ai/runware'], undefined);
    assert.equal(spec['x-governance'].live_billing_enabled, false);

    // 2. Unauthenticated portal rejected
    const unauth = await fetch(`${devBase}/overview`);
    assert.equal(unauth.status, 401);

    // 3. Cannot create sandbox app before accepting terms
    const noTerms = await reqAs(tokA, '/apps', { method: 'POST', body: JSON.stringify({ app_name: 'Early App' }) });
    assert.equal(noTerms.status, 422);
    assert.equal(noTerms.data.code, 'DEVELOPER_TERMS_REQUIRED');

    // 4. Save profile + accept terms
    const profRes = await reqAs(tokA, '/profile', {
      method: 'PUT',
      body: JSON.stringify({ organization_name: 'Acme Dev NG', technical_contact_email: 'tech@acme.ng', accept_terms: true }),
    });
    assert.equal(profRes.status, 200);
    assert.ok(profRes.data.profile.terms_accepted_at);

    // 5. Sandbox app starts active; Production app starts pending_approval
    const sbxApp = await reqAs(tokA, '/apps', {
      method: 'POST',
      body: JSON.stringify({ app_name: 'Acme Sandbox', environment: 'sandbox', allowed_scopes: ['public:read', 'catalog:read', 'telecom:read'] }),
    });
    assert.equal(sbxApp.status, 201);
    assert.equal(sbxApp.data.app.status, 'active');

    const prodApp = await reqAs(tokA, '/apps', {
      method: 'POST',
      body: JSON.stringify({ app_name: 'Acme Prod', environment: 'production' }),
    });
    assert.equal(prodApp.status, 201);
    assert.equal(prodApp.data.app.status, 'pending_approval');

    // 6. Production key blocked while pending CEO approval
    const blockedProdKey = await reqAs(tokA, '/keys', {
      method: 'POST',
      body: JSON.stringify({ app_id: prodApp.data.app.id, key_label: 'Try Prod' }),
    });
    assert.equal(blockedProdKey.status, 403);
    assert.equal(blockedProdKey.data.code, 'PRODUCTION_APP_PENDING_APPROVAL');

    // 7. Issue sandbox key, rotate, revoke, enforce tenant isolation (Dev B cannot touch Dev A key!)
    const key1 = await reqAs(tokA, '/keys', {
      method: 'POST',
      body: JSON.stringify({ app_id: sbxApp.data.app.id, key_label: 'Key One' }),
    });
    assert.equal(key1.status, 201);
    assert.ok(key1.data.plaintext_key_once.startsWith('hbk_test_'));
    assert.equal(key1.data.api_key.key_hash, undefined);

    const crossTenantRevoke = await reqAs(tokB, `/keys/${key1.data.api_key.id}`, { method: 'DELETE' });
    assert.equal(crossTenantRevoke.status, 404);

    const key2 = await reqAs(tokA, '/keys', {
      method: 'POST',
      body: JSON.stringify({ app_id: sbxApp.data.app.id, key_label: 'Key Two', rotate_from_key_id: key1.data.api_key.id }),
    });
    assert.equal(key2.status, 201);
    assert.equal(key2.data.api_key.rotated_from_key_id, key1.data.api_key.id);

    const revokeRes = await reqAs(tokA, `/keys/${key2.data.api_key.id}`, { method: 'DELETE' });
    assert.equal(revokeRes.status, 200);

    // 8. Submit doc feedback and verify overview reflects isolation
    const fb = await reqAs(tokA, '/feedback', {
      method: 'POST',
      body: JSON.stringify({ endpoint_key: 'public.telecom.airtime', rating: 5, category: 'clarity', comment: 'Super clear OpenAPI schema!' }),
    });
    assert.equal(fb.status, 201);

    const ovA = await reqAs(tokA, '/overview');
    assert.equal(ovA.status, 200);
    assert.equal(ovA.data.apps.length, 2);
    assert.equal(ovA.data.feedback.length, 1);

    const ovB = await reqAs(tokB, '/overview');
    assert.equal(ovB.status, 200);
    assert.equal(ovB.data.apps.length, 0);
    assert.equal(ovB.data.api_keys.length, 0);
    assert.equal(ovB.data.feedback.length, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const k of Object.keys(db.data as any)) {
      if (!(k in snapshot)) delete (db.data as any)[k];
    }
    Object.assign(db.data, snapshot);
    db.saveDatabase();
  }
});
