-- ============================================================================
-- HAMBAK TECH — HACOS PHASE D IDENTITY AND ACCESS CONTROL (UPGRADE MIGRATION)
-- Target Engine: MySQL 8.0+ (InnoDB, utf8mb4_unicode_ci)
-- Safety: Strictly additive under hacos_* tables + idempotent default seed.
--         Preserves all existing users, user_sessions, roles, permissions,
--         wallets, telecom, verification, NECO, and Phase C hacos_* tables.
-- ============================================================================

SET NAMES utf8mb4;

-- 1. CEO & Regional CEO Appointments (Supports Multiple CEOs + SuperAdmin Bootstrap)
CREATE TABLE IF NOT EXISTS `hacos_ceo_appointments` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Scalable Scoped User Role Assignments (Multi-Department & Multi-Country)
CREATE TABLE IF NOT EXISTS `hacos_user_role_assignments` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Granular Permission Overrides (Explicit Allow / Deny with Scope Ceilings)
CREATE TABLE IF NOT EXISTS `hacos_user_permission_overrides` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Immutable Permission & Identity Change History Ledger
CREATE TABLE IF NOT EXISTS `hacos_permission_history` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. HACOS Console Session Security Policies
CREATE TABLE IF NOT EXISTS `hacos_session_policies` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Non-Interactive AI Identity Registry (Strict Zero-Login Isolation)
CREATE TABLE IF NOT EXISTS `hacos_ai_identity_registry` (
    `id` VARCHAR(36) NOT NULL,
    `employee_code` VARCHAR(48) NOT NULL,
    `display_name` VARCHAR(120) NOT NULL,
    `department_code` VARCHAR(24) NOT NULL,
    `country_code` CHAR(2) NOT NULL DEFAULT 'NG',
    `supervisor_user_id` VARCHAR(36) NULL,
    `permission_ceiling_json` JSON NOT NULL,
    `login_blocked` TINYINT(1) NOT NULL DEFAULT 1,
    `status` ENUM('locked_phase_d', 'inactive', 'retired') NOT NULL DEFAULT 'locked_phase_d',
    `created_by_user_id` VARCHAR(36) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_hair_employee_code` (`employee_code`),
    KEY `idx_hair_dept_status` (`department_code`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Seed Default Session Governance Policy
INSERT IGNORE INTO `hacos_session_policies`
(`id`, `policy_key`, `display_name`, `idle_timeout_minutes`, `max_concurrent_sessions`, `require_mfa_for_ceo_actions`, `require_ua_binding`, `revoke_on_role_change`, `allow_ai_interactive_login`)
VALUES
('hsp_default_console', 'default_console', 'Default Console Identity & Session Policy', 60, 3, 1, 1, 1, 0),
('hsp_ceo_executive',   'ceo_executive',   'Executive CEO & SuperAdmin Step-Up Policy', 30, 2, 1, 1, 1, 0);

-- 8. Seed Initial Bootstrap CEO Appointment(s) for Active SuperAdmin(s)
INSERT IGNORE INTO `hacos_ceo_appointments`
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
WHERE u.role = 'superadmin' AND u.status = 'active';
