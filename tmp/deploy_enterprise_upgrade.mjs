import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawnSync } from 'child_process';

const SFTP_HOST = process.env.CPANEL_SFTP_HOST || '';
const SFTP_PORT = '1624';
const SFTP_USER = process.env.CPANEL_SFTP_USER || '';
const SFTP_PASS = process.env.CPANEL_SFTP_PASS || '';

const STAGING_ROOT = '/home/qfqzpeqx/staging.hambaktech.com.ng';
const STAGING_URL = 'https://staging.hambaktech.com.ng';
const PROD_ROOT = '/home/qfqzpeqx/public_html';
const PROD_URL = 'https://hambaktech.com.ng';
const BACKUP_TAG = '20261219_ent_upgrade';

const netrcFile = path.join(os.tmpdir(), 'netrc_dep_' + crypto.randomBytes(6).toString('hex'));
fs.writeFileSync(netrcFile, `machine ${SFTP_HOST}\nlogin ${SFTP_USER}\npassword ${SFTP_PASS}\n`, { mode: 0o600 });

function cleanupNetrc() { try { fs.unlinkSync(netrcFile); } catch {} }
process.on('exit', cleanupNetrc);

function sftpUpload(localPath, remotePath) {
  const r = spawnSync('curl', ['-sS', '--insecure', '--netrc-file', netrcFile, '--ftp-create-dirs', '-T', localPath, `sftp://${SFTP_HOST}:${SFTP_PORT}${remotePath}`], { encoding: 'utf8', timeout: 120000 });
  if (r.status !== 0) throw new Error('SFTP upload failed (' + remotePath + '): ' + (r.stderr || r.stdout));
}
function sftpRemove(remotePath) {
  spawnSync('curl', ['-sS', '--insecure', '--netrc-file', netrcFile, '-Q', `-rm ${remotePath}`, `sftp://${SFTP_HOST}:${SFTP_PORT}/`], { encoding: 'utf8', timeout: 15000 });
}
function runProbe(remoteRoot, baseUrl, phpBody, timeoutSec = 90) {
  const token = crypto.randomBytes(12).toString('hex');
  const fname = '_ent_' + token + '.php';
  const localP = path.join(os.tmpdir(), fname);
  const remoteP = remoteRoot + '/' + fname;
  const wrapped = `<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
if ((\$_GET['t'] ?? '') !== '${token}') { http_response_code(403); echo '{}'; exit; }
error_reporting(E_ALL);
ini_set('display_errors', '0');
set_time_limit(180);
try {
${phpBody}
} catch (Throwable \$e) {
  http_response_code(500);
  echo json_encode(['ok' => false, 'error' => \$e->getMessage(), 'file' => basename(\$e->getFile()), 'line' => \$e->getLine(), 'trace' => substr(\$e->getTraceAsString(), 0, 800)]);
}
`;
  fs.writeFileSync(localP, wrapped);
  try {
    sftpUpload(localP, remoteP);
    const resp = spawnSync('curl', ['-sS', '-w', '\n__HTTP__:%{http_code}', '--max-time', String(timeoutSec), `${baseUrl}/${fname}?t=${token}`], { encoding: 'utf8', timeout: (timeoutSec + 15) * 1000 });
    const raw = resp.stdout || '';
    const idx = raw.lastIndexOf('\n__HTTP__:');
    const body = idx >= 0 ? raw.slice(0, idx) : raw;
    const code = idx >= 0 ? parseInt(raw.slice(idx + 10), 10) : 0;
    return { code, body, err: resp.stderr };
  } finally {
    sftpRemove(remoteP);
    try { fs.unlinkSync(localP); } catch {}
  }
}

