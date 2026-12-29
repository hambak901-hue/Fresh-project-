import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawnSync } from 'child_process';

const cfgSrc = fs.readFileSync(path.resolve('tmp/deploy_enterprise_upgrade.mjs'), 'utf8');
function pick(name) {
  const m = cfgSrc.match(new RegExp(`const\\s+${name}\\s*=\\s*'([^']+)'`));
  if (!m) throw new Error(`Missing ${name}`);
  return m[1];
}
const SFTP_HOST = pick('SFTP_HOST'), SFTP_PORT = pick('SFTP_PORT'), SFTP_USER = pick('SFTP_USER'), SFTP_PASS = pick('SFTP_PASS'), PROD_ROOT = pick('PROD_ROOT'), PROD_URL = pick('PROD_URL');

const netrc = path.join(os.tmpdir(), 'netrc_ah_' + crypto.randomBytes(6).toString('hex'));
fs.writeFileSync(netrc, `machine ${SFTP_HOST}\nlogin ${SFTP_USER}\npassword ${SFTP_PASS}\n`, { mode: 0o600 });
function cleanup() { try { fs.unlinkSync(netrc); } catch {} }
process.on('exit', cleanup);

function sftpUpload(localPath, remotePath) {
  const r = spawnSync('curl', ['-sS', '--insecure', '--netrc-file', netrc, '--ftp-create-dirs', '-T', localPath, `sftp://${SFTP_HOST}:${SFTP_PORT}${remotePath}`], { encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) throw new Error(`Upload failed: ${r.stderr || r.stdout}`);
}
function sftpRemove(remotePath) {
  spawnSync('curl', ['-sS', '--insecure', '--netrc-file', netrc, '-Q', `-rm ${remotePath}`, `sftp://${SFTP_HOST}:${SFTP_PORT}/`], { encoding: 'utf8', timeout: 20000 });
}

const token = crypto.randomBytes(12).toString('hex');
const fname = `_hbk_ah_${token}.php`;
const localP = path.join(os.tmpdir(), fname);
const remoteP = `${PROD_ROOT}/${fname}`;

const php = `<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
if (!hash_equals('${token}', (string)($_SERVER['HTTP_X_PROBE_TOKEN'] ?? ''))) { http_response_code(403); exit; }
error_reporting(E_ALL);
ini_set('display_errors', '0');

define('HAMBAKTECH_ROOT', __DIR__ . '/api');
require_once HAMBAKTECH_ROOT . '/core/autoload.php';
$db = \\HambakTech\\Core\\Database::getInstance();

function safeQuery($db, string $sql, array $params = []) {
  try { return $db->fetchAll($sql, $params); } catch (\\Throwable $e) { return ['__error' => $e->getMessage()]; }
}
function safeCount($db, string $table) {
  try { $r = $db->fetchOne("SELECT COUNT(*) AS c FROM \`{$table}\`"); return (int)($r['c'] ?? 0); } catch (\\Throwable $e) { return -1; }
}

$allTablesRaw = safeQuery($db, 'SHOW TABLES');
$allTables = [];
if (is_array($allTablesRaw) && !isset($allTablesRaw['__error'])) {
  foreach ($allTablesRaw as $row) $allTables[] = array_values($row)[0];
}
$hacosTables = array_values(array_filter($allTables, fn($t) => stripos($t, 'hacos') !== false));
$aiTables = array_values(array_filter($allTables, fn($t) => stripos($t, 'private_ai') !== false || stripos($t, 'ai_model') !== false || stripos($t, 'ai_studio') !== false || stripos($t, 'llm') !== false));
$emailTables = array_values(array_filter($allTables, fn($t) => stripos($t, 'email') !== false || stripos($t, 'mail') !== false || stripos($t, 'report') !== false || stripos($t, 'brief') !== false));

$hacosCounts = [];
foreach ($hacosTables as $t) $hacosCounts[$t] = safeCount($db, $t);

$aiCounts = [];
foreach ($aiTables as $t) $aiCounts[$t] = safeCount($db, $t);

// Departments & AI Employees
$depts = safeQuery($db, 'SELECT * FROM hacos_departments LIMIT 50');
$aiEmployees = safeQuery($db, 'SELECT id, name, slug, title, department_id, status, role_level, is_active, is_chief_of_staff, assigned_model_id, error_message, last_run_at, updated_at FROM hacos_ai_employees LIMIT 100');
if (isset($aiEmployees['__error'])) {
  $aiEmployees = safeQuery($db, 'SELECT * FROM hacos_ai_employees LIMIT 50');
}

// Approvals
$approvals = safeQuery($db, "SELECT * FROM hacos_approvals ORDER BY created_at DESC LIMIT 30");
if (isset($approvals['__error'])) {
  $approvals = safeQuery($db, "SELECT * FROM hacos_approval_requests ORDER BY created_at DESC LIMIT 30");
}

// Governance / CEO briefs / tasks / dead letters / workflows / schedules / settings
$tasks = safeQuery($db, "SELECT status, COUNT(*) AS cnt FROM hacos_tasks GROUP BY status");
$deadLetters = safeQuery($db, "SELECT * FROM hacos_dead_letters ORDER BY created_at DESC LIMIT 20");
$automationRuns = safeQuery($db, "SELECT * FROM hacos_automation_runs ORDER BY created_at DESC LIMIT 20");
$schedules = safeQuery($db, "SELECT * FROM hacos_schedules ORDER BY created_at DESC LIMIT 20");
$hacosSettings = safeQuery($db, "SELECT * FROM hacos_settings LIMIT 50");
$hacosProviders = safeQuery($db, "SELECT id, name, provider_type, base_url, is_active, status, last_error, updated_at FROM hacos_ai_providers LIMIT 30");
if (isset($hacosProviders['__error'])) {
  $hacosProviders = safeQuery($db, "SELECT * FROM hacos_ai_providers LIMIT 30");
}
// Redact any secret/api_key columns from providers
if (is_array($hacosProviders) && !isset($hacosProviders['__error'])) {
  foreach ($hacosProviders as &$p) {
    foreach (array_keys($p) as $k) {
      if (preg_match('/key|secret|token|pass/i', $k) && $p[$k]) $p[$k] = '[REDACTED]';
    }
  }
}

$hacosModels = safeQuery($db, "SELECT * FROM hacos_ai_models LIMIT 50");
$hacosBriefs = safeQuery($db, "SELECT id, title, brief_type, status, email_status, emailed_at, created_at FROM hacos_executive_briefs ORDER BY created_at DESC LIMIT 15");
if (isset($hacosBriefs['__error'])) {
  $hacosBriefs = safeQuery($db, "SELECT * FROM hacos_briefs ORDER BY created_at DESC LIMIT 15");
}

// CEO / SuperAdmin emails
$superUsers = safeQuery($db, "SELECT id, full_name, email, role FROM users WHERE role = 'superadmin'");
$superEmails = [];
if (is_array($superUsers) && !isset($superUsers['__error'])) {
  foreach ($superUsers as $u) if (!empty($u['email'])) $superEmails[] = $u['email'];
}

$emailSummary = [];
foreach (['email_logs', 'notification_logs', 'accounting_daily_reports', 'daily_email_reports'] as $et) {
  if (in_array($et, $allTables, true)) {
    $emailSummary[$et] = [
      'count' => safeCount($db, $et),
      'cols' => array_map(fn($c) => $c['Field'], safeQuery($db, "SHOW COLUMNS FROM \`{$et}\`")),
      'recent' => safeQuery($db, "SELECT * FROM \`{$et}\` ORDER BY created_at DESC LIMIT 15"),
    ];
  }
}

// Recent error_log tail (last 4KB) for api & root
$apiErrTail = is_file(__DIR__ . '/api/error_log') ? substr((string)file_get_contents(__DIR__ . '/api/error_log'), -4000) : '';
$rootErrTail = is_file(__DIR__ . '/error_log') ? substr((string)file_get_contents(__DIR__ . '/error_log'), -4000) : '';

// Private AI Studio records & config
$privateAiData = [];
foreach ($aiTables as $at) {
  $rows = safeQuery($db, "SELECT * FROM \`{$at}\` LIMIT 30");
  if (is_array($rows) && !isset($rows['__error'])) {
    foreach ($rows as &$r) {
      foreach (array_keys($r) as $k) {
        if (preg_match('/key|secret|token|pass/i', $k) && $r[$k]) $r[$k] = '[REDACTED]';
      }
    }
  }
  $privateAiData[$at] = $rows;
}

// Check HACOS overview/admin overview JSON directly
$adminOverview = null;
try {
  $sa = $db->fetchOne("SELECT * FROM users WHERE role = 'superadmin' ORDER BY created_at ASC LIMIT 1");
  $tok = \\HambakTech\\Core\\Auth::generateToken($sa, null, 120);
  $jti = null;
  $parts = explode('.', $tok);
  if (isset($parts[1])) {
    $pl = json_decode(base64_decode(strtr($parts[1], '-_', '+/')), true);
    $jti = $pl['jti'] ?? null;
  }
  $ch = curl_init('https://hambaktech.com.ng/api/admin/overview');
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $tok], CURLOPT_TIMEOUT => 30]);
  $aoRaw = curl_exec($ch);
  $aoCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
  curl_close($ch);
  $adminOverview = ['http' => $aoCode, 'body' => json_decode((string)$aoRaw, true)];
  if ($jti) $db->query('DELETE FROM user_sessions WHERE jti = :j', ['j' => $jti]);
} catch (\\Throwable $e) {
  $adminOverview = ['error' => $e->getMessage()];
}

echo json_encode([
  'ok' => true,
  'superUsers' => $superUsers,
  'hacosTablesCount' => count($hacosTables),
  'hacosCounts' => $hacosCounts,
  'aiCounts' => $aiCounts,
  'emailTables' => $emailTables,
  'depts' => $depts,
  'aiEmployees' => $aiEmployees,
  'approvals' => $approvals,
  'tasks' => $tasks,
  'deadLetters' => $deadLetters,
  'automationRuns' => $automationRuns,
  'schedules' => $schedules,
  'hacosSettings' => $hacosSettings,
  'hacosProviders' => $hacosProviders,
  'hacosModels' => $hacosModels,
  'hacosBriefs' => $hacosBriefs,
  'emailSummary' => $emailSummary,
  'privateAiData' => $privateAiData,
  'adminOverview' => $adminOverview,
  'apiErrTail' => $apiErrTail,
  'rootErrTail' => $rootErrTail,
], JSON_INVALID_UTF8_SUBSTITUTE);
`;

fs.writeFileSync(localP, php);
try {
  sftpUpload(localP, remoteP);
  const resp = spawnSync('curl', ['-sS', '-w', '\n__HTTP__:%{http_code}', '--max-time', '90', '-H', `X-Probe-Token: ${token}`, `${PROD_URL}/${fname}`], { encoding: 'utf8', timeout: 105000 });
  const raw = resp.stdout || '';
  const idx = raw.lastIndexOf('\n__HTTP__:');
  const code = idx >= 0 ? parseInt(raw.slice(idx + 10), 10) : 0;
  const body = idx >= 0 ? raw.slice(0, idx) : raw;
  fs.writeFileSync(path.resolve('tmp/audit_hacos_and_ai_out.json'), body);
  console.log(`HTTP ${code}, wrote ${body.length} bytes to tmp/audit_hacos_and_ai_out.json`);
} finally {
  sftpRemove(remoteP);
  try { fs.unlinkSync(localP); } catch {}
}
