<?php
/**
 * @file HacosSecretReferenceService.php
 * Read-only secret reference & configuration metadata registry for HOCOS.
 *
 * SECURITY CONTRACT:
 * - NEVER returns raw secret values, passwords, bearer tokens, API keys, or private keys.
 * - Returns ONLY variable names, provider ownership, status (configured/empty/missing),
 *   byte length, file location, consumer modules, and rotation guidance.
 * - Any modification or rotation of credentials MUST pass through HacosApprovalService
 *   (CEO approval required; `rotate_api_keys` and `modify_system_credentials` are hard-blocked).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;

class HacosSecretReferenceService
{
    /** @var array<string, array{provider: string, purpose: string, secret: bool, rotation: string}> */
    private const CATALOG = [
        'DB_PASSWORD' => [
            'provider' => 'MySQL Database',
            'purpose' => 'Primary PDO database credential',
            'secret' => true,
            'rotation' => 'Rotate via cPanel MySQL Databases, update /home/qfqzpeqx/.env (0600), verify /api/auth/me.',
        ],
        'JWT_SECRET' => [
            'provider' => 'Auth / Sessions',
            'purpose' => 'Bearer JWT signing key',
            'secret' => true,
            'rotation' => 'CEO approval required. Rotating invalidates all active customer & admin sessions.',
        ],
        'ENCRYPTION_KEY' => [
            'provider' => 'Platform Crypto',
            'purpose' => 'Encrypts stored provider credentials at rest',
            'secret' => true,
            'rotation' => 'Re-encrypt existing encrypted columns before retiring prior key.',
        ],
        'PAYSTACK_SECRET_KEY' => [
            'provider' => 'Paystack',
            'purpose' => 'Live checkout, DVA & transfer API authentication',
            'secret' => true,
            'rotation' => 'Roll in Paystack Dashboard, update .env + providers table, verify webhook.',
        ],
        'PAYSTACK_WEBHOOK_SECRET' => [
            'provider' => 'Paystack',
            'purpose' => 'HMAC SHA-512 webhook signature validation',
            'secret' => true,
            'rotation' => 'Keep synchronized with Paystack webhook configuration.',
        ],
        'TWOSUREVERIFY_API_KEY' => [
            'provider' => '2SureVerify',
            'purpose' => 'NIN/BVN verification, modifications, IPE/Validation',
            'secret' => true,
            'rotation' => 'Regenerate in 2SureVerify portal, update .env and providers table.',
        ],
        'THEGREENDOME_API_KEY' => [
            'provider' => 'TheGreenDome',
            'purpose' => 'Additional NIN services (validation, IPE, personalization)',
            'secret' => true,
            'rotation' => 'Regenerate in TheGreenDome portal, update .env and providers table.',
        ],
        'VERIPINE_API_KEY' => [
            'provider' => 'Veripine',
            'purpose' => 'Secondary NIN/BVN identity failover',
            'secret' => true,
            'rotation' => 'Regenerate in Veripine dashboard, update .env and providers table.',
        ],
        'ULAMADATA_API_KEY' => [
            'provider' => 'UlamaData',
            'purpose' => 'Primary telecom/VTU token authentication',
            'secret' => true,
            'rotation' => 'Regenerate in UlamaData portal, update .env and providers table.',
        ],
        'VTPASS_API_KEY' => [
            'provider' => 'VTpass',
            'purpose' => 'Secondary telecom/bills API key',
            'secret' => true,
            'rotation' => 'Rotate alongside VTPASS_PUBLIC_KEY and VTPASS_SECRET_KEY.',
        ],
        'VTPASS_SECRET_KEY' => [
            'provider' => 'VTpass',
            'purpose' => 'VTpass POST request secret key',
            'secret' => true,
            'rotation' => 'Rotate in VTpass merchant portal and update .env.',
        ],
        'SMTP_PASSWORD' => [
            'provider' => 'SMTP Email',
            'purpose' => 'Authenticated mail delivery on mail.hambaktech.com.ng:465',
            'secret' => true,
            'rotation' => 'Change mailbox password in cPanel Email Accounts and update .env.',
        ],
        'RUNWARE_API_KEY' => [
            'provider' => 'Runware AI',
            'purpose' => 'HOCOS AI media generation provider credential',
            'secret' => true,
            'rotation' => 'Rotate in Runware dashboard and update .env or hacos_ai_providers.',
        ],
        'TERMII_API_KEY' => [
            'provider' => 'Termii SMS',
            'purpose' => 'SMS/OTP delivery provider credential',
            'secret' => true,
            'rotation' => 'Provision in Termii dashboard and add to /home/qfqzpeqx/.env.',
        ],
        'HACOS_CRON_SECRET' => [
            'provider' => 'HOCOS Cron',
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
        $envName = (string)($_ENV['APP_ENV'] ?? getenv('APP_ENV') ?: 'unknown');

        $out = [];
        foreach (self::CATALOG as $key => $meta) {
            $val = $_ENV[$key] ?? getenv($key);
            $hasVal = is_string($val) && trim($val) !== '';
            $out[] = [
                'secret_id' => 'ref_' . strtolower($key),
                'env_var' => $key,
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
}
