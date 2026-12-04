<?php
/**
 * @file NecoNceeController.php
 * NECO National Common Entrance Examination (NCEE) Registration Controller (Phase 1)
 *
 * Phase 1 Scope:
 *   - Examination session, Unity College & Exam Centre configuration retrieval + admin setup
 *   - Individual student draft application creation & retrieval (batch_id = NULL)
 *   - School profile registration/update (linked strictly to authenticated users.id)
 *   - School bulk batch creation & multi-candidate registration within a batch
 *   - Strict HAMBAK_MANUAL (internal_manual / hambak_manual) routing enforcement
 *   - Strict cross-user / cross-school ownership isolation & AES-256-CBC NIN protection
 *
 * Explicitly deferred to later phases:
 *   - Wallet debit, checkout, Paystack/Flutterwave payment processing
 *   - Excel import & passport upload pipelines
 */

declare(strict_types=1);

namespace HambakTech\Controllers;

use Hambak\Core\Encryption;
use HambakTech\Core\Auth;
use HambakTech\Core\Database;
use HambakTech\Core\Request;
use HambakTech\Core\Response;
use HambakTech\Core\SchemaSync;
use HambakTech\Core\Security;
use HambakTech\Services\FootprintService;
use HambakTech\Services\FulfilmentRouterService;
use PDOException;
use Throwable;

class NecoNceeController
{
    private const ALLOWED_GENDERS = ['M', 'F'];
    private const ALLOWED_SCHOOL_TYPES = ['public_primary', 'private_primary', 'tutorial_centre', 'agent_partner'];
    private const ALLOWED_ZONES = ['NC', 'NE', 'NW', 'SE', 'SS', 'SW'];
    private const ALLOWED_SESSION_STATUSES = ['draft', 'open', 'late_open', 'closed', 'archived'];

    private static bool $schemaEnsured = false;

