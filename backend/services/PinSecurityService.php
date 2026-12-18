<?php
/**
 * @file PinSecurityService.php
 * Centralized Compulsory Transaction PIN Policy, Verification, Lockout & OTP Recovery Engine
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Core\SchemaSync;
use RuntimeException;

class PinSecurityService
{
    private Database $db;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?: Database::getInstance();
        SchemaSync::syncSecurityAndReferralSchema($this->db);
    }

    public function getPolicy(): array
    {
        $defaults = [
            'enforce_transaction_pin' => true,
            'require_pin_activation_for_all_customers' => true,
            'pin_length' => 4,
            'allow_weak_pins' => true,
            'pin_max_attempts' => 5,
            'pin_lockout_minutes' => 15,
            'otp_reset_expiry_minutes' => 15,
            'protected_categories' => [
                'nin_verification' => true,
                'bvn_verification' => true,
                'nin_modification' => true,
                'bvn_modification' => true,
                'nin_enrolment' => true,
                'telecom_data' => true,
                'telecom_airtime' => true,
                'telecom_pins' => true,
                'telecom_swap' => true,
                'telecom_bills' => true,
                'telecom_bulksms' => true,
                'wallet_transfer' => true,
                'identity_verification' => true,
                'identity_modification' => true,
                'identity_enrolment' => true,
                'referral_wallet_conversion' => true,
                'referral_withdrawal' => true,
                'neco_ncee_registration' => true,
            ],
        ];

        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "pin_policy_settings" LIMIT 1');
            if ($row && !empty($row['setting_value'])) {
                $cfg = json_decode((string)$row['setting_value'], true);
                if (is_array($cfg)) {
                    if (isset($cfg['protected_categories']) && is_array($cfg['protected_categories'])) {
                        $cfg['protected_categories'] = array_merge($defaults['protected_categories'], $cfg['protected_categories']);
                    }
                    $defaults = array_merge($defaults, $cfg);
                }
            }
            // Also honor security_settings overrides safely
            $secRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "security_settings" LIMIT 1');
            if ($secRow && !empty($secRow['setting_value'])) {
                $sec = json_decode((string)$secRow['setting_value'], true);
                if (is_array($sec)) {
                    if (array_key_exists('enforce_transaction_pin', $sec) && !isset($row)) {
                        $defaults['enforce_transaction_pin'] = (bool)$sec['enforce_transaction_pin'];
                    }
                    if (!isset($row['setting_value']) && isset($sec['pin_max_attempts'])) {
                        $defaults['pin_max_attempts'] = (int)$sec['pin_max_attempts'];
                    }
                    if (!isset($row['setting_value']) && isset($sec['pin_lockout_minutes'])) {
                        $defaults['pin_lockout_minutes'] = (int)$sec['pin_lockout_minutes'];
                    }
                }
            }
        } catch (\Throwable) {
        }

        // Enforce safe parameter floors & ceilings
        $defaults['pin_length'] = max(4, min(6, (int)$defaults['pin_length']));
        $defaults['pin_max_attempts'] = max(3, min(10, (int)$defaults['pin_max_attempts']));
        $defaults['pin_lockout_minutes'] = max(5, min(120, (int)$defaults['pin_lockout_minutes']));
        $defaults['otp_reset_expiry_minutes'] = max(5, min(60, (int)$defaults['otp_reset_expiry_minutes']));

        return $defaults;
    }

    public function getPublicPolicy(): array
    {
        $p = $this->getPolicy();
        return [
            'enforce_transaction_pin' => (bool)$p['enforce_transaction_pin'],
            'require_pin_activation_for_all_customers' => (bool)$p['require_pin_activation_for_all_customers'],
            'pin_length' => (int)$p['pin_length'],
            'allow_weak_pins' => (bool)$p['allow_weak_pins'],
            'pin_max_attempts' => (int)$p['pin_max_attempts'],
            'pin_lockout_minutes' => (int)$p['pin_lockout_minutes'],
            'protected_categories' => $p['protected_categories'],
        ];
    }

    public function validatePinFormat(string $pin, ?array $policy = null): ?string
    {
        $p = $policy ?: $this->getPolicy();
        $len = (int)$p['pin_length'];
        if (!preg_match('/^\d{' . $len . '}$/', $pin)) {
            return "Transaction PIN must be exactly {$len} numeric digits.";
        }
        return null;
    }

    public function isWeakPin(string $pin, array $user = []): ?string
    {
        $len = strlen($pin);
        if ($len === 0) {
            return 'Transaction PIN cannot be empty.';
        }

        // All identical digits (0000, 111111)
        if (count(array_unique(str_split($pin))) === 1) {
            return 'Weak PIN rejected: avoid repeating the same digit (e.g., ' . str_repeat($pin[0], $len) . ').';
        }

        // Ascending or descending sequential patterns (1234, 4321, 012345, etc.)
        $asc = '01234567890';
        $desc = '09876543210';
        if (str_contains($asc, $pin) || str_contains($desc, $pin)) {
            return 'Weak PIN rejected: sequential number patterns (like 1234 or 4321) are not allowed.';
        }

        // Repeated two-digit pairs (1212, 2323, 1010) or mirror patterns (1221, 1122)
        if ($len === 4 && ($pin[0] === $pin[2] && $pin[1] === $pin[3])) {
            return 'Weak PIN rejected: alternating pairs like 1212 are easy to guess.';
        }
        if ($len === 4 && ($pin[0] === $pin[1] && $pin[2] === $pin[3])) {
            return 'Weak PIN rejected: double-pair PINs like 1122 are not allowed.';
        }

        // Phone number substring check
        $phoneDigits = preg_replace('/\D/', '', (string)($user['phone_number'] ?? $user['phone_normalized'] ?? '')) ?? '';
        if (strlen($phoneDigits) >= $len && str_contains($phoneDigits, $pin)) {
            return 'Weak PIN rejected: your PIN cannot match part of your registered phone number.';
        }

        return null;
    }

    private function extractPinValue(array $source, array $keys): string
    {
        foreach ($keys as $key) {
            if (array_key_exists($key, $source) && $source[$key] !== null && !is_array($source[$key])) {
                $val = trim((string)$source[$key]);
                if ($val !== '') {
                    return $val;
                }
            }
        }
        return '';
    }

    private function verifyAgainstLegacyProfile(array $userRow, string $suppliedPin): bool
    {
        if ($suppliedPin === '') {
            return false;
        }
        $uid = (string)($userRow['id'] ?? '');
        $email = strtolower(trim((string)($userRow['email'] ?? '')));
        if ($uid === '' && $email === '') {
            return false;
        }

        try {
            $rows = $this->db->fetchAll(
                'SELECT cp.transactionPinHash
                 FROM CustomerProfile cp
                 LEFT JOIN User lu ON lu.id = cp.userId
                 WHERE cp.transactionPinHash IS NOT NULL
                   AND cp.transactionPinHash != ""
                   AND (cp.userId = :uid OR (:em != "" AND LOWER(COALESCE(lu.email, "")) = :em2))
                 ORDER BY cp.pinSetAt DESC, cp.updatedAt DESC
                 LIMIT 5',
                [
                    'uid' => $uid,
                    'em' => $email,
                    'em2' => $email,
                ]
            );
            foreach ($rows as $cp) {
                $cpHash = trim((string)($cp['transactionPinHash'] ?? ''));
                if ($cpHash !== '' && Security::verifyPin($suppliedPin, $cpHash)) {
                    return true;
                }
            }
        } catch (\Throwable) {
        }

        return false;
    }

    public function requiresPinForOperation(string $categoryKey, ?string $serviceKey = null): bool
    {
        $policy = $this->getPolicy();
        if (empty($policy['enforce_transaction_pin'])) {
            return false;
        }

        $cats = $policy['protected_categories'] ?? [];
        $skLower = strtolower(trim((string)$serviceKey));
        $ckLower = strtolower(trim($categoryKey));

        // Resolve domain-specific candidate keys before broad parent category keys
        $candidates = [];
        if ($ckLower === 'identity_verification' || in_array($skLower, ['nin_v1', 'nin_v2', 'vnin_verification', 'demo_v1', 'phone_v1', 'bvn_v1', 'bvn_retrieval'], true)) {
            if (str_starts_with($skLower, 'bvn') || str_starts_with($ckLower, 'bvn')) {
                $candidates = ['bvn_verification', 'identity_verification'];
            } else {
                $candidates = ['nin_verification', 'identity_verification'];
            }
        } elseif ($ckLower === 'identity_modification' || str_contains($skLower, 'mod')) {
            if (str_starts_with($skLower, 'bvn') || str_contains($ckLower, 'bvn')) {
                $candidates = ['bvn_modification', 'identity_modification'];
            } else {
                $candidates = ['nin_modification', 'identity_modification'];
            }
        } elseif ($ckLower === 'identity_enrolment' || str_contains($skLower, 'enrol')) {
            $candidates = ['nin_enrolment', 'enrolment', 'identity_enrolment'];
        } else {
            $aliasMap = [
                'telecom_bulksms' => ['telecom_bulksms', 'telecom_sms'],
                'telecom_sms' => ['telecom_sms', 'telecom_bulksms'],
                'telecom_swap' => ['telecom_swap', 'telecom_bills'],
            ];
            $candidates = $aliasMap[$ckLower] ?? [$ckLower];
        }

        $catEnabled = true;
        foreach ($candidates as $candidateKey) {
            if (array_key_exists($candidateKey, $cats)) {
                $catEnabled = (bool)$cats[$candidateKey];
                break;
            }
        }
        if (!$catEnabled) {
            return false;
        }

        // Compulsory identity & financial operations cannot be bypassed by a stale 0 in service_security_rules
        $compulsoryCategories = [
            'identity_verification',
            'nin_verification',
            'bvn_verification',
            'identity_modification',
            'nin_modification',
            'bvn_modification',
            'identity_enrolment',
            'nin_enrolment',
            'enrolment',
            'referral_wallet_conversion',
            'referral_withdrawal',
            'neco_ncee_registration',
            'neco_ncee_individual',
            'neco_ncee_bulk',
        ];
        if (!empty($policy['require_pin_activation_for_all_customers']) && (
            in_array($ckLower, $compulsoryCategories, true) ||
            count(array_intersect($candidates, $compulsoryCategories)) > 0
        )) {
            return true;
        }

        if ($serviceKey !== null && $serviceKey !== '') {
            try {
                $rule = $this->db->fetchOne(
                    'SELECT require_pin, requires_pin FROM service_security_rules WHERE service_key = :sk AND is_active = 1 LIMIT 1',
                    ['sk' => $serviceKey]
                );
                if ($rule) {
                    $val = $rule['requires_pin'] ?? $rule['require_pin'] ?? 1;
                    return (bool)$val;
                }
            } catch (\Throwable) {
            }
        }

        return true;
    }

    /**
     * Centralized server-side PIN enforcement gate for all financial, telecom, verification,
     * modification, enrolment, wallet conversion, and bank withdrawal endpoints.
     */
    public function requireValidPin(array $user, array $body, string $categoryKey, ?string $serviceKey = null): void
    {
        if (!$this->requiresPinForOperation($categoryKey, $serviceKey)) {
            return;
        }

        $policy = $this->getPolicy();
        $pinLength = (int)$policy['pin_length'];
        $maxAttempts = (int)$policy['pin_max_attempts'];
        $lockoutMinutes = (int)$policy['pin_lockout_minutes'];

        $row = $this->db->fetchOne(
            'SELECT id, email, phone_number, status, transaction_pin_hash, pin_failed_attempts, pin_locked_until
             FROM users WHERE id = :id LIMIT 1',
            ['id' => $user['id']]
        );

        if (!$row || ($row['status'] ?? 'active') !== 'active') {
            Response::forbidden('Account is not active for protected operations.');
        }

        $suppliedPin = $this->extractPinValue($body, ['transaction_pin', 'pin']);
        $storedHash = (string)($row['transaction_pin_hash'] ?? '');
        $hasStoredHash = Security::isValidPinHash($storedHash);

        // If users.transaction_pin_hash is missing/invalid, rescue silently when a supplied PIN matches legacy CustomerProfile
        if (!$hasStoredHash && $suppliedPin !== '' && $this->verifyAgainstLegacyProfile($row, $suppliedPin)) {
            try {
                $this->db->execute(
                    'UPDATE users SET transaction_pin_hash = :h, pin_failed_attempts = 0, pin_locked_until = NULL, pin_set_at = COALESCE(pin_set_at, NOW()), updated_at = NOW() WHERE id = :id',
                    ['h' => Security::hashPin($suppliedPin), 'id' => $user['id']]
                );
            } catch (\Throwable) {
            }
            $this->logPinAudit($user['id'], $row['email'], $user['id'], 'PIN_LEGACY_MIGRATED', ['category' => $categoryKey]);
            return;
        }

        if (!$hasStoredHash) {
            if (trim($storedHash) !== '') {
                try {
                    $this->db->execute(
                        'UPDATE users SET transaction_pin_hash = NULL, pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = :id',
                        ['id' => $user['id']]
                    );
                } catch (\Throwable) {
                }
            }
            Response::error(
                'Compulsory Transaction PIN activation is required before performing this operation. Please set your Transaction PIN.',
                403,
                [
                    'requires_pin_setup' => true,
                    'pin_length' => $pinLength,
                ],
                'PIN_SETUP_REQUIRED'
            );
        }

        // Check temporary lockout
        if (!empty($row['pin_locked_until'])) {
            $lockedUntilTs = strtotime((string)$row['pin_locked_until']);
            if ($lockedUntilTs !== false && $lockedUntilTs > time()) {
                $remainingSec = $lockedUntilTs - time();
                $remainingMin = max(1, (int)ceil($remainingSec / 60));
                Response::error(
                    "Transaction PIN is temporarily locked due to too many incorrect attempts. Try again in {$remainingMin} minute(s) or reset via OTP.",
                    423,
                    [
                        'pin_locked' => true,
                        'locked_until' => date('c', $lockedUntilTs),
                        'remaining_seconds' => $remainingSec,
                    ],
                    'PIN_LOCKED'
                );
            }
        }

        if ($suppliedPin === '') {
            Response::error(
                "Please enter your {$pinLength}-digit Transaction PIN to authorize this transaction.",
                422,
                [
                    'requires_pin' => true,
                    'pin_length' => $pinLength,
                ],
                'PIN_REQUIRED'
            );
        }

        $matchedPrimary = Security::verifyPin($suppliedPin, $storedHash);
        $matchedLegacyProfile = !$matchedPrimary && $this->verifyAgainstLegacyProfile($row, $suppliedPin);

        if (!$matchedPrimary && !$matchedLegacyProfile) {
            $attempts = ((int)($row['pin_failed_attempts'] ?? 0)) + 1;
            if ($attempts >= $maxAttempts) {
                $lockUntil = date('Y-m-d H:i:s', time() + ($lockoutMinutes * 60));
                $this->db->execute(
                    'UPDATE users SET pin_failed_attempts = :att, pin_locked_until = :lu WHERE id = :id',
                    ['att' => $attempts, 'lu' => $lockUntil, 'id' => $user['id']]
                );
                $this->logPinAudit($user['id'], $row['email'], $user['id'], 'PIN_LOCKED_OUT', [
                    'category' => $categoryKey,
                    'attempts' => $attempts,
                    'lockout_minutes' => $lockoutMinutes,
                ]);
                Response::error(
                    "Too many failed Transaction PIN attempts. Your PIN has been locked for {$lockoutMinutes} minutes. Use Forgot PIN to reset via OTP.",
                    423,
                    [
                        'pin_locked' => true,
                        'locked_until' => date('c', strtotime($lockUntil)),
                        'remaining_seconds' => $lockoutMinutes * 60,
                    ],
                    'PIN_LOCKED'
                );
            }

            $this->db->execute(
                'UPDATE users SET pin_failed_attempts = :att WHERE id = :id',
                ['att' => $attempts, 'id' => $user['id']]
            );
            $remaining = $maxAttempts - $attempts;
            $this->logPinAudit($user['id'], $row['email'], $user['id'], 'PIN_VERIFY_FAILED', [
                'category' => $categoryKey,
                'attempts' => $attempts,
                'remaining' => $remaining,
            ]);

            Response::error(
                "The Transaction PIN you entered is incorrect. {$remaining} attempt(s) remaining before temporary lockout. If you forgot your PIN, please use \"Forgot PIN\" to reset it via email OTP.",
                422,
                [
                    'invalid_pin' => true,
                    'attempts_remaining' => $remaining,
                    'pin_length' => $pinLength,
                ],
                'INVALID_PIN'
            );
        }

        // Success: transparently upgrade legacy hashes to standard bcrypt and reset failure counters
        if ($matchedLegacyProfile || Security::pinNeedsRehash($storedHash)) {
            try {
                $this->db->execute(
                    'UPDATE users SET transaction_pin_hash = :h, pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = NOW() WHERE id = :id',
                    ['h' => Security::hashPin($suppliedPin), 'id' => $user['id']]
                );
                if ($matchedLegacyProfile) {
                    $this->logPinAudit($user['id'], $row['email'], $user['id'], 'PIN_LEGACY_MIGRATED', ['category' => $categoryKey]);
                }
            } catch (\Throwable) {
            }
        } elseif ((int)($row['pin_failed_attempts'] ?? 0) > 0 || !empty($row['pin_locked_until'])) {
            $this->db->execute(
                'UPDATE users SET pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = :id',
                ['id' => $user['id']]
            );
        }
    }

    public function setOrUpdatePin(string $userId, string $newPin, ?string $currentPin = null, bool $requireCurrentIfSet = true): array
    {
        $policy = $this->getPolicy();
        $newPin = trim($newPin);
        $row = $this->db->fetchOne(
            'SELECT id, email, phone_number, phone_normalized, transaction_pin_hash, pin_failed_attempts, pin_locked_until FROM users WHERE id = :id LIMIT 1',
            ['id' => $userId]
        );
        if (!$row) {
            Response::notFound('User account not found.');
        }

        if ($formatErr = $this->validatePinFormat($newPin, $policy)) {
            Response::error($formatErr, 422);
        }
        if (empty($policy['allow_weak_pins'])) {
            if ($weakErr = $this->isWeakPin($newPin, $row)) {
                Response::error($weakErr, 422);
            }
        }

        $storedHash = (string)($row['transaction_pin_hash'] ?? '');
        $hasExisting = Security::isValidPinHash($storedHash);
        if ($hasExisting && $requireCurrentIfSet) {
            // Check lockout before checking current PIN
            $lockedUntilTs = !empty($row['pin_locked_until']) ? strtotime((string)$row['pin_locked_until']) : false;
            if ($lockedUntilTs !== false && $lockedUntilTs > time()) {
                Response::error('Your Transaction PIN is currently locked. Please use Forgot PIN (OTP reset) or wait until lockout expires.', 423, ['pin_locked' => true], 'PIN_LOCKED');
            }
            $curr = trim((string)$currentPin);
            if ($curr === '') {
                Response::error('Your current Transaction PIN is required before setting a new PIN.', 422, ['requires_pin' => true], 'PIN_REQUIRED');
            }
            $currValid = Security::verifyPin($curr, $storedHash) || $this->verifyAgainstLegacyProfile($row, $curr);
            if (!$currValid) {
                Response::error(
                    'Your current Transaction PIN is incorrect. Please check and try again, or use "Forgot PIN" to reset it via email OTP.',
                    422,
                    ['invalid_pin' => true],
                    'INVALID_PIN'
                );
            }
            if (Security::verifyPin($newPin, $storedHash) || $this->verifyAgainstLegacyProfile($row, $newPin)) {
                Response::error('New Transaction PIN must be different from your current PIN.', 422);
            }
        }

        $hash = Security::hashPin($newPin);
        $this->db->execute(
            'UPDATE users SET transaction_pin_hash = :h, pin_failed_attempts = 0, pin_locked_until = NULL, pin_set_at = NOW(), updated_at = NOW() WHERE id = :id',
            ['h' => $hash, 'id' => $userId]
        );
        try {
            $this->db->execute('UPDATE pin_reset_requests SET is_used = 1 WHERE user_id = :uid AND is_used = 0', ['uid' => $userId]);
        } catch (\Throwable) {
        }

        $this->logPinAudit($userId, $row['email'], $userId, $hasExisting ? 'PIN_CHANGED' : 'PIN_ACTIVATED', [
            'pin_length' => strlen($newPin),
        ]);

        return [
            'has_transaction_pin' => true,
            'pin_length' => (int)$policy['pin_length'],
            'pin_is_locked' => false,
            'pin_failed_attempts' => 0,
            'action' => $hasExisting ? 'changed' : 'activated',
        ];
    }

    public function requestOtpReset(string $userId, string $ip = ''): array
    {
        $policy = $this->getPolicy();
        $user = $this->db->fetchOne('SELECT id, email, full_name FROM users WHERE id = :id AND status = "active" LIMIT 1', ['id' => $userId]);
        if (!$user) {
            Response::notFound('Account not found.');
        }

        $otp = str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $otpHash = password_hash($otp, PASSWORD_BCRYPT, ['cost' => 10]);
        $expMins = (int)$policy['otp_reset_expiry_minutes'];
        $expiresAt = date('Y-m-d H:i:s', time() + ($expMins * 60));

        // Invalidate prior unused OTP requests for this user
        $this->db->execute('UPDATE pin_reset_requests SET is_used = 1 WHERE user_id = :uid AND is_used = 0', ['uid' => $userId]);

        $reqId = Security::generateUuid();
        $this->db->execute(
            'INSERT INTO pin_reset_requests (id, user_id, email, otp_hash, attempts, max_attempts, is_used, expires_at, created_at)
             VALUES (:id, :uid, :em, :oh, 0, 5, 0, :exp, NOW())',
            [
                'id' => $reqId,
                'uid' => $userId,
                'em' => $user['email'],
                'oh' => $otpHash,
                'exp' => $expiresAt,
            ]
        );

        // Deliver OTP strictly via email (never expose OTP in API response; fail closed if delivery fails)
        $mail = new MailService();
        if (!$mail->isConfigured()) {
            $this->db->execute('DELETE FROM pin_reset_requests WHERE id = :id', ['id' => $reqId]);
            $this->logPinAudit($userId, $user['email'], $userId, 'PIN_OTP_RESET_FAILED', ['reason' => 'smtp_unconfigured', 'ip' => $ip]);
            throw new RuntimeException('Email delivery service is not configured. Unable to send PIN reset verification code.');
        }

        $subject = 'HAMBAKTECH Transaction PIN Reset OTP';
        $safeName = htmlspecialchars((string)($user['full_name'] ?: 'Customer'), ENT_QUOTES, 'UTF-8');
        $html = "<p>Hello {$safeName},</p>
                 <p>You requested to reset your Transaction PIN on HAMBAKTECH.</p>
                 <p>Your one-time verification code is: <strong style='font-size:20px;letter-spacing:3px;'>{$otp}</strong></p>
                 <p>This code expires in {$expMins} minutes. If you did not initiate this request, please secure your account password immediately.</p>";
        $textBody = "HAMBAK TECH & SERVICES\n\nHello " . ($user['full_name'] ?: 'Customer') . ",\n\n"
            . "Your Transaction PIN one-time verification code is: {$otp}\n\n"
            . "This code expires in {$expMins} minutes. Never share this code with anyone.\n";
        $sender = $mail->getSenderIdentity('notifications@hambaktech.com.ng', 'HAMBAKTECH Notifications', 'support@hambaktech.com.ng');

        $mailRes = [];
        try {
            $mailRes = $mail->send(
                (string)$user['email'],
                (string)($user['full_name'] ?? 'Customer'),
                $subject,
                $html,
                null,
                $sender + [
                    'text_body' => $textBody,
                    'is_otp' => true,
                    'audit_action' => 'PIN_RESET_OTP_DISPATCHED',
                ]
            );
        } catch (\Throwable $e) {
            $mailRes = ['sent' => false, 'error' => $e->getMessage()];
        }

        if (empty($mailRes['sent'])) {
            try {
                $this->db->execute('DELETE FROM pin_reset_requests WHERE id = :id', ['id' => $reqId]);
            } catch (\Throwable) {
            }
            $this->logPinAudit($userId, $user['email'], $userId, 'PIN_OTP_RESET_FAILED', ['reason' => 'smtp_delivery_failed', 'ip' => $ip]);
            throw new RuntimeException('Unable to deliver your PIN reset verification code right now. Please try again shortly.');
        }

        $this->logPinAudit($userId, $user['email'], $userId, 'PIN_OTP_RESET_REQUESTED', ['ip' => $ip]);

        $emailParts = explode('@', (string)$user['email']);
        $maskedEmail = substr($emailParts[0] ?? 'u', 0, 2) . '***@' . ($emailParts[1] ?? '');

        return [
            'sent' => true,
            'masked_email' => $maskedEmail,
            'expires_in_minutes' => $expMins,
        ];
    }

    public function confirmOtpReset(string $userId, string $otp, string $newPin): array
    {
        $policy = $this->getPolicy();
        $user = $this->db->fetchOne('SELECT id, email, phone_number, phone_normalized FROM users WHERE id = :id AND status = "active" LIMIT 1', ['id' => $userId]);
        if (!$user) {
            Response::notFound('User not found.');
        }

        $req = $this->db->fetchOne(
            'SELECT * FROM pin_reset_requests WHERE user_id = :uid AND is_used = 0 ORDER BY created_at DESC LIMIT 1',
            ['uid' => $userId]
        );
        $expTs = $req ? strtotime((string)$req['expires_at']) : false;
        if (!$req || $expTs === false || $expTs < time()) {
            Response::error('PIN reset OTP is invalid or has expired. Please request a new code.', 400);
        }
        if ((int)($req['attempts'] ?? 0) >= (int)($req['max_attempts'] ?? 5)) {
            $this->db->execute('UPDATE pin_reset_requests SET is_used = 1 WHERE id = :id', ['id' => $req['id']]);
            Response::error('Too many incorrect OTP attempts. Please request a new verification code.', 400);
        }

        $cleanOtp = preg_replace('/\D+/', '', trim($otp)) ?? '';
        $newPin = trim($newPin);
        if ($cleanOtp === '' || !password_verify($cleanOtp, (string)$req['otp_hash'])) {
            $att = ((int)$req['attempts']) + 1;
            $usedFlag = $att >= (int)$req['max_attempts'] ? 1 : 0;
            $this->db->execute(
                'UPDATE pin_reset_requests SET attempts = :att, is_used = :used WHERE id = :id',
                ['att' => $att, 'used' => $usedFlag, 'id' => $req['id']]
            );
            Response::error(
                'The verification code (OTP) you entered is invalid. Please check your email and try again.',
                400,
                ['invalid_otp' => true],
                'INVALID_OTP'
            );
        }

        if ($formatErr = $this->validatePinFormat($newPin, $policy)) {
            Response::error($formatErr, 422);
        }
        if (empty($policy['allow_weak_pins'])) {
            if ($weakErr = $this->isWeakPin($newPin, $user)) {
                Response::error($weakErr, 422);
            }
        }

        $this->db->withTransaction(function (Database $db) use ($req, $userId, $newPin) {
            $db->execute('UPDATE pin_reset_requests SET is_used = 1 WHERE id = :id', ['id' => $req['id']]);
            $db->execute(
                'UPDATE users SET transaction_pin_hash = :h, pin_failed_attempts = 0, pin_locked_until = NULL, pin_set_at = NOW(), updated_at = NOW() WHERE id = :id',
                ['h' => Security::hashPin($newPin), 'id' => $userId]
            );
        });

        $this->logPinAudit($userId, $user['email'], $userId, 'PIN_OTP_RESET_COMPLETED', []);

        return [
            'has_transaction_pin' => true,
            'pin_length' => (int)$policy['pin_length'],
            'pin_is_locked' => false,
            'pin_failed_attempts' => 0,
        ];
    }

    public function adminUnlockUserPin(string $targetUserId, array $admin, string $ip = ''): array
    {
        $target = $this->db->fetchOne('SELECT id, email, full_name FROM users WHERE id = :id LIMIT 1', ['id' => $targetUserId]);
        if (!$target) {
            Response::notFound('Target user not found.');
        }

        $this->db->execute(
            'UPDATE users SET pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = NOW() WHERE id = :id',
            ['id' => $targetUserId]
        );

        $this->logPinAudit($admin['id'], $admin['email'], $targetUserId, 'ADMIN_PIN_UNLOCKED', ['ip' => $ip]);

        return ['user_id' => $targetUserId, 'email' => $target['email'], 'unlocked' => true, 'pin_is_locked' => false];
    }

    public function adminResetUserPin(string $targetUserId, array $admin, string $mode = 'force_reactivate', ?string $newPin = null, string $ip = ''): array
    {
        $target = $this->db->fetchOne('SELECT id, email, full_name, phone_number, phone_normalized, role FROM users WHERE id = :id LIMIT 1', ['id' => $targetUserId]);
        if (!$target) {
            Response::notFound('Target user not found.');
        }
        if (($target['role'] ?? 'customer') === 'superadmin' && ($admin['role'] ?? '') !== 'superadmin') {
            Response::forbidden('Only a Super Admin can reset a Super Admin Transaction PIN.');
        }

        if (in_array($mode, ['set_temp_pin', 'set_temporary'], true) && $newPin !== null && trim($newPin) !== '') {
            $policy = $this->getPolicy();
            if ($formatErr = $this->validatePinFormat($newPin, $policy)) {
                Response::error($formatErr, 422);
            }
            if (empty($policy['allow_weak_pins'])) {
                if ($weakErr = $this->isWeakPin($newPin, $target)) {
                    Response::error($weakErr, 422);
                }
            }
            $this->db->execute(
                'UPDATE users SET transaction_pin_hash = :h, pin_failed_attempts = 0, pin_locked_until = NULL, pin_set_at = NOW(), pin_updated_by_admin_at = NOW(), updated_at = NOW() WHERE id = :id',
                ['h' => Security::hashPin($newPin), 'id' => $targetUserId]
            );
            $hasPin = true;
        } else {
            // Clear hash so user is forced through Compulsory PIN Activation on next action/login
            $this->db->execute(
                'UPDATE users SET transaction_pin_hash = NULL, pin_failed_attempts = 0, pin_locked_until = NULL, pin_updated_by_admin_at = NOW(), updated_at = NOW() WHERE id = :id',
                ['id' => $targetUserId]
            );
            $hasPin = false;
        }

        // Never log plaintext PIN
        $this->logPinAudit($admin['id'], $admin['email'], $targetUserId, 'ADMIN_PIN_RESET', [
            'mode' => $mode,
            'ip' => $ip,
        ]);

        try {
            $mail = new MailService();
            $msg = $hasPin
                ? 'An administrator has updated your HAMBAKTECH Transaction PIN.'
                : 'An administrator has reset your HAMBAKTECH Transaction PIN. Please activate a new PIN on your next login.';
            $mail->send((string)$target['email'], (string)($target['full_name'] ?? 'Customer'), 'HAMBAKTECH Transaction PIN Notice', "<p>Hello " . htmlspecialchars((string)$target['full_name']) . ",</p><p>{$msg}</p>");
        } catch (\Throwable) {
        }

        return ['user_id' => $targetUserId, 'has_transaction_pin' => $hasPin, 'mode' => $mode];
    }

    private function logPinAudit(?string $actorId, ?string $actorEmail, ?string $targetUserId, string $action, array $details): void
    {
        try {
            $this->db->execute(
                'INSERT INTO referral_audit_logs (id, actor_user_id, actor_email, target_user_id, action, entity_type, entity_id, details, ip_address, created_at)
                 VALUES (:id, :aid, :aem, :tuid, :act, "pin_security", :eid, :det, :ip, NOW())',
                [
                    'id' => Security::generateUuid(),
                    'aid' => $actorId,
                    'aem' => $actorEmail,
                    'tuid' => $targetUserId,
                    'act' => $action,
                    'eid' => $targetUserId,
                    'det' => json_encode($details),
                    'ip' => (string)($details['ip'] ?? ($_SERVER['REMOTE_ADDR'] ?? '')),
                ]
            );
        } catch (\Throwable) {
        }
    }
}
