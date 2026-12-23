<?php
declare(strict_types=1);

namespace HambakTech\Middleware;

use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use RuntimeException;
use Throwable;

/**
 * Tiered File-based Rate Limiter for single-node cPanel PHP runtimes.
 *
 * Concurrency & Deployment Note:
 * - Uses blocking `flock(LOCK_EX)` over per-(IP, tier) JSON counter files in
 *   the system temp directory.
 * - Suitable for single-server cPanel/LiteSpeed deployments. Multi-node or
 *   horizontally scaled deployments MUST migrate rate-limit counters to a
 *   shared atomic store (Redis or database token bucket).
 * - Sensitive tiers (`auth_strict`, `admin_financial_mutation`, `transactional_write`)
 *   fail closed with HTTP 503 if lock/storage guarantees cannot be upheld.
 */
class RateLimitMiddleware
{
    private const STRICT_TIERS = [
        'auth_strict',
        'admin_financial_mutation',
        'transactional_write',
        'hacos_governance_write',
    ];

    public static function handle(Request $request): void
    {
        $method = strtoupper($request->getMethod());
        if ($method === 'OPTIONS') {
            return;
        }

        $path = strtolower(rtrim($request->getPath(), '/') ?: '/');
        if (str_starts_with($path, '/backend')) {
            $path = substr($path, strlen('/backend')) ?: '/';
        }

        // Exempt lightweight health probe from tight throttling
        if ($path === '/api/health') {
            return;
        }

        [$tier, $limit, $window] = self::resolveTier($method, $path);
        $isStrictTier = in_array($tier, self::STRICT_TIERS, true);
        $ip = Security::resolveClientIp();

        $cacheDir = sys_get_temp_dir() . '/hambak_rate_limits';
        if (!is_dir($cacheDir) && !@mkdir($cacheDir, 0750, true) && !is_dir($cacheDir)) {
            self::handleBackendUnavailable($isStrictTier, $tier, 'Rate-limit directory unavailable.');
            return;
        }

        $key = hash('sha256', $ip . '|' . $tier);
        $file = $cacheDir . '/' . $key . '.json';
        $now = time();

        $data = ['count' => 0, 'reset' => $now + $window];

        $fp = @fopen($file, 'c+');
        if ($fp === false) {
            self::handleBackendUnavailable($isStrictTier, $tier, 'Failed to open rate-limit counter file.');
            return;
        }

        try {
            if (!@flock($fp, LOCK_EX)) {
                @fclose($fp);
                self::handleBackendUnavailable($isStrictTier, $tier, 'Failed to acquire exclusive rate-limit file lock.');
                return;
            }

            $raw = stream_get_contents($fp);
            $parsed = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
            if (is_array($parsed) && isset($parsed['reset']) && (int)$parsed['reset'] > $now) {
                $data = [
                    'count' => (int)($parsed['count'] ?? 0),
                    'reset' => (int)$parsed['reset'],
                ];
            }
            $data['count']++;
            ftruncate($fp, 0);
            rewind($fp);
            fwrite($fp, (string)json_encode($data));
            fflush($fp);
            @flock($fp, LOCK_UN);
            @fclose($fp);
        } catch (Throwable $e) {
            @flock($fp, LOCK_UN);
            @fclose($fp);
            self::handleBackendUnavailable($isStrictTier, $tier, $e->getMessage());
            return;
        }

        // Bounded periodic garbage collection of expired rate-limit files (~0.5% of requests)
        try {
            if (random_int(1, 200) === 1) {
                self::pruneExpiredFiles($cacheDir, $now, 25);
            }
        } catch (Throwable) {
        }

        $remaining = max(0, $limit - (int)$data['count']);
        $retryAfter = max(1, (int)$data['reset'] - $now);

        header('X-RateLimit-Tier: ' . $tier);
        header('X-RateLimit-Limit: ' . $limit);
        header('X-RateLimit-Remaining: ' . $remaining);
        header('X-RateLimit-Reset: ' . (int)$data['reset']);

        if ((int)$data['count'] > $limit) {
            header('Retry-After: ' . $retryAfter);
            Response::error(
                'Too many requests. Please slow down and try again shortly.',
                429,
                [
                    'tier' => $tier,
                    'retry_after' => $retryAfter,
                ],
                'RATE_LIMIT_EXCEEDED'
            );
        }
    }

    private static function handleBackendUnavailable(bool $isStrictTier, string $tier, string $reason): void
    {
        Security::logPrivateError('RateLimitMiddleware', new RuntimeException($reason), ['tier' => $tier]);
        if ($isStrictTier) {
            Response::error(
                'Security throttling service is temporarily unavailable. Please try again shortly.',
                503,
                ['tier' => $tier],
                'RATE_LIMITER_UNAVAILABLE'
            );
        }
    }

