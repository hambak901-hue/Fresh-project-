<?php
declare(strict_types=1);

namespace Hambak\Core;

/**
 * HambakTech Smart Digital Platform v1.0
 * Authoritative Encryption & Decryption Utility
 * - Legacy AES-256-CBC (backward compatible with existing encrypted columns & TypeScript encryption.ts)
 * - Phase E Authenticated Encryption (HKDF key separation + AES-256-GCM / Encrypt-then-MAC HMAC-SHA256)
 */
class Encryption
{
    private static ?string $derivedKey = null;

    /**
     * Resolves raw master secret bytes from environment secrets.
     */
    private static function getMasterSecret(): string
    {
        $secret = $_ENV['ENCRYPTION_KEY']
            ?? $_ENV['JWT_SECRET']
            ?? getenv('ENCRYPTION_KEY')
            ?? getenv('JWT_SECRET');

        $appEnv = strtolower(trim((string)($_ENV['APP_ENV'] ?? getenv('APP_ENV') ?: 'production')));
        $isTestingOnly = ($appEnv === 'testing' && PHP_SAPI === 'cli');

        if (empty($secret)) {
            if (!$isTestingOnly) {
                throw new \RuntimeException(
                    'SECURITY FATAL: ENCRYPTION_KEY or JWT_SECRET must be configured. Failing closed.'
                );
            }
            $secret = 'test_fixture_only_deterministic_key';
        }

        return (string)$secret;
    }

    /**
     * Resolves legacy derived 32-byte binary key for AES-256-CBC backward compatibility.
     */
    private static function getKey(): string
    {
        if (self::$derivedKey !== null) {
            return self::$derivedKey;
        }

        self::$derivedKey = hash('sha256', self::getMasterSecret(), true);
        return self::$derivedKey;
    }

    /**
     * Derives an isolated 32-byte subkey using HKDF-SHA256 with explicit domain context.
     */
    private static function deriveSubKey(string $context, string $purpose = 'enc', int $keyVersion = 1): string
    {
        $ikm = hash('sha256', self::getMasterSecret(), true);
        $info = sprintf('hambak:%s:%s:v%d', $context, $purpose, $keyVersion);
        if (function_exists('hash_hkdf')) {
            return hash_hkdf('sha256', $ikm, 32, $info, 'hambak_hacos_aead_salt_2026');
        }
        // RFC 5869 HKDF-SHA256 deterministic fallback
        $prk = hash_hmac('sha256', $ikm, 'hambak_hacos_aead_salt_2026', true);
        return hash_hmac('sha256', $info . "\x01", $prk, true);
    }

    /**
     * Encrypts plaintext using legacy AES-256-CBC with a random 16-byte IV.
     * Preserved for existing platform columns (output format: base64(iv . '::' . ciphertext)).
     */
    public static function encrypt(string $plainText): string
    {
        if ($plainText === '') {
            return '';
        }

        $key = self::getKey();
        $iv = random_bytes(16);
        $encrypted = openssl_encrypt(
            $plainText,
            'AES-256-CBC',
            $key,
            OPENSSL_RAW_DATA,
            $iv
        );

        if ($encrypted === false) {
            throw new \RuntimeException('Encryption failed.');
        }

        return base64_encode($iv . '::' . $encrypted);
    }

    /**
     * Decrypts legacy AES-256-CBC ciphertext in format base64(iv . '::' . ciphertext).
     */
    public static function decrypt(?string $payload): ?string
    {
        if (empty($payload)) {
            return null;
        }

        $raw = base64_decode($payload, true);
        if ($raw === false) {
            return null;
        }

        $parts = explode('::', $raw, 2);
        if (count($parts) !== 2 || strlen($parts[0]) !== 16) {
            return null;
        }

        $iv = $parts[0];
        $ciphertext = $parts[1];
        $key = self::getKey();

        $decrypted = openssl_decrypt(
            $ciphertext,
            'AES-256-CBC',
            $key,
            OPENSSL_RAW_DATA,
            $iv
        );

        return $decrypted !== false ? $decrypted : null;
    }