    private Database $db;
    private FulfilmentRouterService $routerService;

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->routerService = new FulfilmentRouterService($this->db);
    }

    private function ensureNecoSchema(): void
    {
        if (self::$schemaEnsured) {
            return;
        }
        SchemaSync::syncNecoNceePhase1Schema($this->db);
        self::$schemaEnsured = true;
    }

    /**
     * Resolves and strictly asserts that NECO NCEE is routed solely to HAMBAK MANUAL.
     */
    private function resolveManualNecoRoute(string $preferredKey = 'NECO_NCEE_REGISTRATION'): array
    {
        $candidates = array_values(array_unique([$preferredKey, 'NECO_NCEE_REGISTRATION']));
        $route = null;
        foreach ($candidates as $sk) {
            $resolved = $this->routerService->resolveRoute($sk);
            if ($resolved !== null) {
                $route = $resolved;
                break;
            }
        }

        if ($route === null) {
            Response::error(
                'NECO NCEE service catalog entry is not yet initialized.',
                503,
                null,
                'NECO_SERVICE_NOT_INITIALIZED'
            );
        }

        $mode = strtolower(trim((string)($route['fulfilment_mode'] ?? '')));
        $providerId = strtolower(trim((string)($route['provider_id'] ?? '')));
        $catCode = strtolower(trim((string)($route['category_code'] ?? '')));

        if (
            $mode !== 'internal_manual'
            || $providerId !== 'hambak_manual'
            || !FulfilmentRouterService::isManualOnlyService((string)$route['service_key'], $catCode)
        ) {
            Response::error(
                'NECO NCEE registration violates manual-only routing policy and cannot be processed.',
                422,
                null,
                'NECO_MANUAL_ROUTING_REQUIRED'
            );
        }

        $routingMeta = $this->routerService->buildOrderRoutingMetadata($route);
        return [$route, $routingMeta];
    }

    private function computeSlaDueAt(array $route, array $session): ?string
    {
        $slaHours = isset($session['sla_hours']) && (int)$session['sla_hours'] > 0
            ? (int)$session['sla_hours']
            : (isset($route['sla_hours']) && (int)$route['sla_hours'] > 0 ? (int)$route['sla_hours'] : 48);

        return date('Y-m-d H:i:s', time() + ($slaHours * 3600));
    }

    private function loadSessionOrFail(string $sessionIdentifier, bool $mustBeRegistrable = true): array
    {
        $idOrCode = trim($sessionIdentifier);
        if ($idOrCode === '') {
            Response::error('session_id is required.', 422, ['session_id' => 'Exam session ID is required.'], 'VALIDATION_ERROR');
        }

        $session = $this->db->fetchOne(
            'SELECT * FROM neco_exam_sessions WHERE id = :id OR session_code = :code LIMIT 1',
            ['id' => $idOrCode, 'code' => $idOrCode]
        );

        if (!$session) {
            Response::notFound('NECO examination session not found.');
        }

        if ($mustBeRegistrable) {
            $status = strtolower((string)($session['status'] ?? 'draft'));
            if (in_array($status, ['closed', 'archived'], true)) {
                Response::error(
                    'Selected NECO examination session is closed or archived.',
                    422,
                    ['session_id' => 'Session status must be draft, open, or late_open.'],
                    'SESSION_CLOSED'
                );
            }
        }

        return $session;
    }

    private function sanitizeReference(?string $raw, string $prefix, string $table, string $column): string
    {
        if ($raw !== null && trim($raw) !== '') {
            $candidate = strtoupper(trim($raw));
            if (!preg_match('/^[A-Z0-9_-]{6,64}$/', $candidate)) {
                Response::error(
                    "Invalid reference format for {$column}. Use 6-64 uppercase letters, numbers, dashes, or underscores.",
                    422,
                    [$column => 'Invalid reference format.'],
                    'VALIDATION_ERROR'
                );
            }
            $exists = $this->db->fetchOne(
                "SELECT id FROM {$table} WHERE {$column} = :ref LIMIT 1",
                ['ref' => $candidate]
            );
            if ($exists) {
                Response::error(
                    "Duplicate {$column} detected. A record with reference '{$candidate}' already exists.",
                    409,
                    [$column => 'Reference already exists.'],
                    'DUPLICATE_REFERENCE'
                );
            }
            return $candidate;
        }

        $year = date('Y');
        for ($i = 0; $i < 8; $i++) {
            $rand = strtoupper(bin2hex(random_bytes(4)));
            $candidate = "{$prefix}-{$year}-{$rand}";
            $exists = $this->db->fetchOne(
                "SELECT id FROM {$table} WHERE {$column} = :ref LIMIT 1",
                ['ref' => $candidate]
            );
            if (!$exists) {
                return $candidate;
            }
        }

        return "{$prefix}-{$year}-" . strtoupper(bin2hex(random_bytes(6)));
    }

    private function normalizeGender(mixed $value): ?string
    {
        $g = strtoupper(trim((string)$value));
        if ($g === 'MALE') {
            $g = 'M';
        } elseif ($g === 'FEMALE') {
            $g = 'F';
        }
        return in_array($g, self::ALLOWED_GENDERS, true) ? $g : null;
    }

    private function validateIsoDate(string $value): bool
    {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $value, $m)) {
            return false;
        }
        $year = (int)$m[1];
        $month = (int)$m[2];
        $day = (int)$m[3];
        if (!checkdate($month, $day, $year)) {
            return false;
        }
        return strtotime($value) <= time();
    }

    private function validateAndPrepareCandidate(array $input, string $sessionId, ?int $rowIndex = null): array
    {
        $errors = [];
        $prefix = $rowIndex !== null ? "candidates.{$rowIndex}." : '';

        $requiredText = [
            'surname' => 100,
            'first_name' => 100,
            'state_of_origin' => 100,
            'lga_of_origin' => 100,
            'primary_school_name' => 255,
            'contact_address' => 1000,
        ];

        $cleaned = [];
        foreach ($requiredText as $field => $maxLen) {
            $val = trim((string)($input[$field] ?? ''));
            if ($val === '') {
                $errors[$prefix . $field] = "{$field} is required.";
            } elseif (mb_strlen($val) > $maxLen) {
                $errors[$prefix . $field] = "{$field} exceeds maximum length of {$maxLen} characters.";
            }
            $cleaned[$field] = $val;
        }

        $gender = $this->normalizeGender($input['gender'] ?? '');
        if ($gender === null) {
            $errors[$prefix . 'gender'] = 'gender must be M or F.';
        }

        $dob = trim((string)($input['date_of_birth'] ?? ''));
        if ($dob === '' || !$this->validateIsoDate($dob)) {
            $errors[$prefix . 'date_of_birth'] = 'date_of_birth must be a valid past YYYY-MM-DD date.';
        }

        $middleName = trim((string)($input['middle_name'] ?? ''));
        if ($middleName !== '' && mb_strlen($middleName) > 100) {
            $errors[$prefix . 'middle_name'] = 'middle_name exceeds 100 characters.';
        }

        $guardianEmail = trim((string)($input['guardian_email'] ?? ''));
        if ($guardianEmail !== '' && !filter_var($guardianEmail, FILTER_VALIDATE_EMAIL)) {
            $errors[$prefix . 'guardian_email'] = 'guardian_email must be a valid email address.';
        }

        $guardianPhone = trim((string)($input['guardian_phone'] ?? ''));
        if ($guardianPhone !== '' && mb_strlen($guardianPhone) > 30) {
            $errors[$prefix . 'guardian_phone'] = 'guardian_phone exceeds 30 characters.';
        }

        $guardianName = trim((string)($input['guardian_name'] ?? ''));
        if ($guardianName !== '' && mb_strlen($guardianName) > 191) {
            $errors[$prefix . 'guardian_name'] = 'guardian_name exceeds 191 characters.';
        }

        // Optional NIN protection (AES-256-CBC encrypted at rest, never returned raw)
        $ninEncrypted = null;
        $ninLast4 = null;
        $ninHash = null;
        $rawNin = trim((string)($input['nin'] ?? ''));
        if ($rawNin !== '') {
            if (!preg_match('/^\d{11}$/', $rawNin)) {
                $errors[$prefix . 'nin'] = 'nin must be exactly 11 numeric digits when supplied.';
            } else {
                try {
                    $ninEncrypted = Encryption::encrypt($rawNin);
                    $ninLast4 = substr($rawNin, -4);
                    $ninHash = hash('sha256', $rawNin);
                } catch (Throwable $e) {
                    Security::logPrivateError('NecoNceeController::ninEncrypt', $e);
                    Response::error(
                        'Identity encryption subsystem is unavailable. Please contact support.',
                        503,
                        null,
                        'ENCRYPTION_UNAVAILABLE'
                    );
                }
            }
        }

        // Optional examination centre check
        $examCentreId = trim((string)($input['exam_centre_id'] ?? ''));
        $examCountry = trim((string)($input['exam_country'] ?? 'Nigeria')) ?: 'Nigeria';
        $examState = trim((string)($input['exam_state'] ?? ''));
        $examLga = trim((string)($input['exam_lga'] ?? ''));

        if ($examCentreId !== '') {
            $centre = $this->db->fetchOne(
                'SELECT id, session_id, country, state, lga, portal_status, is_active
                 FROM neco_exam_centres
                 WHERE id = :id LIMIT 1',
                ['id' => $examCentreId]
            );
            if (!$centre || (string)$centre['session_id'] !== $sessionId || empty($centre['is_active'])) {
                $errors[$prefix . 'exam_centre_id'] = 'exam_centre_id is invalid or inactive for the selected session.';
            } elseif ((string)$centre['portal_status'] === 'full_locked' || (string)$centre['portal_status'] === 'inactive') {
                $errors[$prefix . 'exam_centre_id'] = 'Selected exam centre is locked or inactive.';
            } else {
                if ($examState === '') {
                    $examState = (string)$centre['state'];
                }
                if ($examLga === '') {
                    $examLga = (string)$centre['lga'];
                }
                if ($examCountry === 'Nigeria' && !empty($centre['country'])) {
                    $examCountry = (string)$centre['country'];
                }
            }
        }

        // Optional Federal Unity College choices (validate zone consistency when provided)
        $collegeZoneColumns = [
            'choice_nc_college_id' => 'NC',
            'choice_ne_college_id' => 'NE',
            'choice_nw_college_id' => 'NW',
            'choice_se_college_id' => 'SE',
            'choice_ss_college_id' => 'SS',
            'choice_sw_college_id' => 'SW',
        ];
        $collegeValues = [];
        foreach ($collegeZoneColumns as $col => $expectedZone) {
            $cid = trim((string)($input[$col] ?? ''));
            if ($cid === '') {
                $collegeValues[$col] = null;
                continue;
            }
            $college = $this->db->fetchOne(
                'SELECT id, geopolitical_zone, is_active FROM neco_unity_colleges WHERE id = :id LIMIT 1',
                ['id' => $cid]
            );
            if (!$college || empty($college['is_active'])) {
                $errors[$prefix . $col] = "{$col} does not reference an active Unity College.";
            } elseif (strtoupper((string)$college['geopolitical_zone']) !== $expectedZone) {
                $errors[$prefix . $col] = "{$col} must belong to geopolitical zone {$expectedZone}.";
            } else {
                $collegeValues[$col] = (string)$college['id'];
            }
        }

        $passportRef = trim((string)($input['passport_document_ref'] ?? ''));
        if ($passportRef !== '' && mb_strlen($passportRef) > 64) {
            $errors[$prefix . 'passport_document_ref'] = 'passport_document_ref exceeds 64 characters.';
        }

        $disability = trim((string)($input['disability_status'] ?? 'None')) ?: 'None';
        if (mb_strlen($disability) > 80) {
            $errors[$prefix . 'disability_status'] = 'disability_status exceeds 80 characters.';
        }

        if (!empty($errors)) {
            Response::error('Candidate validation failed.', 422, $errors, 'VALIDATION_ERROR');
        }

        $validationStatus = $passportRef !== '' ? 'valid' : 'needs_passport';

        return array_merge($cleaned, [
            'middle_name' => $middleName !== '' ? $middleName : null,
            'gender' => $gender,
            'date_of_birth' => $dob,
            'nin_encrypted' => $ninEncrypted,
            'nin_last4' => $ninLast4,
            'nin_hash' => $ninHash,
            'guardian_name' => $guardianName !== '' ? $guardianName : null,
            'guardian_phone' => $guardianPhone !== '' ? $guardianPhone : null,
            'guardian_email' => $guardianEmail !== '' ? $guardianEmail : null,
            'disability_status' => $disability,
            'exam_country' => $examCountry,
            'exam_state' => $examState,
            'exam_lga' => $examLga,
            'exam_centre_id' => $examCentreId !== '' ? $examCentreId : null,
            'passport_document_ref' => $passportRef !== '' ? $passportRef : null,
            'validation_status' => $validationStatus,
            'validation_errors_json' => json_encode([], JSON_UNESCAPED_SLASHES),
        ], $collegeValues);
    }

    private function formatCandidateRow(array $row): array
    {
        unset($row['nin_encrypted'], $row['nin_hash']);

        $last4 = trim((string)($row['nin_last4'] ?? ''));
        $row['has_nin'] = $last4 !== '';
        $row['nin_masked'] = $last4 !== '' ? '*******' . $last4 : null;

        foreach (['routing_snapshot', 'validation_errors'] as $jsonCol) {
            if (isset($row[$jsonCol]) && is_string($row[$jsonCol])) {
                $decoded = json_decode($row[$jsonCol], true);
                $row[$jsonCol] = is_array($decoded) ? $decoded : null;
            }
        }

        if (isset($row['row_number'])) {
            $row['row_number'] = (int)$row['row_number'];
        }
        if (isset($row['unit_price'])) {
            $row['unit_price'] = (float)$row['unit_price'];
        }

        return $row;
    }

    private function formatBatchRow(array $row): array
    {
        foreach (['routing_snapshot', 'document_review_checklist', 'additional_info_history'] as $jsonCol) {
            if (isset($row[$jsonCol]) && is_string($row[$jsonCol])) {
                $decoded = json_decode($row[$jsonCol], true);
                $row[$jsonCol] = is_array($decoded) ? $decoded : null;
            }
        }

        foreach (['candidate_count', 'paid_candidate_count', 'completed_candidate_count', 'failed_or_cancelled_count'] as $intCol) {
            if (isset($row[$intCol])) {
                $row[$intCol] = (int)$row[$intCol];
            }
        }

        foreach (['total_amount', 'total_portal_cost', 'total_internal_cost', 'total_refunded'] as $floatCol) {
            if (isset($row[$floatCol])) {
                $row[$floatCol] = (float)$row[$floatCol];
            }
        }

        $row['awaiting_admin_review'] = !empty($row['awaiting_admin_review']);
        return $row;
    }

    private function appendStatusHistory(
        ?string $batchId,
        ?string $candidateId,
        ?string $applicationReference,
        ?string $previousStatus,
        string $newStatus,
        string $actorType,
        ?string $actorId,
        string $remarks,
        ?array $metadata = null,
        bool $customerVisible = true
    ): void {
        $this->db->execute(
            'INSERT INTO neco_status_history
                (id, batch_id, candidate_id, application_reference, previous_status, new_status, actor_type, actor_id, remarks, metadata, is_customer_visible)
             VALUES
                (:id, :batch_id, :candidate_id, :app_ref, :prev_status, :new_status, :actor_type, :actor_id, :remarks, :metadata, :vis)',
            [
                'id' => Security::generateUuid(),
                'batch_id' => $batchId,
                'candidate_id' => $candidateId,
                'app_ref' => $applicationReference,
                'prev_status' => $previousStatus,
                'new_status' => $newStatus,
                'actor_type' => $actorType,
                'actor_id' => $actorId,
                'remarks' => $remarks,
                'metadata' => $metadata !== null ? json_encode($metadata, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : null,
                'vis' => $customerVisible ? 1 : 0,
            ]
        );
    }

    /**
     * GET /api/neco/config
     * Returns NECO manual routing metadata, configured sessions, Unity Colleges & Centres.
     */
    public function config(Request $request): void
    {
        Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $catalogRows = $this->db->fetchAll(
            'SELECT s.id, s.service_key, s.name, s.description, s.selling_price, s.wholesale_cost,
                    s.internal_fulfilment_cost, s.fulfilment_mode, s.provider_id, s.sla_hours,
                    s.internal_manual_eligible, s.is_active, c.code AS category_code, c.name AS category_name
             FROM service_catalogue s
             LEFT JOIN service_categories c ON c.id = s.category_id
             WHERE s.service_key IN ("NECO_NCEE_REGISTRATION", "neco_ncee_individual", "neco_ncee_bulk")
             ORDER BY s.service_key ASC'
        );

        $sessions = $this->db->fetchAll(
            'SELECT id, session_code, exam_year, title, age_cutoff_date, registration_opens_at,
                    registration_closes_at, late_registration_closes_at, exam_date,
                    official_neco_fee, individual_selling_price, bulk_selling_price_per_candidate,
                    sla_hours, status, created_at, updated_at
             FROM neco_exam_sessions
             WHERE status <> "archived"
             ORDER BY exam_year DESC, created_at DESC'
        );

        $colleges = $this->db->fetchAll(
            'SELECT id, college_code, name, geopolitical_zone, state, gender_policy, is_active
             FROM neco_unity_colleges
             WHERE is_active = 1
             ORDER BY geopolitical_zone ASC, name ASC'
        );

        $sessionIdFilter = trim((string)$request->query('session_id', ''));
        $stateFilter = trim((string)$request->query('state', ''));
        $centreParams = [];
        $centreWhere = ['is_active = 1'];
        if ($sessionIdFilter !== '') {
            $centreWhere[] = 'session_id = :session_id';
            $centreParams['session_id'] = $sessionIdFilter;
        }
        if ($stateFilter !== '') {
            $centreWhere[] = 'state = :state';
            $centreParams['state'] = $stateFilter;
        }

        $centres = $this->db->fetchAll(
            'SELECT id, session_id, centre_code, centre_name, country, state, lga, max_capacity, hambak_committed_count, portal_status, is_active
             FROM neco_exam_centres
             WHERE ' . implode(' AND ', $centreWhere) . '
             ORDER BY state ASC, lga ASC, centre_name ASC',
            $centreParams
        );

        Response::success([
            'services' => $catalogRows,
            'sessions' => $sessions,
            'unity_colleges' => $colleges,
            'exam_centres' => $centres,
            'fulfilment_policy' => [
                'fulfilment_mode' => 'internal_manual',
                'provider_id' => 'hambak_manual',
                'external_api_allowed' => false,
                'geopolitical_zones' => self::ALLOWED_ZONES,
            ],
        ], 'NECO NCEE configuration retrieved.');
    }

    /**
     * GET /api/neco/sessions
     */
    public function sessions(Request $request): void
    {
        Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $status = strtolower(trim((string)$request->query('status', '')));
        $params = [];
        $where = 'status <> "archived"';
        if ($status !== '' && in_array($status, self::ALLOWED_SESSION_STATUSES, true)) {
            $where = 'status = :status';
            $params['status'] = $status;
        }

        $rows = $this->db->fetchAll(
            "SELECT id, session_code, exam_year, title, age_cutoff_date, registration_opens_at,
                    registration_closes_at, late_registration_closes_at, exam_date,
                    official_neco_fee, individual_selling_price, bulk_selling_price_per_candidate,
                    sla_hours, status, created_at, updated_at
             FROM neco_exam_sessions
             WHERE {$where}
             ORDER BY exam_year DESC, created_at DESC",
            $params
        );

        Response::success(['sessions' => $rows], 'NECO examination sessions retrieved.');
    }

    /**
     * POST /api/neco/applications/individual
     * Creates an independent individual NECO NCEE candidate draft application (batch_id = NULL).
     * Does NOT deduct wallet or initiate payment in Phase 1.
     */
    public function createIndividualApplication(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $input = $request->getBody();
        $session = $this->loadSessionOrFail((string)($input['session_id'] ?? ''), true);
        [$route, $routingMeta] = $this->resolveManualNecoRoute('neco_ncee_individual');

        $prepared = $this->validateAndPrepareCandidate($input, (string)$session['id']);
        $appRef = $this->sanitizeReference(
            isset($input['application_reference']) ? (string)$input['application_reference'] : null,
            'NCEE-IND',
            'neco_candidates',
            'application_reference'
        );

        $unitPrice = $session['individual_selling_price'] !== null
            ? round((float)$session['individual_selling_price'], 2)
            : round((float)($route['selling_price'] ?? 0.0), 2);

        $candidateId = Security::generateUuid();
        $userId = (string)$user['id'];

        try {
            $this->db->withTransaction(function () use (
                $candidateId,
                $appRef,
                $userId,
                $session,
                $route,
                $routingMeta,
                $prepared,
                $unitPrice
            ): void {
                $this->db->execute(
                    'INSERT INTO neco_candidates (
                        id, application_reference, batch_id, user_id, school_profile_id, session_id,
                        service_key, registration_type, row_number,
                        surname, first_name, middle_name, gender, date_of_birth,
                        nin_encrypted, nin_last4, nin_hash,
                        state_of_origin, lga_of_origin, primary_school_name, contact_address,
                        guardian_name, guardian_phone, guardian_email, disability_status,
                        exam_country, exam_state, exam_lga, exam_centre_id,
                        choice_nc_college_id, choice_ne_college_id, choice_nw_college_id,
                        choice_se_college_id, choice_ss_college_id, choice_sw_college_id,
                        passport_document_ref, fulfilment_mode, provider_id, routing_snapshot,
                        validation_status, validation_errors, payment_status, unit_price, application_status
                    ) VALUES (
                        :id, :app_ref, NULL, :user_id, NULL, :session_id,
                        :service_key, "individual", 1,
                        :surname, :first_name, :middle_name, :gender, :date_of_birth,
                        :nin_encrypted, :nin_last4, :nin_hash,
                        :state_of_origin, :lga_of_origin, :primary_school_name, :contact_address,
                        :guardian_name, :guardian_phone, :guardian_email, :disability_status,
                        :exam_country, :exam_state, :exam_lga, :exam_centre_id,
                        :choice_nc, :choice_ne, :choice_nw,
                        :choice_se, :choice_ss, :choice_sw,
                        :passport_ref, "internal_manual", "hambak_manual", :routing_snapshot,
                        :validation_status, :validation_errors, "unpaid", :unit_price, "draft"
                    )',
                    [
                        'id' => $candidateId,
                        'app_ref' => $appRef,
                        'user_id' => $userId,
                        'session_id' => (string)$session['id'],
                        'service_key' => (string)$route['service_key'],
                        'surname' => $prepared['surname'],
                        'first_name' => $prepared['first_name'],
                        'middle_name' => $prepared['middle_name'],
                        'gender' => $prepared['gender'],
                        'date_of_birth' => $prepared['date_of_birth'],
                        'nin_encrypted' => $prepared['nin_encrypted'],
                        'nin_last4' => $prepared['nin_last4'],
                        'nin_hash' => $prepared['nin_hash'],
                        'state_of_origin' => $prepared['state_of_origin'],
                        'lga_of_origin' => $prepared['lga_of_origin'],
                        'primary_school_name' => $prepared['primary_school_name'],
                        'contact_address' => $prepared['contact_address'],
                        'guardian_name' => $prepared['guardian_name'],
                        'guardian_phone' => $prepared['guardian_phone'],
                        'guardian_email' => $prepared['guardian_email'],
                        'disability_status' => $prepared['disability_status'],
                        'exam_country' => $prepared['exam_country'],
                        'exam_state' => $prepared['exam_state'],
                        'exam_lga' => $prepared['exam_lga'],
                        'exam_centre_id' => $prepared['exam_centre_id'],
                        'choice_nc' => $prepared['choice_nc_college_id'],
                        'choice_ne' => $prepared['choice_ne_college_id'],
                        'choice_nw' => $prepared['choice_nw_college_id'],
                        'choice_se' => $prepared['choice_se_college_id'],
                        'choice_ss' => $prepared['choice_ss_college_id'],
                        'choice_sw' => $prepared['choice_sw_college_id'],
                        'passport_ref' => $prepared['passport_document_ref'],
                        'routing_snapshot' => $routingMeta['routing_snapshot_json'],
                        'validation_status' => $prepared['validation_status'],
                        'validation_errors' => $prepared['validation_errors_json'],
                        'unit_price' => $unitPrice,
                    ]
                );

                $this->appendStatusHistory(
                    null,
                    $candidateId,
                    $appRef,
                    null,
                    'draft',
                    'customer',
                    $userId,
                    'Individual NECO NCEE draft application created (HAMBAK MANUAL).',
                    ['session_id' => $session['id'], 'fulfilment_mode' => 'internal_manual'],
                    true
                );
            });
        } catch (PDOException $e) {
            if ((string)$e->getCode() === '23000') {
                Response::error('Duplicate NECO application reference detected.', 409, null, 'DUPLICATE_REFERENCE');
            }
            Security::logPrivateError('NecoNceeController::createIndividualApplication', $e);
            Response::error('Failed to create individual NECO application.', 500);
        }

        FootprintService::record([
            'category' => 'service',
            'action' => 'NECO_INDIVIDUAL_DRAFT_CREATED',
            'user' => $user,
            'service_type' => (string)$route['service_key'],
            'reference' => $appRef,
            'provider' => 'hambak_manual',
            'status' => 'pending',
            'metadata' => ['candidate_id' => $candidateId, 'session_id' => $session['id']],
            'ip_address' => $request->getIp(),
            'user_agent' => $request->getUserAgent(),
        ]);

        $saved = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :id LIMIT 1', ['id' => $candidateId]);
        Response::success(
            ['application' => $saved ? $this->formatCandidateRow($saved) : ['id' => $candidateId, 'application_reference' => $appRef]],
            'Individual NECO NCEE application draft created.',
            201
        );
    }

    /**
     * GET /api/neco/applications
     * Lists caller's own individual NECO applications (strict user_id isolation).
     */
    public function listIndividualApplications(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $sessionId = trim((string)$request->query('session_id', ''));
        $params = ['user_id' => $userId];
        $where = ['c.user_id = :user_id'];

        $scope = strtolower(trim((string)$request->query('registration_type', 'individual')));
        if (in_array($scope, ['individual', 'school_bulk'], true)) {
            $where[] = 'c.registration_type = :reg_type';
            $params['reg_type'] = $scope;
        }
        if ($sessionId !== '') {
            $where[] = 'c.session_id = :session_id';
            $params['session_id'] = $sessionId;
        }

        $rows = $this->db->fetchAll(
            'SELECT c.*, s.session_code, s.title AS session_title, s.exam_year
             FROM neco_candidates c
             LEFT JOIN neco_exam_sessions s ON s.id = c.session_id
             WHERE ' . implode(' AND ', $where) . '
             ORDER BY c.created_at DESC
             LIMIT 200',
            $params
        );

        $formatted = array_map(fn(array $r) => $this->formatCandidateRow($r), $rows);
        Response::success(['applications' => $formatted, 'total' => count($formatted)], 'NECO applications retrieved.');
    }

    /**
     * GET /api/neco/applications/:id
     * Retrieves one candidate application belonging strictly to authenticated user.
     */
    public function getApplication(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $idOrRef = trim((string)$request->param('id', ''));
        if ($idOrRef === '') {
            Response::error('Application ID or reference is required.', 400);
        }

        $row = $this->db->fetchOne(
            'SELECT c.*, s.session_code, s.title AS session_title, s.exam_year
             FROM neco_candidates c
             LEFT JOIN neco_exam_sessions s ON s.id = c.session_id
             WHERE c.id = :id OR c.application_reference = :ref
             LIMIT 1',
            ['id' => $idOrRef, 'ref' => $idOrRef]
        );

        if (!$row) {
            Response::notFound('NECO application not found.');
        }

        if ((string)$row['user_id'] !== (string)$user['id']) {
            Response::forbidden('Access denied. You do not own this NECO application.');
        }

        $history = $this->db->fetchAll(
            'SELECT id, previous_status, new_status, actor_type, remarks, metadata, created_at
             FROM neco_status_history
             WHERE candidate_id = :cid AND is_customer_visible = 1
             ORDER BY created_at ASC',
            ['cid' => (string)$row['id']]
        );

        Response::success([
            'application' => $this->formatCandidateRow($row),
            'status_history' => $history,
        ], 'NECO application retrieved.');
    }

    /**
     * GET /api/neco/school-profile
     */
    public function getSchoolProfile(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $profile = $this->db->fetchOne(
            'SELECT * FROM school_profiles WHERE user_id = :uid LIMIT 1',
            ['uid' => (string)$user['id']]
        );

        Response::success(['school_profile' => $profile ?: null], 'School profile retrieved.');
    }

    /**
     * POST/PUT /api/neco/school-profile
     * Registers or updates authenticated user's school profile for school bulk registration.
     */
    public function saveSchoolProfile(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $input = $request->getBody();
        $errors = [];

        $schoolName = trim((string)($input['school_name'] ?? ''));
        $schoolType = strtolower(trim((string)($input['school_type'] ?? 'private_primary')));
        $regNumber = trim((string)($input['registration_number'] ?? ''));
        $principalName = trim((string)($input['principal_name'] ?? ''));
        $contactPerson = trim((string)($input['contact_person'] ?? ($user['full_name'] ?? '')));
        $phoneNumber = trim((string)($input['phone_number'] ?? ($user['phone'] ?? '')));
        $email = trim((string)($input['email'] ?? ($user['email'] ?? '')));
        $country = trim((string)($input['country'] ?? 'Nigeria')) ?: 'Nigeria';
        $state = trim((string)($input['state'] ?? ''));
        $lga = trim((string)($input['lga'] ?? ''));
        $address = trim((string)($input['address'] ?? ''));

        if ($schoolName === '' || mb_strlen($schoolName) > 255) {
            $errors['school_name'] = 'school_name is required (max 255 characters).';
        }
        if (!in_array($schoolType, self::ALLOWED_SCHOOL_TYPES, true)) {
            $errors['school_type'] = 'school_type must be one of: ' . implode(', ', self::ALLOWED_SCHOOL_TYPES);
        }
        if ($contactPerson === '' || mb_strlen($contactPerson) > 191) {
            $errors['contact_person'] = 'contact_person is required (max 191 characters).';
        }
        if ($phoneNumber === '' || mb_strlen($phoneNumber) > 30) {
            $errors['phone_number'] = 'phone_number is required (max 30 characters).';
        }
        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $errors['email'] = 'A valid email address is required.';
        }
        if ($state === '' || mb_strlen($state) > 100) {
            $errors['state'] = 'state is required.';
        }
        if ($lga === '' || mb_strlen($lga) > 100) {
            $errors['lga'] = 'lga is required.';
        }
        if ($address === '') {
            $errors['address'] = 'address is required.';
        }

        if (!empty($errors)) {
            Response::error('School profile validation failed.', 422, $errors, 'VALIDATION_ERROR');
        }

        $userId = (string)$user['id'];
        $existing = $this->db->fetchOne('SELECT id FROM school_profiles WHERE user_id = :uid LIMIT 1', ['uid' => $userId]);

        if ($existing) {
            $profileId = (string)$existing['id'];
            $this->db->execute(
                'UPDATE school_profiles
                 SET school_name = :school_name,
                     school_type = :school_type,
                     registration_number = :reg_number,
                     principal_name = :principal_name,
                     contact_person = :contact_person,
                     phone_number = :phone_number,
                     email = :email,
                     country = :country,
                     state = :state,
                     lga = :lga,
                     address = :address
                 WHERE id = :id AND user_id = :uid',
                [
                    'school_name' => $schoolName,
                    'school_type' => $schoolType,
                    'reg_number' => $regNumber !== '' ? $regNumber : null,
                    'principal_name' => $principalName !== '' ? $principalName : null,
                    'contact_person' => $contactPerson,
                    'phone_number' => $phoneNumber,
                    'email' => $email,
                    'country' => $country,
                    'state' => $state,
                    'lga' => $lga,
                    'address' => $address,
                    'id' => $profileId,
                    'uid' => $userId,
                ]
            );
            $statusCode = 200;
            $message = 'School profile updated.';
        } else {
            $profileId = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO school_profiles
                    (id, user_id, school_name, school_type, registration_number, principal_name, contact_person, phone_number, email, country, state, lga, address, verification_status)
                 VALUES
                    (:id, :uid, :school_name, :school_type, :reg_number, :principal_name, :contact_person, :phone_number, :email, :country, :state, :lga, :address, "unverified")',
                [
                    'id' => $profileId,
                    'uid' => $userId,
                    'school_name' => $schoolName,
                    'school_type' => $schoolType,
                    'reg_number' => $regNumber !== '' ? $regNumber : null,
                    'principal_name' => $principalName !== '' ? $principalName : null,
                    'contact_person' => $contactPerson,
                    'phone_number' => $phoneNumber,
                    'email' => $email,
                    'country' => $country,
                    'state' => $state,
                    'lga' => $lga,
                    'address' => $address,
                ]
            );
            $statusCode = 201;
            $message = 'School profile registered.';
        }

        FootprintService::record([
            'category' => 'service',
            'action' => $existing ? 'NECO_SCHOOL_PROFILE_UPDATED' : 'NECO_SCHOOL_PROFILE_CREATED',
            'user' => $user,
            'service_type' => 'neco_ncee_bulk',
            'reference' => $profileId,
            'provider' => 'hambak_manual',
            'status' => 'successful',
            'ip_address' => $request->getIp(),
            'user_agent' => $request->getUserAgent(),
        ]);

        $profile = $this->db->fetchOne('SELECT * FROM school_profiles WHERE id = :id LIMIT 1', ['id' => $profileId]);
        Response::success(['school_profile' => $profile], $message, $statusCode);
    }

    /**
     * POST /api/neco/batches
     * Creates a school bulk NECO registration batch (and optionally initial candidate rows).
     */
    public function createBatch(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $input = $request->getBody();
        $session = $this->loadSessionOrFail((string)($input['session_id'] ?? ''), true);
        [$route, $routingMeta] = $this->resolveManualNecoRoute('neco_ncee_bulk');

        $schoolProfile = $this->db->fetchOne('SELECT * FROM school_profiles WHERE user_id = :uid LIMIT 1', ['uid' => $userId]);
        $requestedSchoolId = trim((string)($input['school_profile_id'] ?? ''));
        if ($requestedSchoolId !== '') {
            $ownedCheck = $this->db->fetchOne('SELECT * FROM school_profiles WHERE id = :id LIMIT 1', ['id' => $requestedSchoolId]);
            if (!$ownedCheck) {
                Response::notFound('School profile not found.');
            }
            if ((string)$ownedCheck['user_id'] !== $userId) {
                Response::forbidden('Access denied. Cannot bind batch to another school profile.');
            }
            $schoolProfile = $ownedCheck;
        }

        if (!$schoolProfile) {
            Response::error(
                'A school profile must be registered before creating a school bulk batch.',
                422,
                ['school_profile_id' => 'Register a school profile via POST /api/neco/school-profile first.'],
                'SCHOOL_PROFILE_REQUIRED'
            );
        }

        $batchRef = $this->sanitizeReference(
            isset($input['batch_reference']) ? (string)$input['batch_reference'] : null,
            'NCEE-BLK',
            'neco_registration_batches',
            'batch_reference'
        );

        $batchTitle = trim((string)($input['batch_title'] ?? ''));
        if ($batchTitle === '') {
            $batchTitle = trim((string)$schoolProfile['school_name']) . ' — ' . trim((string)$session['title']);
        }
        if (mb_strlen($batchTitle) > 191) {
            $batchTitle = mb_substr($batchTitle, 0, 191);
        }

        $initialCandidates = [];
        if (isset($input['candidates'])) {
            if (!is_array($input['candidates'])) {
                Response::error('candidates must be an array.', 422, ['candidates' => 'Expected array.'], 'VALIDATION_ERROR');
            }
            if (count($input['candidates']) > 250) {
                Response::error('A single API call can add at most 250 candidates.', 422, null, 'BATCH_LIMIT_EXCEEDED');
            }
            foreach (array_values($input['candidates']) as $idx => $candRaw) {
                if (!is_array($candRaw)) {
                    Response::error("Candidate at index {$idx} must be an object.", 422, null, 'VALIDATION_ERROR');
                }
                $initialCandidates[] = $this->validateAndPrepareCandidate($candRaw, (string)$session['id'], $idx);
            }
        }

        $unitPrice = $session['bulk_selling_price_per_candidate'] !== null
            ? round((float)$session['bulk_selling_price_per_candidate'], 2)
            : round((float)($route['selling_price'] ?? 0.0), 2);

        $batchId = Security::generateUuid();
        $slaDueAt = $this->computeSlaDueAt($route, $session);
        $totalAmount = round($unitPrice * count($initialCandidates), 2);
        $totalInternalCost = round(((float)($session['internal_fulfilment_cost_per_candidate'] ?? $route['internal_fulfilment_cost'] ?? 0.0)) * count($initialCandidates), 2);

        try {
            $this->db->withTransaction(function () use (
                $batchId,
                $batchRef,
                $userId,
                $schoolProfile,
                $session,
                $route,
                $routingMeta,
                $batchTitle,
                $initialCandidates,
                $unitPrice,
                $totalAmount,
                $totalInternalCost,
                $slaDueAt
            ): void {
                $this->db->execute(
                    'INSERT INTO neco_registration_batches (
                        id, batch_reference, user_id, school_profile_id, session_id,
                        service_key, registration_type, batch_title,
                        candidate_count, paid_candidate_count, completed_candidate_count, failed_or_cancelled_count,
                        total_amount, total_portal_cost, total_internal_cost, total_refunded,
                        fulfilment_mode, provider_id, routing_snapshot, sla_due_at, status
                    ) VALUES (
                        :id, :batch_ref, :user_id, :school_id, :session_id,
                        :service_key, "school_bulk", :batch_title,
                        :cand_count, 0, 0, 0,
                        :total_amount, 0.00, :total_internal_cost, 0.00,
                        "internal_manual", "hambak_manual", :routing_snapshot, :sla_due_at, "draft"
                    )',
                    [
                        'id' => $batchId,
                        'batch_ref' => $batchRef,
                        'user_id' => $userId,
                        'school_id' => (string)$schoolProfile['id'],
                        'session_id' => (string)$session['id'],
                        'service_key' => (string)$route['service_key'],
                        'batch_title' => $batchTitle,
                        'cand_count' => count($initialCandidates),
                        'total_amount' => $totalAmount,
                        'total_internal_cost' => $totalInternalCost,
                        'routing_snapshot' => $routingMeta['routing_snapshot_json'],
                        'sla_due_at' => $slaDueAt,
                    ]
                );

                foreach ($initialCandidates as $idx => $cand) {
                    $candId = Security::generateUuid();
                    $appRef = $this->sanitizeReference(null, 'NCEE-CAND', 'neco_candidates', 'application_reference');
                    $this->insertBatchCandidateRow(
                        $candId,
                        $appRef,
                        $batchId,
                        $userId,
                        (string)$schoolProfile['id'],
                        (string)$session['id'],
                        (string)$route['service_key'],
                        $idx + 1,
                        $cand,
                        (string)$routingMeta['routing_snapshot_json'],
                        $unitPrice
                    );
                }

                $this->appendStatusHistory(
                    $batchId,
                    null,
                    $batchRef,
                    null,
                    'draft',
                    'customer',
                    $userId,
                    'School bulk NECO NCEE batch created with ' . count($initialCandidates) . ' initial candidate(s).',
                    ['school_profile_id' => $schoolProfile['id'], 'session_id' => $session['id']],
                    true
                );
            });
        } catch (PDOException $e) {
            if ((string)$e->getCode() === '23000') {
                Response::error('Duplicate NECO batch reference detected.', 409, null, 'DUPLICATE_REFERENCE');
            }
            Security::logPrivateError('NecoNceeController::createBatch', $e);
            Response::error('Failed to create NECO registration batch.', 500);
        }

        FootprintService::record([
            'category' => 'service',
            'action' => 'NECO_BATCH_CREATED',
            'user' => $user,
            'service_type' => (string)$route['service_key'],
            'reference' => $batchRef,
            'provider' => 'hambak_manual',
            'status' => 'pending',
            'metadata' => ['batch_id' => $batchId, 'candidate_count' => count($initialCandidates)],
            'ip_address' => $request->getIp(),
            'user_agent' => $request->getUserAgent(),
        ]);

        $batch = $this->db->fetchOne('SELECT * FROM neco_registration_batches WHERE id = :id LIMIT 1', ['id' => $batchId]);
        $candidates = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid ORDER BY row_number ASC, created_at ASC',
            ['bid' => $batchId]
        );

        Response::success([
            'batch' => $batch ? $this->formatBatchRow($batch) : ['id' => $batchId, 'batch_reference' => $batchRef],
            'candidates' => array_map(fn(array $r) => $this->formatCandidateRow($r), $candidates),
        ], 'School bulk NECO registration batch created.', 201);
    }

    /**
     * GET /api/neco/batches
     */
    public function listBatches(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $rows = $this->db->fetchAll(
            'SELECT b.*, s.session_code, s.title AS session_title, s.exam_year, sp.school_name
             FROM neco_registration_batches b
             LEFT JOIN neco_exam_sessions s ON s.id = b.session_id
             LEFT JOIN school_profiles sp ON sp.id = b.school_profile_id
             WHERE b.user_id = :uid
             ORDER BY b.created_at DESC
             LIMIT 100',
            ['uid' => (string)$user['id']]
        );

        Response::success([
            'batches' => array_map(fn(array $r) => $this->formatBatchRow($r), $rows),
        ], 'NECO registration batches retrieved.');
    }

    /**
     * GET /api/neco/batches/:id
     */
    public function getBatch(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), (string)$user['id']);

        $candidates = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY row_number ASC, created_at ASC',
            ['bid' => (string)$batch['id'], 'uid' => (string)$user['id']]
        );

        $history = $this->db->fetchAll(
            'SELECT id, candidate_id, application_reference, previous_status, new_status, actor_type, remarks, metadata, created_at
             FROM neco_status_history
             WHERE batch_id = :bid AND is_customer_visible = 1
             ORDER BY created_at ASC',
            ['bid' => (string)$batch['id']]
        );

        Response::success([
            'batch' => $this->formatBatchRow($batch),
            'candidates' => array_map(fn(array $r) => $this->formatCandidateRow($r), $candidates),
            'status_history' => $history,
        ], 'NECO batch details retrieved.');
    }

    /**
     * POST /api/neco/batches/:id/candidates
     * Adds one or multiple independent candidate rows to an owned draft batch.
     */
    public function addBatchCandidates(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);

        if ((string)$batch['status'] !== 'draft') {
            Response::error(
                'Candidates can only be added while batch status is draft.',
                409,
                ['status' => $batch['status']],
                'BATCH_LOCKED'
            );
        }

        $session = $this->loadSessionOrFail((string)$batch['session_id'], true);
        [$route, $routingMeta] = $this->resolveManualNecoRoute('neco_ncee_bulk');

        $input = $request->getBody();
        $rawList = [];
        if (isset($input['candidates'])) {
            if (!is_array($input['candidates']) || empty($input['candidates'])) {
                Response::error('candidates must be a non-empty array.', 422, ['candidates' => 'Non-empty array required.'], 'VALIDATION_ERROR');
            }
            $rawList = array_values($input['candidates']);
        } else {
            $rawList = [$input];
        }

        if (count($rawList) > 250) {
            Response::error('Maximum 250 candidates can be added per request.', 422, null, 'BATCH_LIMIT_EXCEEDED');
        }

        $preparedList = [];
        $seenRequestedRefs = [];
        foreach ($rawList as $idx => $candRaw) {
            if (!is_array($candRaw)) {
                Response::error("Candidate at index {$idx} must be an object.", 422, null, 'VALIDATION_ERROR');
            }
            $prepared = $this->validateAndPrepareCandidate($candRaw, (string)$session['id'], $idx);
            $requestedRef = isset($candRaw['application_reference']) ? trim((string)$candRaw['application_reference']) : '';
            if ($requestedRef !== '') {
                $upperRef = strtoupper($requestedRef);
                if (isset($seenRequestedRefs[$upperRef])) {
                    Response::error(
                        "Duplicate application_reference '{$upperRef}' within the same batch request.",
                        409,
                        ["candidates.{$idx}.application_reference" => 'Duplicate reference in request.'],
                        'DUPLICATE_REFERENCE'
                    );
                }
                $seenRequestedRefs[$upperRef] = true;
            }
            $prepared['_resolved_ref'] = $this->sanitizeReference(
                $requestedRef !== '' ? $requestedRef : null,
                'NCEE-CAND',
                'neco_candidates',
                'application_reference'
            );
            $seenRequestedRefs[$prepared['_resolved_ref']] = true;
            $preparedList[] = $prepared;
        }

        $unitPrice = $session['bulk_selling_price_per_candidate'] !== null
            ? round((float)$session['bulk_selling_price_per_candidate'], 2)
            : round((float)($route['selling_price'] ?? 0.0), 2);
        $unitInternalCost = (float)($session['internal_fulfilment_cost_per_candidate'] ?? $route['internal_fulfilment_cost'] ?? 0.0);

        $createdIds = [];
        try {
            $this->db->withTransaction(function () use (
                $batch,
                $userId,
                $session,
                $route,
                $routingMeta,
                $preparedList,
                $unitPrice,
                $unitInternalCost,
                &$createdIds
            ): void {
                $locked = $this->db->fetchOne(
                    'SELECT id, status, candidate_count, school_profile_id FROM neco_registration_batches WHERE id = :id FOR UPDATE',
                    ['id' => (string)$batch['id']]
                );
                if (!$locked || (string)$locked['status'] !== 'draft') {
                    throw new \RuntimeException('BATCH_LOCKED');
                }

                $maxRowRes = $this->db->fetchOne(
                    'SELECT COALESCE(MAX(row_number), 0) AS max_row FROM neco_candidates WHERE batch_id = :bid',
                    ['bid' => (string)$batch['id']]
                );
                $nextRow = (int)($maxRowRes['max_row'] ?? 0);

                foreach ($preparedList as $cand) {
                    $nextRow++;
                    $candId = Security::generateUuid();
                    $appRef = (string)$cand['_resolved_ref'];
                    $this->insertBatchCandidateRow(
                        $candId,
                        $appRef,
                        (string)$batch['id'],
                        $userId,
                        $locked['school_profile_id'] ? (string)$locked['school_profile_id'] : null,
                        (string)$session['id'],
                        (string)$route['service_key'],
                        $nextRow,
                        $cand,
                        (string)$routingMeta['routing_snapshot_json'],
                        $unitPrice
                    );
                    $createdIds[] = $candId;
                }

                $countRow = $this->db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM neco_candidates WHERE batch_id = :bid',
                    ['bid' => (string)$batch['id']]
                );
                $totalCount = (int)($countRow['cnt'] ?? 0);

                $this->db->execute(
                    'UPDATE neco_registration_batches
                     SET candidate_count = :cnt,
                         total_amount = :tot_amt,
                         total_internal_cost = :tot_cost
                     WHERE id = :id',
                    [
                        'cnt' => $totalCount,
                        'tot_amt' => round($unitPrice * $totalCount, 2),
                        'tot_cost' => round($unitInternalCost * $totalCount, 2),
                        'id' => (string)$batch['id'],
                    ]
                );

                $this->appendStatusHistory(
                    (string)$batch['id'],
                    null,
                    (string)$batch['batch_reference'],
                    'draft',
                    'draft',
                    'customer',
                    $userId,
                    'Added ' . count($preparedList) . ' candidate(s) to batch (total ' . $totalCount . ').',
                    ['added_count' => count($preparedList), 'total_candidates' => $totalCount],
                    true
                );
            });
        } catch (PDOException $e) {
            if ((string)$e->getCode() === '23000') {
                Response::error('Duplicate candidate application reference detected.', 409, null, 'DUPLICATE_REFERENCE');
            }
            Security::logPrivateError('NecoNceeController::addBatchCandidates', $e);
            Response::error('Failed to add candidates to batch.', 500);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'BATCH_LOCKED') {
                Response::error('Batch is no longer in draft status.', 409, null, 'BATCH_LOCKED');
            }
            throw $e;
        }

        FootprintService::record([
            'category' => 'service',
            'action' => 'NECO_BATCH_CANDIDATES_ADDED',
            'user' => $user,
            'service_type' => (string)$route['service_key'],
            'reference' => (string)$batch['batch_reference'],
            'provider' => 'hambak_manual',
            'status' => 'successful',
            'metadata' => ['batch_id' => $batch['id'], 'added_count' => count($createdIds)],
            'ip_address' => $request->getIp(),
            'user_agent' => $request->getUserAgent(),
        ]);

        $updatedBatch = $this->db->fetchOne('SELECT * FROM neco_registration_batches WHERE id = :id LIMIT 1', ['id' => (string)$batch['id']]);
        $placeholders = implode(',', array_fill(0, count($createdIds), '?'));
        $addedRows = !empty($createdIds)
            ? $this->db->fetchAll("SELECT * FROM neco_candidates WHERE id IN ({$placeholders}) ORDER BY row_number ASC", $createdIds)
            : [];

        Response::success([
            'batch' => $updatedBatch ? $this->formatBatchRow($updatedBatch) : null,
            'added_candidates' => array_map(fn(array $r) => $this->formatCandidateRow($r), $addedRows),
            'added_count' => count($addedRows),
        ], 'Candidates added to NECO registration batch.', 201);
    }

    /**
     * GET /api/neco/batches/:id/candidates
     */
    public function listBatchCandidates(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), (string)$user['id']);
        $rows = $this->db->fetchAll(
            'SELECT * FROM neco_candidates
             WHERE batch_id = :bid AND user_id = :uid
             ORDER BY row_number ASC, created_at ASC',
            ['bid' => (string)$batch['id'], 'uid' => (string)$user['id']]
        );

        Response::success([
            'batch_id' => (string)$batch['id'],
            'batch_reference' => (string)$batch['batch_reference'],
            'candidates' => array_map(fn(array $r) => $this->formatCandidateRow($r), $rows),
            'total' => count($rows),
        ], 'Batch candidates retrieved.');
    }

    // -------------------------------------------------------------------------
    // ADMIN CONFIGURATION ENDPOINTS (Phase 1 Session, College & Centre Setup)
    // -------------------------------------------------------------------------

    /**
     * GET /api/admin/neco/sessions
     */
    public function adminListSessions(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureNecoSchema();

        $rows = $this->db->fetchAll(
            'SELECT * FROM neco_exam_sessions ORDER BY exam_year DESC, created_at DESC'
        );
        Response::success(['sessions' => $rows], 'Admin NECO examination sessions retrieved.');
    }

    /**
     * POST/PUT /api/admin/neco/sessions (and /api/admin/neco/sessions/:id)
     * Allows owners/admins to configure authentic NECO dates, fees & selling prices
     * without hardcoding unverified values.
     */
    public function adminSaveSession(Request $request): void
    {
        $admin = Auth::requirePermission($request, 'services');
        $this->ensureNecoSchema();

        $input = $request->getBody();
        $paramId = trim((string)$request->param('id', ''));
        $id = $paramId !== '' ? $paramId : trim((string)($input['id'] ?? ''));

        $sessionCode = strtoupper(trim((string)($input['session_code'] ?? '')));
        $examYear = (int)($input['exam_year'] ?? 0);
        $title = trim((string)($input['title'] ?? ''));
        $status = strtolower(trim((string)($input['status'] ?? 'draft')));

        $errors = [];
        if ($sessionCode === '' || !preg_match('/^[A-Z0-9_-]{4,32}$/', $sessionCode)) {
            $errors['session_code'] = 'session_code must be 4-32 uppercase alphanumeric characters/dashes/underscores.';
        }
        if ($examYear < 2020 || $examYear > 2100) {
            $errors['exam_year'] = 'exam_year must be a valid 4-digit year.';
        }
        if ($title === '' || mb_strlen($title) > 191) {
            $errors['title'] = 'title is required (max 191 characters).';
        }
        if (!in_array($status, self::ALLOWED_SESSION_STATUSES, true)) {
            $errors['status'] = 'Invalid session status.';
        }

        if (!empty($errors)) {
            Response::error('NECO session validation failed.', 422, $errors, 'VALIDATION_ERROR');
        }

        $nullableDate = static function (mixed $v): ?string {
            $s = trim((string)$v);
            return $s !== '' ? $s : null;
        };
        $nullableDecimal = static function (mixed $v): ?float {
            if ($v === null || $v === '') {
                return null;
            }
            return round((float)$v, 2);
        };

        $slaHours = isset($input['sla_hours']) ? max(1, (int)$input['sla_hours']) : 48;
        $internalCost = isset($input['internal_fulfilment_cost_per_candidate'])
            ? max(0.0, round((float)$input['internal_fulfilment_cost_per_candidate'], 2))
            : 0.00;

        $existing = null;
        if ($id !== '') {
            $existing = $this->db->fetchOne('SELECT * FROM neco_exam_sessions WHERE id = :id LIMIT 1', ['id' => $id]);
        }
        if (!$existing) {
            $existing = $this->db->fetchOne('SELECT * FROM neco_exam_sessions WHERE session_code = :code LIMIT 1', ['code' => $sessionCode]);
        }

        $adminId = (string)$admin['id'];
        if ($existing) {
            $targetId = (string)$existing['id'];
            $this->db->execute(
                'UPDATE neco_exam_sessions
                 SET session_code = :code,
                     exam_year = :year,
                     title = :title,
                     age_cutoff_date = :age_cutoff,
                     registration_opens_at = :opens_at,
                     registration_closes_at = :closes_at,
                     late_registration_closes_at = :late_closes_at,
                     exam_date = :exam_date,
                     official_neco_fee = :official_fee,
                     individual_selling_price = :ind_price,
                     bulk_selling_price_per_candidate = :bulk_price,
                     internal_fulfilment_cost_per_candidate = :internal_cost,
                     sla_hours = :sla_hours,
                     status = :status,
                     updated_by = :updated_by
                 WHERE id = :id',
                [
                    'code' => $sessionCode,
                    'year' => $examYear,
                    'title' => $title,
                    'age_cutoff' => $nullableDate($input['age_cutoff_date'] ?? null),
                    'opens_at' => $nullableDate($input['registration_opens_at'] ?? null),
                    'closes_at' => $nullableDate($input['registration_closes_at'] ?? null),
                    'late_closes_at' => $nullableDate($input['late_registration_closes_at'] ?? null),
                    'exam_date' => $nullableDate($input['exam_date'] ?? null),
                    'official_fee' => $nullableDecimal($input['official_neco_fee'] ?? null),
                    'ind_price' => $nullableDecimal($input['individual_selling_price'] ?? null),
                    'bulk_price' => $nullableDecimal($input['bulk_selling_price_per_candidate'] ?? null),
                    'internal_cost' => $internalCost,
                    'sla_hours' => $slaHours,
                    'status' => $status,
                    'updated_by' => $adminId,
                    'id' => $targetId,
                ]
            );
            $code = 200;
            $msg = 'NECO examination session updated.';
        } else {
            $targetId = $id !== '' ? $id : Security::generateUuid();
            $this->db->execute(
                'INSERT INTO neco_exam_sessions (
                    id, session_code, exam_year, title, age_cutoff_date,
                    registration_opens_at, registration_closes_at, late_registration_closes_at, exam_date,
                    official_neco_fee, individual_selling_price, bulk_selling_price_per_candidate,
                    internal_fulfilment_cost_per_candidate, sla_hours, status, created_by, updated_by
                ) VALUES (
                    :id, :code, :year, :title, :age_cutoff,
                    :opens_at, :closes_at, :late_closes_at, :exam_date,
                    :official_fee, :ind_price, :bulk_price,
                    :internal_cost, :sla_hours, :status, :created_by, :updated_by
                )',
                [
                    'id' => $targetId,
                    'code' => $sessionCode,
                    'year' => $examYear,
                    'title' => $title,
                    'age_cutoff' => $nullableDate($input['age_cutoff_date'] ?? null),
                    'opens_at' => $nullableDate($input['registration_opens_at'] ?? null),
                    'closes_at' => $nullableDate($input['registration_closes_at'] ?? null),
                    'late_closes_at' => $nullableDate($input['late_registration_closes_at'] ?? null),
                    'exam_date' => $nullableDate($input['exam_date'] ?? null),
                    'official_fee' => $nullableDecimal($input['official_neco_fee'] ?? null),
                    'ind_price' => $nullableDecimal($input['individual_selling_price'] ?? null),
                    'bulk_price' => $nullableDecimal($input['bulk_selling_price_per_candidate'] ?? null),
                    'internal_cost' => $internalCost,
                    'sla_hours' => $slaHours,
                    'status' => $status,
                    'created_by' => $adminId,
                    'updated_by' => $adminId,
                ]
            );
            $code = 201;
            $msg = 'NECO examination session created.';
        }

        FootprintService::record([
            'category' => 'admin',
            'action' => 'NECO_SESSION_SAVED',
            'user' => $admin,
            'service_type' => 'NECO_NCEE_REGISTRATION',
            'reference' => $sessionCode,
            'provider' => 'hambak_manual',
            'status' => 'successful',
            'metadata' => ['session_id' => $targetId, 'status' => $status],
            'ip_address' => $request->getIp(),
            'user_agent' => $request->getUserAgent(),
        ]);

        $saved = $this->db->fetchOne('SELECT * FROM neco_exam_sessions WHERE id = :id LIMIT 1', ['id' => $targetId]);
        Response::success(['session' => $saved], $msg, $code);
    }

    /**
     * GET /api/admin/neco/unity-colleges
     */
    public function adminListUnityColleges(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureNecoSchema();

        $rows = $this->db->fetchAll('SELECT * FROM neco_unity_colleges ORDER BY geopolitical_zone ASC, name ASC');
        Response::success(['unity_colleges' => $rows], 'Unity Colleges retrieved.');
    }

    /**
     * POST /api/admin/neco/unity-colleges
     */
    public function adminSaveUnityCollege(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureNecoSchema();

        $input = $request->getBody();
        $name = trim((string)($input['name'] ?? ''));
        $zone = strtoupper(trim((string)($input['geopolitical_zone'] ?? '')));
        $state = trim((string)($input['state'] ?? ''));
        $collegeCode = trim((string)($input['college_code'] ?? ''));
        $genderPolicy = strtolower(trim((string)($input['gender_policy'] ?? 'coed')));
        $isActive = !isset($input['is_active']) || !empty($input['is_active']) ? 1 : 0;

        $errors = [];
        if ($name === '' || mb_strlen($name) > 255) {
            $errors['name'] = 'name is required.';
        }
        if (!in_array($zone, self::ALLOWED_ZONES, true)) {
            $errors['geopolitical_zone'] = 'geopolitical_zone must be NC, NE, NW, SE, SS, or SW.';
        }
        if ($state === '' || mb_strlen($state) > 100) {
            $errors['state'] = 'state is required.';
        }
        if (!in_array($genderPolicy, ['coed', 'boys', 'girls'], true)) {
            $errors['gender_policy'] = 'gender_policy must be coed, boys, or girls.';
        }
        if (!empty($errors)) {
            Response::error('Unity College validation failed.', 422, $errors, 'VALIDATION_ERROR');
        }

        $id = trim((string)($input['id'] ?? '')) ?: Security::generateUuid();
        $existing = $this->db->fetchOne('SELECT id FROM neco_unity_colleges WHERE id = :id LIMIT 1', ['id' => $id]);

        if ($existing) {
            $this->db->execute(
                'UPDATE neco_unity_colleges
                 SET college_code = :code, name = :name, geopolitical_zone = :zone, state = :state, gender_policy = :gp, is_active = :active
                 WHERE id = :id',
                [
                    'code' => $collegeCode !== '' ? $collegeCode : null,
                    'name' => $name,
                    'zone' => $zone,
                    'state' => $state,
                    'gp' => $genderPolicy,
                    'active' => $isActive,
                    'id' => $id,
                ]
            );
            $status = 200;
        } else {
            $this->db->execute(
                'INSERT INTO neco_unity_colleges (id, college_code, name, geopolitical_zone, state, gender_policy, is_active)
                 VALUES (:id, :code, :name, :zone, :state, :gp, :active)',
                [
                    'id' => $id,
                    'code' => $collegeCode !== '' ? $collegeCode : null,
                    'name' => $name,
                    'zone' => $zone,
                    'state' => $state,
                    'gp' => $genderPolicy,
                    'active' => $isActive,
                ]
            );
            $status = 201;
        }

        $saved = $this->db->fetchOne('SELECT * FROM neco_unity_colleges WHERE id = :id LIMIT 1', ['id' => $id]);
        Response::success(['unity_college' => $saved], 'Unity College saved.', $status);
    }

    /**
     * GET /api/admin/neco/exam-centres
     */
    public function adminListExamCentres(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureNecoSchema();

        $sessionId = trim((string)$request->query('session_id', ''));
        $params = [];
        $where = '1=1';
        if ($sessionId !== '') {
            $where = 'session_id = :sid';
            $params['sid'] = $sessionId;
        }
        $rows = $this->db->fetchAll("SELECT * FROM neco_exam_centres WHERE {$where} ORDER BY state ASC, lga ASC, centre_name ASC", $params);
        Response::success(['exam_centres' => $rows], 'Exam centres retrieved.');
    }

    /**
     * POST /api/admin/neco/exam-centres
     */
    public function adminSaveExamCentre(Request $request): void
    {
        Auth::requirePermission($request, 'services');
        $this->ensureNecoSchema();

        $input = $request->getBody();
        $session = $this->loadSessionOrFail((string)($input['session_id'] ?? ''), false);

        $centreCode = strtoupper(trim((string)($input['centre_code'] ?? '')));
        $centreName = trim((string)($input['centre_name'] ?? ''));
        $country = trim((string)($input['country'] ?? 'Nigeria')) ?: 'Nigeria';
        $state = trim((string)($input['state'] ?? ''));
        $lga = trim((string)($input['lga'] ?? ''));
        $portalStatus = strtolower(trim((string)($input['portal_status'] ?? 'open')));
        $maxCap = isset($input['max_capacity']) && $input['max_capacity'] !== '' ? max(1, (int)$input['max_capacity']) : null;
        $isActive = !isset($input['is_active']) || !empty($input['is_active']) ? 1 : 0;

        $errors = [];
        if ($centreCode === '' || mb_strlen($centreCode) > 50) {
            $errors['centre_code'] = 'centre_code is required (max 50 chars).';
        }
        if ($centreName === '' || mb_strlen($centreName) > 255) {
            $errors['centre_name'] = 'centre_name is required.';
        }
        if ($state === '' || mb_strlen($state) > 100) {
            $errors['state'] = 'state is required.';
        }
        if ($lga === '' || mb_strlen($lga) > 100) {
            $errors['lga'] = 'lga is required.';
        }
        if (!in_array($portalStatus, ['open', 'nearly_full', 'full_locked', 'inactive'], true)) {
            $errors['portal_status'] = 'Invalid portal_status.';
        }
        if (!empty($errors)) {
            Response::error('Exam centre validation failed.', 422, $errors, 'VALIDATION_ERROR');
        }

        $existing = $this->db->fetchOne(
            'SELECT id FROM neco_exam_centres WHERE session_id = :sid AND centre_code = :code LIMIT 1',
            ['sid' => (string)$session['id'], 'code' => $centreCode]
        );

        if ($existing) {
            $id = (string)$existing['id'];
            $this->db->execute(
                'UPDATE neco_exam_centres
                 SET centre_name = :name, country = :country, state = :state, lga = :lga, max_capacity = :cap, portal_status = :pstatus, is_active = :active
                 WHERE id = :id',
                [
                    'name' => $centreName,
                    'country' => $country,
                    'state' => $state,
                    'lga' => $lga,
                    'cap' => $maxCap,
                    'pstatus' => $portalStatus,
                    'active' => $isActive,
                    'id' => $id,
                ]
            );
            $status = 200;
        } else {
            $id = Security::generateUuid();
            $this->db->execute(
                'INSERT INTO neco_exam_centres
                    (id, session_id, centre_code, centre_name, country, state, lga, max_capacity, hambak_committed_count, portal_status, is_active)
                 VALUES
                    (:id, :sid, :code, :name, :country, :state, :lga, :cap, 0, :pstatus, :active)',
                [
                    'id' => $id,
                    'sid' => (string)$session['id'],
                    'code' => $centreCode,
                    'name' => $centreName,
                    'country' => $country,
                    'state' => $state,
                    'lga' => $lga,
                    'cap' => $maxCap,
                    'pstatus' => $portalStatus,
                    'active' => $isActive,
                ]
            );
            $status = 201;
        }

        $saved = $this->db->fetchOne('SELECT * FROM neco_exam_centres WHERE id = :id LIMIT 1', ['id' => $id]);
        Response::success(['exam_centre' => $saved], 'NECO examination centre saved.', $status);
    }

    private function loadOwnedBatchOrFail(string $idOrRef, string $userId): array
    {
        $clean = trim($idOrRef);
        if ($clean === '') {
            Response::error('Batch ID or reference is required.', 400);
        }

        $batch = $this->db->fetchOne(
            'SELECT b.*, s.session_code, s.title AS session_title, s.exam_year, sp.school_name
             FROM neco_registration_batches b
             LEFT JOIN neco_exam_sessions s ON s.id = b.session_id
             LEFT JOIN school_profiles sp ON sp.id = b.school_profile_id
             WHERE b.id = :id OR b.batch_reference = :ref
             LIMIT 1',
            ['id' => $clean, 'ref' => $clean]
        );

        if (!$batch) {
            Response::notFound('NECO registration batch not found.');
        }

        if ((string)$batch['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this NECO registration batch.');
        }

        return $batch;
    }

    private function insertBatchCandidateRow(
        string $candidateId,
        string $appRef,
        string $batchId,
        string $userId,
        ?string $schoolProfileId,
        string $sessionId,
        string $serviceKey,
        int $rowNumber,
        array $prepared,
        string $routingSnapshotJson,
        float $unitPrice
    ): void {
        $this->db->execute(
            'INSERT INTO neco_candidates (
                id, application_reference, batch_id, user_id, school_profile_id, session_id,
                service_key, registration_type, row_number,
                surname, first_name, middle_name, gender, date_of_birth,
                nin_encrypted, nin_last4, nin_hash,
                state_of_origin, lga_of_origin, primary_school_name, contact_address,
                guardian_name, guardian_phone, guardian_email, disability_status,
                exam_country, exam_state, exam_lga, exam_centre_id,
                choice_nc_college_id, choice_ne_college_id, choice_nw_college_id,
                choice_se_college_id, choice_ss_college_id, choice_sw_college_id,
                passport_document_ref, fulfilment_mode, provider_id, routing_snapshot,
                validation_status, validation_errors, payment_status, unit_price, application_status
            ) VALUES (
                :id, :app_ref, :batch_id, :user_id, :school_id, :session_id,
                :service_key, "school_bulk", :row_number,
                :surname, :first_name, :middle_name, :gender, :date_of_birth,
                :nin_encrypted, :nin_last4, :nin_hash,
                :state_of_origin, :lga_of_origin, :primary_school_name, :contact_address,
                :guardian_name, :guardian_phone, :guardian_email, :disability_status,
                :exam_country, :exam_state, :exam_lga, :exam_centre_id,
                :choice_nc, :choice_ne, :choice_nw,
                :choice_se, :choice_ss, :choice_sw,
                :passport_ref, "internal_manual", "hambak_manual", :routing_snapshot,
                :validation_status, :validation_errors, "unpaid", :unit_price, "draft"
            )',
            [
                'id' => $candidateId,
                'app_ref' => $appRef,
                'batch_id' => $batchId,
                'user_id' => $userId,
                'school_id' => $schoolProfileId,
                'session_id' => $sessionId,
                'service_key' => $serviceKey,
                'row_number' => $rowNumber,
                'surname' => $prepared['surname'],
                'first_name' => $prepared['first_name'],
                'middle_name' => $prepared['middle_name'],
                'gender' => $prepared['gender'],
                'date_of_birth' => $prepared['date_of_birth'],
                'nin_encrypted' => $prepared['nin_encrypted'],
                'nin_last4' => $prepared['nin_last4'],
                'nin_hash' => $prepared['nin_hash'],
                'state_of_origin' => $prepared['state_of_origin'],
                'lga_of_origin' => $prepared['lga_of_origin'],
                'primary_school_name' => $prepared['primary_school_name'],
                'contact_address' => $prepared['contact_address'],
                'guardian_name' => $prepared['guardian_name'],
                'guardian_phone' => $prepared['guardian_phone'],
                'guardian_email' => $prepared['guardian_email'],
                'disability_status' => $prepared['disability_status'],
                'exam_country' => $prepared['exam_country'],
                'exam_state' => $prepared['exam_state'],
                'exam_lga' => $prepared['exam_lga'],
                'exam_centre_id' => $prepared['exam_centre_id'],
                'choice_nc' => $prepared['choice_nc_college_id'],
                'choice_ne' => $prepared['choice_ne_college_id'],
                'choice_nw' => $prepared['choice_nw_college_id'],
                'choice_se' => $prepared['choice_se_college_id'],
                'choice_ss' => $prepared['choice_ss_college_id'],
                'choice_sw' => $prepared['choice_sw_college_id'],
                'passport_ref' => $prepared['passport_document_ref'],
                'routing_snapshot' => $routingSnapshotJson,
                'validation_status' => $prepared['validation_status'],
                'validation_errors' => $prepared['validation_errors_json'],
                'unit_price' => $unitPrice,
            ]
        );
    }
}
