<?php
header("Content-Type: application/json");
$expected = "783aa627f5445e38847f7843cab19ed7";
$got = $_SERVER["HTTP_X_PROBE_TOKEN"] ?? "";
if ($expected === "" || !hash_equals($expected, $got)) {
    http_response_code(403);
    echo json_encode(["error" => "forbidden"]);
    exit;
}
require_once __DIR__ . "/core/autoload.php";
use HambakTech\Core\Database;
use HambakTech\Core\Security;
use HambakTech\Services\PinSecurityService;

try {
    $db = Database::getInstance();
    $rows = $db->fetchAll("SELECT id, role, status, transaction_pin_hash, pin_failed_attempts, pin_locked_until, pin_set_at, pin_updated_by_admin_at, created_at FROM users");
    $formats = [];
    $lockedUsers = 0;
    $failedAttemptUsers = 0;
    $samples = [];
    foreach ($rows as $r) {
        $h = (string)($r["transaction_pin_hash"] ?? "");
        $trimH = trim($h);
        if ($trimH === "") {
            $fmt = "empty";
        } elseif (preg_match("/^(\$2[ayb]\$\d{2}\$)/", $trimH, $m)) {
            $fmt = "bcrypt:" . $m[1] . "len=" . strlen($trimH);
        } elseif (preg_match("/^(\$argon2[id]+\$[^$]+)/", $trimH, $m)) {
            $fmt = "argon2:" . $m[1] . ":len=" . strlen($trimH);
        } elseif (preg_match("/^[a-f0-9]{64}$/i", $trimH)) {
            $fmt = "sha256_hex64" . ($trimH === strtolower($trimH) ? "_lower" : "_mixed");
        } elseif (preg_match("/^[a-f0-9]{32}$/i", $trimH)) {
            $fmt = "md5_hex32";
        } elseif (preg_match("/^[a-f0-9]{40}$/i", $trimH)) {
            $fmt = "sha1_hex40";
        } elseif (preg_match("/^\d{4,6}$/", $trimH)) {
            $fmt = "plaintext_digits_len=" . strlen($trimH);
        } else {
            $fmt = "other:prefix=" . substr($trimH, 0, 8) . ":len=" . strlen($trimH);
        }
        $formats[$fmt] = ($formats[$fmt] ?? 0) + 1;
        if (!empty($r["pin_locked_until"]) && strtotime((string)$r["pin_locked_until"]) > time()) $lockedUsers++;
        if ((int)($r["pin_failed_attempts"] ?? 0) > 0) $failedAttemptUsers++;
        if (count($samples) < 15 && $trimH !== "" && !str_starts_with($fmt, "bcrypt:\$2y\$10")) {
            $samples[] = [
                "role" => $r["role"],
                "fmt" => $fmt,
                "valid_fn" => Security::isValidPinHash($trimH),
                "pin_set_at" => $r["pin_set_at"],
                "created_at" => $r["created_at"],
                "failed" => (int)$r["pin_failed_attempts"],
            ];
        }
    }

    $pinPolicyRow = $db->fetchOne("SELECT setting_value FROM system_settings WHERE setting_key = \"pin_policy_settings\" LIMIT 1");
    $secPolicyRow = $db->fetchOne("SELECT setting_value FROM system_settings WHERE setting_key = \"security_settings\" LIMIT 1");
    $svc = new PinSecurityService($db);

    $recentPinAudits = [];
    try {
        $auds = $db->fetchAll("SELECT action, details, created_at FROM referral_audit_logs WHERE entity_type = \"pin_security\" ORDER BY created_at DESC LIMIT 20");
        foreach ($auds as $a) {
            $recentPinAudits[] = $a;
        }
    } catch (\Throwable $e) {}

    $envInfo = [
        "resolved_env_file" => defined("HAMBAKTECH_RESOLVED_ENV_FILE") ? HAMBAKTECH_RESOLVED_ENV_FILE : null,
        "app_salt_set" => trim((string)(getenv("APP_SALT") ?: ($_ENV["APP_SALT"] ?? $_SERVER["APP_SALT"] ?? ""))) !== "",
        "app_salt_len" => strlen((string)(getenv("APP_SALT") ?: ($_ENV["APP_SALT"] ?? $_SERVER["APP_SALT"] ?? ""))),
        "pin_salt_set" => trim((string)(getenv("PIN_SALT") ?: ($_ENV["PIN_SALT"] ?? ""))) !== "",
        "jwt_secret_set" => trim((string)(getenv("JWT_SECRET") ?: ($_ENV["JWT_SECRET"] ?? ""))) !== "",
        "php_version" => PHP_VERSION,
        "sodium_loaded" => extension_loaded("sodium"),
    ];

    // Check if env file mentions SALT keys (names only!)
    $envKeys = [];
    if (!empty($envInfo["resolved_env_file"]) && is_readable($envInfo["resolved_env_file"])) {
        foreach (file($envInfo["resolved_env_file"], FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
            $line = trim($line);
            if ($line === "" || str_starts_with($line, "#") || !str_contains($line, "=")) continue;
            [$k, $v] = explode("=", $line, 2);
            $k = trim($k);
            if (stripos($k, "SALT") !== false || stripos($k, "PIN") !== false || stripos($k, "APP_") !== false) {
                $envKeys[$k] = strlen(trim($v, " \t\n\r\0\x0B\"'"));
            }
        }
    }

    echo json_encode([
        "total_users" => count($rows),
        "formats" => $formats,
        "locked_users" => $lockedUsers,
        "failed_attempt_users" => $failedAttemptUsers,
        "non_bcrypt10_samples" => $samples,
        "pin_policy_db" => $pinPolicyRow ? json_decode((string)$pinPolicyRow["setting_value"], true) : null,
        "security_settings_db" => $secPolicyRow ? json_decode((string)$secPolicyRow["setting_value"], true) : null,
        "effective_policy" => $svc->getPolicy(),
        "env_info" => $envInfo,
        "env_key_lengths" => $envKeys,
        "recent_pin_audits" => $recentPinAudits,
    ], JSON_PRETTY_PRINT);
} catch (\Throwable $e) {
    http_response_code(500);
    echo json_encode(["error" => $e->getMessage()]);
}