    /**
     * Authenticated encryption with HKDF key separation (AES-256-GCM primary, Encrypt-then-MAC fallback).
     * Binds domain context as Associated Authenticated Data (AAD) to prevent cross-domain ciphertext replay.
     */
    public static function encryptSecret(string $plainText, string $context = 'hacos_ai_provider_secret_v1', int $keyVersion = 1): string
    {
        if ($plainText === '') {
            return '';
        }

        $encKey = self::deriveSubKey($context, 'enc', $keyVersion);
        $ciphers = array_map('strtolower', openssl_get_cipher_methods());

        if (in_array('aes-256-gcm', $ciphers, true)) {
            $iv = random_bytes(12);
            $tag = '';
            $ciphertext = openssl_encrypt(
                $plainText,
                'aes-256-gcm',
                $encKey,
                OPENSSL_RAW_DATA,
                $iv,
                $tag,
                $context,
                16
            );
            if ($ciphertext === false || strlen($tag) !== 16) {
                throw new \RuntimeException('Authenticated AES-256-GCM secret encryption failed.');
            }
            return sprintf(
                'v2gcm:%d:%s:%s:%s',
                $keyVersion,
                base64_encode($iv),
                base64_encode($tag),
                base64_encode($ciphertext)
            );
        }

        // Encrypt-then-MAC fallback (AES-256-CBC + HMAC-SHA256 with separated keys)
        $macKey = self::deriveSubKey($context, 'mac', $keyVersion);
        $iv = random_bytes(16);
        $ciphertext = openssl_encrypt($plainText, 'AES-256-CBC', $encKey, OPENSSL_RAW_DATA, $iv);
        if ($ciphertext === false) {
            throw new \RuntimeException('Authenticated EtM secret encryption failed.');
        }
        $mac = hash_hmac('sha256', $context . '|' . $keyVersion . '|' . $iv . $ciphertext, $macKey, true);

        return sprintf(
            'v2etm:%d:%s:%s:%s',
            $keyVersion,
            base64_encode($iv),
            base64_encode($mac),
            base64_encode($ciphertext)
        );
    }

    /**
     * Decrypts and authenticates an AEAD/EtM secret envelope (with legacy AES-256-CBC fallback for reads).
     */
    public static function decryptSecret(?string $payload, string $context = 'hacos_ai_provider_secret_v1'): ?string
    {
        if (empty($payload)) {
            return null;
        }

        if (str_starts_with($payload, 'v2gcm:')) {
            $parts = explode(':', $payload, 5);
            if (count($parts) !== 5) {
                return null;
            }
            $keyVersion = max(1, (int)$parts[1]);
            $iv = base64_decode($parts[2], true);
            $tag = base64_decode($parts[3], true);
            $ciphertext = base64_decode($parts[4], true);
            if ($iv === false || strlen($iv) !== 12 || $tag === false || strlen($tag) !== 16 || $ciphertext === false) {
                return null;
            }
            $encKey = self::deriveSubKey($context, 'enc', $keyVersion);
            $plain = openssl_decrypt(
                $ciphertext,
                'aes-256-gcm',
                $encKey,
                OPENSSL_RAW_DATA,
                $iv,
                $tag,
                $context
            );
            return $plain !== false ? $plain : null;
        }

        if (str_starts_with($payload, 'v2etm:')) {
            $parts = explode(':', $payload, 5);
            if (count($parts) !== 5) {
                return null;
            }
            $keyVersion = max(1, (int)$parts[1]);
            $iv = base64_decode($parts[2], true);
            $mac = base64_decode($parts[3], true);
            $ciphertext = base64_decode($parts[4], true);
            if ($iv === false || strlen($iv) !== 16 || $mac === false || strlen($mac) !== 32 || $ciphertext === false) {
                return null;
            }
            $macKey = self::deriveSubKey($context, 'mac', $keyVersion);
            $expectedMac = hash_hmac('sha256', $context . '|' . $keyVersion . '|' . $iv . $ciphertext, $macKey, true);
            if (!hash_equals($expectedMac, $mac)) {
                return null;
            }
            $encKey = self::deriveSubKey($context, 'enc', $keyVersion);
            $plain = openssl_decrypt($ciphertext, 'AES-256-CBC', $encKey, OPENSSL_RAW_DATA, $iv);
            return $plain !== false ? $plain : null;
        }

        // Legacy fallback read support if payload pre-dates v2
        return self::decrypt($payload);
    }

    /**
     * Masks an API secret safely for UI/audit display without revealing key material.
     */
    public static function maskSecret(string $plainText): string
    {
        $trimmed = trim($plainText);
        $len = strlen($trimmed);
        if ($len === 0) {
            return '';
        }
        if ($len <= 8) {
            return str_repeat('*', $len);
        }
        return substr($trimmed, 0, 4) . '••••••••' . substr($trimmed, -4);
    }

    /**
     * Computes a non-reversible keyed fingerprint for verifying key changes without plaintext storage.
     */
    public static function fingerprintSecret(string $plainText, string $context = 'hacos_ai_provider_secret_v1'): string
    {
        $fpKey = self::deriveSubKey($context, 'fp', 1);
        return hash_hmac('sha256', $plainText, $fpKey);
    }
}