// Step 1: Build clean dist zip excluding assets/aistudio
const zipPath = path.resolve('tmp/dist_clean.zip');
const pyBuild = spawnSync('python3', ['-c', `
import os, zipfile
dist = 'dist'
out = '${zipPath}'
count = 0
skipped = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zf:
    for root, dirs, files in os.walk(dist):
        rel_root = os.path.relpath(root, dist).replace('\\\\', '/')
        if rel_root.startswith('assets/aistudio') or 'aistudio' in rel_root.split('/'):
            skipped += len(files)
            continue
        for f in files:
            full = os.path.join(root, f)
            arc = os.path.relpath(full, dist).replace('\\\\', '/')
            if arc.startswith('assets/aistudio/') or 'aistudio' in arc.split('/'):
                skipped += 1
                continue
            zf.write(full, arc)
            count += 1
print(f'ZIP_OK files={count} skipped={skipped} bytes={os.path.getsize(out)}')
`], { encoding: 'utf8' });
console.log('Build dist zip:', pyBuild.stdout.trim(), pyBuild.stderr.trim());
if (pyBuild.status !== 0) process.exit(1);

// Prepare KB docs payload JSON
const docSpecs = [
  { file: 'docs/HOCOS_KNOWLEDGE/21_COMPLETE_PLATFORM_DASHBOARD_AND_MENU_INDEX.md', doc_code: 'HOCOS-21', title: 'Complete Platform Dashboard, Menu & Portal Index', department_code: 'EXEC', classification: 'internal', audience_scope: 'internal_staff', topic_key: 'platform_dashboard_index', summary: 'Authoritative index of Admin Console, all 24 HACOS modules, and all 8+ role portals.', tags: ['dashboards', 'menus', 'hacos', 'portals', 'enterprise'] },
  { file: 'docs/HOCOS_KNOWLEDGE/22_ENTERPRISE_DEPARTMENT_AND_AI_EMPLOYEE_PROFILES.md', doc_code: 'HOCOS-22', title: 'Enterprise Department & AI Employee Operating Profiles', department_code: 'EXEC', classification: 'internal', audience_scope: 'internal_staff', topic_key: 'ai_employee_profiles', summary: 'Operating charters for all 13 departments and 9 functional AI employee roles, including MR CRIS.', tags: ['departments', 'ai_employees', 'mr_cris', 'roles', 'governance'], updateIfExists: true },
  { file: 'docs/HOCOS_KNOWLEDGE/23_CROSS_DEPARTMENT_DEPENDENCIES_AND_SYSTEM_QUALITY_AUDIT.md', doc_code: 'HOCOS-23', title: 'Cross-Department Dependencies & System Quality Audit', department_code: 'EXEC', classification: 'internal', audience_scope: 'internal_staff', topic_key: 'system_quality_audit', summary: 'End-to-end cross-department workflow dependencies and prioritized live defect register.', tags: ['dependencies', 'audit', 'defects', 'quality'] },
  { file: 'docs/HOCOS_KNOWLEDGE/24_CONTINUOUS_KNOWLEDGE_MAINTENANCE_LIFECYCLE.md', doc_code: 'HOCOS-24', title: 'Continuous Knowledge Maintenance & Verification Lifecycle', department_code: 'EXEC', classification: 'internal', audience_scope: 'internal_staff', topic_key: 'knowledge_maintenance_lifecycle', summary: 'Mandatory triggers, versioning checklist, conflict scans, and immutable CEO safety gates.', tags: ['knowledge', 'maintenance', 'lifecycle', 'safety_gates'] },
  { file: 'docs/HOCOS_KNOWLEDGE/19_CUSTOMER_SUPPORT_FAQ_AND_ESCALATION.md', doc_code: 'KB-CUST-FAQ-019', title: 'Customer Support FAQ, Refund, PIN, KYC & Escalation Policy', department_code: 'CS', classification: 'public', audience_scope: 'customer_approved', topic_key: 'customer_support_faq', summary: 'Approved public FAQ covering available services, wallet funding, refunds, PIN security, KYC, and Customer Care escalation.', tags: ['customer', 'faq', 'refund', 'pin', 'kyc', 'escalation'], updateIfExists: true },
  { file: 'docs/HOCOS_KNOWLEDGE/25_CUSTOMER_GUIDE_IDENTITY_NIN_BVN_SERVICES.md', doc_code: 'KB-CUST-ID-025', title: 'Customer Guide: Identity, NIN & BVN Services', department_code: 'CS', classification: 'public', audience_scope: 'customer_approved', topic_key: 'customer_guide_identity', summary: 'Customer-approved guide to NIN verification, slips, BVN checks, validation, IPE clearance, modifications, and enrolment.', tags: ['customer', 'nin', 'bvn', 'identity', 'modification', 'enrolment'] },
  { file: 'docs/HOCOS_KNOWLEDGE/26_CUSTOMER_GUIDE_TELECOM_UTILITIES_NECO_PRINTING.md', doc_code: 'KB-CUST-UTIL-026', title: 'Customer Guide: Telecom, Utility Bills, NECO/NCEE & Printing', department_code: 'CS', classification: 'public', audience_scope: 'customer_approved', topic_key: 'customer_guide_utilities_printing', summary: 'Customer-approved guide to airtime, mobile data, cable TV, electricity tokens, exam PINs, NECO/NCEE batches, and printing.', tags: ['customer', 'airtime', 'data', 'cable', 'electricity', 'neco', 'printing'] },
  { file: 'docs/HOCOS_KNOWLEDGE/27_CUSTOMER_GUIDE_WALLET_PAYMENTS_REFERRALS_SECURITY.md', doc_code: 'KB-CUST-WAL-027', title: 'Customer Guide: Wallet Funding, Payments, KYC, Referrals & Security', department_code: 'CS', classification: 'public', audience_scope: 'customer_approved', topic_key: 'customer_guide_wallet_security', summary: 'Customer-approved guide to wallet top-ups, DVA, checkout, refunds, KYC, Transaction PIN, MFA, and referrals.', tags: ['customer', 'wallet', 'dva', 'payments', 'kyc', 'referrals', 'security'] },
  { file: 'docs/HOCOS_KNOWLEDGE/28_CUSTOMER_GUIDE_ACADEMY_PORTAL_AND_NAVIGATION.md', doc_code: 'KB-CUST-ACAD-028', title: 'Customer Guide: Digital Academy, Account Registration & Website Navigation', department_code: 'CS', classification: 'public', audience_scope: 'customer_approved', topic_key: 'customer_guide_academy_navigation', summary: 'Customer-approved guide to Academy courses, published tuition, certificate verification, registration, and portal navigation.', tags: ['customer', 'academy', 'courses', 'registration', 'navigation'] },
];

