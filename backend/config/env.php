<?php
declare(strict_types=1);

/**
 * HambakTech Smart Digital Platform — Environment Loader with Staging Isolation
 * Authoritative loader for .env configuration outside public web root.
 * Target: cPanel (PHP 8.1+ / MySQL 8.x) & Isolated Staging / Local Development
 */

(function (): void {
    static $loaded = false;
    if ($loaded) {
        return;
    }
    $loaded = true;

    $backendRoot = defined('HAMBAKTECH_ROOT') ? rtrim((string)HAMBAKTECH_ROOT, '/') : dirname(__DIR__);
    $appRoot = dirname($backendRoot);
    $homeDir = getenv('HOME') ? rtrim((string)getenv('HOME'), '/') : (!empty($_SERVER['HOME']) ? rtrim((string)$_SERVER['HOME'], '/') : null);
    $docRoot = (!empty($_SERVER['DOCUMENT_ROOT'])) ? rtrim((string)$_SERVER['DOCUMENT_ROOT'], '/') : null;
    if ($homeDir === null) {
        foreach ([$docRoot, $appRoot, $backendRoot] as $probePath) {
            if (is_string($probePath) && preg_match('#^(/home(?:2|3|4)?/[^/]+)#', $probePath, $m)) {
                $homeDir = $m[1];
                break;
            }
        }
    }

    $normEnvFlag = static function (string $key): string {
        $v = getenv($key);
        if ($v === false && isset($_ENV[$key])) {
            $v = (string)$_ENV[$key];
        }
        if ($v === false && isset($_SERVER[$key])) {
            $v = (string)$_SERVER[$key];
        }
        return strtolower(trim((string)$v));
    };

    $explicitEnvFile = trim((string)(getenv('ENV_FILE') ?: ($_ENV['ENV_FILE'] ?? ($_SERVER['ENV_FILE'] ?? ''))));
    $serverEnvHint = $normEnvFlag('HAMBAK_ENV') ?: $normEnvFlag('APP_ENV');
    $httpHost = strtolower(trim((string)($_SERVER['HTTP_HOST'] ?? '')));

    // Detect staging intent cleanly without ever touching shared production /home/.env in staging
    $isStagingContext = ($serverEnvHint === 'staging')
        || str_contains(strtolower($appRoot), '/staging')
        || ($docRoot !== null && str_contains(strtolower($docRoot), '/staging'))
        || ($httpHost !== '' && str_starts_with($httpHost, 'staging.'))
        || is_file($appRoot . '/.env.staging')
        || is_file($backendRoot . '/.env.staging');

    $applyEnvFile = static function (string $filePath): array {
        $parsed = [];
        $lines = @file($filePath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (!is_array($lines)) {
            return $parsed;
        }
        foreach ($lines as $line) {
            $line = trim($line);
            if ($line === '' || str_starts_with($line, '#') || !str_contains($line, '=')) {
                continue;
            }
            [$key, $value] = explode('=', $line, 2);
            $key = trim($key);
            $value = trim($value, " \t\n\r\0\x0B\"'");
            if ($key === '') {
                continue;
            }
            $parsed[$key] = $value;
            if (getenv($key) === false) {
                putenv("{$key}={$value}");
            }
            if (!isset($_ENV[$key])) {
                $_ENV[$key] = $value;
            }
            if (!isset($_SERVER[$key])) {
                $_SERVER[$key] = $value;
            }
        }
        return $parsed;
    };

    $resolvedEnvFile = null;

    if ($explicitEnvFile !== '') {
        $realExplicit = realpath($explicitEnvFile);
        if ($realExplicit === false || !is_file($realExplicit) || !is_readable($realExplicit)) {
            throw new \RuntimeException('Explicit ENV_FILE path is missing or unreadable; refusing to fall back to default environment.');
        }
        if ($isStagingContext && $homeDir !== null) {
            $blockedProdPaths = array_filter([
                realpath($homeDir . '/.env'),
                realpath($homeDir . '/hambaktech_env/.env'),
            ]);
            if (in_array($realExplicit, $blockedProdPaths, true)) {
                throw new \RuntimeException('Staging isolation violation: staging context must not point ENV_FILE to shared production environment files.');
            }
        }
        $applyEnvFile($realExplicit);
        $resolvedEnvFile = $realExplicit;
    } elseif ($isStagingContext) {
        // Staging isolation: ONLY search dedicated staging locations; NEVER load shared /home/.env or /home/hambaktech_env/.env
        $parentOfApp = dirname($appRoot);
        $parentOfDocRoot = ($docRoot !== null && !str_ends_with($docRoot, '/public_html')) ? dirname($docRoot) : null;
        $stagingCandidates = array_values(array_filter([
            $homeDir ? $homeDir . '/hambaktech_staging/.env' : null,
            $homeDir ? $homeDir . '/.env.staging' : null,
            ($parentOfDocRoot !== null) ? $parentOfDocRoot . '/.env.staging' : null,
            ($parentOfDocRoot !== null && $parentOfDocRoot !== $homeDir) ? $parentOfDocRoot . '/.env' : null,
            ($parentOfApp !== $homeDir) ? $parentOfApp . '/.env.staging' : null,
            ($parentOfApp !== $homeDir) ? $parentOfApp . '/.env' : null,
            $appRoot . '/.env.staging',
            $appRoot . '/.env',
            $backendRoot . '/.env.staging',
        ]));

        $sharedHomeReal = $homeDir ? realpath($homeDir . '/.env') : false;
        $sharedEnvDirReal = $homeDir ? realpath($homeDir . '/hambaktech_env/.env') : false;

        foreach ($stagingCandidates as $candidate) {
            if (!is_file($candidate) || !is_readable($candidate)) {
                continue;
            }
            $realCand = realpath($candidate) ?: $candidate;
            if (($sharedHomeReal !== false && $realCand === $sharedHomeReal)
                || ($sharedEnvDirReal !== false && $realCand === $sharedEnvDirReal)) {
                continue;
            }
            $applyEnvFile($realCand);
            $resolvedEnvFile = $realCand;
            break;
        }
    } else {
        // Production / local development hierarchy (keeps /public_html/.env excluded)
        $prodCandidates = array_values(array_filter([
            $homeDir ? $homeDir . '/.env' : null,
            $homeDir ? $homeDir . '/hambaktech_env/.env' : null,
            dirname($backendRoot, 3) . '/.env',
            dirname($backendRoot, 2) . '/.env',
            ($docRoot !== null && $docRoot !== '') ? dirname($docRoot) . '/.env' : null,
            (!str_contains(strtolower($appRoot), '/public_html')) ? $appRoot . '/.env' : null,
            $backendRoot . '/.env',
        ]));

        foreach ($prodCandidates as $candidate) {
            if (is_file($candidate) && is_readable($candidate)) {
                $realCand = realpath($candidate) ?: $candidate;
                $applyEnvFile($realCand);
                $resolvedEnvFile = $realCand;
                break;
            }
        }
    }

    if (!defined('HAMBAKTECH_ENV_IS_STAGING')) {
        $finalAppEnv = strtolower(trim((string)(getenv('APP_ENV') ?: 'production')));
        define('HAMBAKTECH_ENV_IS_STAGING', $isStagingContext || $finalAppEnv === 'staging');
    }
    if (!defined('HAMBAKTECH_RESOLVED_ENV_FILE')) {
        define('HAMBAKTECH_RESOLVED_ENV_FILE', $resolvedEnvFile ?: '');
    }
})();
