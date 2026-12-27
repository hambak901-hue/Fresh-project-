import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawnSync } from 'child_process';

const src = fs.readFileSync('tmp/check_envs.mjs', 'utf8');
const host = (src.match(/SFTP_HOST\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const port = (src.match(/SFTP_PORT\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const user = (src.match(/SFTP_USER\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const pass = (src.match(/SFTP_PASS\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const PROD_ROOT = '/home/qfqzpeqx/public_html';
const PROD_URL = 'https://hambaktech.com.ng';
const netrcFile = path.join(os.tmpdir(), 'netrc_p1p_' + crypto.randomBytes(6).toString('hex'));
fs.writeFileSync(netrcFile, `machine ${host}\nlogin ${user}\npassword ${pass}\n`, { mode: 0o600 });

function sftpUpload(localPath, remotePath) {
  const r = spawnSync('curl', ['-sS', '--insecure', '--netrc-file', netrcFile, '--ftp-create-dirs', '-T', localPath, `sftp://${host}:${port}${remotePath}`], { encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
}
function sftpRemove(remotePath) {
  spawnSync('curl', ['-sS', '--insecure', '--netrc-file', netrcFile, '-Q', `-rm ${remotePath}`, `sftp://${host}:${port}/`], { encoding: 'utf8', timeout: 15000 });
}

const token = crypto.randomBytes(12).toString('hex');
const fname = '_tmp_p1p_' + token + '.php';
const localP = path.join(os.tmpdir(), fname);
const remoteP = PROD_ROOT + '/' + fname;
const php = `<?php
declare(strict_types=1);
register_shutdown_function(function () { @unlink(__FILE__); });
header('Content-Type: application/json; charset=utf-8');
if ((\$_GET['t'] ?? '') !== '${token}') { http_response_code(403); echo '{}'; exit; }
define('HAMBAKTECH_ROOT', __DIR__ . '/api');
require_once HAMBAKTECH_ROOT . '/core/autoload.php';
\$db = \\HambakTech\\Core\\Database::getInstance();
// Strictly NEVER select api_key, public_key, secret_key!
\$provs = \$db->fetchAll('SELECT id, name, provider_type, base_url, is_active, is_default, balance, last_ping_status, last_ping_latency, last_ping_at, (api_key IS NOT NULL AND api_key <> "") AS has_api_key, (secret_key IS NOT NULL AND secret_key <> "") AS has_secret FROM providers ORDER BY provider_type, name');
\$outCols = array_column(\$db->fetchAll('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_outbound_providers"'), 'COLUMN_NAME');
\$outProvs = \$db->fetchAll('SELECT * FROM hacos_outbound_providers');
\$outSafe = array_map(static function(\$r) {
  foreach (array_keys(\$r) as \$k) { if (preg_match('/(key|secret|token|pass)/i', \$k)) unset(\$r[\$k]); }
  return \$r;
}, \$outProvs);
\$svcDomains = \$db->fetchAll('SELECT category, COUNT(*) AS total, SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END) AS active_cnt FROM service_catalogue GROUP BY category ORDER BY category');
\$telNets = \$db->fetchAll('SELECT network, COUNT(*) AS total, SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END) AS active_cnt FROM telecom_plans GROUP BY network ORDER BY network');
\$mapStats = \$db->fetchAll('SELECT p.name AS provider, COUNT(m.id) AS mapped_services, SUM(CASE WHEN m.is_active=1 THEN 1 ELSE 0 END) AS active_mappings FROM provider_service_mappings m LEFT JOIN providers p ON p.id = m.provider_id GROUP BY p.name ORDER BY mapped_services DESC');
echo json_encode([
  'providers' => \$provs,
  'outbound_providers' => \$outSafe,
  'service_domains' => \$svcDomains,
  'telecom_networks' => \$telNets,
  'provider_mappings' => \$mapStats,
  'has_ziparchive' => class_exists('ZipArchive'),
  'has_domdocument' => class_exists('DOMDocument'),
], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
`;
try {
  fs.writeFileSync(localP, php, 'utf8');
  sftpUpload(localP, remoteP);
  const r = spawnSync('curl', ['-sS', '--max-time', '45', `${PROD_URL}/${fname}?t=${token}`], { encoding: 'utf8', timeout: 55000 });
  console.log(r.stdout);
} finally {
  try { fs.unlinkSync(localP); } catch {}
  sftpRemove(remoteP);
  try { fs.unlinkSync(netrcFile); } catch {}
}