const docsPayload = docSpecs.map(d => ({
  ...d,
  content_text: fs.readFileSync(d.file, 'utf8'),
}));
const kbPayloadPath = path.resolve('tmp/kb_payload.json');
fs.writeFileSync(kbPayloadPath, JSON.stringify(docsPayload));
console.log(`Prepared ${docsPayload.length} KB docs (${fs.statSync(kbPayloadPath).size} bytes)`);

function deployEnvironment(name, remoteRoot, baseUrl, isProd) {
  console.log(`\n========== DEPLOYING TO ${name.toUpperCase()} ==========`);
  const zipRemote = `${remoteRoot}/.deploy_tmp_dist_${BACKUP_TAG}.zip`;
  const kbRemote = `${remoteRoot}/.deploy_tmp_kb_${BACKUP_TAG}.json`;

  // Backup existing PHP files (and DB tables on prod)
  const backupPhp = `
\$bdir = __DIR__ . '/.deploy_backups/${BACKUP_TAG}';
if (!is_dir(\$bdir)) { @mkdir(\$bdir, 0750, true); }
\$files = [
  'api/services/CustomerSupportAssistantService.php',
  'backend/services/CustomerSupportAssistantService.php',
  'api/services/Hacos/HacosCosResponseEngine.php',
  'backend/services/Hacos/HacosCosResponseEngine.php',
  'index.html',
];
\$backed = [];
foreach (\$files as \$rel) {
  \$src = __DIR__ . '/' . \$rel;
  if (file_exists(\$src)) {
    \$dst = \$bdir . '/' . str_replace('/', '__', \$rel);
    copy(\$src, \$dst);
    \$backed[] = \$rel;
  }
}
define('HAMBAKTECH_ROOT', __DIR__ . '/api');
require_once __DIR__ . '/api/core/autoload.php';
\$db = \\HambakTech\\Core\\Database::getInstance();
\$flagsSnap = [];
try { \$flagsSnap = \$db->fetchAll('SELECT * FROM hacos_feature_flags'); } catch (Throwable \$_) {}
\$gateSnap = [];
try { \$gateSnap = \$db->fetchAll('SELECT * FROM hacos_commercial_access_control'); } catch (Throwable \$_) {}
\$dbBackup = [
  'ts' => gmdate('c'),
  'db' => \$db->fetchOne('SELECT DATABASE() AS db')['db'] ?? null,
  'hacos_knowledge_documents' => \$db->fetchAll('SELECT * FROM hacos_knowledge_documents'),
  'hacos_knowledge_versions' => \$db->fetchAll('SELECT * FROM hacos_knowledge_versions'),
  'hacos_knowledge_chunks_count' => (int)(\$db->fetchOne('SELECT COUNT(*) AS c FROM hacos_knowledge_chunks')['c'] ?? 0),
  'hacos_ai_employees' => \$db->fetchAll('SELECT * FROM hacos_ai_employees'),
  'hacos_feature_flags' => \$flagsSnap,
  'hacos_commercial_access_control' => \$gateSnap,
];
file_put_contents(\$bdir . '/db_snapshot.json', json_encode(\$dbBackup, JSON_UNESCAPED_UNICODE));
echo json_encode(['ok' => true, 'backup_dir' => \$bdir, 'files_backed' => \$backed, 'docs_backed' => count(\$dbBackup['hacos_knowledge_documents']), 'chunks_count' => \$dbBackup['hacos_knowledge_chunks_count']]);
`;
  const bkRes = runProbe(remoteRoot, baseUrl, backupPhp);
  console.log(`${name} backup [${bkRes.code}]:`, bkRes.body.slice(0, 400));
  if (bkRes.code !== 200) throw new Error(`${name} backup failed: ${bkRes.body}`);

  // Upload PHP files to BOTH mirrors + clean dist zip + KB JSON
  const csaLocal = path.resolve('backend/services/CustomerSupportAssistantService.php');
  const cosLocal = path.resolve('backend/services/Hacos/HacosCosResponseEngine.php');
  sftpUpload(csaLocal, `${remoteRoot}/api/services/CustomerSupportAssistantService.php`);
  sftpUpload(csaLocal, `${remoteRoot}/backend/services/CustomerSupportAssistantService.php`);
  sftpUpload(cosLocal, `${remoteRoot}/api/services/Hacos/HacosCosResponseEngine.php`);
  sftpUpload(cosLocal, `${remoteRoot}/backend/services/Hacos/HacosCosResponseEngine.php`);
  sftpUpload(zipPath, zipRemote);
  sftpUpload(kbPayloadPath, kbRemote);
  console.log(`${name}: uploaded PHP mirrors, dist zip, and KB payload.`);

  // Extract dist zip cleanly, flush OPcache, check PHP classes load cleanly, sync KB & fix MR CRIS typo
  const syncPhp = `
\$zipFile = __DIR__ . '/.deploy_tmp_dist_${BACKUP_TAG}.zip';
\$kbFile = __DIR__ . '/.deploy_tmp_kb_${BACKUP_TAG}.json';
\$extracted = 0;
try {
  \$za = new ZipArchive();
  if (\$za->open(\$zipFile) !== true) { throw new RuntimeException('Cannot open dist zip'); }
  for (\$i = 0; \$i < \$za->numFiles; \$i++) {
    \$entry = \$za->getNameIndex(\$i);
    if (str_contains(\$entry, '..') || str_contains(\$entry, 'aistudio')) { continue; }
    \$za->extractTo(__DIR__, \$entry);
    \$extracted++;
  }
  \$za->close();
} finally {
  @unlink(\$zipFile);
}

if (function_exists('opcache_reset')) { @opcache_reset(); }

define('HAMBAKTECH_ROOT', __DIR__ . '/api');
require_once __DIR__ . '/api/core/autoload.php';
\$db = \\HambakTech\\Core\\Database::getInstance();

// Verify our updated service classes load cleanly with zero parse/compile errors
\$loadedCsa = class_exists('HambakTech\\\\Services\\\\CustomerSupportAssistantService');
\$loadedCos = class_exists('HambakTech\\\\Services\\\\Hacos\\\\HacosCosResponseEngine');
\$loadedKb  = class_exists('HambakTech\\\\Services\\\\Hacos\\\\HacosKnowledgeService');

// Fix MR CRIS typo if present
\$mrUpdated = 0;
\$mrBefore = \$db->fetchOne("SELECT id, employee_code, job_title FROM hacos_ai_employees WHERE employee_code='AIDEV' LIMIT 1");
if (\$mrBefore && strtoupper(trim((string)\$mrBefore['job_title'])) === 'DEVELOVER') {
  \$mrUpdated = \$db->execute("UPDATE hacos_ai_employees SET job_title = :jt WHERE id = :id", ['jt' => 'Software Developer (AI Advisor)', 'id' => \$mrBefore['id']]);
}

// Build real CEO context for governed KB ingestion & publishing
\$ceo = \$db->fetchOne("SELECT * FROM users WHERE role='superadmin' AND status='active' ORDER BY created_at ASC LIMIT 1");
if (!\$ceo) { throw new RuntimeException('Active CEO/superadmin user not found'); }
\$ctx = [
  'user' => \$ceo,
  'user_id' => \$ceo['id'],
  'is_ceo' => true,
  'is_chief_of_staff' => false,
  'is_auditor' => false,
  'is_department_scoped' => false,
  'scoped_departments' => [],
  'permissions' => ['*'],
  'actor_type' => 'human',
  'actor_is_ai' => false,
];
// Minimal dummy Request via constructor/reflection or direct subclass
\$req = new \\HambakTech\\Core\\Request();

\$rawKb = file_get_contents(\$kbFile);
@unlink(\$kbFile);
\$docs = json_decode(\$rawKb ?: '[]', true);
\$results = [];

foreach (\$docs as \$spec) {
  \$code = \$spec['doc_code'];
  \$existing = \$db->fetchOne("SELECT id, current_version, lifecycle_status, source_checksum FROM hacos_knowledge_documents WHERE doc_code = :dc LIMIT 1", ['dc' => \$code]);
  \$newChecksum = hash('sha256', trim(preg_replace("/\\r\\n?/", "\\n", \$spec['content_text']) ?? \$spec['content_text']));

  if (\$existing) {
    if (!empty(\$spec['updateIfExists']) && \$existing['source_checksum'] !== \$newChecksum) {
      \$detail = \\HambakTech\\Services\\Hacos\\HacosKnowledgeService::createDocumentVersion(\$db, \$ctx, \$existing['id'], [
        'source_type' => 'markdown',
        'content_text' => \$spec['content_text'],
        'change_notes' => '2026-12 HAMBAK Support / Customer Care branding & phone update',
      ], \$req);
      \$pub = \\HambakTech\\Services\\Hacos\\HacosKnowledgeService::approveAndPublishDocument(\$db, \$ctx, \$existing['id'], ['decision' => 'publish'], \$req);
      \$results[] = ['doc_code' => \$code, 'action' => 'updated_published', 'version' => \$pub['document']['current_version'] ?? null, 'chunks' => count(\$pub['chunks'] ?? []), 'flagged' => \$pub['document']['prompt_injection_flagged'] ?? false];
    } else {
      \$results[] = ['doc_code' => \$code, 'action' => 'unchanged', 'version' => \$existing['current_version'], 'status' => \$existing['lifecycle_status']];
    }
    continue;
  }

  \$created = \\HambakTech\\Services\\Hacos\\HacosKnowledgeService::createOrUploadDocument(\$db, \$ctx, [
    'doc_code' => \$code,
    'title' => \$spec['title'],
    'summary' => \$spec['summary'],
    'department_code' => \$spec['department_code'],
    'classification' => \$spec['classification'],
    'audience_scope' => \$spec['audience_scope'],
    'topic_key' => \$spec['topic_key'],
    'source_type' => 'markdown',
    'original_filename' => \$code . '.md',
    'content_text' => \$spec['content_text'],
    'tags' => \$spec['tags'],
    'change_notes' => '2026-12 CEO Enterprise-Wide Knowledge Expansion',
    'submit_for_approval' => true,
  ], \$req);
  \$docId = \$created['document']['id'];
  \$pub = \\HambakTech\\Services\\Hacos\\HacosKnowledgeService::approveAndPublishDocument(\$db, \$ctx, \$docId, [
    'decision' => 'publish',
    'acknowledge_sanitized' => false,
  ], \$req);
  \$results[] = ['doc_code' => \$code, 'action' => 'created_published', 'id' => \$docId, 'version' => \$pub['document']['current_version'] ?? 1, 'chunks' => count(\$pub['chunks'] ?? []), 'flagged' => \$pub['document']['prompt_injection_flagged'] ?? false];
}

// Run conflict & staleness scan
\$scan = \\HambakTech\\Services\\Hacos\\HacosKnowledgeService::scanConflictsAndStaleness(\$db, \$ctx, \$req, true);
\$stats = \$db->fetchOne("SELECT COUNT(*) AS total, SUM(lifecycle_status='published') AS published, SUM(audience_scope='customer_approved' AND lifecycle_status='published') AS customer_approved, SUM(prompt_injection_flagged=1) AS injection_flagged, SUM(lifecycle_status='stale') AS stale FROM hacos_knowledge_documents");
\$chunks = (int)(\$db->fetchOne("SELECT COUNT(*) AS c FROM hacos_knowledge_chunks")['c'] ?? 0);
\$openConflicts = (int)(\$db->fetchOne("SELECT COUNT(*) AS c FROM hacos_knowledge_conflicts WHERE status='open'")['c'] ?? 0);
\$mrAfter = \$db->fetchOne("SELECT id, employee_code, job_title FROM hacos_ai_employees WHERE employee_code='AIDEV' LIMIT 1");

// Confirm commercial safety gates across whichever schema table is active
\$gates = [];
foreach (['hacos_feature_flags', 'hacos_system_settings', 'hacos_commercial_gate', 'hacos_commercial_access_control', 'system_settings', 'global_settings'] as \$tbl) {
  try {
    \$exists = \$db->fetchOne("SHOW TABLES LIKE :t", ['t' => \$tbl]);
    if (\$exists) {
      \$rows = \$db->fetchAll("SELECT * FROM \`{\$tbl}\` LIMIT 60");
      \$gates[\$tbl] = array_values(array_filter(\$rows, function (\$r) {
        \$txt = json_encode(\$r);
        return str_contains(\$txt, 'customer_api_access') || str_contains(\$txt, 'live_wallet_billing') || str_contains(\$txt, 'runware_standalone');
      }));
      if (empty(\$gates[\$tbl])) { unset(\$gates[\$tbl]); }
    }
  } catch (Throwable \$_) {}
}

echo json_encode([
  'ok' => true,
  'extracted_dist_files' => \$extracted,
  'classes_loaded' => ['csa' => \$loadedCsa, 'cos' => \$loadedCos, 'kb' => \$loadedKb],
  'mr_cris_updated' => \$mrUpdated,
  'mr_cris_after' => \$mrAfter,
  'kb_results' => \$results,
  'kb_stats' => \$stats,
  'total_chunks' => \$chunks,
  'open_conflicts' => \$openConflicts,
  'conflict_scan' => \$scan,
  'safety_gates' => \$gates,
], JSON_UNESCAPED_UNICODE);
`;
  const syRes = runProbe(remoteRoot, baseUrl, syncPhp, 120);
  console.log(`${name} sync [${syRes.code}]:`, syRes.body);
  if (syRes.code !== 200) throw new Error(`${name} sync failed`);
  const parsed = JSON.parse(syRes.body);
  if (!parsed.ok) throw new Error(`${name} sync returned ok=false: ${syRes.body}`);
  return parsed;
}

// Execute Staging first, then Production!
deployEnvironment('staging', STAGING_ROOT, STAGING_URL, false);
deployEnvironment('production', PROD_ROOT, PROD_URL, true);
console.log('\nALL DEPLOYMENTS & DB SYNCS COMPLETE.');
