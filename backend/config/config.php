<?php
/**
 * @file config.php
 * Production Configuration for HambakTech Enterprise Portal
 * Standard PHP 8.2+ Architecture
 */

declare(strict_types=1);

// Prevent direct script execution if not via entry point
if (!defined('HAMBAKTECH_ROOT')) {
    define('HAMBAKTECH_ROOT', dirname(__DIR__));
}

// Environment Detection - Authoritative staging-isolated loader
require_once __DIR__ . '/env.php';

return [
    'app' => [
        'name' => getenv('APP_NAME') ?: 'HambakTech Enterprise',
        'env' => getenv('APP_ENV') ?: (defined('HAMBAKTECH_ENV_IS_STAGING') && HAMBAKTECH_ENV_IS_STAGING ? 'staging' : 'production'),
        'debug' => getenv('APP_DEBUG') === 'true',
        'url' => getenv('APP_URL') ?: 'https://hambaktech.com.ng',
        'timezone' => 'Africa/Lagos',
        'version' => '2.8.0-STAGE8',
    ],
    'storage' => [
        'private_root' => trim((string)(getenv('PRIVATE_STORAGE_ROOT') ?: '')),
        'staging_private_root' => trim((string)(getenv('STAGING_PRIVATE_STORAGE_ROOT') ?: '')),
        'max_result_pdf_bytes' => 15728640, // 15 MB
        'max_supporting_doc_bytes' => 5242880, // 5 MB
        'legacy_roots' => array_values(array_filter([
            HAMBAKTECH_ROOT . '/storage',
            HAMBAKTECH_ROOT . '/storage/results',
            HAMBAKTECH_ROOT . '/storage/uploads',
            HAMBAKTECH_ROOT . '/storage/enrolment_samples',
            HAMBAKTECH_ROOT . '/storage/printing',
            HAMBAKTECH_ROOT . '/storage/receipts',
        ])),
    ],
    'security' => [
        'jwt_secret' => getenv('JWT_SECRET') ?: '',
        'jwt_expiry' => 86400 * 7, // 7 days
        'hash_cost' => 12,
        'salt' => getenv('APP_SALT') ?: '',
    ],
    'database' => [
        'driver' => 'mysql',
        'host' => getenv('DB_HOST') ?: 'localhost',
        'port' => (int)(getenv('DB_PORT') ?: 3306),
        'database' => getenv('DB_NAME') ?: (getenv('DB_DATABASE') ?: ''),
        'username' => getenv('DB_USER') ?: (getenv('DB_USERNAME') ?: ''),
        'password' => getenv('DB_PASSWORD') ?: (getenv('DB_PASS') ?: ''),
        'charset' => 'utf8mb4',
        'collation' => 'utf8mb4_unicode_ci',
    ],
    'providers' => [
        '2sureverify' => [
            'base_url' => getenv('TWOSUREVERIFY_BASE_URL') ?: 'https://2sureverify.com',
            'api_key' => getenv('TWOSUREVERIFY_API_KEY') ?: (getenv('SUREVERIFY_API_KEY') ?: ''),
            'timeout' => 30,
        ],
        'veripine' => [
            'base_url' => getenv('VERIPINE_BASE_URL') ?: 'https://veripine.com/api',
            'api_key' => getenv('VERIPINE_API_KEY') ?: '',
            'timeout' => 30,
        ],
        'thegreendome' => [
            'base_url' => getenv('THEGREENDOME_BASE_URL') ?: 'https://thegreendome.com.ng/api',
            'api_key' => getenv('THEGREENDOME_API_KEY') ?: '',
            'timeout' => 30,
        ],
        'ulamadata' => [
            'base_url' => getenv('ULAMADATA_BASE_URL') ?: 'https://www.ulamadata.ng',
            'api_key' => getenv('ULAMADATA_API_KEY') ?: '',
            'timeout' => 30,
        ],
        'vtpass' => [
            'env' => getenv('VTPASS_ENV') ?: 'live',
            'base_url' => getenv('VTPASS_API_BASE_URL') ?: (getenv('VTPASS_BASE_URL') ?: ((getenv('VTPASS_ENV') === 'sandbox') ? 'https://sandbox.vtpass.com/api' : 'https://api-service.vtpass.com/api')),
            'api_key' => getenv('VTPASS_API_KEY') ?: '',
            'public_key' => getenv('VTPASS_PUBLIC_KEY') ?: '',
            'secret_key' => getenv('VTPASS_SECRET_KEY') ?: '',
            'timeout' => 30,
        ],
        'paystack' => [
            'public_key' => getenv('PAYSTACK_PUBLIC_KEY') ?: '',
            'secret_key' => getenv('PAYSTACK_SECRET_KEY') ?: '',
            'base_url' => 'https://api.paystack.co',
        ],
        'flutterwave' => [
            'public_key' => getenv('FLUTTERWAVE_PUBLIC_KEY') ?: '',
            'secret_key' => getenv('FLUTTERWAVE_SECRET_KEY') ?: '',
            'encryption_key' => getenv('FLUTTERWAVE_ENCRYPTION_KEY') ?: '',
            'secret_hash' => getenv('FLUTTERWAVE_SECRET_HASH') ?: (getenv('FLW_SECRET_HASH') ?: (getenv('FLUTTERWAVE_WEBHOOK_SECRET') ?: '')),
            // Intentionally aligned to /v3 and inactive in production until v4 credentials/migration are explicitly approved.
            'base_url' => 'https://api.flutterwave.com/v3',
        ],
    ],
    'mail' => [
        'host' => getenv('SMTP_HOST') ?: 'mail.hambaktech.com.ng',
        'fallback_host' => 'lon110.truehost.cloud',
        'port' => (int)(getenv('SMTP_PORT') ?: 465),
        'fallback_port' => 587,
        'encryption' => getenv('SMTP_ENCRYPTION') ?: (((int)(getenv('SMTP_PORT') ?: 465) === 465) ? 'ssl' : 'tls'),
        'secure' => true,
        'user' => getenv('SMTP_USERNAME') ?: (getenv('SMTP_USER') ?: 'support@hambaktech.com.ng'),
        'password' => getenv('SMTP_PASSWORD') ?: (getenv('SMTP_PASS') ?: ''),
        'info_user' => 'info@hambaktech.com.ng',
        'from_name' => getenv('SMTP_FROM_NAME') ?: 'HambakTech Support',
        'from_email' => getenv('SMTP_FROM') ?: 'support@hambaktech.com.ng',
        'webmail_url' => 'http://www.hambaktech.com.ng/webmail',
        'incoming_server' => 'mail.hambaktech.com.ng',
        'imap_port' => 993,
        'pop3_port' => 995,
    ],
    'cpanel' => [
        'server_name' => getenv('CPANEL_SERVER_NAME') ?: '',
        'server_ip' => getenv('CPANEL_SERVER_IP') ?: '',
        'sftp_host' => getenv('CPANEL_SFTP_HOST') ?: '',
        'sftp_user' => getenv('CPANEL_SFTP_USER') ?: '',
        'sftp_pass' => getenv('CPANEL_SFTP_PASS') ?: '',
    ],
];
