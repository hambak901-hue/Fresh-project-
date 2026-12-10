import { execSync } from 'child_process';
import fs from 'fs';

const targetEmail = (process.env.TARGET_ADMIN_EMAIL || 'admin@hambaktech.com.ng').trim();
const targetPassword = process.env.TARGET_ADMIN_PASSWORD || '';
if (!targetPassword) {
  console.error('TARGET_ADMIN_PASSWORD environment variable is required.');
  process.exit(1);
}

const php = `<?php
header("Content-Type: application/json");
$cfg = require __DIR__ . "/api/config/config.php";
$pdo = new PDO("mysql:host=" . $cfg["database"]["host"] . ";dbname=" . $cfg["database"]["database"] . ";charset=utf8mb4", $cfg["database"]["username"], $cfg["database"]["password"]);

$targetEmail = ${JSON.stringify(targetEmail)};
$hash = password_hash(${JSON.stringify(targetPassword)}, PASSWORD_BCRYPT, ['cost' => 12]);
$stmtUpd = $pdo->prepare("UPDATE users SET password_hash = ?, role = 'superadmin', status = 'active' WHERE email = ?");
$stmtUpd->execute([$hash, $targetEmail]);

$stmt = $pdo->prepare("SELECT id, email, full_name, role, status FROM users WHERE email = ?");
$stmt->execute([$targetEmail]);
echo json_encode($stmt->fetchAll(PDO::FETCH_ASSOC));
@unlink(__FILE__);
`;

fs.writeFileSync('/tmp/_fix_admins.php', php);
execSync('curl -s -m 30 -T /tmp/_fix_admins.php --user "${process.env.CPANEL_FTP_USER || ''}:${process.env.CPANEL_SFTP_PASS || ''}" "ftp://${process.env.CPANEL_FTP_HOST || ''}:21/public_html/_fix_admins.php"');
console.log(execSync('curl -s "https://hambaktech.com.ng/_fix_admins.php"', { encoding: 'utf-8' }));
