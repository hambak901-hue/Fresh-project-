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

const netrc = path.join(os.tmpdir(), 'netrc_hd_' + crypto.randomBytes(6).toString('hex'));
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
const fname = `_hbk_hd_${token}.php`;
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

function q($db, string $sql) {
  try { return $db->fetchAll($sql); } catch (\\Throwable $e) { return ['__error' => $e->getMessage()]; }
}

echo json_encode([
  'approvals' => q($db, "SELECT * FROM hacos_approvals ORDER BY created_at DESC LIMIT 30"),
  'audit_issues' => q($db, "SELECT * FROM hacos_audit_issues ORDER BY created_at DESC LIMIT 30"),
  'executive_alerts' => q($db, "SELECT * FROM hacos_executive_alerts ORDER BY created_at DESC LIMIT 20"),
  'ops_incidents' => q($db, "SELECT * FROM hacos_ops_incidents ORDER BY created_at DESC LIMIT 20"),
  'finance_discrepancies' => q($db, "SELECT * FROM hacos_finance_discrepancies ORDER BY created_at DESC LIMIT 20"),
  'ai_emp_status' => q($db, "SELECT status, COUNT(*) AS cnt FROM hacos_ai_employees GROUP BY status"),
  'ai_emp_by_dept' => q($db, "SELECT d.name AS dept, e.status, COUNT(*) AS cnt FROM hacos_ai_employees e LEFT JOIN hacos_departments d ON d.id = e.department_id GROUP BY d.name, e.status ORDER BY d.name"),
  'ai_emp_issues' => q($db, "SELECT id, name, title, status, department_id FROM hacos_ai_employees WHERE status <> 'active' LIMIT 30"),
  'cos_emp' => q($db, "SELECT * FROM hacos_ai_employees WHERE LOWER(COALESCE(name,'')) LIKE '%chief%' OR LOWER(COALESCE(title,'')) LIKE '%chief%' OR LOWER(COALESCE(role_code,'')) LIKE '%cos%' LIMIT 10"),
  'cos_threads' => q($db, "SELECT * FROM hacos_cos_threads ORDER BY updated_at DESC LIMIT 15"),
  'cos_recent_msgs' => q($db, "SELECT id, thread_id, role, LEFT(content, 240) AS snippet, created_at FROM hacos_cos_messages ORDER BY created_at DESC LIMIT 15"),
  'task_runs_status' => q($db, "SELECT status, COUNT(*) AS cnt FROM hacos_ai_task_runs GROUP BY status"),
  'task_runs_errors' => q($db, "SELECT id, status, LEFT(COALESCE(error_message,''), 220) AS err, created_at FROM hacos_ai_task_runs WHERE status IN ('failed','error','timeout','blocked') ORDER BY created_at DESC LIMIT 15"),
  'gateway_jobs_status' => q($db, "SELECT status, COUNT(*) AS cnt FROM hacos_ai_gateway_jobs GROUP BY status"),
  'gateway_jobs_errors' => q($db, "SELECT id, status, provider_id, model_code, LEFT(COALESCE(error_message,''), 220) AS err, created_at FROM hacos_ai_gateway_jobs WHERE status IN ('failed','error','timeout','circuit_open') ORDER BY created_at DESC LIMIT 15"),
  'tool_logs_status' => q($db, "SELECT status, COUNT(*) AS cnt FROM hacos_ai_tool_execution_logs GROUP BY status"),
  'tool_logs_errors' => q($db, "SELECT id, tool_name, status, LEFT(COALESCE(error_message,''), 220) AS err, created_at FROM hacos_ai_tool_execution_logs WHERE status IN ('failed','error','denied') ORDER BY created_at DESC LIMIT 15"),
  'dept_tasks_status' => q($db, "SELECT status, COUNT(*) AS cnt FROM hacos_department_tasks GROUP BY status"),
  'automation_schedules' => q($db, "SELECT * FROM hacos_automation_schedules ORDER BY id"),
  'automation_runs_summary' => q($db, "SELECT status, COUNT(*) AS cnt FROM hacos_automation_runs GROUP BY status"),
  'automation_runs_recent' => q($db, "SELECT * FROM hacos_automation_runs ORDER BY created_at DESC LIMIT 12"),
  'provider_circuits' => q($db, "SELECT * FROM hacos_ai_provider_circuits"),
  'report_deliveries_status' => q($db, "SELECT status, COUNT(*) AS cnt FROM hacos_report_deliveries GROUP BY status"),
  'report_deliveries_recent' => q($db, "SELECT * FROM hacos_report_deliveries ORDER BY created_at DESC LIMIT 15"),
  'email_logs_status' => q($db, "SELECT status, COUNT(*) AS cnt FROM email_logs GROUP BY status"),
  'email_logs_ceo' => q($db, "SELECT id, recipient_email, subject, status, LEFT(COALESCE(error_message,''), 200) AS err, created_at FROM email_logs WHERE recipient_email IN ('admin@hambaktech.com.ng','hambak901@gmail.com') ORDER BY created_at DESC LIMIT 25"),
  'accounting_daily_reports' => q($db, "SELECT * FROM accounting_periodic_report_logs ORDER BY created_at DESC LIMIT 15"),
  'admin_ops_daily_reports' => q($db, "SELECT * FROM admin_ops_daily_report_logs ORDER BY created_at DESC LIMIT 15"),
  'hacos_reports_recent' => q($db, "SELECT * FROM hacos_reports ORDER BY created_at DESC LIMIT 12"),
  'hacos_dept_reports_recent' => q($db, "SELECT * FROM hacos_department_reports ORDER BY created_at DESC LIMIT 10"),
  'hacos_notif_status' => q($db, "SELECT status, COUNT(*) AS cnt FROM hacos_notification_logs GROUP BY status"),
  'hacos_notif_recent_fail' => q($db, "SELECT * FROM hacos_notification_logs WHERE status IN ('failed','error','bounced') ORDER BY created_at DESC LIMIT 10"),
  'api_incidents' => q($db, "SELECT * FROM hacos_api_incidents ORDER BY created_at DESC LIMIT 10"),
  'knowledge_conflicts' => q($db, "SELECT * FROM hacos_knowledge_conflicts LIMIT 10"),
  'cs_escalations' => q($db, "SELECT * FROM hacos_cs_escalations LIMIT 10"),
  'cs_drafts' => q($db, "SELECT * FROM hacos_cs_reply_drafts LIMIT 10"),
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
  fs.writeFileSync(path.resolve('tmp/audit_hacos_deep_out.json'), body);
  console.log(`HTTP ${code}, wrote ${body.length} bytes`);
} finally {
  sftpRemove(remoteP);
  try { fs.unlinkSync(localP); } catch {}
}
