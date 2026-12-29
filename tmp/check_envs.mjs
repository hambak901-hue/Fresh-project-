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

const netrcFile = path.join(os.tmpdir(), 'netrc_ent_' + crypto.randomBytes(6).toString('hex'));
fs.writeFileSync(netrcFile, `machine ${SFTP_HOST}\nlogin ${SFTP_USER}\npassword ${SFTP_PASS}\n`, { mode: 0o600 });

function sftpUpload(localPath, remotePath) {
  const r = spawnSync('curl', ['-sS', '--insecure', '--netrc-file', netrcFile, '--ftp-create-dirs', '-T', localPath, `sftp://${SFTP_HOST}:${SFTP_PORT}${remotePath}`], { encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) throw new Error('SFTP upload failed: ' + (r.stderr || r.stdout));
}
function sftpRemove(remotePath) {
  spawnSync('curl', ['-sS', '--insecure', '--netrc-file', netrcFile, '-Q', `-rm ${remotePath}`, `sftp://${SFTP_HOST}:${SFTP_PORT}/`], { encoding: 'utf8', timeout: 15000 });
}
function runProbe(remoteRoot, baseUrl, phpBody, timeoutSec = 45) {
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
set_time_limit(120);
try {
${phpBody}
} catch (Throwable \$e) {
  http_response_code(500);
  echo json_encode(['ok' => false, 'error' => \$e->getMessage(), 'file' => basename(\$e->getFile()), 'line' => \$e->getLine()]);
}
`;
  fs.writeFileSync(localP, wrapped);
  try {
    sftpUpload(localP, remoteP);
    const resp = spawnSync('curl', ['-sS', '-w', '\nHTTP:%{http_code}', '--max-time', String(timeoutSec), `${baseUrl}/${fname}?t=${token}`], { encoding: 'utf8', timeout: (timeoutSec + 10) * 1000 });
    return { status: resp.status, body: resp.stdout, err: resp.stderr };
  } finally {
    sftpRemove(remoteP);
    try { fs.unlinkSync(localP); } catch {}
  }
}

const infoPhp = `
define('HAMBAKTECH_ROOT', __DIR__ . '/api');
require_once __DIR__ . '/api/core/autoload.php';
\$db = \\HambakTech\\Core\\Database::getInstance();
\$dbName = \$db->fetchOne('SELECT DATABASE() AS db')['db'] ?? null;
\$mr = \$db->fetchOne("SELECT id, employee_code, job_title FROM hacos_ai_employees WHERE employee_code='AIDEV' LIMIT 1");
\$ceo = \$db->fetchOne("SELECT id, role FROM users WHERE role='superadmin' AND status='active' ORDER BY created_at ASC LIMIT 1");
\$kbStats = \$db->fetchOne("SELECT COUNT(*) AS total, SUM(lifecycle_status='published') AS pub, SUM(audience_scope='customer_approved' AND lifecycle_status='published') AS cust FROM hacos_knowledge_documents");
echo json_encode([
  'ok' => true,
  'php_version' => PHP_VERSION,
  'has_zip' => class_exists('ZipArchive'),
  'db_name' => \$dbName,
  'mr_cris' => \$mr,
  'ceo' => \$ceo,
  'kb_stats' => \$kbStats,
  'has_api_services' => is_dir(__DIR__ . '/api/services'),
  'has_backend_services' => is_dir(__DIR__ . '/backend/services'),
  'aistudio_exists' => is_dir(__DIR__ . '/assets/aistudio'),
]);
`;

console.log('--- Staging ---');
console.log(runProbe(STAGING_ROOT, STAGING_URL, infoPhp));
console.log('--- Production ---');
console.log(runProbe(PROD_ROOT, PROD_URL, infoPhp));

try { fs.unlinkSync(netrcFile); } catch {}