    private static function pruneExpiredFiles(string $cacheDir, int $now, int $maxDeletes = 25): void
    {
        $handle = @opendir($cacheDir);
        if ($handle === false) {
            return;
        }

        $scanned = 0;
        $deleted = 0;
        while (($entry = readdir($handle)) !== false) {
            if ($entry === '.' || $entry === '..' || !str_ends_with($entry, '.json')) {
                continue;
            }
            $scanned++;
            if ($scanned > 200 || $deleted >= $maxDeletes) {
                break;
            }
            $fullPath = $cacheDir . '/' . $entry;
            $mtime = @filemtime($fullPath);
            if ($mtime === false) {
                continue;
            }
            // Fast path: files untouched for > 1 hour are safely expired
            if ($mtime < ($now - 3600)) {
                if (@unlink($fullPath)) {
                    $deleted++;
                }
                continue;
            }
            $raw = @file_get_contents($fullPath);
            if (is_string($raw) && $raw !== '') {
                $parsed = json_decode($raw, true);
                if (is_array($parsed) && isset($parsed['reset']) && (int)$parsed['reset'] < ($now - 60)) {
                    if (@unlink($fullPath)) {
                        $deleted++;
                    }
                }
            }
        }
        @closedir($handle);
    }

    /**
     * @return array{0: string, 1: int, 2: int}
     */
    private static function resolveTier(string $method, string $path): array
    {
        $authStrictPaths = [
            '/api/auth/login',
            '/api/auth/register',
            '/api/auth/forgot-password',
            '/api/auth/verify-otp',
            '/api/auth/reset-password',
            '/api/auth/verify-email',
            '/api/auth/resend-verification',
            '/api/auth/resend-otp',
            '/api/auth/pin/request-otp',
            '/api/auth/pin/reset-otp',
            '/api/auth/mfa/verify',
            '/api/security/pin/reset-otp',
            '/api/security/pin/reset-confirm',
        ];
        if (in_array($path, $authStrictPaths, true)) {
            return ['auth_strict', 20, 60];
        }

        // Dedicated higher-throughput tier for authenticated external provider/gateway webhooks
        $webhookPaths = [
            '/api/webhooks',
            '/api/webhooks/paystack',
            '/api/wallet/paystack/webhook',
            '/api/wallet/flutterwave/webhook',
            '/api/modifications/webhook',
            '/api/enrolments/webhook',
            '/api/additional-services/webhook',
        ];
        if (in_array($path, $webhookPaths, true) || str_starts_with($path, '/api/telecom/webhook')) {
            return ['webhook_inbound', 300, 60];
        }

        $isMutating = in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true);
        if ($isMutating && (
            str_starts_with($path, '/api/admin/') ||
            str_starts_with($path, '/api/wallet/admin/') ||
            str_starts_with($path, '/api/kyc/admin/') ||
            $path === '/api/telecom/providers/switch' ||
            $path === '/api/telecom/plans/sync' ||
            $path === '/api/system/sync-schema' ||
            $path === '/api/system/init-database' ||
            $path === '/api/system/test-smtp'
        )) {
            return ['admin_financial_mutation', 30, 60];
        }

        if (str_starts_with($path, '/api/v1/public')) {
            return ['public_api_gateway', 120, 60];
        }

        if (str_starts_with($path, '/api/v1/hacos')) {
            return $isMutating ? ['hacos_governance_write', 30, 60] : ['hacos_read', 180, 60];
        }

        if ($method === 'POST' && (
            str_starts_with($path, '/api/verification/') ||
            str_starts_with($path, '/api/modifications/submit') ||
            str_starts_with($path, '/api/enrolment/submit') ||
            str_starts_with($path, '/api/enrolments/submit') ||
            str_starts_with($path, '/api/additional-services/submit') ||
            str_starts_with($path, '/api/telecom/vend') ||
            str_starts_with($path, '/api/telecom/purchase') ||
            $path === '/api/telecom/data' ||
            $path === '/api/telecom/airtime' ||
            $path === '/api/telecom/airtime-pin' ||
            $path === '/api/telecom/data-pin' ||
            str_starts_with($path, '/api/telecom/cable/') ||
            str_starts_with($path, '/api/telecom/electricity/') ||
            str_starts_with($path, '/api/telecom/exam/') ||
            str_starts_with($path, '/api/telecom/bulksms') ||
            str_starts_with($path, '/api/telecom/send-bulksms') ||
            str_starts_with($path, '/api/telecom/airtime-swap') ||
            str_starts_with($path, '/api/wallet/fund') ||
            str_starts_with($path, '/api/wallet/paystack') ||
            str_starts_with($path, '/api/wallet/flutterwave') ||
            $path === '/api/wallet/manual-funding' ||
            $path === '/api/customer/manual-funding' ||
            (str_starts_with($path, '/api/printing/orders/') && str_ends_with($path, '/pay')) ||
            (str_starts_with($path, '/api/neco/') && (str_ends_with($path, '/pay') || str_ends_with($path, '/cancel'))) ||
            str_starts_with($path, '/api/referrals/convert') ||
            $path === '/api/referrals/withdrawals'
        )) {
            return ['transactional_write', 40, 60];
        }

        return ['general_api', 180, 60];
    }
}
