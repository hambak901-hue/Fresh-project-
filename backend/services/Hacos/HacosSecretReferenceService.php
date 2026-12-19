<?php
/**
 * @file HacosSecretReferenceService.php
 * Read-only secret reference & configuration metadata registry for HOCOS.
 *
 * SECURITY CONTRACT:
 * - NEVER returns raw secret values, passwords, bearer tokens, API keys, or private keys.
 * - Returns ONLY variable names, category ownership, provider ownership, status
 *   (configured/missing), byte length, rotation guidance, and secret-free metadata.
 * - Provides `redactSecretValues()` to scrub accidental secret patterns from text,
 *   justifications, audit details, and diagnostic summaries.
 * - Any modification or rotation of credentials MUST pass through CEO approval
 *   (`rotate_api_keys` and `modify_system_credentials` remain hard-blocked for AI).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;

class HacosSecretReferenceService
{
    /** @var array<string, array{provider: string, category_key: string, purpose: string, secret: bool, rotation: string}> */
    private const CATALOG = [
        'DB_PASSWORD' => [
            'provider' => 'MySQL Database',
            'category_key' => 'database_core',
            'purpose' => 'Primary PDO database credential',
            'secret' => true,
            'rotation' => 'Rotate via cPanel MySQL Databases, update protected .env (0600), verify /api/auth/me.',
        ],
        'JWT_SECRET' => [
            'provider' => 'Auth / Sessions',
            'category_key' => 'crypto_auth',
            'purpose' => 'Bearer JWT signing key',
            'secret' => true,
            'rotation' => 'CEO approval required. Rotating invalidates all active customer & admin sessions.',
        ],
        'ENCRYPTION_KEY' => [
            'provider' => 'Platform Crypto',
            'category_key' => 'crypto_auth',
            'purpose' => 'Encrypts stored provider credentials at rest',
            'secret' => true,
            'rotation' => 'Re-encrypt existing encrypted columns before retiring prior key.',
        ],
        'PAYSTACK_SECRET_KEY' => [
            'provider' => 'Paystack',
            'category_key' => 'payment_gateway',
            'purpose' => 'Live checkout, DVA & transfer API authentication',
            'secret' => true,
            'rotation' => 'Roll in Paystack Dashboard, update .env + providers table, verify webhook.',
        ],
        'PAYSTACK_WEBHOOK_SECRET' => [
            'provider' => 'Paystack',
            'category_key' => 'payment_gateway',
            'purpose' => 'HMAC SHA-512 webhook signature validation',
            'secret' => true,
            'rotation' => 'Keep synchronized with Paystack webhook configuration.',
        ],
        'TWOSUREVERIFY_API_KEY' => [
            'provider' => '2SureVerify',
            'category_key' => 'identity_verification',
            'purpose' => 'NIN/BVN verification, modifications, IPE/Validation',
            'secret' => true,
            'rotation' => 'Regenerate in 2SureVerify portal, update .env and providers table.',
        ],
        'THEGREENDOME_API_KEY' => [
            'provider' => 'TheGreenDome',
            'category_key' => 'identity_verification',
            'purpose' => 'Additional NIN services (validation, IPE, personalization)',
            'secret' => true,
            'rotation' => 'Regenerate in TheGreenDome portal, update .env and providers table.',
        ],
        'VERIPINE_API_KEY' => [
            'provider' => 'Veripine',
            'category_key' => 'identity_verification',
            'purpose' => 'Secondary NIN/BVN identity failover',
            'secret' => true,
            'rotation' => 'Regenerate in Veripine dashboard, update .env and providers table.',
        ],
        'ULAMADATA_API_KEY' => [
            'provider' => 'UlamaData',
            'category_key' => 'vtu_telecom',
            'purpose' => 'Primary telecom/VTU token authentication',
            'secret' => true,
            'rotation' => 'Regenerate in UlamaData portal, update .env and providers table.',
        ],
        'VTPASS_API_KEY' => [
            'provider' => 'VTpass',
            'category_key' => 'vtu_telecom',
            'purpose' => 'Secondary telecom/bills API key',
            'secret' => true,
            'rotation' => 'Rotate alongside VTPASS_PUBLIC_KEY and VTPASS_SECRET_KEY.',
        ],
        'VTPASS_SECRET_KEY' => [
            'provider' => 'VTpass',
            'category_key' => 'vtu_telecom',
            'purpose' => 'VTpass POST request secret key',
            'secret' => true,
            'rotation' => 'Rotate in VTpass merchant portal and update .env.',
        ],
        'SMTP_PASSWORD' => [
            'provider' => 'SMTP Email',
            'category_key' => 'messaging_email_sms',
            'purpose' => 'Authenticated mail delivery on mail.hambaktech.com.ng:465',
            'secret' => true,
            'rotation' => 'Change mailbox password in cPanel Email Accounts and update .env.',
        ],
        'RUNWARE_API_KEY' => [
            'provider' => 'Runware AI',
            'category_key' => 'ai_inference',
            'purpose' => 'HOCOS AI inference & media generation provider credential',
            'secret' => true,
            'rotation' => 'Rotate in Runware dashboard and update .env or encrypted hacos_ai_providers.',
        ],
        'TERMII_API_KEY' => [
            'provider' => 'Termii SMS',
            'category_key' => 'messaging_email_sms',
            'purpose' => 'SMS/OTP delivery provider credential',
            'secret' => true,
            'rotation' => 'Provision in Termii dashboard and add to protected .env.',
        ],
        'HACOS_CRON_SECRET' => [
            'provider' => 'HOCOS Cron',
            'category_key' => 'cron_automation',
            'purpose' => 'Authenticates scheduled worker triggers',
            'secret' => true,
            'rotation' => 'Update both .env and cPanel cron invocation simultaneously.',
        ],
    ];

    /**
     * Returns metadata-only status for all cataloged secrets (never values).
     *
     * @return array<int, array<string, mixed>>
     */
    public static function listSecretReferences(Database $db, array $ctx, Request $request): array
    {
        HacosPermissionService::requirePermission($ctx, 'hacos.security.view', $db, $request);
        return self::getCatalogMetadata();
    }

    /**
     * Returns metadata-only catalog rows for internal services (never values).
     *
     * @return array<int, array<string, mixed>>
     */
    public static function getCatalogMetadata(?string $categoryKey = null): array
    {
        $envName = (string)($_ENV['APP_ENV'] ?? getenv('APP_ENV') ?: 'unknown');
        $filterCat = $categoryKey !== null ? strtolower(trim($categoryKey)) : '';

        $out = [];
        foreach (self::CATALOG as $key => $meta) {
            if ($filterCat !== '' && $meta['category_key'] !== $filterCat) {
                continue;
            }
            $val = $_ENV[$key] ?? getenv($key);
            $hasVal = is_string($val) && trim($val) !== '';
            $out[] = [
                'secret_id' => 'ref_' . strtolower($key),
                'env_var' => $key,
                'category_key' => $meta['category_key'],
                'provider' => $meta['provider'],
                'environment' => $envName,
                'purpose' => $meta['purpose'],
                'is_secret' => $meta['secret'],
                'status' => $hasVal ? 'configured' : 'missing',
                'length' => $hasVal ? strlen(trim($val)) : 0,
                'rotation_guide' => $meta['rotation'],
                'requires_ceo_approval_to_modify' => true,
            ];
        }
        return $out;
    }

    /**
     * Look up a single secret reference by either `ref_<env_var>` or `<ENV_VAR>`.
     * Never returns the secret value.
     *
     * @return array<string, mixed>|null
     */
    public static function getReferenceById(string $refId): ?array
    {
        $needle = strtolower(trim($refId));
        if ($needle === '') {
            return null;
        }
        if (str_starts_with($needle, 'ref_')) {
            $needle = substr($needle, 4);
        }
        $envKey = strtoupper($needle);
        if (!isset(self::CATALOG[$envKey])) {
            return null;
        }
        $meta = self::CATALOG[$envKey];
        $val = $_ENV[$envKey] ?? getenv($envKey);
        $hasVal = is_string($val) && trim($val) !== '';
        $envName = (string)($_ENV['APP_ENV'] ?? getenv('APP_ENV') ?: 'unknown');

        return [
            'secret_id' => 'ref_' . strtolower($envKey),
            'env_var' => $envKey,
            'category_key' => $meta['category_key'],
            'provider' => $meta['provider'],
            'environment' => $envName,
            'purpose' => $meta['purpose'],
            'is_secret' => $meta['secret'],
            'status' => $hasVal ? 'configured' : 'missing',
            'length' => $hasVal ? strlen(trim($val)) : 0,
            'rotation_guide' => $meta['rotation'],
            'requires_ceo_approval_to_modify' => true,
        ];
    }

    /**
     * Internal-only helper used exclusively during approved `use_only`/`scoped_ops` checks
     * to verify credential presence without returning the secret value to callers.
     */
    public static function hasConfiguredValue(string $refId): bool
    {
        $ref = self::getReferenceById($refId);
        return $ref !== null && ($ref['status'] ?? 'missing') === 'configured';
    }

    /**
     * Scrub known secret formats, private keys, bearer tokens, and .env assignments
     * so raw credentials can never leak into logs, requests, audit records, or responses.
     */
    public static function redactSecretValues(string $text): string
    {
        if ($text === '') {
            return '';
        }

        $patterns = [
            '/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/i' => '[REDACTED_PRIVATE_KEY]',
            '/\b(sk_live|sk_test|pk_live|pk_test|rk_live|rk_test)_[A-Za-z0-9_\-]{8,}\b/' => '[REDACTED_API_KEY]',
            '/\b(FLWSECK|FLWPUBK)(?:_TEST)?-[A-Za-z0-9\-]{8,}\b/i' => '[REDACTED_FLW_KEY]',
            '/\bAIza[0-9A-Za-z\-_]{16,}\b/' => '[REDACTED_GOOGLE_KEY]',
            '/\b(ghp|gho|ghu|ghs|ghr|xoxb|xoxp)[-_][A-Za-z0-9_\-]{12,}\b/' => '[REDACTED_TOKEN]',
            '/Bearer\s+[A-Za-z0-9\-._~+\/=]{16,}/i' => 'Bearer [REDACTED_TOKEN]',
            '/\b([A-Z0-9_]*(?:PASSWORD|SECRET|API_KEY|ACCESS_TOKEN|PRIVATE_KEY|WEBHOOK_SECRET|ENCRYPTION_KEY)[A-Z0-9_]*)\s*[:=]\s*([^\s,"\';]+)/i' => '$1=[REDACTED]',
            '/\bsftp:\/\/[^\s\/:@]+:[^\s@]+@/i' => 'sftp://[REDACTED]@',
        ];

        $out = $text;
        foreach ($patterns as $regex => $replacement) {
            $replaced = preg_replace($regex, $replacement, $out);
            if (is_string($replaced)) {
                $out = $replaced;
            }
        }
        return $out;
    }

    /**
     * Detects whether free text contains likely raw secret values.
     */
    public static function containsRawSecretPattern(string $text): bool
    {
        return self::redactSecretValues($text) !== $text;
    }
}
