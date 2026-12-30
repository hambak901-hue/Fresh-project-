<?php
/**
 * @file SchemaSync.php
 * Idempotent Production MySQL Schema Synchronizer
 * Ensures all required tables and columns exist without dropping data.
 */

declare(strict_types=1);

namespace HambakTech\Core;

use Throwable;

class SchemaSync
{
    /**
     * Cross-request persistent schema-sync stamp directory (temp storage).
     * Stamps auto-invalidate whenever SchemaSync.php's mtime changes on deploy,
     * and respect the supplied TTL so shared hosts without APCu avoid running
     * DDL / INFORMATION_SCHEMA / catalog syncs on every single HTTP request.
     */
    private static function stampPath(string $key): string
    {
        static $baseDir = null;
        static $version = null;
        if ($baseDir === null) {
            $baseDir = rtrim(sys_get_temp_dir(), '/\\') . '/hambak_schema_stamps';
            if (!is_dir($baseDir)) {
                @mkdir($baseDir, 0700, true);
            }
            $version = (string)(@filemtime(__FILE__) ?: '0');
        }
        $safeKey = md5(__FILE__ . '|' . $version . '|' . $key);
        return $baseDir . '/' . $safeKey . '.stamp';
    }

    public static function isStampFresh(string $key, int $ttlSeconds = 86400): bool
    {
        $file = self::stampPath($key);
        $mtime = @filemtime($file);
        if ($mtime === false) {
            return false;
        }
        return (time() - $mtime) < $ttlSeconds;
    }

    public static function markStampFresh(string $key): void
    {
        $file = self::stampPath($key);
        @file_put_contents($file, (string)time(), LOCK_EX);
    }

    public static function clearStamps(): void
    {
        $baseDir = rtrim(sys_get_temp_dir(), '/\\') . '/hambak_schema_stamps';
        if (!is_dir($baseDir)) {
            return;
        }
        $files = @glob($baseDir . '/*.stamp');
        if (is_array($files)) {
            foreach ($files as $f) {
                @unlink($f);
            }
        }
    }

    public static function sync(Database $db): array
    {
        $applied = [];
        $errors = [];

        $tableDefinitions = [
            'roles' => 'CREATE TABLE IF NOT EXISTS roles (
                id VARCHAR(36) PRIMARY KEY,
                name VARCHAR(50) NOT NULL UNIQUE,
                slug VARCHAR(50) NOT NULL UNIQUE,
                description TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'permissions' => 'CREATE TABLE IF NOT EXISTS permissions (
                id VARCHAR(36) PRIMARY KEY,
                name VARCHAR(100) NOT NULL UNIQUE,
                slug VARCHAR(100) NOT NULL UNIQUE,
                module VARCHAR(50) NOT NULL,
                description TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'role_permissions' => 'CREATE TABLE IF NOT EXISTS role_permissions (
                role_id VARCHAR(36) NOT NULL,
                permission_id VARCHAR(36) NOT NULL,
                PRIMARY KEY (role_id, permission_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'users' => 'CREATE TABLE IF NOT EXISTS users (
                id VARCHAR(36) PRIMARY KEY,
                email VARCHAR(191) NOT NULL UNIQUE,
                password_hash VARCHAR(255) NOT NULL,
                full_name VARCHAR(191) NOT NULL,
                phone_number VARCHAR(30) NOT NULL,
                role VARCHAR(32) NOT NULL DEFAULT "customer",
                assigned_dashboard VARCHAR(32) NULL,
                wallet_balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                kyc_status ENUM("unverified", "pending", "verified", "rejected") NOT NULL DEFAULT "unverified",
                tier INT NOT NULL DEFAULT 1,
                referral_code VARCHAR(50) NOT NULL UNIQUE,
                status ENUM("active", "suspended") NOT NULL DEFAULT "active",
                avatar_url VARCHAR(500) NULL,
                transaction_pin_hash VARCHAR(255) NULL,
                email_verified TINYINT(1) NOT NULL DEFAULT 0,
                email_verification_required TINYINT(1) NOT NULL DEFAULT 0,
                email_verified_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_user_role (role),
                INDEX idx_user_status (status),
                INDEX idx_user_phone (phone_number)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'user_profiles' => 'CREATE TABLE IF NOT EXISTS user_profiles (
                user_id VARCHAR(36) PRIMARY KEY,
                nin VARCHAR(20) NULL,
                bvn VARCHAR(20) NULL,
                address TEXT NULL,
                state VARCHAR(100) NULL,
                lga VARCHAR(100) NULL,
                bio TEXT NULL,
                notification_preferences JSON NULL,
                security_settings JSON NULL,
                assigned_permissions JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_user_nin (nin),
                INDEX idx_user_bvn (bvn)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'password_resets' => 'CREATE TABLE IF NOT EXISTS password_resets (
                id VARCHAR(36) PRIMARY KEY,
                email VARCHAR(191) NOT NULL,
                otp_code VARCHAR(64) NOT NULL DEFAULT "******",
                otp_hash VARCHAR(255) NULL,
                token VARCHAR(128) NOT NULL DEFAULT "",
                token_hash VARCHAR(128) NULL,
                otp_verified TINYINT(1) NOT NULL DEFAULT 0,
                otp_verified_at DATETIME NULL,
                attempts INT NOT NULL DEFAULT 0,
                max_attempts INT NOT NULL DEFAULT 5,
                delivery_channel VARCHAR(32) NULL,
                initiated_by_user_id VARCHAR(36) NULL,
                reset_mode VARCHAR(32) NULL,
                delivered_at DATETIME NULL,
                resent_count INT NOT NULL DEFAULT 0,
                last_sent_at DATETIME NULL,
                is_used TINYINT(1) NOT NULL DEFAULT 0,
                expires_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_pr_email (email),
                INDEX idx_pr_token (token),
                INDEX idx_pr_token_hash (token_hash),
                INDEX idx_pr_otp (email, is_used)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'staff_accounts' => 'CREATE TABLE IF NOT EXISTS staff_accounts (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL UNIQUE,
                department VARCHAR(100) NOT NULL,
                access_level ENUM("analyst", "manager", "executive", "superadmin") NOT NULL DEFAULT "analyst",
                can_fund_wallets TINYINT(1) NOT NULL DEFAULT 0,
                can_modify_rates TINYINT(1) NOT NULL DEFAULT 0,
                can_suspend_users TINYINT(1) NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'wallets' => 'CREATE TABLE IF NOT EXISTS wallets (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL UNIQUE,
                balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                currency VARCHAR(10) NOT NULL DEFAULT "NGN",
                ledger_version BIGINT NOT NULL DEFAULT 0,
                status ENUM("active", "frozen", "closed") NOT NULL DEFAULT "active",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_wallet_balance (balance)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'wallet_ledger' => 'CREATE TABLE IF NOT EXISTS wallet_ledger (
                id VARCHAR(36) PRIMARY KEY,
                wallet_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NOT NULL,
                entry_type ENUM("CREDIT", "DEBIT") NOT NULL,
                amount DECIMAL(15, 2) NOT NULL,
                balance_before DECIMAL(15, 2) NOT NULL,
                balance_after DECIMAL(15, 2) NOT NULL,
                reference VARCHAR(100) NOT NULL UNIQUE,
                category VARCHAR(50) NOT NULL,
                description TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_ledger_user_created (user_id, created_at),
                INDEX idx_ledger_ref (reference)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'transactions' => 'CREATE TABLE IF NOT EXISTS transactions (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                type ENUM("credit", "debit") NOT NULL,
                amount DECIMAL(15, 2) NOT NULL,
                balance_before DECIMAL(15, 2) NOT NULL,
                balance_after DECIMAL(15, 2) NOT NULL,
                category VARCHAR(50) NOT NULL,
                reference VARCHAR(100) NOT NULL UNIQUE,
                idempotency_key VARCHAR(100) NULL UNIQUE,
                gateway ENUM("flutterwave", "paystack", "manual_transfer", "internal") NOT NULL DEFAULT "internal",
                status ENUM("successful", "pending", "failed") NOT NULL DEFAULT "pending",
                description TEXT NOT NULL,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_tx_user_status (user_id, status),
                INDEX idx_tx_category (category),
                INDEX idx_tx_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'payment_records' => 'CREATE TABLE IF NOT EXISTS payment_records (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                gateway VARCHAR(50) NOT NULL,
                reference VARCHAR(100) NOT NULL UNIQUE,
                amount DECIMAL(15, 2) NOT NULL,
                fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                status ENUM("pending", "successful", "failed", "abandoned") NOT NULL DEFAULT "pending",
                paid_at TIMESTAMP NULL,
                raw_response JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_payment_ref (reference),
                INDEX idx_payment_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'manual_funding_requests' => 'CREATE TABLE IF NOT EXISTS manual_funding_requests (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                amount DECIMAL(15, 2) NOT NULL,
                bank_name VARCHAR(100) NOT NULL,
                account_number VARCHAR(50) NOT NULL,
                payment_reference VARCHAR(100) NULL,
                payment_date DATE NULL,
                payment_method VARCHAR(50) NOT NULL DEFAULT "Bank Transfer",
                depositor_name VARCHAR(191) NOT NULL,
                remarks TEXT NULL,
                teller_proof_url VARCHAR(500) NULL,
                proof_filename VARCHAR(255) NULL,
                status ENUM("pending", "approved", "rejected") NOT NULL DEFAULT "pending",
                admin_notes TEXT NULL,
                reviewed_by VARCHAR(36) NULL,
                reviewed_at TIMESTAMP NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_manual_status (status),
                INDEX idx_manual_user (user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'service_categories' => 'CREATE TABLE IF NOT EXISTS service_categories (
                id VARCHAR(36) PRIMARY KEY,
                code VARCHAR(50) NOT NULL UNIQUE,
                name VARCHAR(100) NOT NULL,
                description TEXT NULL,
                icon VARCHAR(50) NOT NULL DEFAULT "Cpu",
                display_order INT NOT NULL DEFAULT 1,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'providers' => 'CREATE TABLE IF NOT EXISTS providers (
                id VARCHAR(50) PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                provider_type ENUM("identity", "telecom", "payment") NOT NULL,
                base_url VARCHAR(255) NOT NULL,
                api_key VARCHAR(255) NULL,
                secret_key VARCHAR(255) NULL,
                public_key VARCHAR(255) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                is_default TINYINT(1) NOT NULL DEFAULT 0,
                timeout_seconds INT NOT NULL DEFAULT 30,
                balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                last_ping_status ENUM("operational", "error", "untested", "unconfigured") NOT NULL DEFAULT "untested",
                last_ping_latency INT NULL,
                last_ping_at TIMESTAMP NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'service_catalogue' => 'CREATE TABLE IF NOT EXISTS service_catalogue (
                id VARCHAR(36) PRIMARY KEY,
                category_id VARCHAR(36) NOT NULL,
                service_key VARCHAR(100) NOT NULL UNIQUE,
                name VARCHAR(191) NOT NULL,
                description TEXT NULL,
                provider_id VARCHAR(50) NOT NULL,
                endpoint VARCHAR(255) NOT NULL,
                wholesale_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                selling_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                required_fields JSON NOT NULL,
                processing_type ENUM("instant", "manual") NOT NULL DEFAULT "instant",
                manual_label VARCHAR(80) NULL DEFAULT "Manual Processing",
                estimated_turnaround VARCHAR(150) NULL,
                required_documents JSON NULL,
                form_schema JSON NULL,
                supported_notes TEXT NULL,
                slip_type_supported TINYINT(1) NOT NULL DEFAULT 0,
                is_refundable TINYINT(1) NOT NULL DEFAULT 1,
                fulfilment_mode ENUM("provider_instant", "provider_async", "internal_manual") NOT NULL DEFAULT "provider_instant",
                internal_fulfilment_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                sla_hours INT NULL,
                internal_manual_eligible TINYINT(1) NOT NULL DEFAULT 0,
                provider_schema_verified TINYINT(1) NOT NULL DEFAULT 0,
                eligibility_notes TEXT NULL,
                routing_initialized_at DATETIME NULL,
                routing_updated_at DATETIME NULL,
                routing_updated_by VARCHAR(36) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_service_active (is_active)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'provider_service_mappings' => 'CREATE TABLE IF NOT EXISTS provider_service_mappings (
                id VARCHAR(36) PRIMARY KEY,
                provider_id VARCHAR(50) NOT NULL,
                service_key VARCHAR(100) NOT NULL,
                provider_endpoint VARCHAR(255) NOT NULL,
                provider_plan_code VARCHAR(100) NULL,
                wholesale_cost DECIMAL(15, 2) NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                INDEX idx_psm_lookup (service_key, is_active)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'provider_logs' => 'CREATE TABLE IF NOT EXISTS provider_logs (
                id VARCHAR(36) PRIMARY KEY,
                provider_id VARCHAR(50) NOT NULL,
                endpoint VARCHAR(255) NOT NULL,
                method VARCHAR(10) NOT NULL DEFAULT "POST",
                status_code INT NOT NULL,
                request_body LONGTEXT NULL,
                response_body LONGTEXT NULL,
                latency_ms INT NOT NULL DEFAULT 0,
                reference VARCHAR(100) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_pl_provider (provider_id),
                INDEX idx_pl_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'verification_records' => 'CREATE TABLE IF NOT EXISTS verification_records (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                type VARCHAR(50) NOT NULL,
                service_key VARCHAR(100) NULL,
                search_value VARCHAR(100) NOT NULL,
                provider VARCHAR(50) NOT NULL,
                cost DECIMAL(15, 2) NOT NULL,
                provider_cost DECIMAL(15, 2) NULL,
                status VARCHAR(32) NOT NULL DEFAULT "pending",
                reference VARCHAR(100) NULL UNIQUE,
                slip_type VARCHAR(50) NULL,
                has_slip TINYINT(1) NOT NULL DEFAULT 0,
                idempotency_key VARCHAR(120) NULL,
                result_data JSON NULL,
                provider_response JSON NULL,
                normalized_status VARCHAR(32) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_vr_user_idemp (user_id, idempotency_key),
                INDEX idx_vr_user (user_id),
                INDEX idx_vr_search (search_value),
                INDEX idx_vr_norm_status (normalized_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'telecom_plans' => 'CREATE TABLE IF NOT EXISTS telecom_plans (
                id VARCHAR(36) PRIMARY KEY,
                provider_plan_id VARCHAR(50) NOT NULL,
                network ENUM("MTN", "AIRTEL", "GLO", "9MOBILE") NOT NULL,
                network_id INT NULL,
                name VARCHAR(150) NOT NULL,
                size VARCHAR(50) NOT NULL,
                plan_type VARCHAR(100) NOT NULL DEFAULT "SME",
                validity VARCHAR(50) NOT NULL DEFAULT "30 Days",
                wholesale_cost DECIMAL(15, 2) NOT NULL,
                price DECIMAL(15, 2) NOT NULL,
                pricing_mode VARCHAR(30) NOT NULL DEFAULT "default_markup",
                fixed_price DECIMAL(15, 2) NULL,
                markup_percent DECIMAL(8, 2) NULL,
                discount_percent DECIMAL(8, 2) NULL,
                admin_price_locked TINYINT(1) NOT NULL DEFAULT 0,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                provider_id VARCHAR(50) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_telecom_network (network, is_active)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'telecom_orders' => 'CREATE TABLE IF NOT EXISTS telecom_orders (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                service_type ENUM("data", "airtime", "airtime_pin", "airtime_swap", "cable", "data_pin", "bulksms", "electricity", "exam") NOT NULL,
                network VARCHAR(50) NULL,
                phone VARCHAR(30) NULL,
                plan VARCHAR(100) NOT NULL,
                amount DECIMAL(15, 2) NOT NULL,
                cost_price DECIMAL(15, 2) NOT NULL,
                profit DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                provider_id VARCHAR(50) NOT NULL,
                provider_ref VARCHAR(100) NOT NULL,
                idempotency_key VARCHAR(100) NULL,
                status ENUM("successful", "pending", "failed", "refunded") NOT NULL DEFAULT "pending",
                normalized_status VARCHAR(32) NULL,
                provider_status VARCHAR(64) NULL,
                provider_response JSON NULL,
                cost_breakdown JSON NULL,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_to_user_idemp (user_id, idempotency_key),
                INDEX idx_to_user (user_id),
                INDEX idx_to_status (status),
                INDEX idx_to_norm_status (normalized_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'airtime_pin_denominations' => 'CREATE TABLE IF NOT EXISTS airtime_pin_denominations (
                id VARCHAR(36) PRIMARY KEY,
                provider_plan_id INT NULL,
                network ENUM("MTN", "AIRTEL", "GLO", "9MOBILE") NOT NULL,
                network_id INT NULL,
                value DECIMAL(10, 2) NOT NULL,
                wholesale_cost DECIMAL(10, 2) NOT NULL,
                api_discount DECIMAL(8, 2) NOT NULL DEFAULT 0.00,
                available_stock INT NOT NULL DEFAULT 0,
                max_quantity INT NOT NULL DEFAULT 50,
                price DECIMAL(10, 2) NOT NULL,
                pricing_mode VARCHAR(30) NOT NULL DEFAULT "default_markup",
                fixed_price DECIMAL(15, 2) NULL,
                markup_percent DECIMAL(8, 2) NULL,
                discount_percent DECIMAL(8, 2) NULL,
                admin_price_locked TINYINT(1) NOT NULL DEFAULT 0,
                provider_id VARCHAR(50) NOT NULL DEFAULT "ulamadata",
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'data_pin_denominations' => 'CREATE TABLE IF NOT EXISTS data_pin_denominations (
                id VARCHAR(36) PRIMARY KEY,
                provider_plan_id INT NULL,
                network ENUM("MTN", "AIRTEL", "GLO", "9MOBILE") NOT NULL,
                network_id INT NULL,
                name VARCHAR(150) NOT NULL,
                size VARCHAR(50) NOT NULL,
                validity VARCHAR(50) NOT NULL DEFAULT "30 Days",
                plan_type VARCHAR(100) NULL,
                wholesale_cost DECIMAL(10, 2) NOT NULL,
                available_stock INT NOT NULL DEFAULT 0,
                max_quantity INT NOT NULL DEFAULT 50,
                price DECIMAL(10, 2) NOT NULL,
                pricing_mode VARCHAR(30) NOT NULL DEFAULT "default_markup",
                fixed_price DECIMAL(15, 2) NULL,
                markup_percent DECIMAL(8, 2) NULL,
                discount_percent DECIMAL(8, 2) NULL,
                admin_price_locked TINYINT(1) NOT NULL DEFAULT 0,
                provider_id VARCHAR(50) NOT NULL DEFAULT "ulamadata",
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'telecom_vouchers' => 'CREATE TABLE IF NOT EXISTS telecom_vouchers (
                id VARCHAR(36) PRIMARY KEY,
                order_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NOT NULL,
                service_type ENUM("airtime_pin", "data_pin") NOT NULL,
                network VARCHAR(30) NOT NULL,
                denomination_label VARCHAR(80) NOT NULL,
                face_value DECIMAL(15, 2) NULL,
                pin_code VARCHAR(120) NOT NULL,
                serial_number VARCHAR(120) NOT NULL,
                load_code VARCHAR(100) NULL,
                check_balance_code VARCHAR(100) NULL,
                card_name VARCHAR(120) NULL,
                voucher_index INT NOT NULL DEFAULT 1,
                provider_ref VARCHAR(100) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_order_voucher_idx (order_id, voucher_index),
                UNIQUE KEY uniq_pin_serial_pair (service_type, network, pin_code, serial_number),
                INDEX idx_tv_user (user_id),
                INDEX idx_tv_order (order_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'cable_packages' => 'CREATE TABLE IF NOT EXISTS cable_packages (
                id VARCHAR(36) PRIMARY KEY,
                provider ENUM("dstv", "gotv", "startimes", "showmax") NOT NULL,
                name VARCHAR(100) NOT NULL,
                code VARCHAR(100) NOT NULL,
                channels INT NOT NULL DEFAULT 0,
                wholesale_cost DECIMAL(15, 2) NOT NULL,
                price DECIMAL(15, 2) NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'electricity_discos' => 'CREATE TABLE IF NOT EXISTS electricity_discos (
                id VARCHAR(36) PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                code VARCHAR(50) NOT NULL UNIQUE,
                minimum_amount DECIMAL(15, 2) NOT NULL DEFAULT 500.00,
                is_active TINYINT(1) NOT NULL DEFAULT 1
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'exam_packages' => 'CREATE TABLE IF NOT EXISTS exam_packages (
                id VARCHAR(36) PRIMARY KEY,
                exam_name ENUM("WAEC", "NECO", "NABTEB", "JAMB") NOT NULL,
                name VARCHAR(100) NOT NULL,
                description TEXT NULL,
                wholesale_cost DECIMAL(15, 2) NOT NULL,
                price DECIMAL(15, 2) NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'airtime_swap_configs' => 'CREATE TABLE IF NOT EXISTS airtime_swap_configs (
                id VARCHAR(36) PRIMARY KEY,
                network ENUM("MTN", "AIRTEL", "GLO", "9MOBILE") NOT NULL UNIQUE,
                conversion_rate_percent DECIMAL(5, 2) NOT NULL DEFAULT 80.00,
                merchant_phone VARCHAR(30) NOT NULL,
                ussd_code VARCHAR(100) NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'bulk_sms_records' => 'CREATE TABLE IF NOT EXISTS bulk_sms_records (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                sender_id VARCHAR(20) NOT NULL,
                recipients_count INT NOT NULL,
                recipients_sample TEXT NOT NULL,
                message TEXT NOT NULL,
                pages INT NOT NULL DEFAULT 1,
                units_charged DECIMAL(10, 2) NOT NULL,
                amount DECIMAL(15, 2) NOT NULL,
                status ENUM("DELIVERED", "PENDING", "FAILED") NOT NULL DEFAULT "DELIVERED",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'kyc_submissions' => 'CREATE TABLE IF NOT EXISTS kyc_submissions (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                id_type VARCHAR(50) NOT NULL DEFAULT "NIN",
                id_number VARCHAR(100) NOT NULL DEFAULT "",
                idempotency_key VARCHAR(120) NULL,
                payment_reference VARCHAR(120) NULL,
                doc_url VARCHAR(500) NULL,
                status ENUM("pending", "verified", "approved", "rejected", "info_requested") NOT NULL DEFAULT "pending",
                review_notes TEXT NULL,
                reviewed_by VARCHAR(100) NULL,
                reviewed_at TIMESTAMP NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_kyc_user_idemp (user_id, idempotency_key),
                UNIQUE KEY uniq_kyc_pay_ref (payment_reference),
                INDEX idx_kyc_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'notifications' => 'CREATE TABLE IF NOT EXISTS notifications (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                title VARCHAR(191) NOT NULL,
                message TEXT NOT NULL,
                type ENUM("info", "success", "warning", "alert", "security") NOT NULL DEFAULT "info",
                is_read TINYINT(1) NOT NULL DEFAULT 0,
                action_link VARCHAR(255) NULL,
                event_key VARCHAR(160) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_notif_user_event (user_id, event_key),
                INDEX idx_notif_user_read (user_id, is_read)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'customer_messages' => 'CREATE TABLE IF NOT EXISTS customer_messages (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                title VARCHAR(191) NOT NULL,
                category ENUM("service", "system", "security", "billing") NOT NULL DEFAULT "system",
                body TEXT NOT NULL,
                is_read TINYINT(1) NOT NULL DEFAULT 0,
                reference VARCHAR(100) NULL,
                action_label VARCHAR(50) NULL,
                action_link VARCHAR(255) NULL,
                event_key VARCHAR(160) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_cm_user_event (user_id, event_key),
                INDEX idx_cm_user (user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'email_templates' => 'CREATE TABLE IF NOT EXISTS email_templates (
                id VARCHAR(36) PRIMARY KEY,
                template_key VARCHAR(100) NOT NULL UNIQUE,
                name VARCHAR(100) NOT NULL,
                category ENUM("Auth", "Wallet", "Transactions", "Services", "Security", "Admin") NOT NULL DEFAULT "Auth",
                subject VARCHAR(255) NOT NULL,
                html_body LONGTEXT NOT NULL,
                description TEXT NULL,
                variables JSON NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'sms_templates' => 'CREATE TABLE IF NOT EXISTS sms_templates (
                id VARCHAR(36) PRIMARY KEY,
                template_key VARCHAR(100) NOT NULL UNIQUE,
                title VARCHAR(100) NOT NULL,
                content TEXT NOT NULL,
                variables JSON NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'sms_configs' => 'CREATE TABLE IF NOT EXISTS sms_configs (
                id VARCHAR(36) PRIMARY KEY,
                provider ENUM("termii", "bulksms_nigeria", "twilio", "custom_webhook") NOT NULL,
                api_key VARCHAR(255) NOT NULL,
                sender_id VARCHAR(20) NOT NULL,
                route ENUM("generic", "dnd", "whatsapp") NOT NULL DEFAULT "generic",
                webhook_url VARCHAR(255) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                balance_units INT NOT NULL DEFAULT 0,
                logs JSON NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'cms_pages' => 'CREATE TABLE IF NOT EXISTS cms_pages (
                id VARCHAR(36) PRIMARY KEY,
                slug VARCHAR(100) NOT NULL UNIQUE,
                title VARCHAR(191) NOT NULL,
                content LONGTEXT NULL,
                meta_title VARCHAR(255) NULL,
                meta_description TEXT NULL,
                is_published TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'cms_sections' => 'CREATE TABLE IF NOT EXISTS cms_sections (
                id VARCHAR(36) PRIMARY KEY,
                section_key VARCHAR(50) NOT NULL UNIQUE,
                section_data JSON NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'website_branding' => 'CREATE TABLE IF NOT EXISTS website_branding (
                id VARCHAR(36) PRIMARY KEY,
                company_name VARCHAR(191) NOT NULL,
                short_brand_name VARCHAR(100) NULL DEFAULT "HAMBAKTECH",
                tagline VARCHAR(255) NULL,
                logo_url VARCHAR(500) NULL,
                favicon_url VARCHAR(500) NULL,
                primary_color VARCHAR(20) NOT NULL DEFAULT "#1d4ed8",
                secondary_color VARCHAR(20) NOT NULL DEFAULT "#0f172a",
                font_family VARCHAR(50) NOT NULL DEFAULT "Plus Jakarta Sans",
                support_phone VARCHAR(50) NOT NULL,
                business_phone VARCHAR(50) NULL DEFAULT "08147837664",
                support_email VARCHAR(191) NOT NULL,
                info_email VARCHAR(191) NULL DEFAULT "info@hambaktech.com.ng",
                office_address TEXT NOT NULL,
                whatsapp_number VARCHAR(50) NOT NULL,
                business_reg_number VARCHAR(100) NULL DEFAULT "BN 9284726",
                founded_year VARCHAR(20) NULL DEFAULT "2024",
                social_links JSON NULL,
                footer_text TEXT NULL,
                copyright_text VARCHAR(255) NULL,
                seo_title VARCHAR(255) NULL,
                seo_description TEXT NULL,
                seo_keywords TEXT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'announcements' => 'CREATE TABLE IF NOT EXISTS announcements (
                id VARCHAR(36) PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                content TEXT NOT NULL,
                category ENUM("update", "maintenance", "offer", "security", "general") NOT NULL DEFAULT "general",
                target_audience VARCHAR(64) NOT NULL DEFAULT "all_customers",
                target_user_id VARCHAR(36) NULL,
                is_pinned TINYINT(1) NOT NULL DEFAULT 0,
                status ENUM("published", "draft") NOT NULL DEFAULT "published",
                author VARCHAR(100) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_anc_status_pinned (status, is_pinned)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'faqs' => 'CREATE TABLE IF NOT EXISTS faqs (
                id VARCHAR(36) PRIMARY KEY,
                category VARCHAR(50) NOT NULL DEFAULT "general",
                question TEXT NOT NULL,
                answer TEXT NOT NULL,
                display_order INT NOT NULL DEFAULT 1,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'navigation_menus' => 'CREATE TABLE IF NOT EXISTS navigation_menus (
                id VARCHAR(36) PRIMARY KEY,
                menu_key VARCHAR(50) NOT NULL UNIQUE,
                label VARCHAR(100) NOT NULL,
                page_key VARCHAR(50) NOT NULL,
                display_order INT NOT NULL DEFAULT 1,
                is_active TINYINT(1) NOT NULL DEFAULT 1
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'dashboard_modules' => 'CREATE TABLE IF NOT EXISTS dashboard_modules (
                id VARCHAR(36) PRIMARY KEY,
                module_key VARCHAR(50) NOT NULL UNIQUE,
                name VARCHAR(100) NOT NULL,
                description TEXT NOT NULL,
                icon VARCHAR(50) NOT NULL,
                status ENUM("active", "coming_soon", "disabled") NOT NULL DEFAULT "active",
                is_visible TINYINT(1) NOT NULL DEFAULT 1,
                coming_soon_message VARCHAR(255) NULL,
                display_order INT NOT NULL DEFAULT 1
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'system_settings' => 'CREATE TABLE IF NOT EXISTS system_settings (
                id VARCHAR(36) PRIMARY KEY,
                setting_key VARCHAR(100) NOT NULL UNIQUE,
                setting_value LONGTEXT NOT NULL,
                category VARCHAR(50) NOT NULL DEFAULT "general",
                description TEXT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'audit_logs' => 'CREATE TABLE IF NOT EXISTS audit_logs (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NULL,
                user_email VARCHAR(191) NULL,
                actor_role VARCHAR(32) NULL,
                action VARCHAR(100) NOT NULL,
                entity_type VARCHAR(64) NULL,
                entity_id VARCHAR(128) NULL,
                outcome VARCHAR(32) NULL,
                request_reference VARCHAR(100) NULL,
                details JSON NULL,
                ip_address VARCHAR(50) NULL,
                user_agent VARCHAR(255) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_audit_created (created_at),
                INDEX idx_audit_action (action),
                INDEX idx_audit_user (user_id, created_at),
                INDEX idx_audit_entity (entity_type, entity_id),
                INDEX idx_audit_outcome (outcome, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'activity_footprints' => 'CREATE TABLE IF NOT EXISTS activity_footprints (
                id VARCHAR(50) PRIMARY KEY,
                user_id VARCHAR(50) NULL,
                user_email VARCHAR(191) NULL,
                user_name VARCHAR(191) NULL,
                category ENUM("auth", "wallet", "service", "admin", "security", "visitor") NOT NULL,
                action VARCHAR(100) NOT NULL,
                service_type VARCHAR(100) NULL,
                reference VARCHAR(100) NULL,
                provider VARCHAR(100) NULL,
                status ENUM("pending", "processing", "successful", "failed") NOT NULL DEFAULT "successful",
                amount DECIMAL(16, 2) NULL,
                error_message TEXT NULL,
                metadata JSON NULL,
                ip_address VARCHAR(50) NULL,
                user_agent VARCHAR(500) NULL,
                device_info VARCHAR(100) NULL,
                browser_info VARCHAR(100) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_fp_created (created_at),
                INDEX idx_fp_category (category),
                INDEX idx_fp_user (user_id),
                INDEX idx_fp_status (status),
                INDEX idx_fp_ref (reference)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'customer_virtual_accounts' => 'CREATE TABLE IF NOT EXISTS customer_virtual_accounts (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL UNIQUE,
                provider VARCHAR(50) NOT NULL DEFAULT "paystack",
                paystack_customer_code VARCHAR(100) NULL,
                dedicated_account_id BIGINT NULL,
                order_ref VARCHAR(100) NOT NULL UNIQUE,
                flw_ref VARCHAR(100) NULL,
                account_number VARCHAR(30) NOT NULL DEFAULT "",
                account_name VARCHAR(191) NULL,
                bank_name VARCHAR(100) NOT NULL DEFAULT "",
                bank_id INT NULL,
                bank_slug VARCHAR(80) NULL,
                bank_code VARCHAR(50) NULL,
                currency VARCHAR(10) NOT NULL DEFAULT "NGN",
                account_status ENUM("active", "inactive", "pending_approval") NOT NULL DEFAULT "pending_approval",
                kyc_validation_status ENUM("unverified", "pending", "verified", "failed") NOT NULL DEFAULT "unverified",
                dva_consent TINYINT(1) NOT NULL DEFAULT 0,
                dva_consent_at DATETIME NULL,
                assignment_status ENUM("not_requested", "pending", "assigned", "failed", "deactivated") NOT NULL DEFAULT "not_requested",
                provisioning_status ENUM("not_requested", "awaiting_customer_info", "pending_identification", "processing", "active", "failed", "suspended", "deactivated", "under_review") NOT NULL DEFAULT "not_requested",
                failure_reason TEXT NULL,
                error_code VARCHAR(80) NULL,
                total_inflow DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                assigned_at DATETIME NULL,
                last_synced_at DATETIME NULL,
                last_funding_at DATETIME NULL,
                raw_assignment_payload JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_va_account (account_number),
                INDEX idx_va_paystack_customer (paystack_customer_code),
                INDEX idx_va_dedicated_id (dedicated_account_id),
                INDEX idx_va_prov_status (provisioning_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'paystack_dva_settlements' => 'CREATE TABLE IF NOT EXISTS paystack_dva_settlements (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NULL,
                virtual_account_id VARCHAR(36) NULL,
                paystack_reference VARCHAR(120) NOT NULL UNIQUE,
                paystack_transaction_id BIGINT NULL,
                dedicated_account_id BIGINT NULL,
                account_number VARCHAR(30) NOT NULL,
                paystack_customer_code VARCHAR(100) NULL,
                gross_amount DECIMAL(15, 2) NOT NULL,
                paystack_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                customer_borne_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                merchant_borne_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                net_credit_amount DECIMAL(15, 2) NOT NULL,
                net_settlement_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                fee_bearer ENUM("customer", "merchant") NOT NULL DEFAULT "customer",
                fee_confirmed TINYINT(1) NOT NULL DEFAULT 0,
                currency VARCHAR(10) NOT NULL DEFAULT "NGN",
                sender_bank VARCHAR(120) NULL,
                sender_account_name VARCHAR(191) NULL,
                sender_account_number_masked VARCHAR(40) NULL,
                session_id VARCHAR(120) NULL,
                settlement_status ENUM("settled", "under_review", "failed", "disputed", "reversed") NOT NULL DEFAULT "settled",
                quarantine_reason VARCHAR(120) NULL,
                wallet_transaction_id VARCHAR(36) NULL,
                reversal_transaction_id VARCHAR(36) NULL,
                reversal_reference VARCHAR(120) NULL,
                reversal_reason VARCHAR(255) NULL,
                dispute_status VARCHAR(60) NULL,
                dispute_reference VARCHAR(120) NULL,
                settled_at DATETIME NULL,
                reversed_at DATETIME NULL,
                resolved_by VARCHAR(36) NULL,
                resolved_at DATETIME NULL,
                raw_payload JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_dva_settle_user (user_id, created_at),
                INDEX idx_dva_settle_acc (account_number),
                INDEX idx_dva_settle_status (settlement_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'broadcasts' => 'CREATE TABLE IF NOT EXISTS broadcasts (
                id VARCHAR(36) PRIMARY KEY,
                title VARCHAR(191) NOT NULL,
                message TEXT NOT NULL,
                channel VARCHAR(32) NOT NULL DEFAULT "in_app",
                type VARCHAR(32) NOT NULL DEFAULT "info",
                target_role VARCHAR(32) NOT NULL DEFAULT "all",
                user_id VARCHAR(36) NULL,
                recipient_count INT NOT NULL DEFAULT 0,
                sent_by VARCHAR(36) NULL,
                sent_by_name VARCHAR(191) NULL,
                status VARCHAR(32) NOT NULL DEFAULT "sent",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'email_logs' => 'CREATE TABLE IF NOT EXISTS email_logs (
                id VARCHAR(36) PRIMARY KEY,
                recipient VARCHAR(191) NOT NULL,
                subject VARCHAR(255) NOT NULL,
                status VARCHAR(32) NOT NULL DEFAULT "sent",
                error TEXT NULL,
                host VARCHAR(191) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_el_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'sms_logs' => 'CREATE TABLE IF NOT EXISTS sms_logs (
                id VARCHAR(36) PRIMARY KEY,
                recipient VARCHAR(64) NOT NULL,
                message TEXT NOT NULL,
                units INT NOT NULL DEFAULT 1,
                status VARCHAR(32) NOT NULL DEFAULT "pending",
                provider VARCHAR(50) NOT NULL DEFAULT "termii",
                provider_reference VARCHAR(120) NULL,
                error TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_sl_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'uploaded_documents' => 'CREATE TABLE IF NOT EXISTS uploaded_documents (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                document_type VARCHAR(64) NOT NULL DEFAULT "kyc_document",
                original_name VARCHAR(255) NOT NULL,
                stored_name VARCHAR(255) NOT NULL,
                mime_type VARCHAR(100) NOT NULL,
                file_size INT NOT NULL DEFAULT 0,
                file_path VARCHAR(500) NOT NULL,
                file_url VARCHAR(500) NOT NULL,
                application_domain VARCHAR(40) NULL,
                application_id VARCHAR(36) NULL,
                sha256_hash VARCHAR(64) NULL,
                storage_root_key VARCHAR(40) NOT NULL DEFAULT "legacy_abs",
                relative_path VARCHAR(500) NULL,
                linked_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_ud_user (user_id),
                INDEX idx_ud_app (application_domain, application_id),
                INDEX idx_ud_sha256 (sha256_hash)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'store_items' => 'CREATE TABLE IF NOT EXISTS store_items (
                id VARCHAR(36) PRIMARY KEY,
                name VARCHAR(191) NOT NULL,
                category VARCHAR(100) NOT NULL,
                price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                stock INT NOT NULL DEFAULT 0,
                description TEXT NULL,
                image_url VARCHAR(500) NULL,
                status ENUM("active", "draft", "out_of_stock") NOT NULL DEFAULT "active",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_courses' => 'CREATE TABLE IF NOT EXISTS academy_courses (
                id VARCHAR(36) PRIMARY KEY,
                title VARCHAR(191) NOT NULL,
                category VARCHAR(100) NULL DEFAULT "Digital Skills",
                level VARCHAR(50) NOT NULL,
                duration VARCHAR(50) NOT NULL,
                modules_count INT NOT NULL DEFAULT 1,
                price DECIMAL(15, 2) NULL DEFAULT NULL,
                description TEXT NULL,
                curriculum_outline TEXT NULL,
                is_available TINYINT(1) NOT NULL DEFAULT 1,
                admission_start_date DATE NULL,
                admission_end_date DATE NULL,
                display_order INT NOT NULL DEFAULT 1,
                status ENUM("draft", "enrolling", "active") NOT NULL DEFAULT "enrolling",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_applications' => 'CREATE TABLE IF NOT EXISTS academy_applications (
                id VARCHAR(36) PRIMARY KEY,
                application_ref VARCHAR(64) NOT NULL UNIQUE,
                user_id VARCHAR(36) NULL,
                course_id VARCHAR(36) NOT NULL,
                full_name VARCHAR(191) NOT NULL,
                email VARCHAR(191) NOT NULL,
                phone VARCHAR(32) NOT NULL,
                date_of_birth DATE NOT NULL,
                age_at_submission INT NOT NULL DEFAULT 18,
                gender VARCHAR(24) NOT NULL,
                address TEXT NOT NULL,
                state VARCHAR(64) NOT NULL,
                lga VARCHAR(64) NOT NULL,
                qualification VARCHAR(120) NULL,
                study_mode VARCHAR(32) NOT NULL DEFAULT "physical",
                preferred_schedule VARCHAR(32) NOT NULL DEFAULT "weekday",
                guardian_name VARCHAR(191) NULL,
                guardian_phone VARCHAR(32) NULL,
                guardian_address TEXT NULL,
                guardian_relationship VARCHAR(64) NULL,
                emergency_contact_name VARCHAR(191) NULL,
                emergency_contact_phone VARCHAR(32) NULL,
                passport_url TEXT NULL,
                status ENUM("pending", "approved", "rejected", "info_requested", "enrolled") NOT NULL DEFAULT "pending",
                admin_notes TEXT NULL,
                info_request_message TEXT NULL,
                reviewed_by VARCHAR(191) NULL,
                reviewed_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_aa_email (email),
                INDEX idx_aa_user (user_id),
                INDEX idx_aa_status (status),
                INDEX idx_aa_course (course_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_students' => 'CREATE TABLE IF NOT EXISTS academy_students (
                id VARCHAR(36) PRIMARY KEY,
                student_id VARCHAR(64) NOT NULL UNIQUE,
                application_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NULL,
                course_id VARCHAR(36) NOT NULL,
                full_name VARCHAR(191) NOT NULL,
                email VARCHAR(191) NOT NULL,
                phone VARCHAR(32) NOT NULL,
                photo_url TEXT NULL,
                enrollment_date DATE NOT NULL,
                completion_date DATE NULL,
                academic_status ENUM("active", "graduated", "suspended", "withdrawn") NOT NULL DEFAULT "active",
                id_card_issued_at DATETIME NULL,
                qr_token VARCHAR(128) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_as_user (user_id),
                INDEX idx_as_course (course_id),
                INDEX idx_as_app (application_id),
                INDEX idx_as_status (academic_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'smtp_configs' => 'CREATE TABLE IF NOT EXISTS smtp_configs (
                id VARCHAR(36) PRIMARY KEY,
                host VARCHAR(191) NOT NULL,
                port INT NOT NULL DEFAULT 465,
                username VARCHAR(191) NOT NULL,
                password VARCHAR(255) NULL,
                encryption ENUM("tls", "ssl", "none") NOT NULL DEFAULT "ssl",
                sender_email VARCHAR(191) NOT NULL,
                sender_name VARCHAR(100) NOT NULL,
                reply_to VARCHAR(191) NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                last_tested_at TIMESTAMP NULL,
                last_test_status ENUM("operational", "error", "untested") NOT NULL DEFAULT "untested",
                logs JSON NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'slip_templates' => 'CREATE TABLE IF NOT EXISTS slip_templates (
                id VARCHAR(50) PRIMARY KEY,
                slip_code VARCHAR(64) NULL,
                name VARCHAR(191) NOT NULL,
                category VARCHAR(50) NOT NULL DEFAULT "NIN",
                price DECIMAL(15, 2) NULL,
                demo_image_url VARCHAR(500) NULL,
                description TEXT NULL,
                supported_service VARCHAR(100) NOT NULL DEFAULT "all_nin",
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                display_order INT NOT NULL DEFAULT 1,
                is_recommended TINYINT(1) NOT NULL DEFAULT 0,
                badge VARCHAR(50) NULL,
                watermark_text VARCHAR(100) DEFAULT "DEMO SPECIMEN - SAMPLE PREVIEW ONLY",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'service_security_rules' => 'CREATE TABLE IF NOT EXISTS service_security_rules (
                id VARCHAR(50) PRIMARY KEY,
                service_key VARCHAR(100) NOT NULL UNIQUE,
                name VARCHAR(150) NOT NULL,
                service_name VARCHAR(191) NULL,
                category VARCHAR(50) NOT NULL DEFAULT "general",
                require_pin TINYINT(1) DEFAULT 1,
                requires_pin TINYINT(1) NULL,
                min_tier INT DEFAULT 1,
                min_kyc_level INT NULL,
                max_daily_limit DECIMAL(16, 2) DEFAULT 500000.00,
                daily_limit DECIMAL(16, 2) NULL,
                description TEXT NULL,
                updated_by VARCHAR(191) NULL,
                is_active TINYINT(1) DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'support_tickets' => 'CREATE TABLE IF NOT EXISTS support_tickets (
                id VARCHAR(36) PRIMARY KEY,
                ticket_number VARCHAR(64) NULL,
                user_id VARCHAR(36) NOT NULL,
                subject VARCHAR(255) NOT NULL,
                category VARCHAR(64) NULL DEFAULT "general",
                priority ENUM("low", "medium", "high", "urgent") NOT NULL DEFAULT "medium",
                status ENUM("open", "pending", "in_progress", "waiting_customer", "resolved", "closed") NOT NULL DEFAULT "open",
                department VARCHAR(50) NOT NULL DEFAULT "General",
                assigned_to VARCHAR(100) NULL,
                order_id VARCHAR(64) NULL,
                description TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_st_user (user_id),
                INDEX idx_st_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'support_replies' => 'CREATE TABLE IF NOT EXISTS support_replies (
                id VARCHAR(36) PRIMARY KEY,
                ticket_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NOT NULL,
                is_staff TINYINT(1) NOT NULL DEFAULT 0,
                is_internal_note TINYINT(1) NOT NULL DEFAULT 0,
                message TEXT NOT NULL,
                attachment_url VARCHAR(500) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_sr_ticket (ticket_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'announcement_email_deliveries' => 'CREATE TABLE IF NOT EXISTS announcement_email_deliveries (
                id VARCHAR(36) PRIMARY KEY,
                announcement_id VARCHAR(64) NOT NULL,
                announcement_source VARCHAR(32) NOT NULL DEFAULT "announcement",
                user_id VARCHAR(36) NULL,
                recipient_email VARCHAR(191) NOT NULL,
                recipient_name VARCHAR(191) NULL,
                status ENUM("pending", "sent", "failed", "skipped") NOT NULL DEFAULT "pending",
                message_id VARCHAR(255) NULL,
                error_message TEXT NULL,
                attempts INT NOT NULL DEFAULT 1,
                sent_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_ann_email (announcement_id, recipient_email),
                INDEX idx_aed_ann_status (announcement_id, status),
                INDEX idx_aed_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'modification_requests' => 'CREATE TABLE IF NOT EXISTS modification_requests (
                id VARCHAR(36) PRIMARY KEY,
                request_number VARCHAR(64) NOT NULL UNIQUE,
                user_id VARCHAR(36) NOT NULL,
                identity_type ENUM("NIN", "BVN", "ADDITIONAL") NOT NULL,
                service_key VARCHAR(100) NOT NULL,
                service_name VARCHAR(191) NOT NULL,
                masked_identifier VARCHAR(40) NOT NULL,
                submitted_fields JSON NOT NULL,
                supporting_documents JSON NULL,
                document_review_checklist JSON NULL,
                enrollment_type VARCHAR(150) NULL,
                customer_price DECIMAL(15, 2) NOT NULL,
                provider_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                profit DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                is_refundable TINYINT(1) NOT NULL DEFAULT 1,
                provider_id VARCHAR(50) NOT NULL DEFAULT "2sureverify",
                endpoint VARCHAR(150) NOT NULL,
                payment_reference VARCHAR(120) NOT NULL UNIQUE,
                refund_reference VARCHAR(120) NULL UNIQUE,
                provider_refunded TINYINT(1) NULL,
                provider_refunded_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                idempotency_key VARCHAR(120) NULL,
                provider_reference VARCHAR(120) NULL,
                provider_transaction_id VARCHAR(120) NULL,
                provider_status VARCHAR(64) NULL,
                provider_remarks TEXT NULL,
                provider_response JSON NULL,
                admin_notes TEXT NULL,
                requested_corrections TEXT NULL,
                reviewed_by VARCHAR(100) NULL,
                reviewed_at DATETIME NULL,
                assigned_to VARCHAR(36) NULL,
                assigned_staff_name VARCHAR(150) NULL,
                assigned_at DATETIME NULL,
                estimated_completion_text VARCHAR(150) NULL,
                status ENUM("pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded") NOT NULL DEFAULT "pending",
                completed_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_mr_user_idemp (user_id, idempotency_key),
                INDEX idx_mr_user (user_id),
                INDEX idx_mr_type_status (identity_type, status),
                INDEX idx_mr_prov_ref (provider_reference),
                INDEX idx_mr_prov_tx (provider_transaction_id),
                INDEX idx_mr_assigned (assigned_to),
                INDEX idx_mr_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'modification_bvn_types' => 'CREATE TABLE IF NOT EXISTS modification_bvn_types (
                id VARCHAR(64) PRIMARY KEY,
                enrollment_type VARCHAR(150) NOT NULL UNIQUE,
                label VARCHAR(191) NOT NULL,
                wholesale_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                selling_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                provider_synced_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'enrolment_orders' => 'CREATE TABLE IF NOT EXISTS enrolment_orders (
                id VARCHAR(36) PRIMARY KEY,
                order_number VARCHAR(64) NOT NULL UNIQUE,
                user_id VARCHAR(36) NOT NULL,
                enrolment_type ENUM("NIN_ADULT", "NIN_CHILD", "NIN_ARRANGEMENT", "BVN_ENROLMENT", "BVN_ARRANGEMENT") NOT NULL DEFAULT "NIN_ADULT",
                identity_domain ENUM("NIN", "BVN") NOT NULL DEFAULT "NIN",
                service_key VARCHAR(100) NOT NULL,
                service_name VARCHAR(191) NOT NULL,
                applicant_name VARCHAR(191) NOT NULL,
                applicant_phone_masked VARCHAR(40) NULL,
                submitted_fields JSON NOT NULL,
                supporting_documents JSON NULL,
                document_review_checklist JSON NULL,
                customer_price DECIMAL(15, 2) NOT NULL,
                provider_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                profit DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                is_refundable TINYINT(1) NOT NULL DEFAULT 1,
                provider_id VARCHAR(50) NOT NULL DEFAULT "2sureverify",
                endpoint VARCHAR(150) NOT NULL,
                payment_reference VARCHAR(120) NOT NULL UNIQUE,
                refund_reference VARCHAR(120) NULL UNIQUE,
                provider_refunded TINYINT(1) NULL,
                provider_refunded_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                idempotency_key VARCHAR(120) NULL,
                provider_reference VARCHAR(120) NULL,
                provider_transaction_id VARCHAR(120) NULL,
                provider_status VARCHAR(64) NULL,
                provider_remarks TEXT NULL,
                provider_response JSON NULL,
                admin_notes TEXT NULL,
                requested_corrections TEXT NULL,
                reviewed_by VARCHAR(100) NULL,
                reviewed_at DATETIME NULL,
                assigned_to VARCHAR(36) NULL,
                assigned_staff_name VARCHAR(150) NULL,
                assigned_at DATETIME NULL,
                estimated_completion_text VARCHAR(150) NULL,
                status ENUM("pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded") NOT NULL DEFAULT "pending",
                completed_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_eo_user_idemp (user_id, idempotency_key),
                INDEX idx_eo_user (user_id),
                INDEX idx_eo_domain_status (identity_domain, status),
                INDEX idx_eo_prov_ref (provider_reference),
                INDEX idx_eo_prov_tx (provider_transaction_id),
                INDEX idx_eo_assigned (assigned_to),
                INDEX idx_eo_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'enrolment_sample_documents' => 'CREATE TABLE IF NOT EXISTS enrolment_sample_documents (
                id VARCHAR(36) PRIMARY KEY,
                service_key VARCHAR(100) NOT NULL,
                title VARCHAR(191) NOT NULL,
                description TEXT NULL,
                original_name VARCHAR(255) NOT NULL,
                stored_name VARCHAR(255) NOT NULL,
                mime_type VARCHAR(100) NOT NULL,
                file_size INT NOT NULL DEFAULT 0,
                file_path VARCHAR(500) NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_by VARCHAR(36) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_esd_skey (service_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'identity_result_documents' => 'CREATE TABLE IF NOT EXISTS identity_result_documents (
                id VARCHAR(36) PRIMARY KEY,
                domain ENUM("modification", "enrolment", "verification") NOT NULL,
                record_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NOT NULL,
                document_source ENUM("provider_base64", "provider_url", "provider_binary", "admin_uploaded") NOT NULL,
                is_provider_issued TINYINT(1) NOT NULL DEFAULT 1,
                original_name VARCHAR(255) NOT NULL,
                stored_name VARCHAR(255) NOT NULL,
                file_path VARCHAR(500) NOT NULL,
                mime_type VARCHAR(100) NOT NULL DEFAULT "application/pdf",
                file_size INT NOT NULL DEFAULT 0,
                sha256_hash VARCHAR(64) NOT NULL,
                provider_document_ref VARCHAR(150) NULL,
                provider_reference VARCHAR(150) NULL,
                tracking_id VARCHAR(150) NULL,
                uploaded_by VARCHAR(36) NULL,
                retrieval_status ENUM("ready", "pending", "failed", "unavailable") NOT NULL DEFAULT "ready",
                retrieval_error TEXT NULL,
                retrieved_at DATETIME NULL,
                version_number INT UNSIGNED NOT NULL DEFAULT 1,
                is_current TINYINT(1) NOT NULL DEFAULT 1,
                supersedes_document_id VARCHAR(36) NULL,
                verification_status ENUM("pending_verification", "verified", "rejected", "superseded", "provider_ready") NOT NULL DEFAULT "provider_ready",
                verified_by VARCHAR(36) NULL,
                verified_at DATETIME NULL,
                verification_notes TEXT NULL,
                release_status ENUM("locked", "released", "revoked") NOT NULL DEFAULT "locked",
                released_at DATETIME NULL,
                storage_root_key VARCHAR(40) NOT NULL DEFAULT "legacy_abs",
                relative_path VARCHAR(500) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_ird_domain_record (domain, record_id),
                INDEX idx_ird_user (user_id),
                INDEX idx_ird_sha256 (sha256_hash),
                INDEX idx_ird_tracking (tracking_id),
                INDEX idx_ird_domain_record_ver (domain, record_id, version_number),
                INDEX idx_ird_current_release (domain, record_id, is_current, release_status),
                INDEX idx_ird_supersedes (supersedes_document_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'verification_status_history' => 'CREATE TABLE IF NOT EXISTS verification_status_history (
                id VARCHAR(36) PRIMARY KEY,
                record_id VARCHAR(36) NOT NULL,
                previous_status VARCHAR(40) NULL,
                new_status VARCHAR(40) NOT NULL,
                actor_type ENUM("customer", "provider", "admin", "system") NOT NULL DEFAULT "system",
                actor_id VARCHAR(36) NULL,
                remarks TEXT NULL,
                is_customer_visible TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_vsh_record (record_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'manual_fulfilment_notes' => 'CREATE TABLE IF NOT EXISTS manual_fulfilment_notes (
                id VARCHAR(36) PRIMARY KEY,
                domain VARCHAR(40) NOT NULL,
                record_id VARCHAR(36) NOT NULL,
                reference_number VARCHAR(64) NULL,
                author_id VARCHAR(36) NOT NULL,
                author_name VARCHAR(191) NOT NULL,
                category ENUM("general", "document_review", "verification", "clarification", "escalation", "supervision") NOT NULL DEFAULT "general",
                content TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_mfn_domain_record (domain, record_id, created_at),
                INDEX idx_mfn_author (author_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'manual_fulfilment_assignment_history' => 'CREATE TABLE IF NOT EXISTS manual_fulfilment_assignment_history (
                id VARCHAR(36) PRIMARY KEY,
                domain VARCHAR(40) NOT NULL,
                record_id VARCHAR(36) NOT NULL,
                action ENUM("claimed", "assigned", "reassigned", "accepted", "declined", "released") NOT NULL,
                previous_assignee_id VARCHAR(36) NULL,
                new_assignee_id VARCHAR(36) NULL,
                new_assignee_name VARCHAR(191) NULL,
                actor_id VARCHAR(36) NOT NULL,
                actor_name VARCHAR(191) NOT NULL,
                reason TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_mfah_domain_record (domain, record_id, created_at),
                INDEX idx_mfah_assignee (new_assignee_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($tableDefinitions as $name => $sql) {
            try {
                $db->execute($sql);
                $applied[] = "table:{$name}";
            } catch (Throwable $e) {
                $errors[] = "table:{$name} => " . $e->getMessage();
            }
        }

        // Column checks via INFORMATION_SCHEMA
        $columnAlterations = [
            'users' => [
                'assigned_dashboard' => 'ADD COLUMN assigned_dashboard VARCHAR(32) NULL AFTER role',
                'kyc_level' => 'ADD COLUMN kyc_level INT NOT NULL DEFAULT 1',
                'phone_normalized' => 'ADD COLUMN phone_normalized VARCHAR(32) NULL',
                'token_version' => 'ADD COLUMN token_version INT NOT NULL DEFAULT 1',
                'assigned_permissions' => 'ADD COLUMN assigned_permissions TEXT NULL',
                'referred_by_user_id' => 'ADD COLUMN referred_by_user_id VARCHAR(36) NULL',
                'referral_source' => 'ADD COLUMN referral_source VARCHAR(64) NULL',
                'referral_campaign_code' => 'ADD COLUMN referral_campaign_code VARCHAR(64) NULL',
                'referral_bound_at' => 'ADD COLUMN referral_bound_at DATETIME NULL',
                'pin_failed_attempts' => 'ADD COLUMN pin_failed_attempts INT NOT NULL DEFAULT 0',
                'pin_locked_until' => 'ADD COLUMN pin_locked_until DATETIME NULL',
                'pin_set_at' => 'ADD COLUMN pin_set_at DATETIME NULL',
                'pin_updated_by_admin_at' => 'ADD COLUMN pin_updated_by_admin_at DATETIME NULL',
                'mfa_enabled' => 'ADD COLUMN mfa_enabled TINYINT(1) NOT NULL DEFAULT 0',
                'mfa_method' => 'ADD COLUMN mfa_method VARCHAR(24) NOT NULL DEFAULT "email_otp"',
                'last_login_at' => 'ADD COLUMN last_login_at DATETIME NULL',
                'last_login_ip' => 'ADD COLUMN last_login_ip VARCHAR(45) NULL',
                'must_change_password' => 'ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0',
                'password_reset_required_at' => 'ADD COLUMN password_reset_required_at DATETIME NULL',
                'password_reset_by' => 'ADD COLUMN password_reset_by VARCHAR(36) NULL',
                'password_last_changed_at' => 'ADD COLUMN password_last_changed_at DATETIME NULL',
            ],
            'user_profiles' => [
                'date_of_birth' => 'ADD COLUMN date_of_birth VARCHAR(32) NULL',
                'notification_preferences' => 'ADD COLUMN notification_preferences JSON NULL',
                'security_settings' => 'ADD COLUMN security_settings JSON NULL',
                'assigned_permissions' => 'ADD COLUMN assigned_permissions JSON NULL',
            ],
            'manual_funding_requests' => [
                'payment_reference' => 'ADD COLUMN payment_reference VARCHAR(120) NULL',
                'payment_date' => 'ADD COLUMN payment_date VARCHAR(32) NULL',
                'payment_method' => 'ADD COLUMN payment_method VARCHAR(64) NOT NULL DEFAULT "Bank Transfer"',
                'remarks' => 'ADD COLUMN remarks TEXT NULL',
                'proof_filename' => 'ADD COLUMN proof_filename VARCHAR(255) NULL',
                'admin_notes' => 'ADD COLUMN admin_notes TEXT NULL',
                'reviewed_by' => 'ADD COLUMN reviewed_by VARCHAR(100) NULL',
                'reviewed_at' => 'ADD COLUMN reviewed_at DATETIME NULL',
            ],
            'kyc_submissions' => [
                'target_level' => 'ADD COLUMN target_level INT NOT NULL DEFAULT 2',
                'verification_method' => 'ADD COLUMN verification_method VARCHAR(50) DEFAULT "nin"',
                'verification_reference' => 'ADD COLUMN verification_reference VARCHAR(120) NULL',
                'full_legal_name' => 'ADD COLUMN full_legal_name VARCHAR(191) NULL',
                'date_of_birth' => 'ADD COLUMN date_of_birth VARCHAR(32) NULL',
                'phone_number' => 'ADD COLUMN phone_number VARCHAR(32) NULL',
                'email' => 'ADD COLUMN email VARCHAR(191) NULL',
                'residential_address' => 'ADD COLUMN residential_address TEXT NULL',
                'state' => 'ADD COLUMN state VARCHAR(64) NULL',
                'lga' => 'ADD COLUMN lga VARCHAR(64) NULL',
                'nin' => 'ADD COLUMN nin VARCHAR(20) NULL',
                'bvn' => 'ADD COLUMN bvn VARCHAR(20) NULL',
                'id_document_url' => 'ADD COLUMN id_document_url TEXT NULL',
                'selfie_url' => 'ADD COLUMN selfie_url TEXT NULL',
                'proof_of_address_url' => 'ADD COLUMN proof_of_address_url TEXT NULL',
                'consent_obtained' => 'ADD COLUMN consent_obtained TINYINT(1) DEFAULT 0',
                'consent_timestamp' => 'ADD COLUMN consent_timestamp DATETIME NULL',
                'automated_verification_result' => 'ADD COLUMN automated_verification_result JSON NULL',
                'rejection_reason' => 'ADD COLUMN rejection_reason TEXT NULL',
                'additional_info_requested' => 'ADD COLUMN additional_info_requested TEXT NULL',
                'reviewer_name' => 'ADD COLUMN reviewer_name VARCHAR(191) NULL',
                'review_history' => 'ADD COLUMN review_history JSON NULL',
                'submitted_at' => 'ADD COLUMN submitted_at DATETIME NULL',
                'doc_url' => 'ADD COLUMN doc_url TEXT NULL',
                'review_notes' => 'ADD COLUMN review_notes TEXT NULL',
                'reviewed_by' => 'ADD COLUMN reviewed_by VARCHAR(100) NULL',
                'reviewed_at' => 'ADD COLUMN reviewed_at DATETIME NULL',
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
                'payment_reference' => 'ADD COLUMN payment_reference VARCHAR(120) NULL',
            ],
            'service_security_rules' => [
                'service_name' => 'ADD COLUMN service_name VARCHAR(191) NULL',
                'requires_pin' => 'ADD COLUMN requires_pin TINYINT(1) NULL',
                'min_kyc_level' => 'ADD COLUMN min_kyc_level INT NULL',
                'daily_limit' => 'ADD COLUMN daily_limit DECIMAL(16, 2) NULL',
                'description' => 'ADD COLUMN description TEXT NULL',
                'updated_by' => 'ADD COLUMN updated_by VARCHAR(191) NULL',
                'updated_at' => 'ADD COLUMN updated_at DATETIME NULL',
            ],
            'support_tickets' => [
                'ticket_number' => 'ADD COLUMN ticket_number VARCHAR(64) NULL',
                'category' => 'ADD COLUMN category VARCHAR(64) NULL',
                'assigned_to' => 'ADD COLUMN assigned_to VARCHAR(100) NULL',
                'order_id' => 'ADD COLUMN order_id VARCHAR(64) NULL',
                'description' => 'ADD COLUMN description TEXT NULL',
            ],
            'support_replies' => [
                'is_internal_note' => 'ADD COLUMN is_internal_note TINYINT(1) NOT NULL DEFAULT 0',
            ],
            'telecom_plans' => [
                'updated_at' => 'ADD COLUMN updated_at DATETIME NULL',
            ],
            'website_branding' => [
                'short_brand_name' => 'ADD COLUMN short_brand_name VARCHAR(100) NULL DEFAULT "HAMBAKTECH"',
                'business_reg_number' => 'ADD COLUMN business_reg_number VARCHAR(100) NULL DEFAULT "BN 9284726"',
                'founded_year' => 'ADD COLUMN founded_year VARCHAR(20) NULL DEFAULT "2024"',
                'business_phone' => 'ADD COLUMN business_phone VARCHAR(50) NULL DEFAULT "08147837664"',
                'info_email' => 'ADD COLUMN info_email VARCHAR(191) NULL DEFAULT "info@hambaktech.com.ng"',
            ],
            'academy_courses' => [
                'category' => 'ADD COLUMN category VARCHAR(100) NULL DEFAULT "Digital Skills"',
                'curriculum_outline' => 'ADD COLUMN curriculum_outline TEXT NULL',
                'is_available' => 'ADD COLUMN is_available TINYINT(1) NOT NULL DEFAULT 1',
                'admission_start_date' => 'ADD COLUMN admission_start_date DATE NULL',
                'admission_end_date' => 'ADD COLUMN admission_end_date DATE NULL',
                'display_order' => 'ADD COLUMN display_order INT NOT NULL DEFAULT 1',
            ],
            'announcements' => [
                'target_audience' => 'ADD COLUMN target_audience VARCHAR(64) NOT NULL DEFAULT "all_customers"',
                'target_user_id' => 'ADD COLUMN target_user_id VARCHAR(36) NULL',
            ],
            'slip_templates' => [
                'slip_code' => 'ADD COLUMN slip_code VARCHAR(64) NULL',
                'price' => 'ADD COLUMN price DECIMAL(15, 2) NULL',
                'is_recommended' => 'ADD COLUMN is_recommended TINYINT(1) NOT NULL DEFAULT 0',
                'watermark_text' => 'ADD COLUMN watermark_text VARCHAR(100) DEFAULT "SAMPLE SPECIMEN"',
            ],
            'verification_records' => [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
                'fulfilment_mode' => 'ADD COLUMN fulfilment_mode VARCHAR(32) NULL',
                'internal_fulfilment_cost' => 'ADD COLUMN internal_fulfilment_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00',
                'routing_snapshot' => 'ADD COLUMN routing_snapshot JSON NULL',
                'sla_due_at' => 'ADD COLUMN sla_due_at DATETIME NULL',
                'routing_legacy_review' => 'ADD COLUMN routing_legacy_review TINYINT(1) NOT NULL DEFAULT 0',
                'claimed_by' => 'ADD COLUMN claimed_by VARCHAR(36) NULL',
                'claimed_at' => 'ADD COLUMN claimed_at DATETIME NULL',
                'awaiting_admin_review' => 'ADD COLUMN awaiting_admin_review TINYINT(1) NOT NULL DEFAULT 0',
                'completion_approved_by' => 'ADD COLUMN completion_approved_by VARCHAR(36) NULL',
                'completion_approved_at' => 'ADD COLUMN completion_approved_at DATETIME NULL',
                'admin_notes' => 'ADD COLUMN admin_notes TEXT NULL',
                'requested_corrections' => 'ADD COLUMN requested_corrections TEXT NULL',
                'additional_info_history' => 'ADD COLUMN additional_info_history JSON NULL',
                'document_review_checklist' => 'ADD COLUMN document_review_checklist JSON NULL',
                'result_document_id' => 'ADD COLUMN result_document_id VARCHAR(36) NULL',
                'result_source' => 'ADD COLUMN result_source VARCHAR(32) NULL',
                'provider_tracking_id' => 'ADD COLUMN provider_tracking_id VARCHAR(150) NULL',
                'result_payload' => 'ADD COLUMN result_payload JSON NULL',
                'result_retrieval_status' => 'ADD COLUMN result_retrieval_status VARCHAR(32) NULL',
                'result_retrieval_error' => 'ADD COLUMN result_retrieval_error TEXT NULL',
                'result_retrieved_at' => 'ADD COLUMN result_retrieved_at DATETIME NULL',
                'provider_reference' => 'ADD COLUMN provider_reference VARCHAR(120) NULL',
                'provider_transaction_id' => 'ADD COLUMN provider_transaction_id VARCHAR(120) NULL',
                'provider_status' => 'ADD COLUMN provider_status VARCHAR(64) NULL',
                'provider_remarks' => 'ADD COLUMN provider_remarks TEXT NULL',
                'refund_reference' => 'ADD COLUMN refund_reference VARCHAR(120) NULL',
                'dispatch_locked_at' => 'ADD COLUMN dispatch_locked_at DATETIME NULL',
                'dispatch_attempts' => 'ADD COLUMN dispatch_attempts INT NOT NULL DEFAULT 0',
                'last_dispatch_error' => 'ADD COLUMN last_dispatch_error TEXT NULL',
                'assigned_by' => 'ADD COLUMN assigned_by VARCHAR(36) NULL',
                'assigned_to' => 'ADD COLUMN assigned_to VARCHAR(36) NULL',
                'assigned_staff_name' => 'ADD COLUMN assigned_staff_name VARCHAR(150) NULL',
                'assigned_at' => 'ADD COLUMN assigned_at DATETIME NULL',
                'assignment_accepted_at' => 'ADD COLUMN assignment_accepted_at DATETIME NULL',
                'reviewed_by' => 'ADD COLUMN reviewed_by VARCHAR(100) NULL',
                'reviewed_at' => 'ADD COLUMN reviewed_at DATETIME NULL',
                'refunded_at' => 'ADD COLUMN refunded_at DATETIME NULL',
                'supporting_documents' => 'ADD COLUMN supporting_documents JSON NULL',
                'result_verified_by' => 'ADD COLUMN result_verified_by VARCHAR(36) NULL',
                'result_verified_at' => 'ADD COLUMN result_verified_at DATETIME NULL',
                'result_verification_status' => 'ADD COLUMN result_verification_status ENUM("none", "pending_verification", "verified", "rejected") NOT NULL DEFAULT "none"',
                'result_verification_notes' => 'ADD COLUMN result_verification_notes TEXT NULL',
                'clarification_deadline' => 'ADD COLUMN clarification_deadline DATETIME NULL',
                'cancelled_at' => 'ADD COLUMN cancelled_at DATETIME NULL',
                'cancelled_by' => 'ADD COLUMN cancelled_by VARCHAR(36) NULL',
                'cancellation_reason' => 'ADD COLUMN cancellation_reason TEXT NULL',
                'completed_at' => 'ADD COLUMN completed_at DATETIME NULL',
                'provider_response' => 'ADD COLUMN provider_response JSON NULL',
                'normalized_status' => 'ADD COLUMN normalized_status VARCHAR(32) NULL',
                'updated_at' => 'ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP',
            ],
            'service_catalogue' => [
                'processing_type' => 'ADD COLUMN processing_type ENUM("instant", "manual") NOT NULL DEFAULT "instant"',
                'manual_label' => 'ADD COLUMN manual_label VARCHAR(80) NULL DEFAULT "Manual Processing"',
                'estimated_turnaround' => 'ADD COLUMN estimated_turnaround VARCHAR(150) NULL',
                'required_documents' => 'ADD COLUMN required_documents JSON NULL',
                'form_schema' => 'ADD COLUMN form_schema JSON NULL',
                'supported_notes' => 'ADD COLUMN supported_notes TEXT NULL',
                'is_refundable' => 'ADD COLUMN is_refundable TINYINT(1) NOT NULL DEFAULT 1',
                'fulfilment_mode' => 'ADD COLUMN fulfilment_mode ENUM("provider_instant", "provider_async", "internal_manual") NOT NULL DEFAULT "provider_instant"',
                'internal_fulfilment_cost' => 'ADD COLUMN internal_fulfilment_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00',
                'sla_hours' => 'ADD COLUMN sla_hours INT NULL',
                'internal_manual_eligible' => 'ADD COLUMN internal_manual_eligible TINYINT(1) NOT NULL DEFAULT 0',
                'provider_schema_verified' => 'ADD COLUMN provider_schema_verified TINYINT(1) NOT NULL DEFAULT 0',
                'eligibility_notes' => 'ADD COLUMN eligibility_notes TEXT NULL',
                'routing_initialized_at' => 'ADD COLUMN routing_initialized_at DATETIME NULL',
                'routing_updated_at' => 'ADD COLUMN routing_updated_at DATETIME NULL',
                'routing_updated_by' => 'ADD COLUMN routing_updated_by VARCHAR(36) NULL',
            ],
            'modification_requests' => [
                'enrollment_type' => 'ADD COLUMN enrollment_type VARCHAR(150) NULL',
                'profit' => 'ADD COLUMN profit DECIMAL(15, 2) NOT NULL DEFAULT 0.00',
                'endpoint' => 'ADD COLUMN endpoint VARCHAR(150) NOT NULL DEFAULT ""',
                'refund_reference' => 'ADD COLUMN refund_reference VARCHAR(120) NULL',
                'refunded_at' => 'ADD COLUMN refunded_at DATETIME NULL',
                'provider_response' => 'ADD COLUMN provider_response JSON NULL',
                'result_document_id' => 'ADD COLUMN result_document_id VARCHAR(36) NULL',
                'result_source' => 'ADD COLUMN result_source VARCHAR(32) NULL',
                'provider_tracking_id' => 'ADD COLUMN provider_tracking_id VARCHAR(150) NULL',
                'result_payload' => 'ADD COLUMN result_payload JSON NULL',
                'result_retrieval_status' => 'ADD COLUMN result_retrieval_status VARCHAR(32) NULL',
                'result_retrieval_error' => 'ADD COLUMN result_retrieval_error TEXT NULL',
                'result_retrieved_at' => 'ADD COLUMN result_retrieved_at DATETIME NULL',
                'additional_info_history' => 'ADD COLUMN additional_info_history JSON NULL',
                'reviewed_by' => 'ADD COLUMN reviewed_by VARCHAR(100) NULL',
                'reviewed_at' => 'ADD COLUMN reviewed_at DATETIME NULL',
                'assigned_by' => 'ADD COLUMN assigned_by VARCHAR(36) NULL',
                'assigned_to' => 'ADD COLUMN assigned_to VARCHAR(36) NULL',
                'assigned_staff_name' => 'ADD COLUMN assigned_staff_name VARCHAR(150) NULL',
                'assigned_at' => 'ADD COLUMN assigned_at DATETIME NULL',
                'assignment_accepted_at' => 'ADD COLUMN assignment_accepted_at DATETIME NULL',
                'result_verified_by' => 'ADD COLUMN result_verified_by VARCHAR(36) NULL',
                'result_verified_at' => 'ADD COLUMN result_verified_at DATETIME NULL',
                'result_verification_status' => 'ADD COLUMN result_verification_status ENUM("none", "pending_verification", "verified", "rejected") NOT NULL DEFAULT "none"',
                'result_verification_notes' => 'ADD COLUMN result_verification_notes TEXT NULL',
                'clarification_deadline' => 'ADD COLUMN clarification_deadline DATETIME NULL',
                'cancelled_at' => 'ADD COLUMN cancelled_at DATETIME NULL',
                'cancelled_by' => 'ADD COLUMN cancelled_by VARCHAR(36) NULL',
                'cancellation_reason' => 'ADD COLUMN cancellation_reason TEXT NULL',
                'estimated_completion_text' => 'ADD COLUMN estimated_completion_text VARCHAR(150) NULL',
            ],
            'enrolment_orders' => [
                'result_document_id' => 'ADD COLUMN result_document_id VARCHAR(36) NULL',
                'result_source' => 'ADD COLUMN result_source VARCHAR(32) NULL',
                'provider_tracking_id' => 'ADD COLUMN provider_tracking_id VARCHAR(150) NULL',
                'result_payload' => 'ADD COLUMN result_payload JSON NULL',
                'result_retrieval_status' => 'ADD COLUMN result_retrieval_status VARCHAR(32) NULL',
                'result_retrieval_error' => 'ADD COLUMN result_retrieval_error TEXT NULL',
                'result_retrieved_at' => 'ADD COLUMN result_retrieved_at DATETIME NULL',
                'assigned_by' => 'ADD COLUMN assigned_by VARCHAR(36) NULL',
                'assignment_accepted_at' => 'ADD COLUMN assignment_accepted_at DATETIME NULL',
                'result_verified_by' => 'ADD COLUMN result_verified_by VARCHAR(36) NULL',
                'result_verified_at' => 'ADD COLUMN result_verified_at DATETIME NULL',
                'result_verification_status' => 'ADD COLUMN result_verification_status ENUM("none", "pending_verification", "verified", "rejected") NOT NULL DEFAULT "none"',
                'result_verification_notes' => 'ADD COLUMN result_verification_notes TEXT NULL',
                'clarification_deadline' => 'ADD COLUMN clarification_deadline DATETIME NULL',
                'cancelled_at' => 'ADD COLUMN cancelled_at DATETIME NULL',
                'cancelled_by' => 'ADD COLUMN cancelled_by VARCHAR(36) NULL',
                'cancellation_reason' => 'ADD COLUMN cancellation_reason TEXT NULL',
            ],
            'customer_virtual_accounts' => [
                'paystack_customer_code' => 'ADD COLUMN paystack_customer_code VARCHAR(100) NULL AFTER provider',
                'dedicated_account_id' => 'ADD COLUMN dedicated_account_id BIGINT NULL AFTER paystack_customer_code',
                'bank_id' => 'ADD COLUMN bank_id INT NULL AFTER bank_name',
                'bank_slug' => 'ADD COLUMN bank_slug VARCHAR(80) NULL AFTER bank_id',
                'account_name' => 'ADD COLUMN account_name VARCHAR(191) NULL AFTER account_number',
                'currency' => 'ADD COLUMN currency VARCHAR(10) NOT NULL DEFAULT "NGN" AFTER bank_slug',
                'kyc_validation_status' => 'ADD COLUMN kyc_validation_status ENUM("unverified", "pending", "verified", "failed") NOT NULL DEFAULT "unverified" AFTER account_status',
                'assignment_status' => 'ADD COLUMN assignment_status ENUM("not_requested", "pending", "assigned", "failed", "deactivated") NOT NULL DEFAULT "not_requested" AFTER kyc_validation_status',
                'failure_reason' => 'ADD COLUMN failure_reason TEXT NULL AFTER assignment_status',
                'total_inflow' => 'ADD COLUMN total_inflow DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER failure_reason',
                'last_funding_at' => 'ADD COLUMN last_funding_at DATETIME NULL AFTER total_inflow',
                'raw_assignment_payload' => 'ADD COLUMN raw_assignment_payload JSON NULL AFTER last_funding_at',
                'updated_at' => 'ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at',
            ],
        ];

        foreach ($columnAlterations as $table => $cols) {
            foreach ($cols as $col => $alterClause) {
                try {
                    $exists = $db->fetchOne(
                        'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND COLUMN_NAME = :col',
                        ['tbl' => $table, 'col' => $col]
                    );
                    if (!$exists) {
                        $db->execute("ALTER TABLE `{$table}` {$alterClause}");
                        $applied[] = "col:{$table}.{$col}";
                    }
                } catch (Throwable $e) {
                    $errors[] = "col:{$table}.{$col} => " . $e->getMessage();
                }
            }
        }

        // Enum updates
        $enumUpdates = [
            'users.role' => 'ALTER TABLE users MODIFY COLUMN role VARCHAR(32) NOT NULL DEFAULT "customer"',
            'kyc_submissions.status' => 'ALTER TABLE kyc_submissions MODIFY COLUMN status ENUM("pending", "verified", "approved", "rejected", "info_requested") NOT NULL DEFAULT "pending"',
            'support_tickets.status' => 'ALTER TABLE support_tickets MODIFY COLUMN status ENUM("open", "pending", "in_progress", "waiting_customer", "resolved", "closed") NOT NULL DEFAULT "open"',
            'providers.last_ping_status' => 'ALTER TABLE providers MODIFY COLUMN last_ping_status ENUM("operational", "error", "untested", "unconfigured") NOT NULL DEFAULT "untested"',
            'academy_courses.price' => 'ALTER TABLE academy_courses MODIFY COLUMN price DECIMAL(15, 2) NULL DEFAULT NULL',
            'notifications.type' => 'ALTER TABLE notifications MODIFY COLUMN type ENUM("info", "success", "warning", "alert", "security") NOT NULL DEFAULT "info"',
            'verification_records.status' => 'ALTER TABLE verification_records MODIFY COLUMN status VARCHAR(32) NOT NULL DEFAULT "pending"',
            'modification_requests.status' => 'ALTER TABLE modification_requests MODIFY COLUMN status ENUM("pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded", "cancelled") NOT NULL DEFAULT "pending"',
            'enrolment_orders.status' => 'ALTER TABLE enrolment_orders MODIFY COLUMN status ENUM("pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded", "cancelled") NOT NULL DEFAULT "pending"',
        ];
        foreach ($enumUpdates as $key => $sql) {
            try {
                $db->execute($sql);
                $applied[] = "enum:{$key}";
            } catch (Throwable $e) {
                $errors[] = "enum:{$key} => " . $e->getMessage();
            }
        }

        // Backfill users.kyc_level from tier where needed
        try {
            $db->execute('UPDATE users SET kyc_level = tier WHERE kyc_level = 1 AND tier > 1');
        } catch (Throwable $e) {
            $errors[] = 'backfill:kyc_level => ' . $e->getMessage();
        }

        // Internal manual fulfilment must never exist as an external API mapping row
        try {
            $db->execute('DELETE FROM provider_service_mappings WHERE LOWER(COALESCE(provider_id, "")) IN ("hambak_manual", "internal_manual")');
        } catch (Throwable) {
        }

        // Ensure standard providers exist in providers table (without writing fake keys)
        $twoSureUrl = rtrim((string)preg_replace('#/api/v1/?$#i', '', (string)(getenv('TWOSUREVERIFY_BASE_URL') ?: 'https://2sureverify.com')), '/');
        $providers = [
            ['2sureverify', '2SureVerify Identity API', 'identity', $twoSureUrl ?: 'https://2sureverify.com', 1, 1],
            ['veripine', 'Veripine Identity API', 'identity', getenv('VERIPINE_BASE_URL') ?: 'https://veripine.com/api', 1, 0],
            ['thegreendome', 'TheGreenDome Gateway', 'identity', getenv('THEGREENDOME_BASE_URL') ?: 'https://thegreendome.com.ng/api', 1, 0],
            ['ulamadata', 'UlamaData VTU Gateway', 'telecom', getenv('ULAMADATA_BASE_URL') ?: 'https://www.ulamadata.ng', 1, 1],
            ['vtpass', 'VTpass Enterprise VTU', 'telecom', getenv('VTPASS_API_BASE_URL') ?: (getenv('VTPASS_BASE_URL') ?: ((getenv('VTPASS_ENV') === 'sandbox') ? 'https://sandbox.vtpass.com/api' : 'https://api-service.vtpass.com/api')), 1, 0],
            ['paystack', 'Paystack Checkout', 'payment', 'https://api.paystack.co', 1, 1],
            ['flutterwave', 'Flutterwave Gateway', 'payment', 'https://api.flutterwave.com/v3', 1, 0],
        ];
        foreach ($providers as $p) {
            try {
                $db->execute(
                    'INSERT IGNORE INTO providers (id, name, provider_type, base_url, is_active, is_default, timeout_seconds, last_ping_status)
                     VALUES (?, ?, ?, ?, ?, ?, 30, "untested")',
                    $p
                );
            } catch (Throwable $e) {
                $errors[] = "provider:{$p[0]} => " . $e->getMessage();
            }
        }
        self::syncTheGreenDomeMappings($db);

        // Seed core roles, categories, verification catalogue, utilities, and baseline settings if missing (idempotent)
        try {
            $db->execute(
                'INSERT IGNORE INTO roles (id, name, slug, description) VALUES
                 ("rol_superadmin", "Super Administrator", "superadmin", "Global system authority with unrestricted access"),
                 ("rol_admin", "Administrator", "admin", "Management authority over services, customers, and transactions"),
                 ("rol_manager", "Operations Manager", "manager", "Operations management console across customers, wallets, KYC, and reports"),
                 ("rol_staff", "Internal Staff", "staff", "Operational staff console access with scoped permissions"),
                 ("rol_support", "Support Specialist", "support", "Customer Support Centre and KYC desk specialist"),
                 ("rol_agent", "Commercial Agent / Reseller", "agent", "High-volume VTU, identity, and reseller portal workspace"),
                 ("rol_student", "Academy Student", "student", "HAMBAKTECH Digital Training Academy student portal workspace"),
                 ("rol_customer", "Customer", "customer", "Standard portal customer with digital wallet and identity access")'
            );
            $db->execute(
                'INSERT IGNORE INTO service_categories (id, code, name, icon, display_order, is_active) VALUES
                 ("cat_nin", "nin_verification", "NIN Verification", "ShieldCheck", 1, 1),
                 ("cat_bvn", "bvn_verification", "BVN Verification", "CreditCard", 2, 1),
                 ("cat_mod", "nin_modification", "NIN Modification", "Edit3", 3, 1),
                 ("cat_bvn_mod", "bvn_modification", "BVN Modification", "UserCog", 4, 1),
                 ("cat_prs", "personalisation", "Personalisation", "UserCheck", 5, 1),
                 ("cat_enr", "enrolment", "Enrolment", "FilePlus", 6, 1),
                 ("cat_add", "additional_services", "Additional Services", "Layers", 7, 1)'
            );
            $db->execute(
                'INSERT IGNORE INTO service_catalogue (id, category_id, service_key, name, description, provider_id, endpoint, wholesale_cost, selling_price, required_fields, slip_type_supported, is_active) VALUES
                 ("srv_nin_v1", "cat_nin", "nin_v1", "NIN Verification (V1 Standard)", "Direct NIMC lookup with slip style selection (ninBasic, ninStandard, ninPremium, ninVnin, ninSpecial).", "2sureverify", "/api/v1/nin_v1.php", 85.00, 200.00, "[\"nin\", \"slip_type\"]", 1, 1),
                 ("srv_nin_v2", "cat_nin", "nin_v2", "NIN Verification (V2 Multi-Tier)", "Multi-tier NIN verification with tier selection (basic, standard, premium, regular, vnin, vip).", "2sureverify", "/api/v1/nin_v2.php", 95.00, 220.00, "[\"nin\", \"tier\"]", 0, 1),
                 ("srv_nin_v3", "cat_nin", "nin_v3", "NIN Verification (V3 5-Version Selector)", "5 independent upstream verification versions with custom slip styling.", "2sureverify", "/api/v1/nin_v3.php", 97.00, 250.00, "[\"nin\", \"tier\", \"slip_type\"]", 1, 1),
                 ("srv_phone_v1", "cat_nin", "phone_v1", "Phone Verification (V1)", "Locate linked NIN record using registered Nigerian SIM card.", "2sureverify", "/api/v1/phone_v1.php", 85.00, 200.00, "[\"phone\", \"slip_type\"]", 1, 1),
                 ("srv_phone_v2", "cat_nin", "phone_v2", "Phone Verification (V2 Multi-Tier)", "Phone to NIN matching across basic, standard, premium and VIP tiers.", "2sureverify", "/api/v1/phone_v2.php", 95.00, 220.00, "[\"phone\", \"tier\"]", 0, 1),
                 ("srv_phone_v3", "cat_nin", "phone_v3", "Phone Verification (V3 5-Version)", "5-version phone to NIN resolution with slip generation.", "2sureverify", "/api/v1/phone_v3.php", 102.00, 250.00, "[\"phone\", \"tier\", \"slip_type\"]", 1, 1),
                 ("srv_demo_v1", "cat_nin", "demo_v1", "Demographic Verification (V1)", "Search and confirm NIN matching name, birth date, and gender.", "2sureverify", "/api/v1/demo_v1.php", 90.00, 200.00, "[\"firstname\", \"lastname\", \"dob\", \"gender\", \"slip_type\"]", 1, 1),
                 ("srv_demo_v2", "cat_nin", "demo_v2", "Demographic Verification (V2)", "Multi-tier demographic match search.", "2sureverify", "/api/v1/demo_v2.php", 95.00, 220.00, "[\"firstname\", \"lastname\", \"dob\", \"gender\", \"tier\"]", 0, 1),
                 ("srv_demo_v3", "cat_nin", "demo_v3", "Demographic Verification (V3)", "Extended demographic matching with slip generation.", "2sureverify", "/api/v1/demo_v3.php", 97.00, 250.00, "[\"firstname\", \"lastname\", \"dob\", \"gender\", \"tier\", \"slip_type\"]", 1, 1),
                 ("srv_vnin", "cat_nin", "vnin_verification", "Virtual NIN (VNIN) Verification", "Verify enterprise 16-character virtual NIN or generate verifiable record.", "2sureverify", "/api/v1/nin_v2.php", 95.00, 200.00, "[\"nin\"]", 0, 1),
                 ("srv_bvn_v1", "cat_bvn", "bvn_v1", "BVN Verification (V1 Standard)", "Bank Verification Number validation with slip choice (bvnBasic, bvnAdvanced, plasticBvn).", "2sureverify", "/api/v1/bvn_v1.php", 85.00, 250.00, "[\"bvn\", \"slip_type\"]", 1, 1),
                 ("srv_bvn_v2", "cat_bvn", "bvn_v2", "BVN Verification (V2)", "Standard Central Bank of Nigeria BVN biometric record check.", "2sureverify", "/api/v1/bvn_v2.php", 85.00, 250.00, "[\"bvn\"]", 0, 1),
                 ("srv_bvn_v3", "cat_bvn", "bvn_v3", "BVN Verification (V3 Multi-Version)", "5-version BVN biometric query with document printing.", "2sureverify", "/api/v1/bvn_v3.php", 85.00, 250.00, "[\"bvn\", \"tier\", \"slip_type\"]", 1, 1),
                 ("srv_bvn_ret", "cat_bvn", "bvn_retrieval", "BVN Retrieval by Phone", "Retrieve 11-digit BVN using phone number and registered names.", "2sureverify", "/api/v1/bvn_retrieval.php", 700.00, 1200.00, "[\"first_name\", \"last_name\", \"phone\", \"slip_type\"]", 1, 1)'
            );
            $planCount = (int)($db->fetchOne('SELECT COUNT(*) as cnt FROM telecom_plans')['cnt'] ?? 0);
            if ($planCount === 0) {
                $db->execute(
                    'INSERT IGNORE INTO telecom_plans (id, provider_plan_id, network, name, size, plan_type, validity, wholesale_cost, price, is_active, provider_id) VALUES
                     ("plan_mtn_500mb", "101", "MTN", "MTN SME 500MB", "500MB", "SME", "30 Days", 135.00, 160.00, 1, "ulamadata"),
                     ("plan_mtn_1gb", "102", "MTN", "MTN SME 1GB", "1GB", "SME", "30 Days", 270.00, 310.00, 1, "ulamadata"),
                     ("plan_mtn_2gb", "103", "MTN", "MTN SME 2GB", "2GB", "SME", "30 Days", 540.00, 620.00, 1, "ulamadata"),
                     ("plan_mtn_3gb", "104", "MTN", "MTN SME 3GB", "3GB", "SME", "30 Days", 810.00, 930.00, 1, "ulamadata"),
                     ("plan_mtn_5gb", "105", "MTN", "MTN SME 5GB", "5GB", "SME", "30 Days", 1350.00, 1550.00, 1, "ulamadata"),
                     ("plan_mtn_10gb", "106", "MTN", "MTN SME 10GB", "10GB", "SME", "30 Days", 2700.00, 3100.00, 1, "ulamadata"),
                     ("plan_air_1gb", "201", "AIRTEL", "Airtel Corporate 1GB", "1GB", "Corporate", "30 Days", 290.00, 340.00, 1, "ulamadata"),
                     ("plan_air_2gb", "202", "AIRTEL", "Airtel Corporate 2GB", "2GB", "Corporate", "30 Days", 580.00, 680.00, 1, "ulamadata"),
                     ("plan_air_5gb", "203", "AIRTEL", "Airtel Corporate 5GB", "5GB", "Corporate", "30 Days", 1450.00, 1700.00, 1, "ulamadata"),
                     ("plan_glo_1gb", "301", "GLO", "Glo Corporate 1GB", "1GB", "Corporate", "30 Days", 260.00, 300.00, 1, "ulamadata"),
                     ("plan_glo_2gb", "302", "GLO", "Glo Corporate 2GB", "2GB", "Corporate", "30 Days", 520.00, 600.00, 1, "ulamadata"),
                     ("plan_glo_5gb", "303", "GLO", "Glo Corporate 5GB", "5GB", "Corporate", "30 Days", 1300.00, 1500.00, 1, "ulamadata"),
                     ("plan_9mob_1gb", "401", "9MOBILE", "9mobile SME 1GB", "1GB", "SME", "30 Days", 250.00, 290.00, 1, "ulamadata"),
                     ("plan_9mob_2gb", "402", "9MOBILE", "9mobile SME 2GB", "2GB", "SME", "30 Days", 500.00, 580.00, 1, "ulamadata")'
                );
            }
            $db->execute(
                'INSERT IGNORE INTO electricity_discos (id, name, code, minimum_amount, is_active) VALUES
                 ("disc_ikj", "Ikeja Electric (IKEDC)", "ikeja-electric", 500.00, 1),
                 ("disc_ekd", "Eko Electric (EKEDC)", "eko-electric", 500.00, 1),
                 ("disc_abj", "Abuja Electric (AEDC)", "abuja-electric", 500.00, 1),
                 ("disc_kan", "Kano Electric (KEDCO)", "kano-electric", 500.00, 1),
                 ("disc_por", "Port Harcourt Electric (PHED)", "portharcourt-electric", 500.00, 1),
                 ("disc_iba", "Ibadan Electric (IBEDC)", "ibadan-electric", 500.00, 1)'
            );
            $db->execute(
                'INSERT IGNORE INTO cable_packages (id, provider, name, code, channels, wholesale_cost, price, is_active) VALUES
                 ("cab_dstv_jin", "dstv", "DStv Yanga", "dstv-yanga", 85, 4100.00, 4200.00, 1),
                 ("cab_dstv_cnf", "dstv", "DStv Confam", "dstv-confam", 105, 7300.00, 7400.00, 1),
                 ("cab_dstv_cpt", "dstv", "DStv Compact", "dstv-compact", 130, 12400.00, 12500.00, 1),
                 ("cab_gotv_sml", "gotv", "GOtv Smallie", "gotv-smallie", 35, 1200.00, 1300.00, 1),
                 ("cab_gotv_jin", "gotv", "GOtv Jinja", "gotv-jinja", 45, 2600.00, 2700.00, 1),
                 ("cab_gotv_jli", "gotv", "GOtv Jolli", "gotv-jolli", 65, 3850.00, 3950.00, 1),
                 ("cab_gotv_max", "gotv", "GOtv Max", "gotv-max", 75, 5600.00, 5700.00, 1),
                 ("cab_star_nov", "startimes", "StarTimes Nova", "startimes-nova", 40, 1400.00, 1500.00, 1),
                 ("cab_star_bas", "startimes", "StarTimes Basic", "startimes-basic", 60, 2500.00, 2600.00, 1),
                 ("cab_star_cls", "startimes", "StarTimes Classic", "startimes-classic", 80, 3700.00, 3800.00, 1)'
            );
            $db->execute(
                'INSERT IGNORE INTO exam_packages (id, exam_name, name, description, wholesale_cost, price, is_active) VALUES
                 ("exm_waec", "WAEC", "WAEC Result Checker PIN", "Direct e-PIN scratch card for checking WASSCE results.", 3300.00, 3600.00, 1),
                 ("exm_neco", "NECO", "NECO Result Checker Token", "Official NECO token for SSCE results validation.", 1150.00, 1300.00, 1),
                 ("exm_jamb", "JAMB", "JAMB UTME Registration Profile Code", "E-facility profile code and exam registration PIN.", 4500.00, 4800.00, 1),
                 ("exm_nabteb", "NABTEB", "NABTEB Result Checker Card", "Official NABTEB National Technical Certificate PIN.", 1350.00, 1500.00, 1)'
            );
            $db->execute(
                'INSERT IGNORE INTO airtime_swap_configs (id, network, conversion_rate_percent, merchant_phone, ussd_code, is_active) VALUES
                 ("swp_mtn", "MTN", 82.00, "+2348147837664", "*600*08147837664*AMOUNT*PIN#", 1),
                 ("swp_airtel", "AIRTEL", 80.00, "+2348147837664", "*432*1*08147837664*AMOUNT*PIN#", 1),
                 ("swp_glo", "GLO", 75.00, "+2348147837664", "*131*08147837664*AMOUNT*PIN#", 1),
                 ("swp_9mobile", "9MOBILE", 75.00, "+2348147837664", "*223*PIN*AMOUNT*08147837664#", 1)'
            );
            $db->execute(
                'INSERT IGNORE INTO system_settings (id, setting_key, setting_value, category, description) VALUES
                 ("set_bank_name", "bank_transfer_bank", "Moniepoint MFB", "payment", "Official receiving bank name for customer manual funding"),
                 ("set_bank_acc", "bank_transfer_account_number", "5210741634", "payment", "Official Moniepoint account number for bank transfer deposits"),
                 ("set_bank_title", "bank_transfer_account_name", "HAMBAKTECH_SERVICES", "payment", "Official beneficiary account name for bank transfer deposits"),
                 ("set_active_gateway", "active_payment_gateway", "paystack", "payment", "Active default online payment gateway"),
                 ("set_act_verif", "active_verification_provider", "2sureverify", "providers", "Active Primary Identity Verification Provider"),
                 ("set_bvn_primary", "bvn_primary_provider", "2sureverify", "providers", "Primary BVN Verification Provider"),
                 ("set_bvn_fallback", "bvn_fallback_provider", "veripine", "providers", "Fallback BVN Verification Provider"),
                 ("set_bvn_auto_fb", "bvn_auto_fallback", "1", "providers", "Enable Automatic BVN Provider Failover"),
                 ("set_id_auto_fb", "identity_auto_fallback", "1", "providers", "Enable Automatic Identity Provider Failover"),
                 ("set_act_tel", "active_telecom_provider", "ulamadata", "providers", "Active Telecom VTU Provider")'
            );
            $existingSpecial = $db->fetchOne('SELECT id FROM slip_templates WHERE slip_code = "ninSpecial" OR id = "tpl_nin_special" LIMIT 1');
            if (!$existingSpecial) {
                $db->execute(
                    'INSERT IGNORE INTO slip_templates (id, slip_code, name, category, price, demo_image_url, description, supported_service, is_active, display_order, is_recommended, badge, watermark_text)
                     VALUES ("tpl_nin_special", "ninSpecial", "Special Slip", "NIN", 550.00, "/assets/aistudio/IMG_0603_1ff5c6a0.jpeg", "Official Special NIN Slip PDF issued via 2SureVerify.", "all_nin", 1, 6, 0, "Special Slip", "DEMO SPECIMEN - SAMPLE PREVIEW ONLY")'
                );
            }
        } catch (Throwable $e) {
            $errors[] = 'seed_defaults => ' . $e->getMessage();
        }


        // Ensure Stage 3 modification categories and catalog metadata exist
        try {
            $modSync = self::syncModificationCatalog($db);
            $applied = array_merge($applied, $modSync['applied'] ?? []);
            $errors = array_merge($errors, $modSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncModificationCatalog => ' . $e->getMessage();
        }

        // Ensure Stage 4 enrolment tables and verified NIN Enrolment services exist
        try {
            $enrSync = self::syncEnrolmentCatalog($db);
            $applied = array_merge($applied, $enrSync['applied'] ?? []);
            $errors = array_merge($errors, $enrSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncEnrolmentCatalog => ' . $e->getMessage();
        }

        // Ensure Phase 4 verified Additional & Clearance services exist
        try {
            $addSync = self::syncAdditionalServicesCatalog($db);
            $applied = array_merge($applied, $addSync['applied'] ?? []);
            $errors = array_merge($errors, $addSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncAdditionalServicesCatalog => ' . $e->getMessage();
        }

        // Ensure Stage 5 Referral, Rewards, Compulsory PIN & Session/MFA Security tables exist
        try {
            $secRefSync = self::syncSecurityAndReferralSchema($db, true);
            $applied = array_merge($applied, $secRefSync['applied'] ?? []);
            $errors = array_merge($errors, $secRefSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncSecurityAndReferralSchema => ' . $e->getMessage();
        }

        // Ensure Phase 2 Printing & Document Services tables and default catalog exist (idempotent)
        try {
            $printSync = self::syncPrintingModuleSchema($db, true);
            $applied = array_merge($applied, $printSync['applied'] ?? []);
            $errors = array_merge($errors, $printSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncPrintingModuleSchema => ' . $e->getMessage();
        }

        // Ensure Phase 6B Secure Document Management foundation columns, indexes, and conservative backfill are synced
        try {
            $p6bSync = self::syncSecureDocumentsPhase6BSchema($db, true);
            $applied = array_merge($applied, $p6bSync['applied'] ?? []);
            $errors = array_merge($errors, $p6bSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncSecureDocumentsPhase6BSchema => ' . $e->getMessage();
        }

        // Ensure Phase 7B Financial Idempotency columns, composite unique indexes, and audit indexes are synced safely
        try {
            $p7bSync = self::syncPhase7FinancialIdempotencySchema($db, true);
            $applied = array_merge($applied, $p7bSync['applied'] ?? []);
            $errors = array_merge($errors, $p7bSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncPhase7FinancialIdempotencySchema => ' . $e->getMessage();
        }

        // Ensure Phase 7G Confidential Manual Internal Costs, Turnaround Tiers, Cost Audit Logs,
        // Provider Price Audit Snapshots & Initial HAMBAK_MANUAL Routing are synced idempotently
        try {
            $p7gSync = self::syncManualCostSchemaAndDefaults($db, true);
            $applied = array_merge($applied, $p7gSync['applied'] ?? []);
            $errors = array_merge($errors, $p7gSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncManualCostSchemaAndDefaults => ' . $e->getMessage();
        }

        // Ensure NECO NCEE Registration Project Phase 1, Phase 2 & Phase 3 schema extensions exist
        try {
            $necoSync = self::syncNecoNceePhase1Schema($db, true);
            $applied = array_merge($applied, $necoSync['applied'] ?? []);
            $errors = array_merge($errors, $necoSync['errors'] ?? []);
            $necoP2Sync = self::syncNecoNceePhase2Schema($db, true);
            $applied = array_merge($applied, $necoP2Sync['applied'] ?? []);
            $errors = array_merge($errors, $necoP2Sync['errors'] ?? []);
            $necoP3Sync = self::syncNecoNceePhase3Schema($db, true);
            $applied = array_merge($applied, $necoP3Sync['applied'] ?? []);
            $errors = array_merge($errors, $necoP3Sync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncNecoNceeSchema => ' . $e->getMessage();
        }

        // Ensure HAMBAK Tech Academy LMS Phase 2 tables & additive columns exist
        try {
            $acadSync = self::syncAcademyLmsSchema($db, true);
            $applied = array_merge($applied, $acadSync['applied'] ?? []);
            $errors = array_merge($errors, $acadSync['errors'] ?? []);
        } catch (Throwable $e) {
            $errors[] = 'syncAcademyLmsSchema => ' . $e->getMessage();
        }

        // Ensure Service Availability, Incident Notifications & Web Push tables exist
        foreach ([
            'syncServiceAvailabilitySchema',
            'syncAvailabilityNotificationSchema',
            'syncWebPushAndAnnouncementsSchema',
            'syncHacosFoundationSchema',
            'syncHacosIdentityPhaseDSchema',
            'syncHacosPhaseESchema',
            'syncHacosCommercialPhaseFGSchema',
            'syncHacosDeveloperWorkforceSchema',
            'syncHacosCentralModelCatalogPart24Schema',
            'syncHacosPhaseHKnowledgeSchema',
            'syncHacosPhaseICommandCentreSchema',
            'syncHacosPhaseJTasksProjectsSchema',
            'syncHacosPhaseKWorkflowsSchema',
            'syncHacosPhaseLIntegrationsSchema',
            'syncHacosPhaseMCustomerServiceSchema',
            'syncHacosPhaseNFinanceReconSchema',
            'syncHacosPhaseODevDeptSchema',
            'syncHacosPhasePOutboundProvidersSchema',
            'syncHacosPhaseQPublicApiSchema',
            'syncHacosPhaseRDevPortalSchema',
            'syncHacosPhaseSBillingSchema',
            'syncHacosPhaseTReportingAutomationSchema',
            'syncHacosPhaseUSecurityComplianceSchema',
            'syncHacosPhaseVResilienceSchema',
            'syncHacosPhaseXOperationsSchema',
            'syncHacosPhaseYScaleMultitenantSchema',
            'syncHacosPhaseAAWorkforceSchema',
            'syncHacosPhaseABNlCommsSchema',
            'syncHacosPhaseACLearningSchema',
            'syncHacosPhaseAC2CosChatSchema',
            'syncHacosPhaseAC3CredentialAccessSchema',
            'syncHacosPhase5aApiOpsSchema',
        ] as $syncMethod) {
            try {
                $res = self::$syncMethod($db, true);
                $applied = array_merge($applied, $res['applied'] ?? []);
                $errors = array_merge($errors, $res['errors'] ?? []);
            } catch (Throwable $e) {
                $errors[] = $syncMethod . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            try {
                $ver = class_exists(\HambakTech\Services\Hacos\HacosFoundationService::class)
                    ? \HambakTech\Services\Hacos\HacosFoundationService::HACOS_SCHEMA_VERSION
                    : '2026_12_phase_aa_v1';
                $db->execute(
                    'INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                     VALUES (:id, :k, :v, "hacos", "HACOS schema sync version cache marker", NOW())
                     ON DUPLICATE KEY UPDATE setting_value = :v2, updated_at = NOW()',
                    ['id' => Security::generateUuid(), 'k' => 'hacos_schema_sync_version', 'v' => $ver, 'v2' => $ver]
                );
            } catch (Throwable) {
            }
        }

        return [
            'applied_count' => count($applied),
            'applied' => $applied,
            'errors' => $errors,
        ];
    }

    public static function syncPaystackDvaSchema(Database $db, bool $force = false): void
    {
        static $synced = false;
        if ($synced && !$force) {
            return;
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncPaystackDvaSchema', 86400)) {
            return;
        }

        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS paystack_dva_settlements (
                    id VARCHAR(36) PRIMARY KEY,
                    user_id VARCHAR(36) NULL,
                    virtual_account_id VARCHAR(36) NULL,
                    paystack_reference VARCHAR(120) NOT NULL UNIQUE,
                    paystack_transaction_id BIGINT NULL,
                    dedicated_account_id BIGINT NULL,
                    account_number VARCHAR(30) NOT NULL,
                    paystack_customer_code VARCHAR(100) NULL,
                    gross_amount DECIMAL(15, 2) NOT NULL,
                    paystack_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    customer_borne_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    merchant_borne_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    net_credit_amount DECIMAL(15, 2) NOT NULL,
                    net_settlement_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    fee_bearer ENUM("customer", "merchant") NOT NULL DEFAULT "customer",
                    fee_confirmed TINYINT(1) NOT NULL DEFAULT 0,
                    currency VARCHAR(10) NOT NULL DEFAULT "NGN",
                    sender_bank VARCHAR(120) NULL,
                    sender_account_name VARCHAR(191) NULL,
                    sender_account_number_masked VARCHAR(40) NULL,
                    session_id VARCHAR(120) NULL,
                    settlement_status ENUM("settled", "under_review", "failed", "disputed", "reversed") NOT NULL DEFAULT "settled",
                    quarantine_reason VARCHAR(120) NULL,
                    wallet_transaction_id VARCHAR(36) NULL,
                    reversal_transaction_id VARCHAR(36) NULL,
                    reversal_reference VARCHAR(120) NULL,
                    reversal_reason VARCHAR(255) NULL,
                    dispute_status VARCHAR(60) NULL,
                    dispute_reference VARCHAR(120) NULL,
                    settled_at DATETIME NULL,
                    reversed_at DATETIME NULL,
                    resolved_by VARCHAR(36) NULL,
                    resolved_at DATETIME NULL,
                    raw_payload JSON NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_dva_settle_user (user_id, created_at),
                    INDEX idx_dva_settle_acc (account_number),
                    INDEX idx_dva_settle_status (settlement_status)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );

            try {
                $statusCol = $db->fetchOne(
                    'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "paystack_dva_settlements" AND COLUMN_NAME = "settlement_status"'
                );
                if ($statusCol && !str_contains((string)($statusCol['COLUMN_TYPE'] ?? ''), 'reversed')) {
                    $db->execute(
                        'ALTER TABLE `paystack_dva_settlements` MODIFY COLUMN settlement_status ENUM("settled", "under_review", "failed", "disputed", "reversed") NOT NULL DEFAULT "settled"'
                    );
                }
            } catch (Throwable) {
            }

            $settleCols = [
                'customer_borne_fee' => 'ADD COLUMN customer_borne_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER paystack_fee',
                'merchant_borne_fee' => 'ADD COLUMN merchant_borne_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER customer_borne_fee',
                'net_settlement_amount' => 'ADD COLUMN net_settlement_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER net_credit_amount',
                'fee_confirmed' => 'ADD COLUMN fee_confirmed TINYINT(1) NOT NULL DEFAULT 0 AFTER fee_bearer',
                'quarantine_reason' => 'ADD COLUMN quarantine_reason VARCHAR(120) NULL AFTER settlement_status',
                'reversal_transaction_id' => 'ADD COLUMN reversal_transaction_id VARCHAR(36) NULL AFTER wallet_transaction_id',
                'reversal_reference' => 'ADD COLUMN reversal_reference VARCHAR(120) NULL AFTER reversal_transaction_id',
                'reversal_reason' => 'ADD COLUMN reversal_reason VARCHAR(255) NULL AFTER reversal_reference',
                'dispute_status' => 'ADD COLUMN dispute_status VARCHAR(60) NULL AFTER reversal_reason',
                'dispute_reference' => 'ADD COLUMN dispute_reference VARCHAR(120) NULL AFTER dispute_status',
                'settled_at' => 'ADD COLUMN settled_at DATETIME NULL AFTER dispute_reference',
                'reversed_at' => 'ADD COLUMN reversed_at DATETIME NULL AFTER settled_at',
                'resolved_by' => 'ADD COLUMN resolved_by VARCHAR(36) NULL AFTER reversed_at',
                'resolved_at' => 'ADD COLUMN resolved_at DATETIME NULL AFTER resolved_by',
                'updated_at' => 'ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at',
            ];
            foreach ($settleCols as $col => $alterClause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "paystack_dva_settlements" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `paystack_dva_settlements` {$alterClause}");
                }
            }
            try {
                $db->execute(
                    'UPDATE paystack_dva_settlements
                        SET fee_confirmed = CASE WHEN settlement_status = "settled" THEN 1 ELSE fee_confirmed END,
                            customer_borne_fee = CASE WHEN fee_bearer = "customer" AND customer_borne_fee = 0 AND paystack_fee > 0 THEN paystack_fee ELSE customer_borne_fee END,
                            merchant_borne_fee = CASE WHEN fee_bearer = "merchant" AND merchant_borne_fee = 0 AND paystack_fee > 0 THEN paystack_fee ELSE merchant_borne_fee END,
                            net_settlement_amount = CASE WHEN net_settlement_amount = 0 AND gross_amount > 0 THEN GREATEST(0.00, gross_amount - paystack_fee) ELSE net_settlement_amount END,
                            settled_at = CASE WHEN settlement_status = "settled" AND settled_at IS NULL THEN created_at ELSE settled_at END'
                );
            } catch (Throwable) {
            }

            $vaCols = [
                'paystack_customer_code' => 'ADD COLUMN paystack_customer_code VARCHAR(100) NULL AFTER provider',
                'dedicated_account_id' => 'ADD COLUMN dedicated_account_id BIGINT NULL AFTER paystack_customer_code',
                'bank_id' => 'ADD COLUMN bank_id INT NULL AFTER bank_name',
                'bank_slug' => 'ADD COLUMN bank_slug VARCHAR(80) NULL AFTER bank_id',
                'bank_code' => 'ADD COLUMN bank_code VARCHAR(50) NULL AFTER bank_slug',
                'account_name' => 'ADD COLUMN account_name VARCHAR(191) NULL AFTER account_number',
                'currency' => 'ADD COLUMN currency VARCHAR(10) NOT NULL DEFAULT "NGN" AFTER bank_code',
                'kyc_validation_status' => 'ADD COLUMN kyc_validation_status ENUM("unverified", "pending", "verified", "failed") NOT NULL DEFAULT "unverified" AFTER account_status',
                'dva_consent' => 'ADD COLUMN dva_consent TINYINT(1) NOT NULL DEFAULT 0 AFTER kyc_validation_status',
                'dva_consent_at' => 'ADD COLUMN dva_consent_at DATETIME NULL AFTER dva_consent',
                'assignment_status' => 'ADD COLUMN assignment_status ENUM("not_requested", "pending", "assigned", "failed", "deactivated") NOT NULL DEFAULT "not_requested" AFTER dva_consent_at',
                'provisioning_status' => 'ADD COLUMN provisioning_status ENUM("not_requested", "awaiting_customer_info", "pending_identification", "processing", "active", "failed", "suspended", "deactivated", "under_review") NOT NULL DEFAULT "not_requested" AFTER assignment_status',
                'failure_reason' => 'ADD COLUMN failure_reason TEXT NULL AFTER provisioning_status',
                'error_code' => 'ADD COLUMN error_code VARCHAR(80) NULL AFTER failure_reason',
                'total_inflow' => 'ADD COLUMN total_inflow DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER error_code',
                'assigned_at' => 'ADD COLUMN assigned_at DATETIME NULL AFTER total_inflow',
                'last_synced_at' => 'ADD COLUMN last_synced_at DATETIME NULL AFTER assigned_at',
                'last_funding_at' => 'ADD COLUMN last_funding_at DATETIME NULL AFTER last_synced_at',
                'raw_assignment_payload' => 'ADD COLUMN raw_assignment_payload JSON NULL AFTER last_funding_at',
                'updated_at' => 'ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at',
            ];

            foreach ($vaCols as $col => $alterClause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "customer_virtual_accounts" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `customer_virtual_accounts` {$alterClause}");
                }
            }

            // Backfill canonical provisioning_status from existing Phase 1 assignment_status rows safely
            try {
                $db->execute(
                    'UPDATE customer_virtual_accounts
                        SET provisioning_status = CASE
                                WHEN provider = "paystack" AND assignment_status = "assigned" AND account_status = "active" AND account_number != "" THEN "active"
                                WHEN assignment_status = "pending" THEN "processing"
                                WHEN assignment_status = "failed" THEN "failed"
                                WHEN assignment_status = "deactivated" THEN "deactivated"
                                ELSE provisioning_status
                            END,
                            assigned_at = CASE
                                WHEN assigned_at IS NULL AND assignment_status = "assigned" AND account_status = "active" AND account_number != "" THEN COALESCE(updated_at, created_at)
                                ELSE assigned_at
                            END,
                            bank_code = COALESCE(NULLIF(bank_code, ""), bank_slug)
                      WHERE provisioning_status = "not_requested"'
                );
            } catch (Throwable) {
            }

            // Ensure user_profiles stores DVA consent & optional bank code cleanly
            $upCols = [
                'dva_consent' => 'ADD COLUMN dva_consent TINYINT(1) NOT NULL DEFAULT 0',
                'dva_consent_at' => 'ADD COLUMN dva_consent_at DATETIME NULL',
                'dva_bank_code' => 'ADD COLUMN dva_bank_code VARCHAR(30) NULL',
                'dva_bank_account_last4' => 'ADD COLUMN dva_bank_account_last4 VARCHAR(10) NULL',
            ];
            foreach ($upCols as $col => $alterClause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "user_profiles" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `user_profiles` {$alterClause}");
                }
            }
        } catch (Throwable) {
        }
            self::markStampFresh('schemasync_syncPaystackDvaSchema');
    }

    public static function syncModificationCatalog(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncModificationCatalog', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        // 1. Ensure Stage 3 & Phase 4 service_catalogue metadata columns exist even outside full sync()
        $catCols = [
            'processing_type' => 'ADD COLUMN processing_type ENUM("instant", "manual") NOT NULL DEFAULT "instant"',
            'manual_label' => 'ADD COLUMN manual_label VARCHAR(80) NULL DEFAULT "Manual Processing"',
            'estimated_turnaround' => 'ADD COLUMN estimated_turnaround VARCHAR(150) NULL',
            'required_documents' => 'ADD COLUMN required_documents JSON NULL',
            'form_schema' => 'ADD COLUMN form_schema JSON NULL',
            'supported_notes' => 'ADD COLUMN supported_notes TEXT NULL',
            'is_refundable' => 'ADD COLUMN is_refundable TINYINT(1) NOT NULL DEFAULT 1',
        ];
        foreach ($catCols as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "service_catalogue" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE service_catalogue {$clause}");
                    $applied[] = "col:service_catalogue.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:service_catalogue.{$col} => " . $e->getMessage();
            }
        }

        // 2. Ensure modification_requests & modification_bvn_types tables exist
        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS modification_requests (
                    id VARCHAR(36) PRIMARY KEY,
                    request_number VARCHAR(64) NOT NULL UNIQUE,
                    user_id VARCHAR(36) NOT NULL,
                    identity_type ENUM("NIN", "BVN", "ADDITIONAL") NOT NULL,
                    service_key VARCHAR(100) NOT NULL,
                    service_name VARCHAR(191) NOT NULL,
                    masked_identifier VARCHAR(40) NOT NULL,
                    submitted_fields JSON NOT NULL,
                    supporting_documents JSON NULL,
                    document_review_checklist JSON NULL,
                    enrollment_type VARCHAR(150) NULL,
                    customer_price DECIMAL(15, 2) NOT NULL,
                    provider_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    profit DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    is_refundable TINYINT(1) NOT NULL DEFAULT 1,
                    provider_id VARCHAR(50) NOT NULL DEFAULT "2sureverify",
                    endpoint VARCHAR(150) NOT NULL,
                    payment_reference VARCHAR(120) NOT NULL UNIQUE,
                    refund_reference VARCHAR(120) NULL UNIQUE,
                    refunded_at DATETIME NULL,
                    provider_refunded TINYINT(1) NULL,
                    provider_refunded_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    idempotency_key VARCHAR(120) NULL,
                    provider_reference VARCHAR(120) NULL,
                    provider_transaction_id VARCHAR(120) NULL,
                    provider_status VARCHAR(64) NULL,
                    provider_remarks TEXT NULL,
                    provider_response JSON NULL,
                    admin_notes TEXT NULL,
                    requested_corrections TEXT NULL,
                    reviewed_by VARCHAR(100) NULL,
                    reviewed_at DATETIME NULL,
                    assigned_to VARCHAR(36) NULL,
                    assigned_staff_name VARCHAR(150) NULL,
                    assigned_at DATETIME NULL,
                    estimated_completion_text VARCHAR(150) NULL,
                    status ENUM("pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded") NOT NULL DEFAULT "pending",
                    completed_at DATETIME NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_mr_user (user_id),
                    INDEX idx_mr_type_status (identity_type, status),
                    INDEX idx_mr_prov_ref (provider_reference),
                    INDEX idx_mr_prov_tx (provider_transaction_id),
                    INDEX idx_mr_assigned (assigned_to),
                    UNIQUE KEY uniq_mr_user_idemp (user_id, idempotency_key),
                    INDEX idx_mr_created (created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS modification_bvn_types (
                    id VARCHAR(64) PRIMARY KEY,
                    enrollment_type VARCHAR(150) NOT NULL UNIQUE,
                    label VARCHAR(191) NOT NULL,
                    wholesale_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    selling_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    is_active TINYINT(1) NOT NULL DEFAULT 1,
                    provider_synced_at DATETIME NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS identity_result_documents (
                    id VARCHAR(36) PRIMARY KEY,
                    domain ENUM("modification", "enrolment", "verification") NOT NULL,
                    record_id VARCHAR(36) NOT NULL,
                    user_id VARCHAR(36) NOT NULL,
                    document_source ENUM("provider_base64", "provider_url", "provider_binary", "admin_uploaded") NOT NULL,
                    is_provider_issued TINYINT(1) NOT NULL DEFAULT 1,
                    original_name VARCHAR(255) NOT NULL,
                    stored_name VARCHAR(255) NOT NULL,
                    file_path VARCHAR(500) NOT NULL,
                    mime_type VARCHAR(100) NOT NULL DEFAULT "application/pdf",
                    file_size INT NOT NULL DEFAULT 0,
                    sha256_hash VARCHAR(64) NOT NULL,
                    provider_document_ref VARCHAR(150) NULL,
                    provider_reference VARCHAR(150) NULL,
                    tracking_id VARCHAR(150) NULL,
                    uploaded_by VARCHAR(36) NULL,
                    retrieval_status ENUM("ready", "pending", "failed", "unavailable") NOT NULL DEFAULT "ready",
                    retrieval_error TEXT NULL,
                    retrieved_at DATETIME NULL,
                    version_number INT UNSIGNED NOT NULL DEFAULT 1,
                    is_current TINYINT(1) NOT NULL DEFAULT 1,
                    supersedes_document_id VARCHAR(36) NULL,
                    verification_status ENUM("pending_verification", "verified", "rejected", "superseded", "provider_ready") NOT NULL DEFAULT "provider_ready",
                    verified_by VARCHAR(36) NULL,
                    verified_at DATETIME NULL,
                    verification_notes TEXT NULL,
                    release_status ENUM("locked", "released", "revoked") NOT NULL DEFAULT "locked",
                    released_at DATETIME NULL,
                    storage_root_key VARCHAR(40) NOT NULL DEFAULT "legacy_abs",
                    relative_path VARCHAR(500) NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_ird_domain_record (domain, record_id),
                    INDEX idx_ird_user (user_id),
                    INDEX idx_ird_sha256 (sha256_hash),
                    INDEX idx_ird_tracking (tracking_id),
                    INDEX idx_ird_domain_record_ver (domain, record_id, version_number),
                    INDEX idx_ird_current_release (domain, record_id, is_current, release_status),
                    INDEX idx_ird_supersedes (supersedes_document_id)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $modResultCols = [
                'result_document_id' => 'ADD COLUMN result_document_id VARCHAR(36) NULL',
                'result_source' => 'ADD COLUMN result_source VARCHAR(32) NULL',
                'provider_tracking_id' => 'ADD COLUMN provider_tracking_id VARCHAR(150) NULL',
                'result_payload' => 'ADD COLUMN result_payload JSON NULL',
                'result_retrieval_status' => 'ADD COLUMN result_retrieval_status VARCHAR(32) NULL',
                'result_retrieval_error' => 'ADD COLUMN result_retrieval_error TEXT NULL',
                'result_retrieved_at' => 'ADD COLUMN result_retrieved_at DATETIME NULL',
                'additional_info_history' => 'ADD COLUMN additional_info_history JSON NULL',
                'provider_transaction_id' => 'ADD COLUMN provider_transaction_id VARCHAR(120) NULL',
                'is_refundable' => 'ADD COLUMN is_refundable TINYINT(1) NOT NULL DEFAULT 1',
                'provider_refunded' => 'ADD COLUMN provider_refunded TINYINT(1) NULL',
                'provider_refunded_amount' => 'ADD COLUMN provider_refunded_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00',
                'assigned_to' => 'ADD COLUMN assigned_to VARCHAR(36) NULL',
                'assigned_staff_name' => 'ADD COLUMN assigned_staff_name VARCHAR(150) NULL',
                'assigned_at' => 'ADD COLUMN assigned_at DATETIME NULL',
                'document_review_checklist' => 'ADD COLUMN document_review_checklist JSON NULL',
                'requested_corrections' => 'ADD COLUMN requested_corrections TEXT NULL',
                'refunded_at' => 'ADD COLUMN refunded_at DATETIME NULL',
                'processing_tier_key' => 'ADD COLUMN processing_tier_key VARCHAR(64) NULL AFTER endpoint',
                'processing_tier_label' => 'ADD COLUMN processing_tier_label VARCHAR(150) NULL AFTER processing_tier_key',
            ];
            foreach ($modResultCols as $col => $clause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "modification_requests" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE modification_requests {$clause}");
                    $applied[] = "col:modification_requests.{$col}";
                }
            }
            try {
                $idTypeCol = $db->fetchOne(
                    'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "modification_requests" AND COLUMN_NAME = "identity_type"'
                );
                if ($idTypeCol && !str_contains((string)($idTypeCol['COLUMN_TYPE'] ?? ''), 'ADDITIONAL')) {
                    $db->execute('ALTER TABLE modification_requests MODIFY COLUMN identity_type ENUM("NIN", "BVN", "ADDITIONAL") NOT NULL');
                    $applied[] = 'enum:modification_requests.identity_type';
                }
                $mrStatusCol = $db->fetchOne(
                    'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "modification_requests" AND COLUMN_NAME = "status"'
                );
                if ($mrStatusCol && (!str_contains((string)($mrStatusCol['COLUMN_TYPE'] ?? ''), 'under_review') || !str_contains((string)($mrStatusCol['COLUMN_TYPE'] ?? ''), 'cancelled'))) {
                    $db->execute('ALTER TABLE modification_requests MODIFY COLUMN status ENUM("pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded", "cancelled") NOT NULL DEFAULT "pending"');
                    $applied[] = 'enum:modification_requests.status';
                }
            } catch (Throwable) {
            }
        } catch (Throwable $e) {
            $errors[] = 'mod_tables => ' . $e->getMessage();
        }

        // 3. Ensure strict separate service categories exist
        try {
            $db->execute(
                'INSERT INTO service_categories (id, code, name, icon, display_order, is_active)
                 VALUES
                 ("cat_mod", "nin_modification", "NIN Modification", "Edit3", 3, 1),
                 ("cat_bvn_mod", "bvn_modification", "BVN Modification", "UserCog", 4, 1)
                 ON DUPLICATE KEY UPDATE name=VALUES(name), code=VALUES(code)'
            );
        } catch (Throwable $e) {
            $errors[] = 'mod_categories => ' . $e->getMessage();
        }

        // 4. Normalize legacy _pass service_keys -> _auth cleanly without duplicate collision
        $legacyMap = [
            'second_nin_mod_name_pass' => ['new_key' => 'second_nin_mod_name_auth', 'endpoint' => '/api/v1/second_nin_mod_name_auth.php', 'wholesale' => 10000.00],
            'second_nin_mod_phone_pass' => ['new_key' => 'second_nin_mod_phone_auth', 'endpoint' => '/api/v1/second_nin_mod_phone_auth.php', 'wholesale' => 10000.00],
        ];
        foreach ($legacyMap as $oldKey => $cfg) {
            try {
                $oldRow = $db->fetchOne('SELECT id FROM service_catalogue WHERE service_key = :ok LIMIT 1', ['ok' => $oldKey]);
                $newRow = $db->fetchOne('SELECT id FROM service_catalogue WHERE service_key = :nk LIMIT 1', ['nk' => $cfg['new_key']]);
                if ($oldRow && !$newRow) {
                    $db->execute(
                        'UPDATE service_catalogue SET service_key = :nk, endpoint = :ep, wholesale_cost = :wc WHERE id = :id',
                        ['nk' => $cfg['new_key'], 'ep' => $cfg['endpoint'], 'wc' => $cfg['wholesale'], 'id' => $oldRow['id']]
                    );
                    $applied[] = "renamed:{$oldKey}->" . $cfg['new_key'];
                } elseif ($oldRow && $newRow) {
                    $db->execute('DELETE FROM service_catalogue WHERE id = :id', ['id' => $oldRow['id']]);
                }
            } catch (Throwable $e) {
                $errors[] = "legacy:{$oldKey} => " . $e->getMessage();
            }
        }

        // Common document descriptors (with accepted formats, size limits, and configurable provider multipart keys)
        $docNinSlip = ['key' => 'nin_slip', 'provider_file_param' => 'nin_slip', 'label' => 'Current NIN Slip / Proof of NIN', 'required' => true, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'Clear JPG, PNG, WEBP or PDF copy of your existing NIN slip or NIMC tracking slip.'];
        $docAffidavit = ['key' => 'affidavit', 'provider_file_param' => 'affidavit', 'label' => 'Sworn Court Affidavit', 'required' => true, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'Official court affidavit supporting the requested identity correction.'];
        $docNewspaper = ['key' => 'newspaper_pub', 'provider_file_param' => 'newspaper_pub', 'label' => 'Newspaper Change of Name Publication', 'required' => false, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'Recognised Nigerian newspaper publication showing old and new names (if applicable).'];
        $docBirthCert = ['key' => 'birth_certificate', 'provider_file_param' => 'birth_certificate', 'label' => 'Birth Certificate / Declaration of Age', 'required' => true, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'NPC Birth Certificate, Hospital Birth Record, or Sworn Declaration of Age.'];
        $docUtilityBill = ['key' => 'address_proof', 'provider_file_param' => 'address_proof', 'label' => 'Proof of Residential Address', 'required' => false, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'Recent utility bill, tenancy agreement, or government-issued proof of residence.'];
        $docMedicalOrAff = ['key' => 'gender_proof', 'provider_file_param' => 'gender_proof', 'label' => 'Supporting Affidavit / Medical Letter', 'required' => true, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'Sworn affidavit or official supporting document confirming correct gender.'];
        $docPassport = ['key' => 'passport_photo', 'provider_file_param' => 'passport_photo', 'label' => 'Recent Passport Photograph', 'required' => false, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'Clear white-background passport photograph of the applicant.'];
        $docBvnPrintout = ['key' => 'bvn_slip', 'provider_file_param' => 'bvn_slip', 'label' => 'BVN Enrollment / Bank Slip', 'required' => true, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'Existing BVN printout or bank confirmation showing BVN & account details.'];
        $docGovId = ['key' => 'valid_id', 'provider_file_param' => 'valid_id', 'label' => 'Valid Government-Issued ID', 'required' => true, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'NIN Slip, International Passport, Voter\'s Card, or Driver\'s Licence.'];

        // Field helpers (standardized `help_text` + configurable `provider_param`)
        $fldNin = ['key' => 'nin', 'provider_param' => 'nin', 'label' => '11-Digit NIN Number', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => 'Enter 11-digit NIN', 'help_text' => 'Enter the applicant\'s existing 11-digit National Identification Number without spaces.'];
        $fldFirst = ['key' => 'first_name', 'provider_param' => 'first_name', 'label' => 'New First Name', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Ibrahim', 'help_text' => 'Must match supporting court affidavit / ID exactly.'];
        $fldMiddle = ['key' => 'middle_name', 'provider_param' => 'middle_name', 'label' => 'New Middle Name (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Musa', 'help_text' => 'Leave blank if no middle name is to be added or changed.'];
        $fldLast = ['key' => 'last_name', 'provider_param' => 'last_name', 'label' => 'New Surname / Last Name', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Adeyemi', 'help_text' => 'Must match supporting court affidavit / ID exactly.'];
        $fldPhone = ['key' => 'phone', 'provider_param' => 'phone', 'label' => 'New Registered Phone Number', 'type' => 'tel', 'required' => true, 'maxLength' => 11, 'placeholder' => 'e.g., 08031234567', 'help_text' => 'Active 11-digit Nigerian mobile number registered in the applicant\'s name.'];
        $fldDob = ['key' => 'dob', 'provider_param' => 'dob', 'label' => 'Correct Date of Birth', 'type' => 'date', 'required' => true, 'help_text' => 'Select the exact date shown on the NPC birth certificate or sworn declaration of age.'];
        $fldNewDob = ['key' => 'new_dob', 'provider_param' => 'dob', 'label' => 'New Date of Birth (Correct DOB)', 'type' => 'date', 'required' => true, 'help_text' => 'Select the exact corrected Date of Birth matching your NPC birth certificate or court affidavit.'];
        $fldEmail = ['key' => 'email', 'provider_param' => 'email', 'label' => 'NIMC Account Email', 'type' => 'email', 'required' => true, 'placeholder' => 'registered@example.com', 'help_text' => 'Email linked to the applicant\'s NIMC self-service account.'];
        $fldPass = ['key' => 'password', 'provider_param' => 'password', 'label' => 'NIMC Self-Service Password', 'type' => 'password', 'required' => true, 'placeholder' => 'Enter self-service password', 'help_text' => 'Used solely for immediate modification submission and never stored in plain text.'];
        $fldReason = ['key' => 'reason', 'provider_param' => 'reason', 'label' => 'Reason / Supporting Explanation', 'type' => 'textarea', 'required' => false, 'placeholder' => 'Briefly describe why this modification is requested', 'help_text' => 'Optional context for manual verification officers reviewing your request.'];

        $ninModCatalog = [
            [
                'id' => 'srv_mod_name',
                'category_id' => 'cat_mod',
                'service_key' => 'nin_mod_name',
                'name' => 'NIN Name Modification',
                'description' => 'Manual NIMC correction of first name, middle name, or surname on your National Identification Number record.',
                'endpoint' => '/api/v1/nin_mod_name.php',
                'wholesale_cost' => 4000.00,
                'selling_price' => 6000.00,
                'estimated_turnaround' => '2 – 7 Business Days (Subject to NIMC review)',
                'supported_notes' => 'Ensure new names exactly match your Court Affidavit and Newspaper Publication where applicable.',
                'required_fields' => ['nin', 'first_name', 'last_name'],
                'required_documents' => [$docNinSlip, $docAffidavit, $docNewspaper],
                'form_schema' => [$fldNin, $fldFirst, $fldMiddle, $fldLast, $fldReason],
            ],
            [
                'id' => 'srv_mod_phone',
                'category_id' => 'cat_mod',
                'service_key' => 'nin_mod_phone',
                'name' => 'NIN Phone Number Modification',
                'description' => 'Manual update of the registered telephone number linked to your NIMC NIN profile.',
                'endpoint' => '/api/v1/nin_mod_phone.php',
                'wholesale_cost' => 4000.00,
                'selling_price' => 6000.00,
                'estimated_turnaround' => '24 – 48 Hours',
                'supported_notes' => 'Provided 11-digit phone number must be active and registered in Nigeria.',
                'required_fields' => ['nin', 'phone'],
                'required_documents' => [$docNinSlip, $docPassport],
                'form_schema' => [$fldNin, $fldPhone, ['key' => 'previous_phone', 'provider_param' => 'previous_phone', 'label' => 'Previous Linked Phone (Optional)', 'type' => 'tel', 'required' => false, 'maxLength' => 11, 'placeholder' => '080...', 'help_text' => 'Previous phone number originally tied to the NIN profile, if known.'], $fldReason],
            ],
            [
                'id' => 'srv_mod_addr',
                'category_id' => 'cat_mod',
                'service_key' => 'nin_mod_address',
                'name' => 'NIN Address Modification',
                'description' => 'Manual update of residential street address, State of Residence, and LGA on NIMC registry.',
                'endpoint' => '/api/v1/nin_mod_address.php',
                'wholesale_cost' => 4000.00,
                'selling_price' => 6000.00,
                'estimated_turnaround' => '24 – 48 Hours',
                'supported_notes' => 'Provide complete residential house number, street, town, LGA, and State.',
                'required_fields' => ['nin', 'address', 'state', 'lga'],
                'required_documents' => [$docNinSlip, $docUtilityBill],
                'form_schema' => [
                    $fldNin,
                    ['key' => 'address', 'provider_param' => 'address', 'label' => 'New Residential Address', 'type' => 'textarea', 'required' => true, 'placeholder' => 'House number, street name, town/city', 'help_text' => 'Include plot/house number, street name, and landmark/town.'],
                    ['key' => 'state', 'provider_param' => 'state', 'label' => 'New State of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Lagos', 'help_text' => 'Nigerian State matching your updated residential address.'],
                    ['key' => 'lga', 'provider_param' => 'lga', 'label' => 'New Local Government Area (LGA)', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Ikeja', 'help_text' => 'Local Government Area within the selected State of residence.'],
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_dob',
                'category_id' => 'cat_mod',
                'service_key' => 'nin_mod_dob',
                'name' => 'NIN Date of Birth Modification',
                'description' => 'Manual NIMC Date of Birth modification requiring verified birth certificate and sworn court affidavit.',
                'endpoint' => '/api/v1/nin_mod_dob.php',
                'wholesale_cost' => 53000.00,
                'selling_price' => 51000.00,
                'estimated_turnaround' => '7 Days (Express 24 – 48 Hours available)',
                'supported_notes' => 'Choose Standard (7 Days) or Express (24 – 48 Hours) processing tier below. Date of Birth modification undergoes strict NIMC compliance review.',
                'required_fields' => ['nin', 'new_dob', 'phone_number', 'state_of_origin', 'lga_origin', 'resident_state', 'lga_resident', 'resident_address'],
                'required_documents' => [$docNinSlip, $docBirthCert, $docAffidavit],
                'form_schema' => [
                    $fldNin,
                    $fldNewDob,
                    ['key' => 'current_dob', 'provider_param' => 'current_dob', 'label' => 'Currently Registered DOB (Optional)', 'type' => 'date', 'required' => false, 'help_text' => 'Optional: date of birth currently showing on your existing NIN record.'],
                    ['key' => 'phone_number', 'provider_param' => 'phone_number', 'label' => 'Applicant Contact Phone Number', 'type' => 'tel', 'required' => true, 'maxLength' => 11, 'placeholder' => '08031234567', 'help_text' => 'Active 11-digit Nigerian mobile number for verification updates.'],
                    ['key' => 'state_of_origin', 'provider_param' => 'state_of_origin', 'label' => 'State of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Kano', 'help_text' => 'Applicant\'s State of Origin as recorded on birth/origin documents.'],
                    ['key' => 'lga_origin', 'provider_param' => 'lga_origin', 'label' => 'LGA of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Nassarawa', 'help_text' => 'Local Government Area of Origin.'],
                    ['key' => 'village_origin', 'provider_param' => 'village_origin', 'label' => 'Village / Town of Origin (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Home town or village'],
                    ['key' => 'resident_state', 'provider_param' => 'resident_state', 'label' => 'State of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Lagos'],
                    ['key' => 'lga_resident', 'provider_param' => 'lga_resident', 'label' => 'LGA of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Ikeja'],
                    ['key' => 'village_resident', 'provider_param' => 'village_resident', 'label' => 'Town / Area of Residence (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Ogba'],
                    ['key' => 'resident_address', 'provider_param' => 'resident_address', 'label' => 'Current Residential Address', 'type' => 'textarea', 'required' => true, 'placeholder' => 'House number, street name, town/city'],
                    ['key' => 'place_of_birth', 'provider_param' => 'place_of_birth', 'label' => 'Place of Birth (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Town / hospital of birth'],
                    ['key' => 'state_of_birth', 'provider_param' => 'state_of_birth', 'label' => 'State of Birth (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Kano'],
                    ['key' => 'lga_of_birth', 'provider_param' => 'lga_of_birth', 'label' => 'LGA of Birth (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Birth Local Government Area'],
                    ['key' => 'village_of_birth', 'provider_param' => 'village_of_birth', 'label' => 'Village / Town of Birth (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Birth town or village'],
                    ['key' => 'marital_status', 'provider_param' => 'marital_status', 'label' => 'Marital Status (Optional)', 'type' => 'select', 'required' => false, 'options' => [['value' => 'Single', 'label' => 'Single'], ['value' => 'Married', 'label' => 'Married'], ['value' => 'Divorced', 'label' => 'Divorced'], ['value' => 'Widowed', 'label' => 'Widowed']]],
                    ['key' => 'education_level', 'provider_param' => 'education_level', 'label' => 'Education Level (Optional)', 'type' => 'select', 'required' => false, 'options' => [['value' => 'None', 'label' => 'Non-Formal / None'], ['value' => 'Primary', 'label' => 'Primary'], ['value' => 'Secondary', 'label' => 'Secondary'], ['value' => 'Tertiary', 'label' => 'Tertiary / Degree'], ['value' => 'Postgraduate', 'label' => 'Postgraduate']]],
                    ['key' => 'birth_type', 'provider_param' => 'birth_type', 'label' => 'Birth Registration Type (Optional)', 'type' => 'select', 'required' => false, 'options' => [['value' => 'Hospital', 'label' => 'Hospital / Maternity Birth'], ['value' => 'Home', 'label' => 'Home Birth'], ['value' => 'Declaration of Age', 'label' => 'Sworn Declaration of Age']]],
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_dob_name',
                'category_id' => 'cat_mod',
                'service_key' => 'nin_mod_dob_name',
                'name' => 'NIN Name & DOB Modification',
                'description' => 'Combined manual NIMC modification for correcting both full names and Date of Birth together.',
                'endpoint' => '/api/v1/nin_mod_dob_name.php',
                'wholesale_cost' => 58000.00,
                'selling_price' => 70000.00,
                'estimated_turnaround' => '5 – 14 Business Days (Subject to NIMC validation)',
                'supported_notes' => 'Upload both your birth record and court affidavit supporting the combined name + DOB correction.',
                'required_fields' => ['nin', 'first_name', 'last_name', 'new_dob', 'phone_number'],
                'required_documents' => [$docNinSlip, $docBirthCert, $docAffidavit, $docNewspaper],
                'form_schema' => [
                    $fldNin,
                    $fldFirst,
                    $fldMiddle,
                    $fldLast,
                    $fldNewDob,
                    ['key' => 'phone_number', 'provider_param' => 'phone_number', 'label' => 'Applicant Contact Phone Number', 'type' => 'tel', 'required' => true, 'maxLength' => 11, 'placeholder' => '08031234567'],
                    ['key' => 'state_of_origin', 'provider_param' => 'state_of_origin', 'label' => 'State of Origin (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Kano'],
                    ['key' => 'lga', 'provider_param' => 'lga', 'label' => 'LGA of Origin (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Local Government Area'],
                    ['key' => 'village_town', 'provider_param' => 'village_town', 'label' => 'Village / Town of Origin (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Home town or village'],
                    ['key' => 'place_of_birth', 'provider_param' => 'place_of_birth', 'label' => 'Place of Birth (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Town or hospital of birth'],
                    ['key' => 'state_of_birth', 'provider_param' => 'state_of_birth', 'label' => 'State of Birth (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Birth state'],
                    ['key' => 'lga_of_birth', 'provider_param' => 'lga_of_birth', 'label' => 'LGA of Birth (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Birth LGA'],
                    ['key' => 'resident_state', 'provider_param' => 'resident_state', 'label' => 'State of Residence (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Lagos'],
                    ['key' => 'resident_lga', 'provider_param' => 'resident_lga', 'label' => 'LGA of Residence (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Ikeja'],
                    ['key' => 'resident_address', 'provider_param' => 'resident_address', 'label' => 'Current Residential Address (Optional)', 'type' => 'textarea', 'required' => false, 'placeholder' => 'House number, street name, city'],
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_name_phone',
                'category_id' => 'cat_mod',
                'service_key' => 'nin_mod_name_phone',
                'name' => 'NIN Name & Phone Modification',
                'description' => 'Combined manual modification to update applicant full names and registered phone number simultaneously.',
                'endpoint' => '/api/v1/nin_mod_name_phone.php',
                'wholesale_cost' => 8000.00,
                'selling_price' => 12000.00,
                'estimated_turnaround' => '3 – 7 Business Days (Subject to NIMC review)',
                'supported_notes' => 'Saves time when both name spelling and linked phone number require update.',
                'required_fields' => ['nin', 'first_name', 'last_name', 'phone'],
                'required_documents' => [$docNinSlip, $docAffidavit, $docNewspaper],
                'form_schema' => [$fldNin, $fldFirst, $fldMiddle, $fldLast, $fldPhone, $fldReason],
            ],
            [
                'id' => 'srv_mod_gender',
                'category_id' => 'cat_mod',
                'service_key' => 'gender_modification',
                'name' => 'NIN Gender Modification',
                'description' => 'Manual correction of gender classification on your NIMC National Identification record.',
                'endpoint' => '/api/v1/gender_modification.php',
                'wholesale_cost' => 5000.00,
                'selling_price' => 7500.00,
                'estimated_turnaround' => '3 – 10 Business Days (Subject to NIMC review)',
                'supported_notes' => 'Requires court affidavit or supporting identification document matching the corrected gender.',
                'required_fields' => ['nin', 'gender'],
                'required_documents' => [$docNinSlip, $docMedicalOrAff, $docPassport],
                'form_schema' => [
                    $fldNin,
                    ['key' => 'gender', 'provider_param' => 'gender', 'label' => 'Correct Gender', 'type' => 'select', 'required' => true, 'help_text' => 'Select the corrected biological gender as stated in your supporting affidavit.', 'options' => [['value' => 'Male', 'label' => 'Male'], ['value' => 'Female', 'label' => 'Female']]],
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_susp',
                'category_id' => 'cat_mod',
                'service_key' => 'suspended_modification',
                'name' => 'Suspended NIN Modification',
                'description' => 'Manual compliance remediation and modification request for flagged or suspended NIN profiles.',
                'endpoint' => '/api/v1/suspended_modification.php',
                'wholesale_cost' => 23000.00,
                'selling_price' => 30000.00,
                'estimated_turnaround' => '5 – 14 Business Days (Subject to NIMC compliance review)',
                'supported_notes' => 'Include NIMC tracking ID (if available) and clear explanation of what triggered the suspension.',
                'required_fields' => ['nin', 'tracking_id'],
                'required_documents' => [$docNinSlip, $docAffidavit, $docPassport],
                'form_schema' => [
                    $fldNin,
                    ['key' => 'tracking_id', 'provider_param' => 'tracking_id', 'label' => 'NIMC Tracking ID', 'type' => 'text', 'required' => true, 'placeholder' => 'Enter NIMC tracking ID from slip', 'help_text' => '15-character NIMC enrollment/tracking ID printed on your original slip.'],
                    ['key' => 'first_name', 'provider_param' => 'first_name', 'label' => 'Registered First Name', 'type' => 'text', 'required' => false, 'placeholder' => 'First name on NIN record', 'help_text' => 'First name currently associated with the suspended NIN profile.'],
                    ['key' => 'last_name', 'provider_param' => 'last_name', 'label' => 'Registered Surname', 'type' => 'text', 'required' => false, 'placeholder' => 'Surname on NIN record', 'help_text' => 'Surname currently associated with the suspended NIN profile.'],
                    ['key' => 'dob', 'provider_param' => 'dob', 'label' => 'Registered Date of Birth (Optional)', 'type' => 'date', 'required' => false, 'help_text' => 'Date of birth currently associated with the suspended NIN record.'],
                    ['key' => 'phone', 'provider_param' => 'phone', 'label' => 'Contact Phone Number', 'type' => 'tel', 'required' => false, 'maxLength' => 11, 'placeholder' => '08031234567', 'help_text' => 'Reachable 11-digit mobile number for remediation updates.'],
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_bvn_gen',
                'category_id' => 'cat_mod',
                'service_key' => 'bvn_generated_modification',
                'name' => 'BVN-Generated NIN Modification',
                'description' => 'Manual upgrade and biodata correction for NIN numbers auto-generated via BVN linkage.',
                'endpoint' => '/api/v1/bvn_generated_modification.php',
                'wholesale_cost' => 22000.00,
                'selling_price' => 28000.00,
                'estimated_turnaround' => '5 – 12 Business Days (Subject to NIMC clearance)',
                'supported_notes' => 'Both the 11-digit NIN and linked 11-digit BVN are required to process BVN-generated NIN upgrades.',
                'required_fields' => ['nin', 'bvn'],
                'required_documents' => [$docNinSlip, $docBvnPrintout, $docAffidavit],
                'form_schema' => [
                    $fldNin,
                    ['key' => 'bvn', 'provider_param' => 'bvn', 'label' => 'Linked 11-Digit BVN', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => 'Enter linked 11-digit BVN', 'help_text' => 'Provide the 11-digit BVN that generated the NIN record.'],
                    ['key' => 'first_name', 'provider_param' => 'first_name', 'label' => 'First Name (As on BVN)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Ibrahim', 'help_text' => 'First name matching your BVN printout and affidavit.'],
                    ['key' => 'last_name', 'provider_param' => 'last_name', 'label' => 'Surname (As on BVN)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Adeyemi', 'help_text' => 'Surname matching your BVN printout and affidavit.'],
                    ['key' => 'dob', 'provider_param' => 'dob', 'label' => 'Date of Birth (As on BVN)', 'type' => 'date', 'required' => false, 'help_text' => 'Date of birth matching your BVN printout and supporting record.'],
                    ['key' => 'phone', 'provider_param' => 'phone', 'label' => 'Phone Number Linked to BVN', 'type' => 'tel', 'required' => false, 'maxLength' => 11, 'placeholder' => '08031234567', 'help_text' => 'Active 11-digit Nigerian phone number tied to the BVN.'],
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_child',
                'category_id' => 'cat_mod',
                'service_key' => 'child_modification',
                'name' => 'Child NIN Modification',
                'description' => 'Manual update of child / minor NIN identity details with verified parental or guardian NIN consent.',
                'endpoint' => '/api/v1/child_modification.php',
                'wholesale_cost' => 13000.00,
                'selling_price' => 18000.00,
                'estimated_turnaround' => '3 – 10 Business Days (Subject to NIMC review)',
                'supported_notes' => 'Parent or legal guardian 11-digit NIN and child birth certificate are mandatory.',
                'required_fields' => ['nin', 'parent_nin', 'first_name', 'last_name', 'dob'],
                'required_documents' => [$docNinSlip, $docBirthCert, ['key' => 'parent_nin_slip', 'provider_file_param' => 'parent_nin_slip', 'label' => 'Parent / Guardian NIN Slip', 'required' => true, 'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'], 'max_size_mb' => 5, 'description' => 'Copy of the parent or legal guardian\'s NIN slip.']],
                'form_schema' => [
                    ['key' => 'nin', 'provider_param' => 'nin', 'label' => 'Child 11-Digit NIN', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => 'Enter child 11-digit NIN', 'help_text' => 'Minor/child\'s existing 11-digit National Identification Number.'],
                    ['key' => 'parent_nin', 'provider_param' => 'parent_nin', 'label' => 'Parent / Guardian 11-Digit NIN', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => 'Enter parent 11-digit NIN', 'help_text' => 'Authorizing parent or legal guardian\'s 11-digit NIN.'],
                    ['key' => 'first_name', 'provider_param' => 'first_name', 'label' => 'Child First Name', 'type' => 'text', 'required' => true, 'placeholder' => 'Child first name', 'help_text' => 'Corrected or verified first name of the child as on birth record.'],
                    ['key' => 'last_name', 'provider_param' => 'last_name', 'label' => 'Child Surname / Last Name', 'type' => 'text', 'required' => true, 'placeholder' => 'Child surname', 'help_text' => 'Corrected or verified surname of the child.'],
                    ['key' => 'dob', 'provider_param' => 'dob', 'label' => 'Child Date of Birth', 'type' => 'date', 'required' => true, 'help_text' => 'Verified date of birth on the child\'s NPC birth certificate.'],
                    ['key' => 'phone', 'provider_param' => 'phone', 'label' => 'Guardian Contact Phone (Optional)', 'type' => 'tel', 'required' => false, 'maxLength' => 11, 'placeholder' => '08031234567'],
                    ['key' => 'address', 'provider_param' => 'address', 'label' => 'Updated Residential Address (Optional)', 'type' => 'textarea', 'required' => false, 'placeholder' => 'Residential address if also changing address'],
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_overage',
                'category_id' => 'cat_mod',
                'service_key' => 'nin_over_age',
                'name' => 'Over-Age NIN Modification',
                'description' => 'Manual NIMC Date of Birth / age bracket modification across age tiers (5–9, 10–15, 15–20 years variance).',
                'endpoint' => '/api/v1/nin_over_age.php',
                'wholesale_cost' => 10000.00,
                'selling_price' => 15000.00,
                'estimated_turnaround' => '5 – 14 Business Days (Subject to NIMC verification)',
                'supported_notes' => 'Select the exact age difference bracket and upload an official NPC birth record + court affidavit.',
                'required_fields' => ['nin', 'age_range', 'dob'],
                'required_documents' => [$docNinSlip, $docBirthCert, $docAffidavit],
                'form_schema' => [
                    $fldNin,
                    ['key' => 'age_range', 'provider_param' => 'age_range', 'label' => 'Age Variance Bracket', 'type' => 'select', 'required' => true, 'help_text' => 'Choose the year difference between the currently registered DOB and the corrected DOB.', 'options' => [
                        ['value' => '5-9', 'label' => '5 – 9 Years Adjustment'],
                        ['value' => '10-15', 'label' => '10 – 15 Years Adjustment'],
                        ['value' => '15-20', 'label' => '15 – 20 Years Adjustment'],
                    ]],
                    $fldDob,
                    ['key' => 'first_name', 'provider_param' => 'first_name', 'label' => 'First Name (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Registered first name'],
                    ['key' => 'last_name', 'provider_param' => 'last_name', 'label' => 'Surname (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Registered surname'],
                    ['key' => 'phone', 'provider_param' => 'phone', 'label' => 'Contact Phone Number (Optional)', 'type' => 'tel', 'required' => false, 'maxLength' => 11, 'placeholder' => '08031234567'],
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_sec_name',
                'category_id' => 'cat_mod',
                'service_key' => 'second_nin_mod_name',
                'name' => 'Second NIN Name Mod (No Email/Pass)',
                'description' => 'Second-time NIN name modification processed manually without requiring prior NIMC self-service email/password login.',
                'endpoint' => '/api/v1/second_nin_mod_name.php',
                'wholesale_cost' => 70000.00,
                'selling_price' => 85000.00,
                'estimated_turnaround' => '5 – 14 Business Days (Subject to NIMC approval)',
                'supported_notes' => 'Designed for applicants who have already used their first NIMC name modification slot and lack self-service login credentials.',
                'required_fields' => ['nin', 'first_name', 'last_name'],
                'required_documents' => [$docNinSlip, $docAffidavit, $docNewspaper],
                'form_schema' => [$fldNin, $fldFirst, $fldMiddle, $fldLast, $fldReason],
            ],
            [
                'id' => 'srv_mod_sec_phone',
                'category_id' => 'cat_mod',
                'service_key' => 'second_nin_mod_phone',
                'name' => 'Second NIN Phone Mod (No Email/Pass)',
                'description' => 'Second-time NIN telephone number modification without prior NIMC self-service login credentials.',
                'endpoint' => '/api/v1/second_nin_mod_phone.php',
                'wholesale_cost' => 18000.00,
                'selling_price' => 25000.00,
                'estimated_turnaround' => '3 – 10 Business Days (Subject to NIMC approval)',
                'supported_notes' => 'Use this option if you cannot access the NIMC email/password previously attached to the NIN.',
                'required_fields' => ['nin', 'phone'],
                'required_documents' => [$docNinSlip, $docPassport],
                'form_schema' => [$fldNin, $fldPhone, $fldReason],
            ],
            [
                'id' => 'srv_mod_sec_name_pass',
                'category_id' => 'cat_mod',
                'service_key' => 'second_nin_mod_name_auth',
                'name' => 'Second NIN Name Mod (With Email/Pass)',
                'description' => 'Authenticated second-time NIN name modification using your active NIMC self-service email and password.',
                'endpoint' => '/api/v1/second_nin_mod_name_auth.php',
                'wholesale_cost' => 10000.00,
                'selling_price' => 14500.00,
                'estimated_turnaround' => '3 – 10 Business Days (Subject to NIMC review)',
                'supported_notes' => 'Password is transmitted only during request submission and immediately masked from storage logs.',
                'required_fields' => ['nin', 'first_name', 'last_name', 'email', 'password'],
                'required_documents' => [$docNinSlip, $docAffidavit, $docNewspaper],
                'form_schema' => [
                    $fldNin,
                    $fldFirst,
                    $fldMiddle,
                    $fldLast,
                    ['key' => 'address', 'provider_param' => 'address', 'label' => 'Residential Address (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Residential address on NIN account'],
                    $fldEmail,
                    $fldPass,
                    $fldReason,
                ],
            ],
            [
                'id' => 'srv_mod_sec_phone_pass',
                'category_id' => 'cat_mod',
                'service_key' => 'second_nin_mod_phone_auth',
                'name' => 'Second NIN Phone Mod (With Email/Pass)',
                'description' => 'Authenticated second-time NIN phone number modification using your active NIMC self-service email and password.',
                'endpoint' => '/api/v1/second_nin_mod_phone_auth.php',
                'wholesale_cost' => 10000.00,
                'selling_price' => 14500.00,
                'estimated_turnaround' => '3 – 7 Business Days (Subject to NIMC review)',
                'supported_notes' => 'Password is transmitted only during request submission and immediately masked from storage logs.',
                'required_fields' => ['nin', 'phone', 'email', 'password'],
                'required_documents' => [$docNinSlip, $docPassport],
                'form_schema' => [
                    $fldNin,
                    $fldPhone,
                    ['key' => 'address', 'provider_param' => 'address', 'label' => 'Residential Address (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Residential address on NIN account'],
                    $fldEmail,
                    $fldPass,
                    $fldReason,
                ],
            ],
        ];

        $bvnModService = [
            'id' => 'srv_mod_bvn_mod',
            'category_id' => 'cat_bvn_mod',
            'service_key' => 'bvn_modification',
            'name' => 'BVN Modification Service',
            'description' => 'Manual update and correction of NIBSS Bank Verification Number (BVN) records across supported banks and enrollment institutions.',
            'endpoint' => '/api/v1/bvn_modification.php',
            'wholesale_cost' => 14000.00,
            'selling_price' => 17500.00,
            'estimated_turnaround' => '3 – 10 Business Days (Depending on enrollment bank)',
            'supported_notes' => 'Final price dynamically reflects your selected Bank / Enrollment Type. Never submit NIN requests under BVN Modification.',
            'required_fields' => ['bvn', 'enrollment_type', 'field_to_modify', 'phone'],
            'required_documents' => [$docBvnPrintout, $docGovId, $docAffidavit],
            'form_schema' => [
                ['key' => 'bvn', 'provider_param' => 'bvn', 'label' => '11-Digit BVN Number', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => 'Enter 11-digit BVN', 'help_text' => 'Applicant\'s existing 11-digit NIBSS Bank Verification Number.'],
                ['key' => 'enrollment_type', 'provider_param' => 'enrollment_type', 'label' => 'Enrollment Bank / Channel Type', 'type' => 'bvn_enrollment_type', 'required' => true, 'placeholder' => 'Select enrollment bank / type', 'help_text' => 'Customer price updates automatically based on the selected enrollment bank.'],
                ['key' => 'field_to_modify', 'provider_param' => 'field_to_modify', 'label' => 'Information Field to Modify', 'type' => 'select', 'required' => true, 'help_text' => 'Choose the BVN attribute that needs correction.', 'options' => [
                    ['value' => 'name', 'label' => 'Full Name (First / Middle / Surname)'],
                    ['value' => 'dob', 'label' => 'Date of Birth'],
                    ['value' => 'phone', 'label' => 'Phone Number'],
                    ['value' => 'address', 'label' => 'Residential Address'],
                    ['value' => 'gender', 'label' => 'Gender'],
                    ['value' => 'name_dob', 'label' => 'Name & Date of Birth'],
                    ['value' => 'name_phone', 'label' => 'Name & Phone Number'],
                    ['value' => 'dob_phone', 'label' => 'Date of Birth & Phone Number'],
                ]],
                ['key' => 'old_value', 'provider_param' => 'old_value', 'label' => 'Current Value on BVN Record', 'type' => 'text', 'required' => false, 'placeholder' => 'Existing value currently shown on BVN', 'help_text' => 'Optional reference showing what is currently on the bank\'s BVN record.'],
                ['key' => 'new_value', 'provider_param' => 'new_value', 'label' => 'Correct New Value Requested', 'type' => 'text', 'required' => true, 'conditional_on' => ['field' => 'field_to_modify', 'values' => ['', 'name', 'phone', 'address', 'gender', 'name_dob', 'name_and_dob', 'name_phone']], 'placeholder' => 'Exact corrected name, phone, address, or gender', 'help_text' => 'Enter the exact corrected spelling/value matching your valid government ID.'],
                ['key' => 'new_dob', 'provider_param' => 'dob', 'label' => 'Corrected Date of Birth', 'type' => 'date', 'required' => true, 'conditional_on' => ['field' => 'field_to_modify', 'values' => ['dob', 'name_dob', 'name_and_dob', 'dob_phone']], 'help_text' => 'Exact Date of Birth from your NPC birth certificate or valid passport.'],
                ['key' => 'email', 'provider_param' => 'email', 'label' => 'Customer Contact Email (Optional)', 'type' => 'email', 'required' => false, 'placeholder' => 'applicant@example.com', 'help_text' => 'Notification email for bank BVN verification updates.'],
                ['key' => 'phone', 'provider_param' => 'phone', 'label' => 'Contact Phone Number', 'type' => 'tel', 'required' => true, 'maxLength' => 11, 'placeholder' => '080...', 'help_text' => 'Reachable 11-digit Nigerian mobile number for follow-up.'],
                $fldReason,
            ],
        ];

        $allMods = array_merge($ninModCatalog, [$bvnModService]);
        $phase8Repaired = null;
        try {
            $phase8Repaired = $db->fetchOne('SELECT setting_key FROM system_settings WHERE setting_key = "phase8_nin_mod_schema_repaired" LIMIT 1');
        } catch (Throwable) {
        }
        $needsSchemaParityRepair = !$phase8Repaired;

        foreach ($allMods as $srv) {
            try {
                $existing = $db->fetchOne('SELECT id, category_id, provider_id, processing_type, manual_label, estimated_turnaround, required_fields, required_documents, form_schema, supported_notes, fulfilment_mode, routing_updated_at FROM service_catalogue WHERE service_key = :sk LIMIT 1', ['sk' => $srv['service_key']]);
                if (!$existing) {
                    $db->execute(
                        'INSERT INTO service_catalogue
                         (id, category_id, service_key, name, description, provider_id, endpoint, wholesale_cost, selling_price, required_fields, slip_type_supported, is_active, processing_type, manual_label, estimated_turnaround, required_documents, form_schema, supported_notes)
                         VALUES
                         (:id, :cat, :sk, :nm, :desc, "2sureverify", :ep, :wc, :sp, :rf, 0, 1, "manual", "Manual Processing", :eta, :rdocs, :fschema, :notes)',
                        [
                            'id' => $srv['id'],
                            'cat' => $srv['category_id'],
                            'sk' => $srv['service_key'],
                            'nm' => $srv['name'],
                            'desc' => $srv['description'],
                            'ep' => $srv['endpoint'],
                            'wc' => $srv['wholesale_cost'],
                            'sp' => $srv['selling_price'],
                            'rf' => json_encode($srv['required_fields']),
                            'eta' => $srv['estimated_turnaround'],
                            'rdocs' => json_encode($srv['required_documents']),
                            'fschema' => json_encode($srv['form_schema']),
                            'notes' => $srv['supported_notes'],
                        ]
                    );
                    $applied[] = 'mod_insert:' . $srv['service_key'];
                } else {
                    // Preserve admin-edited selling_price, is_active, wholesale_cost, and unified routing config
                    $isAdminRouted = !empty($existing['routing_updated_at'])
                        || (($existing['fulfilment_mode'] ?? '') === 'internal_manual')
                        || (($existing['provider_id'] ?? '') === 'hambak_manual');
                    $updCols = [];
                    $updParams = ['id' => $existing['id']];
                    if (!$isAdminRouted && ($existing['processing_type'] ?? '') !== 'manual') {
                        $updCols[] = 'processing_type = "manual"';
                    }
                    if ($existing['category_id'] !== $srv['category_id']) {
                        $updCols[] = 'category_id = :cat';
                        $updParams['cat'] = $srv['category_id'];
                    }
                    if (empty($existing['manual_label'])) {
                        $updCols[] = 'manual_label = :ml';
                        $updParams['ml'] = 'Manual Processing';
                    }
                    if (empty($existing['estimated_turnaround'])) {
                        $updCols[] = 'estimated_turnaround = :eta';
                        $updParams['eta'] = $srv['estimated_turnaround'];
                    }

                    // Normalize/upgrade existing required_documents metadata
                    $curDocs = is_string($existing['required_documents'] ?? null)
                        ? json_decode((string)$existing['required_documents'], true)
                        : ($existing['required_documents'] ?? null);
                    if (empty($curDocs) || !is_array($curDocs)) {
                        $updCols[] = 'required_documents = :rdocs';
                        $updParams['rdocs'] = json_encode($srv['required_documents']);
                    } else {
                        $docChanged = false;
                        $srvDocMap = [];
                        foreach ($srv['required_documents'] as $sd) {
                            $srvDocMap[$sd['key']] = $sd;
                        }
                        foreach ($curDocs as &$cd) {
                            if (!is_array($cd)) continue;
                            $dk = (string)($cd['key'] ?? '');
                            $defDoc = $srvDocMap[$dk] ?? null;
                            if (empty($cd['provider_file_param'])) {
                                $cd['provider_file_param'] = $defDoc['provider_file_param'] ?? $dk;
                                $docChanged = true;
                            }
                            if (empty($cd['accepted_formats'])) {
                                $cd['accepted_formats'] = $defDoc['accepted_formats'] ?? ['JPG', 'PNG', 'WEBP', 'PDF'];
                                $docChanged = true;
                            }
                            if (empty($cd['max_size_mb'])) {
                                $cd['max_size_mb'] = $defDoc['max_size_mb'] ?? 5;
                                $docChanged = true;
                            }
                        }
                        unset($cd);
                        if ($docChanged) {
                            $updCols[] = 'required_documents = :rdocs';
                            $updParams['rdocs'] = json_encode(array_values($curDocs));
                        }
                    }

                    // Normalize/upgrade existing form_schema metadata ('helper' -> 'help_text', provider_param, conditional new_dob)
                    $curSchema = is_string($existing['form_schema'] ?? null)
                        ? json_decode((string)$existing['form_schema'], true)
                        : ($existing['form_schema'] ?? null);
                    if (empty($curSchema) || !is_array($curSchema)) {
                        $updCols[] = 'form_schema = :fschema';
                        $updParams['fschema'] = json_encode($srv['form_schema']);
                    } else {
                        $schemaChanged = false;
                        $srvFieldMap = [];
                        foreach ($srv['form_schema'] as $sf) {
                            $srvFieldMap[$sf['key']] = $sf;
                        }
                        $seenKeys = [];
                        $legacyBvnUpgrade = false;
                        foreach ($curSchema as &$cf) {
                            if (!is_array($cf)) continue;
                            $fk = (string)($cf['key'] ?? '');
                            $seenKeys[$fk] = true;
                            $defFld = $srvFieldMap[$fk] ?? null;
                            if (isset($cf['helper']) && empty($cf['help_text'])) {
                                $cf['help_text'] = $cf['helper'];
                                unset($cf['helper']);
                                $schemaChanged = true;
                            } elseif (empty($cf['help_text']) && !empty($defFld['help_text'])) {
                                $cf['help_text'] = $defFld['help_text'];
                                $schemaChanged = true;
                            }
                            if (empty($cf['provider_param'])) {
                                $cf['provider_param'] = $defFld['provider_param'] ?? $fk;
                                $schemaChanged = true;
                            }
                            if (!empty($defFld['maxLength']) && empty($cf['maxLength'])) {
                                $cf['maxLength'] = $defFld['maxLength'];
                                $schemaChanged = true;
                            }
                            if ($srv['service_key'] === 'bvn_modification' && $fk === 'field_to_modify' && !empty($defFld['options'])) {
                                $existingOptVals = array_map(
                                    static fn ($o) => is_array($o) ? (string)($o['value'] ?? '') : (string)$o,
                                    is_array($cf['options'] ?? null) ? $cf['options'] : []
                                );
                                if (!in_array('name_dob', $existingOptVals, true) || !in_array('name_phone', $existingOptVals, true) || !in_array('dob_phone', $existingOptVals, true)) {
                                    $cf['options'] = $defFld['options'];
                                    $schemaChanged = true;
                                    $legacyBvnUpgrade = true;
                                }
                            }
                            if ($srv['service_key'] === 'bvn_modification' && in_array($fk, ['new_value', 'new_dob'], true) && !empty($defFld['conditional_on'])) {
                                $curCondVals = is_array($cf['conditional_on']['values'] ?? null) ? $cf['conditional_on']['values'] : [];
                                if (empty($cf['conditional_on']) || !in_array('name_dob', $curCondVals, true)) {
                                    $cf['conditional_on'] = $defFld['conditional_on'];
                                    $cf['placeholder'] = $defFld['placeholder'] ?? ($cf['placeholder'] ?? '');
                                    $schemaChanged = true;
                                    $legacyBvnUpgrade = true;
                                }
                            }
                        }
                        unset($cf);
                        if ($legacyBvnUpgrade && empty($seenKeys['new_dob']) && !empty($srvFieldMap['new_dob'])) {
                            $curSchema[] = $srvFieldMap['new_dob'];
                            $schemaChanged = true;
                        }
                        if ($needsSchemaParityRepair) {
                            $curSchema = $srv['form_schema'];
                            $schemaChanged = true;
                        }
                        if ($schemaChanged) {
                            $updCols[] = 'form_schema = :fschema';
                            $updParams['fschema'] = json_encode(array_values($curSchema));
                        }
                    }

                    if ($needsSchemaParityRepair) {
                        $updCols[] = 'required_fields = :rfields';
                        $updParams['rfields'] = json_encode(array_values($srv['required_fields']));
                    }

                    if (empty($existing['supported_notes'])) {
                        $updCols[] = 'supported_notes = :notes';
                        $updParams['notes'] = $srv['supported_notes'];
                    }
                    if (!empty($updCols)) {
                        $db->execute(
                            'UPDATE service_catalogue SET ' . implode(', ', $updCols) . ' WHERE id = :id',
                            $updParams
                        );
                        $applied[] = 'mod_backfill:' . $srv['service_key'];
                    }
                }
            } catch (Throwable $e) {
                $errors[] = 'mod_srv:' . $srv['service_key'] . ' => ' . $e->getMessage();
            }
        }

        if ($needsSchemaParityRepair) {
            try {
                $p7gSync = self::syncManualCostSchemaAndDefaults($db);
                if (!empty($p7gSync['applied'])) {
                    $applied = array_merge($applied, $p7gSync['applied']);
                }
                if (!empty($p7gSync['errors'])) {
                    $errors = array_merge($errors, $p7gSync['errors']);
                }
            } catch (Throwable $e) {
                $errors[] = 'phase8_manual_cost_sync => ' . $e->getMessage();
            }
            if (empty($errors)) {
                try {
                    $db->execute(
                        'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
                         SELECT "set_p8_nin_mod_repair", "phase8_nin_mod_schema_repaired", NOW(), "catalog", "One-time Phase 8 schema parity & new_dob field reconciliation across modification services"
                         FROM DUAL
                         WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE setting_key = "phase8_nin_mod_schema_repaired")'
                    );
                    $applied[] = 'marker:phase8_nin_mod_schema_repaired';
                } catch (Throwable $e) {
                    $errors[] = 'marker:phase8 => ' . $e->getMessage();
                }
            }
        }

        // Phase 3 & 4: Ensure status history, webhook deliveries, backfill provider_service_mappings, and keep BVN bank tables in sync
        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS modification_status_history (
                    id VARCHAR(36) PRIMARY KEY,
                    request_id VARCHAR(36) NOT NULL,
                    previous_status VARCHAR(40) NULL,
                    new_status VARCHAR(40) NOT NULL,
                    actor_type ENUM("customer", "provider", "admin", "system") NOT NULL DEFAULT "system",
                    actor_id VARCHAR(36) NULL,
                    remarks TEXT NULL,
                    is_customer_visible TINYINT(1) NOT NULL DEFAULT 1,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_mod_hist_req (request_id, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS identity_webhook_deliveries (
                    id VARCHAR(36) PRIMARY KEY,
                    delivery_id VARCHAR(150) NOT NULL,
                    provider_id VARCHAR(50) NOT NULL DEFAULT "2sureverify",
                    reference VARCHAR(120) NULL,
                    transaction_id VARCHAR(120) NULL,
                    event_type VARCHAR(80) NULL,
                    status_received VARCHAR(64) NULL,
                    payload_hash VARCHAR(64) NOT NULL,
                    domain VARCHAR(32) NULL,
                    record_id VARCHAR(36) NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY uniq_iwd_prov_delivery (provider_id, delivery_id),
                    INDEX idx_iwd_delivery (delivery_id),
                    INDEX idx_iwd_prov_hash (provider_id, payload_hash),
                    INDEX idx_iwd_ref (reference),
                    INDEX idx_iwd_tx (transaction_id),
                    INDEX idx_iwd_created (created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
                 SELECT UUID(), s.provider_id, s.service_key, s.endpoint, NULL, s.wholesale_cost, s.is_active
                 FROM service_catalogue s
                 WHERE LOWER(COALESCE(s.fulfilment_mode, "")) <> "internal_manual"
                   AND LOWER(COALESCE(s.provider_id, "")) NOT IN ("hambak_manual", "internal_manual")
                   AND NOT EXISTS (
                       SELECT 1 FROM provider_service_mappings psm
                       WHERE psm.provider_id = s.provider_id AND psm.service_key = s.service_key
                   )'
            );
            // Reconcile bvn_modification_banks <-> modification_bvn_types while strictly preserving ACCESS BANK is_active = 0
            $db->execute(
                'INSERT INTO bvn_modification_banks (enrollment_type, bank_name, provider_cost, customer_price, is_active, display_order)
                 SELECT t.enrollment_type, t.label, t.wholesale_cost, t.selling_price,
                        CASE WHEN UPPER(t.enrollment_type) = "ACCESS BANK" THEN 0 ELSE t.is_active END,
                        50
                 FROM modification_bvn_types t
                 WHERE NOT EXISTS (
                     SELECT 1 FROM bvn_modification_banks b WHERE UPPER(b.enrollment_type) = UPPER(t.enrollment_type)
                 )'
            );
            $db->execute(
                'INSERT INTO modification_bvn_types (id, enrollment_type, label, wholesale_cost, selling_price, is_active, provider_synced_at)
                 SELECT CONCAT("bvnt_", SUBSTRING(MD5(LOWER(b.enrollment_type)), 1, 12)),
                        b.enrollment_type, b.bank_name, b.provider_cost, b.customer_price,
                        CASE WHEN UPPER(b.enrollment_type) = "ACCESS BANK" THEN 0 ELSE b.is_active END,
                        NULL
                 FROM bvn_modification_banks b
                 WHERE NOT EXISTS (
                     SELECT 1 FROM modification_bvn_types t WHERE UPPER(t.enrollment_type) = UPPER(b.enrollment_type)
                 )'
            );
        } catch (Throwable $e) {
            $errors[] = 'phase3_sync => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncModificationCatalog');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    public static function syncEnrolmentCatalog(Database $db, bool $force = false): array
    {
        static $enrSynced = false;
        if ($enrSynced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $enrSynced = true;
        if (!$force && self::isStampFresh('schemasync_syncEnrolmentCatalog', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        // 1. Ensure Stage 4 & Phase 4 metadata columns on service_catalogue exist
        $catCols = [
            'processing_type' => 'ADD COLUMN processing_type ENUM("instant", "manual") NOT NULL DEFAULT "instant"',
            'manual_label' => 'ADD COLUMN manual_label VARCHAR(80) NULL DEFAULT "Manual Processing"',
            'estimated_turnaround' => 'ADD COLUMN estimated_turnaround VARCHAR(150) NULL',
            'required_documents' => 'ADD COLUMN required_documents JSON NULL',
            'form_schema' => 'ADD COLUMN form_schema JSON NULL',
            'supported_notes' => 'ADD COLUMN supported_notes TEXT NULL',
            'is_refundable' => 'ADD COLUMN is_refundable TINYINT(1) NOT NULL DEFAULT 1',
        ];
        foreach ($catCols as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "service_catalogue" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE service_catalogue {$clause}");
                    $applied[] = "col:service_catalogue.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:service_catalogue.{$col} => " . $e->getMessage();
            }
        }

        // 2. Ensure Stage 4 enrolment tables exist
        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS enrolment_orders (
                    id VARCHAR(36) PRIMARY KEY,
                    order_number VARCHAR(64) NOT NULL UNIQUE,
                    user_id VARCHAR(36) NOT NULL,
                    enrolment_type ENUM("NIN_ADULT", "NIN_CHILD", "NIN_ARRANGEMENT", "BVN_ENROLMENT", "BVN_ARRANGEMENT") NOT NULL DEFAULT "NIN_ADULT",
                    identity_domain ENUM("NIN", "BVN") NOT NULL DEFAULT "NIN",
                    service_key VARCHAR(100) NOT NULL,
                    service_name VARCHAR(191) NOT NULL,
                    applicant_name VARCHAR(191) NOT NULL,
                    applicant_phone_masked VARCHAR(40) NULL,
                    submitted_fields JSON NOT NULL,
                    supporting_documents JSON NULL,
                    document_review_checklist JSON NULL,
                    customer_price DECIMAL(15, 2) NOT NULL,
                    provider_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    profit DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    is_refundable TINYINT(1) NOT NULL DEFAULT 1,
                    provider_id VARCHAR(50) NOT NULL DEFAULT "2sureverify",
                    endpoint VARCHAR(150) NOT NULL,
                    payment_reference VARCHAR(120) NOT NULL UNIQUE,
                    refund_reference VARCHAR(120) NULL UNIQUE,
                    refunded_at DATETIME NULL,
                    provider_refunded TINYINT(1) NULL,
                    provider_refunded_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    idempotency_key VARCHAR(120) NULL,
                    provider_reference VARCHAR(120) NULL,
                    provider_transaction_id VARCHAR(120) NULL,
                    provider_status VARCHAR(64) NULL,
                    provider_remarks TEXT NULL,
                    provider_response JSON NULL,
                    admin_notes TEXT NULL,
                    requested_corrections TEXT NULL,
                    reviewed_by VARCHAR(100) NULL,
                    reviewed_at DATETIME NULL,
                    assigned_to VARCHAR(36) NULL,
                    assigned_staff_name VARCHAR(150) NULL,
                    assigned_at DATETIME NULL,
                    estimated_completion_text VARCHAR(150) NULL,
                    status ENUM("pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded") NOT NULL DEFAULT "pending",
                    completed_at DATETIME NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_eo_user (user_id),
                    INDEX idx_eo_domain_status (identity_domain, status),
                    INDEX idx_eo_prov_ref (provider_reference),
                    INDEX idx_eo_prov_tx (provider_transaction_id),
                    INDEX idx_eo_assigned (assigned_to),
                    UNIQUE KEY uniq_eo_user_idemp (user_id, idempotency_key),
                    INDEX idx_eo_created (created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS enrolment_status_history (
                    id VARCHAR(36) PRIMARY KEY,
                    order_id VARCHAR(36) NOT NULL,
                    previous_status VARCHAR(40) NULL,
                    new_status VARCHAR(40) NOT NULL,
                    actor_type ENUM("customer", "provider", "admin", "system") NOT NULL DEFAULT "system",
                    actor_id VARCHAR(36) NULL,
                    remarks TEXT NULL,
                    is_customer_visible TINYINT(1) NOT NULL DEFAULT 1,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_enr_hist_order (order_id, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS identity_webhook_deliveries (
                    id VARCHAR(36) PRIMARY KEY,
                    delivery_id VARCHAR(150) NOT NULL,
                    provider_id VARCHAR(50) NOT NULL DEFAULT "2sureverify",
                    reference VARCHAR(120) NULL,
                    transaction_id VARCHAR(120) NULL,
                    event_type VARCHAR(80) NULL,
                    status_received VARCHAR(64) NULL,
                    payload_hash VARCHAR(64) NOT NULL,
                    domain VARCHAR(32) NULL,
                    record_id VARCHAR(36) NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY uniq_iwd_prov_delivery (provider_id, delivery_id),
                    INDEX idx_iwd_delivery (delivery_id),
                    INDEX idx_iwd_prov_hash (provider_id, payload_hash),
                    INDEX idx_iwd_ref (reference),
                    INDEX idx_iwd_tx (transaction_id),
                    INDEX idx_iwd_created (created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS enrolment_sample_documents (
                    id VARCHAR(36) PRIMARY KEY,
                    service_key VARCHAR(100) NOT NULL,
                    title VARCHAR(191) NOT NULL,
                    description TEXT NULL,
                    original_name VARCHAR(255) NOT NULL,
                    stored_name VARCHAR(255) NOT NULL,
                    mime_type VARCHAR(100) NOT NULL,
                    file_size INT NOT NULL DEFAULT 0,
                    file_path VARCHAR(500) NOT NULL,
                    is_active TINYINT(1) NOT NULL DEFAULT 1,
                    created_by VARCHAR(36) NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_esd_skey (service_key)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $enrResultCols = [
                'result_document_id' => 'ADD COLUMN result_document_id VARCHAR(36) NULL',
                'result_source' => 'ADD COLUMN result_source VARCHAR(32) NULL',
                'provider_tracking_id' => 'ADD COLUMN provider_tracking_id VARCHAR(150) NULL',
                'result_payload' => 'ADD COLUMN result_payload JSON NULL',
                'result_retrieval_status' => 'ADD COLUMN result_retrieval_status VARCHAR(32) NULL',
                'result_retrieval_error' => 'ADD COLUMN result_retrieval_error TEXT NULL',
                'result_retrieved_at' => 'ADD COLUMN result_retrieved_at DATETIME NULL',
                'additional_info_history' => 'ADD COLUMN additional_info_history JSON NULL',
                'provider_transaction_id' => 'ADD COLUMN provider_transaction_id VARCHAR(120) NULL',
                'is_refundable' => 'ADD COLUMN is_refundable TINYINT(1) NOT NULL DEFAULT 1',
                'provider_refunded' => 'ADD COLUMN provider_refunded TINYINT(1) NULL',
                'provider_refunded_amount' => 'ADD COLUMN provider_refunded_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00',
                'assigned_to' => 'ADD COLUMN assigned_to VARCHAR(36) NULL',
                'assigned_staff_name' => 'ADD COLUMN assigned_staff_name VARCHAR(150) NULL',
                'assigned_at' => 'ADD COLUMN assigned_at DATETIME NULL',
                'document_review_checklist' => 'ADD COLUMN document_review_checklist JSON NULL',
                'requested_corrections' => 'ADD COLUMN requested_corrections TEXT NULL',
                'refunded_at' => 'ADD COLUMN refunded_at DATETIME NULL',
            ];
            foreach ($enrResultCols as $col => $clause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "enrolment_orders" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE enrolment_orders {$clause}");
                    $applied[] = "col:enrolment_orders.{$col}";
                }
            }
            try {
                $eoStatusCol = $db->fetchOne(
                    'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "enrolment_orders" AND COLUMN_NAME = "status"'
                );
                if ($eoStatusCol && (!str_contains((string)($eoStatusCol['COLUMN_TYPE'] ?? ''), 'under_review') || !str_contains((string)($eoStatusCol['COLUMN_TYPE'] ?? ''), 'cancelled'))) {
                    $db->execute('ALTER TABLE enrolment_orders MODIFY COLUMN status ENUM("pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded", "cancelled") NOT NULL DEFAULT "pending"');
                    $applied[] = 'enum:enrolment_orders.status';
                }
            } catch (Throwable) {
            }
        } catch (Throwable $e) {
            $errors[] = 'enr_tables => ' . $e->getMessage();
        }

        // 3. Ensure Enrolment category exists
        try {
            $db->execute(
                'INSERT INTO service_categories (id, code, name, icon, display_order, is_active)
                 VALUES ("cat_enr", "enrolment", "Enrolment", "FilePlus", 6, 1)
                 ON DUPLICATE KEY UPDATE name = VALUES(name), code = VALUES(code)'
            );
        } catch (Throwable $e) {
            $errors[] = 'enr_category => ' . $e->getMessage();
        }

        // 4. Confirmed 2SureVerify NIN Enrolment services (explicitly NIN Enrolment despite "bvn" in endpoint filenames)
        $docPassportAdult = [
            'key' => 'passport_photo',
            'provider_file_param' => 'passport',
            'label' => 'Applicant White-Background Passport Photograph',
            'required' => true,
            'accepted_formats' => ['JPG', 'PNG', 'WEBP'],
            'max_size_mb' => 5,
            'description' => 'Clear recent colour passport photograph on a plain white background (face centred, no glasses/headgear unless religious).',
        ];
        $docValidIdAdult = [
            'key' => 'valid_id',
            'provider_file_param' => '',
            'label' => 'Supporting Identification / Birth Record',
            'required' => true,
            'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'],
            'max_size_mb' => 5,
            'description' => 'Birth Certificate, Sworn Declaration of Age, International Passport, Voter\'s Card, or Driver\'s Licence.',
        ];
        $docAddressProof = [
            'key' => 'address_proof',
            'provider_file_param' => '',
            'label' => 'Proof of Address / Utility Bill (Optional)',
            'required' => false,
            'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'],
            'max_size_mb' => 5,
            'description' => 'Optional recent utility bill or tenancy document confirming residential address.',
        ];

        $docPassportChild = [
            'key' => 'passport_photo',
            'provider_file_param' => 'passport',
            'label' => 'Child White-Background Passport Photograph',
            'required' => true,
            'accepted_formats' => ['JPG', 'PNG', 'WEBP'],
            'max_size_mb' => 5,
            'description' => 'Clear recent passport photograph of the child on a plain white background.',
        ];
        $docBirthCertChild = [
            'key' => 'birth_certificate',
            'provider_file_param' => '',
            'label' => 'Child NPC Birth Certificate / Hospital Birth Record',
            'required' => true,
            'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'],
            'max_size_mb' => 5,
            'description' => 'Official National Population Commission (NPC) birth certificate or hospital birth record for the child.',
        ];
        $docParentNinSlip = [
            'key' => 'parent_nin_slip',
            'provider_file_param' => '',
            'label' => 'Parent / Legal Guardian NIN Slip',
            'required' => true,
            'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'],
            'max_size_mb' => 5,
            'description' => 'Clear copy of the authorizing parent or legal guardian\'s valid NIN slip.',
        ];

        $enrolmentServices = [
            [
                'id' => 'srv_enr_nin_adult',
                'category_id' => 'cat_enr',
                'service_key' => 'bvn_enroll_adult',
                'name' => 'NIN Enrolment (Adult)',
                'description' => 'Manual National Identification Number (NIN) enrolment processing for adult applicants (16 years and above) with verified biodata and supporting identification.',
                'endpoint' => '/api/v1/bvn_enroll_adult.php',
                'wholesale_cost' => 10000.00,
                'selling_price' => 15000.00,
                'estimated_turnaround' => '3 – 7 Business Days (Manual Processing)',
                'supported_notes' => "Ensure applicant title, full names, date of birth, town, email, and state/LGA match supporting birth/identity documents exactly.\nThis is a Manual Processing NIN Enrolment request — status remains Pending until completed.",
                'required_fields' => ['title', 'first_name', 'last_name', 'dob', 'gender', 'phone', 'email', 'marital_status', 'state_of_origin', 'lga_of_origin', 'residence_address', 'residence_state', 'residence_lga', 'town'],
                'required_documents' => [$docPassportAdult, $docValidIdAdult, $docAddressProof],
                'form_schema' => [
                    ['key' => 'title', 'provider_param' => 'title', 'label' => 'Title', 'type' => 'select', 'required' => true, 'help_text' => 'Applicant formal title.', 'options' => [['value' => 'Mr', 'label' => 'Mr'], ['value' => 'Mrs', 'label' => 'Mrs'], ['value' => 'Miss', 'label' => 'Miss'], ['value' => 'Ms', 'label' => 'Ms'], ['value' => 'Dr', 'label' => 'Dr'], ['value' => 'Alhaji', 'label' => 'Alhaji'], ['value' => 'Chief', 'label' => 'Chief']]],
                    ['key' => 'first_name', 'provider_param' => 'first_name', 'label' => 'First Name', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Ibrahim', 'help_text' => 'Applicant legal first name matching supporting identification.'],
                    ['key' => 'middle_name', 'provider_param' => 'middle_name', 'label' => 'Middle Name (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'e.g., Musa', 'help_text' => 'Leave blank if the applicant has no middle name.'],
                    ['key' => 'last_name', 'provider_param' => 'surname', 'label' => 'Surname / Last Name', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Adeyemi', 'help_text' => 'Applicant legal surname / family name.'],
                    ['key' => 'dob', 'provider_param' => 'dob', 'label' => 'Date of Birth', 'type' => 'date', 'required' => true, 'help_text' => 'Adult applicant date of birth (16 years and above).'],
                    ['key' => 'gender', 'provider_param' => 'gender', 'label' => 'Gender', 'type' => 'select', 'required' => true, 'help_text' => 'Applicant biological gender.', 'options' => [['value' => 'Male', 'label' => 'Male'], ['value' => 'Female', 'label' => 'Female']]],
                    ['key' => 'phone', 'provider_param' => 'phone', 'label' => 'Active Phone Number', 'type' => 'tel', 'required' => true, 'maxLength' => 11, 'placeholder' => 'e.g., 08031234567', 'help_text' => '11-digit Nigerian mobile number reachable for enrolment updates.'],
                    ['key' => 'email', 'provider_param' => 'email', 'label' => 'Contact Email Address', 'type' => 'email', 'required' => true, 'placeholder' => 'applicant@example.com', 'help_text' => 'Active email address for NIN tracking and digital slip notification.'],
                    ['key' => 'marital_status', 'provider_param' => '', 'label' => 'Marital Status', 'type' => 'select', 'required' => true, 'help_text' => 'Current marital status of the adult applicant.', 'options' => [['value' => 'Single', 'label' => 'Single'], ['value' => 'Married', 'label' => 'Married'], ['value' => 'Divorced', 'label' => 'Divorced'], ['value' => 'Widowed', 'label' => 'Widowed']]],
                    ['key' => 'state_of_origin', 'provider_param' => 'state_of_origin', 'label' => 'State of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Kano', 'help_text' => 'Applicant indigene state of origin.'],
                    ['key' => 'lga_of_origin', 'provider_param' => 'lga_of_origin', 'label' => 'LGA of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Nassarawa', 'help_text' => 'Local Government Area of origin.'],
                    ['key' => 'residence_address', 'provider_param' => 'address', 'label' => 'Residential Street Address', 'type' => 'text', 'required' => true, 'placeholder' => 'House no., street name, area', 'help_text' => 'Full current residential address in Nigeria.'],
                    ['key' => 'town', 'provider_param' => 'town', 'label' => 'Town / City of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Ikeja', 'help_text' => 'Town or city of current residence.'],
                    ['key' => 'residence_state', 'provider_param' => 'state', 'label' => 'State of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Lagos', 'help_text' => 'State where the applicant currently resides.'],
                    ['key' => 'residence_lga', 'provider_param' => 'lga', 'label' => 'LGA of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Ikeja', 'help_text' => 'Local Government Area of current residence.'],
                    ['key' => 'notes', 'provider_param' => '', 'label' => 'Additional Processing Notes (Optional)', 'type' => 'textarea', 'required' => false, 'placeholder' => 'Any helpful context for our NIN enrolment team', 'help_text' => 'Optional notes or scheduling details.'],
                ],
            ],
            [
                'id' => 'srv_enr_nin_child',
                'category_id' => 'cat_enr',
                'service_key' => 'bvn_enroll_child',
                'name' => 'NIN Enrolment (Child)',
                'description' => 'Manual National Identification Number (NIN) enrolment processing for minors / children under 16 years linked to a verified parent or legal guardian NIN.',
                'endpoint' => '/api/v1/bvn_enroll_child.php',
                'wholesale_cost' => 8000.00,
                'selling_price' => 12000.00,
                'estimated_turnaround' => '3 – 7 Business Days (Manual Processing)',
                'supported_notes' => "Child NIN Enrolment requires full names (including middle name), parent/guardian NIN, and NPC Birth Certificate.\nThis is a Manual Processing NIN Enrolment request — status remains Pending until completed.",
                'required_fields' => ['title', 'first_name', 'middle_name', 'last_name', 'dob', 'gender', 'parent_nin', 'parent_name', 'parent_relationship', 'phone', 'email', 'state_of_origin', 'lga_of_origin', 'residence_address', 'town', 'residence_state', 'residence_lga'],
                'required_documents' => [$docPassportChild, $docBirthCertChild, $docParentNinSlip],
                'form_schema' => [
                    ['key' => 'title', 'provider_param' => 'title', 'label' => 'Title', 'type' => 'select', 'required' => true, 'help_text' => 'Child formal title.', 'options' => [['value' => 'Master', 'label' => 'Master'], ['value' => 'Miss', 'label' => 'Miss']]],
                    ['key' => 'first_name', 'provider_param' => 'first_name', 'label' => 'Child First Name', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Amina', 'help_text' => 'Child legal first name matching NPC birth certificate.'],
                    ['key' => 'middle_name', 'provider_param' => 'middle_name', 'label' => 'Child Middle Name', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Bello', 'help_text' => 'Child middle name (required for Child NIN Enrolment).'],
                    ['key' => 'last_name', 'provider_param' => 'surname', 'label' => 'Child Surname / Last Name', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Yusuf', 'help_text' => 'Child family surname matching parent record.'],
                    ['key' => 'dob', 'provider_param' => 'dob', 'label' => 'Child Date of Birth', 'type' => 'date', 'required' => true, 'help_text' => 'Exact Date of Birth printed on the child\'s birth certificate (under 18 years).'],
                    ['key' => 'gender', 'provider_param' => 'gender', 'label' => 'Child Gender', 'type' => 'select', 'required' => true, 'help_text' => 'Child biological gender.', 'options' => [['value' => 'Male', 'label' => 'Male'], ['value' => 'Female', 'label' => 'Female']]],
                    ['key' => 'parent_nin', 'provider_param' => '', 'label' => 'Parent / Guardian 11-Digit NIN', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => 'Enter 11-digit parent NIN', 'help_text' => 'Active 11-digit NIN of the authorizing parent or legal guardian.'],
                    ['key' => 'parent_name', 'provider_param' => '', 'label' => 'Parent / Guardian Full Name', 'type' => 'text', 'required' => true, 'placeholder' => 'Full name as on Parent NIN slip', 'help_text' => 'Exact full name of the parent or legal guardian.'],
                    ['key' => 'parent_relationship', 'provider_param' => '', 'label' => 'Relationship to Child', 'type' => 'select', 'required' => true, 'help_text' => 'Authorizing guardian relationship.', 'options' => [['value' => 'Father', 'label' => 'Father'], ['value' => 'Mother', 'label' => 'Mother'], ['value' => 'Legal Guardian', 'label' => 'Legal Guardian']]],
                    ['key' => 'phone', 'provider_param' => 'phone', 'label' => 'Parent / Guardian Phone Number', 'type' => 'tel', 'required' => true, 'maxLength' => 11, 'placeholder' => 'e.g., 08031234567', 'help_text' => '11-digit Nigerian mobile number of the parent/guardian.'],
                    ['key' => 'email', 'provider_param' => 'email', 'label' => 'Parent / Guardian Email Address', 'type' => 'email', 'required' => true, 'placeholder' => 'parent@example.com', 'help_text' => 'Active email address for status notifications.'],
                    ['key' => 'state_of_origin', 'provider_param' => 'state_of_origin', 'label' => 'State of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Kaduna', 'help_text' => 'Child state of origin.'],
                    ['key' => 'lga_of_origin', 'provider_param' => 'lga_of_origin', 'label' => 'LGA of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Zaria', 'help_text' => 'Child Local Government Area of origin.'],
                    ['key' => 'residence_address', 'provider_param' => 'address', 'label' => 'Residential Street Address', 'type' => 'text', 'required' => true, 'placeholder' => 'House no., street name, area', 'help_text' => 'Full current residential address where the child lives.'],
                    ['key' => 'town', 'provider_param' => 'town', 'label' => 'Town / City of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Wuse', 'help_text' => 'Town or city where the child currently resides.'],
                    ['key' => 'residence_state', 'provider_param' => 'state', 'label' => 'State of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Abuja FCT', 'help_text' => 'State of current residence.'],
                    ['key' => 'residence_lga', 'provider_param' => 'lga', 'label' => 'LGA of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., AMAC', 'help_text' => 'LGA of current residence.'],
                    ['key' => 'notes', 'provider_param' => '', 'label' => 'Additional Processing Notes (Optional)', 'type' => 'textarea', 'required' => false, 'placeholder' => 'Any helpful context for our child NIN enrolment team', 'help_text' => 'Optional notes for manual verification officers.'],
                ],
            ],
        ];

        foreach ($enrolmentServices as $srv) {
            try {
                $existing = $db->fetchOne(
                    'SELECT id, category_id, name, provider_id, endpoint, processing_type, manual_label, estimated_turnaround, required_fields, required_documents, form_schema, supported_notes, fulfilment_mode, routing_updated_at FROM service_catalogue WHERE service_key = :sk LIMIT 1',
                    ['sk' => $srv['service_key']]
                );
                if (!$existing) {
                    $db->execute(
                        'INSERT INTO service_catalogue
                         (id, category_id, service_key, name, description, provider_id, endpoint, wholesale_cost, selling_price, required_fields, slip_type_supported, is_active, processing_type, manual_label, estimated_turnaround, required_documents, form_schema, supported_notes)
                         VALUES
                         (:id, :cat, :sk, :nm, :desc, "2sureverify", :ep, :wc, :sp, :rf, 0, 1, "manual", "Manual Processing", :eta, :rdocs, :fschema, :notes)',
                        [
                            'id' => $srv['id'],
                            'cat' => $srv['category_id'],
                            'sk' => $srv['service_key'],
                            'nm' => $srv['name'],
                            'desc' => $srv['description'],
                            'ep' => $srv['endpoint'],
                            'wc' => $srv['wholesale_cost'],
                            'sp' => $srv['selling_price'],
                            'rf' => json_encode($srv['required_fields']),
                            'eta' => $srv['estimated_turnaround'],
                            'rdocs' => json_encode($srv['required_documents']),
                            'fschema' => json_encode($srv['form_schema']),
                            'notes' => $srv['supported_notes'],
                        ]
                    );
                    $applied[] = 'enr_insert:' . $srv['service_key'];
                } else {
                    // Preserve admin-edited selling_price, is_active, wholesale_cost, instructions, and unified routing config;
                    // repair drifted provider_param/required fields/file params without overwriting admin routing choices
                    $isAdminRouted = !empty($existing['routing_updated_at'])
                        || (($existing['fulfilment_mode'] ?? '') === 'internal_manual')
                        || (($existing['provider_id'] ?? '') === 'hambak_manual');
                    $updCols = [];
                    $updParams = ['id' => $existing['id']];
                    if (!$isAdminRouted) {
                        if (($existing['processing_type'] ?? '') !== 'manual') {
                            $updCols[] = 'processing_type = "manual"';
                        }
                        if (empty($existing['provider_id'])) {
                            $updCols[] = 'provider_id = "2sureverify"';
                        }
                        if (empty($existing['endpoint'])) {
                            $updCols[] = 'endpoint = :ep';
                            $updParams['ep'] = $srv['endpoint'];
                        }
                    }

                    if ($existing['category_id'] !== 'cat_enr') {
                        $updCols[] = 'category_id = "cat_enr"';
                    }
                    if (stripos((string)($existing['name'] ?? ''), 'bvn') !== false || empty($existing['name'])) {
                        $updCols[] = 'name = :nm';
                        $updParams['nm'] = $srv['name'];
                    }
                    if (empty($existing['manual_label'])) {
                        $updCols[] = 'manual_label = "Manual Processing"';
                    }
                    if (empty($existing['estimated_turnaround'])) {
                        $updCols[] = 'estimated_turnaround = :eta';
                        $updParams['eta'] = $srv['estimated_turnaround'];
                    }
                    if (empty($existing['supported_notes'])) {
                        $updCols[] = 'supported_notes = :notes';
                        $updParams['notes'] = $srv['supported_notes'];
                    }
                    $curDocs = is_string($existing['required_documents'] ?? null)
                        ? json_decode((string)$existing['required_documents'], true)
                        : ($existing['required_documents'] ?? null);
                    $docsDrifted = empty($curDocs) || !is_array($curDocs);
                    if (!$docsDrifted) {
                        foreach ($curDocs as $cd) {
                            if (($cd['key'] ?? '') === 'passport_photo' && ($cd['provider_file_param'] ?? '') !== 'passport') {
                                $docsDrifted = true;
                                break;
                            }
                        }
                    }
                    if ($docsDrifted) {
                        $updCols[] = 'required_documents = :rdocs';
                        $updParams['rdocs'] = json_encode($srv['required_documents']);
                    }

                    $curSchema = is_string($existing['form_schema'] ?? null)
                        ? json_decode((string)$existing['form_schema'], true)
                        : ($existing['form_schema'] ?? null);
                    $schemaDrifted = empty($curSchema) || !is_array($curSchema);
                    if (!$schemaDrifted) {
                        $schemaMap = [];
                        foreach ($curSchema as $cs) {
                            if (is_array($cs) && !empty($cs['key'])) {
                                $schemaMap[$cs['key']] = $cs;
                            }
                        }
                        if (
                            !isset($schemaMap['title'])
                            || !isset($schemaMap['town'])
                            || (($schemaMap['last_name']['provider_param'] ?? '') !== 'surname')
                            || (($schemaMap['residence_address']['provider_param'] ?? '') !== 'address')
                            || (($schemaMap['residence_state']['provider_param'] ?? '') !== 'state')
                            || (($schemaMap['residence_lga']['provider_param'] ?? '') !== 'lga')
                            || empty($schemaMap['email']['required'])
                            || empty($schemaMap['town']['required'])
                            || ($srv['service_key'] === 'bvn_enroll_child' && empty($schemaMap['middle_name']['required']))
                        ) {
                            $schemaDrifted = true;
                        }
                    }
                    if ($schemaDrifted) {
                        $updCols[] = 'form_schema = :fschema';
                        $updCols[] = 'required_fields = :rf';
                        $updParams['fschema'] = json_encode($srv['form_schema']);
                        $updParams['rf'] = json_encode($srv['required_fields']);
                    }
                    if (!empty($updCols)) {
                        $db->execute(
                            'UPDATE service_catalogue SET ' . implode(', ', $updCols) . ' WHERE id = :id',
                            $updParams
                        );
                        $applied[] = 'enr_backfill:' . $srv['service_key'];
                    }
                }
            } catch (Throwable $e) {
                $errors[] = 'enr_srv:' . $srv['service_key'] . ' => ' . $e->getMessage();
            }
        }

        $accSync = self::syncAccountingSchema($db, true);
        $applied = array_merge($applied, $accSync['applied'] ?? []);
        $errors = array_merge($errors, $accSync['errors'] ?? []);

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncEnrolmentCatalog');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    public static function syncAdditionalServicesCatalog(Database $db, bool $force = false): array
    {
        static $addSynced = false;
        if ($addSynced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $addSynced = true;
        if (!$force && self::isStampFresh('schemasync_syncAdditionalServicesCatalog', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        // Ensure prerequisite tables & columns exist via modification sync
        self::syncModificationCatalog($db, $force);

        try {
            $db->execute(
                'INSERT INTO service_categories (id, code, name, icon, display_order, is_active)
                 VALUES ("cat_add", "additional_services", "Additional Services", "Layers", 7, 1)
                 ON DUPLICATE KEY UPDATE name = VALUES(name), code = VALUES(code)'
            );
        } catch (Throwable $e) {
            $errors[] = 'add_category => ' . $e->getMessage();
        }

        $docSupportOptional = [
            'key' => 'supporting_doc',
            'provider_file_param' => 'supporting_doc',
            'label' => 'Supporting Document / Slip (Optional)',
            'required' => false,
            'accepted_formats' => ['JPG', 'PNG', 'WEBP', 'PDF'],
            'max_size_mb' => 5,
            'description' => 'Optional copy of your existing NIN slip, tracking slip, or supporting verification document.',
        ];

        $additionalCatalog = [
            [
                'id' => 'srv_add_ipe_clearance',
                'category_id' => 'cat_add',
                'service_key' => 'ipe_clearance',
                'name' => 'IPE Clearance (Tracking Clearance)',
                'description' => 'Clear stuck or "In Processing Error" (IPE) NIMC tracking requests and retrieve resolved NIN / new tracking reference.',
                'endpoint' => '/api/v1/ipe_clearance.php',
                'wholesale_cost' => 300.00,
                'selling_price' => 600.00,
                'is_refundable' => 1,
                'estimated_turnaround' => '24 – 72 Hours (Subject to NIMC IPE queue)',
                'supported_notes' => 'Provide the exact NIMC Ticket / Tracking ID (1–20 alphanumeric characters) and select the applicable clearance category.',
                'required_fields' => ['ticket_id', 'sub_type'],
                'required_documents' => [$docSupportOptional],
                'form_schema' => [
                    ['key' => 'ticket_id', 'provider_param' => 'ticket_id', 'label' => 'NIMC Ticket / Tracking ID', 'type' => 'text', 'required' => true, 'maxLength' => 20, 'placeholder' => 'e.g., 0B1234567890XYZ', 'help_text' => '1 to 20 alphanumeric characters printed on your enrolment or modification slip.'],
                    ['key' => 'sub_type', 'provider_param' => 'sub_type', 'label' => 'Clearance Category', 'type' => 'select', 'required' => true, 'help_text' => 'Choose the category that matches your NIMC IPE issue.', 'options' => [
                        ['value' => 'normal', 'label' => 'Normal IPE Clearance'],
                        ['value' => 'nc_or_hit', 'label' => 'No Record / Biometric Hit (NC or Hit)'],
                        ['value' => 'block', 'label' => 'Blocked / Suspended IPE'],
                        ['value' => 'modification', 'label' => 'Modification IPE'],
                    ]],
                ],
            ],
            [
                'id' => 'srv_add_nin_validation',
                'category_id' => 'cat_add',
                'service_key' => 'nin_validation',
                'name' => 'NIN Validation & Synchronisation',
                'description' => 'Synchronise and validate unverified or mismatched NIMC NIN records across banks, SIM registration, passport, or portal errors.',
                'endpoint' => '/api/v1/validation.php',
                'wholesale_cost' => 700.00,
                'selling_price' => 1200.00,
                'is_refundable' => 1,
                'estimated_turnaround' => '24 – 72 Hours (Subject to NIMC backend sync)',
                'supported_notes' => 'Select the exact validation issue reported by your bank, telco, or portal.',
                'required_fields' => ['nin', 'sub_type'],
                'required_documents' => [$docSupportOptional],
                'form_schema' => [
                    ['key' => 'nin', 'provider_param' => 'nin', 'label' => '11-Digit NIN Number', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => 'Enter 11-digit NIN', 'help_text' => '11-digit National Identification Number requiring validation.'],
                    ['key' => 'sub_type', 'provider_param' => 'sub_type', 'label' => 'Validation Type', 'type' => 'select', 'required' => true, 'help_text' => 'Select the specific NIMC validation channel required.', 'options' => [
                        ['value' => 'fast', 'label' => 'Fast Validation'],
                        ['value' => 'no_record', 'label' => 'No Record Found'],
                        ['value' => 'sim', 'label' => 'SIM Registration Validation'],
                        ['value' => 'v.nin_validation', 'label' => 'Virtual NIN (vNIN) Validation'],
                        ['value' => 'update_records', 'label' => 'Update Records Sync'],
                        ['value' => 'bank_validation', 'label' => 'Bank / BVN Validation'],
                        ['value' => 'modification', 'label' => 'Post-Modification Validation'],
                        ['value' => 'photo_error', 'label' => 'Passport / Photo Error'],
                    ]],
                ],
            ],
            [
                'id' => 'srv_add_mod_clearance',
                'category_id' => 'cat_add',
                'service_key' => 'modification_clearance',
                'name' => 'Self-MOD IPE (Modification Clearance)',
                'description' => 'Clear pending NIMC self-service modification requests and retrieve updated NIN, new tracking ID, and official PDF/premium slip.',
                'endpoint' => '/api/v1/modification_clearance.php',
                'wholesale_cost' => 800.00,
                'selling_price' => 1500.00,
                'is_refundable' => 1,
                'estimated_turnaround' => '24 – 72 Hours (Subject to NIMC clearance)',
                'supported_notes' => 'Enter the Tracking ID generated by the NIMC Self-Service Modification portal and select what was modified. Official slip & PDF report are fetched automatically once completed.',
                'required_fields' => ['tracking_id', 'modification_type'],
                'required_documents' => [$docSupportOptional],
                'form_schema' => [
                    ['key' => 'tracking_id', 'provider_param' => 'tracking_id', 'label' => 'Self-Modification Tracking ID', 'type' => 'text', 'required' => true, 'maxLength' => 20, 'placeholder' => 'Enter 1–20 char tracking ID', 'help_text' => 'Alphanumeric tracking ID from your NIMC self-service modification submission.'],
                    ['key' => 'modification_type', 'provider_param' => 'modification_type', 'label' => 'Modification Category', 'type' => 'select', 'required' => true, 'help_text' => 'Select the biodata field modified on NIMC self-service.', 'options' => [
                        ['value' => 'name', 'label' => 'Name Correction'],
                        ['value' => 'dob', 'label' => 'Date of Birth Correction'],
                        ['value' => 'phone', 'label' => 'Phone Number Correction'],
                        ['value' => 'address', 'label' => 'Residential Address'],
                        ['value' => 'gender', 'label' => 'Gender Correction'],
                        ['value' => 'over_age', 'label' => 'Over-Age DOB Adjustment'],
                        ['value' => 'dob_name', 'label' => 'DOB & Name Combination'],
                        ['value' => 'name_phone', 'label' => 'Name & Phone Combination'],
                    ]],
                ],
            ],
            [
                'id' => 'srv_add_personalization',
                'category_id' => 'cat_add',
                'service_key' => 'nin_personalization',
                'name' => 'NIN Personalisation (Standard)',
                'description' => 'Retrieve NIN personalisation details and official slip using your NIMC enrolment Tracking ID. Note: Non-refundable once submitted.',
                'endpoint' => '/api/v1/personalization.php',
                'wholesale_cost' => 140.00,
                'selling_price' => 500.00,
                'is_refundable' => 0,
                'estimated_turnaround' => 'Instant – 24 Hours (Subject to NIMC response)',
                'supported_notes' => 'IMPORTANT — NON-REFUNDABLE SERVICE: Verify your Tracking ID carefully before submitting. Provider/NIMC does not refund personalisation fees if a tracking ID is invalid or fails.',
                'required_fields' => ['tracking_id'],
                'required_documents' => [],
                'form_schema' => [
                    ['key' => 'tracking_id', 'provider_param' => 'tracking_id', 'label' => 'NIMC Enrolment Tracking ID', 'type' => 'text', 'required' => true, 'maxLength' => 20, 'placeholder' => 'Enter 1–20 char tracking ID', 'help_text' => 'Double-check every character — this service is strictly non-refundable once submitted.'],
                ],
            ],
            [
                'id' => 'srv_add_personalization_2',
                'category_id' => 'cat_add',
                'service_key' => 'nin_personalization_2',
                'name' => 'NIN Personalisation V2 (Slip Tier)',
                'description' => 'Retrieve NIN personalisation record and downloadable slip format (Info, Standard, or Premium). Note: Non-refundable once submitted.',
                'endpoint' => '/api/v1/personalization_2.php',
                'wholesale_cost' => 140.00,
                'selling_price' => 450.00,
                'is_refundable' => 0,
                'estimated_turnaround' => 'Instant – 24 Hours (Subject to NIMC response)',
                'supported_notes' => 'IMPORTANT — NON-REFUNDABLE SERVICE: Double-check your Tracking ID before payment. Provider does not issue refunds for failed tracking lookups.',
                'required_fields' => ['tracking_id', 'type'],
                'required_documents' => [],
                'form_schema' => [
                    ['key' => 'tracking_id', 'provider_param' => 'tracking_id', 'label' => 'NIMC Enrolment Tracking ID', 'type' => 'text', 'required' => true, 'maxLength' => 20, 'placeholder' => 'Enter 1–20 char tracking ID', 'help_text' => 'Double-check every character — strictly non-refundable once submitted.'],
                    ['key' => 'type', 'provider_param' => 'type', 'label' => 'Personalisation Slip Type', 'type' => 'select', 'required' => true, 'help_text' => 'Choose the output slip format returned once personalisation succeeds.', 'options' => [
                        ['value' => 'info', 'label' => 'Information Slip'],
                        ['value' => 'standard', 'label' => 'Standard Slip'],
                        ['value' => 'premium', 'label' => 'Premium Slip'],
                    ]],
                ],
            ],
            [
                'id' => 'srv_add_npc_attestation',
                'category_id' => 'cat_add',
                'service_key' => 'npc_attestation',
                'name' => 'NPC Birth Attestation Certificate',
                'description' => 'National Population Commission (NPC) Birth Attestation application and digital PDF certificate retrieval.',
                'endpoint' => '/api/v1/npc_attestation.php',
                'wholesale_cost' => 21000.00,
                'selling_price' => 26000.00,
                'is_refundable' => 1,
                'estimated_turnaround' => '3 – 10 Business Days (Subject to NPC processing)',
                'supported_notes' => 'Provide complete Applicant, Father, and Mother biodata, dates of birth, residence, and origin details matching birth and NIN records.',
                'required_fields' => [
                    'nin', 'firstname', 'surname', 'dob', 'phone', 'email', 'state', 'lga', 'town', 'origin_state', 'origin_lga', 'address',
                    'father_firstname', 'father_surname', 'father_dob', 'father_state', 'father_lga', 'father_town', 'father_origin_state', 'father_origin_lga', 'father_address',
                    'mother_firstname', 'mother_surname', 'mother_dob', 'mother_state', 'mother_lga', 'mother_town', 'mother_origin_state', 'mother_origin_lga', 'mother_address',
                ],
                'required_documents' => [],
                'form_schema' => [
                    // Section 1: Applicant
                    ['key' => 'nin', 'section' => 'applicant', 'provider_param' => 'nin', 'label' => 'Applicant 11-Digit NIN', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => '11-digit NIN', 'help_text' => 'Applicant\'s existing National Identification Number.'],
                    ['key' => 'firstname', 'section' => 'applicant', 'provider_param' => 'firstname', 'label' => 'First Name', 'type' => 'text', 'required' => true, 'placeholder' => 'First name'],
                    ['key' => 'middlename', 'section' => 'applicant', 'provider_param' => 'middlename', 'label' => 'Middle Name (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Middle name'],
                    ['key' => 'surname', 'section' => 'applicant', 'provider_param' => 'surname', 'label' => 'Surname / Last Name', 'type' => 'text', 'required' => true, 'placeholder' => 'Surname'],
                    ['key' => 'dob', 'section' => 'applicant', 'provider_param' => 'dob', 'label' => 'Date of Birth', 'type' => 'date', 'required' => true],
                    ['key' => 'phone', 'section' => 'applicant', 'provider_param' => 'phone', 'label' => 'Contact Phone', 'type' => 'tel', 'required' => true, 'maxLength' => 11, 'placeholder' => '080...'],
                    ['key' => 'email', 'section' => 'applicant', 'provider_param' => 'email', 'label' => 'Contact Email', 'type' => 'email', 'required' => true, 'placeholder' => 'applicant@example.com'],
                    ['key' => 'address', 'section' => 'applicant', 'provider_param' => 'address', 'label' => 'Residential Street Address', 'type' => 'text', 'required' => true, 'placeholder' => 'House no., street name, area'],
                    ['key' => 'town', 'section' => 'applicant', 'provider_param' => 'town', 'label' => 'Town / City of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Ikeja'],
                    ['key' => 'state', 'section' => 'applicant', 'provider_param' => 'state', 'label' => 'State of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Lagos'],
                    ['key' => 'lga', 'section' => 'applicant', 'provider_param' => 'lga', 'label' => 'LGA of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Ikeja'],
                    ['key' => 'origin_state', 'section' => 'applicant', 'provider_param' => 'origin_state', 'label' => 'State of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Kano'],
                    ['key' => 'origin_lga', 'section' => 'applicant', 'provider_param' => 'origin_lga', 'label' => 'LGA of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'e.g., Nassarawa'],

                    // Section 2: Father
                    ['key' => 'father_firstname', 'section' => 'father', 'provider_param' => 'father_firstname', 'label' => 'Father\'s First Name', 'type' => 'text', 'required' => true, 'placeholder' => 'Father first name'],
                    ['key' => 'father_middlename', 'section' => 'father', 'provider_param' => 'father_middlename', 'label' => 'Father\'s Middle Name (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Father middle name'],
                    ['key' => 'father_surname', 'section' => 'father', 'provider_param' => 'father_surname', 'label' => 'Father\'s Surname', 'type' => 'text', 'required' => true, 'placeholder' => 'Father surname'],
                    ['key' => 'father_dob', 'section' => 'father', 'provider_param' => 'father_dob', 'label' => 'Father\'s Date of Birth', 'type' => 'date', 'required' => true],
                    ['key' => 'father_address', 'section' => 'father', 'provider_param' => 'father_address', 'label' => 'Father\'s Residential Address', 'type' => 'text', 'required' => true, 'placeholder' => 'Father street address'],
                    ['key' => 'father_town', 'section' => 'father', 'provider_param' => 'father_town', 'label' => 'Father\'s Town / City', 'type' => 'text', 'required' => true, 'placeholder' => 'Father town'],
                    ['key' => 'father_state', 'section' => 'father', 'provider_param' => 'father_state', 'label' => 'Father\'s State of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'Father state of residence'],
                    ['key' => 'father_lga', 'section' => 'father', 'provider_param' => 'father_lga', 'label' => 'Father\'s LGA of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'Father LGA of residence'],
                    ['key' => 'father_origin_state', 'section' => 'father', 'provider_param' => 'father_origin_state', 'label' => 'Father\'s State of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'Father state of origin'],
                    ['key' => 'father_origin_lga', 'section' => 'father', 'provider_param' => 'father_origin_lga', 'label' => 'Father\'s LGA of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'Father LGA of origin'],

                    // Section 3: Mother
                    ['key' => 'mother_firstname', 'section' => 'mother', 'provider_param' => 'mother_firstname', 'label' => 'Mother\'s First Name', 'type' => 'text', 'required' => true, 'placeholder' => 'Mother first name'],
                    ['key' => 'mother_middlename', 'section' => 'mother', 'provider_param' => 'mother_middlename', 'label' => 'Mother\'s Middle Name (Optional)', 'type' => 'text', 'required' => false, 'placeholder' => 'Mother middle name'],
                    ['key' => 'mother_surname', 'section' => 'mother', 'provider_param' => 'mother_surname', 'label' => 'Mother\'s Surname', 'type' => 'text', 'required' => true, 'placeholder' => 'Mother surname'],
                    ['key' => 'mother_dob', 'section' => 'mother', 'provider_param' => 'mother_dob', 'label' => 'Mother\'s Date of Birth', 'type' => 'date', 'required' => true],
                    ['key' => 'mother_address', 'section' => 'mother', 'provider_param' => 'mother_address', 'label' => 'Mother\'s Residential Address', 'type' => 'text', 'required' => true, 'placeholder' => 'Mother street address'],
                    ['key' => 'mother_town', 'section' => 'mother', 'provider_param' => 'mother_town', 'label' => 'Mother\'s Town / City', 'type' => 'text', 'required' => true, 'placeholder' => 'Mother town'],
                    ['key' => 'mother_state', 'section' => 'mother', 'provider_param' => 'mother_state', 'label' => 'Mother\'s State of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'Mother state of residence'],
                    ['key' => 'mother_lga', 'section' => 'mother', 'provider_param' => 'mother_lga', 'label' => 'Mother\'s LGA of Residence', 'type' => 'text', 'required' => true, 'placeholder' => 'Mother LGA of residence'],
                    ['key' => 'mother_origin_state', 'section' => 'mother', 'provider_param' => 'mother_origin_state', 'label' => 'Mother\'s State of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'Mother state of origin'],
                    ['key' => 'mother_origin_lga', 'section' => 'mother', 'provider_param' => 'mother_origin_lga', 'label' => 'Mother\'s LGA of Origin', 'type' => 'text', 'required' => true, 'placeholder' => 'Mother LGA of origin'],
                ],
            ],
            [
                'id' => 'srv_add_delinking',
                'category_id' => 'cat_add',
                'service_key' => 'nin_delinking',
                'name' => 'NIN Delinking / Email Retrieval',
                'description' => 'Retrieve the email address linked to an existing NIN profile or delink an unauthorised email/device.',
                'endpoint' => '/api/v1/delinking.php',
                'wholesale_cost' => 3500.00,
                'selling_price' => 5000.00,
                'is_refundable' => 1,
                'estimated_turnaround' => '2 – 7 Business Days (Subject to NIMC review)',
                'supported_notes' => 'Choose "Email Retrieval" to uncover the linked email, or "Delinking" (requires your new preferred email address).',
                'required_fields' => ['nin', 'sub_type'],
                'required_documents' => [$docSupportOptional],
                'form_schema' => [
                    ['key' => 'nin', 'provider_param' => 'nin', 'label' => '11-Digit NIN Number', 'type' => 'text', 'required' => true, 'maxLength' => 11, 'placeholder' => 'Enter 11-digit NIN'],
                    ['key' => 'sub_type', 'provider_param' => 'sub_type', 'label' => 'Service Mode', 'type' => 'select', 'required' => true, 'options' => [
                        ['value' => 'email_retrieval', 'label' => 'Email Retrieval Only'],
                        ['value' => 'delinking', 'label' => 'Delink & Link New Email'],
                    ]],
                    ['key' => 'email', 'provider_param' => 'email', 'label' => 'New Email Address (For Delinking)', 'type' => 'email', 'required' => true, 'conditional_on' => ['field' => 'sub_type', 'values' => ['delinking']], 'placeholder' => 'newemail@example.com', 'help_text' => 'Required when requesting NIN email delinking.'],
                ],
            ],
        ];

        foreach ($additionalCatalog as $srv) {
            try {
                $existing = $db->fetchOne(
                    'SELECT id, category_id, provider_id, processing_type, manual_label, estimated_turnaround, required_fields, required_documents, form_schema, supported_notes, is_refundable, fulfilment_mode, routing_updated_at FROM service_catalogue WHERE service_key = :sk LIMIT 1',
                    ['sk' => $srv['service_key']]
                );
                if (!$existing) {
                    $db->execute(
                        'INSERT INTO service_catalogue
                         (id, category_id, service_key, name, description, provider_id, endpoint, wholesale_cost, selling_price, required_fields, slip_type_supported, is_refundable, is_active, processing_type, manual_label, estimated_turnaround, required_documents, form_schema, supported_notes)
                         VALUES
                         (:id, :cat, :sk, :nm, :desc, "2sureverify", :ep, :wc, :sp, :rf, 0, :ir, 1, "manual", "Provider Async Processing", :eta, :rdocs, :fschema, :notes)',
                        [
                            'id' => $srv['id'],
                            'cat' => $srv['category_id'],
                            'sk' => $srv['service_key'],
                            'nm' => $srv['name'],
                            'desc' => $srv['description'],
                            'ep' => $srv['endpoint'],
                            'wc' => $srv['wholesale_cost'],
                            'sp' => $srv['selling_price'],
                            'rf' => json_encode($srv['required_fields']),
                            'ir' => (int)$srv['is_refundable'],
                            'eta' => $srv['estimated_turnaround'],
                            'rdocs' => json_encode($srv['required_documents']),
                            'fschema' => json_encode($srv['form_schema']),
                            'notes' => $srv['supported_notes'],
                        ]
                    );
                    $applied[] = 'add_insert:' . $srv['service_key'];
                } else {
                    $isAdminRouted = !empty($existing['routing_updated_at'])
                        || (($existing['fulfilment_mode'] ?? '') === 'internal_manual')
                        || (($existing['provider_id'] ?? '') === 'hambak_manual');
                    $updCols = [];
                    $updParams = ['id' => $existing['id']];
                    if (!$isAdminRouted && ($existing['processing_type'] ?? '') !== 'manual') {
                        $updCols[] = 'processing_type = "manual"';
                    }
                    if (($existing['category_id'] ?? '') !== 'cat_add') {
                        $updCols[] = 'category_id = "cat_add"';
                    }
                    if ((int)($existing['is_refundable'] ?? 1) !== (int)$srv['is_refundable']) {
                        $updCols[] = 'is_refundable = :ir';
                        $updParams['ir'] = (int)$srv['is_refundable'];
                    }
                    if (empty($existing['manual_label'])) {
                        $updCols[] = 'manual_label = "Provider Async Processing"';
                    }
                    if (empty($existing['estimated_turnaround'])) {
                        $updCols[] = 'estimated_turnaround = :eta';
                        $updParams['eta'] = $srv['estimated_turnaround'];
                    }
                    if (empty($existing['supported_notes'])) {
                        $updCols[] = 'supported_notes = :notes';
                        $updParams['notes'] = $srv['supported_notes'];
                    }
                    $curDocs = is_string($existing['required_documents'] ?? null)
                        ? json_decode((string)$existing['required_documents'], true)
                        : ($existing['required_documents'] ?? null);
                    if (!is_array($curDocs)) {
                        $updCols[] = 'required_documents = :rdocs';
                        $updParams['rdocs'] = json_encode($srv['required_documents']);
                    }
                    $curSchema = is_string($existing['form_schema'] ?? null)
                        ? json_decode((string)$existing['form_schema'], true)
                        : ($existing['form_schema'] ?? null);
                    $schemaDrifted = empty($curSchema) || !is_array($curSchema);
                    if (!$schemaDrifted && $srv['service_key'] === 'npc_attestation') {
                        $sMap = [];
                        foreach ($curSchema as $cs) {
                            if (is_array($cs) && !empty($cs['key'])) {
                                $sMap[$cs['key']] = $cs;
                            }
                        }
                        if (
                            !isset($sMap['father_dob'])
                            || !isset($sMap['mother_dob'])
                            || !isset($sMap['father_address'])
                            || !isset($sMap['mother_address'])
                            || !isset($sMap['father_origin_state'])
                            || !isset($sMap['mother_origin_state'])
                            || isset($sMap['father_nin'])
                            || empty($sMap['nin']['section'])
                        ) {
                            $schemaDrifted = true;
                        }
                    }
                    if ($schemaDrifted) {
                        $updCols[] = 'form_schema = :fschema';
                        $updCols[] = 'required_fields = :rf';
                        $updParams['fschema'] = json_encode($srv['form_schema']);
                        $updParams['rf'] = json_encode($srv['required_fields']);
                        if ($srv['service_key'] === 'npc_attestation') {
                            $updCols[] = 'required_documents = :rdocs_npc';
                            $updParams['rdocs_npc'] = json_encode($srv['required_documents']);
                        }
                    }
                    if (!empty($updCols)) {
                        $db->execute(
                            'UPDATE service_catalogue SET ' . implode(', ', $updCols) . ' WHERE id = :id',
                            $updParams
                        );
                        $applied[] = 'add_backfill:' . $srv['service_key'];
                    }
                }
            } catch (Throwable $e) {
                $errors[] = 'add_srv:' . $srv['service_key'] . ' => ' . $e->getMessage();
            }
        }

        try {
            $db->execute(
                'INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
                 SELECT UUID(), s.provider_id, s.service_key, s.endpoint, NULL, s.wholesale_cost, s.is_active
                 FROM service_catalogue s
                 WHERE LOWER(COALESCE(s.fulfilment_mode, "")) <> "internal_manual"
                   AND LOWER(COALESCE(s.provider_id, "")) NOT IN ("hambak_manual", "internal_manual")
                   AND NOT EXISTS (
                       SELECT 1 FROM provider_service_mappings psm
                       WHERE psm.provider_id = s.provider_id AND psm.service_key = s.service_key
                   )'
            );
        } catch (Throwable $e) {
            $errors[] = 'add_psm_sync => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncAdditionalServicesCatalog');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    public static function syncSecurityAndReferralSchema(Database $db, bool $force = false): array
    {
        static $syncedSecRef = false;
        if ($syncedSecRef && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $syncedSecRef = true;
        if (!$force && self::isStampFresh('schemasync_syncSecurityAndReferralSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        try {
            $roleCol = $db->fetchOne('SHOW COLUMNS FROM users LIKE "role"');
            if ($roleCol && stripos((string)($roleCol['Type'] ?? ''), 'enum') !== false) {
                $db->execute('ALTER TABLE users MODIFY COLUMN role VARCHAR(32) NOT NULL DEFAULT "customer"');
                $applied[] = 'col:users.role_varchar';
            }
        } catch (Throwable $e) {
            $errors[] = 'col:users.role => ' . $e->getMessage();
        }

        $userCols = [
            'assigned_dashboard' => 'ADD COLUMN assigned_dashboard VARCHAR(32) NULL AFTER role',
            'email_verification_required' => 'ADD COLUMN email_verification_required TINYINT(1) NOT NULL DEFAULT 0 AFTER email_verified',
            'email_verified_at' => 'ADD COLUMN email_verified_at DATETIME NULL AFTER email_verification_required',
            'kyc_level' => 'ADD COLUMN kyc_level INT NOT NULL DEFAULT 1',
            'phone_normalized' => 'ADD COLUMN phone_normalized VARCHAR(32) NULL',
            'token_version' => 'ADD COLUMN token_version INT NOT NULL DEFAULT 1',
            'assigned_permissions' => 'ADD COLUMN assigned_permissions TEXT NULL',
            'referred_by_user_id' => 'ADD COLUMN referred_by_user_id VARCHAR(36) NULL',
            'referral_source' => 'ADD COLUMN referral_source VARCHAR(64) NULL',
            'referral_campaign_code' => 'ADD COLUMN referral_campaign_code VARCHAR(64) NULL',
            'referral_bound_at' => 'ADD COLUMN referral_bound_at DATETIME NULL',
            'pin_failed_attempts' => 'ADD COLUMN pin_failed_attempts INT NOT NULL DEFAULT 0',
            'pin_locked_until' => 'ADD COLUMN pin_locked_until DATETIME NULL',
            'pin_set_at' => 'ADD COLUMN pin_set_at DATETIME NULL',
            'pin_updated_by_admin_at' => 'ADD COLUMN pin_updated_by_admin_at DATETIME NULL',
            'mfa_enabled' => 'ADD COLUMN mfa_enabled TINYINT(1) NOT NULL DEFAULT 0',
            'mfa_method' => 'ADD COLUMN mfa_method VARCHAR(24) NOT NULL DEFAULT "email_otp"',
            'last_login_at' => 'ADD COLUMN last_login_at DATETIME NULL',
            'last_login_ip' => 'ADD COLUMN last_login_ip VARCHAR(45) NULL',
            'must_change_password' => 'ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0',
            'password_reset_required_at' => 'ADD COLUMN password_reset_required_at DATETIME NULL',
            'password_reset_by' => 'ADD COLUMN password_reset_by VARCHAR(36) NULL',
            'password_last_changed_at' => 'ADD COLUMN password_last_changed_at DATETIME NULL',
        ];
        foreach ($userCols as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "users" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE users {$clause}");
                    $applied[] = "col:users.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:users.{$col} => " . $e->getMessage();
            }
        }

        // Safe backfill for phone_normalized (canonical 2348XXXXXXXXX / digits)
        try {
            $db->execute(
                'UPDATE users SET phone_normalized = CASE
                    WHEN REGEXP_REPLACE(phone_number, "[^0-9]", "") LIKE "0%" AND CHAR_LENGTH(REGEXP_REPLACE(phone_number, "[^0-9]", "")) = 11
                        THEN CONCAT("234", SUBSTRING(REGEXP_REPLACE(phone_number, "[^0-9]", ""), 2))
                    WHEN CHAR_LENGTH(REGEXP_REPLACE(phone_number, "[^0-9]", "")) = 10
                        THEN CONCAT("234", REGEXP_REPLACE(phone_number, "[^0-9]", ""))
                    ELSE REGEXP_REPLACE(phone_number, "[^0-9]", "")
                 END
                 WHERE (phone_normalized IS NULL OR phone_normalized = "") AND phone_number IS NOT NULL AND phone_number != ""'
            );
        } catch (Throwable) {
            // Fallback for MySQL 5.7/MariaDB without REGEXP_REPLACE
            try {
                $rows = $db->fetchAll('SELECT id, phone_number FROM users WHERE (phone_normalized IS NULL OR phone_normalized = "") AND phone_number IS NOT NULL LIMIT 500');
                foreach ($rows as $r) {
                    $digits = preg_replace('/\D/', '', (string)($r['phone_number'] ?? '')) ?? '';
                    if (strlen($digits) === 11 && str_starts_with($digits, '0')) {
                        $digits = '234' . substr($digits, 1);
                    } elseif (strlen($digits) === 10) {
                        $digits = '234' . $digits;
                    }
                    if ($digits !== '') {
                        $db->execute('UPDATE users SET phone_normalized = :pn WHERE id = :id', ['pn' => $digits, 'id' => $r['id']]);
                    }
                }
            } catch (Throwable) {
            }
        }

        $tables = [
            'user_sessions' => 'CREATE TABLE IF NOT EXISTS user_sessions (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                jti VARCHAR(64) NOT NULL UNIQUE,
                token_version INT NOT NULL DEFAULT 1,
                ip_address VARCHAR(45) NULL,
                user_agent VARCHAR(255) NULL,
                device_label VARCHAR(120) NULL,
                is_revoked TINYINT(1) NOT NULL DEFAULT 0,
                revoked_reason VARCHAR(120) NULL,
                revoked_at DATETIME NULL,
                last_seen_at DATETIME NULL,
                expires_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_us_user (user_id, is_revoked),
                INDEX idx_us_exp (expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'login_attempts' => 'CREATE TABLE IF NOT EXISTS login_attempts (
                id VARCHAR(36) PRIMARY KEY,
                identifier VARCHAR(191) NOT NULL,
                ip_address VARCHAR(45) NOT NULL,
                attempt_count INT NOT NULL DEFAULT 0,
                locked_until DATETIME NULL,
                last_attempt_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_la_ident_ip (identifier, ip_address),
                INDEX idx_la_locked (locked_until)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'mfa_challenges' => 'CREATE TABLE IF NOT EXISTS mfa_challenges (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                challenge_token VARCHAR(128) NOT NULL UNIQUE,
                method ENUM("email_otp", "totp") NOT NULL DEFAULT "email_otp",
                otp_hash VARCHAR(255) NULL,
                attempts INT NOT NULL DEFAULT 0,
                max_attempts INT NOT NULL DEFAULT 5,
                ip_address VARCHAR(45) NULL,
                user_agent VARCHAR(255) NULL,
                is_verified TINYINT(1) NOT NULL DEFAULT 0,
                expires_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_mfa_user (user_id, is_verified),
                INDEX idx_mfa_exp (expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'user_mfa_configs' => 'CREATE TABLE IF NOT EXISTS user_mfa_configs (
                user_id VARCHAR(36) PRIMARY KEY,
                totp_secret_encrypted TEXT NULL,
                totp_enabled TINYINT(1) NOT NULL DEFAULT 0,
                email_otp_enabled TINYINT(1) NOT NULL DEFAULT 0,
                recovery_codes_hash JSON NULL,
                enabled_at DATETIME NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'pin_reset_requests' => 'CREATE TABLE IF NOT EXISTS pin_reset_requests (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                email VARCHAR(191) NOT NULL,
                otp_hash VARCHAR(255) NOT NULL,
                attempts INT NOT NULL DEFAULT 0,
                max_attempts INT NOT NULL DEFAULT 5,
                is_used TINYINT(1) NOT NULL DEFAULT 0,
                expires_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_prr_user (user_id, is_used),
                INDEX idx_prr_exp (expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'referral_campaigns' => 'CREATE TABLE IF NOT EXISTS referral_campaigns (
                id VARCHAR(36) PRIMARY KEY,
                campaign_code VARCHAR(64) NOT NULL UNIQUE,
                name VARCHAR(150) NOT NULL,
                description TEXT NULL,
                reward_mode VARCHAR(32) NOT NULL DEFAULT "fixed",
                reward_value DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                points_bonus INT NOT NULL DEFAULT 0,
                min_spend DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                budget_cap DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                spent_budget DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                starts_at DATETIME NULL,
                ends_at DATETIME NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_by VARCHAR(36) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_rc_active (is_active, starts_at, ends_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'referral_tiers' => 'CREATE TABLE IF NOT EXISTS referral_tiers (
                id VARCHAR(36) PRIMARY KEY,
                tier_key VARCHAR(50) NOT NULL UNIQUE,
                name VARCHAR(100) NOT NULL,
                min_qualified_referrals INT NOT NULL DEFAULT 0,
                min_referred_volume DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                reward_multiplier DECIMAL(8, 4) NOT NULL DEFAULT 1.0000,
                bonus_cash DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                bonus_points INT NOT NULL DEFAULT 0,
                reseller_only TINYINT(1) NOT NULL DEFAULT 0,
                display_order INT NOT NULL DEFAULT 1,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'referrals' => 'CREATE TABLE IF NOT EXISTS referrals (
                id VARCHAR(36) PRIMARY KEY,
                referrer_user_id VARCHAR(36) NOT NULL,
                referred_user_id VARCHAR(36) NOT NULL UNIQUE,
                referral_code_used VARCHAR(64) NOT NULL,
                attribution_channel VARCHAR(32) NOT NULL DEFAULT "referral_link",
                campaign_code VARCHAR(64) NULL,
                risk_fingerprint VARCHAR(128) NULL,
                signup_ip VARCHAR(45) NULL,
                status ENUM("registered", "qualified", "flagged", "blocked") NOT NULL DEFAULT "registered",
                flag_reason TEXT NULL,
                qualifying_tx_count INT NOT NULL DEFAULT 0,
                qualifying_spend_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                reward_earned_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                qualified_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_ref_referrer (referrer_user_id, status),
                INDEX idx_ref_campaign (campaign_code),
                INDEX idx_ref_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'referral_balances' => 'CREATE TABLE IF NOT EXISTS referral_balances (
                user_id VARCHAR(36) PRIMARY KEY,
                pending_balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                available_balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                reserved_for_withdrawal DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                transferred_to_wallet_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                total_withdrawn DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                reversed_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                points_balance INT NOT NULL DEFAULT 0,
                points_redeemed_total INT NOT NULL DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'referral_rewards' => 'CREATE TABLE IF NOT EXISTS referral_rewards (
                id VARCHAR(36) PRIMARY KEY,
                referrer_user_id VARCHAR(36) NOT NULL,
                referred_user_id VARCHAR(36) NOT NULL,
                referral_id VARCHAR(36) NULL,
                campaign_code VARCHAR(64) NULL,
                service_category VARCHAR(64) NOT NULL,
                service_key VARCHAR(100) NULL,
                source_reference VARCHAR(120) NOT NULL UNIQUE,
                gross_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                wholesale_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                gateway_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                net_margin DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                reward_mode VARCHAR(32) NOT NULL DEFAULT "fixed",
                reward_cash DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                reward_points INT NOT NULL DEFAULT 0,
                status ENUM("pending", "available", "reversed", "rejected", "paid_out", "skipped") NOT NULL DEFAULT "pending",
                status_reason TEXT NULL,
                settles_at DATETIME NULL,
                settled_at DATETIME NULL,
                reversed_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_rr_referrer (referrer_user_id, status),
                INDEX idx_rr_referred (referred_user_id),
                INDEX idx_rr_settle (status, settles_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'referral_points_ledger' => 'CREATE TABLE IF NOT EXISTS referral_points_ledger (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                entry_type ENUM("CREDIT", "DEBIT", "REVERSAL") NOT NULL,
                points INT NOT NULL,
                balance_before INT NOT NULL DEFAULT 0,
                balance_after INT NOT NULL DEFAULT 0,
                reference VARCHAR(120) NOT NULL UNIQUE,
                naira_value DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                conversion_rate DECIMAL(15, 4) NOT NULL DEFAULT 1.0000,
                description VARCHAR(255) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_rpl_user (user_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'referral_withdrawals' => 'CREATE TABLE IF NOT EXISTS referral_withdrawals (
                id VARCHAR(36) PRIMARY KEY,
                withdrawal_number VARCHAR(64) NOT NULL UNIQUE,
                user_id VARCHAR(36) NOT NULL,
                bank_name VARCHAR(120) NOT NULL,
                account_number VARCHAR(30) NOT NULL,
                account_name VARCHAR(191) NOT NULL,
                gross_amount DECIMAL(15, 2) NOT NULL,
                fee_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                net_amount DECIMAL(15, 2) NOT NULL,
                status ENUM("pending", "approved", "processing", "paid", "rejected", "failed", "cancelled") NOT NULL DEFAULT "pending",
                idempotency_key VARCHAR(120) NULL,
                payment_reference VARCHAR(120) NULL,
                receipt_url VARCHAR(500) NULL,
                admin_note TEXT NULL,
                rejection_reason TEXT NULL,
                reviewed_by VARCHAR(100) NULL,
                reviewed_at DATETIME NULL,
                paid_by VARCHAR(100) NULL,
                paid_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_rw_user_idemp (user_id, idempotency_key),
                INDEX idx_rw_user (user_id, status),
                INDEX idx_rw_status (status, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'referral_audit_logs' => 'CREATE TABLE IF NOT EXISTS referral_audit_logs (
                id VARCHAR(36) PRIMARY KEY,
                actor_user_id VARCHAR(36) NULL,
                actor_email VARCHAR(191) NULL,
                target_user_id VARCHAR(36) NULL,
                action VARCHAR(100) NOT NULL,
                entity_type VARCHAR(64) NOT NULL,
                entity_id VARCHAR(64) NULL,
                details JSON NULL,
                ip_address VARCHAR(45) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_ral_action (action, created_at),
                INDEX idx_ral_target (target_user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'role_dashboard_configs' => 'CREATE TABLE IF NOT EXISTS role_dashboard_configs (
                dashboard_key VARCHAR(64) PRIMARY KEY,
                category ENUM("portal", "console") NOT NULL DEFAULT "portal",
                draft_config JSON NOT NULL,
                published_config JSON NOT NULL,
                has_unpublished_changes TINYINT(1) NOT NULL DEFAULT 0,
                updated_by VARCHAR(100) NULL,
                published_by VARCHAR(100) NULL,
                published_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'email_verifications' => 'CREATE TABLE IF NOT EXISTS email_verifications (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL,
                email VARCHAR(191) NOT NULL,
                token_hash VARCHAR(128) NOT NULL,
                code_hash VARCHAR(128) NOT NULL,
                attempts INT NOT NULL DEFAULT 0,
                max_attempts INT NOT NULL DEFAULT 5,
                is_used TINYINT(1) NOT NULL DEFAULT 0,
                used_at DATETIME NULL,
                expires_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_ev_user (user_id, is_used),
                INDEX idx_ev_email (email, is_used),
                INDEX idx_ev_token (token_hash),
                INDEX idx_ev_exp (expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
            'webhook_deliveries' => 'CREATE TABLE IF NOT EXISTS webhook_deliveries (
                id VARCHAR(36) PRIMARY KEY,
                provider_id VARCHAR(64) NOT NULL,
                delivery_key VARCHAR(160) NOT NULL,
                reference VARCHAR(120) NULL,
                order_id VARCHAR(64) NULL,
                event_type VARCHAR(80) NULL,
                status_received VARCHAR(64) NULL,
                payload_hash CHAR(64) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_wd_prov_key (provider_id, delivery_key),
                INDEX idx_wd_ref (reference),
                INDEX idx_wd_hash (provider_id, payload_hash),
                INDEX idx_wd_created (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
            'password_reset_cooldowns' => 'CREATE TABLE IF NOT EXISTS password_reset_cooldowns (
                identifier_hash CHAR(64) PRIMARY KEY,
                last_requested_at DATETIME NOT NULL,
                request_count INT NOT NULL DEFAULT 1,
                expires_at DATETIME NOT NULL,
                INDEX idx_prc_exp (expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($tables as $name => $ddl) {
            try {
                $db->execute($ddl);
                $applied[] = "table:{$name}";
            } catch (Throwable $e) {
                $errors[] = "table:{$name} => " . $e->getMessage();
            }
        }

        // Harden password_resets columns for hashed OTPs, hashed tokens, attempt limits, and delivery tracking
        $passwordResetCols = [
            'otp_hash' => 'ADD COLUMN otp_hash VARCHAR(255) NULL AFTER otp_code',
            'token_hash' => 'ADD COLUMN token_hash VARCHAR(128) NULL AFTER token',
            'otp_verified' => 'ADD COLUMN otp_verified TINYINT(1) NOT NULL DEFAULT 0 AFTER token_hash',
            'otp_verified_at' => 'ADD COLUMN otp_verified_at DATETIME NULL AFTER otp_verified',
            'max_attempts' => 'ADD COLUMN max_attempts INT NOT NULL DEFAULT 5 AFTER attempts',
            'delivery_channel' => 'ADD COLUMN delivery_channel VARCHAR(32) NULL AFTER max_attempts',
            'initiated_by_user_id' => 'ADD COLUMN initiated_by_user_id VARCHAR(36) NULL AFTER delivery_channel',
            'reset_mode' => 'ADD COLUMN reset_mode VARCHAR(32) NULL AFTER initiated_by_user_id',
            'delivered_at' => 'ADD COLUMN delivered_at DATETIME NULL AFTER reset_mode',
            'resent_count' => 'ADD COLUMN resent_count INT NOT NULL DEFAULT 0 AFTER delivered_at',
            'last_sent_at' => 'ADD COLUMN last_sent_at DATETIME NULL AFTER resent_count',
        ];
        foreach ($passwordResetCols as $col => $clause) {
            try {
                $colExists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "password_resets" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$colExists) {
                    $db->execute("ALTER TABLE password_resets {$clause}");
                    $applied[] = "col:password_resets.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:password_resets.{$col} => " . $e->getMessage();
            }
        }
        try {
            $db->execute('ALTER TABLE password_resets MODIFY COLUMN otp_code VARCHAR(64) NOT NULL DEFAULT "******"');
            $db->execute('ALTER TABLE password_resets MODIFY COLUMN token VARCHAR(128) NOT NULL DEFAULT ""');
        } catch (Throwable) {
        }
        try {
            $idxExists = $db->fetchOne(
                'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "password_resets" AND INDEX_NAME = "idx_pr_token_hash"'
            );
            if (!$idxExists) {
                $db->execute('CREATE INDEX idx_pr_token_hash ON password_resets (token_hash)');
            }
        } catch (Throwable) {
        }

        // Phase 7E: Ensure audit_logs carries structured actor_role, entity, outcome, and correlation columns
        $auditPhase7ECols = [
            'actor_role' => 'ADD COLUMN actor_role VARCHAR(32) NULL AFTER user_email',
            'entity_type' => 'ADD COLUMN entity_type VARCHAR(64) NULL AFTER action',
            'entity_id' => 'ADD COLUMN entity_id VARCHAR(128) NULL AFTER entity_type',
            'outcome' => 'ADD COLUMN outcome VARCHAR(32) NULL AFTER entity_id',
            'request_reference' => 'ADD COLUMN request_reference VARCHAR(100) NULL AFTER outcome',
        ];
        foreach ($auditPhase7ECols as $col => $clause) {
            try {
                $colExists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "audit_logs" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if (!$colExists) {
                    $db->execute("ALTER TABLE audit_logs {$clause}");
                    $applied[] = "col:audit_logs.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:audit_logs.{$col} => " . $e->getMessage();
            }
        }
        $auditPhase7EIdx = [
            'idx_audit_entity' => 'CREATE INDEX idx_audit_entity ON audit_logs (entity_type, entity_id)',
            'idx_audit_outcome' => 'CREATE INDEX idx_audit_outcome ON audit_logs (outcome, created_at)',
        ];
        foreach ($auditPhase7EIdx as $idxName => $idxSql) {
            try {
                $idxExists = $db->fetchOne(
                    'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "audit_logs" AND INDEX_NAME = :idx',
                    ['idx' => $idxName]
                );
                if (!$idxExists) {
                    $db->execute($idxSql);
                    $applied[] = "idx:audit_logs.{$idxName}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:audit_logs.{$idxName} => " . $e->getMessage();
            }
        }
        \HambakTech\Services\AdminAuditService::resetSchemaCache();

        // Seed starter referral tiers cleanly (idempotent)
        $defaultTiers = [
            ['tier_bronze', 'bronze', 'Bronze Starter', 0, 0.00, 1.0000, 0.00, 0, 0, 1],
            ['tier_silver', 'silver', 'Silver Partner', 5, 10000.00, 1.1500, 250.00, 50, 0, 2],
            ['tier_gold', 'gold', 'Gold Ambassador', 15, 50000.00, 1.3000, 750.00, 150, 0, 3],
            ['tier_platinum', 'platinum', 'Platinum Leader', 40, 150000.00, 1.5000, 2000.00, 400, 0, 4],
        ];
        foreach ($defaultTiers as $t) {
            try {
                $db->execute(
                    'INSERT IGNORE INTO referral_tiers
                     (id, tier_key, name, min_qualified_referrals, min_referred_volume, reward_multiplier, bonus_cash, bonus_points, reseller_only, display_order, is_active)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
                    $t
                );
            } catch (Throwable) {
            }
        }

        // Seed default configurable settings ONLY if missing (never overwrite existing Admin values)
        $defaultSettingConfigs = [
            'referral_settings' => [
                'category' => 'referral',
                'description' => 'HAMBAKTECH Referral, Rewards, Points, Conversion & Withdrawal Rules',
                'value' => [
                    'enabled' => true,
                    'program_name' => 'HAMBAKTECH Partner & Referral Program',
                    'code_prefix' => 'HAMBAK',
                    'code_length' => 6,
                    'reward_mode' => 'fixed', // fixed, percent_of_spend, percent_of_margin, milestone, points, campaign, tier, hybrid
                    'trigger_mode' => 'first_qualifying_transaction', // signup_verified, first_qualifying_transaction, every_qualifying_transaction
                    'flat_reward_naira' => 100.00,
                    'percent_of_spend' => 1.5,
                    'percent_of_margin' => 15.0,
                    'points_per_qualifying_tx' => 50,
                    'points_per_1000_naira' => 25,
                    'point_value_naira' => 1.00,
                    'min_qualifying_spend' => 500.00,
                    'min_net_margin_naira' => 10.00,
                    'protect_negative_margin' => true,
                    'settlement_hold_hours' => 24,
                    'monthly_reward_cap_naira' => 50000.00,
                    'max_rewards_per_referee' => 1,
                    'qualifying_services' => [
                        'data' => true,
                        'airtime' => true,
                        'airtime_pin' => true,
                        'data_pin' => true,
                        'cable' => true,
                        'electricity' => true,
                        'exam_pin' => true,
                        'bulksms' => true,
                        'nin_verification' => true,
                        'bvn_verification' => true,
                        'nin_modification' => true,
                        'bvn_modification' => true,
                        'enrolment' => true,
                    ],
                    'wallet_conversion_enabled' => true,
                    'min_wallet_conversion_naira' => 500.00,
                    'min_points_conversion' => 100,
                    'wallet_conversion_fee_naira' => 0.00,
                    'withdrawal_enabled' => true,
                    'min_withdrawal_naira' => 2000.00,
                    'max_withdrawal_naira' => 100000.00,
                    'daily_withdrawal_limit_naira' => 100000.00,
                    'withdrawal_fee_type' => 'flat', // flat | percent
                    'withdrawal_fee_value' => 50.00,
                    'require_kyc_level_for_withdrawal' => 1,
                    'block_self_referral' => true,
                    'block_same_ip_signup' => true,
                    'max_signups_per_ip_24h' => 3,
                    'notify_email_on_reward' => true,
                    'notify_email_on_withdrawal' => true,
                    'terms_summary' => 'Earn rewards when friends sign up using your referral code and complete qualifying transactions above the minimum spend threshold. Rewards enter a settlement hold window before becoming available for instant wallet conversion or bank withdrawal.',
                    'whatsapp_share_template' => 'Join HAMBAKTECH for instant Data, Airtime, Bills & Identity Services using my referral link: {referral_link} (Code: {referral_code})',
                ],
            ],
            'pin_policy_settings' => [
                'category' => 'security',
                'description' => 'Compulsory Transaction PIN Activation & Server Enforcement Policy',
                'value' => [
                    'enforce_transaction_pin' => true,
                    'require_pin_activation_for_all_customers' => true,
                    'pin_length' => 4, // 4, 5, or 6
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
                ],
            ],
            'mfa_settings' => [
                'category' => 'security',
                'description' => 'Multi-Factor Authentication Policy for Admins and Customers',
                'value' => [
                    'require_mfa_for_superadmin' => false,
                    'require_mfa_for_admin' => false,
                    'allow_customer_mfa_opt_in' => true,
                    'default_mfa_method' => 'email_otp',
                    'otp_expiry_minutes' => 10,
                    'max_otp_attempts' => 5,
                ],
            ],
            'security_settings' => [
                'category' => 'security',
                'description' => 'Platform Session, Login Brute-Force & CORS Security Settings',
                'value' => [
                    'enforce_transaction_pin' => true,
                    'pin_max_attempts' => 5,
                    'pin_lockout_minutes' => 15,
                    'jwt_expiry_days' => 7,
                    'admin_session_max_hours' => 24,
                    'admin_session_timeout_minutes' => 120,
                    'customer_session_timeout_minutes' => 1440,
                    'max_failed_login_attempts' => 5,
                    'login_lockout_minutes' => 15,
                    'ip_rate_limiting_enabled' => true,
                    'bind_session_user_agent' => true,
                    'allowed_cors_origins' => ['https://hambaktech.com.ng', 'https://www.hambaktech.com.ng'],
                ],
            ],
        ];

        foreach ($defaultSettingConfigs as $sKey => $cfg) {
            try {
                $db->execute(
                    'INSERT IGNORE INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                     VALUES (:id, :skey, :val, :cat, :desc, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'skey' => $sKey,
                        'val' => json_encode($cfg['value'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                        'cat' => $cfg['category'],
                        'desc' => $cfg['description'],
                    ]
                );
            } catch (Throwable $e) {
                $errors[] = "setting:{$sKey} => " . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncSecurityAndReferralSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    public static function syncAccountingSchema(Database $db, bool $force = false): array
    {
        static $syncedAcc = false;
        if ($syncedAcc && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $syncedAcc = true;
        if (!$force && self::isStampFresh('schemasync_syncAccountingSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $tables = [
            'accounting_accounts' => 'CREATE TABLE IF NOT EXISTS accounting_accounts (
                id VARCHAR(36) PRIMARY KEY,
                account_code VARCHAR(50) NOT NULL UNIQUE,
                account_name VARCHAR(120) NOT NULL,
                account_type ENUM("cash", "pos", "bank", "gateway", "liability") NOT NULL,
                bank_name VARCHAR(100) NULL,
                account_number VARCHAR(50) NULL,
                opening_balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                opening_date DATE NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                notes TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'accounting_entries' => 'CREATE TABLE IF NOT EXISTS accounting_entries (
                id VARCHAR(36) PRIMARY KEY,
                entry_number VARCHAR(64) NOT NULL UNIQUE,
                entry_date DATE NOT NULL,
                occurred_at DATETIME NOT NULL,
                occurred_lagos DATETIME NOT NULL,
                source_origin ENUM("website", "physical", "expense", "income", "inventory", "reconciliation", "adjustment") NOT NULL,
                source_table VARCHAR(64) NULL,
                source_id VARCHAR(64) NULL,
                entry_category VARCHAR(64) NOT NULL,
                service_domain VARCHAR(64) NOT NULL DEFAULT "general",
                title VARCHAR(191) NOT NULL,
                description TEXT NULL,
                reference VARCHAR(120) NULL,
                gross_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                revenue_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                cost_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                fee_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                customer_borne_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                expense_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                net_profit_impact DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                wallet_liability_delta DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                payment_channel VARCHAR(50) NOT NULL DEFAULT "wallet",
                account_code VARCHAR(50) NULL,
                reconciliation_status ENUM("unreconciled", "reconciled", "flagged", "na") NOT NULL DEFAULT "na",
                reconciliation_id VARCHAR(36) NULL,
                customer_id VARCHAR(36) NULL,
                customer_name VARCHAR(191) NULL,
                staff_user_id VARCHAR(36) NULL,
                staff_name VARCHAR(191) NULL,
                is_reversed TINYINT(1) NOT NULL DEFAULT 0,
                reversal_of_entry_id VARCHAR(36) NULL,
                reversed_by VARCHAR(36) NULL,
                reversed_at DATETIME NULL,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_acc_source (source_table, source_id, entry_category),
                INDEX idx_ae_date (entry_date),
                INDEX idx_ae_occurred_at (occurred_at),
                INDEX idx_ae_origin_cat (source_origin, entry_category),
                INDEX idx_ae_domain (service_domain),
                INDEX idx_ae_channel (payment_channel, account_code),
                INDEX idx_ae_ref (reference),
                INDEX idx_ae_reconcile (reconciliation_status, entry_date)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'accounting_physical_sales' => 'CREATE TABLE IF NOT EXISTS accounting_physical_sales (
                id VARCHAR(36) PRIMARY KEY,
                receipt_number VARCHAR(64) NOT NULL UNIQUE,
                sale_date DATE NOT NULL,
                occurred_at DATETIME NOT NULL,
                customer_name VARCHAR(191) NULL,
                customer_phone VARCHAR(30) NULL,
                service_category VARCHAR(64) NOT NULL,
                service_name VARCHAR(191) NOT NULL,
                description TEXT NULL,
                quantity DECIMAL(10, 2) NOT NULL DEFAULT 1.00,
                unit_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                gross_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                discount_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                net_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                direct_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                inventory_item_id VARCHAR(36) NULL,
                inventory_qty_used DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
                payment_mode ENUM("cash", "pos", "transfer", "split") NOT NULL DEFAULT "cash",
                cash_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                pos_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                transfer_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                pos_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                pos_rrn VARCHAR(100) NULL,
                bank_reference VARCHAR(120) NULL,
                attendant_user_id VARCHAR(36) NULL,
                attendant_name VARCHAR(191) NULL,
                status ENUM("completed", "voided", "refunded") NOT NULL DEFAULT "completed",
                void_reason TEXT NULL,
                voided_by VARCHAR(36) NULL,
                voided_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_aps_date (sale_date, status),
                INDEX idx_aps_cat (service_category),
                INDEX idx_aps_staff (attendant_user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'accounting_expenses_income' => 'CREATE TABLE IF NOT EXISTS accounting_expenses_income (
                id VARCHAR(36) PRIMARY KEY,
                voucher_number VARCHAR(64) NOT NULL UNIQUE,
                record_type ENUM("expense", "other_income") NOT NULL,
                entry_date DATE NOT NULL,
                occurred_at DATETIME NOT NULL,
                category VARCHAR(64) NOT NULL,
                title VARCHAR(191) NOT NULL,
                description TEXT NULL,
                party_name VARCHAR(191) NULL,
                amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                fee_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                payment_method ENUM("cash", "pos", "bank_transfer", "wallet", "other") NOT NULL DEFAULT "cash",
                account_code VARCHAR(50) NULL,
                reference VARCHAR(120) NULL,
                attachment_note VARCHAR(255) NULL,
                recorded_by VARCHAR(36) NULL,
                recorded_by_name VARCHAR(191) NULL,
                status ENUM("active", "voided") NOT NULL DEFAULT "active",
                void_reason TEXT NULL,
                voided_by VARCHAR(36) NULL,
                voided_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_aei_date (entry_date, record_type, status),
                INDEX idx_aei_cat (category)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'accounting_inventory_items' => 'CREATE TABLE IF NOT EXISTS accounting_inventory_items (
                id VARCHAR(36) PRIMARY KEY,
                sku VARCHAR(64) NOT NULL UNIQUE,
                name VARCHAR(191) NOT NULL,
                category VARCHAR(64) NOT NULL DEFAULT "consumable",
                unit_label VARCHAR(40) NOT NULL DEFAULT "pcs",
                current_stock DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
                reorder_level DECIMAL(12, 2) NOT NULL DEFAULT 5.00,
                average_unit_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                default_selling_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                supplier_name VARCHAR(191) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                notes TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_aii_active (is_active, category)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'accounting_inventory_movements' => 'CREATE TABLE IF NOT EXISTS accounting_inventory_movements (
                id VARCHAR(36) PRIMARY KEY,
                item_id VARCHAR(36) NOT NULL,
                movement_type ENUM("purchase", "sale_deduction", "usage", "adjustment_in", "adjustment_out", "wastage") NOT NULL,
                quantity_delta DECIMAL(12, 2) NOT NULL,
                unit_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                total_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                selling_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                stock_before DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
                stock_after DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
                payment_method VARCHAR(32) NULL,
                account_code VARCHAR(50) NULL,
                supplier_name VARCHAR(191) NULL,
                reference VARCHAR(120) NULL,
                notes TEXT NULL,
                recorded_by VARCHAR(36) NULL,
                recorded_by_name VARCHAR(191) NULL,
                entry_date DATE NOT NULL,
                occurred_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_aim_item (item_id, entry_date),
                INDEX idx_aim_type (movement_type, entry_date)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'accounting_reconciliations' => 'CREATE TABLE IF NOT EXISTS accounting_reconciliations (
                id VARCHAR(36) PRIMARY KEY,
                reconcile_number VARCHAR(64) NOT NULL UNIQUE,
                reconcile_date DATE NOT NULL,
                account_code VARCHAR(50) NOT NULL,
                channel_name VARCHAR(100) NOT NULL,
                opening_balance DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                expected_inflow DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                expected_outflow DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                expected_fees DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                expected_closing DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                actual_counted DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                variance_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                status ENUM("balanced", "shortage", "surplus", "pending_review", "approved") NOT NULL DEFAULT "balanced",
                notes TEXT NULL,
                submitted_by VARCHAR(36) NULL,
                submitted_by_name VARCHAR(191) NULL,
                approved_by VARCHAR(36) NULL,
                approved_by_name VARCHAR(191) NULL,
                approved_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_ar_date_acc (reconcile_date, account_code)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'accounting_report_logs' => 'CREATE TABLE IF NOT EXISTS accounting_report_logs (
                id VARCHAR(36) PRIMARY KEY,
                report_key VARCHAR(120) NOT NULL UNIQUE,
                report_type ENUM("daily_midday", "manual_preview", "manual_send") NOT NULL DEFAULT "daily_midday",
                lagos_report_date DATE NOT NULL,
                prev_day_date DATE NOT NULL,
                cutoff_time_lagos VARCHAR(20) NOT NULL DEFAULT "11:59:59",
                recipients TEXT NOT NULL,
                status ENUM("sent", "failed", "skipped") NOT NULL DEFAULT "sent",
                error_message TEXT NULL,
                summary_snapshot JSON NULL,
                triggered_by VARCHAR(64) NOT NULL DEFAULT "cron",
                sent_at DATETIME NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_arl_date (lagos_report_date, report_type)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($tables as $name => $ddl) {
            try {
                $db->execute($ddl);
                $applied[] = "table:{$name}";
            } catch (Throwable $e) {
                $errors[] = "table:{$name} => " . $e->getMessage();
            }
        }

        try {
            $cbfExists = $db->fetchOne(
                'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "accounting_entries" AND COLUMN_NAME = "customer_borne_fee"'
            );
            if (!$cbfExists) {
                $db->execute('ALTER TABLE `accounting_entries` ADD COLUMN customer_borne_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER fee_amount');
                $applied[] = 'col:accounting_entries.customer_borne_fee';
            }
        } catch (Throwable $e) {
            $errors[] = 'col:accounting_entries.customer_borne_fee => ' . $e->getMessage();
        }

        // Seed standard operating accounts idempotently
        $defaultAccounts = [
            ['acc_cash_drawer', 'CASH_DRAWER', 'Physical Office Cash Drawer', 'cash', 'Office Safe / Till', 'CASH-01'],
            ['acc_pos_terminal', 'POS_TERMINAL', 'Office POS Terminal', 'pos', 'Moniepoint / OPay POS', 'POS-01'],
            ['acc_bank_main', 'BANK_MAIN', 'HambakTech Business Bank Account', 'bank', 'Moniepoint MFB', '5210741634'],
            ['acc_paystack', 'GATEWAY_PAYSTACK', 'Paystack Online Settlement', 'gateway', 'Paystack', 'PAYSTACK'],
            ['acc_flutterwave', 'GATEWAY_FLUTTERWAVE', 'Flutterwave Online Settlement', 'gateway', 'Flutterwave', 'FLUTTERWAVE'],
            ['acc_wallet_liab', 'LIABILITY_CUSTOMER_WALLETS', 'Customer Wallet Liabilities Pool', 'liability', 'Platform Wallets', 'LIAB-WALLET'],
        ];
        foreach ($defaultAccounts as $acc) {
            try {
                $db->execute(
                    'INSERT IGNORE INTO accounting_accounts
                     (id, account_code, account_name, account_type, bank_name, account_number, opening_balance, opening_date, is_active)
                     VALUES (?, ?, ?, ?, ?, ?, 0.00, "2026-01-01", 1)',
                    $acc
                );
            } catch (Throwable) {
            }
        }

        // Seed default accounting configuration without overwriting admin changes
        try {
            $adminEmail = 'admin@hambaktech.com.ng';
            try {
                $genRow = $db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key IN ("general_settings", "admin_notification_email") LIMIT 1');
                if ($genRow && !empty($genRow['setting_value'])) {
                    $decodedGen = json_decode((string)$genRow['setting_value'], true);
                    if (is_array($decodedGen) && !empty($decodedGen['admin_notification_email'])) {
                        $adminEmail = (string)$decodedGen['admin_notification_email'];
                    } elseif (filter_var($genRow['setting_value'], FILTER_VALIDATE_EMAIL)) {
                        $adminEmail = (string)$genRow['setting_value'];
                    }
                }
            } catch (Throwable) {
            }

            $defaultAccountingConfig = [
                'business_currency' => 'NGN',
                'timezone' => 'Africa/Lagos',
                'daily_email_enabled' => true,
                'daily_email_hour_lagos' => 12,
                'daily_email_minute_lagos' => 0,
                'daily_email_cutoff_time' => '11:59',
                'daily_email_recipients' => [$adminEmail],
                'report_sections' => [
                    'executive_kpis' => true,
                    'previous_day_final' => true,
                    'today_morning_midday' => true,
                    'website_service_breakdown' => true,
                    'physical_business_sales' => true,
                    'wallet_liability_summary' => true,
                    'expenses_and_other_income' => true,
                    'cash_pos_bank_reconciliation' => true,
                    'low_stock_alerts' => true,
                    'refunds_and_exceptions' => true,
                ],
                'pos_fee_percent' => 0.50,
                'pos_fee_cap' => 100.00,
                'paystack_fee_percent' => 1.50,
                'paystack_flat_fee' => 100.00,
                'paystack_flat_threshold' => 2500.00,
                'paystack_fee_cap' => 2000.00,
                'flutterwave_fee_percent' => 1.40,
                'flutterwave_fee_cap' => 2000.00,
                'low_stock_alert_default' => 5,
                'variance_alert_threshold' => 500.00,
                'restrict_reversals_to_superadmin' => true,
                'restrict_config_to_superadmin' => true,
                'exclude_internal_admin_wallets_from_liability' => true,
                'auto_sync_on_dashboard_load' => true,
                'cron_secret_token' => bin2hex(random_bytes(16)),
            ];

            $db->execute(
                'INSERT IGNORE INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, "accounting_settings", :val, "accounting", "HAMBAKTECH Integrated Business Management & Accounting Configuration", NOW())',
                [
                    'id' => Security::generateUuid(),
                    'val' => json_encode($defaultAccountingConfig, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ]
            );
        } catch (Throwable $e) {
            $errors[] = 'setting:accounting_settings => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncAccountingSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Phase 2: Printing & Document Services Module Schema & Catalog Seeder (Idempotent)
     */
    public static function syncPrintingModuleSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncPrintingModuleSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $tables = [
            'printing_service_categories' => 'CREATE TABLE IF NOT EXISTS printing_service_categories (
                id VARCHAR(36) PRIMARY KEY,
                category_key VARCHAR(64) NOT NULL UNIQUE,
                name VARCHAR(150) NOT NULL,
                description TEXT NULL,
                icon VARCHAR(50) NOT NULL DEFAULT "Printer",
                pricing_mode ENUM("per_page", "photocopy", "banner_area", "per_card", "photo_unit", "custom_quote") NOT NULL DEFAULT "per_page",
                measurement_method ENUM("per_page", "per_copy", "per_sq_ft", "per_linear_ft", "per_card", "per_photo", "manual") NOT NULL DEFAULT "per_page",
                unit_label VARCHAR(50) NOT NULL DEFAULT "page",
                base_rate DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                bw_rate DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                color_rate DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                min_quantity INT NOT NULL DEFAULT 1,
                urgent_fee_type ENUM("flat", "percent") NOT NULL DEFAULT "percent",
                urgent_fee_value DECIMAL(15, 2) NOT NULL DEFAULT 25.00,
                paper_sizes JSON NULL,
                size_rates JSON NULL,
                finishing_options JSON NULL,
                bulk_discounts JSON NULL,
                field_schema JSON NULL,
                requires_manual_quote TINYINT(1) NOT NULL DEFAULT 1,
                internal_cost_estimate DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                display_order INT NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_psc_active (is_active, display_order)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'printing_delivery_zones' => 'CREATE TABLE IF NOT EXISTS printing_delivery_zones (
                id VARCHAR(36) PRIMARY KEY,
                zone_key VARCHAR(64) NOT NULL UNIQUE,
                destination_group VARCHAR(120) NOT NULL,
                lga_lcda VARCHAR(150) NOT NULL,
                towns_covered TEXT NULL,
                pricing_mode ENUM("fixed", "manual_quote", "free") NOT NULL DEFAULT "fixed",
                fixed_fee DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                free_delivery_enabled TINYINT(1) NOT NULL DEFAULT 0,
                free_delivery_min_order DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                estimated_eta VARCHAR(100) NULL DEFAULT "Same Day / Next Business Day",
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                display_order INT NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_pdz_active (is_active, display_order)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'printing_orders' => 'CREATE TABLE IF NOT EXISTS printing_orders (
                id VARCHAR(36) PRIMARY KEY,
                order_reference VARCHAR(64) NOT NULL UNIQUE,
                user_id VARCHAR(36) NOT NULL,
                customer_name VARCHAR(191) NOT NULL,
                customer_email VARCHAR(191) NOT NULL,
                customer_phone VARCHAR(40) NOT NULL,
                category_key VARCHAR(64) NOT NULL,
                category_name VARCHAR(150) NOT NULL,
                service_title VARCHAR(191) NOT NULL,
                status ENUM(
                    "Pending Review",
                    "Under Review",
                    "Awaiting Quotation",
                    "Quotation Sent",
                    "Awaiting Payment",
                    "Payment Confirmed",
                    "Processing",
                    "On Hold",
                    "Ready for Collection",
                    "Ready for Dispatch",
                    "Out for Delivery",
                    "Completed",
                    "Rejected",
                    "Cancelled",
                    "Refunded"
                ) NOT NULL DEFAULT "Pending Review",
                specs JSON NULL,
                uploaded_files JSON NULL,
                quantity INT NOT NULL DEFAULT 1,
                color_mode ENUM("bw", "color", "mixed", "full_color") NOT NULL DEFAULT "bw",
                paper_size VARCHAR(80) NULL,
                width_ft DECIMAL(10, 2) NULL,
                height_ft DECIMAL(10, 2) NULL,
                sq_ft DECIMAL(12, 2) NULL,
                finishing_requirements JSON NULL,
                is_urgent TINYINT(1) NOT NULL DEFAULT 0,
                special_instructions TEXT NULL,
                estimated_printing_charge DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                printing_charge DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                finishing_charge DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                urgent_charge DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                discount_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                delivery_charge DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                total_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                deposit_enabled TINYINT(1) NOT NULL DEFAULT 0,
                deposit_percent DECIMAL(6, 2) NOT NULL DEFAULT 50.00,
                deposit_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                required_initial_payment DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                amount_paid DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                balance_due DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                payment_status ENUM("unpaid", "deposit_paid", "partially_paid", "paid", "refunded") NOT NULL DEFAULT "unpaid",
                delivery_payment_status ENUM("not_applicable", "pending", "paid", "free_authorized") NOT NULL DEFAULT "not_applicable",
                idempotency_key VARCHAR(120) NULL,
                refund_reference VARCHAR(120) NULL,
                quote_notes TEXT NULL,
                quote_sent_at DATETIME NULL,
                quote_responded_at DATETIME NULL,
                quote_decision ENUM("pending", "approved", "declined") NOT NULL DEFAULT "pending",
                quote_decline_reason TEXT NULL,
                collection_method ENUM("office_collection", "paid_delivery") NOT NULL DEFAULT "office_collection",
                delivery_zone_id VARCHAR(36) NULL,
                delivery_recipient_name VARCHAR(191) NULL,
                delivery_recipient_phone VARCHAR(40) NULL,
                delivery_destination VARCHAR(120) NULL,
                delivery_lga_lcda VARCHAR(150) NULL,
                delivery_town VARCHAR(150) NULL,
                delivery_address TEXT NULL,
                delivery_landmark VARCHAR(255) NULL,
                free_delivery_authorized TINYINT(1) NOT NULL DEFAULT 0,
                dispatch_confirmed TINYINT(1) NOT NULL DEFAULT 0,
                dispatch_confirmed_by VARCHAR(36) NULL,
                dispatch_confirmed_by_name VARCHAR(191) NULL,
                dispatch_confirmed_at DATETIME NULL,
                tracking_note TEXT NULL,
                assigned_staff_id VARCHAR(36) NULL,
                assigned_staff_name VARCHAR(191) NULL,
                internal_production_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                internal_notes TEXT NULL,
                due_date DATE NULL,
                completed_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_po_user_idemp (user_id, idempotency_key),
                UNIQUE KEY uniq_po_refund_ref (refund_reference),
                INDEX idx_po_user (user_id, created_at),
                INDEX idx_po_status (status, created_at),
                INDEX idx_po_cat (category_key),
                INDEX idx_po_staff (assigned_staff_id),
                INDEX idx_po_pay (payment_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'printing_order_status_history' => 'CREATE TABLE IF NOT EXISTS printing_order_status_history (
                id VARCHAR(36) PRIMARY KEY,
                order_id VARCHAR(36) NOT NULL,
                from_status VARCHAR(64) NULL,
                to_status VARCHAR(64) NOT NULL,
                actor_id VARCHAR(36) NULL,
                actor_name VARCHAR(191) NOT NULL,
                actor_role VARCHAR(50) NOT NULL DEFAULT "system",
                note TEXT NULL,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_posh_order (order_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'printing_order_messages' => 'CREATE TABLE IF NOT EXISTS printing_order_messages (
                id VARCHAR(36) PRIMARY KEY,
                order_id VARCHAR(36) NOT NULL,
                sender_id VARCHAR(36) NOT NULL,
                sender_name VARCHAR(191) NOT NULL,
                sender_role VARCHAR(50) NOT NULL DEFAULT "customer",
                message TEXT NOT NULL,
                attachment_url VARCHAR(500) NULL,
                is_internal TINYINT(1) NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_pom_order (order_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'printing_payments' => 'CREATE TABLE IF NOT EXISTS printing_payments (
                id VARCHAR(36) PRIMARY KEY,
                order_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NOT NULL,
                reference VARCHAR(100) NOT NULL UNIQUE,
                payment_scope ENUM("full", "deposit", "balance", "delivery") NOT NULL DEFAULT "full",
                gateway ENUM("wallet", "paystack", "flutterwave", "manual_transfer", "cash", "pos") NOT NULL DEFAULT "wallet",
                amount DECIMAL(15, 2) NOT NULL,
                status ENUM("pending", "confirmed", "rejected", "refunded") NOT NULL DEFAULT "pending",
                proof_url VARCHAR(500) NULL,
                payer_name VARCHAR(191) NULL,
                bank_reference VARCHAR(120) NULL,
                remarks TEXT NULL,
                confirmed_by VARCHAR(36) NULL,
                confirmed_by_name VARCHAR(191) NULL,
                confirmed_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_pp_order (order_id, status),
                INDEX idx_pp_user (user_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($tables as $name => $ddl) {
            try {
                $db->execute($ddl);
                $applied[] = "table:{$name}";
            } catch (Throwable $e) {
                $errors[] = "table:{$name} => " . $e->getMessage();
            }
        }

        try {
            $hasCol = $db->fetchOne('SHOW COLUMNS FROM role_dashboard_configs LIKE "has_unpublished_changes"');
            if (!$hasCol) {
                $db->execute('ALTER TABLE role_dashboard_configs ADD COLUMN has_unpublished_changes TINYINT(1) NOT NULL DEFAULT 0 AFTER published_config');
                $applied[] = 'col:role_dashboard_configs.has_unpublished_changes';
            }
            $hasCreated = $db->fetchOne('SHOW COLUMNS FROM role_dashboard_configs LIKE "created_at"');
            if (!$hasCreated) {
                $db->execute('ALTER TABLE role_dashboard_configs ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP AFTER published_at');
                $applied[] = 'col:role_dashboard_configs.created_at';
            }
        } catch (Throwable $e) {
            $errors[] = 'col:role_dashboard_configs => ' . $e->getMessage();
        }

        try {
            $poCols = [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
                'refund_reference' => 'ADD COLUMN refund_reference VARCHAR(120) NULL',
            ];
            foreach ($poCols as $col => $clause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "printing_orders" AND COLUMN_NAME = :col LIMIT 1',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE printing_orders {$clause}");
                    $applied[] = "col:printing_orders.{$col}";
                }
            }
        } catch (Throwable $e) {
            $errors[] = 'col:printing_orders => ' . $e->getMessage();
        }

        // Register module in dashboard_modules idempotently
        try {
            $db->execute(
                'INSERT IGNORE INTO dashboard_modules
                 (id, module_key, name, description, icon, status, is_visible, coming_soon_message, display_order)
                 VALUES ("mod_printing", "printing", "Printing & Document Services", "Document printing, photocopying, large-format banners, plastic ID cards, photo printing & Lagos delivery.", "Printer", "active", 1, NULL, 7)'
            );
            $applied[] = 'module:printing';
        } catch (Throwable $e) {
            $errors[] = 'module:printing => ' . $e->getMessage();
        }

        // Seed 6 default configurable printing service categories (idempotent)
        $categories = [
            [
                'id' => 'pcat_doc',
                'category_key' => 'doc_printing',
                'name' => 'Document & Paper Printing',
                'description' => 'Examination papers, school documents, report sheets, business documents, company forms, office materials, political materials & commercial printing.',
                'icon' => 'FileText',
                'pricing_mode' => 'per_page',
                'measurement_method' => 'per_page',
                'unit_label' => 'page',
                'base_rate' => 50.00,
                'bw_rate' => 50.00,
                'color_rate' => 150.00,
                'min_quantity' => 1,
                'urgent_fee_type' => 'percent',
                'urgent_fee_value' => 25.00,
                'paper_sizes' => json_encode(['A4 (Standard)', 'A3 (Large)', 'A5 (Half Page)', 'Letter', 'Legal / Foolscap', 'Custom Paper Stock']),
                'size_rates' => json_encode(['A4 (Standard)' => 1.0, 'A3 (Large)' => 2.2, 'A5 (Half Page)' => 0.85, 'Letter' => 1.0, 'Legal / Foolscap' => 1.25, 'Custom Paper Stock' => 1.5]),
                'finishing_options' => json_encode([
                    ['code' => 'stapling', 'label' => 'Corner / Booklet Stapling', 'fee' => 200],
                    ['code' => 'spiral_binding', 'label' => 'Spiral Binding', 'fee' => 600],
                    ['code' => 'thermal_binding', 'label' => 'Thermal / Perfect Binding', 'fee' => 1200],
                    ['code' => 'lamination', 'label' => 'Lamination (Protective Gloss/Matte)', 'fee' => 300],
                    ['code' => 'double_sided', 'label' => 'Double-Sided (Duplex) Layout', 'fee' => 0],
                    ['code' => 'numbering_perforation', 'label' => 'Serial Numbering / Perforation', 'fee' => 1500],
                ]),
                'bulk_discounts' => json_encode([
                    ['min_qty' => 100, 'discount_percent' => 10, 'label' => '100+ pages: 10% off'],
                    ['min_qty' => 500, 'discount_percent' => 18, 'label' => '500+ pages: 18% off'],
                    ['min_qty' => 2000, 'discount_percent' => 25, 'label' => '2,000+ pages: 25% off'],
                ]),
                'field_schema' => json_encode([
                    ['key' => 'document_purpose', 'label' => 'Document Type / Purpose', 'type' => 'select', 'required' => true, 'options' => ['Examination Papers', 'School Documents / Report Sheets', 'Business Documents & Proposals', 'Company Forms / Invoices', 'Office Materials', 'Political / Campaign Materials', 'General Commercial Printing']],
                    ['key' => 'page_count', 'label' => 'Pages per Copy', 'type' => 'number', 'required' => true, 'default' => 1],
                    ['key' => 'paper_weight', 'label' => 'Paper Stock / Weight', 'type' => 'select', 'required' => false, 'options' => ['80gsm Bond (Standard)', '100gsm Conquerer / Office', '135gsm Art Paper', '250gsm Glossy Card', '300gsm Matte Card']],
                ]),
                'requires_manual_quote' => 1,
                'internal_cost_estimate' => 25.00,
                'display_order' => 1,
            ],
            [
                'id' => 'pcat_copy',
                'category_key' => 'photocopying',
                'name' => 'Photocopying',
                'description' => 'Fast, crisp photocopying for personal, educational, office & commercial multi-page documents.',
                'icon' => 'Copy',
                'pricing_mode' => 'photocopy',
                'measurement_method' => 'per_copy',
                'unit_label' => 'copy',
                'base_rate' => 30.00,
                'bw_rate' => 30.00,
                'color_rate' => 120.00,
                'min_quantity' => 5,
                'urgent_fee_type' => 'percent',
                'urgent_fee_value' => 20.00,
                'paper_sizes' => json_encode(['A4 (Standard)', 'A3 (Enlarged)', 'Foolscap / Legal']),
                'size_rates' => json_encode(['A4 (Standard)' => 1.0, 'A3 (Enlarged)' => 2.0, 'Foolscap / Legal' => 1.2]),
                'finishing_options' => json_encode([
                    ['code' => 'collating', 'label' => 'Set Collating & Sorting', 'fee' => 300],
                    ['code' => 'stapling', 'label' => 'Document Stapling', 'fee' => 200],
                    ['code' => 'spiral_binding', 'label' => 'Spiral Binding', 'fee' => 600],
                ]),
                'bulk_discounts' => json_encode([
                    ['min_qty' => 200, 'discount_percent' => 12, 'label' => '200+ copies: 12% off'],
                    ['min_qty' => 1000, 'discount_percent' => 22, 'label' => '1,000+ copies: 22% off'],
                ]),
                'field_schema' => json_encode([
                    ['key' => 'document_purpose', 'label' => 'Photocopy Category', 'type' => 'select', 'required' => true, 'options' => ['Personal Document', 'Educational / Handouts', 'Office / Administrative Pack', 'Commercial Bulk Pack']],
                    ['key' => 'page_count', 'label' => 'Original Pages to Copy', 'type' => 'number', 'required' => true, 'default' => 1],
                ]),
                'requires_manual_quote' => 1,
                'internal_cost_estimate' => 15.00,
                'display_order' => 2,
            ],
            [
                'id' => 'pcat_banner',
                'category_key' => 'banner_large_format',
                'name' => 'Banner & Large-Format Printing',
                'description' => 'High-resolution flex, SAV vinyl, roll-up stands, advertising, event, school & organisational banners priced per configurable foot basis.',
                'icon' => 'Maximize2',
                'pricing_mode' => 'banner_area',
                'measurement_method' => 'per_sq_ft',
                'unit_label' => 'sq.ft',
                'base_rate' => 650.00,
                'bw_rate' => 500.00,
                'color_rate' => 650.00,
                'min_quantity' => 1,
                'urgent_fee_type' => 'percent',
                'urgent_fee_value' => 30.00,
                'paper_sizes' => json_encode(['Flex Banner (Standard 440gsm)', 'SAV Self-Adhesive Sticker', 'Backlit / Billboard Vinyl', 'Reflective Banner', 'Roll-Up Stand Print']),
                'size_rates' => json_encode(['Flex Banner (Standard 440gsm)' => 1.0, 'SAV Self-Adhesive Sticker' => 1.35, 'Backlit / Billboard Vinyl' => 1.6, 'Reflective Banner' => 1.85, 'Roll-Up Stand Print' => 1.5]),
                'finishing_options' => json_encode([
                    ['code' => 'eyelets', 'label' => 'Metal Eyelets (Grommets)', 'fee' => 800],
                    ['code' => 'wood_pocket', 'label' => 'Top & Bottom Pipe/Wood Pockets', 'fee' => 1000],
                    ['code' => 'hemming', 'label' => 'Reinforced Edge Hemming', 'fee' => 700],
                    ['code' => 'wooden_frame', 'label' => 'Wooden Mounting Frame', 'fee' => 4500],
                    ['code' => 'rollup_hardware', 'label' => 'Broad-Base Aluminum Roll-Up Stand', 'fee' => 28000],
                ]),
                'bulk_discounts' => json_encode([
                    ['min_qty' => 5, 'discount_percent' => 8, 'label' => '5+ banners: 8% off'],
                    ['min_qty' => 15, 'discount_percent' => 15, 'label' => '15+ banners: 15% off'],
                ]),
                'field_schema' => json_encode([
                    ['key' => 'banner_purpose', 'label' => 'Banner Category', 'type' => 'select', 'required' => true, 'options' => ['Business Advertising', 'Promotional Campaign', 'Event / Wedding / Celebration', 'School / Church / Organisation', 'Political / Outdoor Signage']],
                    ['key' => 'width_ft', 'label' => 'Width (Feet)', 'type' => 'number', 'required' => true, 'default' => 4],
                    ['key' => 'height_ft', 'label' => 'Height (Feet)', 'type' => 'number', 'required' => true, 'default' => 3],
                ]),
                'requires_manual_quote' => 1,
                'internal_cost_estimate' => 350.00,
                'display_order' => 3,
            ],
            [
                'id' => 'pcat_idcard',
                'category_key' => 'plastic_id_cards',
                'name' => 'Plastic ID Cards',
                'description' => 'Durable thermal-printed PVC plastic ID cards for staff, students, schools, companies & membership organisations.',
                'icon' => 'CreditCard',
                'pricing_mode' => 'per_card',
                'measurement_method' => 'per_card',
                'unit_label' => 'card',
                'base_rate' => 1500.00,
                'bw_rate' => 1200.00,
                'color_rate' => 1500.00,
                'min_quantity' => 1,
                'urgent_fee_type' => 'flat',
                'urgent_fee_value' => 2500.00,
                'paper_sizes' => json_encode(['CR80 Standard PVC (Double-Sided)', 'CR80 Standard PVC (Single-Sided)', 'Smart RFID / Proximity Card']),
                'size_rates' => json_encode(['CR80 Standard PVC (Double-Sided)' => 1.0, 'CR80 Standard PVC (Single-Sided)' => 0.85, 'Smart RFID / Proximity Card' => 1.6]),
                'finishing_options' => json_encode([
                    ['code' => 'lanyard_plain', 'label' => 'Plain Neck Lanyard + Casing', 'fee' => 500],
                    ['code' => 'lanyard_branded', 'label' => 'Branded Printed Lanyard + Holder', 'fee' => 1200],
                    ['code' => 'qr_barcode', 'label' => 'Variable QR / Barcode Data Encoding', 'fee' => 1000],
                ]),
                'bulk_discounts' => json_encode([
                    ['min_qty' => 20, 'discount_percent' => 10, 'label' => '20+ cards: 10% off'],
                    ['min_qty' => 50, 'discount_percent' => 20, 'label' => '50+ cards: 20% off'],
                    ['min_qty' => 200, 'discount_percent' => 30, 'label' => '200+ cards: 30% off'],
                ]),
                'field_schema' => json_encode([
                    ['key' => 'card_audience', 'label' => 'ID Card Type', 'type' => 'select', 'required' => true, 'options' => ['Staff / Corporate ID Card', 'Student / School ID Card', 'Organisation / Membership Card', 'Visitor / Event Pass']],
                    ['key' => 'double_sided', 'label' => 'Print Sides', 'type' => 'select', 'required' => true, 'options' => ['Double-Sided (Front & Back)', 'Single-Sided (Front Only)']],
                ]),
                'requires_manual_quote' => 1,
                'internal_cost_estimate' => 650.00,
                'display_order' => 4,
            ],
            [
                'id' => 'pcat_photo',
                'category_key' => 'photo_image_printing',
                'name' => 'Photo & Image Printing',
                'description' => 'Studio-grade passport photographs, general glossy/matte photos & high-clarity image prints.',
                'icon' => 'Image',
                'pricing_mode' => 'photo_unit',
                'measurement_method' => 'per_photo',
                'unit_label' => 'print',
                'base_rate' => 500.00,
                'bw_rate' => 400.00,
                'color_rate' => 500.00,
                'min_quantity' => 1,
                'urgent_fee_type' => 'flat',
                'urgent_fee_value' => 1000.00,
                'paper_sizes' => json_encode(['Passport Pack (4 Copies / Sheet)', '4x6 inches (Standard Photo)', '5x7 inches (Portrait)', '8x10 inches (Frame Size)', 'A4 Photo Paper Sheet']),
                'size_rates' => json_encode(['Passport Pack (4 Copies / Sheet)' => 1.2, '4x6 inches (Standard Photo)' => 1.0, '5x7 inches (Portrait)' => 1.6, '8x10 inches (Frame Size)' => 2.8, 'A4 Photo Paper Sheet' => 3.0]),
                'finishing_options' => json_encode([
                    ['code' => 'photo_lamination', 'label' => 'Crystal Photo Lamination', 'fee' => 400],
                    ['code' => 'frame_mounting', 'label' => 'Classic Wall Frame Mounting', 'fee' => 3500],
                    ['code' => 'background_cleanup', 'label' => 'Passport White/Blue Background Retouch', 'fee' => 500],
                ]),
                'bulk_discounts' => json_encode([
                    ['min_qty' => 25, 'discount_percent' => 10, 'label' => '25+ prints: 10% off'],
                    ['min_qty' => 100, 'discount_percent' => 20, 'label' => '100+ prints: 20% off'],
                ]),
                'field_schema' => json_encode([
                    ['key' => 'photo_type', 'label' => 'Photo Service Type', 'type' => 'select', 'required' => true, 'options' => ['Passport Photographs', 'General Photographs', 'Event / Studio Images', 'Graphic Artwork / Flyer Photo Print']],
                    ['key' => 'paper_finish', 'label' => 'Paper Finish', 'type' => 'select', 'required' => false, 'options' => ['High Gloss Photo Paper', 'Silky Matte Photo Paper', 'Luster Pro Paper']],
                ]),
                'requires_manual_quote' => 1,
                'internal_cost_estimate' => 200.00,
                'display_order' => 5,
            ],
            [
                'id' => 'pcat_custom',
                'category_key' => 'custom_print_quote',
                'name' => 'Custom & Special Printing Request',
                'description' => 'Manual quotation requests for flyers, receipt books, branded souvenirs, packaging, calendars, letterheads or special jobs.',
                'icon' => 'Sparkles',
                'pricing_mode' => 'custom_quote',
                'measurement_method' => 'manual',
                'unit_label' => 'job',
                'base_rate' => 0.00,
                'bw_rate' => 0.00,
                'color_rate' => 0.00,
                'min_quantity' => 1,
                'urgent_fee_type' => 'percent',
                'urgent_fee_value' => 25.00,
                'paper_sizes' => json_encode(['Custom Specification (Reviewed Manually)']),
                'size_rates' => json_encode(['Custom Specification (Reviewed Manually)' => 1.0]),
                'finishing_options' => json_encode([
                    ['code' => 'design_assistance', 'label' => 'Pre-Press Layout / Artwork Formatting', 'fee' => 2500],
                    ['code' => 'special_packaging', 'label' => 'Protective Carton Packaging', 'fee' => 1500],
                ]),
                'bulk_discounts' => json_encode([]),
                'field_schema' => json_encode([
                    ['key' => 'custom_item_type', 'label' => 'Requested Printing Product', 'type' => 'text', 'required' => true],
                ]),
                'requires_manual_quote' => 1,
                'internal_cost_estimate' => 0.00,
                'display_order' => 6,
            ],
        ];

        foreach ($categories as $c) {
            try {
                $db->execute(
                    'INSERT IGNORE INTO printing_service_categories
                     (id, category_key, name, description, icon, pricing_mode, measurement_method, unit_label, base_rate, bw_rate, color_rate, min_quantity, urgent_fee_type, urgent_fee_value, paper_sizes, size_rates, finishing_options, bulk_discounts, field_schema, requires_manual_quote, internal_cost_estimate, is_active, display_order)
                     VALUES (:id, :category_key, :name, :description, :icon, :pricing_mode, :measurement_method, :unit_label, :base_rate, :bw_rate, :color_rate, :min_quantity, :urgent_fee_type, :urgent_fee_value, :paper_sizes, :size_rates, :finishing_options, :bulk_discounts, :field_schema, :requires_manual_quote, :internal_cost_estimate, 1, :display_order)',
                    $c
                );
                $applied[] = 'print_cat:' . $c['category_key'];
            } catch (Throwable $e) {
                $errors[] = 'print_cat:' . $c['category_key'] . ' => ' . $e->getMessage();
            }
        }

        // Seed configurable Lagos delivery zones (idempotent)
        $zones = [
            ['pzone_office_nearby', 'lagos_ibejulekki', 'Ibeju-Lekki & Sangotedo Axis', 'Ibeju-Lekki LGA / Lekki LCDA', 'Sangotedo, Abijo, Awoyaya, Lakowe, Bogije, Elemoro, Ibeju', 'fixed', 2000.00, 1, 50000.00, 'Same Day (2–5 hrs)', 1],
            ['pzone_etiosa', 'lagos_etiosa', 'Lekki, Ajah & Eti-Osa Axis', 'Eti-Osa LGA / Eti-Osa East LCDA', 'Ajah, Badore, Chevron, Lekki Phase 1, Ikate, Victoria Island, Ikoyi', 'fixed', 3500.00, 1, 75000.00, 'Same Day / Next Business Day', 2],
            ['pzone_island', 'lagos_island', 'Lagos Island Commercial Axis', 'Lagos Island LGA / East LCDA', 'Marina, CMS, Broad Street, Obalende, Idumota', 'fixed', 4000.00, 0, 0.00, 'Next Business Day', 3],
            ['pzone_mainland', 'lagos_mainland', 'Central Mainland (Yaba, Surulere, Ikeja)', 'Lagos Mainland / Surulere / Ikeja LGA', 'Yaba, Ebute Metta, Surulere, Ikeja, Maryland, Anthony, Gbagada', 'fixed', 4500.00, 0, 0.00, 'Next Business Day', 4],
            ['pzone_west', 'lagos_west', 'Alimosho, Agege, Oshodi & Amuwo Axis', 'Alimosho / Agege / Oshodi-Isolo / Amuwo-Odofin LGA', 'Egbeda, Idimu, Ikotun, Ipaja, Agege, Oshodi, Festac, Mile 2', 'fixed', 5500.00, 0, 0.00, '1–2 Business Days', 5],
            ['pzone_outskirts', 'lagos_outskirts', 'Ikorodu, Epe, Badagry & Custom Freight', 'Ikorodu / Epe / Badagry / Other Lagos LGAs', 'Ikorodu, Epe Town, Badagry, Bulk Bulk/Palletised School Deliveries', 'manual_quote', 0.00, 0, 0.00, 'Confirmed on Quotation', 6],
        ];
        foreach ($zones as $z) {
            try {
                $db->execute(
                    'INSERT IGNORE INTO printing_delivery_zones
                     (id, zone_key, destination_group, lga_lcda, towns_covered, pricing_mode, fixed_fee, free_delivery_enabled, free_delivery_min_order, estimated_eta, is_active, display_order)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
                    $z
                );
                $applied[] = 'print_zone:' . $z[1];
            } catch (Throwable $e) {
                $errors[] = 'print_zone:' . $z[1] . ' => ' . $e->getMessage();
            }
        }

        // Seed default printing module settings cleanly
        try {
            $defaultPrintSettings = [
                'office_collection_title' => 'HambakTech Main Office Collection Centre',
                'office_collection_address' => 'HambakTech Services Hub, Sangotedo / Ajah Corridor, Lagos State, Nigeria',
                'office_collection_hours' => 'Monday – Saturday, 8:30 AM – 6:00 PM',
                'printing_support_phone' => '09127469686',
                'printing_support_whatsapp' => '09155104724',
                'printing_support_email' => 'support@hambaktech.com.ng',
                'allow_deposit_default' => false,
                'default_deposit_percent' => 50,
                'max_upload_mb' => 15,
                'allowed_file_types' => ['PDF', 'DOC', 'DOCX', 'JPG', 'JPEG', 'PNG', 'WEBP', 'TIFF', 'CDR', 'AI', 'PSD', 'ZIP'],
                'collection_notice' => 'Office collection is completely free (₦0 delivery fee). Wait for your "Ready for Collection" notification before coming to pick up.',
                'delivery_notice' => 'Paid delivery operates across Lagos LGAs & LCDAs. Delivery fees are billed separately from printing charges and confirmed before dispatch.',
            ];
            $db->execute(
                'INSERT IGNORE INTO system_settings (id, setting_key, setting_value, category, description, updated_at)
                 VALUES (:id, "printing_settings", :val, "printing", "Printing & Document Services Office Collection, Deposit & Delivery Settings", NOW())',
                [
                    'id' => Security::generateUuid(),
                    'val' => json_encode($defaultPrintSettings, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ]
            );
        } catch (Throwable $e) {
            $errors[] = 'setting:printing_settings => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncPrintingModuleSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    public static function syncAcademyPhase1Schema(Database $db, bool $force = false): void
    {
        static $syncedAcademy = false;
        if ($syncedAcademy && !$force) {
            return;
        }
        $syncedAcademy = true;
        if (!$force && self::isStampFresh('schemasync_syncAcademyPhase1Schema', 86400)) {
            return;
        }

        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS academy_application_events (
                    id VARCHAR(36) PRIMARY KEY,
                    application_id VARCHAR(36) NOT NULL,
                    from_status VARCHAR(64) NULL,
                    to_status VARCHAR(64) NOT NULL,
                    action VARCHAR(64) NOT NULL,
                    actor_user_id VARCHAR(36) NULL,
                    actor_name VARCHAR(191) NOT NULL DEFAULT "System",
                    actor_role VARCHAR(50) NOT NULL DEFAULT "system",
                    notes TEXT NULL,
                    metadata_json JSON NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_aae_app (application_id, created_at),
                    INDEX idx_aae_status (to_status, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );

            $db->execute(
                'CREATE TABLE IF NOT EXISTS academy_account_invitations (
                    id VARCHAR(36) PRIMARY KEY,
                    application_id VARCHAR(36) NOT NULL,
                    email VARCHAR(191) NOT NULL,
                    full_name VARCHAR(191) NOT NULL,
                    phone VARCHAR(32) NULL,
                    token_hash VARCHAR(64) NOT NULL,
                    expires_at DATETIME NOT NULL,
                    used_at DATETIME NULL,
                    created_user_id VARCHAR(36) NULL,
                    status ENUM("pending", "accepted", "expired", "revoked") NOT NULL DEFAULT "pending",
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY uk_aai_token (token_hash),
                    INDEX idx_aai_email (email),
                    INDEX idx_aai_app (application_id, status)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );

            $appCols = [
                'applicant_response' => 'TEXT NULL AFTER info_request_message',
                'applicant_responded_at' => 'DATETIME NULL AFTER applicant_response',
                'resubmission_count' => 'INT NOT NULL DEFAULT 0 AFTER applicant_responded_at',
                'resubmit_token_hash' => 'VARCHAR(64) NULL AFTER resubmission_count',
                'resubmit_token_expires_at' => 'DATETIME NULL AFTER resubmit_token_hash',
                'enrollment_requirements_met' => 'TINYINT(1) NOT NULL DEFAULT 0 AFTER resubmit_token_expires_at',
                'enrollment_exception' => 'TINYINT(1) NOT NULL DEFAULT 0 AFTER enrollment_requirements_met',
                'enrollment_exception_reason' => 'TEXT NULL AFTER enrollment_exception',
                'enrollment_exception_by' => 'VARCHAR(36) NULL AFTER enrollment_exception_reason',
                'enrolled_at' => 'DATETIME NULL AFTER enrollment_exception_by',
                'enrolled_by' => 'VARCHAR(36) NULL AFTER enrolled_at',
                'withdrawn_at' => 'DATETIME NULL AFTER enrolled_by',
                'withdrawal_reason' => 'TEXT NULL AFTER withdrawn_at',
                'account_link_status' => 'ENUM("unlinked", "invited", "linked") NOT NULL DEFAULT "unlinked" AFTER withdrawal_reason',
                'deleted_at' => 'DATETIME NULL AFTER account_link_status',
            ];
            foreach ($appCols as $col => $def) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "academy_applications" AND COLUMN_NAME = :c',
                    ['c' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `academy_applications` ADD COLUMN `{$col}` {$def}");
                }
            }

            $stuCols = [
                'withdrawn_at' => 'DATETIME NULL AFTER academic_status',
                'withdrawal_reason' => 'TEXT NULL AFTER withdrawn_at',
                'deleted_at' => 'DATETIME NULL AFTER withdrawal_reason',
            ];
            foreach ($stuCols as $col => $def) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "academy_students" AND COLUMN_NAME = :c',
                    ['c' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `academy_students` ADD COLUMN `{$col}` {$def}");
                }
            }
        } catch (Throwable) {
        }
            self::markStampFresh('schemasync_syncAcademyPhase1Schema');
    }

    /**
     * Synchronizes HAMBAK Tech Academy (HTDA) Complete LMS Phase 2 tables and additive columns.
     * Procedure-free, idempotent, zero destructive operations.
     */
    public static function syncAcademyLmsSchema(Database $db, bool $force = false): array
    {
        static $syncedLms = false;
        if ($syncedLms && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $syncedLms = true;
        if (!$force && self::isStampFresh('schemasync_syncAcademyLmsSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        self::syncAcademyPhase1Schema($db, $force);

        $applied = [];
        $errors = [];

        $courseCols = [
            'delivery_modes' => 'VARCHAR(120) NOT NULL DEFAULT "physical,online,hybrid" AFTER curriculum_outline',
            'prerequisites' => 'TEXT NULL AFTER delivery_modes',
            'requirements_text' => 'TEXT NULL AFTER prerequisites',
            'passing_score_percent' => 'DECIMAL(5,2) NOT NULL DEFAULT 60.00 AFTER requirements_text',
            'min_attendance_percent' => 'DECIMAL(5,2) NOT NULL DEFAULT 75.00 AFTER passing_score_percent',
            'min_lesson_completion_percent' => 'DECIMAL(5,2) NOT NULL DEFAULT 80.00 AFTER min_attendance_percent',
            'installment_allowed' => 'TINYINT(1) NOT NULL DEFAULT 1 AFTER min_lesson_completion_percent',
            'installment_min_percent' => 'DECIMAL(5,2) NOT NULL DEFAULT 50.00 AFTER installment_allowed',
        ];
        foreach ($courseCols as $col => $def) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "academy_courses" AND COLUMN_NAME = :c',
                    ['c' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `academy_courses` ADD COLUMN `{$col}` {$def}");
                    $applied[] = 'col:academy_courses.' . $col;
                }
            } catch (Throwable $e) {
                $errors[] = 'col:academy_courses.' . $col . ' => ' . $e->getMessage();
            }
        }

        $stuCols = [
            'cohort_id' => 'VARCHAR(36) NULL AFTER course_id',
            'instructor_id' => 'VARCHAR(36) NULL AFTER cohort_id',
            'delivery_mode' => 'VARCHAR(32) NOT NULL DEFAULT "physical" AFTER instructor_id',
            'tuition_total' => 'DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER delivery_mode',
            'tuition_paid' => 'DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER tuition_total',
            'overall_progress_percent' => 'DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER tuition_paid',
            'attendance_percent' => 'DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER overall_progress_percent',
            'assessment_average_percent' => 'DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER attendance_percent',
            'certificate_eligible' => 'TINYINT(1) NOT NULL DEFAULT 0 AFTER assessment_average_percent',
        ];
        foreach ($stuCols as $col => $def) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "academy_students" AND COLUMN_NAME = :c',
                    ['c' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `academy_students` ADD COLUMN `{$col}` {$def}");
                    $applied[] = 'col:academy_students.' . $col;
                }
            } catch (Throwable $e) {
                $errors[] = 'col:academy_students.' . $col . ' => ' . $e->getMessage();
            }
        }

        $tables = [
            'academy_instructors' => 'CREATE TABLE IF NOT EXISTS academy_instructors (
                id VARCHAR(36) PRIMARY KEY,
                user_id VARCHAR(36) NULL,
                instructor_code VARCHAR(40) NOT NULL UNIQUE,
                full_name VARCHAR(191) NOT NULL,
                email VARCHAR(191) NOT NULL,
                phone VARCHAR(32) NULL,
                whatsapp_number VARCHAR(32) NULL,
                specialization VARCHAR(191) NULL,
                qualifications TEXT NULL,
                bio TEXT NULL,
                avatar_url VARCHAR(500) NULL,
                status ENUM("active", "inactive") NOT NULL DEFAULT "active",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uk_ai_user (user_id),
                INDEX idx_ai_email (email),
                INDEX idx_ai_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_cohorts' => 'CREATE TABLE IF NOT EXISTS academy_cohorts (
                id VARCHAR(36) PRIMARY KEY,
                course_id VARCHAR(36) NOT NULL,
                instructor_id VARCHAR(36) NULL,
                cohort_code VARCHAR(64) NOT NULL UNIQUE,
                title VARCHAR(191) NOT NULL,
                delivery_mode ENUM("physical", "online", "hybrid") NOT NULL DEFAULT "physical",
                campus_venue VARCHAR(255) NULL,
                online_meeting_link VARCHAR(500) NULL,
                schedule_summary VARCHAR(255) NULL,
                timetable_json JSON NULL,
                start_date DATE NULL,
                end_date DATE NULL,
                capacity INT NOT NULL DEFAULT 30,
                status ENUM("upcoming", "active", "completed", "archived") NOT NULL DEFAULT "active",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_acoh_course (course_id, status),
                INDEX idx_acoh_instr (instructor_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_timetable_sessions' => 'CREATE TABLE IF NOT EXISTS academy_timetable_sessions (
                id VARCHAR(36) PRIMARY KEY,
                cohort_id VARCHAR(36) NOT NULL,
                course_id VARCHAR(36) NOT NULL,
                instructor_id VARCHAR(36) NULL,
                day_of_week ENUM("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday") NOT NULL DEFAULT "Monday",
                session_date DATE NULL,
                start_time VARCHAR(16) NOT NULL DEFAULT "09:00",
                end_time VARCHAR(16) NOT NULL DEFAULT "12:00",
                topic VARCHAR(255) NOT NULL,
                delivery_mode ENUM("physical", "online", "hybrid") NOT NULL DEFAULT "physical",
                venue_or_link VARCHAR(500) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_ats_cohort (cohort_id, day_of_week),
                INDEX idx_ats_instr (instructor_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_modules' => 'CREATE TABLE IF NOT EXISTS academy_modules (
                id VARCHAR(36) PRIMARY KEY,
                course_id VARCHAR(36) NOT NULL,
                title VARCHAR(191) NOT NULL,
                subject_area VARCHAR(120) NULL,
                description TEXT NULL,
                sort_order INT NOT NULL DEFAULT 1,
                is_published TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_am_course (course_id, sort_order)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_lessons' => 'CREATE TABLE IF NOT EXISTS academy_lessons (
                id VARCHAR(36) PRIMARY KEY,
                module_id VARCHAR(36) NOT NULL,
                course_id VARCHAR(36) NOT NULL,
                title VARCHAR(191) NOT NULL,
                topic_name VARCHAR(191) NULL,
                content_type ENUM("text", "video", "pdf", "practical", "mixed") NOT NULL DEFAULT "text",
                body_content MEDIUMTEXT NULL,
                video_url VARCHAR(500) NULL,
                resource_file_path VARCHAR(500) NULL,
                resource_file_name VARCHAR(255) NULL,
                duration_mins INT NOT NULL DEFAULT 45,
                sort_order INT NOT NULL DEFAULT 1,
                is_published TINYINT(1) NOT NULL DEFAULT 1,
                created_by VARCHAR(36) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_al_module (module_id, sort_order),
                INDEX idx_al_course (course_id, is_published)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_lesson_progress' => 'CREATE TABLE IF NOT EXISTS academy_lesson_progress (
                id VARCHAR(36) PRIMARY KEY,
                student_id VARCHAR(36) NOT NULL,
                lesson_id VARCHAR(36) NOT NULL,
                course_id VARCHAR(36) NOT NULL,
                status ENUM("not_started", "in_progress", "completed") NOT NULL DEFAULT "not_started",
                progress_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                time_spent_mins INT NOT NULL DEFAULT 0,
                completed_at DATETIME NULL,
                last_accessed_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uk_alp_student_lesson (student_id, lesson_id),
                INDEX idx_alp_student_course (student_id, course_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_labs' => 'CREATE TABLE IF NOT EXISTS academy_labs (
                id VARCHAR(36) PRIMARY KEY,
                name VARCHAR(150) NOT NULL,
                room_code VARCHAR(40) NOT NULL UNIQUE,
                location VARCHAR(191) NULL,
                capacity INT NOT NULL DEFAULT 20,
                equipment_summary TEXT NULL,
                status ENUM("active", "maintenance", "inactive") NOT NULL DEFAULT "active",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_workstations' => 'CREATE TABLE IF NOT EXISTS academy_workstations (
                id VARCHAR(36) PRIMARY KEY,
                lab_id VARCHAR(36) NOT NULL,
                asset_tag VARCHAR(64) NOT NULL UNIQUE,
                label VARCHAR(120) NOT NULL,
                specs VARCHAR(255) NULL,
                status ENUM("available", "maintenance", "retired") NOT NULL DEFAULT "available",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_aw_lab (lab_id, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_practical_bookings' => 'CREATE TABLE IF NOT EXISTS academy_practical_bookings (
                id VARCHAR(36) PRIMARY KEY,
                workstation_id VARCHAR(36) NOT NULL,
                lab_id VARCHAR(36) NOT NULL,
                student_id VARCHAR(36) NOT NULL,
                cohort_id VARCHAR(36) NULL,
                lesson_id VARCHAR(36) NULL,
                booking_date DATE NOT NULL,
                slot_label VARCHAR(64) NOT NULL,
                purpose VARCHAR(255) NULL,
                status ENUM("booked", "checked_in", "completed", "cancelled", "no_show") NOT NULL DEFAULT "booked",
                completion_notes TEXT NULL,
                verified_by VARCHAR(36) NULL,
                verified_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_apb_student (student_id, booking_date),
                INDEX idx_apb_slot (workstation_id, booking_date, slot_label, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_assessments' => 'CREATE TABLE IF NOT EXISTS academy_assessments (
                id VARCHAR(36) PRIMARY KEY,
                course_id VARCHAR(36) NOT NULL,
                cohort_id VARCHAR(36) NULL,
                module_id VARCHAR(36) NULL,
                instructor_id VARCHAR(36) NULL,
                assessment_type ENUM("assignment", "quiz", "exam") NOT NULL DEFAULT "assignment",
                title VARCHAR(191) NOT NULL,
                instructions TEXT NULL,
                questions_json JSON NULL,
                max_score DECIMAL(8,2) NOT NULL DEFAULT 100.00,
                passing_score DECIMAL(8,2) NOT NULL DEFAULT 60.00,
                weight_percent DECIMAL(5,2) NOT NULL DEFAULT 100.00,
                duration_mins INT NULL,
                due_at DATETIME NULL,
                is_published TINYINT(1) NOT NULL DEFAULT 1,
                allow_resubmit TINYINT(1) NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_aa_course (course_id, cohort_id, is_published)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_submissions' => 'CREATE TABLE IF NOT EXISTS academy_submissions (
                id VARCHAR(36) PRIMARY KEY,
                assessment_id VARCHAR(36) NOT NULL,
                student_id VARCHAR(36) NOT NULL,
                answers_json JSON NULL,
                text_response MEDIUMTEXT NULL,
                attachment_path VARCHAR(500) NULL,
                attachment_name VARCHAR(255) NULL,
                auto_score DECIMAL(8,2) NULL,
                manual_score DECIMAL(8,2) NULL,
                final_score DECIMAL(8,2) NULL,
                max_score DECIMAL(8,2) NOT NULL DEFAULT 100.00,
                feedback TEXT NULL,
                status ENUM("draft", "submitted", "graded", "returned") NOT NULL DEFAULT "submitted",
                started_at DATETIME NULL,
                submitted_at DATETIME NULL,
                graded_by VARCHAR(36) NULL,
                graded_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uk_as_assess_student (assessment_id, student_id),
                INDEX idx_as_student (student_id, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_attendance' => 'CREATE TABLE IF NOT EXISTS academy_attendance (
                id VARCHAR(36) PRIMARY KEY,
                cohort_id VARCHAR(36) NOT NULL,
                class_date DATE NOT NULL,
                session_topic VARCHAR(255) NULL,
                student_id VARCHAR(36) NOT NULL,
                status ENUM("present", "absent", "late", "excused") NOT NULL DEFAULT "present",
                notes VARCHAR(255) NULL,
                marked_by VARCHAR(36) NULL,
                marked_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uk_aatt_session_student (cohort_id, class_date, student_id),
                INDEX idx_aatt_student (student_id, class_date)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_tuition_invoices' => 'CREATE TABLE IF NOT EXISTS academy_tuition_invoices (
                id VARCHAR(36) PRIMARY KEY,
                invoice_no VARCHAR(64) NOT NULL UNIQUE,
                student_id VARCHAR(36) NOT NULL,
                application_id VARCHAR(36) NULL,
                course_id VARCHAR(36) NOT NULL,
                cohort_id VARCHAR(36) NULL,
                total_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                paid_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                balance_due DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                installment_allowed TINYINT(1) NOT NULL DEFAULT 1,
                min_initial_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                due_date DATE NULL,
                status ENUM("unpaid", "partially_paid", "paid", "waived") NOT NULL DEFAULT "unpaid",
                notes TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uk_ati_student_course (student_id, course_id),
                INDEX idx_ati_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_payments' => 'CREATE TABLE IF NOT EXISTS academy_payments (
                id VARCHAR(36) PRIMARY KEY,
                invoice_id VARCHAR(36) NOT NULL,
                student_id VARCHAR(36) NOT NULL,
                user_id VARCHAR(36) NULL,
                course_id VARCHAR(36) NOT NULL,
                payment_ref VARCHAR(100) NOT NULL UNIQUE,
                receipt_no VARCHAR(64) NOT NULL UNIQUE,
                idempotency_key VARCHAR(120) NULL,
                amount DECIMAL(15,2) NOT NULL,
                channel ENUM("wallet", "paystack", "bank_transfer", "manual") NOT NULL DEFAULT "wallet",
                wallet_transaction_id VARCHAR(64) NULL,
                gateway_reference VARCHAR(120) NULL,
                proof_file_path VARCHAR(500) NULL,
                payer_name VARCHAR(191) NULL,
                notes TEXT NULL,
                status ENUM("pending", "confirmed", "rejected", "refunded") NOT NULL DEFAULT "pending",
                verified_by VARCHAR(36) NULL,
                verified_at DATETIME NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uk_apay_idem (idempotency_key),
                INDEX idx_apay_student (student_id, created_at),
                INDEX idx_apay_invoice (invoice_id, status),
                INDEX idx_apay_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_certificates' => 'CREATE TABLE IF NOT EXISTS academy_certificates (
                id VARCHAR(36) PRIMARY KEY,
                certificate_no VARCHAR(64) NOT NULL UNIQUE,
                student_id VARCHAR(36) NOT NULL,
                course_id VARCHAR(36) NOT NULL,
                cohort_id VARCHAR(36) NULL,
                qr_token VARCHAR(128) NOT NULL UNIQUE,
                student_name_snapshot VARCHAR(191) NOT NULL,
                course_title_snapshot VARCHAR(191) NOT NULL,
                grade_label VARCHAR(40) NOT NULL DEFAULT "Pass",
                final_score DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                attendance_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                completion_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                issued_by VARCHAR(36) NULL,
                issued_at DATETIME NOT NULL,
                status ENUM("active", "revoked") NOT NULL DEFAULT "active",
                revoked_by VARCHAR(36) NULL,
                revoked_at DATETIME NULL,
                revoke_reason TEXT NULL,
                override_eligibility TINYINT(1) NOT NULL DEFAULT 0,
                override_reason TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_acert_student (student_id, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'academy_announcements' => 'CREATE TABLE IF NOT EXISTS academy_announcements (
                id VARCHAR(36) PRIMARY KEY,
                course_id VARCHAR(36) NULL,
                cohort_id VARCHAR(36) NULL,
                target_role ENUM("all", "student", "instructor") NOT NULL DEFAULT "all",
                title VARCHAR(191) NOT NULL,
                message TEXT NOT NULL,
                priority ENUM("normal", "important", "urgent") NOT NULL DEFAULT "normal",
                send_in_app TINYINT(1) NOT NULL DEFAULT 1,
                send_email TINYINT(1) NOT NULL DEFAULT 0,
                whatsapp_broadcast_text TEXT NULL,
                created_by VARCHAR(36) NULL,
                created_by_name VARCHAR(191) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_aann_scope (course_id, cohort_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($tables as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t',
                    ['t' => $tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncAcademyLmsSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    public static function syncProviderServiceMapping(
        Database $db,
        string $providerId,
        string $serviceKey,
        string $endpoint,
        float $wholesaleCost,
        int $isActive = 1
    ): void {
        $sk = trim($serviceKey);
        $pid = trim($providerId) !== '' ? trim($providerId) : '2sureverify';
        if ($sk === '' || in_array(strtolower($pid), ['hambak_manual', 'internal_manual'], true)) {
            if ($sk !== '') {
                try {
                    $db->execute(
                        'DELETE FROM provider_service_mappings WHERE LOWER(COALESCE(provider_id, "")) IN ("hambak_manual", "internal_manual") AND service_key = :sk',
                        ['sk' => $sk]
                    );
                } catch (Throwable) {
                }
            }
            return;
        }
        try {
            $existing = $db->fetchOne(
                'SELECT id FROM provider_service_mappings WHERE provider_id = :pid AND service_key = :sk LIMIT 1',
                ['pid' => $pid, 'sk' => $sk]
            );
            if ($existing) {
                $db->execute(
                    'UPDATE provider_service_mappings
                     SET provider_endpoint = :ep, wholesale_cost = :wc, is_active = :act
                     WHERE id = :id',
                    [
                        'ep' => $endpoint,
                        'wc' => max(0.0, $wholesaleCost),
                        'act' => $isActive ? 1 : 0,
                        'id' => $existing['id'],
                    ]
                );
            } else {
                $db->execute(
                    'INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
                     VALUES (UUID(), :pid, :sk, :ep, NULL, :wc, :act)',
                    [
                        'pid' => $pid,
                        'sk' => $sk,
                        'ep' => $endpoint,
                        'wc' => max(0.0, $wholesaleCost),
                        'act' => $isActive ? 1 : 0,
                    ]
                );
            }
        } catch (Throwable) {
        }
    }

    public static function syncTheGreenDomeMappings(Database $db): int
    {
        $idMap = [
            'bvn_v1' => 'psm_tgd_bvn_v1',
            'bvn_v2' => 'psm_tgd_bvn_v2',
            'bvn_v3' => 'psm_tgd_bvn_v3',
            'nin_v1' => 'psm_tgd_nin_v1',
            'nin_v2' => 'psm_tgd_nin_v2',
            'nin_v3' => 'psm_tgd_nin_v3',
            'vnin_verification' => 'psm_tgd_vnin',
            'phone_v1' => 'psm_tgd_phone_v1',
            'phone_v2' => 'psm_tgd_phone_v2',
            'phone_v3' => 'psm_tgd_phone_v3',
            'demo_v1' => 'psm_tgd_demo_v1',
            'demo_v2' => 'psm_tgd_demo_v2',
            'demo_v3' => 'psm_tgd_demo_v3',
            'ipe_clearance' => 'psm_tgd_ipe',
            'validation' => 'psm_tgd_val_short',
            'nin_validation' => 'psm_tgd_validation',
            'personalization' => 'psm_tgd_pers_short',
            'personalization_2' => 'psm_tgd_pers_2_short',
            'nin_personalization' => 'psm_tgd_personalization',
            'nin_personalization_2' => 'psm_tgd_personalization_2',
            'bvn_full' => 'psm_tgd_bvn_full',
            'express_personalization' => 'psm_tgd_express_pers_short',
            'nin_express_personalization' => 'psm_tgd_express_personalization',
        ];
        $tariffs = \HambakTech\Adapters\Verification\TheGreenDomeAdapter::getCatalogTariffs();
        $supportedKeys = [];
        $updatedCount = 0;

        foreach ($tariffs as $sk => $spec) {
            $id = $idMap[$sk] ?? ('psm_tgd_' . $sk);
            $ep = (string)$spec['endpoint'];
            $cost = (float)$spec['wholesale_cost'];
            $isUnconfirmed = !empty($spec['unconfirmed']) || $cost <= 0;
            $targetActive = $isUnconfirmed ? 0 : 1;
            $targetSchemaVerified = $isUnconfirmed ? 0 : 1;
            $supportedKeys[] = $sk;
            try {
                $exists = $db->fetchOne(
                    'SELECT id, provider_endpoint, wholesale_cost, is_active, schema_verified FROM provider_service_mappings WHERE LOWER(provider_id) = "thegreendome" AND service_key = :sk LIMIT 1',
                    ['sk' => $sk]
                );
                if (!$exists) {
                    $db->execute(
                        'INSERT IGNORE INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active, schema_verified)
                         VALUES (:id, "thegreendome", :sk, :ep, NULL, :wc, :act, :sv)',
                        ['id' => $id, 'sk' => $sk, 'ep' => $ep, 'wc' => $cost, 'act' => $targetActive, 'sv' => $targetSchemaVerified]
                    );
                    $updatedCount++;
                } else {
                    $curEp = trim((string)($exists['provider_endpoint'] ?? ''));
                    $curWc = (float)($exists['wholesale_cost'] ?? 0);
                    $curAct = (int)($exists['is_active'] ?? 1);
                    $curSv = (int)($exists['schema_verified'] ?? 0);
                    if ($curEp !== $ep || abs($curWc - $cost) >= 0.01 || $curAct !== $targetActive || $curSv !== $targetSchemaVerified) {
                        $db->execute(
                            'UPDATE provider_service_mappings
                             SET provider_endpoint = :ep,
                                 wholesale_cost = :wc,
                                 is_active = :act,
                                 schema_verified = :sv
                             WHERE id = :id',
                            [
                                'ep' => $ep,
                                'wc' => $cost,
                                'act' => $targetActive,
                                'sv' => $targetSchemaVerified,
                                'id' => $exists['id'],
                            ]
                        );
                        $updatedCount++;
                    }
                }

                // Repair matching service_catalogue rows currently assigned to thegreendome with stale endpoints or drifted wholesale_cost
                $catRow = $db->fetchOne(
                    'SELECT id, endpoint, wholesale_cost, selling_price, is_active, provider_schema_verified
                     FROM service_catalogue
                     WHERE LOWER(COALESCE(provider_id, "")) = "thegreendome"
                       AND COALESCE(fulfilment_mode, "provider_instant") <> "internal_manual"
                       AND service_key = :sk
                     LIMIT 1',
                    ['sk' => $sk]
                );
                if ($catRow) {
                    $catEp = trim((string)($catRow['endpoint'] ?? ''));
                    $catWc = (float)($catRow['wholesale_cost'] ?? 0);
                    $catSp = (float)($catRow['selling_price'] ?? 0);
                    $catAct = (int)($catRow['is_active'] ?? 0);
                    $catSv = (int)($catRow['provider_schema_verified'] ?? 0);
                    $nextSp = (!$isUnconfirmed && $catSp < $cost) ? $cost : $catSp;
                    $nextCatAct = $isUnconfirmed ? 0 : $catAct;
                    if ($catEp !== $ep || abs($catWc - $cost) >= 0.01 || $nextSp !== $catSp || $catAct !== $nextCatAct || $catSv !== $targetSchemaVerified) {
                        $db->execute(
                            'UPDATE service_catalogue
                             SET endpoint = :ep,
                                 wholesale_cost = :wc,
                                 selling_price = :sp,
                                 is_active = :act,
                                 provider_schema_verified = :sv,
                                 updated_at = NOW()
                             WHERE id = :id',
                            [
                                'ep' => $ep,
                                'wc' => $cost,
                                'sp' => $nextSp,
                                'act' => $nextCatAct,
                                'sv' => $targetSchemaVerified,
                                'id' => $catRow['id'],
                            ]
                        );
                        $updatedCount++;
                    }
                }
            } catch (Throwable) {
            }
        }

        // Remove unsupported legacy placeholder mappings under thegreendome (e.g., modification_clearance, nin_delinking, npc_attestation)
        try {
            $placeholders = implode(',', array_fill(0, count($supportedKeys), '?'));
            $db->execute(
                "DELETE FROM provider_service_mappings WHERE LOWER(provider_id) = 'thegreendome' AND service_key NOT IN ({$placeholders})",
                $supportedKeys
            );
        } catch (Throwable) {
        }

        return $updatedCount;
    }

    public static function syncManualFulfilmentPhase5Schema(Database $db, bool $force = false): void
    {
        static $syncedP5 = false;
        if ($syncedP5 && !$force) {
            return;
        }
        $syncedP5 = true;
        if (!$force && self::isStampFresh('schemasync_syncManualFulfilmentPhase5Schema', 86400)) {
            return;
        }

        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS verification_status_history (
                    id VARCHAR(36) PRIMARY KEY,
                    record_id VARCHAR(36) NOT NULL,
                    previous_status VARCHAR(40) NULL,
                    new_status VARCHAR(40) NOT NULL,
                    actor_type ENUM("customer", "provider", "admin", "system") NOT NULL DEFAULT "system",
                    actor_id VARCHAR(36) NULL,
                    remarks TEXT NULL,
                    is_customer_visible TINYINT(1) NOT NULL DEFAULT 1,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_vsh_record (record_id, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS manual_fulfilment_notes (
                    id VARCHAR(36) PRIMARY KEY,
                    domain VARCHAR(40) NOT NULL,
                    record_id VARCHAR(36) NOT NULL,
                    reference_number VARCHAR(64) NULL,
                    author_id VARCHAR(36) NOT NULL,
                    author_name VARCHAR(191) NOT NULL,
                    category ENUM("general", "document_review", "verification", "clarification", "escalation", "supervision") NOT NULL DEFAULT "general",
                    content TEXT NOT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_mfn_domain_record (domain, record_id, created_at),
                    INDEX idx_mfn_author (author_id, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS manual_fulfilment_assignment_history (
                    id VARCHAR(36) PRIMARY KEY,
                    domain VARCHAR(40) NOT NULL,
                    record_id VARCHAR(36) NOT NULL,
                    action ENUM("claimed", "assigned", "reassigned", "accepted", "declined", "released") NOT NULL,
                    previous_assignee_id VARCHAR(36) NULL,
                    new_assignee_id VARCHAR(36) NULL,
                    new_assignee_name VARCHAR(191) NULL,
                    actor_id VARCHAR(36) NOT NULL,
                    actor_name VARCHAR(191) NOT NULL,
                    reason TEXT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_mfah_domain_record (domain, record_id, created_at),
                    INDEX idx_mfah_assignee (new_assignee_id, created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );

            $commonCols = [
                'assigned_by' => 'ADD COLUMN assigned_by VARCHAR(36) NULL',
                'assigned_to' => 'ADD COLUMN assigned_to VARCHAR(36) NULL',
                'assigned_staff_name' => 'ADD COLUMN assigned_staff_name VARCHAR(150) NULL',
                'assigned_at' => 'ADD COLUMN assigned_at DATETIME NULL',
                'assignment_accepted_at' => 'ADD COLUMN assignment_accepted_at DATETIME NULL',
                'result_verified_by' => 'ADD COLUMN result_verified_by VARCHAR(36) NULL',
                'result_verified_at' => 'ADD COLUMN result_verified_at DATETIME NULL',
                'result_verification_status' => 'ADD COLUMN result_verification_status ENUM("none", "pending_verification", "verified", "rejected") NOT NULL DEFAULT "none"',
                'result_verification_notes' => 'ADD COLUMN result_verification_notes TEXT NULL',
                'clarification_deadline' => 'ADD COLUMN clarification_deadline DATETIME NULL',
                'cancelled_at' => 'ADD COLUMN cancelled_at DATETIME NULL',
                'cancelled_by' => 'ADD COLUMN cancelled_by VARCHAR(36) NULL',
                'cancellation_reason' => 'ADD COLUMN cancellation_reason TEXT NULL',
            ];
            $tableMap = [
                'modification_requests' => $commonCols + ['refunded_at' => 'ADD COLUMN refunded_at DATETIME NULL'],
                'enrolment_orders' => $commonCols + ['refunded_at' => 'ADD COLUMN refunded_at DATETIME NULL'],
                'verification_records' => $commonCols + [
                    'reviewed_by' => 'ADD COLUMN reviewed_by VARCHAR(100) NULL',
                    'reviewed_at' => 'ADD COLUMN reviewed_at DATETIME NULL',
                    'refunded_at' => 'ADD COLUMN refunded_at DATETIME NULL',
                    'supporting_documents' => 'ADD COLUMN supporting_documents JSON NULL',
                ],
            ];
            foreach ($tableMap as $tbl => $cols) {
                foreach ($cols as $col => $clause) {
                    $exists = $db->fetchOne(
                        'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND COLUMN_NAME = :col',
                        ['tbl' => $tbl, 'col' => $col]
                    );
                    if (!$exists) {
                        $db->execute("ALTER TABLE `{$tbl}` {$clause}");
                    }
                }
            }

            foreach (['modification_requests', 'enrolment_orders'] as $enumTbl) {
                $colType = $db->fetchOne(
                    'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND COLUMN_NAME = "status"',
                    ['tbl' => $enumTbl]
                );
                if ($colType && !str_contains((string)($colType['COLUMN_TYPE'] ?? ''), 'cancelled')) {
                    $db->execute("ALTER TABLE `{$enumTbl}` MODIFY COLUMN status ENUM(\"pending\", \"under_review\", \"assigned\", \"processing\", \"query_required\", \"completed\", \"failed\", \"rejected\", \"refunded\", \"cancelled\") NOT NULL DEFAULT \"pending\"");
                }
            }
        } catch (Throwable) {
        }
            self::markStampFresh('schemasync_syncManualFulfilmentPhase5Schema');
    }

    /**
     * Phase 6B Secure Document Management Schema Synchronization (idempotent, procedure-free).
     * Mirrors 2026_12_secure_documents_phase6b_upgrade.sql without dropping or altering historical files.
     */
    public static function syncSecureDocumentsPhase6BSchema(Database $db, bool $force = false): array
    {
        static $syncedP6b = false;
        if ($syncedP6b && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $syncedP6b = true;
        if (!$force && self::isStampFresh('schemasync_syncSecureDocumentsPhase6BSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        try {
            $hadReleaseCol = (bool)$db->fetchOne(
                'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "identity_result_documents" AND COLUMN_NAME = "release_status" LIMIT 1'
            );

            $irdCols = [
                'version_number' => 'ADD COLUMN version_number INT UNSIGNED NOT NULL DEFAULT 1',
                'is_current' => 'ADD COLUMN is_current TINYINT(1) NOT NULL DEFAULT 1',
                'supersedes_document_id' => 'ADD COLUMN supersedes_document_id VARCHAR(36) NULL',
                'verification_status' => 'ADD COLUMN verification_status ENUM("pending_verification", "verified", "rejected", "superseded", "provider_ready") NOT NULL DEFAULT "provider_ready"',
                'verified_by' => 'ADD COLUMN verified_by VARCHAR(36) NULL',
                'verified_at' => 'ADD COLUMN verified_at DATETIME NULL',
                'verification_notes' => 'ADD COLUMN verification_notes TEXT NULL',
                'release_status' => 'ADD COLUMN release_status ENUM("locked", "released", "revoked") NOT NULL DEFAULT "locked"',
                'released_at' => 'ADD COLUMN released_at DATETIME NULL',
                'storage_root_key' => 'ADD COLUMN storage_root_key VARCHAR(40) NOT NULL DEFAULT "legacy_abs"',
                'relative_path' => 'ADD COLUMN relative_path VARCHAR(500) NULL',
            ];
            foreach ($irdCols as $col => $clause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "identity_result_documents" AND COLUMN_NAME = :col LIMIT 1',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `identity_result_documents` {$clause}");
                    $applied[] = "col:identity_result_documents.{$col}";
                }
            }

            $irdIndexes = [
                'idx_ird_domain_record_ver' => 'CREATE INDEX idx_ird_domain_record_ver ON identity_result_documents (domain, record_id, version_number)',
                'idx_ird_current_release' => 'CREATE INDEX idx_ird_current_release ON identity_result_documents (domain, record_id, is_current, release_status)',
                'idx_ird_supersedes' => 'CREATE INDEX idx_ird_supersedes ON identity_result_documents (supersedes_document_id)',
            ];
            foreach ($irdIndexes as $idxName => $idxSql) {
                $idxExists = $db->fetchOne(
                    'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "identity_result_documents" AND INDEX_NAME = :idx LIMIT 1',
                    ['idx' => $idxName]
                );
                if (!$idxExists) {
                    $db->execute($idxSql);
                    $applied[] = "idx:identity_result_documents.{$idxName}";
                }
            }

            $udCols = [
                'application_domain' => 'ADD COLUMN application_domain VARCHAR(40) NULL',
                'application_id' => 'ADD COLUMN application_id VARCHAR(36) NULL',
                'sha256_hash' => 'ADD COLUMN sha256_hash VARCHAR(64) NULL',
                'storage_root_key' => 'ADD COLUMN storage_root_key VARCHAR(40) NOT NULL DEFAULT "legacy_abs"',
                'relative_path' => 'ADD COLUMN relative_path VARCHAR(500) NULL',
                'linked_at' => 'ADD COLUMN linked_at DATETIME NULL',
            ];
            foreach ($udCols as $col => $clause) {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "uploaded_documents" AND COLUMN_NAME = :col LIMIT 1',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `uploaded_documents` {$clause}");
                    $applied[] = "col:uploaded_documents.{$col}";
                }
            }

            $udIndexes = [
                'idx_ud_app' => 'CREATE INDEX idx_ud_app ON uploaded_documents (application_domain, application_id)',
                'idx_ud_sha256' => 'CREATE INDEX idx_ud_sha256 ON uploaded_documents (sha256_hash)',
            ];
            foreach ($udIndexes as $idxName => $idxSql) {
                $idxExists = $db->fetchOne(
                    'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "uploaded_documents" AND INDEX_NAME = :idx LIMIT 1',
                    ['idx' => $idxName]
                );
                if (!$idxExists) {
                    $db->execute($idxSql);
                    $applied[] = "idx:uploaded_documents.{$idxName}";
                }
            }

            foreach ([
                'notifications' => 'uniq_notif_user_event',
                'customer_messages' => 'uniq_cm_user_event',
            ] as $tbl => $uniqIdx) {
                $colExists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND COLUMN_NAME = "event_key" LIMIT 1',
                    ['tbl' => $tbl]
                );
                if (!$colExists) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN event_key VARCHAR(160) NULL");
                    $applied[] = "col:{$tbl}.event_key";
                }
                $idxExists = $db->fetchOne(
                    'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND INDEX_NAME = :idx LIMIT 1',
                    ['tbl' => $tbl, 'idx' => $uniqIdx]
                );
                if (!$idxExists) {
                    $db->execute("CREATE UNIQUE INDEX `{$uniqIdx}` ON `{$tbl}` (user_id, event_key)");
                    $applied[] = "idx:{$tbl}.{$uniqIdx}";
                }
            }

            // Conservative initial backfill only if Phase 6B columns were added on this sync
            if (!$hadReleaseCol) {
                $db->execute(
                    "UPDATE identity_result_documents
                     SET verification_status = CASE
                             WHEN document_source = 'admin_uploaded' THEN 'pending_verification'
                             WHEN retrieval_status = 'ready' THEN 'provider_ready'
                             ELSE 'pending_verification'
                         END,
                         release_status = 'locked',
                         released_at = NULL,
                         storage_root_key = 'legacy_abs'"
                );

                $domainTables = [
                    'modification' => ['table' => 'modification_requests', 'prov_col' => 'provider_id', 'done_statuses' => "'completed'", 'has_sec' => true],
                    'enrolment' => ['table' => 'enrolment_orders', 'prov_col' => 'provider_id', 'done_statuses' => "'completed'", 'has_sec' => false],
                    'verification' => ['table' => 'verification_records', 'prov_col' => 'provider', 'done_statuses' => "'completed', 'verified', 'successful'", 'has_sec' => false],
                ];
                foreach ($domainTables as $dom => $meta) {
                    $tblExists = $db->fetchOne(
                        'SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl LIMIT 1',
                        ['tbl' => $meta['table']]
                    );
                    if (!$tblExists) {
                        continue;
                    }
                    $t = $meta['table'];
                    $pCol = $meta['prov_col'];
                    $doneList = $meta['done_statuses'];
                    $secWhenClause = $meta['has_sec']
                        ? "WHEN p.result_payload IS NOT NULL AND JSON_VALID(p.result_payload) AND ird.id = JSON_UNQUOTE(JSON_EXTRACT(p.result_payload, '$.secondary_document_id')) THEN 1"
                        : '';
                    $secBoolExpr = $meta['has_sec']
                        ? "(p.result_payload IS NOT NULL AND JSON_VALID(p.result_payload) AND ird.id = JSON_UNQUOTE(JSON_EXTRACT(p.result_payload, '$.secondary_document_id')))"
                        : '(1 = 0)';
                    $secCond = $meta['has_sec']
                        ? "OR {$secBoolExpr}"
                        : '';
                    $db->execute(
                        "UPDATE identity_result_documents ird
                         INNER JOIN `{$t}` p ON p.id = ird.record_id AND ird.domain = :dom
                         SET
                             ird.is_current = CASE
                                 WHEN p.result_document_id IS NOT NULL AND ird.id = p.result_document_id THEN 1
                                 {$secWhenClause}
                                 WHEN p.result_document_id IS NULL THEN 1
                                 ELSE 0
                             END,
                             ird.verification_status = CASE
                                 WHEN p.result_document_id IS NOT NULL AND ird.id <> p.result_document_id
                                      AND NOT {$secBoolExpr} THEN 'superseded'
                                 WHEN p.result_verification_status = 'verified' THEN 'verified'
                                 WHEN p.result_verification_status = 'rejected' THEN 'rejected'
                                 WHEN p.result_verification_status = 'pending_verification' THEN 'pending_verification'
                                 WHEN ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary')
                                      AND ird.retrieval_status = 'ready' THEN 'provider_ready'
                                 ELSE 'pending_verification'
                             END,
                             ird.verified_by = CASE
                                 WHEN p.result_verification_status IN ('verified', 'rejected')
                                      AND (p.result_document_id IS NULL OR ird.id = p.result_document_id) THEN p.result_verified_by
                                 ELSE NULL
                             END,
                             ird.verified_at = CASE
                                 WHEN p.result_verification_status IN ('verified', 'rejected')
                                      AND (p.result_document_id IS NULL OR ird.id = p.result_document_id) THEN p.result_verified_at
                                 ELSE NULL
                             END,
                             ird.verification_notes = CASE
                                 WHEN p.result_verification_status IN ('verified', 'rejected')
                                      AND (p.result_document_id IS NULL OR ird.id = p.result_document_id) THEN p.result_verification_notes
                                 ELSE NULL
                             END,
                             ird.release_status = CASE
                                 WHEN p.status IN ({$doneList})
                                      AND ird.retrieval_status = 'ready'
                                      AND (ird.id = p.result_document_id {$secCond})
                                      AND (
                                          ((COALESCE(p.fulfilment_mode, '') = 'internal_manual' OR COALESCE(p.`{$pCol}`, '') IN ('hambak_manual', 'internal_manual')) AND p.result_verification_status = 'verified')
                                          OR (COALESCE(p.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(p.`{$pCol}`, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary') AND COALESCE(p.result_verification_status, 'none') IN ('none', 'verified'))
                                          OR (COALESCE(p.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(p.`{$pCol}`, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source = 'admin_uploaded' AND p.result_verification_status = 'verified')
                                      ) THEN 'released'
                                 ELSE 'locked'
                             END,
                             ird.released_at = CASE
                                 WHEN p.status IN ({$doneList})
                                      AND ird.retrieval_status = 'ready'
                                      AND (ird.id = p.result_document_id {$secCond})
                                      AND (
                                          ((COALESCE(p.fulfilment_mode, '') = 'internal_manual' OR COALESCE(p.`{$pCol}`, '') IN ('hambak_manual', 'internal_manual')) AND p.result_verification_status = 'verified')
                                          OR (COALESCE(p.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(p.`{$pCol}`, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source IN ('provider_base64', 'provider_url', 'provider_binary') AND COALESCE(p.result_verification_status, 'none') IN ('none', 'verified'))
                                          OR (COALESCE(p.fulfilment_mode, '') <> 'internal_manual' AND COALESCE(p.`{$pCol}`, '') NOT IN ('hambak_manual', 'internal_manual') AND ird.document_source = 'admin_uploaded' AND p.result_verification_status = 'verified')
                                      ) THEN COALESCE(p.completed_at, p.result_verified_at, p.updated_at, ird.created_at)
                                 ELSE NULL
                             END",
                        ['dom' => $dom]
                    );
                }
                $applied[] = 'backfill:phase6b_conservative_release';
            }
        } catch (Throwable $e) {
            $errors[] = 'phase6b_sync => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncSecureDocumentsPhase6BSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Phase 7B: Safe, idempotent financial idempotency schema synchronization.
     * - Ensures activity_footprints exists and adds nullable idempotency/audit columns.
     * - Runs non-mutating empty-string and duplicate-key preflight diagnostics before adding UNIQUE constraints.
     * - Preserves existing UNIQUE constraints (including Stage3Migration uq_mod_user_idemp) and never
     *   deletes, merges, suffixes, or rewrites historical rows.
     * - Drops legacy non-unique idempotency indexes ONLY after target UNIQUE index existence is verified.
     */
    public static function syncPhase7FinancialIdempotencySchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncPhase7FinancialIdempotencySchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $tableExists = static function (string $table) use ($db): bool {
            $row = $db->fetchOne(
                'SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl LIMIT 1',
                ['tbl' => $table]
            );
            return (bool)$row;
        };

        $columnExists = static function (string $table, string $column) use ($db): bool {
            $row = $db->fetchOne(
                'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND COLUMN_NAME = :col LIMIT 1',
                ['tbl' => $table, 'col' => $column]
            );
            return (bool)$row;
        };

        $indexExists = static function (string $table, string $indexName) use ($db): bool {
            $row = $db->fetchOne(
                'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND INDEX_NAME = :idx LIMIT 1',
                ['tbl' => $table, 'idx' => $indexName]
            );
            return (bool)$row;
        };

        $nonUniqueIndexExists = static function (string $table, string $indexName) use ($db): bool {
            $row = $db->fetchOne(
                'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND INDEX_NAME = :idx AND NON_UNIQUE = 1 LIMIT 1',
                ['tbl' => $table, 'idx' => $indexName]
            );
            return (bool)$row;
        };

        $hasCompositeUnique = static function (string $table, string $col1, string $col2) use ($db): ?string {
            $row = $db->fetchOne(
                'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND NON_UNIQUE = 0
                 GROUP BY INDEX_NAME
                 HAVING COUNT(*) = 2
                    AND MAX(CASE WHEN SEQ_IN_INDEX = 1 THEN COLUMN_NAME END) = :c1
                    AND MAX(CASE WHEN SEQ_IN_INDEX = 2 THEN COLUMN_NAME END) = :c2
                 LIMIT 1',
                ['tbl' => $table, 'c1' => $col1, 'c2' => $col2]
            );
            return $row ? (string)$row['INDEX_NAME'] : null;
        };

        $hasSingleUnique = static function (string $table, string $col) use ($db): ?string {
            $row = $db->fetchOne(
                'SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND NON_UNIQUE = 0
                 GROUP BY INDEX_NAME
                 HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = :col
                 LIMIT 1',
                ['tbl' => $table, 'col' => $col]
            );
            return $row ? (string)$row['INDEX_NAME'] : null;
        };

        // 1. Ensure activity_footprints table exists (matches FootprintService::ensureTable())
        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS activity_footprints (
                    id VARCHAR(50) PRIMARY KEY,
                    user_id VARCHAR(50) NULL,
                    user_email VARCHAR(191) NULL,
                    user_name VARCHAR(191) NULL,
                    category ENUM("auth", "wallet", "service", "admin", "security", "visitor") NOT NULL,
                    action VARCHAR(100) NOT NULL,
                    service_type VARCHAR(100) NULL,
                    reference VARCHAR(100) NULL,
                    provider VARCHAR(100) NULL,
                    status ENUM("pending", "processing", "successful", "failed") NOT NULL DEFAULT "successful",
                    amount DECIMAL(16, 2) NULL,
                    error_message TEXT NULL,
                    metadata JSON NULL,
                    ip_address VARCHAR(50) NULL,
                    user_agent VARCHAR(500) NULL,
                    device_info VARCHAR(100) NULL,
                    browser_info VARCHAR(100) NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_fp_created (created_at),
                    INDEX idx_fp_category (category),
                    INDEX idx_fp_user (user_id),
                    INDEX idx_fp_status (status),
                    INDEX idx_fp_ref (reference)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $applied[] = 'table:activity_footprints';
        } catch (Throwable $e) {
            $errors[] = 'table:activity_footprints => ' . $e->getMessage();
        }

        // 2. Additive NULLable columns
        $additiveColumns = [
            'verification_records' => [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
                'provider_response' => 'ADD COLUMN provider_response JSON NULL',
                'normalized_status' => 'ADD COLUMN normalized_status VARCHAR(32) NULL',
            ],
            'modification_requests' => [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
            ],
            'enrolment_orders' => [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
            ],
            'telecom_orders' => [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(100) NULL',
                'normalized_status' => 'ADD COLUMN normalized_status VARCHAR(32) NULL',
                'provider_status' => 'ADD COLUMN provider_status VARCHAR(64) NULL',
                'provider_response' => 'ADD COLUMN provider_response JSON NULL',
                'cost_breakdown' => 'ADD COLUMN cost_breakdown JSON NULL',
            ],
            'referral_withdrawals' => [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
            ],
            'printing_orders' => [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
                'refund_reference' => 'ADD COLUMN refund_reference VARCHAR(120) NULL',
            ],
            'kyc_submissions' => [
                'idempotency_key' => 'ADD COLUMN idempotency_key VARCHAR(120) NULL',
                'payment_reference' => 'ADD COLUMN payment_reference VARCHAR(120) NULL',
            ],
        ];

        foreach ($additiveColumns as $table => $cols) {
            if (!$tableExists($table)) {
                continue;
            }
            foreach ($cols as $col => $clause) {
                try {
                    if (!$columnExists($table, $col)) {
                        $db->execute("ALTER TABLE `{$table}` {$clause}");
                        $applied[] = "col:{$table}.{$col}";
                    }
                } catch (Throwable $e) {
                    $errors[] = "col:{$table}.{$col} => " . $e->getMessage();
                }
            }
        }

        // 3. Non-unique lookup/audit indexes
        $nonUniqueIndexes = [
            ['table' => 'verification_records', 'index' => 'idx_vr_norm_status', 'sql' => 'CREATE INDEX idx_vr_norm_status ON verification_records (normalized_status)'],
            ['table' => 'telecom_orders', 'index' => 'idx_to_norm_status', 'sql' => 'CREATE INDEX idx_to_norm_status ON telecom_orders (normalized_status)'],
            ['table' => 'audit_logs', 'index' => 'idx_audit_user', 'sql' => 'CREATE INDEX idx_audit_user ON audit_logs (user_id, created_at)'],
        ];
        foreach ($nonUniqueIndexes as $item) {
            try {
                if ($tableExists($item['table']) && !$indexExists($item['table'], $item['index'])) {
                    $db->execute($item['sql']);
                    $applied[] = "idx:{$item['table']}.{$item['index']}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:{$item['table']}.{$item['index']} => " . $e->getMessage();
            }
        }

        // 4. Guarded composite UNIQUE (user_id, idempotency_key) upgrades
        $userIdempTargets = [
            ['table' => 'verification_records', 'new_index' => 'uniq_vr_user_idemp', 'old_index' => 'idx_vr_idemp'],
            ['table' => 'modification_requests', 'new_index' => 'uniq_mr_user_idemp', 'old_index' => 'idx_mr_idemp'],
            ['table' => 'enrolment_orders', 'new_index' => 'uniq_eo_user_idemp', 'old_index' => 'idx_eo_idemp'],
            ['table' => 'telecom_orders', 'new_index' => 'uniq_to_user_idemp', 'old_index' => 'idx_to_idem'],
            ['table' => 'referral_withdrawals', 'new_index' => 'uniq_rw_user_idemp', 'old_index' => 'idx_rw_idemp'],
            ['table' => 'printing_orders', 'new_index' => 'uniq_po_user_idemp', 'old_index' => null],
            ['table' => 'kyc_submissions', 'new_index' => 'uniq_kyc_user_idemp', 'old_index' => null],
        ];

        foreach ($userIdempTargets as $cfg) {
            $table = $cfg['table'];
            $newIdx = $cfg['new_index'];
            $oldIdx = $cfg['old_index'];

            try {
                if (!$tableExists($table) || !$columnExists($table, 'user_id') || !$columnExists($table, 'idempotency_key')) {
                    continue;
                }

                $existingUniq = $hasCompositeUnique($table, 'user_id', 'idempotency_key');
                if ($existingUniq === null) {
                    $emptyRow = $db->fetchOne(
                        "SELECT COUNT(*) AS cnt FROM `{$table}` WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) = ''"
                    );
                    $emptyCount = (int)($emptyRow['cnt'] ?? 0);

                    $dupRow = $db->fetchOne(
                        "SELECT COUNT(*) AS grp_cnt FROM (
                            SELECT user_id, idempotency_key
                            FROM `{$table}`
                            WHERE idempotency_key IS NOT NULL AND TRIM(idempotency_key) <> ''
                            GROUP BY user_id, idempotency_key
                            HAVING COUNT(*) > 1
                         ) d"
                    );
                    $dupGroups = (int)($dupRow['grp_cnt'] ?? 0);

                    if ($emptyCount > 0 || $dupGroups > 0) {
                        $errors[] = "idx:{$table}.{$newIdx} => preflight aborted: found {$emptyCount} empty-string keys and {$dupGroups} duplicate (user_id, idempotency_key) groups";
                        continue;
                    }

                    $db->execute("ALTER TABLE `{$table}` ADD UNIQUE KEY `{$newIdx}` (user_id, idempotency_key)");
                    $applied[] = "idx:{$table}.{$newIdx}";
                    $existingUniq = $hasCompositeUnique($table, 'user_id', 'idempotency_key');
                }

                if ($existingUniq !== null && $oldIdx !== null && $nonUniqueIndexExists($table, $oldIdx)) {
                    $db->execute("DROP INDEX `{$oldIdx}` ON `{$table}`");
                    $applied[] = "drop_legacy_idx:{$table}.{$oldIdx}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:{$table}.{$newIdx} => " . $e->getMessage();
            }
        }

        // 5. Guarded single-column UNIQUE upgrades (refund_reference / payment_reference)
        $singleUniqTargets = [
            ['table' => 'printing_orders', 'column' => 'refund_reference', 'new_index' => 'uniq_po_refund_ref'],
            ['table' => 'kyc_submissions', 'column' => 'payment_reference', 'new_index' => 'uniq_kyc_pay_ref'],
        ];

        foreach ($singleUniqTargets as $cfg) {
            $table = $cfg['table'];
            $col = $cfg['column'];
            $newIdx = $cfg['new_index'];

            try {
                if (!$tableExists($table) || !$columnExists($table, $col)) {
                    continue;
                }

                $existingUniq = $hasSingleUnique($table, $col);
                if ($existingUniq === null) {
                    $emptyRow = $db->fetchOne(
                        "SELECT COUNT(*) AS cnt FROM `{$table}` WHERE `{$col}` IS NOT NULL AND TRIM(`{$col}`) = ''"
                    );
                    $emptyCount = (int)($emptyRow['cnt'] ?? 0);

                    $dupRow = $db->fetchOne(
                        "SELECT COUNT(*) AS grp_cnt FROM (
                            SELECT `{$col}`
                            FROM `{$table}`
                            WHERE `{$col}` IS NOT NULL AND TRIM(`{$col}`) <> ''
                            GROUP BY `{$col}`
                            HAVING COUNT(*) > 1
                         ) d"
                    );
                    $dupGroups = (int)($dupRow['grp_cnt'] ?? 0);

                    if ($emptyCount > 0 || $dupGroups > 0) {
                        $errors[] = "idx:{$table}.{$newIdx} => preflight aborted: found {$emptyCount} empty-string values and {$dupGroups} duplicate {$col} groups";
                        continue;
                    }

                    $db->execute("ALTER TABLE `{$table}` ADD UNIQUE KEY `{$newIdx}` (`{$col}`)");
                    $applied[] = "idx:{$table}.{$newIdx}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:{$table}.{$newIdx} => " . $e->getMessage();
            }
        }

        // 6. identity_webhook_deliveries -> provider-scoped composite uniqueness (provider_id, delivery_id)
        try {
            if ($tableExists('identity_webhook_deliveries')) {
                $compUniq = $hasCompositeUnique('identity_webhook_deliveries', 'provider_id', 'delivery_id');
                if ($compUniq === null) {
                    $emptyRow = $db->fetchOne(
                        "SELECT COUNT(*) AS cnt FROM identity_webhook_deliveries WHERE delivery_id IS NULL OR TRIM(delivery_id) = ''"
                    );
                    $emptyCount = (int)($emptyRow['cnt'] ?? 0);

                    $dupRow = $db->fetchOne(
                        "SELECT COUNT(*) AS grp_cnt FROM (
                            SELECT provider_id, delivery_id
                            FROM identity_webhook_deliveries
                            WHERE delivery_id IS NOT NULL AND TRIM(delivery_id) <> ''
                            GROUP BY provider_id, delivery_id
                            HAVING COUNT(*) > 1
                         ) d"
                    );
                    $dupGroups = (int)($dupRow['grp_cnt'] ?? 0);

                    if ($emptyCount > 0 || $dupGroups > 0) {
                        $errors[] = "idx:identity_webhook_deliveries.uniq_iwd_prov_delivery => preflight aborted: found {$emptyCount} empty delivery_id and {$dupGroups} duplicate (provider_id, delivery_id) groups";
                    } else {
                        $db->execute('ALTER TABLE identity_webhook_deliveries ADD UNIQUE KEY uniq_iwd_prov_delivery (provider_id, delivery_id)');
                        $applied[] = 'idx:identity_webhook_deliveries.uniq_iwd_prov_delivery';
                        $compUniq = $hasCompositeUnique('identity_webhook_deliveries', 'provider_id', 'delivery_id');
                    }
                }

                if (!$indexExists('identity_webhook_deliveries', 'idx_iwd_delivery')) {
                    $db->execute('CREATE INDEX idx_iwd_delivery ON identity_webhook_deliveries (delivery_id)');
                    $applied[] = 'idx:identity_webhook_deliveries.idx_iwd_delivery';
                }

                if (!$indexExists('identity_webhook_deliveries', 'idx_iwd_prov_hash')) {
                    $db->execute('CREATE INDEX idx_iwd_prov_hash ON identity_webhook_deliveries (provider_id, payload_hash)');
                    $applied[] = 'idx:identity_webhook_deliveries.idx_iwd_prov_hash';
                }

                if ($compUniq !== null) {
                    $singleUniq = $hasSingleUnique('identity_webhook_deliveries', 'delivery_id');
                    if ($singleUniq !== null) {
                        $safeSingle = str_replace('`', '', $singleUniq);
                        $db->execute("ALTER TABLE identity_webhook_deliveries DROP INDEX `{$safeSingle}`");
                        $applied[] = "drop_legacy_idx:identity_webhook_deliveries.{$safeSingle}";
                    }
                }
            }
        } catch (Throwable $e) {
            $errors[] = 'idx:identity_webhook_deliveries => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncPhase7FinancialIdempotencySchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Phase 7G: Idempotent Manual Internal Cost Management, Turnaround Units,
     * SLA Cost Tiers, Audit Logs, Provider Price Audit Snapshots & Initial
     * HAMBAK_MANUAL Routing Backfill (never clobbers admin cost/routing edits
     * and preserves all selling prices, order rows, and routing_snapshot values).
     */
    public static function syncManualCostSchemaAndDefaults(Database $db, bool $force = false): array
    {
        static $syncedP7g = false;
        if ($syncedP7g && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $syncedP7g = true;
        if (!$force && self::isStampFresh('schemasync_syncManualCostSchemaAndDefaults', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $colSpecs = [
            'turnaround_unit' => 'ADD COLUMN turnaround_unit ENUM("hours", "days") NOT NULL DEFAULT "hours" AFTER sla_hours',
            'manual_cost_updated_at' => 'ADD COLUMN manual_cost_updated_at DATETIME NULL AFTER internal_fulfilment_cost',
            'manual_cost_updated_by' => 'ADD COLUMN manual_cost_updated_by VARCHAR(36) NULL AFTER manual_cost_updated_at',
            'phase7g_routing_initialized_at' => 'ADD COLUMN phase7g_routing_initialized_at DATETIME NULL AFTER routing_initialized_at',
        ];
        foreach ($colSpecs as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "service_catalogue" AND COLUMN_NAME = :col LIMIT 1',
                    ['col' => $col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE service_catalogue {$clause}");
                    $applied[] = "col:service_catalogue.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:service_catalogue.{$col} => " . $e->getMessage();
            }
        }

        try {
            $db->execute(
                'CREATE TABLE IF NOT EXISTS service_manual_cost_tiers (
                    id VARCHAR(36) PRIMARY KEY,
                    service_key VARCHAR(100) NOT NULL,
                    tier_key VARCHAR(64) NOT NULL,
                    tier_label VARCHAR(150) NOT NULL,
                    internal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                    selling_price DECIMAL(15, 2) NULL,
                    turnaround_min_value INT NOT NULL DEFAULT 24,
                    turnaround_max_value INT NULL,
                    turnaround_unit ENUM("hours", "days") NOT NULL DEFAULT "hours",
                    sla_hours INT NOT NULL DEFAULT 24,
                    is_default TINYINT(1) NOT NULL DEFAULT 0,
                    is_customer_selectable TINYINT(1) NOT NULL DEFAULT 1,
                    display_order INT NOT NULL DEFAULT 1,
                    updated_by VARCHAR(36) NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY uniq_smct_service_tier (service_key, tier_key),
                    INDEX idx_smct_service_default (service_key, is_default)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            foreach ([
                'selling_price' => 'ADD COLUMN selling_price DECIMAL(15, 2) NULL AFTER internal_cost',
                'is_customer_selectable' => 'ADD COLUMN is_customer_selectable TINYINT(1) NOT NULL DEFAULT 1 AFTER is_default',
            ] as $tCol => $tClause) {
                $tExists = $db->fetchOne(
                    'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "service_manual_cost_tiers" AND COLUMN_NAME = :col LIMIT 1',
                    ['col' => $tCol]
                );
                if (!$tExists) {
                    $db->execute("ALTER TABLE service_manual_cost_tiers {$tClause}");
                    $applied[] = "col:service_manual_cost_tiers.{$tCol}";
                }
            }
            $db->execute(
                'CREATE TABLE IF NOT EXISTS manual_cost_audit_logs (
                    id VARCHAR(36) PRIMARY KEY,
                    service_key VARCHAR(100) NOT NULL,
                    tier_key VARCHAR(64) NULL,
                    tier_label VARCHAR(150) NULL,
                    action_type VARCHAR(64) NOT NULL DEFAULT "MANUAL_COST_UPDATED",
                    previous_cost DECIMAL(15, 2) NULL,
                    new_cost DECIMAL(15, 2) NULL,
                    previous_sla_hours INT NULL,
                    new_sla_hours INT NULL,
                    previous_turnaround VARCHAR(150) NULL,
                    new_turnaround VARCHAR(150) NULL,
                    previous_turnaround_unit VARCHAR(16) NULL,
                    new_turnaround_unit VARCHAR(16) NULL,
                    previous_is_default TINYINT(1) NULL,
                    new_is_default TINYINT(1) NULL,
                    reason TEXT NOT NULL,
                    actor_user_id VARCHAR(36) NULL,
                    actor_email VARCHAR(191) NULL,
                    actor_name VARCHAR(191) NULL,
                    actor_role VARCHAR(50) NULL,
                    ip_address VARCHAR(45) NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_mcal_service (service_key, created_at),
                    INDEX idx_mcal_created (created_at)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $db->execute(
                'CREATE TABLE IF NOT EXISTS provider_price_audit_snapshots (
                    id VARCHAR(64) PRIMARY KEY,
                    provider_id VARCHAR(64) NOT NULL,
                    provider_name VARCHAR(150) NOT NULL,
                    service_key VARCHAR(120) NOT NULL,
                    service_name VARCHAR(191) NOT NULL,
                    provider_endpoint VARCHAR(191) NULL,
                    provider_cost DECIMAL(15, 2) NULL,
                    currency VARCHAR(12) NOT NULL DEFAULT "NGN",
                    availability_status ENUM("AVAILABLE", "NOT AVAILABLE", "ERROR") NOT NULL DEFAULT "NOT AVAILABLE",
                    last_successful_check_at DATETIME NULL,
                    last_checked_at DATETIME NOT NULL,
                    retrieval_error TEXT NULL,
                    raw_summary_json JSON NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY uniq_ppas_prov_svc (provider_id, service_key),
                    INDEX idx_ppas_status (provider_id, availability_status)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
            );
            $applied[] = 'tables:phase7g';
        } catch (Throwable $e) {
            $errors[] = 'tables:phase7g => ' . $e->getMessage();
        }

        // Activate hambak_manual desk strictly once via marker
        try {
            $hmMarker = $db->fetchOne('SELECT setting_key FROM system_settings WHERE setting_key = "phase7g_hambak_manual_desk_initialized" LIMIT 1');
            if (!$hmMarker) {
                $db->execute('UPDATE providers SET is_active = 1 WHERE id = "hambak_manual" AND LOWER(COALESCE(provider_type, "")) = "internal"');
                $db->execute(
                    'INSERT INTO system_settings (id, setting_key, setting_value, category, description)
                     SELECT "set_p7g_hm_desk_init", "phase7g_hambak_manual_desk_initialized", NOW(), "routing", "One-time Phase 7G initialization marker for HAMBAK MANUAL desk activation"
                     FROM DUAL
                     WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE setting_key = "phase7g_hambak_manual_desk_initialized")'
                );
                $applied[] = 'provider:hambak_manual_activated';
            }
        } catch (Throwable $e) {
            $errors[] = 'provider:hambak_manual => ' . $e->getMessage();
        }

        // Seed confidential internal cost defaults only where admin has not manually updated costs
        try {
            $db->execute('UPDATE service_catalogue SET internal_fulfilment_cost = 100.00, turnaround_unit = "hours", sla_hours = COALESCE(NULLIF(sla_hours, 0), 24) WHERE service_key IN ("nin_personalization", "nin_personalization_2") AND manual_cost_updated_at IS NULL');
            $db->execute('UPDATE service_catalogue SET internal_fulfilment_cost = 2200.00, turnaround_unit = "days", sla_hours = 72 WHERE service_key = "nin_mod_name" AND manual_cost_updated_at IS NULL');
            $db->execute(
                'UPDATE service_catalogue
                 SET internal_fulfilment_cost = 2200.00,
                     turnaround_unit = "hours",
                     sla_hours = 48,
                     estimated_turnaround = CASE
                         WHEN estimated_turnaround IS NULL OR TRIM(estimated_turnaround) = "" OR estimated_turnaround LIKE "%Business Days%"
                             THEN "24 – 48 Hours"
                         ELSE estimated_turnaround
                     END
                 WHERE service_key IN ("nin_mod_phone", "nin_mod_address") AND manual_cost_updated_at IS NULL'
            );
            $db->execute(
                'UPDATE service_catalogue
                 SET internal_fulfilment_cost = 45500.00,
                     turnaround_unit = "days",
                     sla_hours = 168,
                     estimated_turnaround = CASE
                         WHEN estimated_turnaround IS NULL OR TRIM(estimated_turnaround) = "" OR estimated_turnaround LIKE "5 – 14%"
                             THEN "7 Days (Express 24 – 48 Hours available)"
                         ELSE estimated_turnaround
                     END
                 WHERE service_key = "nin_mod_dob" AND manual_cost_updated_at IS NULL'
            );
            $db->execute(
                'UPDATE service_catalogue
                 SET internal_fulfilment_cost = 15225.00,
                     turnaround_unit = "days",
                     sla_hours = 168,
                     estimated_turnaround = CASE
                         WHEN estimated_turnaround IS NULL OR TRIM(estimated_turnaround) = "" OR estimated_turnaround LIKE "3 – 10%"
                             THEN "6 – 7 Days (Express 24 – 48 Hours available)"
                         ELSE estimated_turnaround
                     END
                 WHERE service_key = "npc_attestation" AND manual_cost_updated_at IS NULL'
            );

            $tierSeeds = [
                ['smct_pers_std', 'nin_personalization', 'standard', 'Standard Personalization', 100.00, 1, 24, 'hours', 24, 1, 1],
                ['smct_pers2_std', 'nin_personalization_2', 'standard', 'Standard Personalization V2', 100.00, 1, 24, 'hours', 24, 1, 1],
                ['smct_mod_name_std', 'nin_mod_name', 'standard', 'Standard Name Modification', 2200.00, 2, 3, 'days', 72, 1, 1],
                ['smct_mod_phone_hrs', 'nin_mod_phone', 'standard_hours', 'Phone Modification (Hours Turnaround)', 2200.00, 24, 48, 'hours', 48, 1, 1],
                ['smct_mod_addr_hrs', 'nin_mod_address', 'standard_hours', 'Address Modification (Hours Turnaround)', 2200.00, 24, 48, 'hours', 48, 1, 1],
                ['smct_mod_dob_7d', 'nin_mod_dob', 'standard_7d', 'DOB Modification — 7 Days Tier', 45500.00, 7, 7, 'days', 168, 1, 1],
                ['smct_mod_dob_exp', 'nin_mod_dob', 'express_24_48h', 'DOB Modification — 24–48 Hours Express Tier', 48500.00, 24, 48, 'hours', 48, 0, 2],
                ['smct_npc_6_7d', 'npc_attestation', 'standard_6_7d', 'NPC Attestation — 6–7 Days Tier', 15225.00, 6, 7, 'days', 168, 1, 1],
                ['smct_npc_exp', 'npc_attestation', 'express_24_48h', 'NPC Attestation — 24–48 Hours Express Tier', 18225.00, 24, 48, 'hours', 48, 0, 2],
            ];
            foreach ($tierSeeds as [$tid, $sk, $tk, $tl, $ic, $tmin, $tmax, $unit, $sla, $isDef, $ord]) {
                $db->execute(
                    'INSERT INTO service_manual_cost_tiers
                        (id, service_key, tier_key, tier_label, internal_cost, turnaround_min_value, turnaround_max_value, turnaround_unit, sla_hours, is_default, display_order)
                     SELECT :id, :sk, :tk, :tl, :ic, :tmin, :tmax, :unit, :sla, :def, :ord
                     FROM DUAL
                     WHERE NOT EXISTS (SELECT 1 FROM service_manual_cost_tiers WHERE service_key = :sk2 AND tier_key = :tk2)',
                    [
                        'id' => $tid,
                        'sk' => $sk,
                        'tk' => $tk,
                        'tl' => $tl,
                        'ic' => $ic,
                        'tmin' => $tmin,
                        'tmax' => $tmax,
                        'unit' => $unit,
                        'sla' => $sla,
                        'def' => $isDef,
                        'ord' => $ord,
                        'sk2' => $sk,
                        'tk2' => $tk,
                    ]
                );
            }
            $db->execute('UPDATE service_manual_cost_tiers SET selling_price = 51000.00, is_customer_selectable = 1 WHERE service_key = "nin_mod_dob" AND tier_key = "standard_7d" AND selling_price IS NULL');
            $db->execute('UPDATE service_manual_cost_tiers SET selling_price = 54000.00, is_customer_selectable = 1 WHERE service_key = "nin_mod_dob" AND tier_key = "express_24_48h" AND selling_price IS NULL');
            $applied[] = 'tiers:seeded';
        } catch (Throwable $e) {
            $errors[] = 'tiers:seed => ' . $e->getMessage();
        }

        // Idempotent initial routing to HAMBAK_MANUAL guarded by phase7g_routing_initialized_at IS NULL AND routing_updated_at IS NULL
        try {
            $db->execute(
                'UPDATE service_catalogue
                 SET fulfilment_mode = "provider_instant",
                     internal_manual_eligible = 0,
                     phase7g_routing_initialized_at = NOW()
                 WHERE phase7g_routing_initialized_at IS NULL
                   AND routing_updated_at IS NULL
                   AND service_key IN ("nin_v1","nin_v2","nin_v3","phone_v1","phone_v2","phone_v3","demo_v1","demo_v2","demo_v3","vnin_verification","bvn_v1","bvn_v2","bvn_v3")'
            );
            $db->execute(
                'UPDATE service_catalogue
                 SET internal_manual_eligible = 1,
                     phase7g_routing_initialized_at = NOW()
                 WHERE phase7g_routing_initialized_at IS NULL
                   AND routing_updated_at IS NULL
                   AND service_key = "bvn_retrieval"'
            );
            $db->execute(
                'UPDATE service_catalogue
                 SET fulfilment_mode = "internal_manual",
                     provider_id = "hambak_manual",
                     processing_type = "manual",
                     manual_label = "Manual Processing",
                     internal_manual_eligible = 1,
                     sla_hours = CASE
                         WHEN sla_hours IS NOT NULL AND sla_hours > 0 THEN sla_hours
                         WHEN service_key IN ("nin_personalization", "nin_personalization_2") THEN 24
                         WHEN service_key IN ("nin_mod_phone", "nin_mod_address", "ipe_clearance", "nin_validation", "modification_clearance", "nin_delinking") THEN 48
                         WHEN service_key IN ("bvn_enroll_adult", "bvn_enroll_child") THEN 120
                         ELSE 168
                     END,
                     turnaround_unit = CASE
                         WHEN service_key IN ("nin_personalization", "nin_personalization_2", "nin_mod_phone", "nin_mod_address") THEN "hours"
                         ELSE "days"
                     END,
                     eligibility_notes = "Initialized to HAMBAK_MANUAL for internal fulfilment; admin may switch between HAMBAK_MANUAL and EXTERNAL_PROVIDER with mandatory reason.",
                     phase7g_routing_initialized_at = NOW()
                 WHERE phase7g_routing_initialized_at IS NULL
                   AND routing_updated_at IS NULL
                   AND service_key IN (
                       "nin_mod_name","nin_mod_phone","nin_mod_address","nin_mod_dob",
                       "nin_mod_dob_name","nin_mod_name_phone","gender_modification",
                       "suspended_modification","bvn_generated_modification","child_modification",
                       "nin_over_age","second_nin_mod_name","second_nin_mod_phone",
                       "second_nin_mod_name_auth","second_nin_mod_phone_auth","bvn_modification",
                       "bvn_enroll_adult","bvn_enroll_child",
                       "ipe_clearance","nin_validation","modification_clearance",
                       "nin_personalization","nin_personalization_2","npc_attestation","nin_delinking"
                   )'
            );
            $db->execute('UPDATE service_catalogue SET phase7g_routing_initialized_at = NOW() WHERE phase7g_routing_initialized_at IS NULL');
            $applied[] = 'routing:phase7g_initialized';
        } catch (Throwable $e) {
            $errors[] = 'routing:phase7g => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncManualCostSchemaAndDefaults');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * NECO NCEE Registration Project (Phase 1) Schema Synchronization.
     * Mirrors 2026_12_neco_ncee_phase1_upgrade.sql without inventing official NECO dates,
     * fees, college names, or centre codes.
     */
    public static function syncNecoNceePhase1Schema(Database $db, bool $force = false): array
    {
        static $syncedNecoP1 = false;
        if ($syncedNecoP1 && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $syncedNecoP1 = true;
        if (!$force && self::isStampFresh('schemasync_syncNecoNceePhase1Schema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $ddl = [
            'neco_exam_sessions' => 'CREATE TABLE IF NOT EXISTS neco_exam_sessions (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                session_code VARCHAR(32) NOT NULL UNIQUE,
                exam_year SMALLINT UNSIGNED NOT NULL,
                title VARCHAR(191) NOT NULL,
                age_cutoff_date DATE NULL,
                registration_opens_at DATETIME NULL,
                registration_closes_at DATETIME NULL,
                late_registration_closes_at DATETIME NULL,
                exam_date DATE NULL,
                official_neco_fee DECIMAL(15, 2) NULL DEFAULT NULL,
                individual_selling_price DECIMAL(15, 2) NULL DEFAULT NULL,
                bulk_selling_price_per_candidate DECIMAL(15, 2) NULL DEFAULT NULL,
                internal_fulfilment_cost_per_candidate DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                sla_hours INT UNSIGNED NOT NULL DEFAULT 48,
                status ENUM("draft", "open", "late_open", "closed", "archived") NOT NULL DEFAULT "draft",
                metadata JSON NULL,
                created_by VARCHAR(36) NULL,
                updated_by VARCHAR(36) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_nes_year_status (exam_year, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'neco_unity_colleges' => 'CREATE TABLE IF NOT EXISTS neco_unity_colleges (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                college_code VARCHAR(40) NULL UNIQUE,
                name VARCHAR(255) NOT NULL,
                geopolitical_zone ENUM("NC", "NE", "NW", "SE", "SS", "SW") NOT NULL,
                state VARCHAR(100) NOT NULL,
                gender_policy ENUM("coed", "boys", "girls") NOT NULL DEFAULT "coed",
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_nuc_zone_active (geopolitical_zone, is_active),
                INDEX idx_nuc_state (state)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'neco_exam_centres' => 'CREATE TABLE IF NOT EXISTS neco_exam_centres (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                session_id VARCHAR(36) NOT NULL,
                centre_code VARCHAR(50) NOT NULL,
                centre_name VARCHAR(255) NOT NULL,
                country VARCHAR(100) NOT NULL DEFAULT "Nigeria",
                state VARCHAR(100) NOT NULL,
                lga VARCHAR(100) NOT NULL,
                max_capacity INT UNSIGNED NULL DEFAULT NULL,
                hambak_committed_count INT UNSIGNED NOT NULL DEFAULT 0,
                portal_status ENUM("open", "nearly_full", "full_locked", "inactive") NOT NULL DEFAULT "open",
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_neco_session_centre (session_id, centre_code),
                INDEX idx_nec_state_lga (session_id, state, lga, portal_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'school_profiles' => 'CREATE TABLE IF NOT EXISTS school_profiles (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                user_id VARCHAR(36) NOT NULL UNIQUE,
                school_name VARCHAR(255) NOT NULL,
                school_type ENUM("public_primary", "private_primary", "tutorial_centre", "agent_partner") NOT NULL DEFAULT "private_primary",
                registration_number VARCHAR(100) NULL,
                principal_name VARCHAR(191) NULL,
                contact_person VARCHAR(191) NOT NULL,
                phone_number VARCHAR(30) NOT NULL,
                email VARCHAR(191) NOT NULL,
                country VARCHAR(100) NOT NULL DEFAULT "Nigeria",
                state VARCHAR(100) NOT NULL,
                lga VARCHAR(100) NOT NULL,
                address TEXT NOT NULL,
                verification_status ENUM("unverified", "verified", "suspended") NOT NULL DEFAULT "unverified",
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_sp_state_lga (state, lga),
                INDEX idx_sp_verif (verification_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'neco_registration_batches' => 'CREATE TABLE IF NOT EXISTS neco_registration_batches (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                batch_reference VARCHAR(64) NOT NULL UNIQUE,
                user_id VARCHAR(36) NOT NULL,
                school_profile_id VARCHAR(36) NULL,
                session_id VARCHAR(36) NOT NULL,
                service_key VARCHAR(100) NOT NULL DEFAULT "neco_ncee_bulk",
                registration_type ENUM("individual", "school_bulk") NOT NULL DEFAULT "school_bulk",
                batch_title VARCHAR(191) NULL,
                candidate_count INT UNSIGNED NOT NULL DEFAULT 0,
                paid_candidate_count INT UNSIGNED NOT NULL DEFAULT 0,
                completed_candidate_count INT UNSIGNED NOT NULL DEFAULT 0,
                failed_or_cancelled_count INT UNSIGNED NOT NULL DEFAULT 0,
                total_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                total_portal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                total_internal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                total_refunded DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                fulfilment_mode VARCHAR(32) NOT NULL DEFAULT "internal_manual",
                provider_id VARCHAR(50) NOT NULL DEFAULT "hambak_manual",
                routing_snapshot JSON NULL,
                sla_due_at DATETIME NULL,
                payment_reference VARCHAR(120) NULL UNIQUE,
                fulfilment_reference VARCHAR(120) NULL,
                status ENUM("draft", "pending", "under_review", "assigned", "processing", "query_required", "completed", "failed", "rejected", "refunded", "cancelled") NOT NULL DEFAULT "draft",
                claimed_by VARCHAR(36) NULL,
                claimed_at DATETIME NULL,
                assigned_by VARCHAR(36) NULL,
                assigned_to VARCHAR(36) NULL,
                assigned_staff_name VARCHAR(150) NULL,
                assigned_at DATETIME NULL,
                assignment_accepted_at DATETIME NULL,
                awaiting_admin_review TINYINT(1) NOT NULL DEFAULT 0,
                result_verification_status ENUM("none", "pending_verification", "verified", "rejected") NOT NULL DEFAULT "none",
                result_verified_by VARCHAR(36) NULL,
                result_verified_at DATETIME NULL,
                result_verification_notes TEXT NULL,
                completion_approved_by VARCHAR(36) NULL,
                completion_approved_at DATETIME NULL,
                clarification_deadline DATETIME NULL,
                requested_corrections TEXT NULL,
                admin_notes TEXT NULL,
                document_review_checklist JSON NULL,
                additional_info_history JSON NULL,
                submitted_at DATETIME NULL,
                completed_at DATETIME NULL,
                cancelled_at DATETIME NULL,
                cancelled_by VARCHAR(36) NULL,
                cancellation_reason TEXT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_nrb_user_status (user_id, status),
                INDEX idx_nrb_school (school_profile_id, status),
                INDEX idx_nrb_assigned (assigned_to, status),
                INDEX idx_nrb_manual_queue (fulfilment_mode, awaiting_admin_review, status),
                INDEX idx_nrb_session (session_id, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'neco_candidates' => 'CREATE TABLE IF NOT EXISTS neco_candidates (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                application_reference VARCHAR(64) NOT NULL UNIQUE,
                batch_id VARCHAR(36) NULL,
                user_id VARCHAR(36) NOT NULL,
                school_profile_id VARCHAR(36) NULL,
                session_id VARCHAR(36) NOT NULL,
                service_key VARCHAR(100) NOT NULL DEFAULT "neco_ncee_individual",
                registration_type ENUM("individual", "school_bulk") NOT NULL DEFAULT "individual",
                `row_number` INT UNSIGNED NOT NULL DEFAULT 1,
                surname VARCHAR(100) NOT NULL,
                first_name VARCHAR(100) NOT NULL,
                middle_name VARCHAR(100) NULL,
                gender ENUM("M", "F") NOT NULL,
                date_of_birth DATE NOT NULL,
                nin_encrypted TEXT NULL,
                nin_last4 VARCHAR(4) NULL,
                nin_hash VARCHAR(64) NULL,
                state_of_origin VARCHAR(100) NOT NULL,
                lga_of_origin VARCHAR(100) NOT NULL,
                primary_school_name VARCHAR(255) NOT NULL,
                contact_address TEXT NOT NULL,
                guardian_name VARCHAR(191) NULL,
                guardian_phone VARCHAR(30) NULL,
                guardian_email VARCHAR(191) NULL,
                disability_status VARCHAR(80) NOT NULL DEFAULT "None",
                exam_country VARCHAR(100) NOT NULL DEFAULT "Nigeria",
                exam_state VARCHAR(100) NOT NULL DEFAULT "",
                exam_lga VARCHAR(100) NOT NULL DEFAULT "",
                exam_centre_id VARCHAR(36) NULL,
                choice_nc_college_id VARCHAR(36) NULL,
                choice_ne_college_id VARCHAR(36) NULL,
                choice_nw_college_id VARCHAR(36) NULL,
                choice_se_college_id VARCHAR(36) NULL,
                choice_ss_college_id VARCHAR(36) NULL,
                choice_sw_college_id VARCHAR(36) NULL,
                passport_document_ref VARCHAR(64) NULL,
                result_document_ref VARCHAR(64) NULL,
                payment_reference VARCHAR(120) NULL,
                fulfilment_reference VARCHAR(120) NULL,
                fulfilment_mode VARCHAR(32) NOT NULL DEFAULT "internal_manual",
                provider_id VARCHAR(50) NOT NULL DEFAULT "hambak_manual",
                routing_snapshot JSON NULL,
                validation_status ENUM("pending", "valid", "invalid", "needs_passport") NOT NULL DEFAULT "pending",
                validation_errors JSON NULL,
                payment_status ENUM("unpaid", "paid", "refunded") NOT NULL DEFAULT "unpaid",
                unit_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                application_status ENUM("draft", "pending", "under_review", "assigned", "processing", "query_required", "photocard_uploaded", "verified", "completed", "rejected", "cancelled", "refunded") NOT NULL DEFAULT "draft",
                neco_exam_number VARCHAR(64) NULL,
                result_verification_status ENUM("none", "pending_verification", "verified", "rejected") NOT NULL DEFAULT "none",
                result_verified_by VARCHAR(36) NULL,
                result_verified_at DATETIME NULL,
                clarification_note TEXT NULL,
                refund_reference VARCHAR(120) NULL UNIQUE,
                refunded_at DATETIME NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_nc_user_status (user_id, application_status),
                INDEX idx_nc_batch_status (batch_id, payment_status, application_status),
                INDEX idx_nc_session_nin (session_id, nin_hash),
                INDEX idx_nc_school (school_profile_id),
                INDEX idx_nc_centre (exam_centre_id),
                INDEX idx_nc_exam_num (neco_exam_number)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'neco_batch_payments' => 'CREATE TABLE IF NOT EXISTS neco_batch_payments (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                batch_id VARCHAR(36) NULL,
                user_id VARCHAR(36) NOT NULL,
                payment_reference VARCHAR(120) NOT NULL UNIQUE,
                idempotency_key VARCHAR(120) NULL,
                candidate_count INT UNSIGNED NOT NULL DEFAULT 0,
                total_amount DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                portal_cost_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                internal_cost_total DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                transaction_id VARCHAR(36) NULL,
                status ENUM("pending", "successful", "partially_refunded", "refunded", "failed") NOT NULL DEFAULT "pending",
                paid_at DATETIME NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_nbp_user_idemp (user_id, idempotency_key),
                INDEX idx_nbp_batch (batch_id, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'neco_batch_payment_items' => 'CREATE TABLE IF NOT EXISTS neco_batch_payment_items (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                payment_id VARCHAR(36) NOT NULL,
                batch_id VARCHAR(36) NULL,
                candidate_id VARCHAR(36) NOT NULL,
                unit_price DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                portal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                internal_cost DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                refund_status ENUM("none", "refunded") NOT NULL DEFAULT "none",
                refund_reference VARCHAR(120) NULL UNIQUE,
                refunded_at DATETIME NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_nbpi_cand_payment (candidate_id, payment_id),
                INDEX idx_nbpi_batch_refund (batch_id, refund_status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',

            'neco_status_history' => 'CREATE TABLE IF NOT EXISTS neco_status_history (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                batch_id VARCHAR(36) NULL,
                candidate_id VARCHAR(36) NULL,
                application_reference VARCHAR(64) NULL,
                previous_status VARCHAR(40) NULL,
                new_status VARCHAR(40) NOT NULL,
                actor_type ENUM("customer", "admin", "system") NOT NULL DEFAULT "system",
                actor_id VARCHAR(36) NULL,
                remarks TEXT NULL,
                metadata JSON NULL,
                is_customer_visible TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_nsh_batch (batch_id, created_at),
                INDEX idx_nsh_cand (candidate_id, created_at),
                INDEX idx_nsh_ref (application_reference)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($ddl as $tbl => $sql) {
            try {
                $db->execute($sql);
                $applied[] = "table:{$tbl}";
            } catch (Throwable $e) {
                $errors[] = "table:{$tbl} => " . $e->getMessage();
            }
        }

        // Extend identity_result_documents.domain ENUM safely
        try {
            $irdCol = $db->fetchOne(
                'SELECT LOWER(COLUMN_TYPE) AS col_type
                 FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "identity_result_documents" AND COLUMN_NAME = "domain"
                 LIMIT 1'
            );
            if ($irdCol && !str_contains((string)($irdCol['col_type'] ?? ''), 'neco_ncee')) {
                $db->execute(
                    'ALTER TABLE identity_result_documents
                     MODIFY COLUMN domain ENUM("modification", "enrolment", "verification", "neco_ncee") NOT NULL'
                );
                $applied[] = 'enum:identity_result_documents.domain';
            }
        } catch (Throwable $e) {
            $errors[] = 'enum:identity_result_documents.domain => ' . $e->getMessage();
        }

        // Ensure providers.provider_type supports internal and hambak_manual exists safely
        try {
            $provCol = $db->fetchOne(
                'SELECT LOWER(COLUMN_TYPE) AS col_type
                 FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "providers" AND COLUMN_NAME = "provider_type"
                 LIMIT 1'
            );
            if ($provCol && !str_contains((string)($provCol['col_type'] ?? ''), 'internal')) {
                $db->execute('ALTER TABLE providers MODIFY COLUMN provider_type ENUM("identity", "telecom", "payment", "internal") NOT NULL');
            }
            $db->execute(
                'INSERT INTO providers (id, name, provider_type, base_url, is_active, is_default, timeout_seconds, last_ping_status)
                 SELECT "hambak_manual", "HAMBAK Internal Fulfilment Desk", "internal", "internal://hambak-manual", 0, 0, 30, "operational"
                 FROM DUAL
                 WHERE NOT EXISTS (SELECT 1 FROM providers WHERE id = "hambak_manual")'
            );
            $applied[] = 'provider:hambak_manual_checked';
        } catch (Throwable $e) {
            $errors[] = 'provider:hambak_manual => ' . $e->getMessage();
        }

        // Seed education_exams category & NECO NCEE manual SKUs (is_active = 0)
        try {
            $db->execute(
                'INSERT INTO service_categories (id, code, name, description, icon, display_order, is_active)
                 SELECT "cat_edu_exams", "education_exams", "Education & Examination Registrations", "Manual registration services processed through official Nigerian examination portals.", "GraduationCap", 8, 1
                 FROM DUAL
                 WHERE NOT EXISTS (SELECT 1 FROM service_categories WHERE code = "education_exams" OR id = "cat_edu_exams")'
            );
            $catRow = $db->fetchOne('SELECT id FROM service_categories WHERE code = "education_exams" LIMIT 1');
            $eduCatId = (string)($catRow['id'] ?? 'cat_edu_exams');

            $necoSkus = [
                [
                    'srv_neco_ncee_reg',
                    'NECO_NCEE_REGISTRATION',
                    'NECO NCEE Registration (HAMBAK MANUAL)',
                    'National Common Entrance Examination (NCEE) candidate registration processed manually via the official NECO portal.',
                    'internal://hambak-manual/neco-ncee',
                    '["session_id", "surname", "first_name", "gender", "date_of_birth", "state_of_origin", "lga_of_origin", "primary_school_name", "contact_address"]',
                    'Strictly manual-only fulfilment routed through HAMBAK_MANUAL and processed on official NECO portal.',
                ],
                [
                    'srv_neco_ncee_ind',
                    'neco_ncee_individual',
                    'NECO NCEE Individual Student Registration',
                    'Individual candidate registration for NECO National Common Entrance Examination via HAMBAK MANUAL.',
                    'internal://hambak-manual/neco-ncee-individual',
                    '["session_id", "surname", "first_name", "gender", "date_of_birth", "state_of_origin", "lga_of_origin", "primary_school_name", "contact_address"]',
                    'Strictly manual-only individual NECO NCEE registration routed through HAMBAK_MANUAL.',
                ],
                [
                    'srv_neco_ncee_bulk',
                    'neco_ncee_bulk',
                    'NECO NCEE School Bulk Registration',
                    'School bulk multi-candidate registration for NECO National Common Entrance Examination via HAMBAK MANUAL.',
                    'internal://hambak-manual/neco-ncee-bulk',
                    '["session_id", "school_profile_id", "candidates"]',
                    'Strictly manual-only school bulk NECO NCEE registration routed through HAMBAK_MANUAL.',
                ],
            ];
            foreach ($necoSkus as [$id, $sk, $name, $desc, $ep, $reqJson, $notes]) {
                $db->execute(
                    'INSERT INTO service_catalogue (
                        id, category_id, service_key, name, description, provider_id, endpoint,
                        wholesale_cost, selling_price, required_fields, processing_type, manual_label,
                        estimated_turnaround, is_refundable, fulfilment_mode, internal_fulfilment_cost,
                        sla_hours, internal_manual_eligible, provider_schema_verified, eligibility_notes,
                        routing_initialized_at, is_active
                     )
                     SELECT :id, :cid, :sk, :name, :descr, "hambak_manual", :ep,
                            0.00, 0.00, :req, "manual", "Manual Processing",
                            "Configurable (Admin Managed)", 1, "internal_manual", 0.00,
                            48, 1, 1, :notes, NOW(), 0
                     FROM DUAL
                     WHERE NOT EXISTS (SELECT 1 FROM service_catalogue WHERE service_key = :sk2)',
                    [
                        'id' => $id,
                        'cid' => $eduCatId,
                        'sk' => $sk,
                        'name' => $name,
                        'descr' => $desc,
                        'ep' => $ep,
                        'req' => $reqJson,
                        'notes' => $notes,
                        'sk2' => $sk,
                    ]
                );
            }
            $db->execute('DELETE FROM provider_service_mappings WHERE service_key IN ("NECO_NCEE_REGISTRATION", "neco_ncee_individual", "neco_ncee_bulk")');
            $applied[] = 'seed:neco_ncee_skus';
        } catch (Throwable $e) {
            $errors[] = 'seed:neco_ncee => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncNecoNceePhase1Schema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Synchronizes NECO NCEE Registration Project (Phase 2) individual registration
     * schema extensions on neco_candidates in an idempotent, additive, procedure-free way.
     */
    public static function syncNecoNceePhase2Schema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncNecoNceePhase2Schema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        self::syncNecoNceePhase1Schema($db, $force);

        $applied = [];
        $errors = [];

        $columns = [
            'exam_neighbourhood' => 'VARCHAR(150) NOT NULL DEFAULT "" AFTER exam_lga',
            'residence_state' => 'VARCHAR(100) NOT NULL DEFAULT "" AFTER lga_of_origin',
            'residence_lga' => 'VARCHAR(100) NOT NULL DEFAULT "" AFTER residence_state',
            'declaration_accepted' => 'TINYINT(1) NOT NULL DEFAULT 0 AFTER passport_document_ref',
            'declaration_accepted_at' => 'DATETIME NULL AFTER declaration_accepted',
            'idempotency_key' => 'VARCHAR(120) NULL AFTER application_reference',
            'submitted_at' => 'DATETIME NULL AFTER application_status',
        ];

        foreach ($columns as $col => $def) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "neco_candidates" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE neco_candidates ADD COLUMN `{$col}` {$def}");
                    $applied[] = "col:neco_candidates.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:neco_candidates.{$col} => " . $e->getMessage();
            }
        }

        try {
            $db->execute('ALTER TABLE neco_candidates MODIFY COLUMN primary_school_name VARCHAR(255) NOT NULL DEFAULT "", MODIFY COLUMN contact_address TEXT NULL');
            $applied[] = 'col:neco_candidates.optional_school_address';
        } catch (Throwable $e) {
            $errors[] = 'col:neco_candidates.optional_school_address => ' . $e->getMessage();
        }

        try {
            $idx = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "neco_candidates" AND INDEX_NAME = "uniq_nc_user_idemp"'
            );
            if ((int)($idx['cnt'] ?? 0) === 0) {
                $db->execute('ALTER TABLE neco_candidates ADD UNIQUE KEY uniq_nc_user_idemp (user_id, idempotency_key)');
                $applied[] = 'idx:neco_candidates.uniq_nc_user_idemp';
            }
        } catch (Throwable $e) {
            $errors[] = 'idx:neco_candidates.uniq_nc_user_idemp => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncNecoNceePhase2Schema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Synchronizes NECO NCEE Registration Project (Phase 3) school bulk columns and indexes
     * on neco_candidates in an idempotent, additive, procedure-free way.
     */
    public static function syncNecoNceePhase3Schema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncNecoNceePhase3Schema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        self::syncNecoNceePhase2Schema($db, $force);

        $applied = [];
        $errors = [];

        $columns = [
            'serial_no' => 'VARCHAR(40) NULL AFTER `row_number`',
            'passport_filename' => 'VARCHAR(255) NULL AFTER passport_document_ref',
            'passport_sha256' => 'VARCHAR(64) NULL AFTER passport_filename',
        ];

        foreach ($columns as $col => $def) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "neco_candidates" AND COLUMN_NAME = :col',
                    ['col' => $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE neco_candidates ADD COLUMN `{$col}` {$def}");
                    $applied[] = "col:neco_candidates.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:neco_candidates.{$col} => " . $e->getMessage();
            }
        }

        $indexes = [
            'idx_nc_batch_pfile' => 'ADD INDEX idx_nc_batch_pfile (batch_id, passport_filename)',
            'idx_nc_batch_psha' => 'ADD INDEX idx_nc_batch_psha (batch_id, passport_sha256)',
        ];

        foreach ($indexes as $idxName => $clause) {
            try {
                $idx = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "neco_candidates" AND INDEX_NAME = :idx',
                    ['idx' => $idxName]
                );
                if ((int)($idx['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE neco_candidates {$clause}");
                    $applied[] = "idx:neco_candidates.{$idxName}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:neco_candidates.{$idxName} => " . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncNecoNceePhase3Schema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Synchronizes NECO NCEE Registration Project (Phase 4) wallet checkout,
     * payment receipt, confidential cost snapshot, and cancellation/refund columns.
     */
    public static function syncNecoNceePhase4Schema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncNecoNceePhase4Schema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        self::syncNecoNceePhase3Schema($db, $force);

        $applied = [];
        $errors = [];

        $tableColumns = [
            'neco_candidates' => [
                'paid_at' => 'DATETIME NULL AFTER payment_status',
                'portal_cost' => 'DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER unit_price',
                'internal_cost' => 'DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER portal_cost',
                'cancelled_at' => 'DATETIME NULL AFTER refunded_at',
                'cancelled_by' => 'VARCHAR(36) NULL AFTER cancelled_at',
                'cancellation_reason' => 'TEXT NULL AFTER cancelled_by',
            ],
            'neco_batch_payments' => [
                'registration_type' => 'ENUM("individual", "school_bulk") NOT NULL DEFAULT "school_bulk" AFTER user_id',
                'source_batch_id' => 'VARCHAR(36) NULL AFTER batch_id',
                'refunded_amount' => 'DECIMAL(15, 2) NOT NULL DEFAULT 0.00 AFTER total_amount',
                'refunded_at' => 'DATETIME NULL AFTER paid_at',
                'operation_fingerprint' => 'VARCHAR(64) NULL AFTER idempotency_key',
                'metadata' => 'JSON NULL AFTER status',
            ],
        ];

        foreach ($tableColumns as $table => $columns) {
            foreach ($columns as $col => $def) {
                try {
                    $exists = $db->fetchOne(
                        'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND COLUMN_NAME = :col',
                        ['tbl' => $table, 'col' => $col]
                    );
                    if ((int)($exists['cnt'] ?? 0) === 0) {
                        $db->execute("ALTER TABLE `{$table}` ADD COLUMN `{$col}` {$def}");
                        $applied[] = "col:{$table}.{$col}";
                    }
                } catch (Throwable $e) {
                    $errors[] = "col:{$table}.{$col} => " . $e->getMessage();
                }
            }
        }

        $tableIndexes = [
            ['table' => 'neco_candidates', 'name' => 'idx_nc_pay_ref', 'clause' => 'ADD INDEX idx_nc_pay_ref (payment_reference)'],
            ['table' => 'neco_batch_payments', 'name' => 'idx_nbp_user_created', 'clause' => 'ADD INDEX idx_nbp_user_created (user_id, created_at)'],
            ['table' => 'neco_batch_payment_items', 'name' => 'idx_nbpi_payment', 'clause' => 'ADD INDEX idx_nbpi_payment (payment_id)'],
        ];

        foreach ($tableIndexes as $item) {
            try {
                $idx = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND INDEX_NAME = :idx',
                    ['tbl' => $item['table'], 'idx' => $item['name']]
                );
                if ((int)($idx['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$item['table']}` {$item['clause']}");
                    $applied[] = "idx:{$item['table']}.{$item['name']}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:{$item['table']}.{$item['name']} => " . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncNecoNceePhase4Schema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Synchronizes NECO NCEE Registration Project (Phase 5) admin manual fulfilment,
     * Remita RRR / portal quota reference, and candidate verification/approval audit columns.
     */
    public static function syncNecoNceePhase5Schema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncNecoNceePhase5Schema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        self::syncNecoNceePhase4Schema($db, $force);

        $applied = [];
        $errors = [];

        $tableColumns = [
            'neco_registration_batches' => [
                'remita_rrr' => 'VARCHAR(120) NULL AFTER fulfilment_reference',
                'neco_quota_reference' => 'VARCHAR(120) NULL AFTER remita_rrr',
                'quota_slots_purchased' => 'INT UNSIGNED NULL DEFAULT NULL AFTER neco_quota_reference',
            ],
            'neco_candidates' => [
                'result_verification_notes' => 'TEXT NULL AFTER result_verified_at',
                'completion_approved_by' => 'VARCHAR(36) NULL AFTER result_verification_notes',
                'completion_approved_at' => 'DATETIME NULL AFTER completion_approved_by',
            ],
        ];

        foreach ($tableColumns as $table => $columns) {
            foreach ($columns as $col => $def) {
                try {
                    $exists = $db->fetchOne(
                        'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND COLUMN_NAME = :col',
                        ['tbl' => $table, 'col' => $col]
                    );
                    if ((int)($exists['cnt'] ?? 0) === 0) {
                        $db->execute("ALTER TABLE `{$table}` ADD COLUMN `{$col}` {$def}");
                        $applied[] = "col:{$table}.{$col}";
                    }
                } catch (Throwable $e) {
                    $errors[] = "col:{$table}.{$col} => " . $e->getMessage();
                }
            }
        }

        $tableIndexes = [
            ['table' => 'neco_registration_batches', 'name' => 'idx_nrb_remita_rrr', 'clause' => 'ADD INDEX idx_nrb_remita_rrr (remita_rrr)'],
            ['table' => 'neco_candidates', 'name' => 'idx_nc_verif_status', 'clause' => 'ADD INDEX idx_nc_verif_status (batch_id, result_verification_status)'],
        ];

        foreach ($tableIndexes as $item) {
            try {
                $idx = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :tbl AND INDEX_NAME = :idx',
                    ['tbl' => $item['table'], 'idx' => $item['name']]
                );
                if ((int)($idx['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$item['table']}` {$item['clause']}");
                    $applied[] = "idx:{$item['table']}.{$item['name']}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:{$item['table']}.{$item['name']} => " . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncNecoNceePhase5Schema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Synchronizes NECO NCEE Registration Project (Phase 6) document download audit table.
     */
    public static function syncNecoNceePhase6Schema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncNecoNceePhase6Schema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        self::syncNecoNceePhase5Schema($db, $force);

        $applied = [];
        $errors = [];

        try {
            $exists = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "neco_document_downloads"'
            );
            if ((int)($exists['cnt'] ?? 0) === 0) {
                $db->execute(
                    'CREATE TABLE IF NOT EXISTS neco_document_downloads (
                        id VARCHAR(36) NOT NULL PRIMARY KEY,
                        user_id VARCHAR(36) NOT NULL,
                        actor_id VARCHAR(36) NOT NULL,
                        actor_role VARCHAR(32) NOT NULL DEFAULT "customer",
                        download_type ENUM("single_photocard", "multi_photocard_zip", "batch_photocard_zip", "batch_report_csv") NOT NULL,
                        batch_id VARCHAR(36) NULL,
                        candidate_id VARCHAR(36) NULL,
                        document_id VARCHAR(36) NULL,
                        item_count INT UNSIGNED NOT NULL DEFAULT 1,
                        reference VARCHAR(120) NULL,
                        sha256_verified TINYINT(1) NOT NULL DEFAULT 0,
                        ip_address VARCHAR(64) NULL,
                        user_agent VARCHAR(255) NULL,
                        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        INDEX idx_ndd_user_created (user_id, created_at),
                        INDEX idx_ndd_candidate (candidate_id, created_at),
                        INDEX idx_ndd_batch (batch_id, created_at),
                        INDEX idx_ndd_actor (actor_id, created_at)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
                );
                $applied[] = 'table:neco_document_downloads';
            }
        } catch (Throwable $e) {
            $errors[] = 'table:neco_document_downloads => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncNecoNceePhase6Schema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Synchronizes Financial Loss Prevention & Pricing Safeguard additive tables.
     * Procedure-free, idempotent, zero destructive operations.
     */
    public static function syncPricingSafeguardSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncPricingSafeguardSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $tables = [
            'pricing_subsidy_exceptions' => 'CREATE TABLE IF NOT EXISTS pricing_subsidy_exceptions (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                service_domain VARCHAR(40) NOT NULL,
                service_key VARCHAR(120) NOT NULL,
                service_name VARCHAR(180) NULL,
                approved_selling_price DECIMAL(15,2) NULL,
                approved_discount_percent DECIMAL(6,2) NULL,
                max_expected_loss_per_txn DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                reason TEXT NOT NULL,
                status ENUM("active", "revoked", "expired") NOT NULL DEFAULT "active",
                approved_by VARCHAR(64) NOT NULL,
                approved_by_name VARCHAR(160) NULL,
                approved_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                expires_at DATETIME NULL,
                revoked_by VARCHAR(64) NULL,
                revoked_at DATETIME NULL,
                revoke_reason VARCHAR(500) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_pse_domain_key_status (service_domain, service_key, status),
                INDEX idx_pse_status_expires (status, expires_at),
                INDEX idx_pse_approved_by (approved_by, approved_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
            'pricing_exception_usage_logs' => 'CREATE TABLE IF NOT EXISTS pricing_exception_usage_logs (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                exception_id VARCHAR(36) NOT NULL,
                admin_id VARCHAR(64) NOT NULL,
                service_domain VARCHAR(40) NOT NULL,
                service_key VARCHAR(120) NOT NULL,
                service_name VARCHAR(180) NULL,
                transaction_reference VARCHAR(120) NOT NULL,
                user_id VARCHAR(64) NOT NULL,
                approved_selling_price DECIMAL(15,2) NOT NULL,
                expected_cost DECIMAL(15,2) NOT NULL,
                fees_and_commission DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                expected_loss DECIMAL(15,2) NOT NULL,
                reason TEXT NOT NULL,
                approved_at DATETIME NOT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_peul_exception (exception_id, created_at),
                INDEX idx_peul_service (service_domain, service_key, created_at),
                INDEX idx_peul_txn_ref (transaction_reference),
                INDEX idx_peul_admin (admin_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
            'pricing_cost_verifications' => 'CREATE TABLE IF NOT EXISTS pricing_cost_verifications (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                service_domain VARCHAR(40) NOT NULL,
                service_key VARCHAR(120) NOT NULL,
                provider_id VARCHAR(64) NULL,
                verified_provider_cost DECIMAL(15,2) NULL,
                verified_internal_cost DECIMAL(15,2) NULL,
                verified_selling_price DECIMAL(15,2) NULL,
                evidence_note VARCHAR(500) NULL,
                verified_by VARCHAR(64) NOT NULL,
                verified_by_name VARCHAR(160) NULL,
                verified_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_pcv_domain_key (service_domain, service_key),
                INDEX idx_pcv_verified_at (verified_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($tables as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        // Seed verified 0.00% airtime wholesale discount only if absent (never invent a provider discount)
        try {
            $row = $db->fetchOne(
                "SELECT setting_key FROM system_settings WHERE setting_key = 'airtime_wholesale_discount_percent' LIMIT 1"
            );
            if (!$row) {
                $db->execute(
                    "INSERT IGNORE INTO system_settings (setting_key, setting_value, updated_at)
                     VALUES ('airtime_wholesale_discount_percent', '0.00', NOW())"
                );
                $applied[] = 'setting:airtime_wholesale_discount_percent=0.00';
            }
        } catch (Throwable $e) {
            $errors[] = 'setting:airtime_wholesale_discount_percent => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncPricingSafeguardSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Synchronizes Controlled Accounting Adjustments & Reconciliation Audit tables (Prompt 2).
     * Procedure-free, idempotent, zero destructive operations.
     */
    public static function syncAccountingReconciliationSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncAccountingReconciliationSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $tables = [
            'accounting_adjustments' => 'CREATE TABLE IF NOT EXISTS accounting_adjustments (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                adjustment_reference VARCHAR(64) NOT NULL,
                idempotency_key VARCHAR(128) NULL,
                original_reference VARCHAR(140) NOT NULL,
                original_entry_id VARCHAR(64) NULL,
                adjustment_type ENUM(
                    "refund_correction",
                    "cost_separation",
                    "wallet_reconciliation",
                    "revenue_correction",
                    "provider_cost_correction",
                    "fee_correction",
                    "expense_correction",
                    "opening_balance_note"
                ) NOT NULL,
                account_affected VARCHAR(100) NOT NULL,
                user_id VARCHAR(64) NULL,
                original_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                corrected_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                delta_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                external_provider_cost DECIMAL(15,2) NULL,
                internal_fulfilment_cost DECIMAL(15,2) NULL,
                other_direct_cost DECIMAL(15,2) NULL,
                discrepancy_classification VARCHAR(64) NULL,
                reason TEXT NOT NULL,
                supporting_evidence TEXT NOT NULL,
                approval_status ENUM("pending", "approved", "rejected", "voided") NOT NULL DEFAULT "pending",
                created_by VARCHAR(64) NOT NULL,
                created_by_name VARCHAR(160) NULL,
                approved_by VARCHAR(64) NULL,
                approved_by_name VARCHAR(160) NULL,
                approved_at DATETIME NULL,
                approval_note VARCHAR(500) NULL,
                posted_accounting_entry_id VARCHAR(64) NULL,
                metadata JSON NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uq_aa_adj_ref (adjustment_reference),
                UNIQUE KEY uq_aa_idempotency (idempotency_key),
                INDEX idx_aa_orig_ref (original_reference),
                INDEX idx_aa_status_created (approval_status, created_at),
                INDEX idx_aa_type (adjustment_type),
                INDEX idx_aa_user (user_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
            'accounting_adjustment_audit_logs' => 'CREATE TABLE IF NOT EXISTS accounting_adjustment_audit_logs (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                adjustment_id VARCHAR(36) NOT NULL,
                adjustment_reference VARCHAR(64) NOT NULL,
                action ENUM("created", "approved", "posted", "rejected", "voided") NOT NULL,
                actor_id VARCHAR(64) NOT NULL,
                actor_name VARCHAR(160) NULL,
                actor_role VARCHAR(40) NULL,
                ip_address VARCHAR(64) NULL,
                note VARCHAR(500) NULL,
                before_snapshot JSON NULL,
                after_snapshot JSON NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_aaal_adj_created (adjustment_id, created_at),
                INDEX idx_aaal_actor (actor_id, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($tables as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncAccountingReconciliationSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Synchronizes Business Intelligence Financial Alerts & Periodic Email Report Logs (Prompt 3).
     * Procedure-free, idempotent, zero destructive operations.
     */
    public static function syncAccountingBiAndAlertsSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncAccountingBiAndAlertsSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $tables = [
            'financial_alerts' => 'CREATE TABLE IF NOT EXISTS financial_alerts (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                dedupe_key VARCHAR(160) NOT NULL,
                alert_type VARCHAR(64) NOT NULL,
                severity ENUM("critical", "high", "medium", "info") NOT NULL DEFAULT "medium",
                title VARCHAR(200) NOT NULL,
                explanation TEXT NOT NULL,
                transaction_reference VARCHAR(140) NULL,
                service_domain VARCHAR(64) NULL,
                provider_id VARCHAR(64) NULL,
                expected_amount DECIMAL(15,2) NULL,
                recorded_amount DECIMAL(15,2) NULL,
                difference_amount DECIMAL(15,2) NULL,
                status ENUM("open", "acknowledged", "investigating", "resolved", "dismissed") NOT NULL DEFAULT "open",
                assigned_to VARCHAR(64) NULL,
                assigned_to_name VARCHAR(160) NULL,
                acknowledged_by VARCHAR(64) NULL,
                acknowledged_at DATETIME NULL,
                investigation_notes TEXT NULL,
                resolved_by VARCHAR(64) NULL,
                resolved_at DATETIME NULL,
                resolution_note VARCHAR(500) NULL,
                first_detected_at DATETIME NOT NULL,
                last_detected_at DATETIME NOT NULL,
                detection_count INT UNSIGNED NOT NULL DEFAULT 1,
                email_notified_at DATETIME NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_fa_dedupe_status (dedupe_key, status),
                INDEX idx_fa_severity_status (severity, status, last_detected_at),
                INDEX idx_fa_type (alert_type),
                INDEX idx_fa_ref (transaction_reference)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
            'accounting_periodic_report_logs' => 'CREATE TABLE IF NOT EXISTS accounting_periodic_report_logs (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                report_key VARCHAR(80) NOT NULL,
                period_type ENUM("daily", "weekly", "monthly", "yearly") NOT NULL,
                period_start DATE NOT NULL,
                period_end DATE NOT NULL,
                timezone VARCHAR(40) NOT NULL DEFAULT "Africa/Lagos",
                triggered_by VARCHAR(64) NOT NULL DEFAULT "cron",
                recipients TEXT NULL,
                status ENUM("sent", "skipped", "failed") NOT NULL DEFAULT "sent",
                summary_snapshot JSON NULL,
                error_message VARCHAR(500) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_aprl_report_key (report_key),
                INDEX idx_aprl_type_created (period_type, created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ];

        foreach ($tables as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncAccountingBiAndAlertsSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Ensures centralized service availability & provider health tracking tables exist.
     */
    public static function syncServiceAvailabilitySchema(Database $db, bool $force = false): array
    {
        static $done = false;
        if ($done && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $done = true;
        if (!$force && self::isStampFresh('schemasync_syncServiceAvailabilitySchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $ddls = [
            'service_availability_states' => "CREATE TABLE IF NOT EXISTS `service_availability_states` (
                `id` VARCHAR(64) NOT NULL,
                `service_domain` VARCHAR(40) NOT NULL,
                `service_key` VARCHAR(120) NOT NULL,
                `service_name` VARCHAR(191) NOT NULL,
                `provider_id` VARCHAR(64) NULL,
                `admin_status` ENUM('ACTIVE','UNAVAILABLE','SUSPENDED','MAINTENANCE','DISCONTINUED','PENDING_ACTIVATION') NOT NULL DEFAULT 'ACTIVE',
                `provider_status` ENUM('AVAILABLE','DEGRADED','PROVIDER_ERROR','UNSUPPORTED','INSUFFICIENT_BALANCE','DISCONTINUED','MAINTENANCE','UNKNOWN') NOT NULL DEFAULT 'AVAILABLE',
                `effective_status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
                `consecutive_failures` INT NOT NULL DEFAULT 0,
                `failure_threshold` INT NOT NULL DEFAULT 3,
                `total_failures` INT NOT NULL DEFAULT 0,
                `total_successes` INT NOT NULL DEFAULT 0,
                `last_failure_at` DATETIME NULL,
                `last_failure_code` VARCHAR(64) NULL,
                `last_failure_reason` VARCHAR(500) NULL,
                `last_success_at` DATETIME NULL,
                `last_health_check_at` DATETIME NULL,
                `recovery_detected_at` DATETIME NULL,
                `admin_reason` VARCHAR(500) NULL,
                `updated_by` VARCHAR(64) NULL,
                `updated_by_name` VARCHAR(150) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_sas_domain_key` (`service_domain`, `service_key`),
                KEY `idx_sas_effective` (`effective_status`),
                KEY `idx_sas_domain` (`service_domain`),
                KEY `idx_sas_provider` (`provider_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'service_availability_events' => "CREATE TABLE IF NOT EXISTS `service_availability_events` (
                `id` VARCHAR(64) NOT NULL,
                `service_domain` VARCHAR(40) NOT NULL,
                `service_key` VARCHAR(120) NOT NULL,
                `event_type` VARCHAR(40) NOT NULL,
                `previous_status` VARCHAR(32) NULL,
                `new_status` VARCHAR(32) NULL,
                `provider_id` VARCHAR(64) NULL,
                `error_code` VARCHAR(64) NULL,
                `reason` VARCHAR(500) NULL,
                `actor_id` VARCHAR(64) NULL,
                `actor_name` VARCHAR(150) NULL,
                `metadata` JSON NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_sae_domain_key_time` (`service_domain`, `service_key`, `created_at`),
                KEY `idx_sae_type_time` (`event_type`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncServiceAvailabilitySchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Ensures automatic service availability incident & notification delivery tables exist.
     */
    public static function syncAvailabilityNotificationSchema(Database $db, bool $force = false): array
    {
        static $done = false;
        if ($done && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $done = true;
        if (!$force && self::isStampFresh('schemasync_syncAvailabilityNotificationSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }
        $applied = [];
        $errors = [];

        $ddls = [
            'service_availability_incidents' => "CREATE TABLE IF NOT EXISTS `service_availability_incidents` (
                `id` VARCHAR(64) NOT NULL,
                `incident_code` VARCHAR(40) NOT NULL,
                `service_domain` VARCHAR(40) NOT NULL,
                `service_key` VARCHAR(120) NOT NULL,
                `service_name` VARCHAR(191) NOT NULL,
                `network_or_category` VARCHAR(80) NULL,
                `provider_id` VARCHAR(64) NULL,
                `event_type` VARCHAR(48) NOT NULL,
                `severity` ENUM('info','warning','critical') NOT NULL DEFAULT 'warning',
                `incident_status` ENUM('OPEN','PENDING_ACTIVATION','RESOLVED') NOT NULL DEFAULT 'OPEN',
                `current_availability_status` VARCHAR(32) NOT NULL DEFAULT 'UNAVAILABLE',
                `affected_attempts` INT NOT NULL DEFAULT 1,
                `failure_code` VARCHAR(64) NULL,
                `failure_summary` VARCHAR(500) NULL,
                `recommended_action` VARCHAR(500) NULL,
                `admin_dashboard_link` VARCHAR(255) NOT NULL DEFAULT '/admin?tab=services&subtab=availability',
                `is_read` TINYINT(1) NOT NULL DEFAULT 0,
                `read_at` DATETIME NULL,
                `read_by` VARCHAR(64) NULL,
                `reminder_count` INT NOT NULL DEFAULT 0,
                `last_notified_at` DATETIME NULL,
                `last_reminder_at` DATETIME NULL,
                `opened_at` DATETIME NOT NULL,
                `last_event_at` DATETIME NOT NULL,
                `recovered_at` DATETIME NULL,
                `resolved_at` DATETIME NULL,
                `resolved_by` VARCHAR(64) NULL,
                `resolved_by_name` VARCHAR(150) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_sai_code` (`incident_code`),
                KEY `idx_sai_domain_key_status` (`service_domain`, `service_key`, `incident_status`),
                KEY `idx_sai_status_time` (`incident_status`, `last_event_at`),
                KEY `idx_sai_unread` (`is_read`, `incident_status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'service_notification_deliveries' => "CREATE TABLE IF NOT EXISTS `service_notification_deliveries` (
                `id` VARCHAR(64) NOT NULL,
                `incident_id` VARCHAR(64) NULL,
                `dedup_key` VARCHAR(180) NOT NULL,
                `audience` ENUM('admin','customer') NOT NULL,
                `user_id` VARCHAR(64) NULL,
                `recipient_name` VARCHAR(150) NULL,
                `recipient_contact` VARCHAR(191) NULL,
                `channel` ENUM('in_app','email','whatsapp','sms') NOT NULL,
                `event_type` VARCHAR(48) NOT NULL,
                `service_domain` VARCHAR(40) NOT NULL,
                `service_key` VARCHAR(120) NOT NULL,
                `title` VARCHAR(191) NOT NULL,
                `message` TEXT NOT NULL,
                `status` ENUM('sent','failed','skipped','retrying') NOT NULL DEFAULT 'sent',
                `attempts` INT NOT NULL DEFAULT 1,
                `max_attempts` INT NOT NULL DEFAULT 3,
                `error_message` VARCHAR(500) NULL,
                `next_retry_at` DATETIME NULL,
                `sent_at` DATETIME NULL,
                `metadata` JSON NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_snd_dedup` (`dedup_key`),
                KEY `idx_snd_incident` (`incident_id`),
                KEY `idx_snd_status_retry` (`status`, `next_retry_at`),
                KEY `idx_snd_created` (`created_at`),
                KEY `idx_snd_audience_channel` (`audience`, `channel`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncAvailabilityNotificationSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Ensures Web Push subscription/delivery tables and enhanced announcement/notification columns exist.
     * Strictly non-destructive: preserves all existing rows.
     */
    public static function syncWebPushAndAnnouncementsSchema(Database $db, bool $force = false): array
    {
        static $done = false;
        if ($done && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $done = true;
        if (!$force && self::isStampFresh('schemasync_syncWebPushAndAnnouncementsSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }
        $applied = [];
        $errors = [];

        $ddls = [
            'push_subscriptions' => "CREATE TABLE IF NOT EXISTS `push_subscriptions` (
                `id` VARCHAR(64) NOT NULL,
                `user_id` VARCHAR(64) NOT NULL,
                `endpoint_hash` CHAR(64) NOT NULL,
                `endpoint` TEXT NOT NULL,
                `p256dh` VARCHAR(255) NOT NULL,
                `auth_token` VARCHAR(255) NOT NULL,
                `content_encoding` VARCHAR(32) NOT NULL DEFAULT 'aes128gcm',
                `platform` VARCHAR(40) NOT NULL DEFAULT 'web',
                `device_label` VARCHAR(160) NULL,
                `user_agent` VARCHAR(300) NULL,
                `is_active` TINYINT(1) NOT NULL DEFAULT 1,
                `failure_count` INT NOT NULL DEFAULT 0,
                `last_error` VARCHAR(400) NULL,
                `last_success_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_ps_endpoint_hash` (`endpoint_hash`),
                KEY `idx_ps_user_active` (`user_id`, `is_active`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'push_delivery_logs' => "CREATE TABLE IF NOT EXISTS `push_delivery_logs` (
                `id` VARCHAR(64) NOT NULL,
                `subscription_id` VARCHAR(64) NULL,
                `user_id` VARCHAR(64) NOT NULL,
                `event_key` VARCHAR(180) NULL,
                `title` VARCHAR(191) NOT NULL,
                `body` TEXT NULL,
                `category` VARCHAR(40) NOT NULL DEFAULT 'general',
                `action_link` VARCHAR(255) NULL,
                `http_status` INT NULL,
                `status` ENUM('sent','failed','expired','pending','skipped') NOT NULL DEFAULT 'pending',
                `attempts` INT NOT NULL DEFAULT 1,
                `error_message` VARCHAR(400) NULL,
                `sent_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_pdl_user_time` (`user_id`, `created_at`),
                KEY `idx_pdl_status` (`status`, `created_at`),
                KEY `idx_pdl_event_key` (`event_key`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        // Non-destructive column additions on `announcements`
        $annAdds = [
            'service_category' => 'ALTER TABLE `announcements` ADD COLUMN `service_category` VARCHAR(40) NULL AFTER `target_user_id`',
            'scheduled_at' => 'ALTER TABLE `announcements` ADD COLUMN `scheduled_at` DATETIME NULL AFTER `status`',
            'expires_at' => 'ALTER TABLE `announcements` ADD COLUMN `expires_at` DATETIME NULL AFTER `scheduled_at`',
            'cancelled_at' => 'ALTER TABLE `announcements` ADD COLUMN `cancelled_at` DATETIME NULL AFTER `expires_at`',
        ];
        foreach ($annAdds as $col => $sql) {
            try {
                $c = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    ['announcements', $col]
                );
                if ((int)($c['cnt'] ?? 0) === 0) {
                    $db->execute($sql);
                    $applied[] = 'col:announcements.' . $col;
                }
            } catch (Throwable $e) {
                $errors[] = 'col:announcements.' . $col . ' => ' . $e->getMessage();
            }
        }

        // Widen `announcements.category` and `announcements.status` from narrow enums to VARCHAR safely
        try {
            $catCol = $db->fetchOne(
                'SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                ['announcements', 'category']
            );
            if (($catCol['DATA_TYPE'] ?? '') === 'enum') {
                $db->execute("ALTER TABLE `announcements` MODIFY COLUMN `category` VARCHAR(40) NOT NULL DEFAULT 'general'");
                $applied[] = 'modify:announcements.category';
            }
            $stCol = $db->fetchOne(
                'SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                ['announcements', 'status']
            );
            if (($stCol['DATA_TYPE'] ?? '') === 'enum') {
                $db->execute("ALTER TABLE `announcements` MODIFY COLUMN `status` VARCHAR(24) NOT NULL DEFAULT 'published'");
                $applied[] = 'modify:announcements.status';
            }
        } catch (Throwable $e) {
            $errors[] = 'modify:announcements => ' . $e->getMessage();
        }

        // Add `category` column to `notifications` for distinct visual categories
        try {
            $nc = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                ['notifications', 'category']
            );
            if ((int)($nc['cnt'] ?? 0) === 0) {
                $db->execute("ALTER TABLE `notifications` ADD COLUMN `category` VARCHAR(40) NOT NULL DEFAULT 'general' AFTER `type`");
                $applied[] = 'col:notifications.category';
            }
        } catch (Throwable $e) {
            $errors[] = 'col:notifications.category => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncWebPushAndAnnouncementsSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Ensures HACOS Phase C Foundation tables & canonical baseline records exist.
     * Strictly additive: zero modifications to existing tables or user records.
     */
    public static function syncHacosFoundationSchema(Database $db, bool $force = false): array
    {
        static $done = false;
        if ($done && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $done = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosFoundationSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }
        $applied = [];
        $errors = [];

        $ddls = [
            'hacos_departments' => "CREATE TABLE IF NOT EXISTS `hacos_departments` (
                `id` VARCHAR(36) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `dept_code` VARCHAR(24) NOT NULL,
                `name` VARCHAR(120) NOT NULL,
                `mission` TEXT NULL,
                `reporting_line` VARCHAR(120) NOT NULL DEFAULT 'Chief of Staff -> CEO',
                `head_user_id` VARCHAR(36) NULL,
                `parent_dept_id` VARCHAR(36) NULL,
                `is_independent_oversight` TINYINT(1) NOT NULL DEFAULT 0,
                `kpi_summary_json` JSON NULL,
                `display_order` INT NOT NULL DEFAULT 1,
                `status` ENUM('active', 'paused') NOT NULL DEFAULT 'active',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hd_tenant_country_code` (`tenant_id`, `country_code`, `dept_code`),
                KEY `idx_hd_status_order` (`status`, `display_order`),
                KEY `idx_hd_head_user` (`head_user_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_employee_roles' => "CREATE TABLE IF NOT EXISTS `hacos_employee_roles` (
                `id` VARCHAR(36) NOT NULL,
                `role_slug` VARCHAR(48) NOT NULL,
                `display_name` VARCHAR(100) NOT NULL,
                `actor_class` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'human',
                `hierarchy_rank` INT NOT NULL DEFAULT 50,
                `description` TEXT NULL,
                `default_permissions_json` JSON NOT NULL,
                `restrictions_json` JSON NULL,
                `is_system_locked` TINYINT(1) NOT NULL DEFAULT 1,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_her_role_slug` (`role_slug`),
                KEY `idx_her_actor_rank` (`actor_class`, `hierarchy_rank`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_user_department_scopes' => "CREATE TABLE IF NOT EXISTS `hacos_user_department_scopes` (
                `id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `department_code` VARCHAR(24) NOT NULL,
                `hacos_role_override` VARCHAR(48) NULL,
                `is_department_head` TINYINT(1) NOT NULL DEFAULT 0,
                `assigned_by_user_id` VARCHAR(36) NULL,
                `status` ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_huds_user_scope` (`user_id`, `tenant_id`, `country_code`, `department_code`),
                KEY `idx_huds_dept_status` (`department_code`, `status`),
                KEY `idx_huds_user_status` (`user_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_country_configs' => "CREATE TABLE IF NOT EXISTS `hacos_country_configs` (
                `id` VARCHAR(36) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` CHAR(2) NOT NULL,
                `country_name` VARCHAR(100) NOT NULL,
                `currency_code` CHAR(3) NOT NULL DEFAULT 'NGN',
                `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
                `regulatory_profile` VARCHAR(120) NOT NULL DEFAULT 'NDPA / NIMC Nigeria Baseline',
                `status` ENUM('active', 'planned', 'paused') NOT NULL DEFAULT 'active',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcc_tenant_country` (`tenant_id`, `country_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_audit_events' => "CREATE TABLE IF NOT EXISTS `hacos_audit_events` (
                `seq_no` BIGINT NOT NULL AUTO_INCREMENT,
                `id` VARCHAR(36) NOT NULL,
                `actor_type` ENUM('human', 'ai_employee', 'system', 'worker') NOT NULL DEFAULT 'human',
                `human_user_id` VARCHAR(36) NULL,
                `employee_id` VARCHAR(64) NULL,
                `department_id` VARCHAR(36) NULL,
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `action` VARCHAR(100) NOT NULL,
                `resource_type` VARCHAR(64) NOT NULL DEFAULT 'hacos',
                `resource_id` VARCHAR(128) NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `approval_id` VARCHAR(36) NULL,
                `before_after_diff_json` JSON NULL,
                `result_status` ENUM('success', 'denied', 'failed', 'escalated', 'blocked') NOT NULL DEFAULT 'success',
                `ip_address` VARCHAR(64) NULL,
                `prev_hash` CHAR(64) NOT NULL,
                `event_hash` CHAR(64) NOT NULL,
                `created_at_utc` DATETIME NOT NULL,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hae_seq_no` (`seq_no`),
                KEY `idx_hae_request` (`request_id`),
                KEY `idx_hae_dept_time` (`department_id`, `created_at_utc`),
                KEY `idx_hae_action_status` (`action`, `result_status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        // Idempotent baseline seeds
        try {
            $db->execute(
                "INSERT IGNORE INTO `hacos_country_configs`
                 (`id`, `tenant_id`, `country_code`, `country_name`, `currency_code`, `timezone`, `regulatory_profile`, `status`)
                 VALUES
                 ('hcc_ng_primary', 'hambak_ng', 'NG', 'Nigeria', 'NGN', 'Africa/Lagos', 'NDPA / NIMC / CBN Baseline', 'active')"
            );
        } catch (Throwable $e) {
            $errors[] = 'seed:hacos_country_configs => ' . $e->getMessage();
        }

        $depts = [
            ['dept_exec', 'EXEC', 'Executive Office', 'Support CEO strategic governance, company-wide OKR tracking, cross-department coordination, and executive briefing synthesis.', 'Direct to CEO (Chief of Staff Hub)', 0, ['Directive completion SLA', 'Briefing timeliness', 'Escalation resolution speed'], 1],
            ['dept_fin', 'FIN', 'Finance', 'Protect HambakTech solvency, margin integrity, double-entry reconciliation, vendor spend control, and financial reporting accuracy.', 'Chief of Staff -> CEO (Financial Sign-Off)', 0, ['Ledger drift zero', 'Margin floor protection', 'Shortage alert MTTR'], 2],
            ['dept_ops', 'OPS', 'Operations', 'Ensure timely, error-free daily service fulfilment across Telecom VTU, Manual Identity Desk, Printing, and NECO NCEE processing.', 'Chief of Staff -> CEO', 0, ['Manual desk turnaround', 'VTU fulfilment success rate', 'Batch QA accuracy'], 3],
            ['dept_cs', 'CS', 'Customer Service', 'Deliver fast, accurate, empathetic resolution for customer inquiries, disputes, and status updates while safeguarding sensitive data.', 'Chief of Staff -> CEO', 0, ['First-response time', 'Ticket SLA compliance', 'Escalation accuracy'], 4],
            ['dept_tech', 'TECH', 'Technology & Infrastructure', 'Maintain platform availability, cPanel/hosting stability, cron execution health, database performance, backup integrity, and security posture.', 'Chief of Staff -> CEO (P1 Direct)', 0, ['API uptime', 'Backup verification rate', 'Error log hygiene'], 5],
            ['dept_dev', 'DEV', 'Software Development', 'Design, build, test, and maintain reliable React/TypeScript/PHP/MySQL software features and architecture standards.', 'Chief of Staff -> CEO', 0, ['Build & typecheck pass rate', 'Staging regression pass rate', 'Defect escape rate'], 6],
            ['dept_mkt', 'MKT', 'Marketing', 'Grow brand awareness, customer retention, and Academy/service adoption through compliant communications and creative media.', 'Chief of Staff -> CEO', 0, ['Campaign conversion', 'Academy leads', 'Brand compliance'], 7],
            ['dept_sales', 'SALES', 'Sales & Business Development', 'Expand revenue across Agent/Reseller networks, NECO partner schools, B2B verification clients, and regional expansion partnerships.', 'Chief of Staff -> CEO', 0, ['Agent retention', 'School batch onboarding', 'Reseller GMV growth'], 8],
            ['dept_hr', 'HR', 'Human Resources', 'Manage staff onboarding/offboarding checklists, role governance hygiene, training compliance, and workforce policy readiness.', 'Chief of Staff -> CEO', 0, ['Quarterly access review rate', 'Onboarding SLA', 'Policy compliance'], 9],
            ['dept_comp', 'COMP', 'Compliance & Risk', 'Enforce regulatory compliance (NDPA/NIMC identity data handling, financial auditability, anti-fraud, AI governance) and risk posture.', 'Independent Escalation Directly to CEO', 1, ['Critical findings MTTR', 'Audit trail completeness', 'Access audit compliance'], 10],
            ['dept_acad', 'ACAD', 'Academy (HTDA LMS)', 'Operate and grow HAMBAK Tech Digital Academy covering student admissions, cohorts, practical labs, assessments, and certificates.', 'Chief of Staff -> CEO', 0, ['Completion rate', 'Grading SLA', 'Tuition collection rate'], 11],
            ['dept_api', 'API', 'API & Integration', 'Govern external vendor integrations (Telecom, Identity, Payment, future AI gateways), webhook reliability, and multi-country adapters.', 'Chief of Staff -> CEO', 0, ['Webhook success rate', 'Provider SLA latency', 'Adapter contract coverage'], 12],
        ];
        foreach ($depts as [$id, $code, $name, $mission, $rep, $indep, $kpis, $ord]) {
            try {
                $db->execute(
                    "INSERT IGNORE INTO `hacos_departments`
                     (`id`, `tenant_id`, `country_code`, `dept_code`, `name`, `mission`, `reporting_line`, `is_independent_oversight`, `kpi_summary_json`, `display_order`, `status`)
                     VALUES (:id, 'hambak_ng', 'NG', :code, :name, :mission, :rep, :indep, :kpis, :ord, 'active')",
                    [
                        'id' => $id,
                        'code' => $code,
                        'name' => $name,
                        'mission' => $mission,
                        'rep' => $rep,
                        'indep' => $indep,
                        'kpis' => json_encode($kpis, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                        'ord' => $ord,
                    ]
                );
            } catch (Throwable $e) {
                $errors[] = 'seed:dept:' . $code . ' => ' . $e->getMessage();
            }
        }

        $roles = [
            ['role_ceo', 'ceo', 'Chief Executive Officer (CEO)', 'human', 1, 'Supreme executive authority mapped to verified superadmin. Holds final authority over all governance locks, feature flags, Tier 4 approvals, and overrides.', ['*'], ['Requires active superadmin identity', 'Cannot delete immutable audit chain']],
            ['role_chief_of_staff', 'chief_of_staff', 'Chief of Staff', 'human', 2, 'Central executive coordination hub overseeing cross-department summaries, organization visibility, and operational coordination.', ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.audit.read', 'hacos.role.chief_of_staff', 'hacos.data.read'], ['Cannot override CEO decisions', 'Cannot toggle CEO-locked feature flags', 'Cannot self-escalate RBAC or approve Tier 4 actions']],
            ['role_dept_head', 'dept_head', 'Department Head', 'human', 3, 'Department leader overseeing organization structure, governance readiness, and operations strictly within assigned department(s).', ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.role.dept_head', 'hacos.data.read'], ['Strictly constrained to assigned department scope', 'Cannot mutate system-wide settings or other departments']],
            ['role_ai_employee', 'ai_employee', 'AI Employee (Non-Human)', 'ai_employee', 90, 'Non-human digital worker specification reserved for future Phase D+. Explicitly blocked from interactive human login, shell, raw SQL, and self-escalation.', ['non_interactive_future_phase_d'], ['No human session or JWT login allowed', 'Cannot access shell, FTP, .env, or wallets', 'Zero autonomous execution in Phase C']],
            ['role_admin', 'admin', 'Administrator', 'human', 4, 'Senior console administrator with granted HACOS permissions within configured operational scopes.', ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.data.read'], ['Cannot exceed granted scopes', 'Cannot bypass CEO governance locks']],
            ['role_manager', 'manager', 'Manager', 'human', 5, 'Operational manager scoped to assigned modules and department oversight.', ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.data.read'], ['Scoped to granted permissions and departments', 'No system-wide governance flag mutation']],
            ['role_auditor', 'auditor', 'Independent Auditor', 'human', 6, 'Independent read-only governance auditor with unfiltered visibility over hash-chained HACOS audit trails and organization governance.', ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.audit.read', 'hacos.role.auditor', 'hacos.data.read'], ['Strict read-only separation of duties', 'Zero write, approve, or configuration mutation capabilities']],
            ['role_developer', 'developer', 'Software Developer', 'human', 7, 'Engineering governance actor for system architecture and technical diagnostics within approved non-PII scopes.', ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.settings.view', 'hacos.role.developer', 'hacos.data.read'], ['Blocked from customer wallets, unmasked PII, and unilateral production changes']],
            ['role_reviewer', 'reviewer', 'Read-Only Reviewer', 'human', 8, 'Strict read-only inspector for permitted overview and department structure visibility.', ['hacos', 'hacos.overview.view', 'hacos.organization.view', 'hacos.role.reviewer'], ['Strict read-only access', 'No write, export, or settings privileges']],
        ];
        foreach ($roles as [$id, $slug, $name, $actorClass, $rank, $desc, $defPerms, $rest]) {
            try {
                $db->execute(
                    "INSERT IGNORE INTO `hacos_employee_roles`
                     (`id`, `role_slug`, `display_name`, `actor_class`, `hierarchy_rank`, `description`, `default_permissions_json`, `restrictions_json`, `is_system_locked`)
                     VALUES (:id, :slug, :name, :aclass, :rank, :desc, :perms, :rest, 1)",
                    [
                        'id' => $id,
                        'slug' => $slug,
                        'name' => $name,
                        'aclass' => $actorClass,
                        'rank' => $rank,
                        'desc' => $desc,
                        'perms' => json_encode($defPerms, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                        'rest' => json_encode($rest, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                    ]
                );
            } catch (Throwable $e) {
                $errors[] = 'seed:role:' . $slug . ' => ' . $e->getMessage();
            }
        }

        try {
            $defaultFlags = [
                'hacos_master_enabled' => true,
                'phase' => 'Phase C - Foundation Module',
                'subsections' => [
                    'overview' => true,
                    'organization' => true,
                    'settings' => true,
                    'audit_preview' => true,
                ],
                'future_phases' => [
                    'ai_employee_runtime' => false,
                    'ai_provider_gateway' => false,
                    'model_registry' => false,
                    'knowledge_rag' => false,
                    'task_orchestration' => false,
                    'approval_workflows' => false,
                    'cron_worker' => false,
                ],
                'governance_locks' => [
                    'ceo_override_protection' => true,
                    'chief_of_staff_ceo_bypass_blocked' => true,
                    'ai_actor_login_forbidden' => true,
                    'ai_shell_execution_forbidden' => true,
                    'ai_direct_wallet_write_forbidden' => true,
                    'strict_server_rbac_enforcement' => true,
                ],
            ];
            $db->execute(
                "INSERT IGNORE INTO `system_settings` (`id`, `setting_key`, `setting_value`, `category`, `description`)
                 VALUES ('ss_hacos_feature_flags', 'hacos_feature_flags', :val, 'hacos', 'HACOS Phase C governance feature flags and master kill switch')",
                ['val' => json_encode($defaultFlags, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)]
            );
        } catch (Throwable $e) {
            $errors[] = 'seed:hacos_feature_flags => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosFoundationSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Phase D: Identity & Access Control tables & idempotent seeds.
     */
    public static function syncHacosIdentityPhaseDSchema(Database $db): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosIdentityPhaseDSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $applied = [];
        $errors = [];

        $ddls = [
            'hacos_ceo_appointments' => "CREATE TABLE IF NOT EXISTS `hacos_ceo_appointments` (
                `id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` VARCHAR(4) NOT NULL DEFAULT '*',
                `appointment_type` ENUM('bootstrap_superadmin', 'appointed_ceo', 'regional_ceo') NOT NULL DEFAULT 'appointed_ceo',
                `title` VARCHAR(120) NOT NULL DEFAULT 'Chief Executive Officer',
                `appointed_by_user_id` VARCHAR(36) NULL,
                `is_primary` TINYINT(1) NOT NULL DEFAULT 0,
                `status` ENUM('active', 'suspended', 'revoked') NOT NULL DEFAULT 'active',
                `effective_from` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `expires_at` DATETIME NULL,
                `revoked_by_user_id` VARCHAR(36) NULL,
                `revoked_at` DATETIME NULL,
                `notes` TEXT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hca_user_tenant_country` (`user_id`, `tenant_id`, `country_code`),
                KEY `idx_hca_status_primary` (`status`, `is_primary`),
                KEY `idx_hca_country_status` (`country_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_user_role_assignments' => "CREATE TABLE IF NOT EXISTS `hacos_user_role_assignments` (
                `id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `role_slug` VARCHAR(48) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` VARCHAR(4) NOT NULL DEFAULT 'NG',
                `department_code` VARCHAR(24) NULL,
                `assigned_by_user_id` VARCHAR(36) NULL,
                `reason` VARCHAR(255) NULL,
                `status` ENUM('active', 'suspended', 'revoked') NOT NULL DEFAULT 'active',
                `expires_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hura_user_status` (`user_id`, `status`),
                KEY `idx_hura_role_dept` (`role_slug`, `department_code`, `status`),
                KEY `idx_hura_country_status` (`country_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_user_permission_overrides' => "CREATE TABLE IF NOT EXISTS `hacos_user_permission_overrides` (
                `id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `permission_key` VARCHAR(96) NOT NULL,
                `effect` ENUM('allow', 'deny') NOT NULL DEFAULT 'allow',
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` VARCHAR(4) NOT NULL DEFAULT '*',
                `department_code` VARCHAR(24) NULL,
                `granted_by_user_id` VARCHAR(36) NULL,
                `reason` VARCHAR(255) NULL,
                `status` ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
                `expires_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hupo_user_status` (`user_id`, `status`),
                KEY `idx_hupo_perm_effect` (`permission_key`, `effect`, `status`),
                KEY `idx_hupo_dept` (`department_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_permission_history' => "CREATE TABLE IF NOT EXISTS `hacos_permission_history` (
                `seq_no` BIGINT NOT NULL AUTO_INCREMENT,
                `id` VARCHAR(36) NOT NULL,
                `target_user_id` VARCHAR(36) NULL,
                `actor_user_id` VARCHAR(36) NULL,
                `change_type` VARCHAR(64) NOT NULL,
                `role_slug` VARCHAR(48) NULL,
                `permission_key` VARCHAR(96) NULL,
                `country_code` VARCHAR(4) NOT NULL DEFAULT 'NG',
                `department_code` VARCHAR(24) NULL,
                `before_json` JSON NULL,
                `after_json` JSON NULL,
                `reason` VARCHAR(255) NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `ip_address` VARCHAR(64) NULL,
                `created_at_utc` DATETIME NOT NULL,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hph_seq_no` (`seq_no`),
                KEY `idx_hph_target_time` (`target_user_id`, `created_at_utc`),
                KEY `idx_hph_actor_time` (`actor_user_id`, `created_at_utc`),
                KEY `idx_hph_change_type` (`change_type`, `created_at_utc`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_session_policies' => "CREATE TABLE IF NOT EXISTS `hacos_session_policies` (
                `id` VARCHAR(36) NOT NULL,
                `policy_key` VARCHAR(64) NOT NULL,
                `display_name` VARCHAR(120) NOT NULL,
                `idle_timeout_minutes` INT NOT NULL DEFAULT 60,
                `max_concurrent_sessions` INT NOT NULL DEFAULT 3,
                `require_mfa_for_ceo_actions` TINYINT(1) NOT NULL DEFAULT 1,
                `require_ua_binding` TINYINT(1) NOT NULL DEFAULT 1,
                `revoke_on_role_change` TINYINT(1) NOT NULL DEFAULT 1,
                `allow_ai_interactive_login` TINYINT(1) NOT NULL DEFAULT 0,
                `updated_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hsp_policy_key` (`policy_key`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_ai_identity_registry' => "CREATE TABLE IF NOT EXISTS `hacos_ai_identity_registry` (
                `id` VARCHAR(36) NOT NULL,
                `employee_code` VARCHAR(48) NOT NULL,
                `display_name` VARCHAR(120) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `supervisor_user_id` VARCHAR(36) NULL,
                `permission_ceiling_json` JSON NOT NULL,
                `login_blocked` TINYINT(1) NOT NULL DEFAULT 1,
                `status` ENUM('locked_phase_d', 'inactive', 'active', 'suspended', 'retired') NOT NULL DEFAULT 'locked_phase_d',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hair_employee_code` (`employee_code`),
                KEY `idx_hair_dept_status` (`department_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        try {
            $db->execute(
                "INSERT IGNORE INTO `hacos_session_policies`
                 (`id`, `policy_key`, `display_name`, `idle_timeout_minutes`, `max_concurrent_sessions`, `require_mfa_for_ceo_actions`, `require_ua_binding`, `revoke_on_role_change`, `allow_ai_interactive_login`)
                 VALUES
                 ('hsp_default_console', 'default_console', 'Default Console Identity & Session Policy', 60, 3, 1, 1, 1, 0),
                 ('hsp_ceo_executive',   'ceo_executive',   'Executive CEO & SuperAdmin Step-Up Policy', 30, 2, 1, 1, 1, 0)"
            );
            $db->execute(
                "INSERT IGNORE INTO `hacos_ceo_appointments`
                 (`id`, `user_id`, `tenant_id`, `country_code`, `appointment_type`, `title`, `appointed_by_user_id`, `is_primary`, `status`, `notes`)
                 SELECT
                    CONCAT('hca_boot_', LEFT(REPLACE(u.id, '-', ''), 26)),
                    u.id,
                    'hambak_ng',
                    '*',
                    'bootstrap_superadmin',
                    'Primary Chief Executive Officer (Super Admin)',
                    u.id,
                    1,
                    'active',
                    'Bootstrap primary CEO authority synchronized from active Super Admin account.'
                 FROM `users` u
                 WHERE u.role = 'superadmin' AND u.status = 'active'"
            );
        } catch (Throwable $e) {
            $errors[] = 'seed:phase_d_identity => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosIdentityPhaseDSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Phase E: Organisation, AI Workforce, Providers, Models, Tools, Approvals, Budgets & Usage.
     */
    public static function syncHacosPhaseESchema(Database $db): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseESchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $applied = [];
        $errors = [];

        try {
            $colRow = $db->fetchOne(
                "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_departments' AND COLUMN_NAME = 'status' LIMIT 1"
            );
            $colType = strtolower((string)($colRow['COLUMN_TYPE'] ?? ''));
            if ($colType !== '' && !str_contains($colType, "'disabled'")) {
                $db->execute("ALTER TABLE `hacos_departments` MODIFY COLUMN `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active'");
                $applied[] = 'alter:hacos_departments.status';
            }
        } catch (Throwable $e) {
            $errors[] = 'alter:hacos_departments.status => ' . $e->getMessage();
        }

        $ddls = [
            'hacos_positions' => "CREATE TABLE IF NOT EXISTS `hacos_positions` (
                `id` VARCHAR(36) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `position_code` VARCHAR(48) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `title` VARCHAR(120) NOT NULL,
                `level_rank` INT NOT NULL DEFAULT 5,
                `reports_to_position_id` VARCHAR(36) NULL,
                `employment_type` ENUM('human', 'ai_employee', 'hybrid') NOT NULL DEFAULT 'human',
                `description` TEXT NULL,
                `is_head_position` TINYINT(1) NOT NULL DEFAULT 0,
                `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hp_position_code` (`position_code`),
                KEY `idx_hp_dept_status` (`department_code`, `status`),
                KEY `idx_hp_reports_to` (`reports_to_position_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_human_employees' => "CREATE TABLE IF NOT EXISTS `hacos_human_employees` (
                `id` VARCHAR(36) NOT NULL,
                `employee_code` VARCHAR(48) NOT NULL,
                `user_id` VARCHAR(36) NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `department_code` VARCHAR(24) NOT NULL,
                `position_id` VARCHAR(36) NULL,
                `manager_employee_id` VARCHAR(36) NULL,
                `full_name` VARCHAR(150) NOT NULL,
                `work_email` VARCHAR(191) NOT NULL,
                `job_title` VARCHAR(120) NOT NULL,
                `employment_status` ENUM('active', 'suspended', 'on_leave', 'archived') NOT NULL DEFAULT 'active',
                `hired_at` DATE NULL,
                `suspended_at` DATETIME NULL,
                `archived_at` DATETIME NULL,
                `notes` TEXT NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hhe_employee_code` (`employee_code`),
                UNIQUE KEY `uq_hhe_user_id` (`user_id`),
                KEY `idx_hhe_dept_status` (`department_code`, `employment_status`),
                KEY `idx_hhe_manager` (`manager_employee_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_employee_transfers' => "CREATE TABLE IF NOT EXISTS `hacos_employee_transfers` (
                `id` VARCHAR(36) NOT NULL,
                `employee_type` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'human',
                `employee_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NULL,
                `from_department_code` VARCHAR(24) NULL,
                `to_department_code` VARCHAR(24) NOT NULL,
                `from_position_id` VARCHAR(36) NULL,
                `to_position_id` VARCHAR(36) NULL,
                `from_manager_id` VARCHAR(36) NULL,
                `to_manager_id` VARCHAR(36) NULL,
                `reason` VARCHAR(500) NOT NULL,
                `authorized_by_user_id` VARCHAR(36) NULL,
                `before_snapshot_json` JSON NULL,
                `after_snapshot_json` JSON NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_het_employee_time` (`employee_type`, `employee_id`, `created_at`),
                KEY `idx_het_depts` (`from_department_code`, `to_department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_providers' => "CREATE TABLE IF NOT EXISTS `hacos_ai_providers` (
                `id` VARCHAR(36) NOT NULL,
                `provider_code` VARCHAR(48) NOT NULL,
                `display_name` VARCHAR(120) NOT NULL,
                `vendor_type` VARCHAR(48) NOT NULL DEFAULT 'custom_http',
                `base_url` VARCHAR(255) NOT NULL,
                `auth_mode` ENUM('bearer', 'header_key', 'query_key', 'none') NOT NULL DEFAULT 'bearer',
                `auth_header_name` VARCHAR(64) NULL,
                `api_key_encrypted` TEXT NULL,
                `key_version` INT NOT NULL DEFAULT 1,
                `key_fingerprint` CHAR(64) NULL,
                `secret_masked` VARCHAR(64) NULL,
                `modalities_json` JSON NOT NULL,
                `rpm_limit` INT NOT NULL DEFAULT 60,
                `tpm_limit` INT NOT NULL DEFAULT 120000,
                `timeout_sec` INT NOT NULL DEFAULT 30,
                `data_retention_policy` VARCHAR(160) NOT NULL DEFAULT 'Zero training retention',
                `health_status` ENUM('unknown', 'healthy', 'degraded', 'unhealthy') NOT NULL DEFAULT 'unknown',
                `last_health_check_at` DATETIME NULL,
                `last_health_message` VARCHAR(255) NULL,
                `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hap_provider_code` (`provider_code`),
                KEY `idx_hap_status` (`status`, `health_status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_models' => "CREATE TABLE IF NOT EXISTS `hacos_ai_models` (
                `id` VARCHAR(36) NOT NULL,
                `provider_id` VARCHAR(36) NOT NULL,
                `provider_model_id` VARCHAR(120) NOT NULL,
                `display_name` VARCHAR(150) NOT NULL,
                `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal') NOT NULL DEFAULT 'text',
                `capabilities_json` JSON NOT NULL,
                `context_window_tokens` INT NOT NULL DEFAULT 128000,
                `max_input_tokens` INT NOT NULL DEFAULT 100000,
                `max_output_tokens` INT NOT NULL DEFAULT 8192,
                `supports_tool_calling` TINYINT(1) NOT NULL DEFAULT 1,
                `supports_structured_output` TINYINT(1) NOT NULL DEFAULT 1,
                `pricing_unit` VARCHAR(32) NOT NULL DEFAULT 'per_1m_tokens',
                `input_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `output_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `unit_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `is_default_for_category` TINYINT(1) NOT NULL DEFAULT 0,
                `availability_status` ENUM('available', 'degraded', 'unavailable', 'deprecated') NOT NULL DEFAULT 'available',
                `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_ham_provider_model` (`provider_id`, `provider_model_id`),
                KEY `idx_ham_cat_status` (`category`, `status`, `availability_status`),
                CONSTRAINT `fk_ham_provider` FOREIGN KEY (`provider_id`) REFERENCES `hacos_ai_providers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_department_model_policies' => "CREATE TABLE IF NOT EXISTS `hacos_department_model_policies` (
                `id` VARCHAR(36) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `department_code` VARCHAR(24) NOT NULL,
                `task_category` VARCHAR(48) NOT NULL DEFAULT 'text',
                `primary_model_id` VARCHAR(36) NULL,
                `fallback_model_id` VARCHAR(36) NULL,
                `max_tokens_cap` INT NOT NULL DEFAULT 4096,
                `temperature_cap` DECIMAL(3,2) NOT NULL DEFAULT 0.70,
                `require_human_review` TINYINT(1) NOT NULL DEFAULT 0,
                `allowed_model_ids_json` JSON NULL,
                `status` ENUM('active', 'paused') NOT NULL DEFAULT 'active',
                `updated_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdmp_dept_cat` (`tenant_id`, `country_code`, `department_code`, `task_category`),
                KEY `idx_hdmp_primary` (`primary_model_id`),
                KEY `idx_hdmp_fallback` (`fallback_model_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_employees' => "CREATE TABLE IF NOT EXISTS `hacos_ai_employees` (
                `id` VARCHAR(36) NOT NULL,
                `employee_code` VARCHAR(48) NOT NULL,
                `identity_registry_id` VARCHAR(36) NULL,
                `display_name` VARCHAR(150) NOT NULL,
                `job_title` VARCHAR(120) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `department_code` VARCHAR(24) NOT NULL,
                `position_id` VARCHAR(36) NULL,
                `supervisor_user_id` VARCHAR(36) NULL,
                `provider_id` VARCHAR(36) NULL,
                `primary_model_id` VARCHAR(36) NULL,
                `fallback_model_id` VARCHAR(36) NULL,
                `system_instructions` TEXT NULL,
                `responsibilities_json` JSON NULL,
                `data_access_scopes_json` JSON NULL,
                `permission_ceiling_json` JSON NULL,
                `budget_daily_usd` DECIMAL(12,4) NOT NULL DEFAULT 5.0000,
                `budget_monthly_usd` DECIMAL(12,4) NOT NULL DEFAULT 100.0000,
                `max_tokens_per_run` INT NOT NULL DEFAULT 8000,
                `max_steps_per_run` INT NOT NULL DEFAULT 8,
                `max_concurrent_tasks` INT NOT NULL DEFAULT 2,
                `timeout_sec` INT NOT NULL DEFAULT 45,
                `retry_limit` TINYINT NOT NULL DEFAULT 1,
                `schedule_cron` VARCHAR(64) NULL,
                `approval_required_risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `status` ENUM('draft', 'active', 'paused', 'suspended', 'disabled', 'archived') NOT NULL DEFAULT 'draft',
                `login_blocked` TINYINT(1) NOT NULL DEFAULT 1,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hae_emp_code` (`employee_code`),
                KEY `idx_hae_dept_status` (`department_code`, `status`),
                KEY `idx_hae_supervisor` (`supervisor_user_id`),
                KEY `idx_hae_model` (`primary_model_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_employee_permissions' => "CREATE TABLE IF NOT EXISTS `hacos_ai_employee_permissions` (
                `id` VARCHAR(36) NOT NULL,
                `ai_employee_id` VARCHAR(36) NOT NULL,
                `permission_key` VARCHAR(96) NOT NULL,
                `effect` ENUM('allow', 'deny') NOT NULL DEFAULT 'allow',
                `scope_json` JSON NULL,
                `granted_by_user_id` VARCHAR(36) NULL,
                `status` ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_haep_emp_perm` (`ai_employee_id`, `permission_key`),
                KEY `idx_haep_status` (`status`, `effect`),
                CONSTRAINT `fk_haep_emp` FOREIGN KEY (`ai_employee_id`) REFERENCES `hacos_ai_employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_tools' => "CREATE TABLE IF NOT EXISTS `hacos_ai_tools` (
                `id` VARCHAR(36) NOT NULL,
                `tool_key` VARCHAR(64) NOT NULL,
                `display_name` VARCHAR(120) NOT NULL,
                `category` VARCHAR(48) NOT NULL DEFAULT 'analysis',
                `description` TEXT NULL,
                `required_permission_key` VARCHAR(96) NOT NULL,
                `permitted_departments_json` JSON NOT NULL,
                `risk_classification` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'low',
                `requires_human_approval` TINYINT(1) NOT NULL DEFAULT 0,
                `approval_tier` TINYINT NOT NULL DEFAULT 1,
                `rate_limit_per_hour` INT NOT NULL DEFAULT 60,
                `timeout_sec` INT NOT NULL DEFAULT 30,
                `is_hard_blocked` TINYINT(1) NOT NULL DEFAULT 0,
                `availability_status` ENUM('available', 'maintenance', 'disabled') NOT NULL DEFAULT 'available',
                `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hat_tool_key` (`tool_key`),
                KEY `idx_hat_cat_risk` (`category`, `risk_classification`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_employee_tools' => "CREATE TABLE IF NOT EXISTS `hacos_ai_employee_tools` (
                `id` VARCHAR(36) NOT NULL,
                `ai_employee_id` VARCHAR(36) NOT NULL,
                `tool_id` VARCHAR(36) NOT NULL,
                `tool_key` VARCHAR(64) NOT NULL,
                `max_calls_per_run` INT NOT NULL DEFAULT 3,
                `requires_approval_override` TINYINT(1) NULL,
                `param_constraints_json` JSON NULL,
                `assigned_by_user_id` VARCHAR(36) NULL,
                `status` ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_haet_emp_tool` (`ai_employee_id`, `tool_id`),
                KEY `idx_haet_tool_key` (`tool_key`, `status`),
                CONSTRAINT `fk_haet_emp` FOREIGN KEY (`ai_employee_id`) REFERENCES `hacos_ai_employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
                CONSTRAINT `fk_haet_tool` FOREIGN KEY (`tool_id`) REFERENCES `hacos_ai_tools` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_tool_execution_logs' => "CREATE TABLE IF NOT EXISTS `hacos_ai_tool_execution_logs` (
                `id` VARCHAR(36) NOT NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `run_id` VARCHAR(36) NULL,
                `ai_employee_id` VARCHAR(36) NOT NULL,
                `tool_id` VARCHAR(36) NULL,
                `tool_key` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `approval_id` VARCHAR(36) NULL,
                `actor_user_id` VARCHAR(36) NULL,
                `input_summary_json` JSON NULL,
                `output_summary_json` JSON NULL,
                `result_status` ENUM('success', 'denied', 'failed', 'blocked', 'pending_approval') NOT NULL DEFAULT 'denied',
                `error_code` VARCHAR(64) NULL,
                `error_message` VARCHAR(255) NULL,
                `duration_ms` INT NOT NULL DEFAULT 0,
                `executed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hatel_emp_time` (`ai_employee_id`, `executed_at`),
                KEY `idx_hatel_tool_status` (`tool_key`, `result_status`, `executed_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_approvals' => "CREATE TABLE IF NOT EXISTS `hacos_approvals` (
                `id` VARCHAR(36) NOT NULL,
                `approval_code` VARCHAR(48) NOT NULL,
                `tier` TINYINT NOT NULL DEFAULT 3,
                `action_type` VARCHAR(96) NOT NULL,
                `resource_type` VARCHAR(64) NOT NULL,
                `resource_id` VARCHAR(128) NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'high',
                `reason` VARCHAR(500) NOT NULL,
                `plain_summary_json` JSON NULL,
                `requested_by_type` ENUM('human', 'ai_employee', 'system') NOT NULL DEFAULT 'human',
                `requested_by_user_id` VARCHAR(36) NULL,
                `requested_by_ai_id` VARCHAR(36) NULL,
                `required_role` VARCHAR(48) NOT NULL DEFAULT 'ceo',
                `payload_snapshot_json` JSON NOT NULL,
                `payload_sha256` CHAR(64) NOT NULL,
                `status` ENUM('pending', 'clarification_requested', 'approved', 'rejected', 'cancelled', 'expired', 'executed', 'failed') NOT NULL DEFAULT 'pending',
                `decided_by_user_id` VARCHAR(36) NULL,
                `decision_note` VARCHAR(500) NULL,
                `decision_channel` VARCHAR(32) NOT NULL DEFAULT 'queue_ui',
                `original_phrase` TEXT NULL,
                `interpreted_action` VARCHAR(64) NULL,
                `decision_language` VARCHAR(24) NOT NULL DEFAULT 'en',
                `clarification_question` TEXT NULL,
                `clarification_response` TEXT NULL,
                `decided_at` DATETIME NULL,
                `expires_at` DATETIME NOT NULL,
                `executed_by_user_id` VARCHAR(36) NULL,
                `executed_at` DATETIME NULL,
                `execution_result_json` JSON NULL,
                `audit_ref` VARCHAR(120) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_happr_code` (`approval_code`),
                KEY `idx_happr_status_tier` (`status`, `tier`, `expires_at`),
                KEY `idx_happr_dept_status` (`department_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_approval_history' => "CREATE TABLE IF NOT EXISTS `hacos_approval_history` (
                `id` VARCHAR(36) NOT NULL,
                `approval_id` VARCHAR(36) NOT NULL,
                `from_status` VARCHAR(32) NULL,
                `to_status` VARCHAR(32) NOT NULL,
                `actor_type` ENUM('human', 'ai_employee', 'system') NOT NULL DEFAULT 'human',
                `actor_user_id` VARCHAR(36) NULL,
                `note` VARCHAR(500) NULL,
                `audit_ref` VARCHAR(120) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hah_approval_time` (`approval_id`, `created_at`),
                CONSTRAINT `fk_hah_approval` FOREIGN KEY (`approval_id`) REFERENCES `hacos_approvals` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_budgets' => "CREATE TABLE IF NOT EXISTS `hacos_budgets` (
                `id` VARCHAR(36) NOT NULL,
                `budget_code` VARCHAR(64) NOT NULL,
                `scope_type` ENUM('global', 'department', 'ai_employee', 'provider', 'model') NOT NULL DEFAULT 'department',
                `scope_id` VARCHAR(64) NOT NULL,
                `period_type` ENUM('daily', 'monthly') NOT NULL DEFAULT 'monthly',
                `period_key` VARCHAR(16) NOT NULL,
                `currency_code` CHAR(3) NOT NULL DEFAULT 'USD',
                `limit_usd` DECIMAL(12,4) NOT NULL DEFAULT 50.0000,
                `spent_estimated_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `spent_actual_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `reserved_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `warning_threshold_pct` TINYINT NOT NULL DEFAULT 80,
                `hard_stop_enabled` TINYINT(1) NOT NULL DEFAULT 1,
                `status` ENUM('active', 'paused', 'locked', 'archived') NOT NULL DEFAULT 'active',
                `last_warning_at` DATETIME NULL,
                `updated_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hb_scope_period` (`scope_type`, `scope_id`, `period_type`, `period_key`),
                UNIQUE KEY `uq_hb_budget_code` (`budget_code`),
                KEY `idx_hb_status` (`status`, `period_type`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_usage_logs' => "CREATE TABLE IF NOT EXISTS `hacos_ai_usage_logs` (
                `id` VARCHAR(36) NOT NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `run_id` VARCHAR(36) NULL,
                `ai_employee_id` VARCHAR(36) NULL,
                `triggered_by_user_id` VARCHAR(64) NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `provider_id` VARCHAR(36) NULL,
                `model_id` VARCHAR(36) NULL,
                `capability` VARCHAR(32) NOT NULL DEFAULT 'text',
                `input_tokens` INT NOT NULL DEFAULT 0,
                `output_tokens` INT NOT NULL DEFAULT 0,
                `cached_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                `total_tokens` INT NOT NULL DEFAULT 0,
                `media_units` INT NOT NULL DEFAULT 0,
                `estimated_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `actual_cost_usd` DECIMAL(12,6) NULL,
                `cost_basis` ENUM('estimated', 'provider_reported', 'reconciled', 'unknown') NOT NULL DEFAULT 'estimated',
                `fallback_used` TINYINT(1) NOT NULL DEFAULT 0,
                `currency_code` CHAR(3) NOT NULL DEFAULT 'USD',
                `latency_ms` INT NOT NULL DEFAULT 0,
                `http_status` INT NULL,
                `status` ENUM('success', 'failed', 'blocked', 'budget_blocked') NOT NULL DEFAULT 'success',
                `error_code` VARCHAR(64) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_haul_emp_time` (`ai_employee_id`, `created_at`),
                KEY `idx_haul_dept_time` (`department_code`, `created_at`),
                KEY `idx_haul_prov_mod` (`provider_id`, `model_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_task_runs' => "CREATE TABLE IF NOT EXISTS `hacos_ai_task_runs` (
                `id` VARCHAR(36) NOT NULL,
                `run_code` VARCHAR(48) NOT NULL,
                `ai_employee_id` VARCHAR(36) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
                `initiated_by_user_id` VARCHAR(36) NULL,
                `provider_id` VARCHAR(36) NULL,
                `model_id` VARCHAR(36) NULL,
                `approval_id` VARCHAR(36) NULL,
                `task_title` VARCHAR(180) NOT NULL,
                `input_summary` TEXT NULL,
                `output_summary` TEXT NULL,
                `status` ENUM('queued', 'running', 'pending_approval', 'completed', 'failed', 'cancelled', 'blocked') NOT NULL DEFAULT 'queued',
                `steps_taken` INT NOT NULL DEFAULT 0,
                `tool_calls_count` INT NOT NULL DEFAULT 0,
                `tokens_used` INT NOT NULL DEFAULT 0,
                `estimated_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `actual_cost_usd` DECIMAL(12,6) NULL,
                `duration_ms` INT NOT NULL DEFAULT 0,
                `error_code` VARCHAR(64) NULL,
                `error_message` VARCHAR(255) NULL,
                `started_at` DATETIME NULL,
                `finished_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hatr_run_code` (`run_code`),
                KEY `idx_hatr_emp_status` (`ai_employee_id`, `status`, `created_at`),
                KEY `idx_hatr_dept_time` (`department_code`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_provider_circuits' => "CREATE TABLE IF NOT EXISTS `hacos_ai_provider_circuits` (
                `provider_id` VARCHAR(36) NOT NULL,
                `circuit_state` ENUM('closed', 'open', 'half_open') NOT NULL DEFAULT 'closed',
                `consecutive_failures` INT NOT NULL DEFAULT 0,
                `failure_threshold` INT NOT NULL DEFAULT 5,
                `open_until` DATETIME NULL,
                `last_error_code` VARCHAR(64) NULL,
                `last_error_message` VARCHAR(255) NULL,
                `last_latency_ms` INT NOT NULL DEFAULT 0,
                `total_requests` INT NOT NULL DEFAULT 0,
                `total_failures` INT NOT NULL DEFAULT 0,
                `rpm_window_start` DATETIME NULL,
                `rpm_window_count` INT NOT NULL DEFAULT 0,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`provider_id`),
                KEY `idx_hapc_state` (`circuit_state`, `open_until`),
                CONSTRAINT `fk_hapc_provider` FOREIGN KEY (`provider_id`) REFERENCES `hacos_ai_providers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_gateway_jobs' => "CREATE TABLE IF NOT EXISTS `hacos_ai_gateway_jobs` (
                `id` VARCHAR(36) NOT NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `task_uuid` VARCHAR(64) NOT NULL,
                `provider_id` VARCHAR(36) NOT NULL,
                `model_id` VARCHAR(36) NOT NULL,
                `ai_employee_id` VARCHAR(36) NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal') NOT NULL DEFAULT 'text',
                `status` ENUM('queued', 'processing', 'completed', 'failed') NOT NULL DEFAULT 'queued',
                `retry_count` TINYINT NOT NULL DEFAULT 0,
                `finish_reason` VARCHAR(64) NULL,
                `input_tokens` INT NOT NULL DEFAULT 0,
                `output_tokens` INT NOT NULL DEFAULT 0,
                `media_units` INT NOT NULL DEFAULT 0,
                `estimated_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `actual_cost_usd` DECIMAL(12,6) NULL,
                `cost_basis` ENUM('estimated', 'provider_reported', 'reconciled', 'unknown') NOT NULL DEFAULT 'estimated',
                `latency_ms` INT NOT NULL DEFAULT 0,
                `http_status` INT NULL,
                `output_preview` TEXT NULL,
                `media_metadata_json` JSON NULL,
                `error_code` VARCHAR(64) NULL,
                `error_message` VARCHAR(255) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hagj_task_uuid` (`task_uuid`),
                KEY `idx_hagj_req` (`request_id`),
                KEY `idx_hagj_prov_status` (`provider_id`, `status`, `created_at`),
                CONSTRAINT `fk_hagj_provider` FOREIGN KEY (`provider_id`) REFERENCES `hacos_ai_providers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
                CONSTRAINT `fk_hagj_model` FOREIGN KEY (`model_id`) REFERENCES `hacos_ai_models` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ai_routing_rules' => "CREATE TABLE IF NOT EXISTS `hacos_ai_routing_rules` (
                `id` VARCHAR(36) NOT NULL,
                `rule_code` VARCHAR(64) NOT NULL,
                `name` VARCHAR(150) NOT NULL,
                `priority` INT NOT NULL DEFAULT 100,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'hambak_ng',
                `country_code` CHAR(2) NOT NULL DEFAULT '*',
                `department_code` VARCHAR(24) NOT NULL DEFAULT '*',
                `ai_employee_id` VARCHAR(36) NULL,
                `task_type` VARCHAR(64) NOT NULL DEFAULT '*',
                `task_category` VARCHAR(32) NOT NULL DEFAULT 'text',
                `routing_strategy` ENUM('priority_order', 'lowest_cost', 'lowest_latency', 'capability_match') NOT NULL DEFAULT 'priority_order',
                `primary_model_id` VARCHAR(36) NULL,
                `fallback_model_ids_json` JSON NULL,
                `required_capabilities_json` JSON NULL,
                `required_input_modalities_json` JSON NULL,
                `required_output_modalities_json` JSON NULL,
                `require_tool_calling` TINYINT(1) NOT NULL DEFAULT 0,
                `require_structured_output` TINYINT(1) NOT NULL DEFAULT 0,
                `max_tokens_cap` INT NOT NULL DEFAULT 8192,
                `temperature_cap` DECIMAL(3,2) NOT NULL DEFAULT 0.70,
                `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_harr_rule_code` (`rule_code`),
                KEY `idx_harr_match` (`status`, `task_category`, `department_code`, `task_type`, `priority`),
                KEY `idx_harr_emp` (`ai_employee_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_budget_alerts' => "CREATE TABLE IF NOT EXISTS `hacos_budget_alerts` (
                `id` VARCHAR(36) NOT NULL,
                `budget_id` VARCHAR(36) NULL,
                `budget_code` VARCHAR(64) NULL,
                `scope_type` VARCHAR(24) NOT NULL DEFAULT 'ai_employee',
                `scope_id` VARCHAR(64) NOT NULL,
                `ai_employee_id` VARCHAR(36) NULL,
                `department_code` VARCHAR(24) NULL,
                `alert_type` ENUM('warning_threshold', 'hard_stop_blocked', 'employee_limit_exceeded', 'request_limit_exceeded') NOT NULL DEFAULT 'warning_threshold',
                `utilization_pct` DECIMAL(7,2) NOT NULL DEFAULT 0.00,
                `limit_usd` DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
                `spent_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `message` VARCHAR(500) NOT NULL,
                `status` ENUM('unread', 'acknowledged') NOT NULL DEFAULT 'unread',
                `acknowledged_by_user_id` VARCHAR(36) NULL,
                `acknowledged_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hba_status_time` (`status`, `created_at`),
                KEY `idx_hba_scope` (`scope_type`, `scope_id`, `alert_type`),
                KEY `idx_hba_emp` (`ai_employee_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_budget_reservations' => "CREATE TABLE IF NOT EXISTS `hacos_budget_reservations` (
                `id` VARCHAR(36) NOT NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `idempotency_key` VARCHAR(120) NULL,
                `ai_employee_id` VARCHAR(36) NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `provider_id` VARCHAR(36) NULL,
                `model_id` VARCHAR(36) NULL,
                `reserved_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `settled_estimated_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `settled_actual_usd` DECIMAL(12,6) NULL,
                `status` ENUM('reserved', 'settled', 'released', 'expired') NOT NULL DEFAULT 'reserved',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hbr_request_id` (`request_id`),
                UNIQUE KEY `uq_hbr_idempotency_key` (`idempotency_key`),
                KEY `idx_hbr_emp_status` (`ai_employee_id`, `status`, `created_at`),
                KEY `idx_hbr_dept_status` (`department_code`, `status`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        // Phase F additive enum check: ensure 'video' exists in hacos_ai_models.category
        try {
            $colInfo = $db->fetchOne(
                "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = 'category' LIMIT 1"
            );
            if ($colInfo && !str_contains((string)($colInfo['COLUMN_TYPE'] ?? ''), "'video'")) {
                $db->execute(
                    "ALTER TABLE `hacos_ai_models` MODIFY COLUMN `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal') NOT NULL DEFAULT 'text'"
                );
                $applied[] = 'alter:hacos_ai_models.category+video';
            }
        } catch (Throwable $e) {
            $errors[] = 'alter:hacos_ai_models.category => ' . $e->getMessage();
        }

        // Phase G additive columns on hacos_ai_models & hacos_ai_employees
        $phaseGModelCols = [
            'input_modalities_json' => "ADD COLUMN `input_modalities_json` JSON NULL AFTER `capabilities_json`",
            'output_modalities_json' => "ADD COLUMN `output_modalities_json` JSON NULL AFTER `input_modalities_json`",
            'rpm_limit' => "ADD COLUMN `rpm_limit` INT NULL AFTER `unit_cost_usd`",
            'tpm_limit' => "ADD COLUMN `tpm_limit` INT NULL AFTER `rpm_limit`",
            'daily_request_limit' => "ADD COLUMN `daily_request_limit` INT NULL AFTER `tpm_limit`",
            'monthly_request_limit' => "ADD COLUMN `monthly_request_limit` INT NULL AFTER `daily_request_limit`",
            'pricing_notes' => "ADD COLUMN `pricing_notes` VARCHAR(255) NULL AFTER `monthly_request_limit`",
            'pricing_verified' => "ADD COLUMN `pricing_verified` TINYINT(1) NOT NULL DEFAULT 0 AFTER `pricing_notes`",
            'health_status' => "ADD COLUMN `health_status` ENUM('unknown', 'healthy', 'degraded', 'unhealthy') NOT NULL DEFAULT 'unknown' AFTER `availability_status`",
            'last_health_check_at' => "ADD COLUMN `last_health_check_at` DATETIME NULL AFTER `health_status`",
            'last_health_message' => "ADD COLUMN `last_health_message` VARCHAR(255) NULL AFTER `last_health_check_at`",
            'consecutive_failures' => "ADD COLUMN `consecutive_failures` INT NOT NULL DEFAULT 0 AFTER `last_health_message`",
            'avg_latency_ms' => "ADD COLUMN `avg_latency_ms` INT NOT NULL DEFAULT 0 AFTER `consecutive_failures`",
            'total_requests' => "ADD COLUMN `total_requests` INT NOT NULL DEFAULT 0 AFTER `avg_latency_ms`",
            'total_failures' => "ADD COLUMN `total_failures` INT NOT NULL DEFAULT 0 AFTER `total_requests`",
        ];
        foreach ($phaseGModelCols as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = ? LIMIT 1",
                    [$col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `hacos_ai_models` {$clause}");
                    $applied[] = "col:hacos_ai_models.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:hacos_ai_models.{$col} => " . $e->getMessage();
            }
        }
        $phaseGEmpCols = [
            'daily_request_limit' => "ADD COLUMN `daily_request_limit` INT NULL AFTER `budget_monthly_usd`",
            'monthly_request_limit' => "ADD COLUMN `monthly_request_limit` INT NULL AFTER `daily_request_limit`",
            'reports_to_ai_employee_id' => "ADD COLUMN `reports_to_ai_employee_id` VARCHAR(36) NULL AFTER `supervisor_user_id`",
            'reports_to_label' => "ADD COLUMN `reports_to_label` VARCHAR(160) NULL AFTER `reports_to_ai_employee_id`",
            'is_department_head' => "ADD COLUMN `is_department_head` TINYINT(1) NOT NULL DEFAULT 0 AFTER `reports_to_label`",
            'assigned_dashboard_label' => "ADD COLUMN `assigned_dashboard_label` VARCHAR(180) NULL AFTER `is_department_head`",
            'assigned_modules_json' => "ADD COLUMN `assigned_modules_json` JSON NULL AFTER `assigned_dashboard_label`",
            'knowledge_domains_json' => "ADD COLUMN `knowledge_domains_json` JSON NULL AFTER `assigned_modules_json`",
            'approval_boundaries_json' => "ADD COLUMN `approval_boundaries_json` JSON NULL AFTER `knowledge_domains_json`",
            'measurable_kpis_json' => "ADD COLUMN `measurable_kpis_json` JSON NULL AFTER `approval_boundaries_json`",
            'operational_readiness' => "ADD COLUMN `operational_readiness` VARCHAR(48) NOT NULL DEFAULT 'profile_configured' AFTER `measurable_kpis_json`",
        ];
        foreach ($phaseGEmpCols as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_employees' AND COLUMN_NAME = ? LIMIT 1",
                    [$col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `hacos_ai_employees` {$clause}");
                    $applied[] = "col:hacos_ai_employees.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:hacos_ai_employees.{$col} => " . $e->getMessage();
            }
        }
        try {
            $db->execute(
                "INSERT IGNORE INTO `hacos_departments`
                 (`id`, `tenant_id`, `country_code`, `dept_code`, `name`, `mission`, `reporting_line`, `is_independent_oversight`, `display_order`, `status`)
                 VALUES ('dept_des', 'hambak_ng', 'NG', 'DES', 'Design & Media', 'Owns visual brand consistency, printing layouts, UI/UX design systems, media assets, and brand quality checks.', 'Chief of Staff -> CEO', 0, 13, 'active')"
            );
            $db->execute(
                "INSERT IGNORE INTO `hacos_ai_tools`
                 (`id`, `tool_key`, `display_name`, `category`, `description`, `required_permission_key`, `permitted_departments_json`, `risk_classification`, `requires_human_approval`, `approval_tier`, `rate_limit_per_hour`, `timeout_sec`, `is_hard_blocked`, `availability_status`, `status`)
                 VALUES ('tool_retrieve_kb', 'retrieve_dept_knowledge', 'Department Knowledge Lookup', 'knowledge', 'Read-only retrieval of published departmental SOPs, playbooks, and authorized internal documentation.', 'hacos.data.read', JSON_ARRAY('EXEC','FIN','OPS','CS','TECH','DEV','MKT','SALES','HR','COMP','ACAD','API','DES'), 'low', 0, 1, 180, 15, 0, 'available', 'active')"
            );
        } catch (Throwable $e) {
            $errors[] = "seed:workforce_des_kb_tool => " . $e->getMessage();
        }
        try {
            $resCol = $db->fetchOne(
                "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_budgets' AND COLUMN_NAME = 'reserved_usd' LIMIT 1"
            );
            if (!$resCol) {
                $db->execute("ALTER TABLE `hacos_budgets` ADD COLUMN `reserved_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000 AFTER `spent_actual_usd`");
                $applied[] = "col:hacos_budgets.reserved_usd";
            }
        } catch (Throwable $e) {
            $errors[] = "col:hacos_budgets.reserved_usd => " . $e->getMessage();
        }
        foreach (['hacos_ai_usage_logs', 'hacos_ai_gateway_jobs'] as $cbTbl) {
            try {
                $cbCol = $db->fetchOne(
                    "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'cost_basis' LIMIT 1",
                    [$cbTbl]
                );
                if ($cbCol && !str_contains((string)($cbCol['COLUMN_TYPE'] ?? ''), "'unknown'")) {
                    $db->execute("ALTER TABLE `{$cbTbl}` MODIFY COLUMN `cost_basis` ENUM('estimated', 'provider_reported', 'reconciled', 'unknown') NOT NULL DEFAULT 'estimated'");
                    $applied[] = "alter:{$cbTbl}.cost_basis+unknown";
                }
            } catch (Throwable $e) {
                $errors[] = "alter:{$cbTbl}.cost_basis => " . $e->getMessage();
            }
        }

        // Idempotent baseline seeds for Phase E positions, tools & global safety budget
        try {
            $db->execute(
                "INSERT IGNORE INTO `hacos_positions`
                 (`id`, `tenant_id`, `country_code`, `position_code`, `department_code`, `title`, `level_rank`, `reports_to_position_id`, `employment_type`, `description`, `is_head_position`, `status`)
                 VALUES
                 ('pos_ceo',       'hambak_ng', 'NG', 'POS-EXEC-CEO',  'EXEC',  'Chief Executive Officer (CEO)',      1, NULL,          'human',       'Supreme company executive governing all departments, budgets, and approvals.', 1, 'active'),
                 ('pos_cos',       'hambak_ng', 'NG', 'POS-EXEC-COS',  'EXEC',  'Chief of Staff',                     2, 'pos_ceo',     'human',       'Executive coordinator overseeing cross-department readiness and operations.', 0, 'active'),
                 ('pos_head_fin',  'hambak_ng', 'NG', 'POS-FIN-HEAD',  'FIN',   'Head of Finance & Reconciliation',   3, 'pos_cos',     'human',       'Owns double-entry solvency, margin protection, and vendor spend governance.', 1, 'active'),
                 ('pos_head_ops',  'hambak_ng', 'NG', 'POS-OPS-HEAD',  'OPS',   'Head of Service Operations',         3, 'pos_cos',     'human',       'Leads VTU telecom, NIN/BVN manual desk, Printing, and NECO NCEE execution.', 1, 'active'),
                 ('pos_head_cs',   'hambak_ng', 'NG', 'POS-CS-HEAD',   'CS',    'Head of Customer Support',           3, 'pos_cos',     'human',       'Leads customer dispute triage, SLA adherence, and escalation handling.', 1, 'active'),
                 ('pos_head_tech', 'hambak_ng', 'NG', 'POS-TECH-HEAD', 'TECH',  'Head of Technology & Infrastructure',3, 'pos_cos',     'human',       'Leads hosting stability, database reliability, backups, and security posture.', 1, 'active'),
                 ('pos_head_comp', 'hambak_ng', 'NG', 'POS-COMP-HEAD', 'COMP',  'Chief Compliance & Risk Officer',    3, 'pos_ceo',     'human',       'Independent compliance, auditability, NDPA/NIMC, and AI risk officer.', 1, 'active'),
                 ('pos_ai_fin',    'hambak_ng', 'NG', 'POS-FIN-AI01',  'FIN',   'AI Reconciliation Analyst',          6, 'pos_head_fin','ai_employee', 'Read-only AI analyst drafting daily reconciliation and anomaly briefings.', 0, 'active'),
                 ('pos_ai_cs',     'hambak_ng', 'NG', 'POS-CS-AI01',   'CS',    'AI Support Triage Specialist',       6, 'pos_head_cs', 'ai_employee', 'Assists human support agents with draft replies and ticket categorization.', 0, 'active')"
            );

            $db->execute(
                "INSERT IGNORE INTO `hacos_ai_tools`
                 (`id`, `tool_key`, `display_name`, `category`, `description`, `required_permission_key`, `permitted_departments_json`, `risk_classification`, `requires_human_approval`, `approval_tier`, `rate_limit_per_hour`, `timeout_sec`, `is_hard_blocked`, `availability_status`, `status`)
                 VALUES
                 ('tool_read_metrics',    'read_department_kpis',         'Read Department KPI Summary',         'analytics',  'Read-only parameterized summary of department operational metrics.',                   'hacos.data.read',      '[\"EXEC\",\"FIN\",\"OPS\",\"CS\",\"TECH\",\"DEV\",\"MKT\",\"SALES\",\"HR\",\"COMP\",\"ACAD\",\"API\"]', 'low',      0, 1, 120, 15, 0, 'available', 'active'),
                 ('tool_draft_briefing',  'draft_executive_briefing',     'Draft Executive Briefing',            'reporting',  'Synthesizes structured non-financial operational status drafts for human review.',    'hacos.data.read',      '[\"EXEC\",\"FIN\",\"OPS\",\"CS\",\"TECH\",\"COMP\"]',                                                     'low',      0, 1,  60, 20, 0, 'available', 'active'),
                 ('tool_triage_ticket',   'triage_support_ticket',        'Support Ticket Classification Draft', 'support',    'Classifies support queue tickets and suggests draft replies for human agents.',       'hacos.data.read',      '[\"CS\",\"OPS\",\"EXEC\"]',                                                                               'medium',   0, 2,  90, 20, 0, 'available', 'active'),
                 ('tool_recon_summary',   'reconciliation_variance_scan', 'Accounting Variance Read-Only Scan',  'finance_ro', 'Detects margin or ledger variances read-only without mutating accounting tables.',    'hacos.data.read',      '[\"FIN\",\"COMP\",\"EXEC\"]',                                                                             'medium',   1, 3,  30, 25, 0, 'available', 'active'),
                 ('tool_vendor_health',   'check_provider_health',        'Provider Availability Diagnostic',    'ops',        'Checks service availability states and non-secret latency telemetry.',                'hacos.data.read',      '[\"API\",\"OPS\",\"TECH\",\"EXEC\"]',                                                                     'low',      0, 1,  60, 15, 0, 'available', 'active'),
                 ('tool_propose_budget',  'propose_budget_adjustment',    'Propose AI Budget Adjustment',        'governance', 'Creates a pending human approval request to revise an AI scope spending ceiling.',    'hacos.budgets.manage', '[\"FIN\",\"EXEC\"]',                                                                                      'high',     1, 4,  10, 15, 0, 'available', 'active'),
                 ('tool_wallet_transfer', 'direct_wallet_mutation',       'Direct Wallet / Money Transfer',      'restricted', 'HARD-BLOCKED: AI agents may never transfer money, refund wallets, or alter ledgers.', 'hacos.ceo.governance', '[]',                                                                                                      'critical', 1, 4,   0,  5, 1, 'disabled',  'disabled'),
                 ('tool_system_creds',    'modify_system_credentials',    'Modify Credentials / Deploy Code',    'restricted', 'HARD-BLOCKED: AI agents may never view/rotate keys, run DDL, or trigger prod deploys.','hacos.ceo.governance', '[]',                                                                                                      'critical', 1, 4,   0,  5, 1, 'disabled',  'disabled')"
            );

            $periodKey = gmdate('Y-m');
            $db->execute(
                "INSERT IGNORE INTO `hacos_budgets`
                 (`id`, `budget_code`, `scope_type`, `scope_id`, `period_type`, `period_key`, `currency_code`, `limit_usd`, `spent_estimated_usd`, `spent_actual_usd`, `warning_threshold_pct`, `hard_stop_enabled`, `status`)
                 VALUES
                 ('bdg_global_default', 'BDG-GLOBAL-MONTHLY', 'global', 'GLOBAL', 'monthly', :pk, 'USD', 250.0000, 0.000000, 0.000000, 80, 1, 'active')",
                ['pk' => $periodKey]
            );
        } catch (Throwable $e) {
            $errors[] = 'seed:phase_e_org_ai => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosPhaseESchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Phase F/G Commercial AI Administration, Catalogue Sync, Provider Cost Snapshots,
     * Staff Model Assignment Workflow, Commercial Pricing Engine & Customer API Safeguard.
     */
    public static function syncHacosCommercialPhaseFGSchema(Database $db): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosCommercialPhaseFGSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $applied = [];
        $errors = [];

        try {
            $db->execute(
                "INSERT IGNORE INTO `hacos_departments`
                 (`id`, `tenant_id`, `country_code`, `dept_code`, `name`, `mission`, `reporting_line`, `is_independent_oversight`, `kpi_summary_json`, `display_order`, `status`)
                 VALUES
                 ('dept_des', 'hambak_ng', 'NG', 'DES', 'Design & Media', 'Produce compliant brand visuals, video explainers, product UI assets, and Academy media within approved model budgets.', 'Chief of Staff -> CEO', 0, '[\"Asset turnaround SLA\",\"Brand compliance\",\"Media cost efficiency\"]', 13, 'active')"
            );
        } catch (Throwable $e) {
            $errors[] = 'seed:dept:DES => ' . $e->getMessage();
        }

        $modelCols = [
            'description' => "ADD COLUMN `description` TEXT NULL AFTER `display_name`",
            'model_schema_json' => "ADD COLUMN `model_schema_json` JSON NULL AFTER `output_modalities_json`",
            'supported_parameters_json' => "ADD COLUMN `supported_parameters_json` JSON NULL AFTER `model_schema_json`",
            'cost_currency' => "ADD COLUMN `cost_currency` CHAR(3) NOT NULL DEFAULT 'USD' AFTER `pricing_unit`",
            'pricing_basis' => "ADD COLUMN `pricing_basis` VARCHAR(48) NOT NULL DEFAULT 'per_1m_tokens' AFTER `cost_currency`",
            'pricing_source' => "ADD COLUMN `pricing_source` VARCHAR(64) NOT NULL DEFAULT 'manual_verified' AFTER `pricing_basis`",
            'pricing_version' => "ADD COLUMN `pricing_version` INT NOT NULL DEFAULT 1 AFTER `pricing_verified`",
            'pricing_effective_date' => "ADD COLUMN `pricing_effective_date` DATE NULL AFTER `pricing_version`",
            'schema_pricing_rules_json' => "ADD COLUMN `schema_pricing_rules_json` JSON NULL AFTER `pricing_effective_date`",
            'last_synced_at' => "ADD COLUMN `last_synced_at` DATETIME NULL AFTER `total_failures`",
            'provider_sync_source' => "ADD COLUMN `provider_sync_source` VARCHAR(64) NULL AFTER `last_synced_at`",
        ];
        foreach ($modelCols as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_models' AND COLUMN_NAME = ? LIMIT 1",
                    [$col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `hacos_ai_models` {$clause}");
                    $applied[] = "col:hacos_ai_models.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:hacos_ai_models.{$col} => " . $e->getMessage();
            }
        }

        $usageCols = [
            'cost_snapshot_id' => "ADD COLUMN `cost_snapshot_id` VARCHAR(36) NULL AFTER `model_id`",
            'pricing_basis' => "ADD COLUMN `pricing_basis` VARCHAR(48) NULL AFTER `cost_basis`",
            'cached_tokens' => "ADD COLUMN `cached_tokens` INT UNSIGNED NOT NULL DEFAULT 0 AFTER `output_tokens`",
            'fallback_used' => "ADD COLUMN `fallback_used` TINYINT(1) NOT NULL DEFAULT 0 AFTER `pricing_source`",
            'triggered_by_user_id' => "ADD COLUMN `triggered_by_user_id` VARCHAR(64) NULL AFTER `ai_employee_id`",
        ];
        foreach ($usageCols as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_ai_usage_logs' AND COLUMN_NAME = ? LIMIT 1",
                    [$col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `hacos_ai_usage_logs` {$clause}");
                    $applied[] = "col:hacos_ai_usage_logs.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:hacos_ai_usage_logs.{$col} => " . $e->getMessage();
            }
        }

        $ddls = [
            'hacos_provider_cost_snapshots' => "CREATE TABLE IF NOT EXISTS `hacos_provider_cost_snapshots` (
                `id` VARCHAR(36) NOT NULL,
                `model_id` VARCHAR(36) NOT NULL,
                `provider_id` VARCHAR(36) NOT NULL,
                `version_number` INT NOT NULL DEFAULT 1,
                `cost_currency` CHAR(3) NOT NULL DEFAULT 'USD',
                `pricing_unit` VARCHAR(32) NOT NULL DEFAULT 'per_1m_tokens',
                `pricing_basis` VARCHAR(48) NOT NULL DEFAULT 'per_1m_tokens',
                `input_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `output_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `unit_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `schema_pricing_rules_json` JSON NULL,
                `pricing_source` VARCHAR(64) NOT NULL DEFAULT 'manual_verified',
                `pricing_notes` VARCHAR(255) NULL,
                `pricing_verified` TINYINT(1) NOT NULL DEFAULT 0,
                `effective_date` DATE NOT NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpcs_model_ver` (`model_id`, `version_number`),
                KEY `idx_hpcs_provider_time` (`provider_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_staff_model_assignments' => "CREATE TABLE IF NOT EXISTS `hacos_staff_model_assignments` (
                `id` VARCHAR(36) NOT NULL,
                `assignment_code` VARCHAR(48) NOT NULL,
                `assignment_scope` ENUM('department', 'role', 'human_user', 'ai_employee') NOT NULL DEFAULT 'department',
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `role_slug` VARCHAR(48) NULL,
                `user_id` VARCHAR(36) NULL,
                `ai_employee_id` VARCHAR(36) NULL,
                `task_category` VARCHAR(32) NOT NULL DEFAULT 'text',
                `provider_id` VARCHAR(36) NULL,
                `primary_model_id` VARCHAR(36) NOT NULL,
                `fallback_model_ids_json` JSON NULL,
                `required_capabilities_json` JSON NULL,
                `max_tokens_cap` INT NOT NULL DEFAULT 8192,
                `temperature_cap` DECIMAL(3,2) NOT NULL DEFAULT 0.70,
                `budget_daily_usd` DECIMAL(12,4) NULL,
                `budget_monthly_usd` DECIMAL(12,4) NULL,
                `daily_request_limit` INT NULL,
                `require_human_review` TINYINT(1) NOT NULL DEFAULT 0,
                `workflow_step` ENUM('catalogue', 'model_selected', 'department_assigned', 'employee_assigned', 'budget_configured', 'activated') NOT NULL DEFAULT 'activated',
                `status` ENUM('draft', 'active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
                `notes` VARCHAR(500) NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `updated_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hsma_code` (`assignment_code`),
                KEY `idx_hsma_scope_dept` (`assignment_scope`, `department_code`, `task_category`, `status`),
                KEY `idx_hsma_user` (`user_id`, `status`),
                KEY `idx_hsma_ai_emp` (`ai_employee_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_commercial_services' => "CREATE TABLE IF NOT EXISTS `hacos_commercial_services` (
                `id` VARCHAR(36) NOT NULL,
                `service_code` VARCHAR(64) NOT NULL,
                `service_name` VARCHAR(150) NOT NULL,
                `description` TEXT NULL,
                `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal') NOT NULL DEFAULT 'text',
                `provider_id` VARCHAR(36) NULL,
                `model_id` VARCHAR(36) NULL,
                `plan_tier` VARCHAR(48) NOT NULL DEFAULT 'payg',
                `package_name` VARCHAR(100) NULL,
                `pricing_unit` VARCHAR(32) NOT NULL DEFAULT 'per_request',
                `internal_provider_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `customer_price_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `customer_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `min_charge_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `usage_allowance` INT NOT NULL DEFAULT 0,
                `usage_limit` INT NULL,
                `currency_code` CHAR(3) NOT NULL DEFAULT 'USD',
                `availability_status` ENUM('available', 'paused', 'disabled') NOT NULL DEFAULT 'paused',
                `current_version` INT NOT NULL DEFAULT 1,
                `effective_date` DATE NOT NULL,
                `updated_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcs_code` (`service_code`),
                KEY `idx_hcs_cat_avail` (`category`, `availability_status`, `plan_tier`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_commercial_pricing_versions' => "CREATE TABLE IF NOT EXISTS `hacos_commercial_pricing_versions` (
                `id` VARCHAR(36) NOT NULL,
                `service_id` VARCHAR(36) NOT NULL,
                `version_number` INT NOT NULL DEFAULT 1,
                `pricing_unit` VARCHAR(32) NOT NULL,
                `internal_provider_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `customer_price_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `customer_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `min_charge_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `usage_allowance` INT NOT NULL DEFAULT 0,
                `usage_limit` INT NULL,
                `effective_date` DATE NOT NULL,
                `change_reason` VARCHAR(255) NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcpv_srv_ver` (`service_id`, `version_number`),
                KEY `idx_hcpv_srv_time` (`service_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_commercial_customer_overrides' => "CREATE TABLE IF NOT EXISTS `hacos_commercial_customer_overrides` (
                `id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `service_id` VARCHAR(36) NOT NULL,
                `custom_price_usd` DECIMAL(12,6) NULL,
                `custom_price_ngn` DECIMAL(14,2) NULL,
                `custom_min_charge_usd` DECIMAL(12,6) NULL,
                `custom_usage_allowance` INT NULL,
                `custom_usage_limit` INT NULL,
                `discount_pct` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                `effective_date` DATE NOT NULL,
                `expires_at` DATETIME NULL,
                `status` ENUM('active', 'paused', 'revoked') NOT NULL DEFAULT 'active',
                `notes` VARCHAR(255) NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcco_user_srv` (`user_id`, `service_id`),
                KEY `idx_hcco_srv_status` (`service_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_commercial_authorizations' => "CREATE TABLE IF NOT EXISTS `hacos_commercial_authorizations` (
                `id` VARCHAR(36) NOT NULL,
                `policy_key` VARCHAR(64) NOT NULL,
                `customer_api_access_enabled` TINYINT(1) NOT NULL DEFAULT 0,
                `live_wallet_billing_enabled` TINYINT(1) NOT NULL DEFAULT 0,
                `runware_standalone_api_blocked` TINYINT(1) NOT NULL DEFAULT 1,
                `runware_written_permission_verified` TINYINT(1) NOT NULL DEFAULT 0,
                `written_permission_reference` VARCHAR(160) NULL,
                `terms_review_notes` TEXT NULL,
                `approved_by_ceo_user_id` VARCHAR(36) NULL,
                `approved_at` DATETIME NULL,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hca_policy_key` (`policy_key`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_customer_api_accounts' => "CREATE TABLE IF NOT EXISTS `hacos_customer_api_accounts` (
                `id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `account_code` VARCHAR(48) NOT NULL,
                `plan_tier` VARCHAR(48) NOT NULL DEFAULT 'payg',
                `allowed_service_codes_json` JSON NOT NULL,
                `rpm_limit` INT NOT NULL DEFAULT 30,
                `daily_request_limit` INT NOT NULL DEFAULT 500,
                `monthly_request_limit` INT NOT NULL DEFAULT 10000,
                `monthly_spend_cap_ngn` DECIMAL(14,2) NOT NULL DEFAULT 50000.00,
                `status` ENUM('disabled', 'active', 'suspended', 'revoked') NOT NULL DEFAULT 'disabled',
                `notes` VARCHAR(255) NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcaa_user` (`user_id`),
                UNIQUE KEY `uq_hcaa_code` (`account_code`),
                KEY `idx_hcaa_status` (`status`, `plan_tier`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_customer_api_keys' => "CREATE TABLE IF NOT EXISTS `hacos_customer_api_keys` (
                `id` VARCHAR(36) NOT NULL,
                `api_account_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `key_label` VARCHAR(100) NOT NULL,
                `key_prefix` VARCHAR(24) NOT NULL,
                `key_hash` CHAR(64) NOT NULL,
                `secret_masked` VARCHAR(48) NOT NULL,
                `allowed_service_codes_json` JSON NULL,
                `rpm_limit_override` INT NULL,
                `status` ENUM('active', 'revoked', 'expired') NOT NULL DEFAULT 'active',
                `last_used_at` DATETIME NULL,
                `expires_at` DATETIME NULL,
                `revoked_by_user_id` VARCHAR(36) NULL,
                `revoked_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcak_hash` (`key_hash`),
                KEY `idx_hcak_acct_status` (`api_account_id`, `status`),
                KEY `idx_hcak_user` (`user_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_customer_api_usage_logs' => "CREATE TABLE IF NOT EXISTS `hacos_customer_api_usage_logs` (
                `id` VARCHAR(36) NOT NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `idempotency_key` VARCHAR(120) NULL,
                `api_account_id` VARCHAR(36) NOT NULL,
                `api_key_id` VARCHAR(36) NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `service_id` VARCHAR(36) NOT NULL,
                `pricing_version_id` VARCHAR(36) NULL,
                `provider_id` VARCHAR(36) NULL,
                `model_id` VARCHAR(36) NULL,
                `cost_snapshot_id` VARCHAR(36) NULL,
                `units_consumed` INT NOT NULL DEFAULT 1,
                `internal_provider_cost_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `customer_selling_price_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `customer_charged_amount_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `actual_provider_cost_usd` DECIMAL(12,6) NULL,
                `gross_margin_usd` DECIMAL(12,6) NOT NULL DEFAULT 0.000000,
                `wallet_transaction_id` VARCHAR(36) NULL,
                `status` ENUM('success', 'blocked', 'failed', 'dry_run') NOT NULL DEFAULT 'blocked',
                `block_reason` VARCHAR(160) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcaul_req` (`request_id`),
                UNIQUE KEY `uq_hcaul_idem` (`idempotency_key`),
                KEY `idx_hcaul_user_time` (`user_id`, `created_at`),
                KEY `idx_hcaul_srv_status` (`service_id`, `status`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        try {
            $db->execute(
                "INSERT IGNORE INTO `hacos_commercial_authorizations`
                 (`id`, `policy_key`, `customer_api_access_enabled`, `live_wallet_billing_enabled`, `runware_standalone_api_blocked`, `runware_written_permission_verified`, `terms_review_notes`)
                 VALUES
                 ('hcauth_default_gate', 'commercial_api_gate', 0, 0, 1, 0, 'Provider-backed customer API commercialization disabled by default pending explicit CEO/Owner authorization. Standalone Runware API resale permanently prohibited without written Runware owner consent.')"
            );
        } catch (Throwable $e) {
            $errors[] = 'seed:commercial_api_gate => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosCommercialPhaseFGSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * HACOS Developer Workforce Tables (16-step Tasks, Escalations & Knowledge Quality Audit Snapshots)
     */
    public static function syncHacosDeveloperWorkforceSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosDeveloperWorkforceSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $ddls = [
            'hacos_developer_tasks' => "CREATE TABLE IF NOT EXISTS `hacos_developer_tasks` (
                `id` VARCHAR(36) NOT NULL,
                `task_code` VARCHAR(32) NOT NULL,
                `title` VARCHAR(191) NOT NULL,
                `objective` TEXT NOT NULL,
                `target_area` VARCHAR(80) NOT NULL DEFAULT 'platform',
                `target_environment` ENUM('local', 'staging', 'production_plan_only') NOT NULL DEFAULT 'staging',
                `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `current_step` TINYINT UNSIGNED NOT NULL DEFAULT 1,
                `step_states_json` LONGTEXT NOT NULL,
                `affected_files_json` TEXT NULL,
                `verification_evidence_json` LONGTEXT NULL,
                `status` ENUM('open', 'in_progress', 'awaiting_approval', 'escalated', 'verified', 'closed', 'blocked') NOT NULL DEFAULT 'open',
                `escalation_reason` TEXT NULL,
                `assigned_user_id` VARCHAR(36) NULL,
                `created_by` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdw_task_code` (`task_code`),
                KEY `idx_hdw_task_status` (`status`),
                KEY `idx_hdw_task_env` (`target_environment`),
                KEY `idx_hdw_task_step` (`current_step`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_developer_escalations' => "CREATE TABLE IF NOT EXISTS `hacos_developer_escalations` (
                `id` VARCHAR(36) NOT NULL,
                `task_id` VARCHAR(36) NULL,
                `severity` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'high',
                `category` VARCHAR(64) NOT NULL,
                `title` VARCHAR(191) NOT NULL,
                `summary` TEXT NOT NULL,
                `recommended_action` TEXT NULL,
                `escalated_to_role` VARCHAR(48) NOT NULL DEFAULT 'superadmin',
                `status` ENUM('open', 'acknowledged', 'resolved', 'rejected') NOT NULL DEFAULT 'open',
                `resolution_notes` TEXT NULL,
                `created_by` VARCHAR(36) NULL,
                `resolved_by` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `resolved_at` DATETIME NULL,
                PRIMARY KEY (`id`),
                KEY `idx_hde_status` (`status`),
                KEY `idx_hde_severity` (`severity`),
                KEY `idx_hde_task` (`task_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_developer_audit_snapshots' => "CREATE TABLE IF NOT EXISTS `hacos_developer_audit_snapshots` (
                `id` VARCHAR(36) NOT NULL,
                `audit_type` VARCHAR(64) NOT NULL DEFAULT 'knowledge_coverage',
                `total_files_scanned` INT NOT NULL DEFAULT 0,
                `code_files_count` INT NOT NULL DEFAULT 0,
                `docs_files_count` INT NOT NULL DEFAULT 0,
                `secrets_excluded_count` INT NOT NULL DEFAULT 0,
                `coverage_score` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                `findings_json` LONGTEXT NOT NULL,
                `summary_json` LONGTEXT NOT NULL,
                `created_by` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hda_created` (`created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosDeveloperWorkforceSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Central Model Catalog & Management Part 2-4 Schema Sync
     */
    public static function syncHacosCentralModelCatalogPart24Schema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosCentralModelCatalogPart24Schema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $alterMap = [
            'hacos_ai_models' => [
                'capabilities_verified' => "ADD COLUMN `capabilities_verified` TINYINT(1) NOT NULL DEFAULT 0 AFTER `pricing_verified`",
                'capabilities_verified_at' => "ADD COLUMN `capabilities_verified_at` DATETIME NULL AFTER `capabilities_verified`",
                'capabilities_verified_by' => "ADD COLUMN `capabilities_verified_by` VARCHAR(36) NULL AFTER `capabilities_verified_at`",
                'capability_source' => "ADD COLUMN `capability_source` VARCHAR(64) NULL AFTER `capabilities_verified_by`",
                'discovery_metadata_json' => "ADD COLUMN `discovery_metadata_json` JSON NULL AFTER `provider_sync_source`",
            ],
            'hacos_ai_usage_logs' => [
                'pricing_version' => "ADD COLUMN `pricing_version` INT NULL AFTER `cost_snapshot_id`",
                'pricing_source' => "ADD COLUMN `pricing_source` VARCHAR(64) NULL AFTER `pricing_basis`",
                'usage_units' => "ADD COLUMN `usage_units` DECIMAL(14,4) NOT NULL DEFAULT 0.0000 AFTER `media_units`",
                'usage_unit_type' => "ADD COLUMN `usage_unit_type` VARCHAR(32) NULL AFTER `usage_units`",
            ],
            'hacos_ai_gateway_jobs' => [
                'cost_snapshot_id' => "ADD COLUMN `cost_snapshot_id` VARCHAR(36) NULL AFTER `model_id`",
                'pricing_version' => "ADD COLUMN `pricing_version` INT NULL AFTER `cost_snapshot_id`",
                'pricing_source' => "ADD COLUMN `pricing_source` VARCHAR(64) NULL AFTER `cost_basis`",
                'usage_units' => "ADD COLUMN `usage_units` DECIMAL(14,4) NOT NULL DEFAULT 0.0000 AFTER `media_units`",
                'usage_unit_type' => "ADD COLUMN `usage_unit_type` VARCHAR(32) NULL AFTER `usage_units`",
            ],
            'hacos_staff_model_assignments' => [
                'monthly_request_limit' => "ADD COLUMN `monthly_request_limit` INT NULL AFTER `daily_request_limit`",
                'workflow_stage' => "ADD COLUMN `workflow_stage` VARCHAR(48) NOT NULL DEFAULT 'activated' AFTER `workflow_step`",
                'activation_readiness_json' => "ADD COLUMN `activation_readiness_json` JSON NULL AFTER `status`",
                'staff_selection_reason' => "ADD COLUMN `staff_selection_reason` VARCHAR(255) NULL AFTER `notes`",
            ],
        ];

        foreach ($alterMap as $tbl => $cols) {
            foreach ($cols as $col => $clause) {
                try {
                    $exists = $db->fetchOne(
                        "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1",
                        [$tbl, $col]
                    );
                    if (!$exists) {
                        $db->execute("ALTER TABLE `{$tbl}` {$clause}");
                        $applied[] = "col:{$tbl}.{$col}";
                    }
                } catch (Throwable $e) {
                    $errors[] = "col:{$tbl}.{$col} => " . $e->getMessage();
                }
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosCentralModelCatalogPart24Schema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * HACOS Phase H Corporate Knowledge Repository Tables
     */
    public static function syncHacosPhaseHKnowledgeSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseHKnowledgeSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $ddls = [
            'hacos_knowledge_documents' => "CREATE TABLE IF NOT EXISTS `hacos_knowledge_documents` (
                `id` VARCHAR(36) NOT NULL,
                `doc_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(200) NOT NULL,
                `summary` TEXT NULL,
                `source_type` ENUM('upload', 'markdown', 'text', 'csv', 'json', 'html', 'pdf', 'docx', 'policy', 'manual') NOT NULL DEFAULT 'upload',
                `original_filename` VARCHAR(255) NULL,
                `mime_type` VARCHAR(120) NULL,
                `file_size_bytes` INT UNSIGNED NOT NULL DEFAULT 0,
                `storage_ref` VARCHAR(255) NULL,
                `source_checksum` CHAR(64) NOT NULL,
                `topic_key` VARCHAR(96) NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `shared_departments_json` JSON NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `classification` ENUM('public', 'internal', 'confidential', 'restricted') NOT NULL DEFAULT 'internal',
                `audience_scope` ENUM('internal_staff', 'customer_approved', 'executive_only') NOT NULL DEFAULT 'internal_staff',
                `owner_user_id` VARCHAR(36) NULL,
                `approved_by_user_id` VARCHAR(36) NULL,
                `approved_at` DATETIME NULL,
                `published_at` DATETIME NULL,
                `review_due_at` DATETIME NULL,
                `expires_at` DATETIME NULL,
                `current_version` INT NOT NULL DEFAULT 1,
                `processing_status` ENUM('uploaded', 'validating', 'extracting', 'chunking', 'indexed', 'failed') NOT NULL DEFAULT 'uploaded',
                `lifecycle_status` ENUM('draft', 'pending_approval', 'published', 'stale', 'archived', 'rejected') NOT NULL DEFAULT 'draft',
                `prompt_injection_flagged` TINYINT(1) NOT NULL DEFAULT 0,
                `injection_findings_json` JSON NULL,
                `conflict_count` INT NOT NULL DEFAULT 0,
                `tags_json` JSON NULL,
                `extraction_error` TEXT NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `updated_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hkd_doc_code` (`doc_code`),
                KEY `idx_hkd_scope_status` (`department_code`, `country_code`, `classification`, `lifecycle_status`),
                KEY `idx_hkd_audience_pub` (`audience_scope`, `lifecycle_status`, `expires_at`),
                KEY `idx_hkd_topic` (`topic_key`, `lifecycle_status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_knowledge_versions' => "CREATE TABLE IF NOT EXISTS `hacos_knowledge_versions` (
                `id` VARCHAR(36) NOT NULL,
                `document_id` VARCHAR(36) NOT NULL,
                `version_number` INT NOT NULL DEFAULT 1,
                `extracted_text` LONGTEXT NOT NULL,
                `content_checksum` CHAR(64) NOT NULL,
                `chunk_count` INT NOT NULL DEFAULT 0,
                `change_notes` VARCHAR(255) NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `approved_by_user_id` VARCHAR(36) NULL,
                `approved_at` DATETIME NULL,
                `status` ENUM('draft', 'pending_approval', 'published', 'superseded', 'archived') NOT NULL DEFAULT 'draft',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hkv_doc_ver` (`document_id`, `version_number`),
                KEY `idx_hkv_status` (`document_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_knowledge_chunks' => "CREATE TABLE IF NOT EXISTS `hacos_knowledge_chunks` (
                `id` VARCHAR(36) NOT NULL,
                `document_id` VARCHAR(36) NOT NULL,
                `version_number` INT NOT NULL DEFAULT 1,
                `chunk_index` INT NOT NULL DEFAULT 0,
                `heading_path` VARCHAR(255) NULL,
                `content_text` LONGTEXT NOT NULL,
                `token_count` INT NOT NULL DEFAULT 0,
                `keywords_json` JSON NULL,
                `embedding_vector_json` JSON NULL,
                `embedding_model_id` VARCHAR(36) NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `classification` ENUM('public', 'internal', 'confidential', 'restricted') NOT NULL DEFAULT 'internal',
                `audience_scope` ENUM('internal_staff', 'customer_approved', 'executive_only') NOT NULL DEFAULT 'internal_staff',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hkc_doc_ver` (`document_id`, `version_number`, `chunk_index`),
                KEY `idx_hkc_scope` (`department_code`, `country_code`, `classification`, `audience_scope`),
                FULLTEXT KEY `idx_hkc_text` (`content_text`, `heading_path`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_knowledge_ingestion_jobs' => "CREATE TABLE IF NOT EXISTS `hacos_knowledge_ingestion_jobs` (
                `id` VARCHAR(36) NOT NULL,
                `document_id` VARCHAR(36) NOT NULL,
                `version_number` INT NOT NULL DEFAULT 1,
                `stage` ENUM('uploaded', 'validated', 'extracted', 'classified', 'chunked', 'indexed', 'completed', 'failed') NOT NULL DEFAULT 'uploaded',
                `status` ENUM('running', 'completed', 'failed') NOT NULL DEFAULT 'running',
                `extracted_chars` INT NOT NULL DEFAULT 0,
                `chunks_created` INT NOT NULL DEFAULT 0,
                `injection_flagged` TINYINT(1) NOT NULL DEFAULT 0,
                `duration_ms` INT NOT NULL DEFAULT 0,
                `error_message` TEXT NULL,
                `triggered_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hkij_doc_time` (`document_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_knowledge_conflicts' => "CREATE TABLE IF NOT EXISTS `hacos_knowledge_conflicts` (
                `id` VARCHAR(36) NOT NULL,
                `document_id` VARCHAR(36) NOT NULL,
                `conflicting_document_id` VARCHAR(36) NOT NULL,
                `conflict_type` VARCHAR(64) NOT NULL DEFAULT 'overlapping_topic',
                `severity` ENUM('low', 'medium', 'high') NOT NULL DEFAULT 'medium',
                `summary` VARCHAR(255) NOT NULL,
                `status` ENUM('open', 'resolved', 'dismissed') NOT NULL DEFAULT 'open',
                `resolution_notes` VARCHAR(255) NULL,
                `resolved_by_user_id` VARCHAR(36) NULL,
                `resolved_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hkcf_status` (`status`, `created_at`),
                KEY `idx_hkcf_doc` (`document_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_knowledge_retrieval_logs' => "CREATE TABLE IF NOT EXISTS `hacos_knowledge_retrieval_logs` (
                `id` VARCHAR(36) NOT NULL,
                `request_id` VARCHAR(120) NOT NULL,
                `actor_type` ENUM('human', 'ai_employee', 'customer') NOT NULL DEFAULT 'human',
                `actor_id` VARCHAR(36) NULL,
                `department_code` VARCHAR(24) NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `routing_class` ENUM('structured_db', 'live_api', 'knowledge_rag') NOT NULL DEFAULT 'knowledge_rag',
                `query_text` VARCHAR(500) NOT NULL,
                `matched_doc_ids_json` JSON NULL,
                `citations_json` JSON NULL,
                `result_count` INT NOT NULL DEFAULT 0,
                `injection_blocked_count` INT NOT NULL DEFAULT 0,
                `latency_ms` INT NOT NULL DEFAULT 0,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hkrl_time` (`created_at`),
                KEY `idx_hkrl_actor_route` (`actor_type`, `routing_class`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosPhaseHKnowledgeSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * HACOS Phase I Chief of Staff & CEO Command Centre Tables
     */
    public static function syncHacosPhaseICommandCentreSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseICommandCentreSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $ddls = [
            'hacos_cos_threads' => "CREATE TABLE IF NOT EXISTS `hacos_cos_threads` (
                `id` VARCHAR(36) NOT NULL,
                `thread_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(200) NOT NULL,
                `department_scope` VARCHAR(24) NOT NULL DEFAULT '*',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `brief_mode` ENUM('interactive', 'advisory', 'daily_brief', 'weekly_brief', 'monthly_brief', 'risk_review', 'incident_triage') NOT NULL DEFAULT 'interactive',
                `status` ENUM('active', 'archived') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `last_message_at` DATETIME NULL,
                `message_count` INT NOT NULL DEFAULT 0,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hct_thread_code` (`thread_code`),
                KEY `idx_hct_scope_status` (`department_scope`, `country_code`, `status`),
                KEY `idx_hct_creator` (`created_by_user_id`, `last_message_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_cos_messages' => "CREATE TABLE IF NOT EXISTS `hacos_cos_messages` (
                `id` VARCHAR(36) NOT NULL,
                `thread_id` VARCHAR(36) NOT NULL,
                `sender_role` ENUM('executive', 'chief_of_staff', 'system') NOT NULL DEFAULT 'executive',
                `sender_user_id` VARCHAR(36) NULL,
                `message_text` LONGTEXT NOT NULL,
                `routing_mode` VARCHAR(48) NOT NULL DEFAULT 'hybrid',
                `model_used` VARCHAR(160) NULL,
                `model_invocation_status` VARCHAR(48) NOT NULL DEFAULT 'grounded_synthesis',
                `detected_language` VARCHAR(24) NOT NULL DEFAULT 'en',
                `response_language` VARCHAR(24) NOT NULL DEFAULT 'en',
                `intent_key` VARCHAR(64) NULL,
                `verified_facts_json` JSON NULL,
                `missing_data_gaps_json` JSON NULL,
                `recommended_actions_json` JSON NULL,
                `citations_json` JSON NULL,
                `tool_trace_json` JSON NULL,
                `action_preview_json` JSON NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `seq_no` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcm_seq` (`seq_no`),
                KEY `idx_hcm_thread_time` (`thread_id`, `created_at`),
                KEY `idx_hcm_thread_order` (`thread_id`, `created_at`, `seq_no`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_executive_briefs' => "CREATE TABLE IF NOT EXISTS `hacos_executive_briefs` (
                `id` VARCHAR(36) NOT NULL,
                `brief_code` VARCHAR(64) NOT NULL,
                `period_type` ENUM('daily', 'weekly', 'monthly', 'ad_hoc') NOT NULL DEFAULT 'daily',
                `period_label` VARCHAR(64) NOT NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `department_scope` VARCHAR(24) NOT NULL DEFAULT '*',
                `generated_by_user_id` VARCHAR(36) NOT NULL,
                `executive_summary` LONGTEXT NOT NULL,
                `verified_facts_json` JSON NULL,
                `missing_reports_json` JSON NULL,
                `active_alerts_snapshot_json` JSON NULL,
                `recommended_actions_json` JSON NULL,
                `citations_json` JSON NULL,
                `model_used` VARCHAR(160) NULL,
                `status` ENUM('draft', 'published', 'generated', 'reviewed', 'archived') NOT NULL DEFAULT 'published',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_heb_brief_code` (`brief_code`),
                KEY `idx_heb_period` (`period_type`, `period_label`, `country_code`),
                KEY `idx_heb_created` (`created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_department_tasks' => "CREATE TABLE IF NOT EXISTS `hacos_department_tasks` (
                `id` VARCHAR(36) NOT NULL,
                `task_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(200) NOT NULL,
                `description` TEXT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `priority` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `status` ENUM('open', 'in_progress', 'blocked', 'awaiting_approval', 'escalated', 'completed', 'cancelled') NOT NULL DEFAULT 'open',
                `assigned_to_user_id` VARCHAR(36) NULL,
                `assigned_ai_employee_id` VARCHAR(36) NULL,
                `due_at` DATETIME NULL,
                `approval_id` VARCHAR(36) NULL,
                `escalation_reason` VARCHAR(500) NULL,
                `resolution_notes` TEXT NULL,
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `completed_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdt_task_code` (`task_code`),
                KEY `idx_hdt_dept_status` (`department_code`, `country_code`, `status`, `priority`),
                KEY `idx_hdt_due` (`status`, `due_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_department_reports' => "CREATE TABLE IF NOT EXISTS `hacos_department_reports` (
                `id` VARCHAR(36) NOT NULL,
                `report_code` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `period_type` ENUM('daily', 'weekly', 'monthly') NOT NULL DEFAULT 'daily',
                `period_label` VARCHAR(64) NOT NULL,
                `summary` TEXT NOT NULL,
                `kpi_highlights_json` JSON NULL,
                `blockers_json` JSON NULL,
                `risk_status` ENUM('green', 'amber', 'red') NOT NULL DEFAULT 'green',
                `submitted_by_user_id` VARCHAR(36) NOT NULL,
                `submitted_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdr_report_code` (`report_code`),
                KEY `idx_hdr_dept_period` (`department_code`, `period_type`, `period_label`, `country_code`),
                KEY `idx_hdr_submitted` (`submitted_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_executive_decisions' => "CREATE TABLE IF NOT EXISTS `hacos_executive_decisions` (
                `id` VARCHAR(36) NOT NULL,
                `decision_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(200) NOT NULL,
                `decision_summary` TEXT NOT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `status` ENUM('proposed', 'awaiting_approval', 'approved', 'rejected', 'executed') NOT NULL DEFAULT 'proposed',
                `approval_id` VARCHAR(36) NULL,
                `payload_snapshot_json` JSON NULL,
                `decided_by_user_id` VARCHAR(36) NULL,
                `decided_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hed_decision_code` (`decision_code`),
                KEY `idx_hed_dept_status` (`department_code`, `status`, `risk_level`),
                KEY `idx_hed_approval` (`approval_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_executive_alerts' => "CREATE TABLE IF NOT EXISTS `hacos_executive_alerts` (
                `id` VARCHAR(36) NOT NULL,
                `alert_code` VARCHAR(64) NOT NULL,
                `source_module` VARCHAR(64) NOT NULL DEFAULT 'command_centre',
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `severity` ENUM('info', 'warning', 'high', 'critical') NOT NULL DEFAULT 'warning',
                `title` VARCHAR(200) NOT NULL,
                `details` TEXT NULL,
                `status` ENUM('open', 'acknowledged', 'resolved') NOT NULL DEFAULT 'open',
                `acknowledged_by_user_id` VARCHAR(36) NULL,
                `acknowledged_at` DATETIME NULL,
                `resolved_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hea_alert_code` (`alert_code`),
                KEY `idx_hea_status_sev` (`status`, `severity`, `department_code`),
                KEY `idx_hea_created` (`created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosPhaseICommandCentreSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    public static function syncHacosPhaseJTasksProjectsSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseJTasksProjectsSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }
        $ddlRes = self::applyHacosDdlMap($db, [
            'hacos_projects' => "CREATE TABLE IF NOT EXISTS `hacos_projects` (
                `id` VARCHAR(36) NOT NULL,
                `project_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(200) NOT NULL,
                `objective` TEXT NULL,
                `scope` TEXT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `priority` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `status` ENUM('draft', 'active', 'blocked', 'completed', 'cancelled', 'archived') NOT NULL DEFAULT 'active',
                `owner_user_id` VARCHAR(36) NULL,
                `target_date` DATETIME NULL,
                `budget_usd` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
                `resource_allocation` VARCHAR(500) NULL,
                `progress_pct` TINYINT UNSIGNED NOT NULL DEFAULT 0,
                `closure_approval_id` VARCHAR(36) NULL,
                `closed_by_user_id` VARCHAR(36) NULL,
                `closure_notes` TEXT NULL,
                `completed_at` DATETIME NULL,
                `archived_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `updated_by_user_id` VARCHAR(36) NULL,
                `idempotency_key` VARCHAR(128) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hp_project_code` (`project_code`),
                UNIQUE KEY `uq_hp_idem_key` (`idempotency_key`),
                KEY `idx_hp_dept_status` (`department_code`, `country_code`, `status`),
                KEY `idx_hp_owner` (`owner_user_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_project_milestones' => "CREATE TABLE IF NOT EXISTS `hacos_project_milestones` (
                `id` VARCHAR(36) NOT NULL,
                `project_id` VARCHAR(36) NOT NULL,
                `title` VARCHAR(200) NOT NULL,
                `description` TEXT NULL,
                `deliverable_notes` TEXT NULL,
                `due_date` DATETIME NULL,
                `status` ENUM('pending', 'in_progress', 'completed', 'cancelled') NOT NULL DEFAULT 'pending',
                `display_order` INT UNSIGNED NOT NULL DEFAULT 0,
                `completed_by_user_id` VARCHAR(36) NULL,
                `completed_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hpm_project_status` (`project_id`, `status`, `display_order`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_project_dependencies' => "CREATE TABLE IF NOT EXISTS `hacos_project_dependencies` (
                `id` VARCHAR(36) NOT NULL,
                `project_id` VARCHAR(36) NOT NULL,
                `depends_on_project_id` VARCHAR(36) NOT NULL,
                `dependency_type` ENUM('finish_to_start', 'approval_gate') NOT NULL DEFAULT 'finish_to_start',
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpd_edge` (`project_id`, `depends_on_project_id`),
                KEY `idx_hpd_upstream` (`depends_on_project_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_project_tasks' => "CREATE TABLE IF NOT EXISTS `hacos_project_tasks` (
                `id` VARCHAR(36) NOT NULL,
                `project_id` VARCHAR(36) NULL,
                `milestone_id` VARCHAR(36) NULL,
                `task_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(200) NOT NULL,
                `description` TEXT NULL,
                `acceptance_criteria` TEXT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `priority` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `status` ENUM('draft', 'queued', 'blocked', 'assigned', 'in_progress', 'awaiting_approval', 'completed_pending_verify', 'revision_requested', 'verified', 'rejected', 'failed', 'cancelled', 'archived') NOT NULL DEFAULT 'draft',
                `assignee_type` ENUM('unassigned', 'human', 'ai_employee') NOT NULL DEFAULT 'unassigned',
                `assignee_user_id` VARCHAR(36) NULL,
                `assignee_ai_employee_id` VARCHAR(36) NULL,
                `requires_approval` TINYINT(1) NOT NULL DEFAULT 0,
                `approval_id` VARCHAR(36) NULL,
                `deliverable_summary` TEXT NULL,
                `evidence_summary` TEXT NULL,
                `verification_notes` TEXT NULL,
                `verification_evidence_json` JSON NULL,
                `rejection_reason` TEXT NULL,
                `revision_count` INT UNSIGNED NOT NULL DEFAULT 0,
                `verified_by_user_id` VARCHAR(36) NULL,
                `verified_at` DATETIME NULL,
                `due_at` DATETIME NULL,
                `started_at` DATETIME NULL,
                `completed_at` DATETIME NULL,
                `archived_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `updated_by_user_id` VARCHAR(36) NULL,
                `idempotency_key` VARCHAR(128) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpt_task_code` (`task_code`),
                UNIQUE KEY `uq_hpt_idem_key` (`idempotency_key`),
                KEY `idx_hpt_project_status` (`project_id`, `status`, `priority`),
                KEY `idx_hpt_milestone` (`milestone_id`),
                KEY `idx_hpt_dept_status` (`department_code`, `country_code`, `status`),
                KEY `idx_hpt_assignee` (`assignee_type`, `assignee_user_id`, `assignee_ai_employee_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_task_dependencies' => "CREATE TABLE IF NOT EXISTS `hacos_task_dependencies` (
                `id` VARCHAR(36) NOT NULL,
                `task_id` VARCHAR(36) NOT NULL,
                `depends_on_task_id` VARCHAR(36) NOT NULL,
                `dependency_type` ENUM('finish_to_start', 'approval_gate') NOT NULL DEFAULT 'finish_to_start',
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_htd_edge` (`task_id`, `depends_on_task_id`),
                KEY `idx_htd_upstream` (`depends_on_task_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_task_comments' => "CREATE TABLE IF NOT EXISTS `hacos_task_comments` (
                `id` VARCHAR(36) NOT NULL,
                `task_id` VARCHAR(36) NOT NULL,
                `author_type` ENUM('human', 'ai_employee', 'system') NOT NULL DEFAULT 'human',
                `author_user_id` VARCHAR(36) NULL,
                `author_ai_employee_id` VARCHAR(36) NULL,
                `comment_text` TEXT NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_htc_task_time` (`task_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_task_attachments' => "CREATE TABLE IF NOT EXISTS `hacos_task_attachments` (
                `id` VARCHAR(36) NOT NULL,
                `task_id` VARCHAR(36) NOT NULL,
                `file_name` VARCHAR(255) NOT NULL,
                `artifact_type` VARCHAR(64) NOT NULL DEFAULT 'report',
                `storage_ref` VARCHAR(500) NOT NULL,
                `sha256_checksum` VARCHAR(64) NULL,
                `uploaded_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hta_task` (`task_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_task_execution_runs' => "CREATE TABLE IF NOT EXISTS `hacos_task_execution_runs` (
                `id` VARCHAR(36) NOT NULL,
                `task_id` VARCHAR(36) NOT NULL,
                `ai_employee_id` VARCHAR(36) NULL,
                `provider_id` VARCHAR(36) NULL,
                `model_id` VARCHAR(36) NULL,
                `model_name` VARCHAR(160) NULL,
                `request_id` VARCHAR(80) NULL,
                `idempotency_key` VARCHAR(128) NULL,
                `prompt_summary` TEXT NULL,
                `output_summary` LONGTEXT NULL,
                `citations_json` JSON NULL,
                `input_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                `output_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                `tokens_used` INT UNSIGNED NOT NULL DEFAULT 0,
                `estimated_cost_usd` DECIMAL(12, 6) NOT NULL DEFAULT 0.000000,
                `actual_cost_usd` DECIMAL(12, 6) NULL,
                `cost_basis` VARCHAR(32) NOT NULL DEFAULT 'estimated',
                `latency_ms` INT UNSIGNED NOT NULL DEFAULT 0,
                `status` ENUM('queued', 'running', 'completed', 'failed', 'blocked') NOT NULL DEFAULT 'completed',
                `error_code` VARCHAR(80) NULL,
                `error_message` VARCHAR(500) NULL,
                `triggered_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hter_idem_key` (`idempotency_key`),
                KEY `idx_hter_task_time` (`task_id`, `created_at`),
                KEY `idx_hter_req` (`request_id`),
                KEY `idx_hter_ai_emp` (`ai_employee_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ]);

        $applied = $ddlRes['applied'];
        $errors = $ddlRes['errors'];

        // Additive column guards for existing live Phase J installations
        $addCols = [
            ['hacos_projects', 'scope', 'TEXT NULL AFTER `objective`'],
            ['hacos_projects', 'budget_usd', 'DECIMAL(12, 2) NOT NULL DEFAULT 0.00 AFTER `target_date`'],
            ['hacos_projects', 'resource_allocation', 'VARCHAR(500) NULL AFTER `budget_usd`'],
            ['hacos_projects', 'progress_pct', 'TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `resource_allocation`'],
            ['hacos_projects', 'closure_approval_id', 'VARCHAR(36) NULL AFTER `progress_pct`'],
            ['hacos_projects', 'closed_by_user_id', 'VARCHAR(36) NULL AFTER `closure_approval_id`'],
            ['hacos_projects', 'closure_notes', 'TEXT NULL AFTER `closed_by_user_id`'],
            ['hacos_projects', 'completed_at', 'DATETIME NULL AFTER `closure_notes`'],
            ['hacos_projects', 'archived_at', 'DATETIME NULL AFTER `completed_at`'],
            ['hacos_projects', 'updated_by_user_id', 'VARCHAR(36) NULL AFTER `created_by_user_id`'],
            ['hacos_projects', 'idempotency_key', 'VARCHAR(128) NULL AFTER `updated_by_user_id`'],
            ['hacos_project_tasks', 'milestone_id', 'VARCHAR(36) NULL AFTER `project_id`'],
            ['hacos_project_tasks', 'acceptance_criteria', 'TEXT NULL AFTER `description`'],
            ['hacos_project_tasks', 'evidence_summary', 'TEXT NULL AFTER `deliverable_summary`'],
            ['hacos_project_tasks', 'verification_evidence_json', 'JSON NULL AFTER `verification_notes`'],
            ['hacos_project_tasks', 'rejection_reason', 'TEXT NULL AFTER `verification_evidence_json`'],
            ['hacos_project_tasks', 'revision_count', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER `rejection_reason`'],
            ['hacos_project_tasks', 'started_at', 'DATETIME NULL AFTER `due_at`'],
            ['hacos_project_tasks', 'completed_at', 'DATETIME NULL AFTER `started_at`'],
            ['hacos_project_tasks', 'archived_at', 'DATETIME NULL AFTER `completed_at`'],
            ['hacos_project_tasks', 'updated_by_user_id', 'VARCHAR(36) NULL AFTER `created_by_user_id`'],
            ['hacos_project_tasks', 'idempotency_key', 'VARCHAR(128) NULL AFTER `updated_by_user_id`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $applied[] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }

        // Ensure status ENUM supports revision_requested and rejected on older installations
        try {
            $colMeta = $db->fetchOne(
                'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_project_tasks" AND COLUMN_NAME = "status" LIMIT 1'
            );
            $colType = (string)($colMeta['COLUMN_TYPE'] ?? '');
            if ($colType !== '' && (!str_contains($colType, 'revision_requested') || !str_contains($colType, 'rejected'))) {
                $db->execute(
                    "ALTER TABLE `hacos_project_tasks` MODIFY COLUMN `status` ENUM(
                        'draft','queued','blocked','assigned','in_progress','awaiting_approval',
                        'completed_pending_verify','revision_requested','verified','rejected',
                        'failed','cancelled','archived'
                    ) NOT NULL DEFAULT 'draft'"
                );
                $applied[] = 'enum:hacos_project_tasks.status';
            }
        } catch (Throwable $e) {
            $errors[] = 'enum:hacos_project_tasks.status => ' . $e->getMessage();
        }

        $addIdx = [
            ['hacos_projects', 'uq_hp_idem_key', 'ADD UNIQUE KEY `uq_hp_idem_key` (`idempotency_key`)'],
            ['hacos_project_tasks', 'uq_hpt_idem_key', 'ADD UNIQUE KEY `uq_hpt_idem_key` (`idempotency_key`)'],
            ['hacos_project_tasks', 'idx_hpt_milestone', 'ADD KEY `idx_hpt_milestone` (`milestone_id`)'],
        ];
        foreach ($addIdx as [$tbl, $idxName, $sql]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
                    [$tbl, $idxName]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` {$sql}");
                    $applied[] = "idx:{$tbl}.{$idxName}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:{$tbl}.{$idxName} => " . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosPhaseJTasksProjectsSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    public static function syncHacosPhaseKWorkflowsSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseKWorkflowsSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }
        $res = self::applyHacosDdlMap($db, [
            'hacos_position_templates' => "CREATE TABLE IF NOT EXISTS `hacos_position_templates` (
                `id` VARCHAR(36) NOT NULL,
                `template_code` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `title` VARCHAR(160) NOT NULL,
                `actor_class` ENUM('human', 'ai_employee', 'hybrid') NOT NULL DEFAULT 'human',
                `hierarchy_level` TINYINT UNSIGNED NOT NULL DEFAULT 3,
                `reports_to_template_code` VARCHAR(64) NULL,
                `default_permissions_json` JSON NULL,
                `responsibilities_json` JSON NULL,
                `restrictions_json` JSON NULL,
                `is_active` TINYINT(1) NOT NULL DEFAULT 1,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hptpl_code` (`template_code`),
                KEY `idx_hptpl_dept` (`department_code`, `hierarchy_level`, `is_active`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_department_workflows' => "CREATE TABLE IF NOT EXISTS `hacos_department_workflows` (
                `id` VARCHAR(36) NOT NULL,
                `workflow_code` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `name` VARCHAR(160) NOT NULL,
                `description` TEXT NULL,
                `trigger_type` ENUM('manual', 'ticket_event', 'discrepancy_event', 'scheduled_review', 'project_milestone') NOT NULL DEFAULT 'manual',
                `sla_hours` INT NOT NULL DEFAULT 24,
                `status` ENUM('draft', 'active', 'paused', 'archived') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdw_code` (`workflow_code`),
                KEY `idx_hdw_dept_status` (`department_code`, `country_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_department_workflow_steps' => "CREATE TABLE IF NOT EXISTS `hacos_department_workflow_steps` (
                `id` VARCHAR(36) NOT NULL,
                `workflow_id` VARCHAR(36) NOT NULL,
                `step_order` INT NOT NULL DEFAULT 1,
                `step_title` VARCHAR(160) NOT NULL,
                `owner_template_code` VARCHAR(64) NULL,
                `actor_type` ENUM('human', 'ai_employee', 'human_approval') NOT NULL DEFAULT 'human',
                `requires_approval` TINYINT(1) NOT NULL DEFAULT 0,
                `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 2,
                `instructions` TEXT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdws_order` (`workflow_id`, `step_order`),
                KEY `idx_hdws_workflow` (`workflow_id`, `step_order`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_department_workflow_runs' => "CREATE TABLE IF NOT EXISTS `hacos_department_workflow_runs` (
                `id` VARCHAR(36) NOT NULL,
                `run_code` VARCHAR(64) NOT NULL,
                `workflow_id` VARCHAR(36) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `current_step_order` INT NOT NULL DEFAULT 1,
                `status` ENUM('running', 'awaiting_approval', 'completed', 'failed', 'cancelled') NOT NULL DEFAULT 'running',
                `approval_id` VARCHAR(36) NULL,
                `context_payload_json` JSON NULL,
                `started_by_user_id` VARCHAR(36) NOT NULL,
                `completed_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdwr_code` (`run_code`),
                KEY `idx_hdwr_dept_status` (`department_code`, `status`),
                KEY `idx_hdwr_workflow` (`workflow_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_department_workflow_run_steps' => "CREATE TABLE IF NOT EXISTS `hacos_department_workflow_run_steps` (
                `id` VARCHAR(36) NOT NULL,
                `run_id` VARCHAR(36) NOT NULL,
                `workflow_id` VARCHAR(36) NOT NULL,
                `step_order` INT NOT NULL,
                `step_title` VARCHAR(160) NOT NULL,
                `owner_template_code` VARCHAR(64) NULL,
                `actor_type` ENUM('human', 'ai_employee', 'human_approval') NOT NULL DEFAULT 'human',
                `requires_approval` TINYINT(1) NOT NULL DEFAULT 0,
                `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 2,
                `depends_on_step_order` INT NULL,
                `retry_limit` TINYINT UNSIGNED NOT NULL DEFAULT 2,
                `attempt_count` TINYINT UNSIGNED NOT NULL DEFAULT 0,
                `sla_hours` INT NULL,
                `status` ENUM('pending', 'running', 'awaiting_approval', 'completed', 'failed', 'skipped', 'cancelled') NOT NULL DEFAULT 'pending',
                `linked_task_id` VARCHAR(36) NULL,
                `approval_id` VARCHAR(36) NULL,
                `input_json` JSON NULL,
                `output_summary` TEXT NULL,
                `error_message` TEXT NULL,
                `started_at` DATETIME NULL,
                `completed_at` DATETIME NULL,
                `completed_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdwrs_run_step` (`run_id`, `step_order`),
                KEY `idx_hdwrs_run_status` (`run_id`, `status`),
                KEY `idx_hdwrs_workflow` (`workflow_id`),
                KEY `idx_hdwrs_task` (`linked_task_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ]);
        // Additive column guards for existing live Phase K installations
        $addCols = [
            ['hacos_position_templates', 'qualifications_json', 'JSON NULL AFTER `restrictions_json`'],
            ['hacos_positions', 'template_code', 'VARCHAR(64) NULL AFTER `position_code`'],
            ['hacos_department_workflows', 'objective', 'TEXT NULL AFTER `description`'],
            ['hacos_department_workflows', 'version', 'INT UNSIGNED NOT NULL DEFAULT 1 AFTER `sla_hours`'],
            ['hacos_department_workflows', 'parent_workflow_id', 'VARCHAR(36) NULL AFTER `version`'],
            ['hacos_department_workflows', 'is_latest_version', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER `parent_workflow_id`'],
            ['hacos_department_workflows', 'updated_by_user_id', 'VARCHAR(36) NULL AFTER `created_by_user_id`'],
            ['hacos_department_workflows', 'archived_at', 'DATETIME NULL AFTER `updated_by_user_id`'],
            ['hacos_department_workflow_steps', 'description', 'TEXT NULL AFTER `step_title`'],
            ['hacos_department_workflow_steps', 'expected_inputs_json', 'JSON NULL AFTER `instructions`'],
            ['hacos_department_workflow_steps', 'expected_outputs_json', 'JSON NULL AFTER `expected_inputs_json`'],
            ['hacos_department_workflow_steps', 'sla_hours', 'INT NULL AFTER `expected_outputs_json`'],
            ['hacos_department_workflow_steps', 'depends_on_step_order', 'INT NULL AFTER `sla_hours`'],
            ['hacos_department_workflow_steps', 'retry_limit', 'TINYINT UNSIGNED NOT NULL DEFAULT 2 AFTER `depends_on_step_order`'],
            ['hacos_department_workflow_runs', 'linked_task_id', 'VARCHAR(36) NULL AFTER `approval_id`'],
            ['hacos_department_workflow_runs', 'outcome_summary', 'TEXT NULL AFTER `context_payload_json`'],
            ['hacos_department_workflow_runs', 'failure_reason', 'TEXT NULL AFTER `outcome_summary`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $res['applied'][] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $res['errors'][] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }
        try {
            $idx = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_positions" AND INDEX_NAME = "idx_hp_template_status"'
            );
            if ((int)($idx['cnt'] ?? 0) === 0) {
                $db->execute('ALTER TABLE `hacos_positions` ADD KEY `idx_hp_template_status` (`template_code`, `country_code`, `status`)');
                $res['applied'][] = 'idx:hacos_positions.idx_hp_template_status';
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'idx:hacos_positions.idx_hp_template_status => ' . $e->getMessage();
        }
        try {
            $sqlPath = __DIR__ . '/../database/migrations/2026_12_hacos_phase_k_departments_workflows_upgrade.sql';
            if (is_file($sqlPath)) {
                $cnt = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_position_templates');
                if ((int)($cnt['cnt'] ?? 0) < 40) {
                    $raw = (string)file_get_contents($sqlPath);
                    $pos = stripos($raw, 'INSERT IGNORE INTO `hacos_position_templates`');
                    if ($pos !== false) {
                        $db->execute(substr($raw, $pos));
                        $res['applied'][] = 'seed:hacos_position_templates_40';
                    }
                }
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'seed:hacos_position_templates_40 => ' . $e->getMessage();
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseKWorkflowsSchema');
        }
        return $res;
    }

    public static function syncHacosPhaseLIntegrationsSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseLIntegrationsSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }
        $res = self::applyHacosDdlMap($db, [
            'hacos_business_integration_adapters' => "CREATE TABLE IF NOT EXISTS `hacos_business_integration_adapters` (
                `id` VARCHAR(36) NOT NULL,
                `adapter_key` VARCHAR(64) NOT NULL,
                `domain_name` VARCHAR(120) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `source_table` VARCHAR(80) NOT NULL,
                `read_only` TINYINT(1) NOT NULL DEFAULT 1,
                `pii_masking_enabled` TINYINT(1) NOT NULL DEFAULT 1,
                `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
                `last_synced_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hbia_key` (`adapter_key`),
                KEY `idx_hbia_dept` (`department_code`, `is_enabled`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_business_integration_snapshots' => "CREATE TABLE IF NOT EXISTS `hacos_business_integration_snapshots` (
                `id` VARCHAR(36) NOT NULL,
                `adapter_key` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `summary_metrics_json` JSON NOT NULL,
                `masked_sample_json` JSON NULL,
                `captured_by_user_id` VARCHAR(36) NOT NULL,
                `captured_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hbis_adapter_time` (`adapter_key`, `captured_at`),
                KEY `idx_hbis_dept` (`department_code`, `captured_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_business_action_proposals' => "CREATE TABLE IF NOT EXISTS `hacos_business_action_proposals` (
                `id` VARCHAR(36) NOT NULL,
                `proposal_code` VARCHAR(64) NOT NULL,
                `adapter_key` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `action_type` VARCHAR(80) NOT NULL,
                `target_ref` VARCHAR(120) NULL,
                `rationale` TEXT NOT NULL,
                `proposed_payload_json` JSON NULL,
                `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 3,
                `approval_id` VARCHAR(36) NULL,
                `status` ENUM('awaiting_approval', 'approved', 'rejected', 'executed', 'cancelled') NOT NULL DEFAULT 'awaiting_approval',
                `proposed_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hbap_code` (`proposal_code`),
                KEY `idx_hbap_dept_status` (`department_code`, `status`),
                KEY `idx_hbap_approval` (`approval_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ]);
        try {
            $sqlPath = __DIR__ . '/../database/migrations/2026_12_hacos_phase_l_business_integrations_upgrade.sql';
            if (is_file($sqlPath)) {
                $cnt = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_business_integration_adapters');
                if ((int)($cnt['cnt'] ?? 0) < 8) {
                    $raw = (string)file_get_contents($sqlPath);
                    $pos = stripos($raw, 'INSERT IGNORE INTO `hacos_business_integration_adapters`');
                    if ($pos !== false) {
                        $db->execute(substr($raw, $pos));
                        $res['applied'][] = 'seed:hacos_business_integration_adapters_8';
                    }
                }
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'seed:hacos_business_integration_adapters_8 => ' . $e->getMessage();
        }
        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseLIntegrationsSchema');
        }
        return $res;
    }

    public static function syncHacosPhaseMCustomerServiceSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseMCustomerServiceSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }
        $res = self::applyHacosDdlMap($db, [
            'hacos_cs_ticket_analyses' => "CREATE TABLE IF NOT EXISTS `hacos_cs_ticket_analyses` (
                `id` VARCHAR(36) NOT NULL,
                `ticket_id` VARCHAR(64) NOT NULL,
                `ticket_reference` VARCHAR(64) NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'CS',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `intent_category` VARCHAR(80) NOT NULL,
                `sentiment` ENUM('calm', 'concerned', 'frustrated', 'urgent') NOT NULL DEFAULT 'concerned',
                `sla_risk` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `masked_customer_label` VARCHAR(120) NOT NULL,
                `grounded_summary` TEXT NOT NULL,
                `citations_json` JSON NULL,
                `analyzed_by_user_id` VARCHAR(36) NULL,
                `analyzed_by_ai_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hcta_ticket` (`ticket_id`, `created_at`),
                KEY `idx_hcta_risk` (`sla_risk`, `department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_cs_reply_drafts' => "CREATE TABLE IF NOT EXISTS `hacos_cs_reply_drafts` (
                `id` VARCHAR(36) NOT NULL,
                `draft_code` VARCHAR(64) NOT NULL,
                `ticket_id` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'CS',
                `draft_text` LONGTEXT NOT NULL,
                `citations_json` JSON NULL,
                `requires_human_review` TINYINT(1) NOT NULL DEFAULT 1,
                `status` ENUM('pending_approval', 'approved_sent', 'rejected', 'superseded') NOT NULL DEFAULT 'pending_approval',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_by_ai_id` VARCHAR(36) NULL,
                `reviewed_by_user_id` VARCHAR(36) NULL,
                `review_notes` VARCHAR(500) NULL,
                `reviewed_at` DATETIME NULL,
                `dispatched_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcrd_code` (`draft_code`),
                KEY `idx_hcrd_ticket_status` (`ticket_id`, `status`),
                KEY `idx_hcrd_status` (`status`, `department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_cs_escalations' => "CREATE TABLE IF NOT EXISTS `hacos_cs_escalations` (
                `id` VARCHAR(36) NOT NULL,
                `escalation_code` VARCHAR(64) NOT NULL,
                `ticket_id` VARCHAR(64) NOT NULL,
                `from_department_code` VARCHAR(24) NOT NULL DEFAULT 'CS',
                `target_department_code` VARCHAR(24) NOT NULL,
                `severity` ENUM('medium', 'high', 'critical') NOT NULL DEFAULT 'high',
                `reason` TEXT NOT NULL,
                `linked_alert_id` VARCHAR(36) NULL,
                `linked_task_id` VARCHAR(36) NULL,
                `status` ENUM('open', 'acknowledged', 'resolved') NOT NULL DEFAULT 'open',
                `escalated_by_user_id` VARCHAR(36) NOT NULL,
                `resolved_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcse_code` (`escalation_code`),
                KEY `idx_hcse_target_status` (`target_department_code`, `status`, `severity`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ]);
        $addCols = [
            ['hacos_cs_ticket_analyses', 'priority_recommendation', "VARCHAR(24) NOT NULL DEFAULT 'medium' AFTER `sla_risk`"],
            ['hacos_cs_ticket_analyses', 'recommended_department', "VARCHAR(24) NOT NULL DEFAULT 'CS' AFTER `priority_recommendation`"],
            ['hacos_cs_ticket_analyses', 'suggested_next_action', 'VARCHAR(500) NULL AFTER `recommended_department`'],
            ['hacos_cs_ticket_analyses', 'confidence_score', 'DECIMAL(4,2) NOT NULL DEFAULT 0.70 AFTER `suggested_next_action`'],
            ['hacos_cs_ticket_analyses', 'uncertainty_note', 'VARCHAR(400) NULL AFTER `confidence_score`'],
            ['hacos_cs_reply_drafts', 'delivery_status', "ENUM('pending_approval','pending_dispatch','sent','dispatch_failed','rejected') NOT NULL DEFAULT 'pending_approval' AFTER `status`"],
            ['hacos_cs_reply_drafts', 'delivery_error', 'VARCHAR(500) NULL AFTER `delivery_status`'],
            ['hacos_cs_reply_drafts', 'dispatch_attempts', 'TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `delivery_error`'],
            ['hacos_cs_reply_drafts', 'model_id', 'VARCHAR(64) NULL AFTER `citations_json`'],
            ['hacos_cs_reply_drafts', 'model_name', 'VARCHAR(160) NULL AFTER `model_id`'],
            ['hacos_cs_reply_drafts', 'request_id', 'VARCHAR(80) NULL AFTER `model_name`'],
            ['hacos_cs_reply_drafts', 'generation_mode', "VARCHAR(40) NOT NULL DEFAULT 'grounded_template' AFTER `request_id`"],
            ['hacos_cs_reply_drafts', 'estimated_cost_usd', 'DECIMAL(12,6) NOT NULL DEFAULT 0.000000 AFTER `generation_mode`'],
            ['hacos_cs_escalations', 'assigned_to_user_id', 'VARCHAR(36) NULL AFTER `linked_task_id`'],
            ['hacos_cs_escalations', 'evidence_summary', 'TEXT NULL AFTER `reason`'],
            ['hacos_cs_escalations', 'sla_due_at', 'DATETIME NULL AFTER `evidence_summary`'],
            ['hacos_cs_escalations', 'resolution_notes', 'TEXT NULL AFTER `sla_due_at`'],
            ['hacos_cs_escalations', 'resolved_by_user_id', 'VARCHAR(36) NULL AFTER `escalated_by_user_id`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $res['applied'][] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $res['errors'][] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }
        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseMCustomerServiceSchema');
        }
        return $res;
    }

    public static function syncHacosPhaseNFinanceReconSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseNFinanceReconSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }
        $res = self::applyHacosDdlMap($db, [
            'hacos_finance_discrepancies' => "CREATE TABLE IF NOT EXISTS `hacos_finance_discrepancies` (
                `id` VARCHAR(36) NOT NULL,
                `discrepancy_code` VARCHAR(64) NOT NULL,
                `source_check` VARCHAR(80) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'FIN',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `severity` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'high',
                `classification` VARCHAR(64) NOT NULL DEFAULT 'unresolved',
                `amount_ngn` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                `description` TEXT NOT NULL,
                `reference_entity` VARCHAR(120) NULL,
                `status` ENUM('open', 'investigating', 'proposal_submitted', 'resolved', 'dismissed') NOT NULL DEFAULT 'open',
                `linked_task_id` VARCHAR(36) NULL,
                `detected_by_user_id` VARCHAR(36) NULL,
                `resolved_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hfd_code` (`discrepancy_code`),
                KEY `idx_hfd_status_sev` (`status`, `severity`, `department_code`),
                KEY `idx_hfd_task` (`linked_task_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_finance_correction_proposals' => "CREATE TABLE IF NOT EXISTS `hacos_finance_correction_proposals` (
                `id` VARCHAR(36) NOT NULL,
                `proposal_code` VARCHAR(64) NOT NULL,
                `discrepancy_id` VARCHAR(36) NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'FIN',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `adjustment_type` VARCHAR(64) NOT NULL,
                `account_code` VARCHAR(64) NOT NULL,
                `amount_ngn` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
                `rationale` TEXT NOT NULL,
                `payload_snapshot_json` JSON NULL,
                `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 3,
                `approval_id` VARCHAR(36) NULL,
                `accounting_adjustment_id` VARCHAR(36) NULL,
                `status` ENUM('awaiting_approval', 'approved', 'rejected', 'executed') NOT NULL DEFAULT 'awaiting_approval',
                `proposed_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hfcp_code` (`proposal_code`),
                KEY `idx_hfcp_status` (`status`, `department_code`),
                KEY `idx_hfcp_approval` (`approval_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_finance_audit_briefs' => "CREATE TABLE IF NOT EXISTS `hacos_finance_audit_briefs` (
                `id` VARCHAR(36) NOT NULL,
                `brief_code` VARCHAR(64) NOT NULL,
                `period_label` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'FIN',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `summary_text` LONGTEXT NOT NULL,
                `metrics_snapshot_json` JSON NOT NULL,
                `discrepancy_count` INT NOT NULL DEFAULT 0,
                `ai_budget_usd_used` DECIMAL(12, 4) NOT NULL DEFAULT 0.0000,
                `generated_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hfab_code` (`brief_code`),
                KEY `idx_hfab_period` (`period_label`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_finance_recon_runs' => "CREATE TABLE IF NOT EXISTS `hacos_finance_recon_runs` (
                `id` VARCHAR(36) NOT NULL,
                `run_code` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'FIN',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `currency` CHAR(3) NOT NULL DEFAULT 'NGN',
                `non_destructive` TINYINT(1) NOT NULL DEFAULT 1,
                `accounts_scanned` INT NOT NULL DEFAULT 0,
                `discrepancy_count` INT NOT NULL DEFAULT 0,
                `new_discrepancy_count` INT NOT NULL DEFAULT 0,
                `updated_discrepancy_count` INT NOT NULL DEFAULT 0,
                `customer_wallet_liability_ngn` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                `total_wallet_balance_ngn` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
                `integrity_passed_count` INT NOT NULL DEFAULT 0,
                `integrity_total_count` INT NOT NULL DEFAULT 0,
                `suite_overview_json` JSON NULL,
                `run_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hfrr_code` (`run_code`),
                KEY `idx_hfrr_created` (`created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ]);
        $addCols = [
            ['hacos_finance_discrepancies', 'currency', "CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`"],
            ['hacos_finance_discrepancies', 'recon_run_id', 'VARCHAR(36) NULL AFTER `currency`'],
            ['hacos_finance_discrepancies', 'metadata_json', 'JSON NULL AFTER `reference_entity`'],
            ['hacos_finance_correction_proposals', 'currency', "CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`"],
            ['hacos_finance_correction_proposals', 'payload_sha256', 'CHAR(64) NULL AFTER `payload_snapshot_json`'],
            ['hacos_finance_correction_proposals', 'decided_by_user_id', 'VARCHAR(36) NULL AFTER `proposed_by_user_id`'],
            ['hacos_finance_correction_proposals', 'decided_at', 'DATETIME NULL AFTER `decided_by_user_id`'],
            ['hacos_finance_correction_proposals', 'decision_note', 'VARCHAR(500) NULL AFTER `decided_at`'],
            ['hacos_finance_audit_briefs', 'currency', "CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`"],
            ['hacos_finance_audit_briefs', 'recon_run_id', 'VARCHAR(36) NULL AFTER `currency`'],
            ['hacos_finance_audit_briefs', 'brief_sha256', 'CHAR(64) NULL AFTER `metrics_snapshot_json`'],
            ['hacos_finance_audit_briefs', 'customer_wallet_liability_ngn', 'DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `discrepancy_count`'],
            ['hacos_finance_audit_briefs', 'total_wallet_balance_ngn', 'DECIMAL(15,2) NOT NULL DEFAULT 0.00 AFTER `customer_wallet_liability_ngn`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $res['applied'][] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $res['errors'][] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }
        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseNFinanceReconSchema');
        }
        return $res;
    }

    /**
     * HACOS Phase O — Software Development Department (12 Engineering Roles, Repositories,
     * Controlled 10-Stage Change Requests, Code/Security Reviews & 10-Category Test Runs).
     */
    public static function syncHacosPhaseODevDeptSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseODevDeptSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $res = self::applyHacosDdlMap($db, [
            'hacos_dev_roles' => "CREATE TABLE IF NOT EXISTS `hacos_dev_roles` (
                `id` VARCHAR(36) NOT NULL,
                `role_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(120) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'DEV',
                `position_template_code` VARCHAR(64) NOT NULL DEFAULT 'DEV_BACKEND',
                `actor_class` ENUM('human', 'ai_assisted') NOT NULL DEFAULT 'human',
                `reporting_to_role_code` VARCHAR(64) NULL,
                `hierarchy_order` TINYINT UNSIGNED NOT NULL DEFAULT 5,
                `responsibilities_json` JSON NOT NULL,
                `permissions_json` JSON NOT NULL,
                `can_approve_code_review` TINYINT(1) NOT NULL DEFAULT 0,
                `can_approve_security_review` TINYINT(1) NOT NULL DEFAULT 0,
                `can_approve_release` TINYINT(1) NOT NULL DEFAULT 0,
                `is_active` TINYINT(1) NOT NULL DEFAULT 1,
                `is_system_locked` TINYINT(1) NOT NULL DEFAULT 1,
                `assigned_user_id` VARCHAR(36) NULL,
                `assigned_ai_employee_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdr_code` (`role_code`),
                KEY `idx_hdr_dept` (`department_code`, `hierarchy_order`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_dev_repositories' => "CREATE TABLE IF NOT EXISTS `hacos_dev_repositories` (
                `id` VARCHAR(36) NOT NULL,
                `repo_slug` VARCHAR(120) NOT NULL,
                `provider` VARCHAR(48) NOT NULL DEFAULT 'github',
                `remote_url` VARCHAR(255) NULL,
                `default_branch` VARCHAR(80) NOT NULL DEFAULT 'main',
                `staging_branch` VARCHAR(80) NOT NULL DEFAULT 'staging',
                `production_branch` VARCHAR(80) NOT NULL DEFAULT 'main',
                `protected_branches_json` JSON NOT NULL,
                `require_mandatory_tests` TINYINT(1) NOT NULL DEFAULT 1,
                `require_code_review` TINYINT(1) NOT NULL DEFAULT 1,
                `require_security_review` TINYINT(1) NOT NULL DEFAULT 1,
                `require_ceo_release_approval` TINYINT(1) NOT NULL DEFAULT 1,
                `ai_direct_production_blocked` TINYINT(1) NOT NULL DEFAULT 1,
                `last_commit_sha` VARCHAR(64) NULL,
                `status` ENUM('active', 'read_only', 'archived') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdrepo_slug` (`repo_slug`),
                KEY `idx_hdrepo_status` (`status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_dev_change_requests' => "CREATE TABLE IF NOT EXISTS `hacos_dev_change_requests` (
                `id` VARCHAR(36) NOT NULL,
                `cr_code` VARCHAR(48) NOT NULL,
                `title` VARCHAR(191) NOT NULL,
                `summary` TEXT NOT NULL,
                `developer_task_id` VARCHAR(36) NULL,
                `project_task_id` VARCHAR(36) NULL,
                `repository_id` VARCHAR(36) NULL,
                `branch_name` VARCHAR(120) NOT NULL,
                `base_branch` VARCHAR(80) NOT NULL DEFAULT 'staging',
                `base_commit_sha` VARCHAR(64) NULL,
                `head_commit_sha` VARCHAR(64) NULL,
                `target_environment` ENUM('local', 'staging', 'production_plan_only') NOT NULL DEFAULT 'staging',
                `current_stage` ENUM(
                    'request',
                    'analysis',
                    'plan',
                    'approval',
                    'implementation',
                    'automated_tests',
                    'code_review',
                    'security_review',
                    'staging_validation',
                    'release_approval',
                    'released',
                    'rejected',
                    'rolled_back'
                ) NOT NULL DEFAULT 'request',
                `stage_history_json` LONGTEXT NOT NULL,
                `affected_files_json` LONGTEXT NOT NULL,
                `diff_patch` LONGTEXT NULL,
                `rollback_plan` TEXT NOT NULL,
                `proposed_by_type` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'human',
                `proposed_by_user_id` VARCHAR(36) NULL,
                `proposed_by_ai_id` VARCHAR(36) NULL,
                `plan_approval_id` VARCHAR(36) NULL,
                `release_approval_id` VARCHAR(36) NULL,
                `mandatory_tests_passed` TINYINT(1) NOT NULL DEFAULT 0,
                `code_review_status` ENUM('pending', 'approved', 'changes_requested', 'rejected') NOT NULL DEFAULT 'pending',
                `security_review_status` ENUM('pending', 'approved', 'changes_requested', 'rejected') NOT NULL DEFAULT 'pending',
                `staging_validated` TINYINT(1) NOT NULL DEFAULT 0,
                `release_status` ENUM('not_ready', 'awaiting_release_approval', 'ready_for_release', 'released', 'rolled_back') NOT NULL DEFAULT 'not_ready',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdcr_code` (`cr_code`),
                KEY `idx_hdcr_stage` (`current_stage`, `target_environment`),
                KEY `idx_hdcr_task` (`developer_task_id`),
                KEY `idx_hdcr_repo` (`repository_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_dev_change_reviews' => "CREATE TABLE IF NOT EXISTS `hacos_dev_change_reviews` (
                `id` VARCHAR(36) NOT NULL,
                `change_request_id` VARCHAR(36) NOT NULL,
                `review_type` ENUM('code_review', 'security_review') NOT NULL,
                `decision` ENUM('approved', 'changes_requested', 'rejected') NOT NULL,
                `reviewer_user_id` VARCHAR(36) NOT NULL,
                `reviewer_role_code` VARCHAR(64) NULL,
                `comments` TEXT NOT NULL,
                `checklist_json` JSON NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hdcrv_cr` (`change_request_id`, `review_type`),
                KEY `idx_hdcrv_reviewer` (`reviewer_user_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_dev_test_runs' => "CREATE TABLE IF NOT EXISTS `hacos_dev_test_runs` (
                `id` VARCHAR(36) NOT NULL,
                `run_code` VARCHAR(48) NOT NULL,
                `change_request_id` VARCHAR(36) NULL,
                `developer_task_id` VARCHAR(36) NULL,
                `commit_sha` VARCHAR(64) NULL,
                `test_category` ENUM(
                    'unit',
                    'integration',
                    'api',
                    'migration',
                    'regression',
                    'build_typecheck',
                    'security',
                    'dependency',
                    'browser',
                    'release_acceptance'
                ) NOT NULL DEFAULT 'unit',
                `test_suite_name` VARCHAR(160) NOT NULL,
                `command_or_scope` VARCHAR(255) NOT NULL,
                `environment` ENUM('local', 'ci', 'staging') NOT NULL DEFAULT 'local',
                `is_mandatory` TINYINT(1) NOT NULL DEFAULT 1,
                `status` ENUM('passed', 'failed', 'blocked', 'skipped') NOT NULL DEFAULT 'passed',
                `passed_count` INT UNSIGNED NOT NULL DEFAULT 0,
                `failed_count` INT UNSIGNED NOT NULL DEFAULT 0,
                `skipped_count` INT UNSIGNED NOT NULL DEFAULT 0,
                `duration_ms` INT UNSIGNED NOT NULL DEFAULT 0,
                `evidence_summary` TEXT NOT NULL,
                `artifacts_json` JSON NULL,
                `executed_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdtr_code` (`run_code`),
                KEY `idx_hdtr_cr_cat` (`change_request_id`, `test_category`, `status`),
                KEY `idx_hdtr_task` (`developer_task_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ]);

        $applied = $res['applied'];
        $errors = $res['errors'];
        $taskCols = [
            'task_category' => "ADD COLUMN `task_category` VARCHAR(64) NOT NULL DEFAULT 'development_request' AFTER `objective`",
            'department_code' => "ADD COLUMN `department_code` VARCHAR(24) NOT NULL DEFAULT 'DEV' AFTER `task_category`",
            'priority' => "ADD COLUMN `priority` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium' AFTER `risk_level`",
            'project_id' => "ADD COLUMN `project_id` VARCHAR(36) NULL AFTER `department_code`",
            'project_task_id' => "ADD COLUMN `project_task_id` VARCHAR(36) NULL AFTER `project_id`",
            'owner_type' => "ADD COLUMN `owner_type` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'human' AFTER `assigned_user_id`",
            'owner_ai_employee_id' => "ADD COLUMN `owner_ai_employee_id` VARCHAR(36) NULL AFTER `owner_type`",
            'acceptance_criteria_json' => "ADD COLUMN `acceptance_criteria_json` LONGTEXT NULL AFTER `affected_files_json`",
            'defect_severity' => "ADD COLUMN `defect_severity` VARCHAR(32) NULL AFTER `acceptance_criteria_json`",
            'reproduction_steps' => "ADD COLUMN `reproduction_steps` TEXT NULL AFTER `defect_severity`",
            'release_tag' => "ADD COLUMN `release_tag` VARCHAR(64) NULL AFTER `reproduction_steps`",
        ];
        foreach ($taskCols as $col => $clause) {
            try {
                $exists = $db->fetchOne(
                    "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_developer_tasks' AND COLUMN_NAME = ? LIMIT 1",
                    [$col]
                );
                if (!$exists) {
                    $db->execute("ALTER TABLE `hacos_developer_tasks` {$clause}");
                    $applied[] = "col:hacos_developer_tasks.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:hacos_developer_tasks.{$col} => " . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosPhaseODevDeptSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * HACOS Phase P — Outbound Provider Integrations Platform (Registry, Failover Routes,
     * Idempotent Execution Logs & Approval-Gated Sensitive Provider Proposals).
     */
    public static function syncHacosPhasePOutboundProvidersSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhasePOutboundProvidersSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $res = self::applyHacosDdlMap($db, [
            'hacos_outbound_providers' => "CREATE TABLE IF NOT EXISTS `hacos_outbound_providers` (
                `id` VARCHAR(36) NOT NULL,
                `provider_key` VARCHAR(64) NOT NULL,
                `display_name` VARCHAR(120) NOT NULL,
                `category` ENUM('telecom','payment','identity','messaging_sms','messaging_email','ai','education','storage_media','custom_http') NOT NULL DEFAULT 'custom_http',
                `service_description` TEXT NULL,
                `adapter_class` VARCHAR(160) NOT NULL DEFAULT 'GenericHttpOutboundAdapter',
                `base_url` VARCHAR(255) NOT NULL,
                `auth_method` ENUM('bearer','header_key','basic','hmac','query_key','smtp_auth','none') NOT NULL DEFAULT 'bearer',
                `auth_header_name` VARCHAR(64) NOT NULL DEFAULT 'Authorization',
                `api_version` VARCHAR(32) NOT NULL DEFAULT 'v1',
                `supported_operations_json` JSON NOT NULL,
                `supported_countries_json` JSON NOT NULL,
                `capabilities_json` JSON NOT NULL,
                `timeout_ms` INT UNSIGNED NOT NULL DEFAULT 30000,
                `retry_max` TINYINT UNSIGNED NOT NULL DEFAULT 2,
                `retry_backoff_ms` INT UNSIGNED NOT NULL DEFAULT 350,
                `rate_limit_rpm` INT UNSIGNED NOT NULL DEFAULT 120,
                `health_status` ENUM('unknown','healthy','degraded','unhealthy') NOT NULL DEFAULT 'unknown',
                `availability_status` ENUM('active','paused','degraded','disabled','maintenance') NOT NULL DEFAULT 'paused',
                `environment_assignment` ENUM('sandbox','staging','production') NOT NULL DEFAULT 'sandbox',
                `pricing_metadata_json` JSON NOT NULL,
                `docs_ref` VARCHAR(255) NULL,
                `operational_limits_json` JSON NOT NULL,
                `linked_core_provider_id` VARCHAR(50) NULL,
                `linked_ai_provider_id` VARCHAR(36) NULL,
                `credentials_encrypted` LONGTEXT NULL,
                `key_version` INT UNSIGNED NOT NULL DEFAULT 1,
                `key_fingerprint` VARCHAR(128) NULL,
                `secret_masked` VARCHAR(64) NULL,
                `last_rotated_at` DATETIME NULL,
                `revoked_at` DATETIME NULL,
                `circuit_state` ENUM('closed','open','half_open') NOT NULL DEFAULT 'closed',
                `consecutive_failures` INT UNSIGNED NOT NULL DEFAULT 0,
                `circuit_opened_at` DATETIME NULL,
                `last_health_check_at` DATETIME NULL,
                `last_health_message` VARCHAR(255) NULL,
                `last_latency_ms` INT UNSIGNED NOT NULL DEFAULT 0,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'TECH',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hop_provider_key` (`provider_key`),
                KEY `idx_hop_cat_status` (`category`, `availability_status`, `environment_assignment`),
                KEY `idx_hop_health` (`health_status`, `circuit_state`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_service_provider_routes' => "CREATE TABLE IF NOT EXISTS `hacos_service_provider_routes` (
                `id` VARCHAR(36) NOT NULL,
                `route_code` VARCHAR(64) NOT NULL,
                `business_service_key` VARCHAR(80) NOT NULL,
                `linked_adapter_key` VARCHAR(64) NOT NULL,
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `provider_key` VARCHAR(64) NOT NULL,
                `priority_order` INT UNSIGNED NOT NULL DEFAULT 1,
                `is_primary` TINYINT(1) NOT NULL DEFAULT 0,
                `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
                `failover_enabled` TINYINT(1) NOT NULL DEFAULT 1,
                `operational_limits_json` JSON NOT NULL,
                `approval_id` VARCHAR(36) NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hspr_code` (`route_code`),
                UNIQUE KEY `uq_hspr_service_provider_country` (`business_service_key`, `provider_key`, `country_code`),
                KEY `idx_hspr_lookup` (`business_service_key`, `country_code`, `is_enabled`, `priority_order`),
                KEY `idx_hspr_adapter` (`linked_adapter_key`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_outbound_provider_logs' => "CREATE TABLE IF NOT EXISTS `hacos_outbound_provider_logs` (
                `id` VARCHAR(36) NOT NULL,
                `request_id` VARCHAR(64) NOT NULL,
                `idempotency_key` VARCHAR(120) NULL,
                `business_service_key` VARCHAR(80) NOT NULL,
                `operation` VARCHAR(80) NOT NULL,
                `provider_key` VARCHAR(64) NOT NULL,
                `fallback_from_provider_key` VARCHAR(64) NULL,
                `attempt_number` TINYINT UNSIGNED NOT NULL DEFAULT 1,
                `execution_mode` ENUM('simulated_sandbox','live_provider','dry_run','health_probe') NOT NULL DEFAULT 'simulated_sandbox',
                `environment_assignment` ENUM('sandbox','staging','production') NOT NULL DEFAULT 'sandbox',
                `status` ENUM('success','failed','replayed','circuit_open','rate_limited','blocked','unconfigured') NOT NULL DEFAULT 'success',
                `normalized_error_code` VARCHAR(64) NULL,
                `http_status` INT NULL,
                `latency_ms` INT UNSIGNED NOT NULL DEFAULT 0,
                `usage_units` DECIMAL(12, 4) NOT NULL DEFAULT 1.0000,
                `estimated_cost_ngn` DECIMAL(15, 4) NOT NULL DEFAULT 0.0000,
                `estimated_cost_usd` DECIMAL(15, 6) NOT NULL DEFAULT 0.000000,
                `request_summary_json` JSON NULL,
                `response_summary_json` JSON NULL,
                `actor_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hopl_idem` (`business_service_key`, `idempotency_key`),
                KEY `idx_hopl_provider_time` (`provider_key`, `created_at`),
                KEY `idx_hopl_req` (`request_id`),
                KEY `idx_hopl_status` (`status`, `execution_mode`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_outbound_provider_proposals' => "CREATE TABLE IF NOT EXISTS `hacos_outbound_provider_proposals` (
                `id` VARCHAR(36) NOT NULL,
                `proposal_code` VARCHAR(64) NOT NULL,
                `provider_key` VARCHAR(64) NOT NULL,
                `change_type` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'TECH',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `rationale` TEXT NOT NULL,
                `requested_changes_json` JSON NOT NULL,
                `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 3,
                `approval_id` VARCHAR(36) NULL,
                `status` ENUM('awaiting_approval','approved','rejected','executed') NOT NULL DEFAULT 'awaiting_approval',
                `proposed_by_user_id` VARCHAR(36) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hopp_code` (`proposal_code`),
                KEY `idx_hopp_status` (`status`, `provider_key`),
                KEY `idx_hopp_approval` (`approval_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ]);

        try {
            $sqlPath = __DIR__ . '/../database/migrations/2026_12_hacos_phase_p_outbound_providers_upgrade.sql';
            if (is_file($sqlPath)) {
                $cnt = $db->fetchOne('SELECT COUNT(*) AS cnt FROM hacos_outbound_providers');
                if ((int)($cnt['cnt'] ?? 0) < 9) {
                    $raw = (string)file_get_contents($sqlPath);
                    $pos = stripos($raw, 'INSERT IGNORE INTO `hacos_outbound_providers`');
                    if ($pos !== false) {
                        $seedSql = substr($raw, $pos);
                        foreach (array_filter(array_map('trim', explode(';', $seedSql))) as $stmt) {
                            if ($stmt !== '' && !str_starts_with($stmt, '--')) {
                                $db->execute($stmt);
                            }
                        }
                        $res['applied'][] = 'seed:hacos_outbound_providers_and_routes';
                    }
                }
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'seed:hacos_outbound_providers => ' . $e->getMessage();
        }

        // Safely widen health_status ENUM for honest operational health states
        try {
            $colMeta = $db->fetchOne(
                'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_outbound_providers" AND COLUMN_NAME = "health_status" LIMIT 1'
            );
            $colType = (string)($colMeta['COLUMN_TYPE'] ?? '');
            if ($colType !== '' && !str_contains($colType, 'configuration_missing')) {
                $db->execute(
                    "ALTER TABLE `hacos_outbound_providers` MODIFY COLUMN `health_status` ENUM(
                        'unknown','healthy','sandbox','paused','configuration_missing',
                        'authentication_failure','degraded','unavailable','unhealthy'
                    ) NOT NULL DEFAULT 'unknown'"
                );
                $res['applied'][] = 'enum:hacos_outbound_providers.health_status';
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'enum:hacos_outbound_providers.health_status => ' . $e->getMessage();
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhasePOutboundProvidersSchema');
        }
        return $res;
    }

    /**
     * HACOS Phase Q — Inbound Public API Gateway schema & idempotent seed.
     *
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseQPublicApiSchema(Database $db, bool $returnReport = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseQPublicApiSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_public_api_apps' => "CREATE TABLE IF NOT EXISTS `hacos_public_api_apps` (
                `id` VARCHAR(36) NOT NULL,
                `api_account_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `app_code` VARCHAR(48) NOT NULL,
                `app_name` VARCHAR(120) NOT NULL,
                `description` VARCHAR(500) NULL,
                `environment` ENUM('sandbox', 'production') NOT NULL DEFAULT 'sandbox',
                `allowed_scopes_json` JSON NOT NULL,
                `ip_allowlist_json` JSON NOT NULL,
                `webhook_url` VARCHAR(255) NULL,
                `max_payload_bytes` INT NOT NULL DEFAULT 65536,
                `status` ENUM('pending_approval', 'active', 'suspended', 'revoked') NOT NULL DEFAULT 'pending_approval',
                `approval_id` VARCHAR(36) NULL,
                `terms_accepted_at` DATETIME NULL,
                `approved_by_user_id` VARCHAR(36) NULL,
                `approved_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpaa_code` (`app_code`),
                KEY `idx_hpaa_acct_status` (`api_account_id`, `status`),
                KEY `idx_hpaa_user_status` (`user_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_public_api_endpoints' => "CREATE TABLE IF NOT EXISTS `hacos_public_api_endpoints` (
                `id` VARCHAR(36) NOT NULL,
                `endpoint_key` VARCHAR(64) NOT NULL,
                `http_method` ENUM('GET', 'POST') NOT NULL DEFAULT 'GET',
                `path_pattern` VARCHAR(120) NOT NULL,
                `service_category` VARCHAR(32) NOT NULL DEFAULT 'system',
                `summary` VARCHAR(150) NOT NULL,
                `description` TEXT NULL,
                `required_scope` VARCHAR(64) NOT NULL,
                `outbound_service_code` VARCHAR(64) NULL,
                `linked_commercial_service_code` VARCHAR(64) NULL,
                `requires_wallet_billing` TINYINT(1) NOT NULL DEFAULT 0,
                `is_runware_derived` TINYINT(1) NOT NULL DEFAULT 0,
                `sandbox_supported` TINYINT(1) NOT NULL DEFAULT 1,
                `production_supported` TINYINT(1) NOT NULL DEFAULT 0,
                `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
                `rate_limit_rpm` INT NOT NULL DEFAULT 30,
                `max_payload_bytes` INT NOT NULL DEFAULT 65536,
                `request_schema_json` JSON NULL,
                `response_example_json` JSON NULL,
                `error_codes_json` JSON NULL,
                `updated_by_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpae_key` (`endpoint_key`),
                UNIQUE KEY `uq_hpae_method_path` (`http_method`, `path_pattern`),
                KEY `idx_hpae_cat_enabled` (`service_category`, `is_enabled`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_public_api_requests' => "CREATE TABLE IF NOT EXISTS `hacos_public_api_requests` (
                `id` VARCHAR(36) NOT NULL,
                `request_id` VARCHAR(64) NOT NULL,
                `idempotency_key` VARCHAR(120) NULL,
                `payload_sha256` CHAR(64) NULL,
                `api_account_id` VARCHAR(36) NULL,
                `api_key_id` VARCHAR(36) NULL,
                `app_id` VARCHAR(36) NULL,
                `user_id` VARCHAR(36) NULL,
                `endpoint_key` VARCHAR(64) NULL,
                `http_method` VARCHAR(12) NOT NULL,
                `request_path` VARCHAR(191) NOT NULL,
                `environment` ENUM('sandbox', 'production') NOT NULL DEFAULT 'sandbox',
                `billing_mode` ENUM('none', 'sandbox_dry_run', 'live_wallet') NOT NULL DEFAULT 'none',
                `sandbox_simulated` TINYINT(1) NOT NULL DEFAULT 1,
                `status` ENUM('success', 'blocked', 'failed', 'rate_limited') NOT NULL DEFAULT 'blocked',
                `http_status` INT NOT NULL DEFAULT 403,
                `latency_ms` INT NOT NULL DEFAULT 0,
                `request_bytes` INT NOT NULL DEFAULT 0,
                `error_code` VARCHAR(80) NULL,
                `client_ip_hash` CHAR(64) NOT NULL,
                `units_consumed` INT NOT NULL DEFAULT 1,
                `charged_amount_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `wallet_transaction_id` VARCHAR(36) NULL,
                `response_snapshot_json` JSON NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpar_req` (`request_id`),
                UNIQUE KEY `uq_hpar_acct_idem` (`api_account_id`, `idempotency_key`),
                KEY `idx_hpar_acct_time` (`api_account_id`, `created_at`),
                KEY `idx_hpar_key_time` (`api_key_id`, `created_at`),
                KEY `idx_hpar_status_time` (`status`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_public_api_abuse_counters' => "CREATE TABLE IF NOT EXISTS `hacos_public_api_abuse_counters` (
                `id` VARCHAR(36) NOT NULL,
                `subject_key` VARCHAR(128) NOT NULL,
                `failure_count` INT NOT NULL DEFAULT 0,
                `window_started_at` DATETIME NOT NULL,
                `blocked_until` DATETIME NULL,
                `last_error_code` VARCHAR(80) NULL,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpaac_subject` (`subject_key`),
                KEY `idx_hpaac_blocked` (`blocked_until`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        $res = self::applyHacosDdlMap($db, $ddls);

        $keyCols = [
            'app_id' => 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `app_id` VARCHAR(36) NULL AFTER `api_account_id`',
            'environment' => "ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `environment` ENUM('sandbox', 'production') NOT NULL DEFAULT 'sandbox' AFTER `secret_masked`",
            'scopes_json' => 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `scopes_json` JSON NULL AFTER `allowed_service_codes_json`',
            'ip_allowlist_json' => 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `ip_allowlist_json` JSON NULL AFTER `scopes_json`',
            'rotated_from_key_id' => 'ALTER TABLE `hacos_customer_api_keys` ADD COLUMN `rotated_from_key_id` VARCHAR(36) NULL AFTER `revoked_at`',
        ];
        foreach ($keyCols as $col => $alterSql) {
            try {
                $colExists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_customer_api_keys" AND COLUMN_NAME = ?',
                    [$col]
                );
                if ((int)($colExists['cnt'] ?? 0) === 0) {
                    $db->execute($alterSql);
                    $res['applied'][] = 'column:hacos_customer_api_keys.' . $col;
                }
            } catch (Throwable $e) {
                $res['errors'][] = 'column:hacos_customer_api_keys.' . $col . ' => ' . $e->getMessage();
            }
        }

        try {
            $db->execute("ALTER TABLE `hacos_commercial_services` MODIFY COLUMN `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal', 'telecom', 'bills', 'cable', 'education', 'identity', 'printing') NOT NULL DEFAULT 'text'");
        } catch (Throwable) {
        }

        // Idempotent PHP-level seed for commercial tariffs & ALL approved public API endpoints
        // (replaces fragile SQL file explode(';') parsing that left Production with 0 endpoints).
        try {
            $tariffSeeds = [
                ['csrv_pub_airtime', 'PUB-AIRTIME', 'Public API Telecom Airtime Vend', 'Approved partner airtime top-up tariff via Phase P telecom failover.', 'telecom', 0.005000, 0.015000, 25.00, 0.010000],
                ['csrv_pub_data', 'PUB-DATA', 'Public API Mobile Data Vend', 'Approved partner data bundle tariff via Phase P telecom failover.', 'telecom', 0.010000, 0.030000, 50.00, 0.010000],
                ['csrv_pub_cable', 'PUB-CABLE', 'Public API Cable TV Subscription', 'Approved partner DSTV/GOtv/Startimes subscription tariff via live cable fulfilment.', 'cable', 0.015000, 0.045000, 75.00, 0.015000],
                ['csrv_pub_elec', 'PUB-ELECTRICITY', 'Public API Electricity Bill Payment', 'Approved electricity meter vend tariff via approved utilities adapter.', 'bills', 0.020000, 0.062500, 100.00, 0.020000],
                ['csrv_pub_exam', 'PUB-EXAM-PIN', 'Public API Education Exam PIN', 'Approved WAEC/NECO/JAMB exam PIN purchase tariff.', 'education', 0.050000, 0.125000, 200.00, 0.050000],
                ['csrv_pub_nin', 'PUB-NIN-VERIFY', 'Public API Masked NIN Verification', 'Approved NIMC NIN verification tariff with mandatory PII masking.', 'identity', 0.060000, 0.150000, 250.00, 0.060000],
                ['csrv_pub_bvn', 'PUB-BVN-VERIFY', 'Public API Masked BVN Verification', 'Approved BVN verification tariff with mandatory PII masking.', 'identity', 0.050000, 0.125000, 200.00, 0.050000],
            ];
            foreach ($tariffSeeds as $ts) {
                $db->execute(
                    'INSERT IGNORE INTO `hacos_commercial_services`
                     (`id`, `service_code`, `service_name`, `description`, `category`, `plan_tier`, `pricing_unit`,
                      `internal_provider_cost_usd`, `customer_price_usd`, `customer_price_ngn`, `min_charge_usd`,
                      `usage_allowance`, `currency_code`, `availability_status`, `current_version`, `effective_date`)
                     VALUES (?, ?, ?, ?, ?, "payg", "per_request", ?, ?, ?, ?, 0, "NGN", "paused", 1, "2026-12-01")',
                    [$ts[0], $ts[1], $ts[2], $ts[3], $ts[4], $ts[5], $ts[6], $ts[7], $ts[8]]
                );
            }

            $endpointSeeds = [
                ['hpae_health', 'public.health', 'GET', '/api/v1/public/health', 'system', 'Public API Gateway Health & Gate Status', 'Unauthenticated gateway availability check disclosing coarse gate posture without internal infrastructure details.', 'public:read', null, null, 0, 1, 1, 120, 8192, ['type' => 'object', 'properties' => new \stdClass()], ['success' => true, 'status' => 'ok', 'version' => 'v1', 'gateway_access' => 'disabled_by_ceo_gate'], ['RATE_LIMIT_EXCEEDED']],
                ['hpae_services', 'public.services.list', 'GET', '/api/v1/public/services', 'catalog', 'List Approved Public Services & Tariffs', 'Lists active partner-callable endpoints and published non-wholesale customer tariffs.', 'catalog:read', null, null, 0, 1, 1, 60, 16384, ['type' => 'object', 'properties' => ['category' => ['type' => 'string']]], ['success' => true, 'services' => [['endpoint_key' => 'public.telecom.airtime', 'method' => 'POST', 'path' => '/api/v1/public/telecom/airtime']]], ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INVALID_API_KEY']],
                ['hpae_pricing', 'public.pricing.list', 'GET', '/api/v1/public/pricing', 'catalog', 'List Approved Developer API Pricing', 'Returns CEO-approved developer API pricing separate from retail customer prices (zero wholesale cost exposure).', 'catalog:read', null, null, 0, 1, 1, 60, 16384, ['type' => 'object', 'properties' => ['domain' => ['type' => 'string']]], ['success' => true, 'pricing' => []], ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE']],
                ['hpae_account', 'public.account.summary', 'GET', '/api/v1/public/account', 'account', 'Developer API Account & Quota Summary', 'Returns authenticated partner account quota, spend cap, allowed scopes, and recent call counters.', 'account:read', null, null, 0, 1, 1, 60, 16384, ['type' => 'object', 'properties' => new \stdClass()], ['success' => true, 'account' => ['account_code' => 'API-DEMO01', 'environment' => 'sandbox', 'rpm_limit' => 30]], ['PUBLIC_API_DISABLED', 'PUBLIC_API_KEY_REQUIRED', 'INSUFFICIENT_API_SCOPE']],
                ['hpae_tx_status', 'public.transactions.status', 'GET', '/api/v1/public/transactions/:reference', 'transactions', 'Query Transaction Status', 'Strictly tenant-isolated transaction status lookup by request_id, idempotency_key, or fulfilment reference.', 'account:read', null, null, 0, 1, 1, 60, 8192, ['type' => 'object', 'properties' => ['reference' => ['type' => 'string']]], ['success' => true, 'reference' => 'REQ-DEMO', 'status' => 'completed'], ['TRANSACTION_NOT_FOUND', 'PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE']],
                ['hpae_tplans', 'public.telecom.plans', 'GET', '/api/v1/public/telecom/plans', 'telecom', 'Query Available Telecom Data Plans', 'Returns live public data plans without exposing wholesale costs or loss-protected plans.', 'telecom:read', null, null, 0, 1, 1, 60, 16384, ['type' => 'object', 'properties' => ['network' => ['type' => 'string', 'enum' => ['MTN', 'AIRTEL', 'GLO', '9MOBILE']]]], ['success' => true, 'network' => 'MTN', 'plans' => []], ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE', 'RATE_LIMIT_EXCEEDED']],
                ['hpae_airtime', 'public.telecom.airtime', 'POST', '/api/v1/public/telecom/airtime', 'telecom', 'Vend Telecom Airtime Top-Up', 'Idempotent airtime purchase with automatic refund on confirmed failure and outbound webhook events.', 'telecom:write', 'airtime', 'PUB-AIRTIME', 1, 1, 0, 30, 32768, ['type' => 'object', 'required' => ['network', 'phone', 'amount_ngn'], 'properties' => ['network' => ['type' => 'string'], 'phone' => ['type' => 'string'], 'amount_ngn' => ['type' => 'number', 'minimum' => 50, 'maximum' => 50000]]], ['success' => true, 'reference' => 'PUB-AIR-001', 'status' => 'sandbox_simulated', 'charged_amount_ngn' => 0], ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED', 'INSUFFICIENT_API_SCOPE']],
                ['hpae_data', 'public.telecom.data', 'POST', '/api/v1/public/telecom/data', 'telecom', 'Vend Mobile Data Bundle', 'Idempotent mobile data bundle purchase validated against live non-loss-making developer catalogue.', 'telecom:write', 'data', 'PUB-DATA', 1, 1, 0, 30, 32768, ['type' => 'object', 'required' => ['network', 'phone', 'plan_code'], 'properties' => ['network' => ['type' => 'string'], 'phone' => ['type' => 'string'], 'plan_code' => ['type' => 'string']]], ['success' => true, 'reference' => 'PUB-DAT-001', 'status' => 'sandbox_simulated', 'charged_amount_ngn' => 0], ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED', 'PLAN_UNAVAILABLE']],
                ['hpae_cable_pkgs', 'public.cable.packages', 'GET', '/api/v1/public/cable/packages', 'cable', 'List Available Cable TV Packages', 'Returns live DSTV, GOtv, and Startimes packages without exposing internal wholesale costs.', 'bills:read', null, null, 0, 1, 1, 60, 16384, ['type' => 'object', 'properties' => ['provider' => ['type' => 'string', 'enum' => ['DSTV', 'GOTV', 'STARTIMES']]]], ['success' => true, 'packages' => []], ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE']],
                ['hpae_cable', 'public.bills.cable', 'POST', '/api/v1/public/bills/cable', 'cable', 'Pay Cable TV Subscription', 'Idempotent DSTV/GOtv/Startimes cable subscription fulfilment routed through live configured adapters.', 'bills:write', 'cable', 'PUB-CABLE', 1, 1, 0, 20, 32768, ['type' => 'object', 'required' => ['provider', 'smartcard_number', 'package_code'], 'properties' => ['provider' => ['type' => 'string', 'enum' => ['DSTV', 'GOTV', 'STARTIMES']], 'smartcard_number' => ['type' => 'string'], 'package_code' => ['type' => 'string'], 'phone' => ['type' => 'string']]], ['success' => true, 'reference' => 'PUB-CBL-001', 'status' => 'sandbox_simulated', 'charged_amount_ngn' => 0], ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED', 'INVALID_INPUT']],
                ['hpae_elec', 'public.bills.electricity', 'POST', '/api/v1/public/bills/electricity', 'bills', 'Pay Electricity Utility Bill', 'Idempotent electricity meter vend connected to real fulfilment adapters (no fabricated live tokens).', 'bills:write', 'electricity', 'PUB-ELECTRICITY', 1, 1, 0, 20, 32768, ['type' => 'object', 'required' => ['disco', 'meter_number', 'meter_type', 'amount_ngn'], 'properties' => ['disco' => ['type' => 'string'], 'meter_number' => ['type' => 'string'], 'meter_type' => ['type' => 'string', 'enum' => ['prepaid', 'postpaid']], 'amount_ngn' => ['type' => 'number', 'minimum' => 500]]], ['success' => true, 'reference' => 'PUB-ELC-001', 'status' => 'sandbox_simulated', 'charged_amount_ngn' => 0], ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED', 'INSUFFICIENT_API_SCOPE']],
                ['hpae_exam', 'public.education.exam_pin', 'POST', '/api/v1/public/education/exam-pin', 'education', 'Purchase Education Exam PIN', 'Idempotent WAEC/NECO/JAMB PIN fulfillment connected to real fulfilment adapters (no fabricated live PINs).', 'education:write', 'exam_pin', 'PUB-EXAM-PIN', 1, 1, 0, 20, 32768, ['type' => 'object', 'required' => ['exam_body', 'quantity'], 'properties' => ['exam_body' => ['type' => 'string', 'enum' => ['WAEC', 'NECO', 'JAMB']], 'quantity' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 10]]], ['success' => true, 'reference' => 'PUB-EXM-001', 'status' => 'sandbox_simulated', 'charged_amount_ngn' => 0], ['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_CONFLICT', 'LIVE_WALLET_BILLING_DISABLED']],
                ['hpae_nin', 'public.identity.nin_verify', 'POST', '/api/v1/public/identity/nin-verify', 'identity', 'Verify NIN (Masked Output)', 'Idempotent NIN verification returning real verified results with mandatory PII masking.', 'identity:verify', 'nin_verify', 'PUB-NIN-VERIFY', 1, 1, 0, 20, 32768, ['type' => 'object', 'required' => ['nin'], 'properties' => ['nin' => ['type' => 'string', 'pattern' => '^[0-9]{11}$']]], ['success' => true, 'verified' => true, 'nin_masked' => '123*******1', 'match_status' => 'verified'], ['IDEMPOTENCY_KEY_REQUIRED', 'INVALID_INPUT', 'INSUFFICIENT_API_SCOPE', 'LIVE_WALLET_BILLING_DISABLED']],
                ['hpae_bvn', 'public.identity.bvn_verify', 'POST', '/api/v1/public/identity/bvn-verify', 'identity', 'Verify BVN (Masked Output)', 'Idempotent BVN verification returning real verified results with mandatory PII masking.', 'identity:verify', 'bvn_verify', 'PUB-BVN-VERIFY', 1, 1, 0, 20, 32768, ['type' => 'object', 'required' => ['bvn'], 'properties' => ['bvn' => ['type' => 'string', 'pattern' => '^[0-9]{11}$']]], ['success' => true, 'verified' => true, 'bvn_masked' => '222*******2', 'match_status' => 'verified'], ['IDEMPOTENCY_KEY_REQUIRED', 'INVALID_INPUT', 'INSUFFICIENT_API_SCOPE', 'LIVE_WALLET_BILLING_DISABLED']],
                ['hpae_print', 'public.printing.catalog', 'GET', '/api/v1/public/printing/catalog', 'printing', 'List Approved Printing Categories & Specifications', 'Read-only public catalogue connected directly to live active printing categories.', 'printing:read', null, null, 0, 1, 1, 60, 16384, ['type' => 'object', 'properties' => new \stdClass()], ['success' => true, 'categories' => []], ['PUBLIC_API_DISABLED', 'INSUFFICIENT_API_SCOPE']],
            ];

            $inserted = 0;
            foreach ($endpointSeeds as $ep) {
                $db->execute(
                    'INSERT IGNORE INTO `hacos_public_api_endpoints`
                     (`id`, `endpoint_key`, `http_method`, `path_pattern`, `service_category`, `summary`, `description`,
                      `required_scope`, `outbound_service_code`, `linked_commercial_service_code`, `requires_wallet_billing`,
                      `is_runware_derived`, `sandbox_supported`, `production_supported`, `is_enabled`,
                      `rate_limit_rpm`, `max_payload_bytes`, `request_schema_json`, `response_example_json`, `error_codes_json`)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?, ?, ?, ?)',
                    [
                        $ep[0], $ep[1], $ep[2], $ep[3], $ep[4], $ep[5], $ep[6],
                        $ep[7], $ep[8], $ep[9], $ep[10],
                        $ep[11], $ep[12], $ep[13], $ep[14],
                        json_encode($ep[15]), json_encode($ep[16]), json_encode($ep[17]),
                    ]
                );
                $inserted++;
            }
            $res['applied'][] = "seed:hacos_public_api_endpoints_upserted:{$inserted}";
        } catch (Throwable $e) {
            $res['errors'][] = 'seed:hacos_public_api_endpoints => ' . $e->getMessage();
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseQPublicApiSchema');
        }
        return $res;
    }

    /**
     * Phase 5A — Separate Developer Pricing, Outbound Webhooks & AI API Operations / Incidents.
     *
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhase5aApiOpsSchema(Database $db, bool $quiet = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhase5aApiOpsSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_developer_api_pricing' => "CREATE TABLE IF NOT EXISTS `hacos_developer_api_pricing` (
                `id` VARCHAR(36) NOT NULL,
                `service_domain` VARCHAR(32) NOT NULL,
                `service_key` VARCHAR(80) NOT NULL,
                `service_name` VARCHAR(160) NOT NULL,
                `endpoint_key` VARCHAR(64) NULL,
                `linked_retail_table` VARCHAR(64) NULL,
                `linked_retail_id` VARCHAR(64) NULL,
                `wholesale_cost_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `retail_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `developer_unit_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `developer_fee_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `min_margin_pct` DECIMAL(6,2) NOT NULL DEFAULT 2.00,
                `loss_protected` TINYINT(1) NOT NULL DEFAULT 0,
                `loss_reason` VARCHAR(255) NULL,
                `ceo_approved` TINYINT(1) NOT NULL DEFAULT 0,
                `approved_by_user_id` VARCHAR(36) NULL,
                `approved_at` DATETIME NULL,
                `status` ENUM('draft', 'pending_ceo_review', 'approved', 'paused', 'blocked_loss') NOT NULL DEFAULT 'pending_ceo_review',
                `notes` VARCHAR(500) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdap_domain_key` (`service_domain`, `service_key`),
                KEY `idx_hdap_status` (`status`),
                KEY `idx_hdap_loss` (`loss_protected`, `ceo_approved`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_developer_webhooks' => "CREATE TABLE IF NOT EXISTS `hacos_developer_webhooks` (
                `id` VARCHAR(36) NOT NULL,
                `api_account_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `app_id` VARCHAR(36) NULL,
                `webhook_url` VARCHAR(255) NOT NULL,
                `signing_secret_encrypted` TEXT NOT NULL,
                `signing_secret_masked` VARCHAR(48) NOT NULL,
                `subscribed_events_json` JSON NOT NULL,
                `environment` ENUM('sandbox', 'production') NOT NULL DEFAULT 'sandbox',
                `status` ENUM('active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
                `consecutive_failures` INT NOT NULL DEFAULT 0,
                `last_delivery_at` DATETIME NULL,
                `last_http_status` INT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hdw_user_status` (`user_id`, `status`),
                KEY `idx_hdw_acct_env` (`api_account_id`, `environment`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_developer_webhook_deliveries' => "CREATE TABLE IF NOT EXISTS `hacos_developer_webhook_deliveries` (
                `id` VARCHAR(36) NOT NULL,
                `webhook_id` VARCHAR(36) NOT NULL,
                `api_account_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `event_type` VARCHAR(80) NOT NULL,
                `event_id` VARCHAR(64) NOT NULL,
                `idempotency_key` VARCHAR(120) NOT NULL,
                `request_id` VARCHAR(64) NULL,
                `payload_json` JSON NOT NULL,
                `signature_header` VARCHAR(160) NULL,
                `attempt_count` INT NOT NULL DEFAULT 0,
                `max_attempts` INT NOT NULL DEFAULT 5,
                `http_status` INT NULL,
                `latency_ms` INT NOT NULL DEFAULT 0,
                `status` ENUM('pending', 'delivered', 'retrying', 'failed', 'dead_letter') NOT NULL DEFAULT 'pending',
                `last_error` VARCHAR(500) NULL,
                `next_retry_at` DATETIME NULL,
                `delivered_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdwd_wh_idem` (`webhook_id`, `idempotency_key`),
                KEY `idx_hdwd_user_time` (`user_id`, `created_at`),
                KEY `idx_hdwd_status_retry` (`status`, `next_retry_at`),
                KEY `idx_hdwd_req` (`request_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_api_incidents' => "CREATE TABLE IF NOT EXISTS `hacos_api_incidents` (
                `id` VARCHAR(36) NOT NULL,
                `incident_code` VARCHAR(48) NOT NULL,
                `dedupe_fingerprint` CHAR(64) NOT NULL,
                `source` ENUM('automated_scan', 'developer_support', 'ceo_command', 'webhook_monitor', 'reconciliation') NOT NULL DEFAULT 'automated_scan',
                `severity` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `category` VARCHAR(64) NOT NULL DEFAULT 'api_error',
                `service_domain` VARCHAR(48) NOT NULL DEFAULT 'gateway',
                `endpoint_key` VARCHAR(64) NULL,
                `request_id` VARCHAR(64) NULL,
                `api_account_id` VARCHAR(36) NULL,
                `user_id` VARCHAR(36) NULL,
                `title` VARCHAR(180) NOT NULL,
                `description` TEXT NOT NULL,
                `sanitised_trace_json` JSON NULL,
                `error_frequency` INT NOT NULL DEFAULT 1,
                `business_impact` VARCHAR(255) NULL,
                `root_cause` TEXT NULL,
                `recommended_fix` TEXT NULL,
                `assigned_to_type` ENUM('human', 'ai_employee') NOT NULL DEFAULT 'ai_employee',
                `assigned_to_id` VARCHAR(64) NULL,
                `assigned_to_code` VARCHAR(48) NOT NULL DEFAULT 'AIDEV',
                `repair_classification` ENUM('low_risk_auto_eligible', 'ceo_approval_required', 'manual_only') NOT NULL DEFAULT 'ceo_approval_required',
                `requires_ceo_approval` TINYINT(1) NOT NULL DEFAULT 1,
                `approval_id` VARCHAR(36) NULL,
                `status` ENUM('open', 'investigating', 'awaiting_approval', 'repairing', 'verifying', 'resolved', 'closed', 'blocked') NOT NULL DEFAULT 'open',
                `resolution_summary` TEXT NULL,
                `regression_verified` TINYINT(1) NOT NULL DEFAULT 0,
                `live_verified` TINYINT(1) NOT NULL DEFAULT 0,
                `developer_notified_at` DATETIME NULL,
                `resolved_at` DATETIME NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hai_code` (`incident_code`),
                KEY `idx_hai_dedupe` (`dedupe_fingerprint`, `status`),
                KEY `idx_hai_status_sev` (`status`, `severity`),
                KEY `idx_hai_user` (`user_id`, `created_at`),
                KEY `idx_hai_endpoint` (`endpoint_key`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_api_incident_events' => "CREATE TABLE IF NOT EXISTS `hacos_api_incident_events` (
                `id` VARCHAR(36) NOT NULL,
                `incident_id` VARCHAR(36) NOT NULL,
                `step_number` INT NOT NULL DEFAULT 1,
                `step_name` VARCHAR(64) NOT NULL,
                `actor_type` VARCHAR(32) NOT NULL DEFAULT 'system',
                `actor_id` VARCHAR(64) NULL,
                `actor_code` VARCHAR(48) NULL,
                `event_type` VARCHAR(64) NOT NULL,
                `message` TEXT NOT NULL,
                `evidence_json` JSON NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_haie_incident_time` (`incident_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        $res = self::applyHacosDdlMap($db, $ddls);
        try {
            $db->execute("ALTER TABLE `hacos_commercial_services` MODIFY COLUMN `category` ENUM('text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal', 'telecom', 'bills', 'cable', 'education', 'identity', 'printing') NOT NULL DEFAULT 'text'");
        } catch (Throwable) {
        }
        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhase5aApiOpsSchema');
        }
        return $res;
    }

    /**
     * Phase R — Customer Developer Portal profiles and doc feedback tables.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseRDevPortalSchema(Database $db, bool $quiet = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseRDevPortalSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_developer_portal_profiles' => "CREATE TABLE IF NOT EXISTS `hacos_developer_portal_profiles` (
                `id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `api_account_id` VARCHAR(36) NULL,
                `organization_name` VARCHAR(160) NULL,
                `website_url` VARCHAR(255) NULL,
                `primary_use_case` VARCHAR(255) NULL,
                `technical_contact_email` VARCHAR(191) NULL,
                `webhook_default_url` VARCHAR(255) NULL,
                `terms_version` VARCHAR(32) NOT NULL DEFAULT '2026-12-v1',
                `terms_accepted_at` DATETIME NULL,
                `onboarding_step` ENUM('profile', 'terms', 'sandbox_app', 'ready') NOT NULL DEFAULT 'profile',
                `portal_status` ENUM('pending', 'sandbox_active', 'production_requested', 'suspended') NOT NULL DEFAULT 'pending',
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hdpp_user` (`user_id`),
                KEY `idx_hdpp_acct` (`api_account_id`),
                KEY `idx_hdpp_status` (`portal_status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_developer_doc_feedback' => "CREATE TABLE IF NOT EXISTS `hacos_developer_doc_feedback` (
                `id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `endpoint_key` VARCHAR(120) NULL,
                `rating` TINYINT NOT NULL,
                `category` ENUM('clarity', 'accuracy', 'bug_report', 'feature_request', 'support') NOT NULL DEFAULT 'clarity',
                `comment` TEXT NULL,
                `support_ticket_id` VARCHAR(36) NULL,
                `status` ENUM('open', 'reviewed', 'resolved') NOT NULL DEFAULT 'open',
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hddf_user` (`user_id`),
                KEY `idx_hddf_endpoint` (`endpoint_key`),
                KEY `idx_hddf_status` (`status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];
        $__stampRes = self::applyHacosDdlMap($db, $ddls);
        if (empty($__stampRes['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseRDevPortalSchema');
        }
        return $__stampRes;
    }

    /**
     * Phase S — Commercial Billing, Plans, Subscriptions, Usage Rating & Invoices.
     * ZERO competing wallet or ledger: live settlements reference authoritative `transactions` & `wallet_ledger`.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseSBillingSchema(Database $db, bool $quiet = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseSBillingSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_commercial_plans' => "CREATE TABLE IF NOT EXISTS `hacos_commercial_plans` (
                `id` VARCHAR(36) NOT NULL,
                `plan_code` VARCHAR(64) NOT NULL,
                `plan_name` VARCHAR(120) NOT NULL,
                `description` VARCHAR(255) NULL,
                `billing_cycle` ENUM('monthly', 'quarterly', 'annual', 'payg') NOT NULL DEFAULT 'monthly',
                `base_fee_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `included_requests` INT NOT NULL DEFAULT 0,
                `overage_unit_ngn` DECIMAL(12,2) NOT NULL DEFAULT 25.00,
                `default_discount_pct` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                `rpm_limit` INT NOT NULL DEFAULT 30,
                `status` ENUM('draft', 'active', 'paused', 'archived') NOT NULL DEFAULT 'paused',
                `effective_date` DATE NOT NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcpl_code` (`plan_code`),
                KEY `idx_hcpl_status` (`status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_commercial_subscriptions' => "CREATE TABLE IF NOT EXISTS `hacos_commercial_subscriptions` (
                `id` VARCHAR(36) NOT NULL,
                `api_account_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `plan_id` VARCHAR(36) NOT NULL,
                `plan_code` VARCHAR(64) NOT NULL,
                `period_key` VARCHAR(16) NOT NULL,
                `included_requests_snapshot` INT NOT NULL DEFAULT 0,
                `requests_consumed` INT NOT NULL DEFAULT 0,
                `overage_requests` INT NOT NULL DEFAULT 0,
                `custom_discount_pct` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                `status` ENUM('active', 'paused', 'cancelled', 'expired') NOT NULL DEFAULT 'active',
                `started_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `expires_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcs_acct_period` (`api_account_id`, `period_key`),
                KEY `idx_hcs_user` (`user_id`),
                KEY `idx_hcs_plan` (`plan_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_billing_usage_records' => "CREATE TABLE IF NOT EXISTS `hacos_billing_usage_records` (
                `id` VARCHAR(36) NOT NULL,
                `api_account_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `source_request_id` VARCHAR(64) NOT NULL,
                `service_code` VARCHAR(80) NOT NULL,
                `period_key` VARCHAR(16) NOT NULL,
                `units_consumed` INT NOT NULL DEFAULT 1,
                `covered_by_allowance` TINYINT(1) NOT NULL DEFAULT 0,
                `billing_mode` ENUM('sandbox_dry_run', 'live_wallet', 'statement_only') NOT NULL DEFAULT 'sandbox_dry_run',
                `external_provider_cost_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `internal_operational_cost_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `gross_list_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `discount_amount_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `net_billable_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `gross_margin_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `wallet_transaction_id` VARCHAR(64) NULL,
                `invoice_id` VARCHAR(36) NULL,
                `reconciliation_status` ENUM('unbilled', 'sandbox_exempt', 'invoiced', 'reconciled', 'variance_flagged') NOT NULL DEFAULT 'unbilled',
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hbur_acct_req` (`api_account_id`, `source_request_id`),
                KEY `idx_hbur_user_period` (`user_id`, `period_key`),
                KEY `idx_hbur_invoice` (`invoice_id`),
                KEY `idx_hbur_tx` (`wallet_transaction_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_commercial_invoices' => "CREATE TABLE IF NOT EXISTS `hacos_commercial_invoices` (
                `id` VARCHAR(36) NOT NULL,
                `invoice_number` VARCHAR(64) NOT NULL,
                `api_account_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `period_key` VARCHAR(16) NOT NULL,
                `currency_code` CHAR(3) NOT NULL DEFAULT 'NGN',
                `base_fee_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `usage_subtotal_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `discount_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `net_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `provider_cost_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `internal_cost_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `gross_margin_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `wallet_settled_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `authoritative_wallet_tx_id` VARCHAR(64) NULL,
                `status` ENUM('draft', 'issued', 'paid', 'void') NOT NULL DEFAULT 'draft',
                `issued_at` DATETIME NULL,
                `paid_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hci_number` (`invoice_number`),
                KEY `idx_hci_acct_period` (`api_account_id`, `period_key`),
                KEY `idx_hci_user` (`user_id`),
                KEY `idx_hci_status` (`status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_commercial_invoice_items' => "CREATE TABLE IF NOT EXISTS `hacos_commercial_invoice_items` (
                `id` VARCHAR(36) NOT NULL,
                `invoice_id` VARCHAR(36) NOT NULL,
                `line_type` ENUM('base_fee', 'usage_overage', 'discount', 'adjustment') NOT NULL DEFAULT 'usage_overage',
                `service_code` VARCHAR(80) NOT NULL,
                `description` VARCHAR(255) NOT NULL,
                `quantity` INT NOT NULL DEFAULT 1,
                `unit_price_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `line_total_ngn` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hcii_invoice` (`invoice_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        $res = self::applyHacosDdlMap($db, $ddls);

        try {
            $cntRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM `hacos_commercial_plans`');
            if ((int)($cntRow['cnt'] ?? 0) === 0) {
                $db->execute(
                    "INSERT IGNORE INTO `hacos_commercial_plans`
                     (`id`, `plan_code`, `plan_name`, `description`, `billing_cycle`, `base_fee_ngn`, `included_requests`, `overage_unit_ngn`, `default_discount_pct`, `rpm_limit`, `status`, `effective_date`)
                     VALUES
                     ('hcpl_payg', 'PAYG', 'Pay-As-You-Go API', 'Zero monthly fee; billed per request once live wallet billing is authorized.', 'payg', 0.00, 0, 25.00, 0.00, 30, 'paused', '2026-12-01'),
                     ('hcpl_growth', 'GROWTH_NG', 'Growth Partner Plan', 'Includes 2,500 monthly API requests and 10% overage discount.', 'monthly', 15000.00, 2500, 20.00, 10.00, 60, 'paused', '2026-12-01'),
                     ('hcpl_ent', 'ENTERPRISE_NG', 'Enterprise SLA Plan', 'Includes 20,000 monthly API requests, 20% discount, and elevated RPM.', 'monthly', 75000.00, 20000, 15.00, 20.00, 120, 'paused', '2026-12-01')"
                );
                $res['applied'][] = 'seed:hacos_commercial_plans';
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'seed:hacos_commercial_plans => ' . $e->getMessage();
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseSBillingSchema');
        }
        return $res;
    }

    /**
     * Phase T — Reporting, Schedules, Workflow Automation & Dead-Letter Queue.
     * ZERO duplicate wallet, ledger, payment, customer, or task tables.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseTReportingAutomationSchema(Database $db, bool $quiet = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseTReportingAutomationSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_report_definitions' => "CREATE TABLE IF NOT EXISTS `hacos_report_definitions` (
                `id` VARCHAR(36) NOT NULL,
                `definition_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(160) NOT NULL,
                `audience` ENUM('executive', 'department', 'finance', 'operations', 'compliance', 'technology') NOT NULL DEFAULT 'executive',
                `cadence` ENUM('daily', 'weekly', 'monthly', 'event_driven', 'custom') NOT NULL DEFAULT 'daily',
                `department_code` VARCHAR(32) NULL,
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `selected_metrics_json` JSON NOT NULL,
                `recipients_json` JSON NULL,
                `export_formats_json` JSON NOT NULL,
                `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hrd_code` (`definition_code`),
                KEY `idx_hrd_dept` (`department_code`),
                KEY `idx_hrd_status` (`status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_reports' => "CREATE TABLE IF NOT EXISTS `hacos_reports` (
                `id` VARCHAR(36) NOT NULL,
                `report_code` VARCHAR(64) NOT NULL,
                `definition_id` VARCHAR(36) NULL,
                `title` VARCHAR(180) NOT NULL,
                `report_type` ENUM('executive_daily', 'executive_weekly', 'executive_monthly', 'department_report', 'event_driven', 'custom_builder') NOT NULL DEFAULT 'executive_daily',
                `audience` ENUM('executive', 'department', 'finance', 'operations', 'compliance', 'technology') NOT NULL DEFAULT 'executive',
                `department_code` VARCHAR(32) NULL,
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `period_key` VARCHAR(32) NOT NULL,
                `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
                `summary_markdown` MEDIUMTEXT NOT NULL,
                `metrics_snapshot_json` JSON NOT NULL,
                `citations_json` JSON NOT NULL,
                `missing_data_flags_json` JSON NOT NULL,
                `schedule_id` VARCHAR(36) NULL,
                `generated_by_user_id` VARCHAR(36) NULL,
                `generated_by_name` VARCHAR(120) NULL,
                `export_count` INT NOT NULL DEFAULT 0,
                `last_exported_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hr_code` (`report_code`),
                KEY `idx_hr_def` (`definition_id`),
                KEY `idx_hr_dept_period` (`department_code`, `period_key`),
                KEY `idx_hr_type` (`report_type`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_automation_schedules' => "CREATE TABLE IF NOT EXISTS `hacos_automation_schedules` (
                `id` VARCHAR(36) NOT NULL,
                `schedule_code` VARCHAR(64) NOT NULL,
                `name` VARCHAR(160) NOT NULL,
                `schedule_kind` ENUM('report_generation', 'workflow_trigger', 'compliance_check') NOT NULL DEFAULT 'report_generation',
                `target_id` VARCHAR(64) NOT NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `cadence` ENUM('daily', 'weekly', 'monthly', 'interval_minutes', 'event_driven') NOT NULL DEFAULT 'daily',
                `cron_expression` VARCHAR(64) NOT NULL DEFAULT '0 8 * * *',
                `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
                `run_hour` TINYINT UNSIGNED NOT NULL DEFAULT 8,
                `run_minute` TINYINT UNSIGNED NOT NULL DEFAULT 0,
                `day_of_week` TINYINT UNSIGNED NULL,
                `day_of_month` TINYINT UNSIGNED NULL,
                `interval_minutes` INT NULL,
                `missed_job_policy` ENUM('run_once_catchup', 'skip_to_next') NOT NULL DEFAULT 'run_once_catchup',
                `missed_runs_recovered` INT NOT NULL DEFAULT 0,
                `last_period_window_key` VARCHAR(64) NULL,
                `last_run_at_utc` DATETIME NULL,
                `next_run_at_utc` DATETIME NULL,
                `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_has_code` (`schedule_code`),
                KEY `idx_has_dept_status` (`department_code`, `status`),
                KEY `idx_has_next_run` (`next_run_at_utc`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_automation_workflows' => "CREATE TABLE IF NOT EXISTS `hacos_automation_workflows` (
                `id` VARCHAR(36) NOT NULL,
                `workflow_code` VARCHAR(64) NOT NULL,
                `name` VARCHAR(160) NOT NULL,
                `version` INT NOT NULL DEFAULT 1,
                `owner_user_id` VARCHAR(36) NULL,
                `owner_role` VARCHAR(64) NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `trigger_type` ENUM('manual', 'scheduled', 'event_driven') NOT NULL DEFAULT 'manual',
                `action_type` VARCHAR(64) NOT NULL DEFAULT 'generate_brief',
                `input_schema_json` JSON NOT NULL,
                `required_permission` VARCHAR(100) NOT NULL DEFAULT 'hacos.automation.execute',
                `requires_approval` TINYINT(1) NOT NULL DEFAULT 1,
                `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 2,
                `ai_governed` TINYINT(1) NOT NULL DEFAULT 0,
                `ai_guardrail_mode` ENUM('advisory_only', 'approval_required', 'restricted_block') NOT NULL DEFAULT 'approval_required',
                `retry_max_attempts` TINYINT UNSIGNED NOT NULL DEFAULT 3,
                `timeout_seconds` INT NOT NULL DEFAULT 30,
                `budget_cap_usd` DECIMAL(12,4) NOT NULL DEFAULT 0.2500,
                `failure_route` ENUM('dead_letter', 'escalate_cos', 'halt') NOT NULL DEFAULT 'dead_letter',
                `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_haw_code` (`workflow_code`),
                KEY `idx_haw_dept_status` (`department_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_automation_runs' => "CREATE TABLE IF NOT EXISTS `hacos_automation_runs` (
                `id` VARCHAR(36) NOT NULL,
                `run_code` VARCHAR(64) NOT NULL,
                `workflow_id` VARCHAR(36) NULL,
                `schedule_id` VARCHAR(36) NULL,
                `idempotency_key` VARCHAR(140) NOT NULL,
                `trigger_source` ENUM('manual', 'schedule_catchup', 'schedule_window', 'event_trigger', 'dlq_replay') NOT NULL DEFAULT 'manual',
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `status` ENUM('pending_approval', 'queued', 'running', 'completed', 'retrying', 'dead_lettered', 'blocked', 'cancelled') NOT NULL DEFAULT 'queued',
                `attempt_count` TINYINT UNSIGNED NOT NULL DEFAULT 0,
                `max_attempts` TINYINT UNSIGNED NOT NULL DEFAULT 3,
                `approval_id` VARCHAR(36) NULL,
                `approval_status` VARCHAR(32) NULL,
                `estimated_cost_usd` DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
                `input_payload_json` JSON NOT NULL,
                `output_summary_json` JSON NULL,
                `error_message` TEXT NULL,
                `started_at` DATETIME NULL,
                `completed_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_har_code` (`run_code`),
                UNIQUE KEY `uq_har_idempotency` (`idempotency_key`),
                KEY `idx_har_wf` (`workflow_id`),
                KEY `idx_har_sched` (`schedule_id`),
                KEY `idx_har_status` (`status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_job_dead_letters' => "CREATE TABLE IF NOT EXISTS `hacos_job_dead_letters` (
                `id` VARCHAR(36) NOT NULL,
                `dlq_code` VARCHAR(64) NOT NULL,
                `source_type` ENUM('automation_run', 'schedule_dispatch', 'report_export') NOT NULL DEFAULT 'automation_run',
                `source_run_id` VARCHAR(36) NULL,
                `workflow_id` VARCHAR(36) NULL,
                `schedule_id` VARCHAR(36) NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `error_code` VARCHAR(64) NOT NULL,
                `error_message` TEXT NOT NULL,
                `payload_snapshot_json` JSON NOT NULL,
                `attempt_count` INT NOT NULL DEFAULT 1,
                `status` ENUM('open', 'replayed', 'resolved', 'discarded') NOT NULL DEFAULT 'open',
                `replayed_run_id` VARCHAR(36) NULL,
                `resolved_by_user_id` VARCHAR(36) NULL,
                `resolved_notes` TEXT NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hjdl_code` (`dlq_code`),
                KEY `idx_hjdl_status` (`status`),
                KEY `idx_hjdl_dept` (`department_code`),
                KEY `idx_hjdl_run` (`source_run_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_report_deliveries' => "CREATE TABLE IF NOT EXISTS `hacos_report_deliveries` (
                `id` VARCHAR(36) NOT NULL,
                `report_id` VARCHAR(36) NOT NULL,
                `report_code` VARCHAR(64) NOT NULL,
                `channel` ENUM('csv_export','pdf_export','json_export','email') NOT NULL,
                `recipient` VARCHAR(255) NULL,
                `status` ENUM('generated','downloaded','sent','failed','not_configured') NOT NULL,
                `file_size_bytes` INT UNSIGNED NOT NULL DEFAULT 0,
                `sha256_hash` CHAR(64) NULL,
                `smtp_response` VARCHAR(500) NULL,
                `error_message` VARCHAR(500) NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                `actor_user_id` VARCHAR(36) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hrdel_report` (`report_id`, `created_at`),
                KEY `idx_hrdel_channel_status` (`channel`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        $res = self::applyHacosDdlMap($db, $ddls);
        $addCols = [
            ['hacos_report_definitions', 'currency', "CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`"],
            ['hacos_reports', 'currency', "CHAR(3) NOT NULL DEFAULT 'NGN' AFTER `country_code`"],
            ['hacos_reports', 'snapshot_sha256', 'CHAR(64) NULL AFTER `metrics_snapshot_json`'],
            ['hacos_reports', 'linked_finance_brief_id', 'VARCHAR(36) NULL AFTER `schedule_id`'],
            ['hacos_reports', 'email_delivery_status', "VARCHAR(32) NOT NULL DEFAULT 'not_sent' AFTER `last_exported_at`"],
            ['hacos_reports', 'last_delivered_at', 'DATETIME NULL AFTER `email_delivery_status`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $res['applied'][] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $res['errors'][] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }

        try {
            $cntRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM `hacos_report_definitions`');
            if ((int)($cntRow['cnt'] ?? 0) === 0) {
                $db->execute(
                    "INSERT IGNORE INTO `hacos_report_definitions`
                     (`id`, `definition_code`, `title`, `audience`, `cadence`, `department_code`, `country_code`, `selected_metrics_json`, `recipients_json`, `export_formats_json`, `status`)
                     VALUES
                     ('hrd_exec_daily', 'EXEC_DAILY_DIGEST', 'Executive Daily Operations & Governance Digest', 'executive', 'daily', 'EXEC', 'NG', '[\"active_users\",\"settled_revenue_ngn\",\"open_alerts\",\"pending_approvals\",\"project_tasks\",\"ai_budget_utilization\"]', '[\"ceo\",\"chief_of_staff\"]', '[\"csv\",\"pdf\",\"json\"]', 'active'),
                     ('hrd_fin_weekly', 'FIN_WEEKLY_AUDIT', 'Weekly Treasury, Billing & Reconciliation Report', 'finance', 'weekly', 'FIN', 'NG', '[\"settled_revenue_ngn\",\"pending_funding_requests\",\"open_finance_discrepancies\",\"commercial_invoices\"]', '[\"ceo\",\"finance_head\",\"auditor\"]', '[\"csv\",\"pdf\",\"json\"]', 'active'),
                     ('hrd_ops_monthly', 'OPS_MONTHLY_SLA', 'Monthly Department Fulfilment & SLA Performance', 'operations', 'monthly', 'OPS', 'NG', '[\"department_tasks\",\"overdue_tasks\",\"outbound_provider_health\",\"knowledge_freshness\"]', '[\"chief_of_staff\",\"ops_head\"]', '[\"csv\",\"pdf\",\"json\"]', 'active')"
                );
                $db->execute(
                    "INSERT IGNORE INTO `hacos_automation_schedules`
                     (`id`, `schedule_code`, `name`, `schedule_kind`, `target_id`, `department_code`, `country_code`, `cadence`, `cron_expression`, `timezone`, `run_hour`, `run_minute`, `day_of_week`, `missed_job_policy`, `status`)
                     VALUES
                     ('has_exec_0800', 'SCHED_EXEC_0800_WAT', '08:00 WAT Executive Daily Digest', 'report_generation', 'hrd_exec_daily', 'EXEC', 'NG', 'daily', '0 8 * * *', 'Africa/Lagos', 8, 0, NULL, 'run_once_catchup', 'active'),
                     ('has_fin_mon', 'SCHED_FIN_MON_0800', 'Monday 08:00 WAT Finance Audit Snapshot', 'report_generation', 'hrd_fin_weekly', 'FIN', 'NG', 'weekly', '0 8 * * 1', 'Africa/Lagos', 8, 0, 1, 'run_once_catchup', 'active')"
                );
                $db->execute(
                    "INSERT IGNORE INTO `hacos_automation_workflows`
                     (`id`, `workflow_code`, `name`, `version`, `owner_role`, `department_code`, `country_code`, `trigger_type`, `action_type`, `input_schema_json`, `required_permission`, `requires_approval`, `approval_tier`, `ai_governed`, `ai_guardrail_mode`, `retry_max_attempts`, `timeout_seconds`, `budget_cap_usd`, `failure_route`, `status`)
                     VALUES
                     ('haw_exec_brief', 'WF_EXEC_REPORT_PUBLISH', 'Executive Digest Snapshot & Governance Check', 1, 'chief_of_staff', 'EXEC', 'NG', 'scheduled', 'generate_executive_report', '{\"required\":[\"period_key\"],\"properties\":{\"period_key\":{\"type\":\"string\"},\"department_code\":{\"type\":\"string\"}}}', 'hacos.automation.execute', 0, 1, 0, 'advisory_only', 3, 30, 0.0000, 'dead_letter', 'active'),
                     ('haw_ai_ops_triage', 'WF_AI_OPS_ESCALATION', 'AI-Assisted Operations SLA Escalation Review', 1, 'dept_head', 'OPS', 'NG', 'event_driven', 'ops_sla_escalation_review', '{\"required\":[\"department_code\"],\"properties\":{\"department_code\":{\"type\":\"string\"},\"reason\":{\"type\":\"string\"}}}', 'hacos.automation.execute', 1, 2, 1, 'approval_required', 3, 45, 0.2500, 'dead_letter', 'active')"
                );
                $res['applied'][] = 'seed:hacos_phase_t_reporting_automation';
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'seed:hacos_phase_t_reporting_automation => ' . $e->getMessage();
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseTReportingAutomationSchema');
        }
        return $res;
    }

    /**
     * Phase U — Security, Privacy & Compliance Hardening.
     * Strictly additive tables preserving users, wallets, transactions, hacos_approvals, and hacos_audit_events.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseUSecurityComplianceSchema(Database $db, bool $quiet = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseUSecurityComplianceSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_security_events' => "CREATE TABLE IF NOT EXISTS `hacos_security_events` (
                `id` VARCHAR(36) NOT NULL,
                `event_code` VARCHAR(64) NOT NULL,
                `category` ENUM('secret_redaction', 'pii_exfiltration_block', 'prompt_injection', 'rbac_violation', 'session_anomaly', 'posture_scan') NOT NULL DEFAULT 'posture_scan',
                `severity` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `action_taken` ENUM('blocked', 'redacted', 'flagged', 'allowed_sanitized') NOT NULL DEFAULT 'blocked',
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'SEC',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `actor_user_id` VARCHAR(36) NULL,
                `summary` VARCHAR(255) NOT NULL,
                `redacted_payload_json` JSON NOT NULL,
                `status` ENUM('open', 'mitigated', 'resolved') NOT NULL DEFAULT 'open',
                `resolved_by_user_id` VARCHAR(36) NULL,
                `resolved_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hse_code` (`event_code`),
                KEY `idx_hse_cat_sev` (`category`, `severity`),
                KEY `idx_hse_status` (`status`),
                KEY `idx_hse_dept` (`department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_privacy_data_flows' => "CREATE TABLE IF NOT EXISTS `hacos_privacy_data_flows` (
                `id` VARCHAR(36) NOT NULL,
                `flow_code` VARCHAR(64) NOT NULL,
                `name` VARCHAR(160) NOT NULL,
                `source_table` VARCHAR(80) NOT NULL,
                `destination_type` ENUM('internal_console', 'ai_vendor', 'customer_portal', 'audit_ledger', 'export_bundle') NOT NULL DEFAULT 'internal_console',
                `pii_fields_json` JSON NOT NULL,
                `redaction_mode` ENUM('mask_partial', 'strict_redact', 'block_transmission', 'read_only_masked') NOT NULL DEFAULT 'strict_redact',
                `ai_vendor_pii_blocked` TINYINT(1) NOT NULL DEFAULT 1,
                `retention_days` INT NOT NULL DEFAULT 365,
                `lawful_basis` VARCHAR(120) NOT NULL DEFAULT 'NDPA Art. 25 Contract & Legal Obligation',
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'COMP',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
                `last_verified_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpdf_code` (`flow_code`),
                KEY `idx_hpdf_dest` (`destination_type`),
                KEY `idx_hpdf_status` (`status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_compliance_evidence' => "CREATE TABLE IF NOT EXISTS `hacos_compliance_evidence` (
                `id` VARCHAR(36) NOT NULL,
                `evidence_code` VARCHAR(64) NOT NULL,
                `framework` ENUM('NDPA_NG', 'CBN_FIN', 'ISO_27001', 'OWASP_ASVS', 'INTERNAL_GOV') NOT NULL DEFAULT 'NDPA_NG',
                `control_ref` VARCHAR(64) NOT NULL,
                `title` VARCHAR(180) NOT NULL,
                `owner_role` VARCHAR(64) NOT NULL DEFAULT 'compliance_officer',
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'COMP',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `verification_status` ENUM('verified', 'in_review', 'gap_flagged', 'expired') NOT NULL DEFAULT 'in_review',
                `evidence_summary` TEXT NOT NULL,
                `artifact_ref` VARCHAR(255) NULL,
                `verified_by_user_id` VARCHAR(36) NULL,
                `verified_at` DATETIME NULL,
                `next_review_due_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hce_code` (`evidence_code`),
                KEY `idx_hce_fw_status` (`framework`, `verification_status`),
                KEY `idx_hce_dept` (`department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_access_reviews' => "CREATE TABLE IF NOT EXISTS `hacos_access_reviews` (
                `id` VARCHAR(36) NOT NULL,
                `review_code` VARCHAR(64) NOT NULL,
                `target_type` ENUM('human_user', 'ai_employee', 'api_account', 'service_role') NOT NULL DEFAULT 'human_user',
                `target_id` VARCHAR(64) NOT NULL,
                `target_label` VARCHAR(160) NOT NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'SEC',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `reviewer_user_id` VARCHAR(36) NULL,
                `reviewer_name` VARCHAR(120) NULL,
                `decision` ENUM('pending', 'certified', 'revoke_recommended', 'remediate') NOT NULL DEFAULT 'pending',
                `findings_summary` TEXT NOT NULL,
                `reviewed_at` DATETIME NULL,
                `next_due_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_harv_code` (`review_code`),
                KEY `idx_harv_target` (`target_type`, `target_id`),
                KEY `idx_harv_decision` (`decision`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_retention_requests' => "CREATE TABLE IF NOT EXISTS `hacos_retention_requests` (
                `id` VARCHAR(36) NOT NULL,
                `request_code` VARCHAR(64) NOT NULL,
                `request_type` ENUM('dsar_export', 'anonymize', 'retention_archive', 'legal_hold') NOT NULL DEFAULT 'dsar_export',
                `subject_user_id` VARCHAR(36) NULL,
                `subject_email_masked` VARCHAR(160) NOT NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'COMP',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `lawful_basis` VARCHAR(160) NOT NULL,
                `status` ENUM('pending_approval', 'approved', 'completed', 'rejected', 'blocked_legal_hold') NOT NULL DEFAULT 'pending_approval',
                `approval_id` VARCHAR(36) NULL,
                `approval_status` VARCHAR(32) NULL,
                `redacted_export_json` JSON NULL,
                `requested_by_user_id` VARCHAR(36) NULL,
                `completed_by_user_id` VARCHAR(36) NULL,
                `notes` TEXT NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hrr_code` (`request_code`),
                KEY `idx_hrr_subject` (`subject_user_id`),
                KEY `idx_hrr_status` (`status`),
                KEY `idx_hrr_type` (`request_type`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        $res = self::applyHacosDdlMap($db, $ddls);

        try {
            $cntRow = $db->fetchOne('SELECT COUNT(*) AS cnt FROM `hacos_privacy_data_flows`');
            if ((int)($cntRow['cnt'] ?? 0) === 0) {
                $db->execute(
                    "INSERT IGNORE INTO `hacos_privacy_data_flows`
                     (`id`, `flow_code`, `name`, `source_table`, `destination_type`, `pii_fields_json`, `redaction_mode`, `ai_vendor_pii_blocked`, `retention_days`, `lawful_basis`, `department_code`, `country_code`, `status`)
                     VALUES
                     ('hpdf_ai_vendor_dlp', 'FLOW_AI_VENDOR_DLP', 'AI Vendor Payload PII & Secret Redaction Gate', 'users,tickets,knowledge', 'ai_vendor', '[\"nin\",\"bvn\",\"password\",\"api_key\",\"jwt\",\"phone\",\"email\"]', 'strict_redact', 1, 90, 'NDPA Data Minimization & AI Vendor Boundary', 'SEC', 'NG', 'active'),
                     ('hpdf_dsar_export', 'FLOW_DSAR_SUBJECT_EXPORT', 'NDPA Subject Access Export (Secret-Stripped)', 'users,wallets,transactions', 'export_bundle', '[\"nin_masked\",\"bvn_masked\",\"email_masked\",\"phone_masked\"]', 'mask_partial', 1, 2555, 'NDPA Part IV Data Subject Access Right', 'COMP', 'NG', 'active'),
                     ('hpdf_audit_chain', 'FLOW_AUDIT_HASH_CHAIN', 'Tamper-Evident SHA-256 Governance Audit Ledger', 'hacos_audit_events', 'audit_ledger', '[\"secrets_redacted\",\"tokens_redacted\"]', 'strict_redact', 1, 2555, 'CBN Financial & Corporate Audit Retention (7 Years)', 'AUD', 'NG', 'active')"
                );
                $db->execute(
                    "INSERT IGNORE INTO `hacos_compliance_evidence`
                     (`id`, `evidence_code`, `framework`, `control_ref`, `title`, `owner_role`, `department_code`, `country_code`, `verification_status`, `evidence_summary`, `artifact_ref`)
                     VALUES
                     ('hce_ndpa_min', 'EVD_NDPA_MINIMIZATION', 'NDPA_NG', 'NDPA-24', 'AI Vendor Raw NIN/BVN & Credential Exfiltration Block', 'compliance_officer', 'COMP', 'NG', 'verified', 'HacosSecurityComplianceService fail-closes raw 11-digit NIN/BVN and secret patterns targeting ai_vendor flows.', 'backend/services/Hacos/HacosSecurityComplianceService.php'),
                     ('hce_cbn_ledger', 'EVD_CBN_LEDGER_LOCK', 'CBN_FIN', 'CBN-FIN-03', 'Zero Duplicate Ledger & Non-Mutation AI Boundary', 'finance_head', 'FIN', 'NG', 'verified', 'AI actors and non-approved workflows remain hard-blocked from mutating users, wallets, or wallet_ledger directly.', 'docs/hacos/security-threat-model.md'),
                     ('hce_owasp_llm', 'EVD_OWASP_LLM01', 'OWASP_ASVS', 'LLM01-LLM06', 'Prompt Injection Defense & Secret Redaction Scanner', 'security_lead', 'SEC', 'NG', 'verified', 'Zero-width normalization, instruction-override pattern scan, and secret masking enforced on untrusted inputs.', 'backend/services/Hacos/HacosKnowledgeService.php')"
                );
                $res['applied'][] = 'seed:hacos_phase_u_security_compliance';
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'seed:hacos_phase_u_security_compliance => ' . $e->getMessage();
        }

        $addCols = [
            ['hacos_security_events', 'source_channel', "VARCHAR(48) NOT NULL DEFAULT 'api' AFTER `action_taken`"],
            ['hacos_audit_events', 'payload_canonical_sha256', 'CHAR(64) NULL AFTER `event_hash`'],
            ['hacos_audit_events', 'hash_version', 'VARCHAR(16) NULL AFTER `payload_canonical_sha256`'],
            ['hacos_compliance_evidence', 'last_test_result_json', 'JSON NULL AFTER `artifact_ref`'],
            ['hacos_compliance_evidence', 'last_tested_at', 'DATETIME NULL AFTER `last_test_result_json`'],
            ['hacos_retention_requests', 'identity_verified_at', 'DATETIME NULL AFTER `subject_email_masked`'],
            ['hacos_retention_requests', 'identity_verified_by', 'VARCHAR(36) NULL AFTER `identity_verified_at`'],
            ['hacos_retention_requests', 'data_discovery_json', 'JSON NULL AFTER `redacted_export_json`'],
            ['hacos_retention_requests', 'retention_exceptions_json', 'JSON NULL AFTER `data_discovery_json`'],
            ['hacos_retention_requests', 'decided_at', 'DATETIME NULL AFTER `completed_by_user_id`'],
            ['hacos_retention_requests', 'decision_note', 'VARCHAR(500) NULL AFTER `decided_at`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $res['applied'][] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $res['errors'][] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseUSecurityComplianceSchema');
        }
        return $res;
    }

    /**
     * Phase V — Performance, Reliability & Resilience.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseVResilienceSchema(Database $db, bool $quiet = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseVResilienceSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_resilience_drills' => "CREATE TABLE IF NOT EXISTS `hacos_resilience_drills` (
                `id` VARCHAR(36) NOT NULL,
                `drill_code` VARCHAR(64) NOT NULL,
                `drill_type` ENUM('circuit_breaker', 'backpressure_shed', 'graceful_degradation', 'queue_recovery') NOT NULL DEFAULT 'circuit_breaker',
                `target_component` VARCHAR(96) NOT NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'TECH',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `injected_fault_rate` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
                `requests_total` INT NOT NULL DEFAULT 0,
                `requests_shed` INT NOT NULL DEFAULT 0,
                `recovered_cleanly` TINYINT(1) NOT NULL DEFAULT 1,
                `degraded_mode_active` TINYINT(1) NOT NULL DEFAULT 0,
                `notes` TEXT NOT NULL,
                `executed_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hrd_v_code` (`drill_code`),
                KEY `idx_hrd_v_type` (`drill_type`),
                KEY `idx_hrd_v_dept` (`department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_performance_benchmarks' => "CREATE TABLE IF NOT EXISTS `hacos_performance_benchmarks` (
                `id` VARCHAR(36) NOT NULL,
                `benchmark_code` VARCHAR(64) NOT NULL,
                `workload_name` VARCHAR(140) NOT NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'TECH',
                `concurrency` INT NOT NULL DEFAULT 1,
                `total_requests` INT NOT NULL DEFAULT 1,
                `success_count` INT NOT NULL DEFAULT 0,
                `shed_count` INT NOT NULL DEFAULT 0,
                `p50_ms` DECIMAL(10,3) NOT NULL DEFAULT 0.000,
                `p95_ms` DECIMAL(10,3) NOT NULL DEFAULT 0.000,
                `p99_ms` DECIMAL(10,3) NOT NULL DEFAULT 0.000,
                `throughput_rps` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
                `memory_mb` DECIMAL(10,2) NOT NULL DEFAULT 0.00,
                `environment` ENUM('local', 'ci', 'staging') NOT NULL DEFAULT 'local',
                `executed_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpb_code` (`benchmark_code`),
                KEY `idx_hpb_workload` (`workload_name`),
                KEY `idx_hpb_dept` (`department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        $res = self::applyHacosDdlMap($db, $ddls);
        $indexSpecs = [
            ['hacos_audit_events', 'idx_hae_country_status_time', 'ALTER TABLE hacos_audit_events ADD INDEX idx_hae_country_status_time (country_code, result_status, created_at_utc)'],
            ['hacos_approvals', 'idx_hap_status_tier_created', 'ALTER TABLE hacos_approvals ADD INDEX idx_hap_status_tier_created (status, tier, created_at)'],
            ['hacos_automation_runs', 'idx_har_dept_status_created', 'ALTER TABLE hacos_automation_runs ADD INDEX idx_har_dept_status_created (department_code, status, created_at)'],
            ['hacos_security_events', 'idx_hse_dept_status_created', 'ALTER TABLE hacos_security_events ADD INDEX idx_hse_dept_status_created (department_code, status, created_at)'],
        ];
        foreach ($indexSpecs as [$tbl, $idx, $alterSql]) {
            try {
                $tblExists = $db->fetchOne('SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [$tbl]);
                if ((int)($tblExists['cnt'] ?? 0) === 0) {
                    continue;
                }
                $idxExists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
                    [$tbl, $idx]
                );
                if ((int)($idxExists['cnt'] ?? 0) === 0) {
                    $db->execute($alterSql);
                    $res['applied'][] = 'index:' . $tbl . '.' . $idx;
                }
            } catch (Throwable $e) {
                $res['errors'][] = 'index:' . $tbl . '.' . $idx . ' => ' . $e->getMessage();
            }
        }
        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseVResilienceSchema');
        }
        return $res;
    }

    /**
     * Phase X — Production Operations & Continuous Improvement.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseXOperationsSchema(Database $db, bool $quiet = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseXOperationsSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_ops_incidents' => "CREATE TABLE IF NOT EXISTS `hacos_ops_incidents` (
                `id` VARCHAR(36) NOT NULL,
                `incident_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(180) NOT NULL,
                `severity` ENUM('sev1', 'sev2', 'sev3', 'sev4') NOT NULL DEFAULT 'sev3',
                `status` ENUM('open', 'investigating', 'mitigated', 'resolved', 'closed') NOT NULL DEFAULT 'open',
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'OPS',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `affected_component` VARCHAR(120) NOT NULL,
                `summary` TEXT NOT NULL,
                `postmortem_id` VARCHAR(36) NULL,
                `postmortem_required` TINYINT(1) NOT NULL DEFAULT 0,
                `opened_by_user_id` VARCHAR(36) NULL,
                `resolved_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hoi_code` (`incident_code`),
                KEY `idx_hoi_sev_status` (`severity`, `status`),
                KEY `idx_hoi_dept` (`department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_ops_postmortems' => "CREATE TABLE IF NOT EXISTS `hacos_ops_postmortems` (
                `id` VARCHAR(36) NOT NULL,
                `postmortem_code` VARCHAR(64) NOT NULL,
                `incident_id` VARCHAR(36) NOT NULL,
                `title` VARCHAR(180) NOT NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'OPS',
                `root_cause_summary` TEXT NOT NULL,
                `impact_summary` TEXT NOT NULL,
                `action_items_json` JSON NOT NULL,
                `blameless_verified` TINYINT(1) NOT NULL DEFAULT 1,
                `status` ENUM('draft', 'review', 'published') NOT NULL DEFAULT 'published',
                `author_user_id` VARCHAR(36) NULL,
                `published_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hop_code` (`postmortem_code`),
                KEY `idx_hop_incident` (`incident_id`),
                KEY `idx_hop_dept` (`department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_change_records' => "CREATE TABLE IF NOT EXISTS `hacos_change_records` (
                `id` VARCHAR(36) NOT NULL,
                `change_code` VARCHAR(64) NOT NULL,
                `title` VARCHAR(180) NOT NULL,
                `change_type` ENUM('config', 'migration', 'deployment', 'security_patch', 'ai_policy') NOT NULL DEFAULT 'config',
                `target_environment` ENUM('local', 'staging', 'production') NOT NULL DEFAULT 'staging',
                `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'TECH',
                `rollback_plan` TEXT NOT NULL,
                `verification_evidence` TEXT NULL,
                `approval_id` VARCHAR(36) NULL,
                `approval_tier` TINYINT UNSIGNED NOT NULL DEFAULT 2,
                `approval_status` ENUM('not_required', 'pending', 'approved', 'rejected') NOT NULL DEFAULT 'not_required',
                `status` ENUM('draft', 'pending_approval', 'approved', 'executed', 'rolled_back', 'rejected') NOT NULL DEFAULT 'draft',
                `requested_by_user_id` VARCHAR(36) NULL,
                `executed_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcr_code` (`change_code`),
                KEY `idx_hcr_env_status` (`target_environment`, `status`),
                KEY `idx_hcr_dept` (`department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_release_records' => "CREATE TABLE IF NOT EXISTS `hacos_release_records` (
                `id` VARCHAR(36) NOT NULL,
                `release_code` VARCHAR(64) NOT NULL,
                `version_tag` VARCHAR(64) NOT NULL,
                `target_environment` ENUM('staging', 'production') NOT NULL DEFAULT 'staging',
                `change_record_id` VARCHAR(36) NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'TECH',
                `test_suite_summary` TEXT NOT NULL,
                `tests_passed_count` INT NOT NULL DEFAULT 0,
                `tests_failed_count` INT NOT NULL DEFAULT 0,
                `rollback_snapshot_ref` VARCHAR(160) NULL,
                `status` ENUM('prepared', 'staged', 'verified', 'approved', 'released', 'rolled_back') NOT NULL DEFAULT 'prepared',
                `released_by_user_id` VARCHAR(36) NULL,
                `released_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hrr_code` (`release_code`),
                KEY `idx_hrr_env_status` (`target_environment`, `status`),
                KEY `idx_hrr_change` (`change_record_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_periodic_reviews' => "CREATE TABLE IF NOT EXISTS `hacos_periodic_reviews` (
                `id` VARCHAR(36) NOT NULL,
                `review_code` VARCHAR(64) NOT NULL,
                `review_type` ENUM('access_audit', 'ai_provider_audit', 'backup_restore_drill', 'cost_efficiency', 'security_posture') NOT NULL DEFAULT 'access_audit',
                `title` VARCHAR(180) NOT NULL,
                `department_code` VARCHAR(32) NOT NULL DEFAULT 'OPS',
                `owner_role` VARCHAR(64) NOT NULL DEFAULT 'chief_of_staff',
                `cadence_days` INT NOT NULL DEFAULT 30,
                `last_completed_at` DATETIME NULL,
                `next_due_at` DATETIME NOT NULL,
                `status` ENUM('scheduled', 'due_soon', 'overdue', 'completed') NOT NULL DEFAULT 'scheduled',
                `findings_notes` TEXT NULL,
                `completed_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hpr_code` (`review_code`),
                KEY `idx_hpr_type_status` (`review_type`, `status`),
                KEY `idx_hpr_dept` (`department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        $res = self::applyHacosDdlMap($db, $ddls);
        try {
            $db->execute("INSERT IGNORE INTO `hacos_periodic_reviews` (`id`, `review_code`, `review_type`, `title`, `department_code`, `owner_role`, `cadence_days`, `next_due_at`, `status`, `findings_notes`) VALUES
                ('hpr_access_90d', 'REV-ACCESS-90D', 'access_audit', 'Quarterly RBAC, CEO Lock & Privileged Scope Review', 'SEC', 'auditor', 90, DATE_ADD(NOW(), INTERVAL 30 DAY), 'scheduled', 'Verify zero non-CEO privilege escalation and revoke stale role overrides.'),
                ('hpr_ai_30d', 'REV-AIPROV-30D', 'ai_provider_audit', 'Monthly AI Provider Cost, Circuit Breaker & DLP Gate Audit', 'TECH', 'chief_of_staff', 30, DATE_ADD(NOW(), INTERVAL 14 DAY), 'scheduled', 'Inspect provider error rates, Runware lock posture, and vendor PII blocking.'),
                ('hpr_backup_14d', 'REV-BACKUP-14D', 'backup_restore_drill', 'Bi-Weekly Staging MySQL Backup & Rollback Restore Verification', 'OPS', 'dept_head', 14, DATE_ADD(NOW(), INTERVAL 7 DAY), 'scheduled', 'Confirm reversible migration rollback scripts restore cleanly on disposable DB.')");
        } catch (Throwable) {
        }
        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseXOperationsSchema');
        }
        return $res;
    }

    /**
     * Phase Y — Scale, Multi-Tenant, Multi-Country, Multi-Currency & Mobile Readiness.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseYScaleMultitenantSchema(Database $db, bool $quiet = false): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosPhaseYScaleMultitenantSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_tenants' => "CREATE TABLE IF NOT EXISTS `hacos_tenants` (
                `id` VARCHAR(36) NOT NULL,
                `tenant_code` VARCHAR(64) NOT NULL,
                `display_name` VARCHAR(160) NOT NULL,
                `legal_entity_name` VARCHAR(180) NOT NULL,
                `primary_country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `default_currency` VARCHAR(8) NOT NULL DEFAULT 'NGN',
                `branding_json` JSON NOT NULL,
                `feature_overrides_json` JSON NOT NULL,
                `settings_json` JSON NOT NULL,
                `usage_limits_json` JSON NOT NULL,
                `isolation_mode` ENUM('strict_row_scoped', 'dedicated_schema_ready') NOT NULL DEFAULT 'strict_row_scoped',
                `status` ENUM('onboarding', 'active', 'suspended', 'archived') NOT NULL DEFAULT 'onboarding',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_htnt_code` (`tenant_code`),
                KEY `idx_htnt_country_status` (`primary_country_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_tenant_memberships' => "CREATE TABLE IF NOT EXISTS `hacos_tenant_memberships` (
                `id` VARCHAR(36) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL,
                `user_id` VARCHAR(36) NOT NULL,
                `membership_role` ENUM('tenant_owner', 'tenant_admin', 'dept_head', 'operator', 'auditor', 'viewer') NOT NULL DEFAULT 'operator',
                `is_platform_override` TINYINT(1) NOT NULL DEFAULT 0,
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `department_code` VARCHAR(32) NOT NULL DEFAULT '*',
                `status` ENUM('active', 'suspended', 'revoked') NOT NULL DEFAULT 'active',
                `granted_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_htm_tenant_user` (`tenant_id`, `user_id`),
                KEY `idx_htm_user_status` (`user_id`, `status`),
                KEY `idx_htm_tenant_status` (`tenant_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_countries' => "CREATE TABLE IF NOT EXISTS `hacos_countries` (
                `id` VARCHAR(36) NOT NULL,
                `country_code` VARCHAR(10) NOT NULL,
                `country_name` VARCHAR(120) NOT NULL,
                `currency_code` VARCHAR(8) NOT NULL,
                `currency_precision` TINYINT UNSIGNED NOT NULL DEFAULT 2,
                `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
                `date_format` VARCHAR(32) NOT NULL DEFAULT 'd/m/Y',
                `time_format` VARCHAR(32) NOT NULL DEFAULT 'H:i',
                `locale` VARCHAR(24) NOT NULL DEFAULT 'en_NG',
                `tax_config_json` JSON NOT NULL,
                `available_services_json` JSON NOT NULL,
                `payment_providers_json` JSON NOT NULL,
                `legal_compliance_json` JSON NOT NULL,
                `regulatory_approved` TINYINT(1) NOT NULL DEFAULT 0,
                `status` ENUM('draft', 'active', 'disabled') NOT NULL DEFAULT 'draft',
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hctry_code` (`country_code`),
                KEY `idx_hctry_status` (`status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_tenant_country_pricing' => "CREATE TABLE IF NOT EXISTS `hacos_tenant_country_pricing` (
                `id` VARCHAR(36) NOT NULL,
                `pricing_code` VARCHAR(64) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL,
                `country_code` VARCHAR(10) NOT NULL,
                `service_code` VARCHAR(64) NOT NULL,
                `service_name` VARCHAR(160) NOT NULL,
                `currency_code` VARCHAR(8) NOT NULL,
                `upstream_provider_cost` DECIMAL(18,6) NOT NULL DEFAULT 0.000000,
                `upstream_cost_currency` VARCHAR(8) NOT NULL DEFAULT 'USD',
                `customer_price` DECIMAL(18,6) NOT NULL DEFAULT 0.000000,
                `exchange_rate_ref` VARCHAR(64) NULL,
                `exchange_rate_value` DECIMAL(18,6) NULL,
                `pricing_version` INT UNSIGNED NOT NULL DEFAULT 1,
                `approval_status` ENUM('draft', 'pending_approval', 'approved', 'rejected') NOT NULL DEFAULT 'approved',
                `approval_id` VARCHAR(36) NULL,
                `status` ENUM('active', 'paused', 'archived') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_htcp_code_ver` (`pricing_code`, `pricing_version`),
                KEY `idx_htcp_lookup` (`tenant_id`, `country_code`, `service_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_mobile_devices' => "CREATE TABLE IF NOT EXISTS `hacos_mobile_devices` (
                `id` VARCHAR(36) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'tnt_hambaktech',
                `user_id` VARCHAR(36) NOT NULL,
                `device_uuid` VARCHAR(128) NOT NULL,
                `platform` ENUM('android', 'ios', 'web') NOT NULL DEFAULT 'android',
                `device_label` VARCHAR(120) NOT NULL,
                `app_version` VARCHAR(32) NOT NULL DEFAULT '1.0.1',
                `min_supported_version` VARCHAR(32) NOT NULL DEFAULT '1.0.0',
                `push_channel` ENUM('fcm', 'apns', 'webpush', 'none') NOT NULL DEFAULT 'none',
                `push_token_masked` VARCHAR(96) NULL,
                `token_version` INT UNSIGNED NOT NULL DEFAULT 1,
                `session_jti` VARCHAR(128) NULL,
                `api_version` VARCHAR(16) NOT NULL DEFAULT 'v1',
                `status` ENUM('active', 'revoked', 'upgrade_required') NOT NULL DEFAULT 'active',
                `last_seen_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hmd_tenant_user_dev` (`tenant_id`, `user_id`, `device_uuid`),
                KEY `idx_hmd_tenant_user_status` (`tenant_id`, `user_id`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",

            'hacos_integration_contracts' => "CREATE TABLE IF NOT EXISTS `hacos_integration_contracts` (
                `id` VARCHAR(36) NOT NULL,
                `contract_code` VARCHAR(64) NOT NULL,
                `tenant_id` VARCHAR(36) NOT NULL DEFAULT 'tnt_hambaktech',
                `country_code` VARCHAR(10) NOT NULL DEFAULT 'NG',
                `business_unit` VARCHAR(64) NOT NULL DEFAULT 'digital_services',
                `service_category` VARCHAR(64) NOT NULL,
                `adapter_class` VARCHAR(120) NOT NULL,
                `provider_key` VARCHAR(64) NOT NULL,
                `config_json` JSON NOT NULL,
                `rate_limit_rpm` INT NOT NULL DEFAULT 60,
                `pricing_config_json` JSON NOT NULL,
                `health_status` ENUM('unknown', 'healthy', 'degraded', 'unhealthy') NOT NULL DEFAULT 'unknown',
                `approval_required` TINYINT(1) NOT NULL DEFAULT 1,
                `approval_id` VARCHAR(36) NULL,
                `status` ENUM('draft', 'active', 'paused', 'disabled') NOT NULL DEFAULT 'active',
                `created_by_user_id` VARCHAR(36) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hic_code` (`contract_code`),
                KEY `idx_hic_tenant_country_status` (`tenant_id`, `country_code`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        $res = self::applyHacosDdlMap($db, $ddls);
        try {
            $db->execute(
                "INSERT IGNORE INTO `hacos_tenants`
                 (`id`, `tenant_code`, `display_name`, `legal_entity_name`, `primary_country_code`, `default_currency`, `branding_json`, `feature_overrides_json`, `settings_json`, `usage_limits_json`, `isolation_mode`, `status`)
                 VALUES
                 ('tnt_hambaktech', 'HAMBAKTECH_NG', 'HambakTech Nigeria (Primary)', 'HAMBAK TECH & SERVICES LTD', 'NG', 'NGN',
                  '{\"brand_name\":\"HAMBAK TECH & SERVICES\",\"primary_color\":\"#4f46e5\",\"portal_domain\":\"hambaktech.com.ng\"}',
                  '{\"ai_runtime_enabled\":true,\"commercial_api_enabled\":false,\"live_wallet_billing_enabled\":false}',
                  '{\"hierarchy\":\"Platform -> Tenant -> Country -> Business Unit -> Department -> Human & AI Employees\",\"strict_isolation\":true}',
                  '{\"max_departments\":25,\"max_ai_employees\":100,\"daily_ai_requests_cap\":5000,\"monthly_ai_budget_usd\":2500}',
                  'strict_row_scoped', 'active')"
            );
            $db->execute(
                "INSERT IGNORE INTO `hacos_countries`
                 (`id`, `country_code`, `country_name`, `currency_code`, `currency_precision`, `timezone`, `date_format`, `time_format`, `locale`, `tax_config_json`, `available_services_json`, `payment_providers_json`, `legal_compliance_json`, `regulatory_approved`, `status`)
                 VALUES
                 ('ctr_ng', 'NG', 'Nigeria', 'NGN', 2, 'Africa/Lagos', 'd/m/Y', 'H:i', 'en_NG',
                  '{\"vat_rate_pct\":7.5,\"wht_applicable\":true,\"tax_authority\":\"FIRS\"}',
                  '[\"telecom_vtu\",\"nin_verification\",\"bvn_verification\",\"education_pins\",\"printing_services\",\"htda_academy\"]',
                  '[\"paystack\",\"flutterwave\",\"manual_bank_transfer\"]',
                  '{\"framework\":\"NDPA_2023_CBN_NIMC\",\"data_residency_note\":\"Config readiness does not by itself grant regulatory license.\"}', 1, 'active'),
                 ('ctr_gh', 'GH', 'Ghana (Template — Disabled)', 'GHS', 2, 'Africa/Accra', 'd/m/Y', 'H:i', 'en_GH',
                  '{\"vat_rate_pct\":15.0,\"nhil_pct\":2.5,\"tax_authority\":\"GRA\"}',
                  '[\"telecom_vtu\"]', '[\"paystack\"]',
                  '{\"framework\":\"GH_DATA_PROTECTION_ACT_BOG\",\"regulatory_notice\":\"Template only: inactive until legal/licensing sign-off.\"}', 0, 'disabled'),
                 ('ctr_ke', 'KE', 'Kenya (Template — Disabled)', 'KES', 2, 'Africa/Nairobi', 'd/m/Y', 'H:i', 'en_KE',
                  '{\"vat_rate_pct\":16.0,\"tax_authority\":\"KRA\"}',
                  '[\"telecom_vtu\"]', '[\"flutterwave\"]',
                  '{\"framework\":\"KE_DATA_PROTECTION_ACT_CBK\",\"regulatory_notice\":\"Template only: inactive until legal/licensing sign-off.\"}', 0, 'disabled')"
            );
            $db->execute(
                "INSERT IGNORE INTO `hacos_tenant_country_pricing`
                 (`id`, `pricing_code`, `tenant_id`, `country_code`, `service_code`, `service_name`, `currency_code`, `upstream_provider_cost`, `upstream_cost_currency`, `customer_price`, `exchange_rate_ref`, `exchange_rate_value`, `pricing_version`, `approval_status`, `status`)
                 VALUES
                 ('htcp_ng_nin_std', 'PRC-NG-NIN-STD', 'tnt_hambaktech', 'NG', 'nin_verification_standard', 'NIN Verification (Nigeria Baseline)', 'NGN', 150.000000, 'NGN', 300.000000, 'NGN-NATIVE-PAR', 1.000000, 1, 'approved', 'active')"
            );
            $db->execute(
                "INSERT IGNORE INTO `hacos_integration_contracts`
                 (`id`, `contract_code`, `tenant_id`, `country_code`, `business_unit`, `service_category`, `adapter_class`, `provider_key`, `config_json`, `rate_limit_rpm`, `pricing_config_json`, `health_status`, `approval_required`, `status`)
                 VALUES
                 ('hic_ng_telecom_vtu', 'CTR-NG-TELECOM-VTU', 'tnt_hambaktech', 'NG', 'telecom_vtu', 'telecom', 'HambakTech\\\\Services\\\\Hacos\\\\Outbound\\\\TelecomVtuAdapter', 'ulamadata', '{\"timeout_ms\":15000,\"retry_max\":2,\"supports_sandbox\":true}', 120, '{\"upstream_cost_tracked_separately\":true,\"currency\":\"NGN\"}', 'healthy', 1, 'active')"
            );
        } catch (Throwable) {
        }
        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseYScaleMultitenantSchema');
        }
        return $res;
    }

    public static function syncHacosPhaseAAWorkforceSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseAAWorkforceSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        $ddlRes = self::applyHacosDdlMap($db, [
            'hacos_notification_logs' => "CREATE TABLE IF NOT EXISTS `hacos_notification_logs` (
                `id` VARCHAR(36) NOT NULL,
                `event_type` VARCHAR(64) NOT NULL,
                `channel` ENUM('in_app', 'email', 'sms', 'web_push') NOT NULL,
                `recipient_user_id` VARCHAR(36) NULL,
                `recipient_contact_masked` VARCHAR(120) NULL,
                `department_code` VARCHAR(24) NULL,
                `severity` ENUM('info', 'warning', 'high', 'critical') NOT NULL DEFAULT 'info',
                `title` VARCHAR(180) NOT NULL,
                `status` ENUM('sent', 'skipped', 'failed') NOT NULL DEFAULT 'sent',
                `error_message` VARCHAR(240) NULL,
                `resource_type` VARCHAR(64) NULL,
                `resource_id` VARCHAR(64) NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hnl_event_time` (`event_type`, `created_at`),
                KEY `idx_hnl_user` (`recipient_user_id`, `created_at`),
                KEY `idx_hnl_channel_status` (`channel`, `status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ]);
        $applied = array_merge($applied, $ddlRes['applied']);
        $errors = array_merge($errors, $ddlRes['errors']);

        try {
            $colRow = $db->fetchOne(
                'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_project_tasks" AND COLUMN_NAME = "status" LIMIT 1'
            );
            $colType = strtolower((string)($colRow['COLUMN_TYPE'] ?? ''));
            if ($colType !== '' && (!str_contains($colType, 'revision_requested') || !str_contains($colType, "'rejected'"))) {
                $db->execute(
                    "ALTER TABLE `hacos_project_tasks`
                     MODIFY COLUMN `status` ENUM(
                        'draft','queued','blocked','assigned','in_progress','awaiting_approval',
                        'completed_pending_verify','revision_requested','verified','rejected',
                        'failed','cancelled','archived'
                     ) NOT NULL DEFAULT 'draft'"
                );
                $applied[] = 'alter:hacos_project_tasks.status_enum';
            }
        } catch (Throwable $e) {
            $errors[] = 'alter:hacos_project_tasks.status_enum => ' . $e->getMessage();
        }

        try {
            $regCol = $db->fetchOne(
                'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_ai_identity_registry" AND COLUMN_NAME = "status" LIMIT 1'
            );
            $regType = strtolower((string)($regCol['COLUMN_TYPE'] ?? ''));
            if ($regType !== '' && (!str_contains($regType, "'active'") || !str_contains($regType, "'suspended'"))) {
                $db->execute(
                    "ALTER TABLE `hacos_ai_identity_registry`
                     MODIFY COLUMN `status` ENUM('locked_phase_d','inactive','active','suspended','retired') NOT NULL DEFAULT 'locked_phase_d'"
                );
                $applied[] = 'alter:hacos_ai_identity_registry.status_enum';
            }
        } catch (Throwable $e) {
            $errors[] = 'alter:hacos_ai_identity_registry.status_enum => ' . $e->getMessage();
        }

        $addCols = [
            ['hacos_task_execution_runs', 'provider_id', 'VARCHAR(36) NULL AFTER `ai_employee_id`'],
            ['hacos_task_execution_runs', 'request_id', 'VARCHAR(80) NULL AFTER `model_name`'],
            ['hacos_task_execution_runs', 'idempotency_key', 'VARCHAR(128) NULL AFTER `request_id`'],
            ['hacos_task_execution_runs', 'input_tokens', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER `citations_json`'],
            ['hacos_task_execution_runs', 'output_tokens', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER `input_tokens`'],
            ['hacos_task_execution_runs', 'tokens_used', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER `output_tokens`'],
            ['hacos_task_execution_runs', 'actual_cost_usd', 'DECIMAL(12, 6) NULL AFTER `estimated_cost_usd`'],
            ['hacos_task_execution_runs', 'cost_basis', "VARCHAR(32) NOT NULL DEFAULT 'estimated' AFTER `actual_cost_usd`"],
            ['hacos_task_execution_runs', 'latency_ms', 'INT UNSIGNED NOT NULL DEFAULT 0 AFTER `cost_basis`'],
            ['hacos_task_execution_runs', 'error_code', 'VARCHAR(80) NULL AFTER `status`'],
            ['hacos_task_execution_runs', 'error_message', 'VARCHAR(500) NULL AFTER `error_code`'],
            ['hacos_cs_reply_drafts', 'model_id', 'VARCHAR(36) NULL AFTER `citations_json`'],
            ['hacos_cs_reply_drafts', 'model_name', 'VARCHAR(160) NULL AFTER `model_id`'],
            ['hacos_cs_reply_drafts', 'request_id', 'VARCHAR(80) NULL AFTER `model_name`'],
            ['hacos_cs_reply_drafts', 'generation_mode', "VARCHAR(32) NOT NULL DEFAULT 'grounded_template' AFTER `request_id`"],
            ['hacos_cs_reply_drafts', 'estimated_cost_usd', 'DECIMAL(12, 6) NOT NULL DEFAULT 0.000000 AFTER `generation_mode`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $applied[] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }

        $indexes = [
            ['hacos_task_execution_runs', 'uq_hter_idem_key', 'ADD UNIQUE KEY `uq_hter_idem_key` (`idempotency_key`)'],
            ['hacos_task_execution_runs', 'idx_hter_req', 'ADD KEY `idx_hter_req` (`request_id`)'],
        ];
        foreach ($indexes as [$tbl, $idxName, $alterSql]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
                    [$tbl, $idxName]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` {$alterSql}");
                    $applied[] = "idx:{$tbl}.{$idxName}";
                }
            } catch (Throwable $e) {
                $errors[] = "idx:{$tbl}.{$idxName} => " . $e->getMessage();
            }
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosPhaseAAWorkforceSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Phase AB — Natural Language Executive Communication, 8-Point Approvals & Multilingual Audit Columns.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseABNlCommsSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseABNlCommsSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $applied = [];
        $errors = [];

        try {
            $colRow = $db->fetchOne(
                'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = "hacos_approvals" AND COLUMN_NAME = "status" LIMIT 1'
            );
            $colType = strtolower((string)($colRow['COLUMN_TYPE'] ?? ''));
            if ($colType !== '' && !str_contains($colType, 'clarification_requested')) {
                $db->execute(
                    "ALTER TABLE `hacos_approvals`
                     MODIFY COLUMN `status` ENUM(
                        'pending','clarification_requested','approved','rejected','cancelled','expired','executed','failed'
                     ) NOT NULL DEFAULT 'pending'"
                );
                $applied[] = 'alter:hacos_approvals.status_enum';
            }
        } catch (Throwable $e) {
            $errors[] = 'alter:hacos_approvals.status_enum => ' . $e->getMessage();
        }

        $addCols = [
            ['hacos_approvals', 'plain_summary_json', 'JSON NULL AFTER `reason`'],
            ['hacos_approvals', 'decision_channel', "VARCHAR(32) NOT NULL DEFAULT 'queue_ui' AFTER `decision_note`"],
            ['hacos_approvals', 'original_phrase', 'TEXT NULL AFTER `decision_channel`'],
            ['hacos_approvals', 'interpreted_action', 'VARCHAR(64) NULL AFTER `original_phrase`'],
            ['hacos_approvals', 'decision_language', "VARCHAR(24) NOT NULL DEFAULT 'en' AFTER `interpreted_action`"],
            ['hacos_approvals', 'clarification_question', 'TEXT NULL AFTER `decision_language`'],
            ['hacos_approvals', 'clarification_response', 'TEXT NULL AFTER `clarification_question`'],
            ['hacos_cos_messages', 'detected_language', "VARCHAR(24) NOT NULL DEFAULT 'en' AFTER `model_invocation_status`"],
            ['hacos_cos_messages', 'response_language', "VARCHAR(24) NOT NULL DEFAULT 'en' AFTER `detected_language`"],
            ['hacos_cos_messages', 'intent_key', 'VARCHAR(64) NULL AFTER `response_language`'],
            ['hacos_cos_messages', 'action_preview_json', 'JSON NULL AFTER `tool_trace_json`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $applied[] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $errors[] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }

        // Monotonic same-second ordering key for Chief of Staff messages
        try {
            $seqExists = $db->fetchOne(
                'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                ['hacos_cos_messages', 'seq_no']
            );
            if ((int)($seqExists['cnt'] ?? 0) === 0) {
                $db->execute(
                    'ALTER TABLE `hacos_cos_messages`
                     ADD COLUMN `seq_no` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                     ADD UNIQUE KEY `uq_hcm_seq` (`seq_no`),
                     ADD KEY `idx_hcm_thread_order` (`thread_id`, `created_at`, `seq_no`)'
                );
                $applied[] = 'col:hacos_cos_messages.seq_no';
            }
        } catch (Throwable $e) {
            $errors[] = 'col:hacos_cos_messages.seq_no => ' . $e->getMessage();
        }

        if (empty($errors)) {
            self::markStampFresh('schemasync_syncHacosPhaseABNlCommsSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Phase AC-1 — Governed Continuous Company Learning Lessons Table.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseACLearningSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseACLearningSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $res = self::applyHacosDdlMap($db, [
            'hacos_learning_lessons' => "
                CREATE TABLE `hacos_learning_lessons` (
                    `id` VARCHAR(64) NOT NULL,
                    `lesson_code` VARCHAR(64) NOT NULL,
                    `source_type` ENUM('ai_task_run','cos_feedback','cos_conversation','incident_resolution','customer_support','manual_lesson') NOT NULL DEFAULT 'manual_lesson',
                    `source_ref_id` VARCHAR(80) NULL,
                    `department_code` VARCHAR(32) NOT NULL DEFAULT 'EXEC',
                    `country_code` VARCHAR(8) NOT NULL DEFAULT 'NG',
                    `topic_key` VARCHAR(96) NULL,
                    `title` VARCHAR(200) NOT NULL,
                    `lesson_text` TEXT NOT NULL,
                    `classification` ENUM('public','internal','confidential','restricted') NOT NULL DEFAULT 'internal',
                    `audience_scope` ENUM('internal_staff','customer_approved','executive_only') NOT NULL DEFAULT 'internal_staff',
                    `prompt_injection_flagged` TINYINT(1) NOT NULL DEFAULT 0,
                    `pii_redacted` TINYINT(1) NOT NULL DEFAULT 0,
                    `status` ENUM('pending_approval','approved_published','rejected','withdrawn') NOT NULL DEFAULT 'pending_approval',
                    `published_document_id` VARCHAR(64) NULL,
                    `distillation_mode` ENUM('deterministic','live_gateway') NOT NULL DEFAULT 'deterministic',
                    `helpful_count` INT UNSIGNED NOT NULL DEFAULT 0,
                    `needs_revision_count` INT UNSIGNED NOT NULL DEFAULT 0,
                    `created_by_user_id` VARCHAR(64) NOT NULL,
                    `reviewed_by_user_id` VARCHAR(64) NULL,
                    `review_note` VARCHAR(500) NULL,
                    `reviewed_at` DATETIME NULL,
                    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (`id`),
                    UNIQUE KEY `uq_hll_code` (`lesson_code`),
                    KEY `idx_hll_status_dept` (`status`, `department_code`),
                    KEY `idx_hll_source` (`source_type`, `source_ref_id`),
                    KEY `idx_hll_topic` (`topic_key`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            ",
        ]);

        // Ensure existing hacos_learning_lessons tables receive expanded enums safely
        try {
            $colType = $db->fetchOne(
                "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_learning_lessons' AND COLUMN_NAME = 'source_type' LIMIT 1"
            );
            if ($colType && !str_contains((string)($colType['COLUMN_TYPE'] ?? ''), 'cos_conversation')) {
                $db->execute("ALTER TABLE `hacos_learning_lessons` MODIFY COLUMN `source_type` ENUM('ai_task_run','cos_feedback','cos_conversation','incident_resolution','customer_support','manual_lesson') NOT NULL DEFAULT 'manual_lesson'");
                $res['applied'][] = 'col:hacos_learning_lessons.source_type_enum';
            }
            $stType = $db->fetchOne(
                "SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hacos_learning_lessons' AND COLUMN_NAME = 'status' LIMIT 1"
            );
            if ($stType && !str_contains((string)($stType['COLUMN_TYPE'] ?? ''), 'withdrawn')) {
                $db->execute("ALTER TABLE `hacos_learning_lessons` MODIFY COLUMN `status` ENUM('pending_approval','approved_published','rejected','withdrawn') NOT NULL DEFAULT 'pending_approval'");
                $res['applied'][] = 'col:hacos_learning_lessons.status_enum';
            }
        } catch (Throwable $e) {
            $res['errors'][] = 'alter:hacos_learning_lessons => ' . $e->getMessage();
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseACLearningSchema');
        }
        return $res;
    }

    /**
     * Phase AC-2 — CEO–Chief of Staff Chat Privacy, Attachments, Link Metadata & Idempotency.
     * Strictly additive & idempotent.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseAC2CosChatSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseAC2CosChatSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $ddls = [
            'hacos_cos_attachments' => "CREATE TABLE IF NOT EXISTS `hacos_cos_attachments` (
                `id` VARCHAR(36) NOT NULL,
                `thread_id` VARCHAR(36) NOT NULL,
                `message_id` VARCHAR(36) NULL,
                `uploaded_by_user_id` VARCHAR(36) NOT NULL,
                `original_filename` VARCHAR(255) NOT NULL,
                `storage_root_key` VARCHAR(48) NOT NULL DEFAULT 'private_storage_v1',
                `relative_path` VARCHAR(255) NOT NULL,
                `mime_type` VARCHAR(120) NOT NULL,
                `extension` VARCHAR(24) NOT NULL,
                `file_category` ENUM('image','pdf','document','spreadsheet','text','audio','video','archive') NOT NULL,
                `size_bytes` BIGINT UNSIGNED NOT NULL,
                `sha256_hash` CHAR(64) NOT NULL,
                `extraction_status` ENUM('processing','ready','partial','unsupported','failed') NOT NULL DEFAULT 'processing',
                `extracted_text` LONGTEXT NULL,
                `metadata_json` JSON NULL,
                `error_message` VARCHAR(500) NULL,
                `is_deleted` TINYINT(1) NOT NULL DEFAULT 0,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hca_thread_msg` (`thread_id`, `message_id`, `is_deleted`),
                KEY `idx_hca_uploader` (`uploaded_by_user_id`, `created_at`),
                KEY `idx_hca_sha` (`sha256_hash`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];
        $res = self::applyHacosDdlMap($db, $ddls);

        $addCols = [
            ['hacos_cos_threads', 'is_private', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER `brief_mode`'],
            ['hacos_cos_messages', 'client_message_id', 'VARCHAR(80) NULL AFTER `sender_user_id`'],
            ['hacos_cos_messages', 'attachments_json', 'JSON NULL AFTER `action_preview_json`'],
            ['hacos_cos_messages', 'submitted_urls_json', 'JSON NULL AFTER `attachments_json`'],
        ];
        foreach ($addCols as [$tbl, $col, $def]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
                    [$tbl, $col]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` ADD COLUMN `{$col}` {$def}");
                    $res['applied'][] = "col:{$tbl}.{$col}";
                }
            } catch (Throwable $e) {
                $res['errors'][] = "col:{$tbl}.{$col} => " . $e->getMessage();
            }
        }

        $indexes = [
            ['hacos_cos_threads', 'idx_hct_private_creator', 'ADD KEY `idx_hct_private_creator` (`is_private`, `created_by_user_id`)'],
            ['hacos_cos_messages', 'uq_hcm_thread_client_msg', 'ADD UNIQUE KEY `uq_hcm_thread_client_msg` (`thread_id`, `client_message_id`)'],
        ];
        foreach ($indexes as [$tbl, $idx, $ddl]) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.STATISTICS
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
                    [$tbl, $idx]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute("ALTER TABLE `{$tbl}` {$ddl}");
                    $res['applied'][] = "idx:{$tbl}.{$idx}";
                }
            } catch (Throwable $e) {
                $res['errors'][] = "idx:{$tbl}.{$idx} => " . $e->getMessage();
            }
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseAC2CosChatSchema');
        }
        return $res;
    }

    /**
     * Phase AC-3 — CEO-Controlled Credential Access, Temporary Grants, Request Queue,
     * Secret-Free Usage Ledger & MR CRIS Developer Authority boundaries.
     * Strictly additive & idempotent. Zero plaintext secrets stored.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosPhaseAC3CredentialAccessSchema(Database $db, bool $force = false): array
    {
        static $synced = false;
        if ($synced && !$force) {
            return ['applied' => [], 'errors' => []];
        }
        $synced = true;
        if (!$force && self::isStampFresh('schemasync_syncHacosPhaseAC3CredentialAccessSchema', 86400)) {
            return ['applied' => [], 'errors' => []];
        }

        $ddls = [
            'hacos_credential_categories' => "CREATE TABLE IF NOT EXISTS `hacos_credential_categories` (
                `category_key` VARCHAR(64) NOT NULL,
                `display_name` VARCHAR(120) NOT NULL,
                `description` VARCHAR(500) NOT NULL,
                `risk_tier` ENUM('low','medium','high','critical') NOT NULL DEFAULT 'high',
                `env_vars_json` JSON NOT NULL,
                `default_max_duration_minutes` INT UNSIGNED NOT NULL DEFAULT 60,
                `requires_ceo_approval` TINYINT(1) NOT NULL DEFAULT 1,
                `mr_cris_eligible` TINYINT(1) NOT NULL DEFAULT 0,
                `mr_cris_max_level` ENUM('none','metadata_only','read_status','use_only','scoped_ops') NOT NULL DEFAULT 'none',
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`category_key`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_credential_access_requests' => "CREATE TABLE IF NOT EXISTS `hacos_credential_access_requests` (
                `id` VARCHAR(36) NOT NULL,
                `request_code` VARCHAR(32) NOT NULL,
                `requester_identity_type` ENUM('human_user','ai_employee','service_identity') NOT NULL,
                `requester_identity_id` VARCHAR(64) NOT NULL,
                `requester_label` VARCHAR(160) NOT NULL,
                `requested_by_user_id` VARCHAR(36) NULL,
                `task_reference` VARCHAR(120) NOT NULL,
                `category_key` VARCHAR(64) NOT NULL,
                `secret_ref_ids_json` JSON NOT NULL,
                `justification` TEXT NOT NULL,
                `affected_system` VARCHAR(160) NOT NULL,
                `environment` ENUM('local','staging','production') NOT NULL DEFAULT 'staging',
                `requested_access_level` ENUM('metadata_only','read_status','use_only','scoped_ops') NOT NULL DEFAULT 'read_status',
                `requested_duration_minutes` INT UNSIGNED NOT NULL DEFAULT 60,
                `approved_access_level` ENUM('metadata_only','read_status','use_only','scoped_ops') NULL,
                `approved_duration_minutes` INT UNSIGNED NULL,
                `approved_secret_ref_ids_json` JSON NULL,
                `status` ENUM('pending','approved','restricted_approved','rejected','cancelled','expired') NOT NULL DEFAULT 'pending',
                `decided_by_user_id` VARCHAR(36) NULL,
                `decision_note` TEXT NULL,
                `decided_at` DATETIME NULL,
                `created_grant_id` VARCHAR(36) NULL,
                `expires_at` DATETIME NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcar_code` (`request_code`),
                KEY `idx_hcar_status_exp` (`status`, `expires_at`),
                KEY `idx_hcar_identity` (`requester_identity_type`, `requester_identity_id`),
                KEY `idx_hcar_category` (`category_key`, `environment`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_credential_grants' => "CREATE TABLE IF NOT EXISTS `hacos_credential_grants` (
                `id` VARCHAR(36) NOT NULL,
                `grant_code` VARCHAR(32) NOT NULL,
                `identity_type` ENUM('human_user','ai_employee','service_identity') NOT NULL,
                `identity_id` VARCHAR(64) NOT NULL,
                `identity_label` VARCHAR(160) NOT NULL,
                `department_code` VARCHAR(32) NULL,
                `category_key` VARCHAR(64) NOT NULL,
                `secret_ref_ids_json` JSON NOT NULL,
                `environment` ENUM('local','staging','production') NOT NULL DEFAULT 'staging',
                `access_level` ENUM('metadata_only','read_status','use_only','scoped_ops') NOT NULL DEFAULT 'read_status',
                `task_reference` VARCHAR(120) NULL,
                `request_id` VARCHAR(36) NULL,
                `granted_by_user_id` VARCHAR(36) NOT NULL,
                `approved_by_ceo_user_id` VARCHAR(36) NOT NULL,
                `reason` TEXT NOT NULL,
                `status` ENUM('active','revoked','expired') NOT NULL DEFAULT 'active',
                `starts_at` DATETIME NOT NULL,
                `expires_at` DATETIME NOT NULL,
                `revoked_by_user_id` VARCHAR(36) NULL,
                `revoked_reason` VARCHAR(500) NULL,
                `revoked_at` DATETIME NULL,
                `last_used_at` DATETIME NULL,
                `use_count` INT UNSIGNED NOT NULL DEFAULT 0,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uq_hcg_code` (`grant_code`),
                KEY `idx_hcg_active_lookup` (`identity_type`, `identity_id`, `category_key`, `status`, `expires_at`),
                KEY `idx_hcg_status_exp` (`status`, `expires_at`),
                KEY `idx_hcg_request` (`request_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_credential_usage_logs' => "CREATE TABLE IF NOT EXISTS `hacos_credential_usage_logs` (
                `id` VARCHAR(36) NOT NULL,
                `grant_id` VARCHAR(36) NULL,
                `request_id` VARCHAR(36) NULL,
                `identity_type` ENUM('human_user','ai_employee','service_identity') NOT NULL,
                `identity_id` VARCHAR(64) NOT NULL,
                `identity_label` VARCHAR(160) NOT NULL,
                `actor_user_id` VARCHAR(36) NULL,
                `approver_user_id` VARCHAR(36) NULL,
                `category_key` VARCHAR(64) NOT NULL,
                `secret_ref_id` VARCHAR(128) NULL,
                `environment` ENUM('local','staging','production') NOT NULL DEFAULT 'staging',
                `operation` VARCHAR(120) NOT NULL,
                `task_reference` VARCHAR(120) NULL,
                `outcome` ENUM('allowed','denied_unapproved','denied_expired','denied_revoked','denied_scope','denied_boundary','denied_secret_exposure') NOT NULL,
                `detail_sanitized` VARCHAR(600) NOT NULL,
                `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_hcul_identity_time` (`identity_type`, `identity_id`, `created_at`),
                KEY `idx_hcul_grant` (`grant_id`, `created_at`),
                KEY `idx_hcul_outcome` (`outcome`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];
        $res = self::applyHacosDdlMap($db, $ddls);

        $categories = [
            ['ai_inference', 'AI Inference & Media Providers', 'Runware AI and future inference provider API references.', 'high', '["RUNWARE_API_KEY"]', 120, 1, 1, 'scoped_ops'],
            ['identity_verification', 'NIN & BVN Identity Providers', '2SureVerify, TheGreenDome, and Veripine verification API references (diagnostic/use-only; never customer KYC edits).', 'critical', '["TWOSUREVERIFY_API_KEY","THEGREENDOME_API_KEY","VERIPINE_API_KEY"]', 60, 1, 1, 'use_only'],
            ['vtu_telecom', 'VTU & Telecom Providers', 'UlamaData and VTpass telecom API references for diagnostic checks and approved integration testing.', 'high', '["ULAMADATA_API_KEY","VTPASS_API_KEY","VTPASS_SECRET_KEY"]', 60, 1, 1, 'use_only'],
            ['messaging_email_sms', 'Email SMTP & SMS Providers', 'Authenticated SMTP and Termii SMS delivery credentials (diagnostic status & approved test sends).', 'high', '["SMTP_PASSWORD","TERMII_API_KEY"]', 60, 1, 1, 'read_status'],
            ['payment_gateway', 'Payment Gateway (Paystack)', 'Paystack checkout and webhook HMAC references (read-status/diagnostic only for AI; wallet/transfer mutations hard-blocked).', 'critical', '["PAYSTACK_SECRET_KEY","PAYSTACK_WEBHOOK_SECRET"]', 30, 1, 1, 'read_status'],
            ['staging_deploy_diag', 'Staging Diagnostics & Tooling', 'Approved staging deployment status and diagnostic integration hooks (never unrestricted shell/SFTP/SSH).', 'high', '[]', 120, 1, 1, 'scoped_ops'],
            ['database_core', 'Core Database Credentials', 'Primary MySQL database password reference (metadata/status only for MR CRIS; CEO-only raw management).', 'critical', '["DB_PASSWORD"]', 30, 1, 1, 'metadata_only'],
            ['crypto_auth', 'Signing & Encryption Keys', 'JWT signing and rest-encryption key references (metadata only for AI; rotation strictly hard-blocked).', 'critical', '["JWT_SECRET","ENCRYPTION_KEY"]', 15, 1, 1, 'metadata_only'],
            ['cron_automation', 'Scheduled Cron & Workers', 'Cron worker shared-secret reference for scheduled task verification.', 'high', '["HACOS_CRON_SECRET"]', 60, 1, 1, 'read_status'],
        ];
        foreach ($categories as $cat) {
            try {
                $db->execute(
                    'INSERT INTO `hacos_credential_categories`
                        (`category_key`, `display_name`, `description`, `risk_tier`, `env_vars_json`, `default_max_duration_minutes`, `requires_ceo_approval`, `mr_cris_eligible`, `mr_cris_max_level`)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE
                        `display_name` = VALUES(`display_name`),
                        `description` = VALUES(`description`),
                        `risk_tier` = VALUES(`risk_tier`),
                        `env_vars_json` = VALUES(`env_vars_json`),
                        `default_max_duration_minutes` = VALUES(`default_max_duration_minutes`),
                        `requires_ceo_approval` = VALUES(`requires_ceo_approval`),
                        `mr_cris_eligible` = VALUES(`mr_cris_eligible`),
                        `mr_cris_max_level` = VALUES(`mr_cris_max_level`)',
                    $cat
                );
            } catch (Throwable $e) {
                $res['errors'][] = 'seed:hacos_credential_categories:' . $cat[0] . ' => ' . $e->getMessage();
            }
        }

        if (empty($res['errors'])) {
            self::markStampFresh('schemasync_syncHacosPhaseAC3CredentialAccessSchema');
        }
        return $res;
    }

    /**
     * Helper to apply a map of table => DDL idempotently.
     * @param array<string, string> $ddls
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    private static function applyHacosDdlMap(Database $db, array $ddls): array
    {
        $applied = [];
        $errors = [];
        foreach ($ddls as $tbl => $ddl) {
            try {
                $exists = $db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
                    [$tbl]
                );
                if ((int)($exists['cnt'] ?? 0) === 0) {
                    $db->execute($ddl);
                    $applied[] = 'table:' . $tbl;
                }
            } catch (Throwable $e) {
                $errors[] = 'table:' . $tbl . ' => ' . $e->getMessage();
            }
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Additive wholesale pricing audit metadata columns on provider_service_mappings.
     * NEVER modifies customer selling prices, wallet balances, or provider credentials.
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncWholesalePricingAuditSchema(Database $db): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncWholesalePricingAuditSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $applied = [];
        $errors = [];
        try {
            $cols = $db->fetchAll('SHOW COLUMNS FROM `provider_service_mappings`');
            $existing = array_map(static fn (array $c): string => strtolower((string)($c['Field'] ?? '')), $cols);
            $adds = [
                'failed_charge' => 'ALTER TABLE `provider_service_mappings` ADD COLUMN `failed_charge` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `wholesale_cost`',
                'price_verification_status' => "ALTER TABLE `provider_service_mappings` ADD COLUMN `price_verification_status` VARCHAR(40) NOT NULL DEFAULT 'unverified' AFTER `failed_charge`",
                'price_verification_source' => 'ALTER TABLE `provider_service_mappings` ADD COLUMN `price_verification_source` VARCHAR(255) NULL AFTER `price_verification_status`',
                'last_verified_at' => 'ALTER TABLE `provider_service_mappings` ADD COLUMN `last_verified_at` DATETIME NULL AFTER `price_verification_source`',
            ];
            foreach ($adds as $col => $ddl) {
                if (!in_array($col, $existing, true)) {
                    $db->execute($ddl);
                    $applied[] = 'col:provider_service_mappings.' . $col;
                }
            }
        } catch (Throwable $e) {
            $errors[] = 'provider_service_mappings => ' . $e->getMessage();
        }
        try {
            \HambakTech\Services\ProviderOptionPriceService::ensureSchema($db);
            $applied[] = 'table:provider_service_option_prices';
        } catch (Throwable $e) {
            $errors[] = 'provider_service_option_prices => ' . $e->getMessage();
        }
        if (empty($errors)) {
            self::markStampFresh('schemasync_syncWholesalePricingAuditSchema');
        }
        return ['applied' => $applied, 'errors' => $errors];
    }

    /**
     * Additive schema sync for structured audit issues, mandatory 13-field task handovers,
     * and proactive recommendations (2026-12 CEO Directive).
     *
     * @return array{applied: array<int, string>, errors: array<int, string>}
     */
    public static function syncHacosKnowledgeIssuesHandoverSchema(Database $db): array
    {
        static $stampChecked = false;
        if ($stampChecked || self::isStampFresh('schemasync_syncHacosKnowledgeIssuesHandoverSchema', 86400)) {
            $stampChecked = true;
            return ['applied' => [], 'errors' => []];
        }
        $stampChecked = true;
        $ddls = [
            'hacos_audit_issues' => "CREATE TABLE IF NOT EXISTS `hacos_audit_issues` (
                `id` VARCHAR(64) NOT NULL,
                `issue_code` VARCHAR(48) NOT NULL,
                `audit_part` VARCHAR(16) NOT NULL DEFAULT 'A',
                `category` VARCHAR(64) NOT NULL DEFAULT 'platform',
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'TECH',
                `affected_component` VARCHAR(190) NOT NULL,
                `affected_ref` VARCHAR(255) NULL,
                `title` VARCHAR(220) NOT NULL,
                `business_impact` TEXT NOT NULL,
                `severity` ENUM('P0', 'P1', 'P2', 'P3') NOT NULL DEFAULT 'P1',
                `evidence_summary` TEXT NOT NULL,
                `evidence_source` VARCHAR(64) NOT NULL DEFAULT 'live_db_audit',
                `recommended_fix` TEXT NOT NULL,
                `owner_role_or_employee` VARCHAR(120) NULL,
                `owner_department_code` VARCHAR(24) NOT NULL DEFAULT 'TECH',
                `required_permission` VARCHAR(120) NULL,
                `requires_ceo_approval` TINYINT(1) NOT NULL DEFAULT 0,
                `status` ENUM('open', 'investigating', 'awaiting_approval', 'in_progress', 'blocked', 'pending_verification', 'verified', 'closed', 'wont_fix') NOT NULL DEFAULT 'open',
                `target_deadline` DATE NULL,
                `verification_evidence` TEXT NULL,
                `verified_by_user_id` VARCHAR(64) NULL,
                `verified_at` DATETIME NULL,
                `source_audit_date` DATE NOT NULL DEFAULT '2026-12-22',
                `created_by_user_id` VARCHAR(64) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uk_hacos_audit_issues_code` (`issue_code`),
                KEY `idx_hacos_audit_issues_dept_status` (`department_code`, `status`),
                KEY `idx_hacos_audit_issues_severity` (`severity`, `status`),
                KEY `idx_hacos_audit_issues_part` (`audit_part`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_task_handovers' => "CREATE TABLE IF NOT EXISTS `hacos_task_handovers` (
                `id` VARCHAR(64) NOT NULL,
                `handover_code` VARCHAR(48) NOT NULL,
                `task_id` VARCHAR(64) NULL,
                `task_type` VARCHAR(48) NOT NULL DEFAULT 'department_task',
                `department_code` VARCHAR(24) NOT NULL,
                `from_actor_type` ENUM('human', 'ai_employee', 'chief_of_staff', 'system') NOT NULL DEFAULT 'ai_employee',
                `from_actor_id` VARCHAR(64) NOT NULL,
                `to_actor_type` ENUM('human', 'ai_employee', 'chief_of_staff', 'ceo') NOT NULL DEFAULT 'chief_of_staff',
                `to_actor_id` VARCHAR(64) NULL,
                `task_title` VARCHAR(220) NOT NULL,
                `objective` TEXT NOT NULL,
                `status` ENUM('draft', 'submitted', 'revision_requested', 'verified', 'rejected', 'blocked') NOT NULL DEFAULT 'submitted',
                `work_completed` TEXT NOT NULL,
                `evidence_json` JSON NOT NULL,
                `affected_resources_json` JSON NOT NULL,
                `risks_or_side_effects` TEXT NULL,
                `tests_performed` TEXT NOT NULL,
                `unfinished_items` TEXT NULL,
                `blockers` TEXT NULL,
                `required_approval` VARCHAR(190) NULL,
                `recommended_next_action` TEXT NOT NULL,
                `verification_notes` TEXT NULL,
                `verified_by_user_id` VARCHAR(64) NULL,
                `verified_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uk_hacos_task_handovers_code` (`handover_code`),
                KEY `idx_hacos_task_handovers_dept` (`department_code`, `status`),
                KEY `idx_hacos_task_handovers_task` (`task_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'hacos_recommendations' => "CREATE TABLE IF NOT EXISTS `hacos_recommendations` (
                `id` VARCHAR(64) NOT NULL,
                `rec_code` VARCHAR(48) NOT NULL,
                `department_code` VARCHAR(24) NOT NULL DEFAULT 'EXEC',
                `submitted_by_actor_type` ENUM('human', 'ai_employee', 'chief_of_staff') NOT NULL DEFAULT 'ai_employee',
                `submitted_by_actor_id` VARCHAR(64) NOT NULL,
                `category` VARCHAR(64) NOT NULL DEFAULT 'operations',
                `title` VARCHAR(220) NOT NULL,
                `summary` TEXT NOT NULL,
                `evidence_basis` TEXT NOT NULL,
                `source_classification` ENUM('verified_internal_fact', 'official_external_fact', 'ai_analysis_recommendation', 'unverified_needs_review') NOT NULL DEFAULT 'ai_analysis_recommendation',
                `expected_impact` TEXT NULL,
                `estimated_cost_usd` DECIMAL(12,4) NULL,
                `estimated_cost_ngn` DECIMAL(14,2) NULL,
                `risk_level` ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
                `requires_ceo_approval` TINYINT(1) NOT NULL DEFAULT 1,
                `linked_issue_code` VARCHAR(48) NULL,
                `status` ENUM('proposed', 'under_review', 'approved', 'rejected', 'implemented', 'archived') NOT NULL DEFAULT 'proposed',
                `decision_note` TEXT NULL,
                `decided_by_user_id` VARCHAR(64) NULL,
                `decided_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uk_hacos_recommendations_code` (`rec_code`),
                KEY `idx_hacos_recommendations_status` (`status`, `department_code`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];
        $__stampRes = self::applyHacosDdlMap($db, $ddls);
        if (empty($__stampRes['errors'])) {
            self::markStampFresh('schemasync_syncHacosKnowledgeIssuesHandoverSchema');
        }
        return $__stampRes;
    }

    /**
     * Additive schema sync for HAMBAK Private AI & LLM Development Studio.
     * Creates 10 private AI Studio tables without altering any existing HAMBAK table.
     */
    public static function syncPrivateAiStudioSchema(Database $db): array
    {
        if (self::isStampFresh('schemasync_syncPrivateAiStudioSchema')) {
            return ['created' => [], 'skipped' => ['stamp_fresh'], 'errors' => []];
        }
        $ddls = [
            'ai_models' => "CREATE TABLE IF NOT EXISTS `ai_models` (
                `id` VARCHAR(64) NOT NULL,
                `name` VARCHAR(191) NOT NULL,
                `alias` VARCHAR(120) NULL,
                `publisher` VARCHAR(120) NULL,
                `architecture` VARCHAR(120) NULL,
                `parameter_count` VARCHAR(64) NULL,
                `format` VARCHAR(32) NOT NULL DEFAULT 'gguf',
                `quantization` VARCHAR(48) NULL,
                `context_length` INT UNSIGNED NULL,
                `licence` VARCHAR(120) NULL,
                `checksum_sha256` CHAR(64) NULL,
                `storage_key` VARCHAR(191) NULL,
                `size_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
                `file_count` INT UNSIGNED NOT NULL DEFAULT 1,
                `upload_owner_id` VARCHAR(64) NULL,
                `status` ENUM(
                    'uploaded',
                    'integrity_checked',
                    'metadata_inspected',
                    'compatibility_checked',
                    'ready_to_configure',
                    'loaded',
                    'running',
                    'stopped',
                    'error'
                ) NOT NULL DEFAULT 'uploaded',
                `validation_notes` TEXT NULL,
                `metadata_json` JSON NULL,
                `is_active` TINYINT(1) NOT NULL DEFAULT 1,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uk_ai_models_alias` (`alias`),
                KEY `idx_ai_models_checksum` (`checksum_sha256`),
                KEY `idx_ai_models_status` (`status`),
                KEY `idx_ai_models_format` (`format`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_model_files' => "CREATE TABLE IF NOT EXISTS `ai_model_files` (
                `id` VARCHAR(64) NOT NULL,
                `model_id` VARCHAR(64) NOT NULL,
                `relative_name` VARCHAR(255) NOT NULL,
                `size_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
                `checksum_sha256` CHAR(64) NULL,
                `storage_key` VARCHAR(191) NOT NULL,
                `detected_type` VARCHAR(64) NOT NULL DEFAULT 'binary',
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_model_files_model` (`model_id`),
                CONSTRAINT `fk_ai_model_files_model`
                    FOREIGN KEY (`model_id`) REFERENCES `ai_models` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_runtime_nodes' => "CREATE TABLE IF NOT EXISTS `ai_runtime_nodes` (
                `id` VARCHAR(64) NOT NULL,
                `name` VARCHAR(160) NOT NULL,
                `mode` ENUM('shared_hosting_management', 'local_runtime', 'vps_cpu', 'gpu') NOT NULL DEFAULT 'local_runtime',
                `endpoint_url` VARCHAR(512) NULL,
                `credential_hash` CHAR(64) NULL,
                `credential_hint` VARCHAR(24) NULL,
                `runtime_type` ENUM('llama_cpp', 'llama_cpp_pull', 'ollama', 'vllm', 'browser_webllm', 'mock_test') NOT NULL DEFAULT 'llama_cpp_pull',
                `runtime_version` VARCHAR(64) NULL,
                `hardware_json` JSON NULL,
                `loaded_models_json` JSON NULL,
                `queue_depth` INT UNSIGNED NOT NULL DEFAULT 0,
                `is_external_api` TINYINT(1) NOT NULL DEFAULT 0,
                `status` ENUM('online', 'offline', 'degraded', 'revoked') NOT NULL DEFAULT 'offline',
                `last_heartbeat_at` DATETIME NULL,
                `revoked_at` DATETIME NULL,
                `created_by_user_id` VARCHAR(64) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_runtime_nodes_status` (`status`),
                KEY `idx_ai_runtime_nodes_type` (`runtime_type`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_runtime_profiles' => "CREATE TABLE IF NOT EXISTS `ai_runtime_profiles` (
                `id` VARCHAR(64) NOT NULL,
                `model_id` VARCHAR(64) NOT NULL,
                `node_id` VARCHAR(64) NOT NULL,
                `runtime_model_id` VARCHAR(191) NOT NULL,
                `options_json` JSON NULL,
                `compatibility_status` ENUM('compatible', 'incompatible', 'inspection_required', 'no_node_connected') NOT NULL DEFAULT 'inspection_required',
                `compatibility_reason` TEXT NULL,
                `estimated_ram_mb` INT UNSIGNED NULL,
                `active_flag` TINYINT(1) NOT NULL DEFAULT 0,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uk_ai_profile_model_node` (`model_id`, `node_id`),
                KEY `idx_ai_profiles_active` (`active_flag`),
                CONSTRAINT `fk_ai_profiles_model`
                    FOREIGN KEY (`model_id`) REFERENCES `ai_models` (`id`) ON DELETE CASCADE,
                CONSTRAINT `fk_ai_profiles_node`
                    FOREIGN KEY (`node_id`) REFERENCES `ai_runtime_nodes` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_conversations' => "CREATE TABLE IF NOT EXISTS `ai_conversations` (
                `id` VARCHAR(64) NOT NULL,
                `owner_user_id` VARCHAR(64) NOT NULL,
                `title` VARCHAR(191) NOT NULL DEFAULT 'New conversation',
                `mode` ENUM('chat', 'coding', 'file_analysis', 'database', 'api_dev', 'debugging') NOT NULL DEFAULT 'chat',
                `model_id` VARCHAR(64) NULL,
                `profile_id` VARCHAR(64) NULL,
                `system_prompt` TEXT NULL,
                `is_archived` TINYINT(1) NOT NULL DEFAULT 0,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_conv_owner` (`owner_user_id`, `updated_at`),
                KEY `idx_ai_conv_archived` (`is_archived`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_messages' => "CREATE TABLE IF NOT EXISTS `ai_messages` (
                `id` VARCHAR(64) NOT NULL,
                `conversation_id` VARCHAR(64) NOT NULL,
                `role` ENUM('user', 'assistant', 'system', 'tool') NOT NULL,
                `content` LONGTEXT NOT NULL,
                `model_name` VARCHAR(191) NULL,
                `runtime_mode` VARCHAR(64) NULL,
                `is_mock` TINYINT(1) NOT NULL DEFAULT 0,
                `token_count` INT UNSIGNED NULL,
                `latency_ms` INT UNSIGNED NULL,
                `status` ENUM('completed', 'stopped', 'unavailable', 'error') NOT NULL DEFAULT 'completed',
                `attachments_json` JSON NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_msg_conv` (`conversation_id`, `created_at`),
                CONSTRAINT `fk_ai_messages_conv`
                    FOREIGN KEY (`conversation_id`) REFERENCES `ai_conversations` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_tool_runs' => "CREATE TABLE IF NOT EXISTS `ai_tool_runs` (
                `id` VARCHAR(64) NOT NULL,
                `conversation_id` VARCHAR(64) NULL,
                `tool_name` VARCHAR(96) NOT NULL,
                `arguments_redacted_json` JSON NULL,
                `result_summary` TEXT NULL,
                `diff_payload` LONGTEXT NULL,
                `approval_status` ENUM('not_required', 'pending_approval', 'approved', 'rejected', 'executed') NOT NULL DEFAULT 'not_required',
                `actor_user_id` VARCHAR(64) NULL,
                `approved_by_user_id` VARCHAR(64) NULL,
                `approved_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_tool_runs_status` (`approval_status`),
                KEY `idx_ai_tool_runs_conv` (`conversation_id`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_upload_sessions' => "CREATE TABLE IF NOT EXISTS `ai_upload_sessions` (
                `id` VARCHAR(64) NOT NULL,
                `owner_user_id` VARCHAR(64) NOT NULL,
                `target_name` VARCHAR(255) NOT NULL,
                `model_name` VARCHAR(191) NOT NULL,
                `format` VARCHAR(32) NOT NULL DEFAULT 'gguf',
                `expected_size_bytes` BIGINT UNSIGNED NOT NULL,
                `uploaded_bytes` BIGINT UNSIGNED NOT NULL DEFAULT 0,
                `chunk_size_bytes` INT UNSIGNED NOT NULL DEFAULT 5242880,
                `chunk_count` INT UNSIGNED NOT NULL,
                `received_chunks_json` JSON NULL,
                `expected_sha256` CHAR(64) NULL,
                `storage_key` VARCHAR(191) NOT NULL,
                `status` ENUM('initiated', 'uploading', 'assembling', 'completed', 'cancelled', 'expired', 'failed') NOT NULL DEFAULT 'initiated',
                `error_message` TEXT NULL,
                `expires_at` DATETIME NOT NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_uploads_owner` (`owner_user_id`, `status`),
                KEY `idx_ai_uploads_expires` (`expires_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_audit_logs' => "CREATE TABLE IF NOT EXISTS `ai_audit_logs` (
                `id` VARCHAR(64) NOT NULL,
                `actor_user_id` VARCHAR(64) NULL,
                `action` VARCHAR(96) NOT NULL,
                `target_type` VARCHAR(64) NULL,
                `target_id` VARCHAR(64) NULL,
                `before_json` JSON NULL,
                `after_json` JSON NULL,
                `ip_address` VARCHAR(64) NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_audit_created` (`created_at`),
                KEY `idx_ai_audit_action` (`action`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_knowledge_sources' => "CREATE TABLE IF NOT EXISTS `ai_knowledge_sources` (
                `id` VARCHAR(64) NOT NULL,
                `source_type` ENUM('doc', 'backend_php', 'frontend_ts', 'db_schema', 'api_spec') NOT NULL DEFAULT 'doc',
                `source_key` VARCHAR(255) NOT NULL,
                `title` VARCHAR(191) NOT NULL,
                `version_hash` CHAR(64) NULL,
                `chunk_count` INT UNSIGNED NOT NULL DEFAULT 0,
                `approval_status` ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
                `approved_by_user_id` VARCHAR(64) NULL,
                `indexed_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                UNIQUE KEY `uk_ai_kb_source_key` (`source_key`),
                KEY `idx_ai_kb_approval` (`approval_status`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_knowledge_chunks' => "CREATE TABLE IF NOT EXISTS `ai_knowledge_chunks` (
                `id` VARCHAR(64) NOT NULL,
                `source_id` VARCHAR(64) NOT NULL,
                `chunk_index` INT UNSIGNED NOT NULL DEFAULT 0,
                `heading` VARCHAR(191) NULL,
                `content` LONGTEXT NOT NULL,
                `token_count` INT UNSIGNED NOT NULL DEFAULT 0,
                `keywords_json` JSON NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_kb_chunks_source` (`source_id`, `chunk_index`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            'ai_inference_jobs' => "CREATE TABLE IF NOT EXISTS `ai_inference_jobs` (
                `id` VARCHAR(64) NOT NULL,
                `request_source` ENUM('studio_chat', 'studio_coding', 'file_analysis', 'workspace_tool', 'hacos_bridge', 'hambakai_api') NOT NULL DEFAULT 'studio_chat',
                `conversation_id` VARCHAR(64) NULL,
                `assistant_message_id` VARCHAR(64) NULL,
                `node_id` VARCHAR(64) NULL,
                `model_id` VARCHAR(64) NULL,
                `model_name` VARCHAR(191) NULL,
                `runtime_type` VARCHAR(64) NOT NULL DEFAULT 'llama_cpp_pull',
                `messages_json` LONGTEXT NOT NULL,
                `options_json` JSON NULL,
                `citations_json` JSON NULL,
                `status` ENUM('queued', 'claimed', 'generating', 'completed', 'failed', 'cancelled', 'expired') NOT NULL DEFAULT 'queued',
                `streamed_content` LONGTEXT NULL,
                `result_content` LONGTEXT NULL,
                `prompt_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                `completion_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                `total_tokens` INT UNSIGNED NOT NULL DEFAULT 0,
                `tokens_per_sec` DECIMAL(10,2) NULL,
                `latency_ms` INT UNSIGNED NOT NULL DEFAULT 0,
                `error_message` TEXT NULL,
                `cancel_requested` TINYINT(1) NOT NULL DEFAULT 0,
                `created_by_user_id` VARCHAR(64) NULL,
                `claimed_at` DATETIME NULL,
                `started_at` DATETIME NULL,
                `completed_at` DATETIME NULL,
                `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (`id`),
                KEY `idx_ai_inf_jobs_status` (`status`, `created_at`),
                KEY `idx_ai_inf_jobs_node` (`node_id`, `status`),
                KEY `idx_ai_inf_jobs_conv` (`conversation_id`),
                KEY `idx_ai_inf_jobs_owner` (`created_by_user_id`, `created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];
        $__stampRes = self::applyHacosDdlMap($db, $ddls);
        if (empty($__stampRes['errors'])) {
            self::markStampFresh('schemasync_syncPrivateAiStudioSchema');
        }
        return $__stampRes;
    }
}



