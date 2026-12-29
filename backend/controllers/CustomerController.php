<?php
/**
 * @file CustomerController.php
 * Customer Dashboard Aggregator, Security, KYC, Documents, Store, Academy & Messages Controller
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use RuntimeException;
use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\Security;
use HambakTech\Core\Auth;
use HambakTech\Services\WalletService;
use HambakTech\Services\FootprintService;
use HambakTech\Services\AnnouncementEmailService;
use HambakTech\Services\PinSecurityService;
use HambakTech\Services\MailService;
use HambakTech\Services\DashboardConfigService;
use HambakTech\Services\ResultDocumentService;
use HambakTech\Services\StatusNormalizationService;
use HambakTech\Services\IdentityNormalizationService;
use HambakTech\Adapters\Verification\TwoSureVerifyAdapter;
use HambakTech\Adapters\Verification\VeripineAdapter;
use HambakTech\Adapters\Verification\TheGreenDomeAdapter;

class CustomerController
{
    private Database $db;
    private WalletService $walletService;

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->walletService = new WalletService();
    }

    public function dashboard(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $summary = $this->walletService->getSummary($user['id']);

        $recentTransactions = $this->db->fetchAll(
            'SELECT id, type, amount, category, reference, status, description, created_at
             FROM transactions
             WHERE user_id = :uid
             ORDER BY created_at DESC LIMIT 5',
            ['uid' => $user['id']]
        );
        foreach ($recentTransactions as &$tx) {
            $tx['amount'] = (float)$tx['amount'];
        }

        $recentOrders = $this->db->fetchAll(
            'SELECT id, service_type, plan, amount, status, metadata, created_at
             FROM telecom_orders
             WHERE user_id = :uid
             ORDER BY created_at DESC LIMIT 5',
            ['uid' => $user['id']]
        );
        foreach ($recentOrders as &$ord) {
            $ord['amount'] = (float)$ord['amount'];
            $ordMeta = is_string($ord['metadata'] ?? null)
                ? json_decode($ord['metadata'], true)
                : (is_array($ord['metadata'] ?? null) ? $ord['metadata'] : []);
            $srcRow = $ord;
            if (strtolower((string)($ord['status'] ?? '')) === 'failed' && !empty($ordMeta['refund_confirmed'])) {
                $srcRow['normalized_status'] = StatusNormalizationService::STATUS_REFUNDED;
            }
            $ord = StatusNormalizationService::attachStatusFields($ord, 'telecom', $srcRow, false);
            unset($ord['metadata']);
        }
        unset($ord);

        $notifications = $this->db->fetchAll(
            'SELECT id, title, message, type, is_read as `read`, created_at
             FROM notifications
             WHERE user_id = :uid
             ORDER BY created_at DESC LIMIT 10',
            ['uid' => $user['id']]
        );
        foreach ($notifications as &$n) {
            $n['read'] = (bool)$n['read'];
        }

        $emailSvc = new AnnouncementEmailService($this->db);
        $emailSvc->ensureSchema();
        $rawAnnouncements = $this->db->fetchAll(
            'SELECT id, title, content, category, target_audience, target_user_id, is_pinned, status, created_at
             FROM announcements
             WHERE status = "published"
             ORDER BY is_pinned DESC, created_at DESC LIMIT 20'
        );
        $announcements = array_slice(
            array_values(array_filter($rawAnnouncements, fn($a) => AnnouncementEmailService::isVisibleToUser($a, $user))),
            0,
            3
        );

        Response::success([
            'wallet' => $summary,
            'recent_transactions' => $recentTransactions,
            'recent_orders' => $recentOrders,
            'notifications' => $notifications,
            'announcements' => $announcements,
        ]);
    }

    /**
     * GET /api/customer/summary
     */
    public function summary(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $walletSummary = $this->walletService->getSummary($user['id']);

        $ordersCountRow = $this->db->fetchOne(
            'SELECT COUNT(*) as cnt FROM telecom_orders WHERE user_id = :uid',
            ['uid' => $user['id']]
        );
        $verifCountRow = $this->db->fetchOne(
            'SELECT COUNT(*) as cnt FROM verification_records WHERE user_id = :uid',
            ['uid' => $user['id']]
        );
        $unreadRow = $this->db->fetchOne(
            'SELECT COUNT(*) as cnt FROM notifications WHERE user_id = :uid AND is_read = 0',
            ['uid' => $user['id']]
        );

        $recentTxns = $this->db->fetchAll(
            'SELECT id, type, amount, category, reference, status, description, created_at
             FROM transactions
             WHERE user_id = :uid
             ORDER BY created_at DESC LIMIT 8',
            ['uid' => $user['id']]
        );

        $recentActivities = [];
        foreach ($recentTxns as $tx) {
            $recentActivities[] = [
                'id' => $tx['id'],
                'category' => (string)($tx['category'] ?? 'wallet'),
                'type' => (string)($tx['type'] ?? 'debit'),
                'title' => (string)($tx['description'] ?: ucfirst((string)$tx['category'])),
                'amount' => (float)$tx['amount'],
                'status' => (string)($tx['status'] ?? 'successful'),
                'timestamp' => (string)$tx['created_at'],
            ];
        }

        $recentOrders = $this->db->fetchAll(
            'SELECT id, service_type, service_type as service, network, phone, phone as recipient, plan, amount, status, metadata, created_at
             FROM telecom_orders
             WHERE user_id = :uid
             ORDER BY created_at DESC LIMIT 8',
            ['uid' => $user['id']]
        );
        foreach ($recentOrders as &$o) {
            $o['amount'] = (float)$o['amount'];
            $oMeta = is_string($o['metadata'] ?? null)
                ? json_decode($o['metadata'], true)
                : (is_array($o['metadata'] ?? null) ? $o['metadata'] : []);
            $srcRow = $o;
            if (strtolower((string)($o['status'] ?? '')) === 'failed' && !empty($oMeta['refund_confirmed'])) {
                $srcRow['normalized_status'] = StatusNormalizationService::STATUS_REFUNDED;
            }
            $o = StatusNormalizationService::attachStatusFields($o, 'telecom', $srcRow, false);
            unset($o['metadata']);
        }
        unset($o);

        $recentVerifications = $this->db->fetchAll(
            'SELECT id, type, service_key, search_value, cost, status, reference, slip_type, has_slip, created_at
             FROM verification_records
             WHERE user_id = :uid
             ORDER BY created_at DESC LIMIT 8',
            ['uid' => $user['id']]
        );
        foreach ($recentVerifications as &$v) {
            $v['cost'] = (float)$v['cost'];
            $v['has_slip'] = (bool)$v['has_slip'];
            $v = StatusNormalizationService::attachStatusFields($v, 'verification', $v, false);
        }
        unset($v);

        $notifications = $this->db->fetchAll(
            'SELECT id, title, message, type, is_read as `read`, action_link, created_at
             FROM notifications
             WHERE user_id = :uid
             ORDER BY created_at DESC LIMIT 15',
            ['uid' => $user['id']]
        );
        foreach ($notifications as &$n) {
            $n['read'] = (bool)$n['read'];
        }

        $emailSvcSummary = new AnnouncementEmailService($this->db);
        $emailSvcSummary->ensureSchema();
        $rawAnnouncements = $this->db->fetchAll(
            'SELECT id, title, content, category, target_audience, target_user_id, is_pinned, status, created_at
             FROM announcements
             WHERE status = "published"
             ORDER BY is_pinned DESC, created_at DESC LIMIT 20'
        );
        $announcements = array_slice(
            array_values(array_filter($rawAnnouncements, fn($a) => AnnouncementEmailService::isVisibleToUser($a, $user))),
            0,
            5
        );

        $dashboardKey = DashboardConfigService::normalizeDashboardKey(
            $user['assigned_dashboard'] ?? null,
            (string)($user['role'] ?? 'customer')
        );
        $dashboardConfig = DashboardConfigService::getConfig($this->db, $dashboardKey, 'published');
        $user['dashboard_config'] = $dashboardConfig;

        $virtualAccountState = null;
        try {
            $virtualAccountState = (new WalletController())->buildVirtualAccountPayloadForUser($user, false, false);
        } catch (Throwable) {
        }

        Response::success([
            'user' => $user,
            'dashboard_config' => $dashboardConfig,
            'metrics' => [
                'wallet_balance' => (float)$walletSummary['balance'],
                'total_transactions' => (int)$walletSummary['total_transactions'],
                'successful_transactions' => (int)$walletSummary['successful_count'],
                'pending_transactions' => (int)$walletSummary['pending_count'],
                'failed_transactions' => (int)$walletSummary['failed_count'],
                'total_funded' => (float)$walletSummary['total_funded'],
                'total_spent' => (float)$walletSummary['total_spent'],
                'total_orders' => (int)($ordersCountRow['cnt'] ?? 0),
                'total_verifications' => (int)($verifCountRow['cnt'] ?? 0),
                'unread_notifications_count' => (int)($unreadRow['cnt'] ?? 0),
            ],
            'recent_activities' => $recentActivities,
            'recent_orders' => $recentOrders,
            'recent_verifications' => $recentVerifications,
            'notifications' => $notifications,
            'announcements' => $announcements,
            'bank_details' => $virtualAccountState['virtual_account'] ?? null,
            'virtual_account_state' => $virtualAccountState,
        ]);
    }

    /**
     * GET /api/dashboard/config
     */
    public function dashboardConfig(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $targetKey = DashboardConfigService::normalizeDashboardKey(
            $user['assigned_dashboard'] ?? null,
            (string)($user['role'] ?? 'customer')
        );
        $config = DashboardConfigService::getConfig($this->db, $targetKey, 'published');
        Response::success([
            'role' => $user['role'],
            'assigned_dashboard' => $targetKey,
            'dashboard_key' => $targetKey,
            'config' => $config,
        ]);
    }

    /**
     * PUT /api/customer/pin
     */
    public function updatePin(Request $request): void
    {
        $authController = new AuthController();
        $authController->setPin($request);
    }

    /**
     * PUT /api/customer/preferences
     */
    public function updatePreferences(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $notifPrefs = $request->input('notification_preferences');
        $secSettings = $request->input('security_settings');

        $existing = $this->db->fetchOne(
            'SELECT notification_preferences, security_settings FROM user_profiles WHERE user_id = :uid',
            ['uid' => $user['id']]
        );

        $curNotif = !empty($existing['notification_preferences']) ? (json_decode((string)$existing['notification_preferences'], true) ?: []) : [];
        $curSec = !empty($existing['security_settings']) ? (json_decode((string)$existing['security_settings'], true) ?: []) : [];

        $mergedNotif = is_array($notifPrefs) ? array_merge($curNotif, $notifPrefs) : $curNotif;
        if (is_array($notifPrefs)) {
            $hasNew = array_key_exists('email_notifications', $notifPrefs);
            $hasLegacy = array_key_exists('email_alerts', $notifPrefs);
            if ($hasNew || $hasLegacy) {
                $rawVal = $hasNew ? $notifPrefs['email_notifications'] : $notifPrefs['email_alerts'];
                $enabled = filter_var($rawVal, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
                $boolVal = $enabled !== null ? $enabled : (bool)$rawVal;
                $mergedNotif['email_notifications'] = $boolVal;
                $mergedNotif['email_alerts'] = $boolVal;
            }
        }
        $mergedSec = is_array($secSettings) ? array_merge($curSec, $secSettings) : $curSec;

        $this->db->execute(
            'INSERT INTO user_profiles (user_id, notification_preferences, security_settings, updated_at)
             VALUES (:uid, :np, :ss, NOW())
             ON DUPLICATE KEY UPDATE notification_preferences = :np2, security_settings = :ss2, updated_at = NOW()',
            [
                'uid' => $user['id'],
                'np' => json_encode($mergedNotif),
                'ss' => json_encode($mergedSec),
                'np2' => json_encode($mergedNotif),
                'ss2' => json_encode($mergedSec),
            ]
        );

        $updated = Auth::user($request);
        Response::success(['user' => $updated], 'Preferences updated successfully.');
    }

    public function submitKyc(Request $request): void
    {
        $this->submitKycFull($request);
    }

    /**
     * GET /api/kyc/status
     */
    public function kycStatus(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $level = (int)($user['kyc_level'] ?? $user['tier'] ?? 1);

        $tierCatalog = [
            1 => [
                'level' => 1,
                'name' => 'Tier 1 — Starter Identity',
                'daily_limit' => 50000,
                'description' => 'Basic email and phone verified wallet for airtime, data & standard VTU purchases.',
                'allowed_services' => ['airtime', 'data', 'cable', 'electricity', 'exam', 'nin_verification'],
            ],
            2 => [
                'level' => 2,
                'name' => 'Tier 2 — Verified Enterprise Agent',
                'daily_limit' => 500000,
                'description' => 'NIN/BVN verified tier enabling higher transaction volume, identity modifications & store orders.',
                'allowed_services' => ['airtime', 'data', 'cable', 'electricity', 'exam', 'nin_verification', 'bvn_verification', 'nin_modification', 'store', 'academy'],
            ],
            3 => [
                'level' => 3,
                'name' => 'Tier 3 — Sovereign Merchant',
                'daily_limit' => 5000000,
                'description' => 'Full identity & address verified tier with dedicated virtual account eligibility and maximum limits.',
                'allowed_services' => ['all'],
            ],
        ];

        $activeSubmission = null;
        try {
            $activeSubmissionMeta = $this->db->fetchOne(
                'SELECT id FROM kyc_submissions WHERE user_id = :uid ORDER BY COALESCE(submitted_at, created_at) DESC LIMIT 1',
                ['uid' => $user['id']]
            );
            $activeSubmission = $activeSubmissionMeta
                ? $this->db->fetchOne('SELECT * FROM kyc_submissions WHERE id = :id LIMIT 1', ['id' => $activeSubmissionMeta['id']])
                : null;
            if ($activeSubmission) {
                if (!empty($activeSubmission['automated_verification_result']) && is_string($activeSubmission['automated_verification_result'])) {
                    $decodedAuto = json_decode($activeSubmission['automated_verification_result'], true);
                    if (is_array($decodedAuto)) {
                        unset($decodedAuto['provider'], $decodedAuto['provider_id'], $decodedAuto['provider_cost'], $decodedAuto['endpoint'], $decodedAuto['api_url'], $decodedAuto['raw_error']);
                    }
                    $activeSubmission['automated_verification_result'] = $decodedAuto;
                }
                if (!empty($activeSubmission['review_history']) && is_string($activeSubmission['review_history'])) {
                    $activeSubmission['review_history'] = json_decode($activeSubmission['review_history'], true);
                }
                unset($activeSubmission['provider'], $activeSubmission['provider_id']);
            }
        } catch (Throwable) {
        }

        $vaPayload = (new WalletController())->buildVirtualAccountPayloadForUser($user, false);

        $rules = [];
        try {
            $rules = $this->db->fetchAll('SELECT * FROM service_security_rules WHERE is_active = 1 ORDER BY name ASC');
            foreach ($rules as &$r) {
                $r['service_name'] = $r['service_name'] ?: $r['name'];
                $r['requires_pin'] = (bool)($r['requires_pin'] ?? $r['require_pin'] ?? true);
                $r['require_pin'] = $r['requires_pin'];
                $r['min_kyc_level'] = (int)($r['min_kyc_level'] ?? $r['min_tier'] ?? 1);
                $r['min_tier'] = $r['min_kyc_level'];
                $r['daily_limit'] = (float)($r['daily_limit'] ?? $r['max_daily_limit'] ?? 500000);
                $r['max_daily_limit'] = $r['daily_limit'];
            }
        } catch (Throwable) {
        }

        Response::success([
            'user' => $user,
            'level_info' => $tierCatalog[$level] ?? $tierCatalog[1],
            'active_submission' => $activeSubmission,
            'virtual_account' => $vaPayload['virtual_account'] ?? null,
            'virtual_account_state' => $vaPayload,
            'rules' => $rules,
        ]);
    }

    /**
     * POST /api/kyc/submit & POST /api/customer/kyc-submit
     */
    public function submitKycFull(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $rawIdempKey = trim((string)($request->header('x-idempotency-key') ?? $request->input('idempotency_key') ?? $request->input('idempotencyKey') ?? ''));
        $idempKeyNorm = $rawIdempKey !== '' ? mb_substr($rawIdempKey, 0, 120) : null;
        if ($idempKeyNorm !== null) {
            $existingSub = $this->db->fetchOne(
                'SELECT * FROM kyc_submissions WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1',
                ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
            );
            if ($existingSub) {
                if (!empty($existingSub['automated_verification_result']) && is_string($existingSub['automated_verification_result'])) {
                    $dec = json_decode($existingSub['automated_verification_result'], true);
                    if (is_array($dec)) {
                        unset($dec['provider'], $dec['provider_id'], $dec['provider_cost'], $dec['raw_error']);
                    }
                    $existingSub['automated_verification_result'] = $dec;
                }
                Response::success([
                    'idempotent_replay' => true,
                    'submission_id' => $existingSub['id'],
                    'submission' => $existingSub,
                    'instant_verified' => ($existingSub['status'] ?? '') === 'verified',
                    'verification_reference' => $existingSub['verification_reference'] ?? null,
                ], 'KYC submission already received.');
                return;
            }
        }

        $targetLevel = max(2, min(3, (int)$request->input('target_level', 2)));
        $fullLegalName = trim((string)$request->input('full_legal_name', $user['full_name'] ?? ''));
        $dob = trim((string)$request->input('date_of_birth', ''));
        $phone = trim((string)$request->input('phone_number', $user['phone_number'] ?? ''));
        $email = trim((string)$request->input('email', $user['email'] ?? ''));
        $resAddress = trim((string)($request->input('residential_address') ?? $request->input('address', '')));
        $state = trim((string)$request->input('state', ''));
        $lga = trim((string)$request->input('lga', ''));
        $nin = preg_replace('/\D/', '', (string)$request->input('nin', ''));
        $bvn = preg_replace('/\D/', '', (string)$request->input('bvn', ''));
        $idType = strtoupper(trim((string)$request->input('id_type', !empty($bvn) ? 'BVN' : 'NIN')));
        $idNumber = trim((string)$request->input('id_number', $nin ?: $bvn));
        $idDocUrl = trim((string)($request->input('id_document_url') ?? $request->input('doc_url', '')));
        $selfieUrl = trim((string)$request->input('selfie_url', ''));
        $poaUrl = trim((string)$request->input('proof_of_address_url', ''));
        $consent = (bool)$request->input('consent_obtained', true);
        $dvaConsent = filter_var($request->input('dva_consent', $consent), FILTER_VALIDATE_BOOLEAN);
        $dvaBankCode = trim((string)($request->input('bank_code') ?? $request->input('dva_bank_code', '')));
        $dvaBankAccountNo = preg_replace('/\D/', '', (string)($request->input('bank_account_number') ?? $request->input('account_number', '')));
        $autoVerify = (bool)$request->input('auto_verify', false);

        if (empty($idNumber) && empty($nin) && empty($bvn)) {
            Response::error('Identification number (NIN or BVN) is required.', 422);
        }

        if ($idType === 'NIN' && empty($nin)) {
            $nin = preg_replace('/\D/', '', $idNumber);
        }
        if ($idType === 'BVN' && empty($bvn)) {
            $bvn = preg_replace('/\D/', '', $idNumber);
        }

        if ($nin !== '' && strlen($nin) !== 11) {
            Response::error('NIN must be exactly 11 numeric digits.', 422);
            return;
        }
        if ($bvn !== '' && strlen($bvn) !== 11) {
            Response::error('BVN must be exactly 11 numeric digits.', 422);
            return;
        }

        // Prevent claiming an NIN/BVN already verified on another customer's account
        if ($nin !== '') {
            $dupNin = $this->db->fetchOne(
                'SELECT user_id FROM user_profiles WHERE nin = :nin AND user_id != :uid LIMIT 1',
                ['nin' => $nin, 'uid' => $user['id']]
            );
            if ($dupNin) {
                Response::error('This NIN is already linked to another HambakTech account.', 409);
                return;
            }
        }
        if ($bvn !== '') {
            $dupBvn = $this->db->fetchOne(
                'SELECT user_id FROM user_profiles WHERE bvn = :bvn AND user_id != :uid LIMIT 1',
                ['bvn' => $bvn, 'uid' => $user['id']]
            );
            if ($dupBvn) {
                Response::error('This BVN is already linked to another HambakTech account.', 409);
                return;
            }
        }

        $kycDocIds = [];
        foreach ([$idDocUrl, $selfieUrl, $poaUrl] as $kycVal) {
            if ($kycVal !== '') {
                $did = ResultDocumentService::extractDocumentIdFromValue($kycVal);
                if ($did !== null && !in_array($did, $kycDocIds, true)) {
                    $kycDocIds[] = $did;
                }
            }
        }
        foreach ([$request->input('document_ids', []), $request->input('supporting_documents', [])] as $extraDocList) {
            if (is_array($extraDocList)) {
                foreach ($extraDocList as $entry) {
                    $did = ResultDocumentService::extractDocumentIdFromValue($entry);
                    if ($did !== null && !in_array($did, $kycDocIds, true)) {
                        $kycDocIds[] = $did;
                    }
                }
            }
        }
        if (!empty($kycDocIds)) {
            try {
                ResultDocumentService::validateDocumentsForLinking(
                    $this->db,
                    (string)$user['id'],
                    $kycDocIds,
                    'kyc_submission',
                    null,
                    true
                );
            } catch (\InvalidArgumentException $e) {
                Response::error($e->getMessage(), 422);
                return;
            } catch (\RuntimeException $e) {
                Response::error($e->getMessage(), 409);
                return;
            }
        }

        $kycId = Security::generateUuid();
        $status = 'pending';
        $instantVerified = false;
        $verifRef = null;
        $autoResult = null;
        $needsAutoLookup = ($autoVerify && ($nin !== '' || $bvn !== '') && $targetLevel < 3);

        if ($autoVerify && ($nin !== '' || $bvn !== '') && $targetLevel >= 3) {
            $autoResult = [
                'verified' => false,
                'status' => 'pending_manual_review',
                'reason' => 'Level 3 Enhanced KYC requires manual compliance inspection of selfie and proof of address.',
            ];
        }

        $historyEntry = [[
            'action' => 'submitted',
            'status' => 'pending',
            'by' => $user['full_name'] ?? $user['email'],
            'notes' => 'Submitted for compliance review.',
            'timestamp' => date('c'),
        ]];

        // Atomically reserve KYC submission record (free — no wallet debit or fee) BEFORE any external provider call
        try {
            $txResult = $this->db->withTransaction(function (Database $db) use (
                $user,
                $idempKeyNorm,
                $kycId,
                $targetLevel,
                $nin,
                $bvn,
                $idType,
                $idNumber,
                $fullLegalName,
                $dob,
                $phone,
                $email,
                $resAddress,
                $state,
                $lga,
                $idDocUrl,
                $selfieUrl,
                $poaUrl,
                $consent,
                $autoResult,
                $historyEntry,
                $kycDocIds
            ) {
                if ($idempKeyNorm !== null) {
                    $lockedExisting = $db->fetchOne(
                        'SELECT * FROM kyc_submissions WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1 FOR UPDATE',
                        ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                    );
                    if ($lockedExisting) {
                        return ['existing_submission' => $lockedExisting];
                    }
                }

                try {
                    $db->execute(
                        'INSERT INTO kyc_submissions
                         (id, user_id, target_level, verification_method, verification_reference, idempotency_key, payment_reference, full_legal_name, date_of_birth,
                          phone_number, email, residential_address, state, lga, nin, bvn, id_type, id_number, doc_url,
                          id_document_url, selfie_url, proof_of_address_url, consent_obtained, consent_timestamp,
                          automated_verification_result, status, review_history, submitted_at, created_at)
                         VALUES
                         (:id, :uid, :lvl, :meth, :vref, :ikey, :pref, :fname, :dob,
                          :phone, :email, :addr, :state, :lga, :nin, :bvn, :itype, :inum, :doc,
                          :idoc, :selfie, :poa, :cons, NOW(),
                          :autores, "pending", :hist, NOW(), NOW())',
                        [
                            'id' => $kycId,
                            'uid' => $user['id'],
                            'lvl' => $targetLevel,
                            'meth' => strtolower($idType),
                            'vref' => null,
                            'ikey' => $idempKeyNorm,
                            'pref' => null,
                            'fname' => $fullLegalName,
                            'dob' => $dob ?: null,
                            'phone' => $phone,
                            'email' => $email,
                            'addr' => $resAddress,
                            'state' => $state,
                            'lga' => $lga,
                            'nin' => $nin ?: null,
                            'bvn' => $bvn ?: null,
                            'itype' => $idType,
                            'inum' => $idNumber,
                            'doc' => $idDocUrl,
                            'idoc' => $idDocUrl,
                            'selfie' => $selfieUrl ?: null,
                            'poa' => $poaUrl ?: null,
                            'cons' => $consent ? 1 : 0,
                            'autores' => $autoResult ? json_encode($autoResult) : null,
                            'hist' => json_encode($historyEntry),
                        ]
                    );
                } catch (Throwable $insEx) {
                    $isDup = ($insEx instanceof \PDOException && ((string)$insEx->getCode() === '23000' || (int)($insEx->errorInfo[1] ?? 0) === 1062))
                        || str_contains(strtolower($insEx->getMessage()), 'duplicate entry');
                    if ($isDup) {
                        throw $insEx;
                    }
                    $db->execute(
                        'INSERT INTO kyc_submissions (id, user_id, id_type, id_number, doc_url, status, created_at)
                         VALUES (:id, :uid, :type, :num, :doc, "pending", NOW())',
                        [
                            'id' => $kycId,
                            'uid' => $user['id'],
                            'type' => $idType,
                            'num' => $idNumber,
                            'doc' => $idDocUrl,
                        ]
                    );
                }

                if (!empty($kycDocIds)) {
                    ResultDocumentService::linkUploadedDocuments(
                        $db,
                        (string)$user['id'],
                        $kycDocIds,
                        'kyc_submission',
                        $kycId,
                        true
                    );
                }

                return ['reserved' => true];
            });
        } catch (RuntimeException $e) {
            if ((int)$e->getCode() === 409) {
                Response::error($e->getMessage(), 409);
                return;
            }
            if (str_contains($e->getMessage(), 'already linked')) {
                Response::error($e->getMessage(), 409);
                return;
            }
            Security::logPrivateError('KycSubmissionTx', $e, ['user_id' => $user['id'], 'kyc_id' => $kycId]);
            Response::error(Security::ERR_PROVIDER_UNAVAILABLE, 500);
            return;
        } catch (Throwable $e) {
            $isDupRace = $idempKeyNorm !== null && (
                ($e instanceof \PDOException && ((string)$e->getCode() === '23000' || (int)($e->errorInfo[1] ?? 0) === 1062))
                || str_contains(strtolower($e->getMessage()), 'duplicate entry')
            );
            if ($isDupRace) {
                $existingSub = $this->db->fetchOne(
                    'SELECT * FROM kyc_submissions WHERE user_id = :uid AND idempotency_key = :ikey LIMIT 1',
                    ['uid' => $user['id'], 'ikey' => $idempKeyNorm]
                );
                if ($existingSub) {
                    if (!empty($existingSub['automated_verification_result']) && is_string($existingSub['automated_verification_result'])) {
                        $dec = json_decode($existingSub['automated_verification_result'], true);
                        if (is_array($dec)) {
                            unset($dec['provider'], $dec['provider_id'], $dec['provider_cost'], $dec['raw_error']);
                        }
                        $existingSub['automated_verification_result'] = $dec;
                    }
                    Response::success([
                        'idempotent_replay' => true,
                        'submission_id' => $existingSub['id'],
                        'submission' => $existingSub,
                        'instant_verified' => ($existingSub['status'] ?? '') === 'verified',
                        'verification_reference' => $existingSub['verification_reference'] ?? null,
                    ], 'KYC submission already received.');
                    return;
                }
            }
            Security::logPrivateError('KycSubmissionTx', $e, ['user_id' => $user['id'], 'kyc_id' => $kycId]);
            Response::error(Security::ERR_PROVIDER_UNAVAILABLE, 500);
            return;
        }

        if (!empty($txResult['existing_submission'])) {
            $existingSub = $txResult['existing_submission'];
            if (!empty($existingSub['automated_verification_result']) && is_string($existingSub['automated_verification_result'])) {
                $dec = json_decode($existingSub['automated_verification_result'], true);
                if (is_array($dec)) {
                    unset($dec['provider'], $dec['provider_id'], $dec['provider_cost'], $dec['raw_error']);
                }
                $existingSub['automated_verification_result'] = $dec;
            }
            Response::success([
                'idempotent_replay' => true,
                'submission_id' => $existingSub['id'],
                'submission' => $existingSub,
                'instant_verified' => ($existingSub['status'] ?? '') === 'verified',
                'verification_reference' => $existingSub['verification_reference'] ?? null,
            ], 'KYC submission already received.');
            return;
        }

        if (!empty($kycDocIds)) {
            ResultDocumentService::recordDocumentAudit($this->db, $user, 'KYC_DOCUMENTS_LINKED', [
                'kyc_id' => $kycId,
                'target_level' => $targetLevel,
                'document_ids' => $kycDocIds,
            ], $request->getIp());
        }

        // External provider auto-verification executes strictly outside DB transaction (free for customer)
        if ($needsAutoLookup) {
            try {
                $isBvnLookup = ($nin === '' && $bvn !== '');
                $idKind = $isBvnLookup ? 'BVN' : 'NIN';

                // Use ONLY the Admin-selected automated KYC provider (default: veripine) — zero automatic fallback.
                $selectedProv = 'veripine';
                try {
                    $cfgRow = $this->db->fetchOne(
                        'SELECT setting_value FROM system_settings WHERE setting_key = "kyc_auto_verify_provider" LIMIT 1'
                    );
                    $cand = strtolower(trim((string)($cfgRow['setting_value'] ?? '')));
                    if (in_array($cand, ['veripine', '2sureverify', 'thegreendome'], true)) {
                        $selectedProv = $cand;
                    }
                } catch (Throwable) {
                }

                $adapter = match ($selectedProv) {
                    '2sureverify' => new TwoSureVerifyAdapter(),
                    'thegreendome' => new TheGreenDomeAdapter(),
                    default => new VeripineAdapter(),
                };
                $usedProv = $selectedProv;
                $res = null;
                $preErrorType = null;

                if (!$adapter->hasCredentials()) {
                    $preErrorType = 'provider_unconfigured';
                } elseif (method_exists($adapter, 'checkBalance')) {
                    $balRes = $adapter->checkBalance();
                    $balErr = IdentityNormalizationService::classifyProviderError(
                        (string)($balRes['message'] ?? ''),
                        (int)($balRes['code'] ?? 0),
                        $balRes['raw'] ?? null
                    );
                    if ((!empty($balRes['success']) && (float)($balRes['balance'] ?? 0) <= 0) || (empty($balRes['success']) && $balErr === 'insufficient_funds')) {
                        $preErrorType = 'insufficient_funds';
                    }
                }

                if ($preErrorType === null) {
                    $res = match ($selectedProv) {
                        '2sureverify' => $adapter->verify(
                            $nin !== '' ? 'api/v1/nin_v1.php' : 'api/v1/bvn_v1.php',
                            $nin !== '' ? ['nin' => $nin, 'slip_type' => 'ninStandard'] : ['bvn' => $bvn, 'slip_type' => 'bvnBasic']
                        ),
                        'thegreendome' => $adapter->verify(
                            $nin !== '' ? '/nin/' : '/bvn/',
                            $nin !== '' ? ['nin' => $nin] : ['bvn' => $bvn]
                        ),
                        default => $adapter->verify(
                            $nin !== '' ? '/nin-verification' : '/bvn-verification',
                            $nin !== '' ? ['nin' => $nin] : ['bvn' => $bvn]
                        ),
                    };
                }

                if (is_array($res) && !empty($res['success']) && empty($res['is_simulated'])) {
                    $verifRef = !empty($res['reference'])
                        ? (string)$res['reference']
                        : 'KYC_VER_' . strtoupper(bin2hex(random_bytes(5)));
                    $match = IdentityNormalizationService::matchKycIdentity(
                        $res,
                        $fullLegalName,
                        (string)($user['full_name'] ?? $fullLegalName),
                        $dob,
                        $isBvnLookup
                    );

                    $identityMatched = !empty($match['verified']);
                    $safeSummary = [
                        'verified' => $identityMatched,
                        'provider' => $usedProv,
                        'id_type_checked' => $idKind,
                        'legal_name_matched' => !empty($match['legal_name_matched']),
                        'account_name_matched' => !empty($match['account_name_matched']),
                        'dob_checked' => !empty($match['dob_checked']),
                        'dob_matched' => $match['dob_matched'],
                        'reason_code' => (string)($match['reason_code'] ?? ($identityMatched ? 'matched' : 'name_mismatch')),
                        'reference' => $verifRef,
                        'timestamp' => date('c'),
                    ];
                    $autoResult = $safeSummary;

                    if ($identityMatched) {
                        $status = 'verified';
                        $instantVerified = true;
                        $historyEntry[0]['status'] = 'verified';
                        $historyEntry[0]['notes'] = 'Submitted and identity-matched via live verification gateway.';
                    } else {
                        $status = 'pending';
                        $instantVerified = false;
                        $reasonCode = (string)($match['reason_code'] ?? 'name_mismatch');
                        $autoResult['reason'] = match ($reasonCode) {
                            'incomplete_registry_data' => 'Registry response did not include complete name details. Escalated for manual compliance review.',
                            'dob_mismatch' => 'Submitted date of birth does not match the identity registry record. Escalated for manual compliance review.',
                            default => "Identity details returned for your {$idKind} do not match your account profile / submitted legal name. Escalated for manual compliance review.",
                        };
                    }
                } else {
                    $errorType = $preErrorType ?? (string)(
                        $res['error_type'] ?? IdentityNormalizationService::classifyProviderError(
                            (string)($res['message'] ?? ''),
                            (int)($res['code'] ?? 0),
                            $res['raw_error'] ?? null
                        )
                    );
                    $customerReason = match ($errorType) {
                        'no_record_found' => "No record was found for the submitted {$idKind} in the identity registry. Please double-check all 11 digits or wait for manual review.",
                        'identifier_restricted' => "The submitted {$idKind} appears to be restricted for automated checks. Routed for manual compliance review.",
                        'invalid_identifier' => "The submitted {$idKind} format could not be verified automatically. Please double-check all 11 digits.",
                        'provider_timeout' => 'Automated verification timed out. Your submission has been routed to manual review.',
                        default => 'Automated verification is temporarily unavailable. Your submission has been routed to manual review.',
                    };
                    $autoResult = [
                        'verified' => false,
                        'provider' => $usedProv,
                        'id_type_checked' => $idKind,
                        'reason_code' => $errorType,
                        'error_type' => $errorType,
                        'error' => $customerReason,
                        'reason' => $customerReason,
                        'timestamp' => date('c'),
                    ];
                }
            } catch (Throwable $e) {
                Security::logPrivateError('KycAutoVerify', $e, ['user_id' => $user['id'], 'kyc_id' => $kycId]);
                $autoResult = [
                    'verified' => false,
                    'reason_code' => 'provider_error',
                    'error_type' => 'provider_error',
                    'error' => 'Automated verification is temporarily unavailable due to a technical issue. Routed to manual review.',
                    'timestamp' => date('c'),
                ];
            }

            try {
                $this->db->execute(
                    'UPDATE kyc_submissions
                     SET verification_reference = :vref,
                         automated_verification_result = :autores,
                         status = :st,
                         review_history = :hist,
                         updated_at = NOW()
                     WHERE id = :id',
                    [
                        'vref' => $verifRef,
                        'autores' => $autoResult ? json_encode($autoResult) : null,
                        'st' => $status,
                        'hist' => json_encode($historyEntry),
                        'id' => $kycId,
                    ]
                );
            } catch (Throwable) {
                try {
                    $this->db->execute(
                        'UPDATE kyc_submissions SET status = :st WHERE id = :id',
                        ['st' => $status, 'id' => $kycId]
                    );
                } catch (Throwable) {
                }
            }
        }

        // Update user KYC status/tier ONLY on genuine verified match — NEVER downgrade an already-verified customer
        $dvaResultState = null;
        if ($instantVerified) {
            try {
                $this->db->execute(
                    'UPDATE users SET kyc_status = "verified", tier = GREATEST(tier, :lvl), kyc_level = GREATEST(kyc_level, :lvl2), updated_at = NOW() WHERE id = :id',
                    ['lvl' => $targetLevel, 'lvl2' => $targetLevel, 'id' => $user['id']]
                );
            } catch (Throwable) {
                $this->db->execute(
                    'UPDATE users SET kyc_status = "verified", tier = GREATEST(tier, :lvl), updated_at = NOW() WHERE id = :id',
                    ['lvl' => $targetLevel, 'id' => $user['id']]
                );
            }
        } elseif (strtolower((string)($user['kyc_status'] ?? '')) !== 'verified') {
            $this->db->execute(
                'UPDATE users SET kyc_status = "pending", updated_at = NOW() WHERE id = :id AND LOWER(COALESCE(kyc_status, "")) != "verified"',
                ['id' => $user['id']]
            );
        }

        // Persist DVA consent & bank code preference; only update verified NIN/BVN when instantVerified succeeded
        if ($instantVerified) {
            try {
                $this->db->execute(
                    'INSERT INTO user_profiles (user_id, nin, bvn, address, state, lga, date_of_birth, dva_consent, dva_consent_at, dva_bank_code, updated_at)
                     VALUES (:uid, :nin, :bvn, :addr, :st, :lga, :dob, :dc1, CASE WHEN :dc2 = 1 THEN NOW() ELSE NULL END, :dbc, NOW())
                     ON DUPLICATE KEY UPDATE
                        nin = COALESCE(NULLIF(:nin2, ""), nin),
                        bvn = COALESCE(NULLIF(:bvn2, ""), bvn),
                        address = COALESCE(NULLIF(:addr2, ""), address),
                        state = COALESCE(NULLIF(:st2, ""), state),
                        lga = COALESCE(NULLIF(:lga2, ""), lga),
                        date_of_birth = COALESCE(NULLIF(:dob2, ""), date_of_birth),
                        dva_consent = CASE WHEN :dc3 = 1 THEN 1 ELSE dva_consent END,
                        dva_consent_at = CASE WHEN :dc4 = 1 AND dva_consent_at IS NULL THEN NOW() ELSE dva_consent_at END,
                        dva_bank_code = COALESCE(NULLIF(:dbc2, ""), dva_bank_code),
                        updated_at = NOW()',
                    [
                        'uid' => $user['id'],
                        'nin' => $nin ?: null,
                        'bvn' => $bvn ?: null,
                        'addr' => $resAddress ?: null,
                        'st' => $state ?: null,
                        'lga' => $lga ?: null,
                        'dob' => $dob ?: null,
                        'dc1' => $dvaConsent ? 1 : 0,
                        'dc2' => $dvaConsent ? 1 : 0,
                        'dbc' => $dvaBankCode ?: null,
                        'nin2' => $nin,
                        'bvn2' => $bvn,
                        'addr2' => $resAddress,
                        'st2' => $state,
                        'lga2' => $lga,
                        'dob2' => $dob,
                        'dc3' => $dvaConsent ? 1 : 0,
                        'dc4' => $dvaConsent ? 1 : 0,
                        'dbc2' => $dvaBankCode,
                    ]
                );
            } catch (Throwable) {
            }

            try {
                $promotedUser = $this->db->fetchOne('SELECT * FROM users WHERE id = :id LIMIT 1', ['id' => $user['id']]);
                if ($promotedUser && !empty($promotedUser['email_verified'])) {
                    $dvaResultState = (new WalletController())->autoProvisionDvaIfEligible($promotedUser, [
                        'bvn' => $bvn,
                        'bank_code' => $dvaBankCode,
                        'account_number' => $dvaBankAccountNo,
                    ]);
                }
            } catch (Throwable) {
            }
        } elseif ($dvaConsent || $dvaBankCode !== '') {
            try {
                $this->db->execute(
                    'INSERT INTO user_profiles (user_id, dva_consent, dva_consent_at, dva_bank_code, updated_at)
                     VALUES (:uid, :dc1, CASE WHEN :dc2 = 1 THEN NOW() ELSE NULL END, :dbc1, NOW())
                     ON DUPLICATE KEY UPDATE
                        dva_consent = CASE WHEN :dc3 = 1 THEN 1 ELSE dva_consent END,
                        dva_consent_at = CASE WHEN :dc4 = 1 AND dva_consent_at IS NULL THEN NOW() ELSE dva_consent_at END,
                        dva_bank_code = COALESCE(NULLIF(:dbc2, ""), dva_bank_code),
                        updated_at = NOW()',
                    [
                        'uid' => $user['id'],
                        'dc1' => $dvaConsent ? 1 : 0,
                        'dc2' => $dvaConsent ? 1 : 0,
                        'dbc1' => $dvaBankCode ?: null,
                        'dc3' => $dvaConsent ? 1 : 0,
                        'dc4' => $dvaConsent ? 1 : 0,
                        'dbc2' => $dvaBankCode,
                    ]
                );
            } catch (Throwable) {
            }
        }

        // Notify compliance staff/admins with valid NOT NULL user_id
        try {
            $admins = $this->db->fetchAll('SELECT id, email, full_name FROM users WHERE role IN ("admin", "superadmin", "manager", "staff") AND status = "active"');
            foreach ($admins as $adm) {
                $this->db->execute(
                    'INSERT INTO notifications (id, user_id, title, message, type, is_read, created_at)
                     VALUES (:id, :uid, :title, :msg, "info", 0, NOW())',
                    [
                        'id' => Security::generateUuid(),
                        'uid' => $adm['id'],
                        'title' => "KYC Submission: {$fullLegalName} (Tier {$targetLevel})",
                        'msg' => "Customer {$fullLegalName} submitted {$idType} KYC upgrade request. Status: {$status}.",
                    ]
                );
            }
        } catch (Throwable) {
        }

        // Dispatch official KYC automated email notifications (best-effort)
        try {
            $mailer = new MailService();
            $safeName = htmlspecialchars((string)($user['full_name'] ?? $fullLegalName), ENT_QUOTES, 'UTF-8');
            $safeType = htmlspecialchars((string)$idType, ENT_QUOTES, 'UTF-8');
            if ($instantVerified) {
                $custHtml = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                    . "<h2 style='margin:0 0 12px;color:#059669;'>KYC Tier {$targetLevel} Verified</h2>"
                    . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                    . "<p style='color:#334155;'>Your {$safeType} KYC submission has been verified automatically and your account is now upgraded to <strong>Tier {$targetLevel}</strong>.</p>"
                    . "<p style='margin-top:20px;color:#64748b;font-size:12px;'>Need assistance? Reply to this email or contact support@hambaktech.com.ng.</p></div>";
                $mailer->send(
                    (string)$user['email'],
                    (string)($user['full_name'] ?? $fullLegalName),
                    "KYC Tier {$targetLevel} Approved — HAMBAKTECH",
                    $custHtml,
                    null,
                    MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'KYC_INSTANT_VERIFIED_EMAIL']
                );
            } else {
                $custHtml = "<div style='font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;'>"
                    . "<h2 style='margin:0 0 12px;color:#0f172a;'>KYC Submission Received</h2>"
                    . "<p style='color:#334155;'>Hello <strong>{$safeName}</strong>,</p>"
                    . "<p style='color:#334155;'>We have received your <strong>Tier {$targetLevel} ({$safeType})</strong> KYC verification submission (Reference: <code>{$kycId}</code>). Our compliance team will review and notify you shortly.</p>"
                    . "<p style='margin-top:20px;color:#64748b;font-size:12px;'>Questions? Reply directly to support@hambaktech.com.ng.</p></div>";
                $mailer->send(
                    (string)$user['email'],
                    (string)($user['full_name'] ?? $fullLegalName),
                    "KYC Tier {$targetLevel} Submission Received — HAMBAKTECH",
                    $custHtml,
                    null,
                    MailService::NOTIFICATION_OPTIONS + ['audit_action' => 'KYC_SUBMISSION_RECEIPT_EMAIL']
                );
            }
        } catch (Throwable) {
        }

        $submission = $this->db->fetchOne('SELECT * FROM kyc_submissions WHERE id = :id', ['id' => $kycId]);
        if ($submission && !empty($submission['automated_verification_result']) && is_string($submission['automated_verification_result'])) {
            $decodedAuto = json_decode($submission['automated_verification_result'], true);
            if (is_array($decodedAuto)) {
                unset($decodedAuto['provider'], $decodedAuto['provider_id'], $decodedAuto['provider_cost'], $decodedAuto['raw_error']);
            }
            $submission['automated_verification_result'] = $decodedAuto;
        }
        $refreshedUser = Auth::user($request);
        $vaPayloadFinal = $dvaResultState['payload'] ?? null;
        if (!$vaPayloadFinal && $refreshedUser) {
            try {
                $vaPayloadFinal = (new WalletController())->buildVirtualAccountPayloadForUser($refreshedUser, false, false);
            } catch (Throwable) {
            }
        }

        Response::success([
            'submission_id' => $kycId,
            'submission' => $submission,
            'user' => $refreshedUser,
            'instant_verified' => $instantVerified,
            'verification_reference' => $verifRef,
            'virtual_account_state' => $vaPayloadFinal,
        ], $instantVerified
            ? 'Your KYC submission was verified and your account tier has been upgraded!'
            : 'KYC submission received and queued for compliance review.');
    }

    /**
     * POST /api/kyc/authorize-purchase
     */
    public function authorizePurchase(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $serviceKey = trim((string)$request->input('service_key', ''));
        $amount = (float)$request->input('amount', 0);
        $pin = trim((string)$request->input('pin', ''));

        if (empty($serviceKey)) {
            Response::error('Service key is required for authorization.', 422);
        }

        $rule = null;
        try {
            $rule = $this->db->fetchOne(
                'SELECT * FROM service_security_rules WHERE service_key = :sk AND is_active = 1',
                ['sk' => $serviceKey]
            );
        } catch (Throwable) {
        }

        if (!$rule) {
            $rule = [
                'id' => 'default_' . $serviceKey,
                'service_key' => $serviceKey,
                'service_name' => ucwords(str_replace('_', ' ', $serviceKey)),
                'requires_pin' => true,
                'min_kyc_level' => 1,
                'daily_limit' => 500000.0,
            ];
        } else {
            $rule['service_name'] = $rule['service_name'] ?: $rule['name'];
            $rule['requires_pin'] = (bool)($rule['requires_pin'] ?? $rule['require_pin'] ?? true);
            $rule['min_kyc_level'] = (int)($rule['min_kyc_level'] ?? $rule['min_tier'] ?? 1);
            $rule['daily_limit'] = (float)($rule['daily_limit'] ?? $rule['max_daily_limit'] ?? 500000);
        }

        $userLevel = (int)($user['kyc_level'] ?? $user['tier'] ?? 1);
        if ($userLevel < (int)$rule['min_kyc_level']) {
            Response::error("KYC Tier {$rule['min_kyc_level']} is required for this service. Please complete your Identity & KYC verification.", 403);
        }

        if ($amount > 0 && $amount > (float)$rule['daily_limit']) {
            Response::error("Transaction amount exceeds the service daily limit of ₦" . number_format((float)$rule['daily_limit'], 2) . ".", 403);
        }

        // Check PIN if required via centralized PinSecurityService (enforces setup, lockout, & configured length)
        if (!empty($rule['requires_pin'])) {
            $pinService = new PinSecurityService($this->db);
            $pinService->requireValidPin($user, $request->getBody(), $serviceKey, $serviceKey);
        }

        // Check wallet balance
        $summary = $this->walletService->getSummary($user['id']);
        $balance = (float)$summary['balance'];
        if ($amount > 0 && $balance < $amount) {
            Response::error(Security::ERR_CUSTOMER_WALLET, 400);
        }

        Response::success([
            'authorized' => true,
            'balance_remaining' => max(0, $balance - $amount),
            'service_rule' => $rule,
        ], 'Transaction authorized.');
    }

    /**
     * GET /api/kyc/virtual-account
     */
    public function virtualAccount(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $syncPending = ((string)$request->query('sync', '0')) === '1';
        $payload = (new WalletController())->buildVirtualAccountPayloadForUser($user, $syncPending, true);
        Response::success($payload);
    }

    /**
     * POST /api/customer/upload
     */
    public function uploadDocument(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $docType = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$request->input('document_type', 'kyc_document')) ?: 'kyc_document';
        $rawDomain = trim((string)$request->input('application_domain', ''));
        $rawAppId = trim((string)$request->input('application_id', ''));
        $linkedDomain = null;
        $linkedAppId = null;

        if ($rawAppId !== '') {
            if ($rawDomain === 'support_ticket') {
                $tRow = $this->db->fetchOne('SELECT id, user_id FROM support_tickets WHERE id = :id LIMIT 1', ['id' => $rawAppId]);
                if (!$tRow || ((string)$tRow['user_id'] !== (string)$user['id'] && !Auth::isAdmin($user))) {
                    Response::forbidden('Referenced support ticket was not found or belongs to another customer.');
                }
                $linkedDomain = 'support_ticket';
                $linkedAppId = (string)$tRow['id'];
            } elseif ($rawDomain === '' || $rawDomain === 'kyc_submission') {
                $kRow = $this->db->fetchOne('SELECT id, user_id FROM kyc_submissions WHERE id = :id LIMIT 1', ['id' => $rawAppId]);
                if (!$kRow || ((string)$kRow['user_id'] !== (string)$user['id'] && !Auth::isAdmin($user))) {
                    Response::forbidden('Referenced KYC submission was not found or belongs to another customer.');
                }
                $linkedDomain = 'kyc_submission';
                $linkedAppId = (string)$kRow['id'];
            } else {
                Response::error('Unsupported document application domain.', 422);
            }
        }

        if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            Response::error('Valid file upload is required.', 422);
        }

        try {
            $stored = ResultDocumentService::storeUploadedDocument($this->db, $_FILES['file'], (string)$user['id'], [
                'document_type' => $docType,
                'application_domain' => $linkedDomain,
                'application_id' => $linkedAppId,
                'subdir' => 'uploads',
                'prefix' => $docType,
                'file_url_prefix' => '/api/customer/document/',
                'max_bytes' => 5 * 1024 * 1024,
                'allowed_exts' => ['jpg', 'jpeg', 'png', 'webp', 'pdf'],
            ]);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (Throwable $e) {
            Security::logPrivateError('CustomerDocUpload', $e, ['user_id' => $user['id'], 'doc_type' => $docType]);
            Response::error('Failed to securely store uploaded document.', 500);
        }

        ResultDocumentService::recordDocumentAudit($this->db, $user, 'CUSTOMER_DOCUMENT_UPLOADED', [
            'document_id' => $stored['id'],
            'document_type' => $docType,
            'application_domain' => $linkedDomain,
            'application_id' => $linkedAppId,
            'sha256_hash' => $stored['sha256_hash'],
            'file_size' => $stored['file_size'],
        ], $request->getIp());

        Response::success([
            'id' => $stored['id'],
            'file_url' => $stored['file_url'],
            'file_name' => $stored['original_name'],
            'mime_type' => $stored['mime_type'],
            'sha256_hash' => $stored['sha256_hash'],
        ], 'Document uploaded securely.');
    }

    /**
     * POST /api/customer/avatar
     * Restricted secure customer profile avatar upload (JPEG, PNG, WEBP only, max 2MB).
     */
    public function uploadAvatar(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $bytes = null;
        $ext = null;

        $uploadedFile = null;
        if (isset($_FILES['file']) && ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
            $uploadedFile = $_FILES['file'];
        } elseif (isset($_FILES['avatar']) && ($_FILES['avatar']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
            $uploadedFile = $_FILES['avatar'];
        }

        if ($uploadedFile !== null) {
            if (($uploadedFile['error'] ?? UPLOAD_ERR_OK) !== UPLOAD_ERR_OK) {
                Response::error('Avatar upload failed during transfer. Please try a smaller image (max 2MB).', 422);
            }
            $validation = ResultDocumentService::validateSupportingDocumentFile(
                $uploadedFile,
                2 * 1024 * 1024,
                ['jpg', 'jpeg', 'png', 'webp']
            );
            if (empty($validation['ok']) || !is_string($validation['bytes'])) {
                Response::error((string)($validation['error'] ?? 'Invalid avatar image upload.'), 422);
            }
            $bytes = $validation['bytes'];
            $ext = ($validation['ext'] === 'jpeg') ? 'jpg' : (string)$validation['ext'];
        } else {
            $rawData = (string)($request->input('file_data') ?? $request->input('fileData') ?? '');
            if ($rawData === '') {
                Response::error('Please select a JPEG, PNG, or WEBP image (max 2MB).', 422);
            }
            if (preg_match('/^data:[^;]+;base64,(.+)$/', $rawData, $m)) {
                $decoded = base64_decode($m[1], true);
            } else {
                $decoded = base64_decode($rawData, true);
            }
            if (!is_string($decoded) || $decoded === '' || strlen($decoded) > 2 * 1024 * 1024) {
                Response::error('Avatar image must be non-empty and at most 2MB.', 422);
            }
            $finfo = new \finfo(FILEINFO_MIME_TYPE);
            $detectedMime = (string)$finfo->buffer($decoded);
            $extMap = [
                'image/jpeg' => 'jpg',
                'image/png' => 'png',
                'image/webp' => 'webp',
            ];
            if (!isset($extMap[$detectedMime])) {
                Response::error('Only authentic JPEG, PNG, or WEBP images are allowed.', 422);
            }
            $bytes = $decoded;
            $ext = $extMap[$detectedMime];
        }

        $storageDir = dirname(__DIR__) . '/storage/avatars';
        if (!is_dir($storageDir) && !@mkdir($storageDir, 0750, true) && !is_dir($storageDir)) {
            Response::error('Failed to initialize avatar storage directory.', 500);
        }
        if (is_link($storageDir)) {
            Response::error('Unsafe avatar storage directory configuration.', 500);
        }
        @chmod($storageDir, 0750);
        if (!is_file($storageDir . '/.htaccess')) {
            @file_put_contents(
                $storageDir . '/.htaccess',
                "Options -Indexes\n<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Order allow,deny\n    Deny from all\n</IfModule>\n"
            );
            @chmod($storageDir . '/.htaccess', 0640);
        }
        if (!is_file($storageDir . '/index.php')) {
            @file_put_contents($storageDir . '/index.php', "<?php http_response_code(403); exit;\n");
            @chmod($storageDir . '/index.php', 0640);
        }

        $storedName = 'ht_av_' . bin2hex(random_bytes(16)) . '.' . $ext;
        $destPath = $storageDir . DIRECTORY_SEPARATOR . $storedName;
        if (@file_put_contents($destPath, $bytes, LOCK_EX) === false) {
            Response::error('Failed to store profile avatar securely.', 500);
        }
        @chmod($destPath, 0640);

        $oldAvatar = (string)($user['avatar_url'] ?? '');
        if (preg_match('/^\/api\/customer\/avatar\/(ht_av_[a-f0-9]{32}\.(?:jpg|png|webp))$/', $oldAvatar, $oldMatch)) {
            $oldFile = $storageDir . DIRECTORY_SEPARATOR . basename($oldMatch[1]);
            if (is_file($oldFile) && !is_link($oldFile)) {
                @unlink($oldFile);
            }
        }

        $avatarUrl = '/api/customer/avatar/' . $storedName;
        $this->db->execute(
            'UPDATE users SET avatar_url = :avatar, updated_at = NOW() WHERE id = :id',
            ['avatar' => $avatarUrl, 'id' => $user['id']]
        );

        $updatedUser = Auth::user($request);
        Response::success([
            'avatar_url' => $avatarUrl,
            'file_name' => $storedName,
            'user' => $updatedUser,
        ], 'Profile photo updated successfully.');
    }

    /**
     * GET /api/customer/avatar/:filename
     * Safe confined avatar image serving handler.
     */
    public function serveAvatar(Request $request, array $params): void
    {
        $filename = basename((string)($params['filename'] ?? ''));
        if ($filename === '' || !preg_match('/^ht_av_[a-f0-9]{32}\.(jpg|png|webp)$/', $filename)) {
            Response::notFound('Avatar image not found.');
        }

        $rawBaseDir = dirname(__DIR__) . '/storage/avatars';
        if (is_link($rawBaseDir)) {
            Response::notFound('Avatar storage unavailable.');
        }
        $baseDir = realpath($rawBaseDir);
        if ($baseDir === false || is_link($baseDir)) {
            Response::notFound('Avatar storage unavailable.');
        }

        $rawTarget = $baseDir . DIRECTORY_SEPARATOR . $filename;
        if (is_link($rawTarget)) {
            Response::notFound('Avatar image not found.');
        }
        $targetPath = realpath($rawTarget);
        if ($targetPath === false || is_link($targetPath) || !str_starts_with($targetPath, $baseDir . DIRECTORY_SEPARATOR) || !is_file($targetPath)) {
            Response::notFound('Avatar image not found.');
        }

        $ext = strtolower(pathinfo($targetPath, PATHINFO_EXTENSION));
        $mime = match ($ext) {
            'png' => 'image/png',
            'webp' => 'image/webp',
            default => 'image/jpeg',
        };

        header('Content-Type: ' . $mime);
        header('Content-Length: ' . filesize($targetPath));
        header('Content-Disposition: inline; filename="' . $filename . '"');
        header('Cache-Control: private, max-age=86400');
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
        readfile($targetPath);
        exit;
    }

    /**
     * GET /api/customer/document/:id
     */
    public function getDocument(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $docId = trim((string)($params['id'] ?? ''));

        $doc = $this->db->fetchOne('SELECT * FROM uploaded_documents WHERE id = :id LIMIT 1', ['id' => $docId]);
        if (!$doc) {
            Response::notFound('Document not found.');
        }

        $role = strtolower((string)($user['role'] ?? 'customer'));
        $perms = is_array($user['permissions'] ?? null) ? $user['permissions'] : [];
        $canReviewDocs = in_array($role, Auth::CONSOLE_ROLES, true) && (
            $role === 'superadmin' ||
            in_array('*', $perms, true) ||
            in_array('kyc', $perms, true) ||
            in_array('support', $perms, true) ||
            in_array('customers', $perms, true)
        );
        $isAllowedTicketCustomer = false;
        if (!$canReviewDocs && (string)$doc['user_id'] !== (string)$user['id']) {
            if (($doc['application_domain'] ?? '') === 'support_ticket' && !empty($doc['application_id'])) {
                $ticketRow = $this->db->fetchOne(
                    'SELECT user_id FROM support_tickets WHERE id = :tid LIMIT 1',
                    ['tid' => $doc['application_id']]
                );
                if ($ticketRow && (string)$ticketRow['user_id'] === (string)$user['id']) {
                    $isAllowedTicketCustomer = true;
                }
            }
        }
        if (!$canReviewDocs && !$isAllowedTicketCustomer && (string)$doc['user_id'] !== (string)$user['id']) {
            Response::forbidden('Unauthorized access to document.');
        }

        $resolved = ResultDocumentService::resolveStoredFilePath($doc);
        if ($resolved === null) {
            Response::notFound('Document file missing on storage.');
        }

        ResultDocumentService::streamUploadedFile($doc, $resolved['path'], 'inline');
    }

    private function ensureFeatureSubscriptionsTable(): void
    {
        $this->db->execute(
            'CREATE TABLE IF NOT EXISTS customer_feature_subscriptions (
                id VARCHAR(64) PRIMARY KEY,
                user_id VARCHAR(64) NOT NULL,
                feature_key VARCHAR(64) NOT NULL,
                email VARCHAR(191) NOT NULL,
                status VARCHAR(32) NOT NULL DEFAULT "subscribed",
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_user_feature (user_id, feature_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
        );
    }

    /**
     * GET /api/customer/store
     */
    public function storeItems(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $items = [];
        try {
            $items = $this->db->fetchAll('SELECT * FROM store_items WHERE status != "draft" ORDER BY created_at DESC');
            foreach ($items as &$item) {
                $item['price'] = (float)$item['price'];
                $item['stock'] = (int)$item['stock'];
            }
        } catch (Throwable) {
        }

        $settingRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "store_settings"');
        $settings = $settingRow ? (json_decode((string)$settingRow['setting_value'], true) ?: []) : [];

        $waitlistSubscribed = false;
        $waitlistEmail = null;
        try {
            $this->ensureFeatureSubscriptionsTable();
            $subRow = $this->db->fetchOne(
                'SELECT email, status FROM customer_feature_subscriptions WHERE user_id = :uid AND feature_key = "store_waitlist" LIMIT 1',
                ['uid' => $user['id']]
            );
            if ($subRow && ($subRow['status'] ?? '') === 'subscribed') {
                $waitlistSubscribed = true;
                $waitlistEmail = $subRow['email'];
            }
        } catch (Throwable) {
        }

        Response::success([
            'items' => $items,
            'waitlist_subscribed' => $waitlistSubscribed,
            'waitlist_email' => $waitlistEmail,
            'settings' => array_merge([
                'store_enabled' => true,
                'shipping_fee' => 2500,
                'free_shipping_threshold' => 100000,
                'support_phone' => '09127469686',
                'whatsapp_number' => '09155104724',
                'notice' => 'Hardware orders ship nationwide within 24–72 business hours.',
            ], $settings),
        ]);
    }

    /**
     * POST /api/customer/store/waitlist
     */
    public function subscribeStoreWaitlist(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $email = strtolower(trim((string)$request->input('email', $user['email'] ?? '')));
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Response::error('Please provide a valid email address for the store waitlist.', 422);
            return;
        }

        $this->ensureFeatureSubscriptionsTable();
        $id = 'sub_' . bin2hex(random_bytes(8));
        $this->db->execute(
            'INSERT INTO customer_feature_subscriptions (id, user_id, feature_key, email, status)
             VALUES (:id, :uid, "store_waitlist", :em, "subscribed")
             ON DUPLICATE KEY UPDATE email = :em2, status = "subscribed", updated_at = NOW()',
            [
                'id' => $id,
                'uid' => $user['id'],
                'em' => $email,
                'em2' => $email,
            ]
        );

        Response::success([
            'subscribed' => true,
            'email' => $email,
        ], 'You have been added to the priority hardware store waitlist.');
    }

    /**
     * GET /api/customer/academy
     */
    public function academyCourses(Request $request): void
    {
        $ctrl = new \HambakTech\Controllers\AcademyController();
        $ctrl->customerAcademy($request);
    }

    /**
     * GET /api/customer/reports
     */
    public function reports(Request $request): void
    {
        $user = Auth::requireAuth($request);

        $txStats = $this->db->fetchOne(
            'SELECT
                COUNT(*) as total_txns,
                COALESCE(SUM(CASE WHEN type = "credit" AND status = "successful" THEN amount ELSE 0 END), 0) as total_credits,
                COALESCE(SUM(CASE WHEN type = "debit" AND status = "successful" THEN amount ELSE 0 END), 0) as total_debits
             FROM transactions WHERE user_id = :uid',
            ['uid' => $user['id']]
        );

        $catRows = $this->db->fetchAll(
            'SELECT category, COALESCE(SUM(amount), 0) as volume
             FROM transactions
             WHERE user_id = :uid AND type = "debit" AND status = "successful"
             GROUP BY category',
            ['uid' => $user['id']]
        );
        $catMap = [];
        foreach ($catRows as $cr) {
            $catMap[strtolower((string)($cr['category'] ?? ''))] = (float)($cr['volume'] ?? 0);
        }

        $telecomBreakdown = $this->db->fetchAll(
            'SELECT service_type as category, COUNT(*) as count, COALESCE(SUM(amount), 0) as volume
             FROM telecom_orders WHERE user_id = :uid AND status = "successful"
             GROUP BY service_type',
            ['uid' => $user['id']]
        );
        $ordersTotalRow = $this->db->fetchOne(
            'SELECT COUNT(*) as total_orders FROM telecom_orders WHERE user_id = :uid',
            ['uid' => $user['id']]
        );
        $verifStats = $this->db->fetchOne(
            'SELECT COUNT(*) as count, COALESCE(SUM(cost), 0) as volume
             FROM verification_records WHERE user_id = :uid AND status = "completed"',
            ['uid' => $user['id']]
        );

        $monthlySeries = $this->db->fetchAll(
            'SELECT DATE_FORMAT(created_at, "%Y-%m") as month,
                    COALESCE(SUM(CASE WHEN type = "credit" AND status = "successful" THEN amount ELSE 0 END), 0) as funded,
                    COALESCE(SUM(CASE WHEN type = "debit" AND status = "successful" THEN amount ELSE 0 END), 0) as spent
             FROM transactions WHERE user_id = :uid
             GROUP BY DATE_FORMAT(created_at, "%Y-%m")
             ORDER BY month DESC LIMIT 6',
            ['uid' => $user['id']]
        );

        $settingRow = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "reports_settings"');
        $settings = $settingRow ? (json_decode((string)$settingRow['setting_value'], true) ?: []) : [];

        $notifySubscribed = false;
        try {
            $this->ensureFeatureSubscriptionsTable();
            $subRow = $this->db->fetchOne(
                'SELECT status FROM customer_feature_subscriptions WHERE user_id = :uid AND feature_key = "reports_release" LIMIT 1',
                ['uid' => $user['id']]
            );
            $notifySubscribed = ($subRow && ($subRow['status'] ?? '') === 'subscribed');
        } catch (Throwable) {
        }

        $totalFunded = (float)($txStats['total_credits'] ?? 0);
        $totalSpent = (float)($txStats['total_debits'] ?? 0);
        $ordersCount = (int)($ordersTotalRow['total_orders'] ?? 0);
        $verificationsCount = (int)($verifStats['count'] ?? 0);
        $totalTransactions = (int)($txStats['total_txns'] ?? 0);
        $currentBalance = (float)($user['wallet_balance'] ?? 0);

        $categoryBreakdown = [
            'nin_verification' => (float)($catMap['nin_verification'] ?? 0),
            'bvn_verification' => (float)($catMap['bvn_verification'] ?? 0),
            'data_purchase' => (float)($catMap['data_purchase'] ?? 0),
            'airtime' => (float)($catMap['airtime'] ?? 0),
            'cable_tv' => (float)($catMap['cable_tv'] ?? 0),
            'store_purchase' => (float)($catMap['store_purchase'] ?? 0),
        ];

        Response::success([
            'notify_subscribed' => $notifySubscribed,
            'settings' => array_merge([
                'csv_export_enabled' => true,
                'pdf_statement_enabled' => true,
                'retention_days' => 365,
            ], $settings),
            'analytics' => [
                'total_transactions' => $totalTransactions,
                'total_funded' => $totalFunded,
                'total_spent' => $totalSpent,
                'verifications_count' => $verificationsCount,
                'verifications_volume' => (float)($verifStats['volume'] ?? 0),
                'telecom_breakdown' => $telecomBreakdown,
                'monthly_series' => array_reverse($monthlySeries),
                'totalSpent' => $totalSpent,
                'totalFunded' => $totalFunded,
                'currentBalance' => $currentBalance,
                'ordersCount' => $ordersCount,
                'verificationsCount' => $verificationsCount,
                'transactionsCount' => $totalTransactions,
                'categoryBreakdown' => $categoryBreakdown,
            ],
        ]);
    }

    /**
     * POST /api/customer/reports/notify
     */
    public function subscribeReportsNotify(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $subscribedInput = $request->input('subscribed', true);
        $subscribed = filter_var($subscribedInput, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
        if ($subscribed === null) {
            $subscribed = true;
        }
        $status = $subscribed ? 'subscribed' : 'unsubscribed';
        $email = (string)($user['email'] ?? '');

        $this->ensureFeatureSubscriptionsTable();
        $id = 'sub_' . bin2hex(random_bytes(8));
        $this->db->execute(
            'INSERT INTO customer_feature_subscriptions (id, user_id, feature_key, email, status)
             VALUES (:id, :uid, "reports_release", :em, :st)
             ON DUPLICATE KEY UPDATE email = :em2, status = :st2, updated_at = NOW()',
            [
                'id' => $id,
                'uid' => $user['id'],
                'em' => $email,
                'st' => $status,
                'em2' => $email,
                'st2' => $status,
            ]
        );

        Response::success([
            'subscribed' => $subscribed,
        ], $subscribed ? 'Subscribed to automated financial reports launch updates.' : 'Notification preference updated.');
    }

    /**
     * GET /api/customer/messages
     */
    public function messages(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $messages = [];
        try {
            $messages = $this->db->fetchAll(
                'SELECT * FROM customer_messages
                 WHERE user_id = :uid OR user_id = "all" OR user_id IS NULL
                 ORDER BY created_at DESC LIMIT 100',
                ['uid' => $user['id']]
            );
        } catch (Throwable) {
        }

        // Also include recent broadcasts targeting this user or all
        try {
            $broadcasts = $this->db->fetchAll(
                'SELECT id, title, message, type, status, created_at FROM broadcasts
                 WHERE (user_id = :uid OR target_role IN ("all", :role))
                 ORDER BY created_at DESC LIMIT 30',
                ['uid' => $user['id'], 'role' => $user['role'] ?? 'customer']
            );
            $existingIds = array_column($messages, 'id');
            foreach ($broadcasts as $b) {
                if (!in_array($b['id'], $existingIds, true)) {
                    $messages[] = [
                        'id' => $b['id'],
                        'user_id' => $user['id'],
                        'title' => $b['title'],
                        'message' => $b['message'],
                        'type' => $b['type'] ?: 'broadcast',
                        'is_read' => 0,
                        'created_at' => $b['created_at'],
                    ];
                }
            }
        } catch (Throwable) {
        }

        $unread = 0;
        foreach ($messages as &$m) {
            $m['is_read'] = (bool)($m['is_read'] ?? false);
            $m['read'] = $m['is_read'];
            if (!$m['is_read']) {
                $unread++;
            }
        }

        Response::success([
            'count' => count($messages),
            'unreadCount' => $unread,
            'messages' => $messages,
        ]);
    }

    /**
     * PUT /api/customer/messages/:id/read
     */
    public function markMessageRead(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $id = $params['id'] ?? '';
        try {
            $this->db->execute(
                'UPDATE customer_messages SET is_read = 1 WHERE id = :id AND (user_id = :uid OR user_id = "all")',
                ['id' => $id, 'uid' => $user['id']]
            );
        } catch (Throwable) {
        }
        Response::success(null, 'Message marked as read.');
    }

    public function notifications(Request $request): void
    {
        $user = Auth::requireAuth($request);
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        $limit = max(10, min(100, (int)$request->query('limit', 50)));
        try {
            $notifications = $this->db->fetchAll(
                'SELECT id, title, message, type, category, is_read as `read`, action_link, event_key, created_at
                 FROM notifications
                 WHERE user_id = :uid
                 ORDER BY created_at DESC LIMIT ' . $limit,
                ['uid' => $user['id']]
            );
        } catch (\Throwable) {
            $notifications = $this->db->fetchAll(
                'SELECT id, title, message, type, is_read as `read`, action_link, event_key, created_at
                 FROM notifications
                 WHERE user_id = :uid
                 ORDER BY created_at DESC LIMIT ' . $limit,
                ['uid' => $user['id']]
            );
        }
        foreach ($notifications as &$n) {
            $n['read'] = (bool)$n['read'];
            $cat = strtolower(trim((string)($n['category'] ?? '')));
            if ($cat === '' || $cat === 'general') {
                $hay = strtolower((string)($n['title'] ?? '') . ' ' . (string)($n['event_key'] ?? '') . ' ' . (string)($n['action_link'] ?? ''));
                if (str_contains($hay, 'refund') || str_contains($hay, 'reversal')) $cat = 'refund';
                elseif (str_contains($hay, 'wallet') || str_contains($hay, 'deposit') || str_contains($hay, 'fund') || str_contains($hay, 'dva')) $cat = 'wallet';
                elseif (str_contains($hay, 'airtime')) $cat = 'airtime';
                elseif (str_contains($hay, 'data') || str_contains($hay, 'bundle')) $cat = 'data';
                elseif (str_contains($hay, 'unavailable') || str_contains($hay, 'restored') || str_contains($hay, 'available again') || str_contains($hay, 'outage') || str_contains($hay, 'maintenance') || str_contains($hay, 'incident')) $cat = 'service_availability';
                elseif (str_contains($hay, 'announcement') || str_contains((string)($n['action_link'] ?? ''), '#announcement:')) $cat = 'announcement';
                elseif (str_contains($hay, 'academy') || str_contains($hay, 'course')) $cat = 'academy';
                elseif (($n['type'] ?? '') === 'security' || str_contains($hay, 'login') || str_contains($hay, 'password') || str_contains($hay, 'pin') || str_contains($hay, 'security') || str_contains($hay, 'mfa')) $cat = 'security';
                elseif (str_contains($hay, 'purchase') || str_contains($hay, 'receipt') || str_contains($hay, 'order') || str_contains($hay, 'transaction') || str_contains($hay, 'neco') || str_contains($hay, 'nin') || str_contains($hay, 'bvn')) $cat = 'transaction';
                elseif (str_contains($hay, 'kyc') || str_contains($hay, 'verify') || str_contains($hay, 'account') || str_contains($hay, 'profile')) $cat = 'account';
                else $cat = 'general';
            }
            $n['category'] = $cat;
        }
        $unreadRow = $this->db->fetchOne(
            'SELECT COUNT(*) AS c FROM notifications WHERE user_id = :uid AND is_read = 0',
            ['uid' => $user['id']]
        );
        Response::success([
            'notifications' => $notifications,
            'unread_count' => (int)($unreadRow['c'] ?? 0),
            'server_time' => gmdate('c'),
        ]);
    }

    public function markNotificationRead(Request $request, array $params): void
    {
        $user = Auth::requireAuth($request);
        $notifId = $params['id'] ?? '';
        $this->db->execute(
            'UPDATE notifications SET is_read = 1 WHERE id = :id AND user_id = :uid',
            ['id' => $notifId, 'uid' => $user['id']]
        );
        Response::success(null, 'Notification marked as read');
    }

    /**
     * PUT /api/customer/notifications/read-all
     */
    public function markAllNotificationsRead(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $this->db->execute(
            'UPDATE notifications SET is_read = 1 WHERE user_id = :uid',
            ['uid' => $user['id']]
        );
        Response::success(null, 'All notifications marked as read');
    }

    /**
     * GET /api/push/vapid-public-key
     */
    public function pushVapidPublicKey(Request $request): void
    {
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        $svc = new \HambakTech\Services\WebPushService($this->db);
        Response::success(['public_key' => $svc->getPublicKey()]);
    }

    /**
     * POST /api/customer/push/subscribe
     */
    public function pushSubscribe(Request $request): void
    {
        $user = Auth::requireAuth($request);
        try {
            $svc = new \HambakTech\Services\WebPushService($this->db);
            $payload = $request->input('subscription');
            if (!is_array($payload)) {
                $payload = $request->all();
            }
            $ua = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
            $res = $svc->subscribe((string)$user['id'], $payload, $ua);
            Response::success($res, 'Browser push notifications enabled for this device.');
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422);
        } catch (\Throwable $e) {
            Response::error('Unable to register push subscription.', 500);
        }
    }

    /**
     * POST /api/customer/push/unsubscribe
     */
    public function pushUnsubscribe(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $endpoint = $request->input('endpoint');
        $svc = new \HambakTech\Services\WebPushService($this->db);
        $remaining = $svc->unsubscribe((string)$user['id'], is_string($endpoint) ? $endpoint : null);
        Response::success(['active_count' => $remaining], 'Push notifications disabled for this device.');
    }

    /**
     * GET /api/customer/push/status
     */
    public function pushStatus(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $svc = new \HambakTech\Services\WebPushService($this->db);
        $subs = $svc->listUserSubscriptions((string)$user['id']);
        Response::success([
            'subscribed' => count($subs) > 0,
            'active_count' => count($subs),
            'devices' => $subs,
            'public_key' => $svc->getPublicKey(),
        ]);
    }

    /**
     * POST /api/customer/push/test
     * Sends a harmless test notification to the logged-in user's own account & subscribed device(s).
     */
    public function pushTest(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $uid = (string)$user['id'];
        $id = Security::generateUuid();
        $ek = 'test_alert:' . $uid . ':' . time();
        $title = 'Test Notification — HAMBAK TECH';
        $msg = 'Your live alerts, sound chime, and push notifications are configured and working properly.';
        try {
            $this->db->execute(
                "INSERT INTO notifications (id, user_id, title, message, type, category, is_read, action_link, event_key)
                 VALUES (?, ?, ?, ?, 'info', 'account', 0, '/dashboard/notifications', ?)",
                [$id, $uid, $title, $msg, $ek]
            );
        } catch (\Throwable) {
            $this->db->execute(
                "INSERT INTO notifications (id, user_id, title, message, type, is_read, action_link, event_key)
                 VALUES (?, ?, ?, ?, 'info', 0, '/dashboard/notifications', ?)",
                [$id, $uid, $title, $msg, $ek]
            );
        }
        $pushRes = ['targeted' => 0, 'sent' => 0, 'failed' => 0];
        try {
            $pushRes = (new \HambakTech\Services\WebPushService($this->db))->sendToUser($uid, [
                'title' => $title,
                'body' => $msg,
                'category' => 'account',
                'url' => '/dashboard/notifications',
                'event_key' => $ek,
            ]);
        } catch (\Throwable) {
        }
        Response::success([
            'notification_id' => $id,
            'push_delivery' => $pushRes,
        ], 'Test notification dispatched.');
    }

    public function tickets(Request $request): void
    {
        $support = new SupportController();
        $support->customerTickets($request);
    }

    public function createTicket(Request $request): void
    {
        $support = new SupportController();
        $support->createTicket($request);
    }

    public function ticketDetail(Request $request, array $params): void
    {
        $support = new SupportController();
        $support->getTicketDetails($request, $params);
    }

    public function replyTicket(Request $request, array $params): void
    {
        $support = new SupportController();
        $support->replyTicket($request, $params);
    }
}
