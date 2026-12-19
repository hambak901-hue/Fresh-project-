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
use HambakTech\Services\NecoAdminFulfilmentService;
use HambakTech\Services\NecoCustomerTrackingService;
use HambakTech\Services\NecoExcelParserService;
use HambakTech\Services\NecoNotificationService;
use HambakTech\Services\NecoPaymentService;
use HambakTech\Services\NecoValidationService;
use HambakTech\Services\PinSecurityService;
use HambakTech\Services\ResultDocumentService;
use PDOException;
use Throwable;

class NecoNceeController
{
    private const ALLOWED_GENDERS = ['M', 'F'];
    private const ALLOWED_SCHOOL_TYPES = ['public_primary', 'private_primary', 'tutorial_centre', 'agent_partner'];
    private const ALLOWED_ZONES = ['NC', 'NE', 'NW', 'SE', 'SS', 'SW'];
    private const ALLOWED_SESSION_STATUSES = ['draft', 'open', 'late_open', 'closed', 'archived'];
    private const NECO_MAX_PASSPORT_BYTES = 1024000;
    private const NECO_MIN_PASSPORT_DIM = 150;
    private const NECO_MAX_PASSPORT_DIM = 2500;
    private const NECO_MAX_BATCH_CANDIDATES = 500;
    private const NECO_MAX_PASSPORT_CHUNK = 20;

    private static bool $schemaEnsured = false;

    private Database $db;
    private FulfilmentRouterService $routerService;
    private NecoValidationService $validationService;
    private NecoExcelParserService $excelParser;
    private NecoPaymentService $paymentService;
    private NecoAdminFulfilmentService $adminFulfilmentService;
    private NecoCustomerTrackingService $trackingService;
    private PinSecurityService $pinService;

    public function __construct()
    {
        $this->db = Database::getInstance();
        $this->routerService = new FulfilmentRouterService($this->db);
        $this->validationService = new NecoValidationService($this->db);
        $this->excelParser = new NecoExcelParserService();
        $this->paymentService = new NecoPaymentService($this->db);
        $this->adminFulfilmentService = new NecoAdminFulfilmentService($this->db);
        $this->trackingService = new NecoCustomerTrackingService($this->db);
        $this->pinService = new PinSecurityService($this->db);
    }

    private function ensureNecoSchema(): void
    {
        if (self::$schemaEnsured) {
            return;
        }
        SchemaSync::syncNecoNceePhase6Schema($this->db);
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
        $allowedColumns = [
            'neco_candidates' => ['application_reference'],
            'neco_registration_batches' => ['batch_reference'],
        ];
        if (!isset($allowedColumns[$table]) || !in_array($column, $allowedColumns[$table], true)) {
            throw new \InvalidArgumentException("Unsupported reference target {$table}.{$column}");
        }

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

    private function formatCandidateRow(array $row, bool $includeInternal = false): array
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

        if (!$includeInternal) {
            unset($row['portal_cost'], $row['internal_cost']);
            if (isset($row['routing_snapshot']) && is_array($row['routing_snapshot'])) {
                $row['routing_snapshot'] = NecoPaymentService::sanitizeRoutingSnapshot($row['routing_snapshot'], false);
            }
        } else {
            if (isset($row['portal_cost'])) {
                $row['portal_cost'] = (float)$row['portal_cost'];
            }
            if (isset($row['internal_cost'])) {
                $row['internal_cost'] = (float)$row['internal_cost'];
            }
        }

        if (isset($row['row_number'])) {
            $row['row_number'] = (int)$row['row_number'];
        }
        if (isset($row['unit_price'])) {
            $row['unit_price'] = (float)$row['unit_price'];
        }
        $row['declaration_accepted'] = !empty($row['declaration_accepted']);
        if (!empty($row['passport_document_ref'])) {
            $row['passport_url'] = '/api/neco/passport/' . rawurlencode((string)$row['passport_document_ref']);
        } else {
            $row['passport_url'] = null;
        }

        return $row;
    }

    private function resolveIndividualPrice(array $route, array $session): float
    {
        if ($session['individual_selling_price'] !== null && (float)$session['individual_selling_price'] > 0) {
            return round((float)$session['individual_selling_price'], 2);
        }
        $catalogInd = $this->db->fetchOne(
            'SELECT selling_price FROM service_catalogue WHERE service_key = :sk LIMIT 1',
            ['sk' => 'neco_ncee_individual']
        );
        if ($catalogInd && (float)($catalogInd['selling_price'] ?? 0) > 0) {
            return round((float)$catalogInd['selling_price'], 2);
        }
        $catalogMain = $this->db->fetchOne(
            'SELECT selling_price FROM service_catalogue WHERE service_key = :sk LIMIT 1',
            ['sk' => 'NECO_NCEE_REGISTRATION']
        );
        if ($catalogMain && (float)($catalogMain['selling_price'] ?? 0) > 0) {
            return round((float)$catalogMain['selling_price'], 2);
        }
        return round((float)($route['selling_price'] ?? 0.0), 2);
    }

    private function sanitizeIdempotencyKey(?string $raw): ?string
    {
        $clean = trim((string)$raw);
        if ($clean === '') {
            return null;
        }
        if (!preg_match('/^[A-Za-z0-9_.:-]{8,120}$/', $clean)) {
            Response::error(
                'Invalid idempotency key format.',
                422,
                ['idempotency_key' => 'Idempotency key must be 8-120 alphanumeric/dash/underscore characters.'],
                'VALIDATION_ERROR'
            );
        }
        return $clean;
    }

    private function computeAgeOnDate(string $dobIso, string $refDateIso): ?int
    {
        try {
            $dob = new \DateTimeImmutable($dobIso);
            $ref = new \DateTimeImmutable($refDateIso);
            if ($dob > $ref) {
                return -1;
            }
            return (int)$dob->diff($ref)->y;
        } catch (Throwable) {
            return null;
        }
    }

    private function verifyOwnedPassportDocument(string $userId, string $docId, ?string $candidateId = null): array
    {
        $cleanId = trim($docId);
        if ($cleanId === '') {
            Response::error('Passport photograph reference is required.', 422, ['passport_document_ref' => 'Passport photograph upload is required.'], 'VALIDATION_ERROR');
        }
        $doc = $this->db->fetchOne(
            'SELECT * FROM uploaded_documents WHERE id = :id AND document_type = "neco_passport" LIMIT 1',
            ['id' => $cleanId]
        );
        if (!$doc) {
            Response::error('Uploaded passport photograph was not found.', 422, ['passport_document_ref' => 'Invalid passport photograph reference.'], 'VALIDATION_ERROR');
        }
        if ((string)$doc['user_id'] !== $userId) {
            Response::forbidden('You do not have permission to attach this passport photograph.');
        }
        $existingAppId = trim((string)($doc['application_id'] ?? ''));
        if ($existingAppId !== '' && ($candidateId === null || $existingAppId !== $candidateId)) {
            Response::error(
                'Passport photograph is already linked to another candidate application.',
                422,
                ['passport_document_ref' => 'Passport photograph is already bound to another application.'],
                'VALIDATION_ERROR'
            );
        }
        $resolved = ResultDocumentService::resolveStoredFilePath($doc);
        if ($resolved === null) {
            Response::error(
                'Passport photograph failed private storage integrity verification. Please re-upload.',
                422,
                ['passport_document_ref' => 'Passport file missing or corrupted on server storage.'],
                'VALIDATION_ERROR'
            );
        }
        return $doc;
    }

    private function validateAndPreparePhase2Submission(
        array $input,
        array $session,
        string $userId,
        ?string $existingCandidateId = null,
        ?array $existingRow = null
    ): array {
        $errors = [];
        $sessionId = (string)$session['id'];

        // Section A: Examination & Centre Details
        $examCountry = trim((string)($input['exam_country'] ?? 'Nigeria'));
        if ($examCountry === '' || mb_strlen($examCountry) > 100) {
            $errors['exam_country'] = 'Exam country is required.';
        }
        $examState = trim((string)($input['exam_state'] ?? ''));
        if ($examState === '' || mb_strlen($examState) > 100) {
            $errors['exam_state'] = 'Exam state is required.';
        }
        $examNeighbourhood = trim((string)($input['exam_neighbourhood'] ?? ''));
        if ($examNeighbourhood === '' || mb_strlen($examNeighbourhood) > 150) {
            $errors['exam_neighbourhood'] = 'Examination neighbourhood is required (max 150 characters).';
        }
        $examLga = trim((string)($input['exam_lga'] ?? ''));
        $examCentreId = trim((string)($input['exam_centre_id'] ?? ''));

        $activeCentresCountRow = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM neco_exam_centres WHERE session_id = :sid AND is_active = 1 AND portal_status NOT IN ("full_locked", "inactive")',
            ['sid' => $sessionId]
        );
        $hasConfiguredCentres = (int)($activeCentresCountRow['cnt'] ?? 0) > 0;

        if ($examCentreId === '') {
            $errors['exam_centre_id'] = $hasConfiguredCentres
                ? 'Please select an active examination centre.'
                : 'Examination centre is required (ask admin to configure centres for this session).';
        } else {
            $centre = $this->db->fetchOne(
                'SELECT id, session_id, country, state, lga, max_capacity, hambak_committed_count, portal_status, is_active
                 FROM neco_exam_centres
                 WHERE id = :id LIMIT 1',
                ['id' => $examCentreId]
            );
            if (!$centre || (string)$centre['session_id'] !== $sessionId || empty($centre['is_active'])) {
                $errors['exam_centre_id'] = 'Selected examination centre is invalid or inactive for this exam session.';
            } elseif (in_array((string)$centre['portal_status'], ['full_locked', 'inactive'], true)) {
                $errors['exam_centre_id'] = 'Selected examination centre is closed or full.';
            } else {
                if ($examState !== '' && strcasecmp((string)$centre['state'], $examState) !== 0) {
                    $errors['exam_centre_id'] = 'Selected examination centre does not belong to the chosen examination state.';
                }
                if ($examCountry !== '' && strcasecmp((string)$centre['country'], $examCountry) !== 0) {
                    $errors['exam_centre_id'] = 'Selected examination centre does not belong to the chosen examination country.';
                }
                if ($examLga === '') {
                    $examLga = (string)$centre['lga'];
                }
            }
        }

        // Section B: Candidate Information
        $reqB = [
            'surname' => [100, 'Surname is required.'],
            'first_name' => [100, 'First name is required.'],
            'state_of_origin' => [100, 'State of origin is required.'],
            'lga_of_origin' => [100, 'LGA of origin is required.'],
            'residence_state' => [100, 'State of residence is required.'],
            'residence_lga' => [100, 'LGA of residence is required.'],
        ];
        $cleaned = [];
        foreach ($reqB as $field => [$maxLen, $msg]) {
            $val = trim((string)($input[$field] ?? ''));
            if ($val === '') {
                $errors[$field] = $msg;
            } elseif (mb_strlen($val) > $maxLen) {
                $errors[$field] = "{$field} exceeds maximum length of {$maxLen} characters.";
            }
            $cleaned[$field] = $val;
        }

        $middleName = trim((string)($input['middle_name'] ?? ''));
        if ($middleName !== '' && mb_strlen($middleName) > 100) {
            $errors['middle_name'] = 'Middle name exceeds 100 characters.';
        }

        $gender = $this->normalizeGender($input['gender'] ?? '');
        if ($gender === null) {
            $errors['gender'] = 'Gender must be Male (M) or Female (F).';
        }

        $dob = trim((string)($input['date_of_birth'] ?? ''));
        if ($dob === '' || !$this->validateIsoDate($dob)) {
            $errors['date_of_birth'] = 'Date of birth must be a valid past YYYY-MM-DD date.';
        } elseif (!empty($session['age_cutoff_date'])) {
            $age = $this->computeAgeOnDate($dob, (string)$session['age_cutoff_date']);
            if ($age !== null && $age < 10) {
                $errors['date_of_birth'] = 'Candidate does not meet the minimum 10-year age requirement for this examination session.';
            }
        }

        $disability = trim((string)($input['disability_status'] ?? 'None'));
        if ($disability === '') {
            $disability = 'None';
        }
        if (mb_strlen($disability) > 80) {
            $errors['disability_status'] = 'Disability status exceeds 80 characters.';
        }

        $primarySchool = trim((string)($input['primary_school_name'] ?? ''));
        if (mb_strlen($primarySchool) > 255) {
            $errors['primary_school_name'] = 'Primary school name exceeds 255 characters.';
        }
        $contactAddress = trim((string)($input['contact_address'] ?? ''));
        if (mb_strlen($contactAddress) > 1000) {
            $errors['contact_address'] = 'Contact address exceeds 1000 characters.';
        }

        // Encrypted NIN (optional unless configured in session metadata)
        $sessionMeta = is_string($session['metadata'] ?? null)
            ? (json_decode((string)$session['metadata'], true) ?: [])
            : (is_array($session['metadata'] ?? null) ? $session['metadata'] : []);
        $ninRequired = !empty($sessionMeta['require_nin']);

        $rawNin = trim((string)($input['nin'] ?? ''));
        $ninEncrypted = $existingRow['nin_encrypted'] ?? null;
        $ninLast4 = $existingRow['nin_last4'] ?? null;
        $ninHash = $existingRow['nin_hash'] ?? null;
        if ($rawNin !== '') {
            if (!preg_match('/^\d{11}$/', $rawNin)) {
                $errors['nin'] = 'NIN must be exactly 11 numeric digits.';
            } else {
                try {
                    $ninEncrypted = Encryption::encrypt($rawNin);
                    $ninLast4 = substr($rawNin, -4);
                    $ninHash = hash('sha256', $rawNin);
                } catch (Throwable $e) {
                    Security::logPrivateError('NecoNceeController::ninEncrypt', $e);
                    Response::error('Identity encryption subsystem is unavailable.', 503, null, 'ENCRYPTION_UNAVAILABLE');
                }
                $dupNinSql = 'SELECT id FROM neco_candidates WHERE session_id = :sid AND nin_hash = :nh AND application_status NOT IN ("draft", "cancelled", "rejected")';
                $dupParams = ['sid' => $sessionId, 'nh' => $ninHash];
                if ($existingCandidateId !== null) {
                    $dupNinSql .= ' AND id <> :eid';
                    $dupParams['eid'] = $existingCandidateId;
                }
                if ($this->db->fetchOne($dupNinSql . ' LIMIT 1', $dupParams)) {
                    $errors['nin'] = 'An active NECO NCEE application already exists with this NIN for the selected session.';
                }
            }
        } elseif ($ninRequired && empty($ninHash)) {
            $errors['nin'] = 'Candidate NIN is required for this examination session.';
        }

        // Section C: Parent/Guardian Details
        $guardianName = trim((string)($input['guardian_name'] ?? ''));
        if ($guardianName === '' || mb_strlen($guardianName) < 2 || mb_strlen($guardianName) > 191) {
            $errors['guardian_name'] = 'Parent/guardian full name is required.';
        }
        $guardianPhone = trim((string)($input['guardian_phone'] ?? ''));
        $digitsOnly = preg_replace('/\D+/', '', $guardianPhone) ?: '';
        if ($guardianPhone === '' || !preg_match('/^\+?[0-9\s\-()]{10,20}$/', $guardianPhone) || strlen($digitsOnly) < 10) {
            $errors['guardian_phone'] = 'Valid parent/guardian phone number (10+ digits) is required.';
        }
        $guardianEmail = trim((string)($input['guardian_email'] ?? ''));
        if ($guardianEmail === '' || !filter_var($guardianEmail, FILTER_VALIDATE_EMAIL)) {
            $errors['guardian_email'] = 'Valid parent/guardian email address is required.';
        }

        // Section D: 6 School Preference Choices (1 per geopolitical zone)
        $collegeZoneColumns = [
            'NC' => 'choice_nc_college_id',
            'NE' => 'choice_ne_college_id',
            'NW' => 'choice_nw_college_id',
            'SE' => 'choice_se_college_id',
            'SS' => 'choice_ss_college_id',
            'SW' => 'choice_sw_college_id',
        ];
        $collegeValues = array_fill_keys(array_values($collegeZoneColumns), null);
        $rawChoices = $input['school_choices'] ?? null;

        if (is_array($rawChoices)) {
            if (count($rawChoices) !== 6) {
                $errors['school_choices'] = 'Exactly 6 school preference choices (one per geopolitical zone) are required.';
            } else {
                $seenZones = [];
                $seenColleges = [];
                foreach ($rawChoices as $idx => $ch) {
                    if (!is_array($ch)) {
                        $errors["school_choices.{$idx}"] = 'Invalid school choice format.';
                        continue;
                    }
                    $z = strtoupper(trim((string)($ch['geopolitical_zone'] ?? ($ch['zone'] ?? ''))));
                    $st = trim((string)($ch['state'] ?? ''));
                    $cid = trim((string)($ch['college_id'] ?? ($ch['school_id'] ?? '')));

                    if (!isset($collegeZoneColumns[$z])) {
                        $errors["school_choices.{$idx}.geopolitical_zone"] = 'Valid geopolitical zone (NC, NE, NW, SE, SS, SW) is required.';
                        continue;
                    }
                    if (isset($seenZones[$z])) {
                        $errors["school_choices.{$idx}.geopolitical_zone"] = "Duplicate geopolitical zone '{$z}'. Only one school may be selected per geopolitical zone.";
                        continue;
                    }
                    $seenZones[$z] = true;

                    if ($st === '') {
                        $errors["school_choices.{$idx}.state"] = "State is required for zone {$z}.";
                        continue;
                    }
                    if ($cid === '') {
                        $errors["school_choices.{$idx}.college_id"] = "Unity College selection is required for zone {$z}.";
                        continue;
                    }
                    if (isset($seenColleges[$cid])) {
                        $errors["school_choices.{$idx}.college_id"] = 'Each school preference must be unique.';
                        continue;
                    }
                    $seenColleges[$cid] = true;

                    $college = $this->db->fetchOne(
                        'SELECT id, name, geopolitical_zone, state, is_active FROM neco_unity_colleges WHERE id = :id LIMIT 1',
                        ['id' => $cid]
                    );
                    if (!$college || empty($college['is_active'])) {
                        $errors["school_choices.{$idx}.college_id"] = "Selected school for zone {$z} is invalid or inactive.";
                        continue;
                    }
                    if (strtoupper((string)$college['geopolitical_zone']) !== $z) {
                        $errors["school_choices.{$idx}.college_id"] = "Selected school '{$college['name']}' does not belong to geopolitical zone {$z}.";
                        continue;
                    }
                    if (strcasecmp((string)$college['state'], $st) !== 0) {
                        $errors["school_choices.{$idx}.state"] = "Selected school '{$college['name']}' does not belong to {$st} State.";
                        continue;
                    }
                    $collegeValues[$collegeZoneColumns[$z]] = (string)$college['id'];
                }
                foreach ($collegeZoneColumns as $z => $col) {
                    if ($collegeValues[$col] === null && !isset($errors['school_choices'])) {
                        $errors["choice_{$z}"] = "Please select 1 school preference for geopolitical zone {$z}.";
                    }
                }
            }
        } else {
            $choiceStates = is_array($input['choice_states'] ?? null) ? $input['choice_states'] : [];
            $seenColleges = [];
            foreach ($collegeZoneColumns as $z => $col) {
                $cid = trim((string)($input[$col] ?? ''));
                if ($cid === '') {
                    $errors[$col] = "Please select a school preference for geopolitical zone {$z}.";
                    continue;
                }
                if (isset($seenColleges[$cid])) {
                    $errors[$col] = 'Duplicate school selection is not allowed.';
                    continue;
                }
                $seenColleges[$cid] = true;
                $college = $this->db->fetchOne(
                    'SELECT id, name, geopolitical_zone, state, is_active FROM neco_unity_colleges WHERE id = :id LIMIT 1',
                    ['id' => $cid]
                );
                if (!$college || empty($college['is_active'])) {
                    $errors[$col] = "Selected school for zone {$z} is invalid or inactive.";
                    continue;
                }
                if (strtoupper((string)$college['geopolitical_zone']) !== $z) {
                    $errors[$col] = "{$col} must belong to geopolitical zone {$z}.";
                    continue;
                }
                $expectedState = trim((string)($choiceStates[$z] ?? ''));
                if ($expectedState !== '' && strcasecmp((string)$college['state'], $expectedState) !== 0) {
                    $errors[$col] = "Selected school for zone {$z} does not match {$expectedState} State.";
                    continue;
                }
                $collegeValues[$col] = (string)$college['id'];
            }
        }

        // Section E: Declaration Acceptance
        $declAccepted = filter_var($input['declaration_accepted'] ?? false, FILTER_VALIDATE_BOOLEAN);
        if (!$declAccepted) {
            $errors['declaration_accepted'] = 'You must confirm the registration declaration before submitting.';
        }

        // Section B Passport Check (verified private ownership & SHA-256 on disk)
        $passportRef = trim((string)($input['passport_document_ref'] ?? ''));
        if ($passportRef === '') {
            $errors['passport_document_ref'] = 'Passport photograph upload is required.';
        }

        if (!empty($errors)) {
            Response::error('Please complete and correct all highlighted NECO NCEE registration fields.', 422, $errors, 'VALIDATION_ERROR');
        }

        $this->verifyOwnedPassportDocument($userId, $passportRef, $existingCandidateId);

        return array_merge($cleaned, [
            'middle_name' => $middleName !== '' ? $middleName : null,
            'gender' => $gender,
            'date_of_birth' => $dob,
            'nin_encrypted' => $ninEncrypted,
            'nin_last4' => $ninLast4,
            'nin_hash' => $ninHash,
            'primary_school_name' => $primarySchool,
            'contact_address' => $contactAddress !== '' ? $contactAddress : null,
            'guardian_name' => $guardianName,
            'guardian_phone' => $guardianPhone,
            'guardian_email' => $guardianEmail,
            'disability_status' => $disability,
            'exam_country' => $examCountry,
            'exam_state' => $examState,
            'exam_lga' => $examLga,
            'exam_neighbourhood' => $examNeighbourhood,
            'exam_centre_id' => $examCentreId,
            'passport_document_ref' => $passportRef,
            'declaration_accepted' => 1,
            'validation_status' => 'valid',
            'validation_errors_json' => json_encode([], JSON_UNESCAPED_SLASHES),
        ], $collegeValues);
    }

    private function validateAndPreparePartialDraft(
        array $input,
        string $sessionId,
        string $userId,
        ?string $existingCandidateId = null,
        ?array $existingRow = null
    ): array {
        $errors = [];

        $genderRaw = trim((string)($input['gender'] ?? ''));
        $gender = $genderRaw !== '' ? $this->normalizeGender($genderRaw) : ($existingRow['gender'] ?? 'M');
        if ($genderRaw !== '' && $gender === null) {
            $errors['gender'] = 'Gender must be M or F.';
        }
        $gender = $gender ?: 'M';

        $dobRaw = trim((string)($input['date_of_birth'] ?? ''));
        $dob = $dobRaw !== '' ? $dobRaw : ((string)($existingRow['date_of_birth'] ?? '2015-01-01'));
        if ($dobRaw !== '' && !$this->validateIsoDate($dobRaw)) {
            $errors['date_of_birth'] = 'Date of birth must be a valid past YYYY-MM-DD date.';
        }

        $guardianEmail = trim((string)($input['guardian_email'] ?? ''));
        if ($guardianEmail !== '' && !filter_var($guardianEmail, FILTER_VALIDATE_EMAIL)) {
            $errors['guardian_email'] = 'Parent/guardian email address is invalid.';
        }

        $ninEncrypted = $existingRow['nin_encrypted'] ?? null;
        $ninLast4 = $existingRow['nin_last4'] ?? null;
        $ninHash = $existingRow['nin_hash'] ?? null;
        $rawNin = trim((string)($input['nin'] ?? ''));
        if ($rawNin !== '') {
            if (!preg_match('/^\d{11}$/', $rawNin)) {
                $errors['nin'] = 'NIN must be exactly 11 numeric digits.';
            } else {
                $ninEncrypted = Encryption::encrypt($rawNin);
                $ninLast4 = substr($rawNin, -4);
                $ninHash = hash('sha256', $rawNin);
            }
        }

        $passportRef = trim((string)($input['passport_document_ref'] ?? ($existingRow['passport_document_ref'] ?? '')));
        if ($passportRef !== '' && $passportRef !== ($existingRow['passport_document_ref'] ?? '')) {
            $this->verifyOwnedPassportDocument($userId, $passportRef, $existingCandidateId);
        }

        $examStateDraft = trim((string)($input['exam_state'] ?? ($existingRow['exam_state'] ?? '')));
        $examCentreId = trim((string)($input['exam_centre_id'] ?? ''));
        if ($examCentreId !== '') {
            $centre = $this->db->fetchOne(
                'SELECT id, session_id, state, portal_status, is_active FROM neco_exam_centres WHERE id = :id LIMIT 1',
                ['id' => $examCentreId]
            );
            if (!$centre || (string)$centre['session_id'] !== $sessionId || empty($centre['is_active'])) {
                $errors['exam_centre_id'] = 'Selected examination centre is invalid for this session.';
            } elseif (in_array((string)($centre['portal_status'] ?? ''), ['full_locked', 'inactive'], true)) {
                $errors['exam_centre_id'] = 'Selected examination centre is closed or full.';
            } elseif ($examStateDraft !== '' && strcasecmp((string)($centre['state'] ?? ''), $examStateDraft) !== 0) {
                $errors['exam_centre_id'] = 'Selected examination centre does not belong to the chosen examination state.';
            }
        }

        $collegeZoneColumns = [
            'NC' => 'choice_nc_college_id',
            'NE' => 'choice_ne_college_id',
            'NW' => 'choice_nw_college_id',
            'SE' => 'choice_se_college_id',
            'SS' => 'choice_ss_college_id',
            'SW' => 'choice_sw_college_id',
        ];
        $collegeValues = [];
        foreach ($collegeZoneColumns as $z => $col) {
            $collegeValues[$col] = $existingRow[$col] ?? null;
            if (array_key_exists($col, $input)) {
                $cid = trim((string)$input[$col]);
                if ($cid === '') {
                    $collegeValues[$col] = null;
                } else {
                    $c = $this->db->fetchOne('SELECT id, geopolitical_zone, is_active FROM neco_unity_colleges WHERE id = :id LIMIT 1', ['id' => $cid]);
                    if (!$c || empty($c['is_active']) || strtoupper((string)$c['geopolitical_zone']) !== $z) {
                        $errors[$col] = "{$col} is invalid for zone {$z}.";
                    } else {
                        $collegeValues[$col] = (string)$c['id'];
                    }
                }
            }
        }
        if (is_array($input['school_choices'] ?? null)) {
            $seenZonesDraft = [];
            $seenCollegesDraft = [];
            foreach ($input['school_choices'] as $idx => $ch) {
                if (!is_array($ch)) {
                    continue;
                }
                $z = strtoupper(trim((string)($ch['geopolitical_zone'] ?? ($ch['zone'] ?? ''))));
                $st = trim((string)($ch['state'] ?? ''));
                $cid = trim((string)($ch['college_id'] ?? ($ch['school_id'] ?? '')));
                if (!isset($collegeZoneColumns[$z])) {
                    if ($z !== '' || $cid !== '') {
                        $errors["school_choices.{$idx}.geopolitical_zone"] = 'Valid geopolitical zone (NC, NE, NW, SE, SS, SW) is required.';
                    }
                    continue;
                }
                if (isset($seenZonesDraft[$z])) {
                    $errors["school_choices.{$idx}.geopolitical_zone"] = "Duplicate geopolitical zone '{$z}'. Only one school may be selected per geopolitical zone.";
                    continue;
                }
                $seenZonesDraft[$z] = true;

                if ($cid === '') {
                    $collegeValues[$collegeZoneColumns[$z]] = null;
                } else {
                    if (isset($seenCollegesDraft[$cid])) {
                        $errors["school_choices.{$idx}.college_id"] = 'Each school preference must be unique.';
                        continue;
                    }
                    $seenCollegesDraft[$cid] = true;
                    $c = $this->db->fetchOne('SELECT id, geopolitical_zone, state, is_active FROM neco_unity_colleges WHERE id = :id LIMIT 1', ['id' => $cid]);
                    if (!$c || empty($c['is_active']) || strtoupper((string)$c['geopolitical_zone']) !== $z) {
                        $errors["school_choices_{$z}"] = "Selected school does not match zone {$z}.";
                    } elseif ($st !== '' && strcasecmp((string)($c['state'] ?? ''), $st) !== 0) {
                        $errors["school_choices.{$idx}.state"] = "Selected school does not belong to {$st} State.";
                    } else {
                        $collegeValues[$collegeZoneColumns[$z]] = (string)$c['id'];
                    }
                }
            }
        }

        if (!empty($errors)) {
            Response::error('Draft validation failed.', 422, $errors, 'VALIDATION_ERROR');
        }

        return array_merge([
            'surname' => substr(trim((string)($input['surname'] ?? ($existingRow['surname'] ?? ''))), 0, 100),
            'first_name' => substr(trim((string)($input['first_name'] ?? ($existingRow['first_name'] ?? ''))), 0, 100),
            'middle_name' => ($mn = trim((string)($input['middle_name'] ?? ($existingRow['middle_name'] ?? '')))) !== '' ? substr($mn, 0, 100) : null,
            'gender' => $gender,
            'date_of_birth' => $dob,
            'nin_encrypted' => $ninEncrypted,
            'nin_last4' => $ninLast4,
            'nin_hash' => $ninHash,
            'state_of_origin' => substr(trim((string)($input['state_of_origin'] ?? ($existingRow['state_of_origin'] ?? ''))), 0, 100),
            'lga_of_origin' => substr(trim((string)($input['lga_of_origin'] ?? ($existingRow['lga_of_origin'] ?? ''))), 0, 100),
            'residence_state' => substr(trim((string)($input['residence_state'] ?? ($existingRow['residence_state'] ?? ''))), 0, 100),
            'residence_lga' => substr(trim((string)($input['residence_lga'] ?? ($existingRow['residence_lga'] ?? ''))), 0, 100),
            'primary_school_name' => substr(trim((string)($input['primary_school_name'] ?? ($existingRow['primary_school_name'] ?? ''))), 0, 255),
            'contact_address' => ($ca = trim((string)($input['contact_address'] ?? ($existingRow['contact_address'] ?? '')))) !== '' ? $ca : null,
            'guardian_name' => ($gn = trim((string)($input['guardian_name'] ?? ($existingRow['guardian_name'] ?? '')))) !== '' ? substr($gn, 0, 191) : null,
            'guardian_phone' => ($gp = trim((string)($input['guardian_phone'] ?? ($existingRow['guardian_phone'] ?? '')))) !== '' ? substr($gp, 0, 30) : null,
            'guardian_email' => $guardianEmail !== '' ? $guardianEmail : ($existingRow['guardian_email'] ?? null),
            'disability_status' => substr(trim((string)($input['disability_status'] ?? ($existingRow['disability_status'] ?? 'None'))) ?: 'None', 0, 80),
            'exam_country' => substr(trim((string)($input['exam_country'] ?? ($existingRow['exam_country'] ?? 'Nigeria'))) ?: 'Nigeria', 0, 100),
            'exam_state' => substr(trim((string)($input['exam_state'] ?? ($existingRow['exam_state'] ?? ''))), 0, 100),
            'exam_lga' => substr(trim((string)($input['exam_lga'] ?? ($existingRow['exam_lga'] ?? ''))), 0, 100),
            'exam_neighbourhood' => substr(trim((string)($input['exam_neighbourhood'] ?? ($existingRow['exam_neighbourhood'] ?? ''))), 0, 150),
            'exam_centre_id' => $examCentreId !== '' ? $examCentreId : ($existingRow['exam_centre_id'] ?? null),
            'passport_document_ref' => $passportRef !== '' ? $passportRef : null,
            'declaration_accepted' => filter_var($input['declaration_accepted'] ?? false, FILTER_VALIDATE_BOOLEAN) ? 1 : 0,
            'validation_status' => $passportRef !== '' ? 'valid' : 'needs_passport',
            'validation_errors_json' => json_encode([], JSON_UNESCAPED_SLASHES),
        ], $collegeValues);
    }

    private function formatBatchRow(array $row, bool $includeInternal = false): array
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

        if (!$includeInternal) {
            unset($row['total_portal_cost'], $row['total_internal_cost'], $row['admin_notes']);
            if (isset($row['routing_snapshot']) && is_array($row['routing_snapshot'])) {
                $row['routing_snapshot'] = NecoPaymentService::sanitizeRoutingSnapshot($row['routing_snapshot'], false);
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
            'SELECT s.id, s.service_key, s.name, s.description, s.selling_price,
                    s.fulfilment_mode, s.provider_id, s.sla_hours,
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

        [$indRoute] = $this->resolveManualNecoRoute('neco_ncee_individual');
        $activeSession = null;
        foreach ($sessions as $sess) {
            if (in_array((string)($sess['status'] ?? ''), ['open', 'late_open'], true)) {
                $activeSession = $sess;
                break;
            }
        }
        if (!$activeSession && !empty($sessions)) {
            $activeSession = $sessions[0];
        }
        $resolvedIndPrice = $activeSession
            ? $this->resolveIndividualPrice($indRoute, $activeSession)
            : round((float)($indRoute['selling_price'] ?? 0.0), 2);

        Response::success([
            'services' => $catalogRows,
            'sessions' => $sessions,
            'unity_colleges' => $colleges,
            'exam_centres' => $centres,
            'pricing' => [
                'service_key' => 'NECO_NCEE_REGISTRATION',
                'individual_price' => $resolvedIndPrice,
                'currency' => 'NGN',
                'sla_target_hours' => 24,
            ],
            'disclosures' => [
                'manual_processing' => true,
                'manual_notice' => 'HAMBAK TECH & SERVICES processes all NECO NCEE candidate registrations manually through the official NECO registration portal.',
                'timeline_notice' => 'Target processing time is within 24 hours after verification and payment confirmation, depending on candidate/passport verification and official NECO portal availability.',
            ],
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
     * POST /api/neco/passport/upload (and alias /api/neco/upload-passport)
     * Validates candidate passport photograph (< 1MB, JPG/JPEG/PNG, GD decode, >= 150x150)
     * and stores it safely outside DOCUMENT_ROOT via ResultDocumentService.
     */
    public function uploadPassport(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $file = $_FILES['file'] ?? ($_FILES['passport'] ?? null);
        if (!$file || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Response::error('Please attach a valid JPG or PNG passport photograph (under 1MB).', 422, ['passport' => 'Passport file is required.'], 'VALIDATION_ERROR');
        }

        $tmpPath = (string)($file['tmp_name'] ?? '');
        $imgInfo = ($tmpPath !== '' && is_file($tmpPath) && !is_link($tmpPath)) ? @getimagesize($tmpPath) : false;
        if (!is_array($imgInfo)) {
            Response::error('Uploaded file is not a valid JPG or PNG image.', 422, ['passport' => 'Invalid image header.'], 'VALIDATION_ERROR');
        }
        $w = (int)($imgInfo[0] ?? 0);
        $h = (int)($imgInfo[1] ?? 0);
        if (
            $w < self::NECO_MIN_PASSPORT_DIM || $h < self::NECO_MIN_PASSPORT_DIM
            || $w > self::NECO_MAX_PASSPORT_DIM || $h > self::NECO_MAX_PASSPORT_DIM
        ) {
            Response::error(
                sprintf(
                    'Passport photograph dimensions must be between %dx%d px and %dx%d px (received %dx%d px).',
                    self::NECO_MIN_PASSPORT_DIM,
                    self::NECO_MIN_PASSPORT_DIM,
                    self::NECO_MAX_PASSPORT_DIM,
                    self::NECO_MAX_PASSPORT_DIM,
                    $w,
                    $h
                ),
                422,
                ['passport' => 'Image dimensions out of bounds.'],
                'VALIDATION_ERROR'
            );
        }

        try {
            $stored = ResultDocumentService::storeUploadedDocument($this->db, $file, (string)$user['id'], [
                'document_type' => 'neco_passport',
                'application_domain' => null,
                'application_id' => null,
                'subdir' => 'neco_uploads',
                'prefix' => 'neco_pass',
                'file_url_prefix' => '/api/neco/passport/',
                'max_bytes' => self::NECO_MAX_PASSPORT_BYTES,
                'allowed_exts' => ['jpg', 'jpeg', 'png'],
            ]);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422, ['passport' => $e->getMessage()], 'VALIDATION_ERROR');
        } catch (Throwable $e) {
            Security::logPrivateError('NecoNceeController::uploadPassport', $e, ['user_id' => $user['id']]);
            Response::error('Failed to store passport photograph securely.', 500);
        }

        ResultDocumentService::recordDocumentAudit($this->db, $user, 'NECO_PASSPORT_UPLOADED', [
            'document_id' => $stored['id'],
            'sha256_hash' => $stored['sha256_hash'],
            'file_size' => $stored['file_size'],
            'width' => $w,
            'height' => $h,
        ], $request->getIp());

        Response::success([
            'passport' => [
                'id' => $stored['id'],
                'document_ref' => $stored['id'],
                'original_name' => $stored['original_name'],
                'mime_type' => $stored['mime_type'],
                'file_size' => $stored['file_size'],
                'width' => $w,
                'height' => $h,
                'sha256_hash' => $stored['sha256_hash'],
                'file_url' => $stored['file_url'],
            ],
        ], 'Passport photograph uploaded securely.', 201);
    }

    /**
     * GET /api/neco/passport/:id
     * Streams candidate passport photograph strictly to owner or authorized manual staff.
     */
    public function streamPassport(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $this->ensureNecoSchema();

        $docId = trim((string)$request->param('id', ''));
        if ($docId === '') {
            Response::error('Passport document ID is required.', 400);
        }

        $doc = $this->db->fetchOne(
            'SELECT * FROM uploaded_documents WHERE id = :id AND document_type = "neco_passport" LIMIT 1',
            ['id' => $docId]
        );
        if (!$doc) {
            Response::notFound('Passport photograph not found.');
        }

        $isOwner = (string)$doc['user_id'] === (string)$user['id'];
        if (!$isOwner) {
            $authorizedStaff = Auth::isAdmin($user) && (
                Auth::hasPermission($user, 'services')
                || Auth::isManualFulfilmentSupervisor($user)
                || Auth::hasPermission($user, 'manual_fulfilment.view')
            );
            if (!$authorizedStaff) {
                Response::forbidden('Access denied. You cannot access this passport photograph.');
            }
        }

        $resolved = ResultDocumentService::resolveStoredFilePath($doc);
        if ($resolved === null) {
            Response::notFound('Passport photograph file missing from private storage.');
        }

        ResultDocumentService::streamUploadedFile($doc, $resolved['path'], 'inline');
    }

    /**
     * POST /api/neco/applications/individual
     * Creates an independent individual NECO NCEE application (draft or confirmed unpaid submission, batch_id = NULL).
     * Does NOT deduct wallet or initiate payment in Phase 2.
     */
    public function createIndividualApplication(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $input = $request->getBody();
        $idempotencyKey = $this->sanitizeIdempotencyKey(
            (string)($request->header('X-Idempotency-Key') ?? ($input['idempotency_key'] ?? ''))
        );

        if ($idempotencyKey !== null) {
            $existingIdemp = $this->db->fetchOne(
                'SELECT * FROM neco_candidates WHERE user_id = :uid AND idempotency_key = :ik LIMIT 1',
                ['uid' => $userId, 'ik' => $idempotencyKey]
            );
            if ($existingIdemp) {
                Response::success([
                    'application' => $this->formatCandidateRow($existingIdemp),
                    'idempotent_replay' => true,
                ], 'NECO NCEE application retrieved from idempotent submission.', 200);
            }
        }

        $mode = strtolower(trim((string)($input['mode'] ?? (!empty($input['submit']) ? 'submit' : 'draft'))));
        if (!in_array($mode, ['draft', 'partial_draft', 'submit'], true)) {
            $mode = 'draft';
        }

        $session = $this->loadSessionOrFail((string)($input['session_id'] ?? ''), true);
        [$route, $routingMeta] = $this->resolveManualNecoRoute('neco_ncee_individual');

        if ($mode === 'submit') {
            $prepared = $this->validateAndPreparePhase2Submission($input, $session, $userId);
            $targetStatus = 'pending';
        } elseif ($mode === 'partial_draft') {
            $prepared = $this->validateAndPreparePartialDraft($input, (string)$session['id'], $userId);
            $targetStatus = 'draft';
        } else {
            $prepared = $this->validateAndPrepareCandidate($input, (string)$session['id']);
            $prepared['exam_neighbourhood'] = substr(trim((string)($input['exam_neighbourhood'] ?? '')), 0, 150);
            $prepared['residence_state'] = substr(trim((string)($input['residence_state'] ?? '')), 0, 100);
            $prepared['residence_lga'] = substr(trim((string)($input['residence_lga'] ?? '')), 0, 100);
            $prepared['declaration_accepted'] = 0;
            $targetStatus = 'draft';
        }

        $appRef = $this->sanitizeReference(
            isset($input['application_reference']) ? (string)$input['application_reference'] : null,
            'NCEE-IND',
            'neco_candidates',
            'application_reference'
        );

        $unitPrice = $this->resolveIndividualPrice($route, $session);
        $candidateId = Security::generateUuid();
        $nowStr = date('Y-m-d H:i:s');

        try {
            $this->db->withTransaction(function () use (
                $candidateId,
                $appRef,
                $idempotencyKey,
                $userId,
                $session,
                $route,
                $routingMeta,
                $prepared,
                $unitPrice,
                $targetStatus,
                $nowStr
            ): void {
                $this->db->execute(
                    'INSERT INTO neco_candidates (
                        id, application_reference, idempotency_key, batch_id, user_id, school_profile_id, session_id,
                        service_key, registration_type, `row_number`,
                        surname, first_name, middle_name, gender, date_of_birth,
                        nin_encrypted, nin_last4, nin_hash,
                        state_of_origin, lga_of_origin, residence_state, residence_lga,
                        primary_school_name, contact_address,
                        guardian_name, guardian_phone, guardian_email, disability_status,
                        exam_country, exam_state, exam_lga, exam_neighbourhood, exam_centre_id,
                        choice_nc_college_id, choice_ne_college_id, choice_nw_college_id,
                        choice_se_college_id, choice_ss_college_id, choice_sw_college_id,
                        passport_document_ref, declaration_accepted, declaration_accepted_at,
                        fulfilment_mode, provider_id, routing_snapshot,
                        validation_status, validation_errors, payment_status, unit_price, application_status, submitted_at
                    ) VALUES (
                        :id, :app_ref, :idemp_key, NULL, :user_id, NULL, :session_id,
                        :service_key, "individual", 1,
                        :surname, :first_name, :middle_name, :gender, :date_of_birth,
                        :nin_encrypted, :nin_last4, :nin_hash,
                        :state_of_origin, :lga_of_origin, :res_state, :res_lga,
                        :primary_school_name, :contact_address,
                        :guardian_name, :guardian_phone, :guardian_email, :disability_status,
                        :exam_country, :exam_state, :exam_lga, :exam_nb, :exam_centre_id,
                        :choice_nc, :choice_ne, :choice_nw,
                        :choice_se, :choice_ss, :choice_sw,
                        :passport_ref, :decl_acc, :decl_at,
                        "internal_manual", "hambak_manual", :routing_snapshot,
                        :validation_status, :validation_errors, "unpaid", :unit_price, :app_status, :submitted_at
                    )',
                    [
                        'id' => $candidateId,
                        'app_ref' => $appRef,
                        'idemp_key' => $idempotencyKey,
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
                        'res_state' => $prepared['residence_state'] ?? '',
                        'res_lga' => $prepared['residence_lga'] ?? '',
                        'primary_school_name' => $prepared['primary_school_name'] ?? '',
                        'contact_address' => $prepared['contact_address'] ?? null,
                        'guardian_name' => $prepared['guardian_name'],
                        'guardian_phone' => $prepared['guardian_phone'],
                        'guardian_email' => $prepared['guardian_email'],
                        'disability_status' => $prepared['disability_status'],
                        'exam_country' => $prepared['exam_country'],
                        'exam_state' => $prepared['exam_state'],
                        'exam_lga' => $prepared['exam_lga'],
                        'exam_nb' => $prepared['exam_neighbourhood'] ?? '',
                        'exam_centre_id' => $prepared['exam_centre_id'],
                        'choice_nc' => $prepared['choice_nc_college_id'],
                        'choice_ne' => $prepared['choice_ne_college_id'],
                        'choice_nw' => $prepared['choice_nw_college_id'],
                        'choice_se' => $prepared['choice_se_college_id'],
                        'choice_ss' => $prepared['choice_ss_college_id'],
                        'choice_sw' => $prepared['choice_sw_college_id'],
                        'passport_ref' => $prepared['passport_document_ref'],
                        'decl_acc' => !empty($prepared['declaration_accepted']) ? 1 : 0,
                        'decl_at' => !empty($prepared['declaration_accepted']) ? $nowStr : null,
                        'routing_snapshot' => $routingMeta['routing_snapshot_json'],
                        'validation_status' => $prepared['validation_status'],
                        'validation_errors' => $prepared['validation_errors_json'],
                        'unit_price' => $unitPrice,
                        'app_status' => $targetStatus,
                        'submitted_at' => $targetStatus === 'pending' ? $nowStr : null,
                    ]
                );

                if (!empty($prepared['passport_document_ref'])) {
                    $this->db->execute(
                        'UPDATE uploaded_documents
                         SET application_domain = "neco_ncee", application_id = :aid, linked_at = COALESCE(linked_at, NOW())
                         WHERE id = :did AND user_id = :uid',
                        ['aid' => $candidateId, 'did' => (string)$prepared['passport_document_ref'], 'uid' => $userId]
                    );
                }

                $this->appendStatusHistory(
                    null,
                    $candidateId,
                    $appRef,
                    null,
                    $targetStatus,
                    'customer',
                    $userId,
                    $targetStatus === 'pending'
                        ? 'Individual NECO NCEE application confirmed and awaiting payment (HAMBAK MANUAL).'
                        : 'Individual NECO NCEE draft application created (HAMBAK MANUAL).',
                    ['session_id' => $session['id'], 'fulfilment_mode' => 'internal_manual', 'payment_status' => 'unpaid'],
                    true
                );
            });
        } catch (PDOException $e) {
            if ((string)$e->getCode() === '23000') {
                if ($idempotencyKey !== null) {
                    $replay = $this->db->fetchOne(
                        'SELECT * FROM neco_candidates WHERE user_id = :uid AND idempotency_key = :ik LIMIT 1',
                        ['uid' => $userId, 'ik' => $idempotencyKey]
                    );
                    if ($replay) {
                        Response::success([
                            'application' => $this->formatCandidateRow($replay),
                            'idempotent_replay' => true,
                        ], 'NECO NCEE application retrieved from idempotent submission.', 200);
                    }
                }
                Response::error('Duplicate NECO application reference detected.', 409, null, 'DUPLICATE_REFERENCE');
            }
            Security::logPrivateError('NecoNceeController::createIndividualApplication', $e);
            Response::error('Failed to create individual NECO application.', 500);
        }

        FootprintService::record([
            'category' => 'service',
            'action' => $targetStatus === 'pending' ? 'NECO_INDIVIDUAL_SUBMITTED' : 'NECO_INDIVIDUAL_DRAFT_CREATED',
            'user' => $user,
            'service_type' => (string)$route['service_key'],
            'reference' => $appRef,
            'provider' => 'hambak_manual',
            'status' => 'pending',
            'metadata' => ['candidate_id' => $candidateId, 'session_id' => $session['id'], 'payment_status' => 'unpaid'],
            'ip_address' => $request->getIp(),
            'user_agent' => $request->getUserAgent(),
        ]);

        $saved = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :id LIMIT 1', ['id' => $candidateId]);
        if ($saved) {
            $candFullName = trim((string)($saved['surname'] ?? '') . ' ' . (string)($saved['first_name'] ?? '') . ' ' . (string)($saved['middle_name'] ?? ''));
            NecoNotificationService::notifyApplicationReceived(
                $this->db,
                $userId,
                $candidateId,
                $appRef,
                $candFullName !== '' ? $candFullName : 'Candidate',
                false,
                1
            );
        }

        Response::success(
            ['application' => $saved ? $this->formatCandidateRow($saved) : ['id' => $candidateId, 'application_reference' => $appRef]],
            $targetStatus === 'pending'
                ? 'Individual NECO NCEE registration saved and confirmed (awaiting payment).'
                : 'Individual NECO NCEE application draft saved.',
            201
        );
    }

    /**
     * PUT /api/neco/applications/:id
     * Updates an owned draft individual NECO NCEE application (save & continue).
     */
    public function updateIndividualApplication(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $idOrRef = trim((string)$request->param('id', ''));
        $existing = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE id = :id OR application_reference = :ref LIMIT 1',
            ['id' => $idOrRef, 'ref' => $idOrRef]
        );
        if (!$existing) {
            Response::notFound('NECO application not found.');
        }
        if ((string)$existing['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this NECO application.');
        }
        if ((string)$existing['registration_type'] !== 'individual') {
            Response::error('School batch candidates must be updated from the School Bulk Registration workspace.', 422);
        }
        if ((string)$existing['application_status'] !== 'draft') {
            Response::error('Only draft applications can be edited before submission.', 409, null, 'APPLICATION_ALREADY_SUBMITTED');
        }

        $input = $request->getBody();
        $sessionId = trim((string)($input['session_id'] ?? (string)$existing['session_id']));
        $session = $this->loadSessionOrFail($sessionId, true);
        [$route] = $this->resolveManualNecoRoute('neco_ncee_individual');
        $prepared = $this->validateAndPreparePartialDraft($input, (string)$session['id'], $userId, (string)$existing['id'], $existing);
        $unitPrice = $this->resolveIndividualPrice($route, $session);

        $this->db->withTransaction(function () use ($existing, $session, $prepared, $unitPrice, $userId): void {
            $this->db->execute(
                'UPDATE neco_candidates SET
                    session_id = :sid,
                    surname = :surname,
                    first_name = :first_name,
                    middle_name = :middle_name,
                    gender = :gender,
                    date_of_birth = :date_of_birth,
                    nin_encrypted = :nin_encrypted,
                    nin_last4 = :nin_last4,
                    nin_hash = :nin_hash,
                    state_of_origin = :state_of_origin,
                    lga_of_origin = :lga_of_origin,
                    residence_state = :res_state,
                    residence_lga = :res_lga,
                    primary_school_name = :primary_school_name,
                    contact_address = :contact_address,
                    guardian_name = :guardian_name,
                    guardian_phone = :guardian_phone,
                    guardian_email = :guardian_email,
                    disability_status = :disability_status,
                    exam_country = :exam_country,
                    exam_state = :exam_state,
                    exam_lga = :exam_lga,
                    exam_neighbourhood = :exam_nb,
                    exam_centre_id = :exam_centre_id,
                    choice_nc_college_id = :choice_nc,
                    choice_ne_college_id = :choice_ne,
                    choice_nw_college_id = :choice_nw,
                    choice_se_college_id = :choice_se,
                    choice_ss_college_id = :choice_ss,
                    choice_sw_college_id = :choice_sw,
                    passport_document_ref = :passport_ref,
                    validation_status = :validation_status,
                    unit_price = :unit_price
                 WHERE id = :id AND user_id = :uid AND application_status = "draft"',
                [
                    'sid' => (string)$session['id'],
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
                    'res_state' => $prepared['residence_state'],
                    'res_lga' => $prepared['residence_lga'],
                    'primary_school_name' => $prepared['primary_school_name'],
                    'contact_address' => $prepared['contact_address'],
                    'guardian_name' => $prepared['guardian_name'],
                    'guardian_phone' => $prepared['guardian_phone'],
                    'guardian_email' => $prepared['guardian_email'],
                    'disability_status' => $prepared['disability_status'],
                    'exam_country' => $prepared['exam_country'],
                    'exam_state' => $prepared['exam_state'],
                    'exam_lga' => $prepared['exam_lga'],
                    'exam_nb' => $prepared['exam_neighbourhood'],
                    'exam_centre_id' => $prepared['exam_centre_id'],
                    'choice_nc' => $prepared['choice_nc_college_id'],
                    'choice_ne' => $prepared['choice_ne_college_id'],
                    'choice_nw' => $prepared['choice_nw_college_id'],
                    'choice_se' => $prepared['choice_se_college_id'],
                    'choice_ss' => $prepared['choice_ss_college_id'],
                    'choice_sw' => $prepared['choice_sw_college_id'],
                    'passport_ref' => $prepared['passport_document_ref'],
                    'validation_status' => $prepared['validation_status'],
                    'unit_price' => $unitPrice,
                    'id' => (string)$existing['id'],
                    'uid' => $userId,
                ]
            );

            if (!empty($prepared['passport_document_ref'])) {
                $this->db->execute(
                    'UPDATE uploaded_documents
                     SET application_domain = "neco_ncee", application_id = :aid, linked_at = COALESCE(linked_at, NOW())
                     WHERE id = :did AND user_id = :uid',
                    ['aid' => (string)$existing['id'], 'did' => (string)$prepared['passport_document_ref'], 'uid' => $userId]
                );
            }
        });

        $updated = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :id LIMIT 1', ['id' => (string)$existing['id']]);
        Response::success([
            'application' => $updated ? $this->formatCandidateRow($updated) : null,
        ], 'NECO NCEE draft application updated.');
    }

    /**
     * POST /api/neco/applications/:id/submit
     * Validates all 5 registration sections and confirms an individual application (unpaid pending).
     */
    public function submitIndividualApplication(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $idOrRef = trim((string)$request->param('id', ''));
        $existing = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE id = :id OR application_reference = :ref LIMIT 1',
            ['id' => $idOrRef, 'ref' => $idOrRef]
        );
        if (!$existing) {
            Response::notFound('NECO application not found.');
        }
        if ((string)$existing['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this NECO application.');
        }
        if ((string)$existing['registration_type'] !== 'individual') {
            Response::error('Only individual applications can be submitted here.', 422);
        }

        $input = $request->getBody();
        $idempotencyKey = $this->sanitizeIdempotencyKey(
            (string)($request->header('X-Idempotency-Key') ?? ($input['idempotency_key'] ?? ''))
        );

        if ((string)$existing['application_status'] !== 'draft') {
            if ($idempotencyKey !== null && (string)($existing['idempotency_key'] ?? '') === $idempotencyKey) {
                Response::success([
                    'application' => $this->formatCandidateRow($existing),
                    'idempotent_replay' => true,
                ], 'NECO NCEE application retrieved from idempotent submission.');
            }
            Response::error('This application has already been submitted.', 409, null, 'APPLICATION_ALREADY_SUBMITTED');
        }

        // Merge stored draft fields with any overrides passed in request
        $merged = array_merge([
            'session_id' => $existing['session_id'],
            'surname' => $existing['surname'],
            'first_name' => $existing['first_name'],
            'middle_name' => $existing['middle_name'],
            'gender' => $existing['gender'],
            'date_of_birth' => $existing['date_of_birth'],
            'state_of_origin' => $existing['state_of_origin'],
            'lga_of_origin' => $existing['lga_of_origin'],
            'residence_state' => $existing['residence_state'] ?? '',
            'residence_lga' => $existing['residence_lga'] ?? '',
            'primary_school_name' => $existing['primary_school_name'] ?? '',
            'contact_address' => $existing['contact_address'] ?? '',
            'guardian_name' => $existing['guardian_name'],
            'guardian_phone' => $existing['guardian_phone'],
            'guardian_email' => $existing['guardian_email'],
            'disability_status' => $existing['disability_status'] ?? 'None',
            'exam_country' => $existing['exam_country'] ?? 'Nigeria',
            'exam_state' => $existing['exam_state'] ?? '',
            'exam_lga' => $existing['exam_lga'] ?? '',
            'exam_neighbourhood' => $existing['exam_neighbourhood'] ?? '',
            'exam_centre_id' => $existing['exam_centre_id'],
            'choice_nc_college_id' => $existing['choice_nc_college_id'],
            'choice_ne_college_id' => $existing['choice_ne_college_id'],
            'choice_nw_college_id' => $existing['choice_nw_college_id'],
            'choice_se_college_id' => $existing['choice_se_college_id'],
            'choice_ss_college_id' => $existing['choice_ss_college_id'],
            'choice_sw_college_id' => $existing['choice_sw_college_id'],
            'passport_document_ref' => $existing['passport_document_ref'],
        ], $input);

        $session = $this->loadSessionOrFail((string)($merged['session_id'] ?? ''), true);
        [$route, $routingMeta] = $this->resolveManualNecoRoute('neco_ncee_individual');
        $prepared = $this->validateAndPreparePhase2Submission($merged, $session, $userId, (string)$existing['id'], $existing);
        $unitPrice = $this->resolveIndividualPrice($route, $session);
        $nowStr = date('Y-m-d H:i:s');

        try {
            $this->db->withTransaction(function () use ($existing, $session, $prepared, $unitPrice, $routingMeta, $idempotencyKey, $nowStr, $userId): void {
                $locked = $this->db->fetchOne(
                    'SELECT id, application_status FROM neco_candidates WHERE id = :id FOR UPDATE',
                    ['id' => (string)$existing['id']]
                );
                if (!$locked || (string)$locked['application_status'] !== 'draft') {
                    throw new \RuntimeException('ALREADY_SUBMITTED');
                }

                $this->db->execute(
                    'UPDATE neco_candidates SET
                        session_id = :sid,
                        idempotency_key = COALESCE(:idemp_key, idempotency_key),
                        surname = :surname,
                        first_name = :first_name,
                        middle_name = :middle_name,
                        gender = :gender,
                        date_of_birth = :date_of_birth,
                        nin_encrypted = :nin_encrypted,
                        nin_last4 = :nin_last4,
                        nin_hash = :nin_hash,
                        state_of_origin = :state_of_origin,
                        lga_of_origin = :lga_of_origin,
                        residence_state = :res_state,
                        residence_lga = :res_lga,
                        primary_school_name = :primary_school_name,
                        contact_address = :contact_address,
                        guardian_name = :guardian_name,
                        guardian_phone = :guardian_phone,
                        guardian_email = :guardian_email,
                        disability_status = :disability_status,
                        exam_country = :exam_country,
                        exam_state = :exam_state,
                        exam_lga = :exam_lga,
                        exam_neighbourhood = :exam_nb,
                        exam_centre_id = :exam_centre_id,
                        choice_nc_college_id = :choice_nc,
                        choice_ne_college_id = :choice_ne,
                        choice_nw_college_id = :choice_nw,
                        choice_se_college_id = :choice_se,
                        choice_ss_college_id = :choice_ss,
                        choice_sw_college_id = :choice_sw,
                        passport_document_ref = :passport_ref,
                        declaration_accepted = 1,
                        declaration_accepted_at = :decl_at,
                        fulfilment_mode = "internal_manual",
                        provider_id = "hambak_manual",
                        routing_snapshot = :routing_snapshot,
                        validation_status = "valid",
                        payment_status = "unpaid",
                        unit_price = :unit_price,
                        application_status = "pending",
                        submitted_at = :submitted_at
                     WHERE id = :id AND user_id = :uid',
                    [
                        'sid' => (string)$session['id'],
                        'idemp_key' => $idempotencyKey,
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
                        'res_state' => $prepared['residence_state'],
                        'res_lga' => $prepared['residence_lga'],
                        'primary_school_name' => $prepared['primary_school_name'],
                        'contact_address' => $prepared['contact_address'],
                        'guardian_name' => $prepared['guardian_name'],
                        'guardian_phone' => $prepared['guardian_phone'],
                        'guardian_email' => $prepared['guardian_email'],
                        'disability_status' => $prepared['disability_status'],
                        'exam_country' => $prepared['exam_country'],
                        'exam_state' => $prepared['exam_state'],
                        'exam_lga' => $prepared['exam_lga'],
                        'exam_nb' => $prepared['exam_neighbourhood'],
                        'exam_centre_id' => $prepared['exam_centre_id'],
                        'choice_nc' => $prepared['choice_nc_college_id'],
                        'choice_ne' => $prepared['choice_ne_college_id'],
                        'choice_nw' => $prepared['choice_nw_college_id'],
                        'choice_se' => $prepared['choice_se_college_id'],
                        'choice_ss' => $prepared['choice_ss_college_id'],
                        'choice_sw' => $prepared['choice_sw_college_id'],
                        'passport_ref' => $prepared['passport_document_ref'],
                        'decl_at' => $nowStr,
                        'routing_snapshot' => $routingMeta['routing_snapshot_json'],
                        'unit_price' => $unitPrice,
                        'submitted_at' => $nowStr,
                        'id' => (string)$existing['id'],
                        'uid' => $userId,
                    ]
                );

                $this->db->execute(
                    'UPDATE uploaded_documents
                     SET application_domain = "neco_ncee", application_id = :aid, linked_at = COALESCE(linked_at, NOW())
                     WHERE id = :did AND user_id = :uid',
                    ['aid' => (string)$existing['id'], 'did' => (string)$prepared['passport_document_ref'], 'uid' => $userId]
                );

                $this->appendStatusHistory(
                    null,
                    (string)$existing['id'],
                    (string)$existing['application_reference'],
                    'draft',
                    'pending',
                    'customer',
                    $userId,
                    'Individual NECO NCEE draft confirmed and submitted (awaiting payment).',
                    ['session_id' => $session['id'], 'fulfilment_mode' => 'internal_manual', 'payment_status' => 'unpaid'],
                    true
                );
            });
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'ALREADY_SUBMITTED') {
                $latest = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :id LIMIT 1', ['id' => (string)$existing['id']]);
                if ($latest && $idempotencyKey !== null && (string)($latest['idempotency_key'] ?? '') === $idempotencyKey) {
                    Response::success([
                        'application' => $this->formatCandidateRow($latest),
                        'idempotent_replay' => true,
                    ], 'NECO NCEE application retrieved from idempotent submission.');
                }
                Response::error('This application has already been submitted.', 409, null, 'APPLICATION_ALREADY_SUBMITTED');
            }
            throw $e;
        }

        FootprintService::record([
            'category' => 'service',
            'action' => 'NECO_INDIVIDUAL_SUBMITTED',
            'user' => $user,
            'service_type' => (string)$route['service_key'],
            'reference' => (string)$existing['application_reference'],
            'provider' => 'hambak_manual',
            'status' => 'pending',
            'metadata' => ['candidate_id' => $existing['id'], 'session_id' => $session['id'], 'payment_status' => 'unpaid'],
            'ip_address' => $request->getIp(),
            'user_agent' => $request->getUserAgent(),
        ]);

        $saved = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :id LIMIT 1', ['id' => (string)$existing['id']]);
        Response::success([
            'application' => $saved ? $this->formatCandidateRow($saved) : null,
        ], 'Individual NECO NCEE registration confirmed and saved (awaiting payment).');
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
            'SELECT c.*, s.session_code, s.title AS session_title, s.exam_year,
                    ec.centre_name, ec.centre_code, ec.state AS centre_state, ec.lga AS centre_lga
             FROM neco_candidates c
             LEFT JOIN neco_exam_sessions s ON s.id = c.session_id
             LEFT JOIN neco_exam_centres ec ON ec.id = c.exam_centre_id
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
            'SELECT c.*, s.session_code, s.title AS session_title, s.exam_year,
                    ec.centre_name, ec.centre_code, ec.state AS centre_state, ec.lga AS centre_lga
             FROM neco_candidates c
             LEFT JOIN neco_exam_sessions s ON s.id = c.session_id
             LEFT JOIN neco_exam_centres ec ON ec.id = c.exam_centre_id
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

        $choiceIds = array_values(array_filter([
            $row['choice_nc_college_id'] ?? null,
            $row['choice_ne_college_id'] ?? null,
            $row['choice_nw_college_id'] ?? null,
            $row['choice_se_college_id'] ?? null,
            $row['choice_ss_college_id'] ?? null,
            $row['choice_sw_college_id'] ?? null,
        ]));
        $choiceDetails = [];
        if (!empty($choiceIds)) {
            $ph = implode(',', array_fill(0, count($choiceIds), '?'));
            $colRows = $this->db->fetchAll(
                "SELECT id, college_code, name, geopolitical_zone, state FROM neco_unity_colleges WHERE id IN ({$ph})",
                $choiceIds
            );
            foreach ($colRows as $cr) {
                $choiceDetails[(string)$cr['geopolitical_zone']] = $cr;
            }
        }

        $history = $this->db->fetchAll(
            'SELECT id, previous_status, new_status, actor_type, remarks, metadata, created_at
             FROM neco_status_history
             WHERE candidate_id = :cid AND is_customer_visible = 1
             ORDER BY created_at ASC',
            ['cid' => (string)$row['id']]
        );

        $formattedApp = $this->formatCandidateRow($row);
        $formattedApp['choice_details'] = $choiceDetails;

        Response::success([
            'application' => $formattedApp,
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
            if (count($input['candidates']) > self::NECO_MAX_BATCH_CANDIDATES) {
                Response::error('A single batch can contain at most ' . self::NECO_MAX_BATCH_CANDIDATES . ' candidates.', 422, null, 'BATCH_LIMIT_EXCEEDED');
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

                $bulkRefs = $this->generateUniqueCandidateReferences(count($initialCandidates), 'NCEE-CAND');
                $bulkRows = [];
                foreach ($initialCandidates as $idx => $cand) {
                    $bulkRows[] = [
                        'id' => Security::generateUuid(),
                        'app_ref' => $bulkRefs[$idx],
                        'row_number' => $idx + 1,
                        'prepared' => $cand,
                    ];
                }
                $this->insertBatchCandidatesBulk(
                    $batchId,
                    $userId,
                    (string)$schoolProfile['id'],
                    (string)$session['id'],
                    (string)$route['service_key'],
                    $bulkRows,
                    (string)$routingMeta['routing_snapshot_json'],
                    $unitPrice
                );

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
            'SELECT * FROM neco_candidates WHERE batch_id = :bid ORDER BY `row_number` ASC, created_at ASC',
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
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY `row_number` ASC, created_at ASC',
            ['bid' => (string)$batch['id'], 'uid' => (string)$user['id']]
        );

        $history = $this->db->fetchAll(
            'SELECT id, candidate_id, application_reference, previous_status, new_status, actor_type, remarks, metadata, created_at
             FROM neco_status_history
             WHERE batch_id = :bid AND is_customer_visible = 1
             ORDER BY created_at ASC',
            ['bid' => (string)$batch['id']]
        );

        $batch = $this->db->fetchOne('SELECT * FROM neco_registration_batches WHERE id = :id LIMIT 1', ['id' => (string)$batch['id']]);
        $candidates = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY `row_number` ASC, created_at ASC',
            ['bid' => (string)$batch['id'], 'uid' => (string)$user['id']]
        );
        $kpi = $this->computeBatchKpis((string)$batch['id'], $candidates, $batch);

        $history = $this->db->fetchAll(
            'SELECT id, candidate_id, application_reference, previous_status, new_status, actor_type, remarks, metadata, created_at
             FROM neco_status_history
             WHERE batch_id = :bid AND is_customer_visible = 1
             ORDER BY created_at ASC',
            ['bid' => (string)$batch['id']]
        );

        Response::success([
            'batch' => $this->formatBatchRow($batch),
            'kpi' => $kpi,
            'candidates' => array_map(fn(array $r) => $this->formatCandidateRow($r), $candidates),
            'status_history' => $history,
        ], 'NECO batch details retrieved.');
    }

    /**
     * PUT /api/neco/batches/:id
     * Updates batch title or target exam session on an owned draft batch.
     */
    public function updateBatch(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        if ((string)$batch['status'] !== 'draft') {
            Response::error('Only draft batches can be updated.', 409, ['status' => $batch['status']], 'BATCH_LOCKED');
        }

        $input = $request->getBody();
        $batchTitle = trim((string)($input['batch_title'] ?? (string)($batch['batch_title'] ?? '')));
        if ($batchTitle === '') {
            Response::error('batch_title cannot be empty.', 422, ['batch_title' => 'Batch title is required.'], 'VALIDATION_ERROR');
        }
        if (NecoValidationService::hasSpreadsheetFormulaPrefix($batchTitle)) {
            Response::error('Invalid characters in batch_title.', 422, ['batch_title' => 'Disallowed prefix character.'], 'VALIDATION_ERROR');
        }
        $batchTitle = mb_substr($batchTitle, 0, 191);

        $this->db->execute(
            'UPDATE neco_registration_batches SET batch_title = :title WHERE id = :id AND user_id = :uid AND status = "draft"',
            ['title' => $batchTitle, 'id' => (string)$batch['id'], 'uid' => $userId]
        );

        $updated = $this->loadOwnedBatchOrFail((string)$batch['id'], $userId);
        Response::success(['batch' => $this->formatBatchRow($updated)], 'Draft batch updated.');
    }

    /**
     * DELETE /api/neco/batches/:id
     * Deletes an owned draft batch that has zero paid candidates.
     */
    public function deleteBatch(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        if ((string)$batch['status'] !== 'draft') {
            Response::error('Submitted or non-draft batches cannot be deleted.', 409, null, 'BATCH_LOCKED');
        }

        $paidRow = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM neco_candidates WHERE batch_id = :bid AND payment_status = "paid"',
            ['bid' => (string)$batch['id']]
        );
        if ((int)($paidRow['cnt'] ?? 0) > 0) {
            Response::error('Cannot delete a batch containing paid candidates.', 409, null, 'BATCH_LOCKED');
        }

        $batchId = (string)$batch['id'];
        $this->db->withTransaction(function () use ($batchId, $userId): void {
            $candRows = $this->db->fetchAll(
                'SELECT id FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid',
                ['bid' => $batchId, 'uid' => $userId]
            );
            $candIds = array_map(fn($r) => (string)$r['id'], $candRows);
            if (!empty($candIds)) {
                $ph = implode(',', array_fill(0, count($candIds), '?'));
                $params = array_merge($candIds, [$userId]);
                $this->db->execute(
                    "UPDATE uploaded_documents SET application_domain = NULL, application_id = NULL, linked_at = NULL WHERE application_id IN ({$ph}) AND user_id = ?",
                    $params
                );
            }
            $this->db->execute(
                'UPDATE uploaded_documents SET application_domain = NULL, application_id = NULL, linked_at = NULL WHERE application_domain = "neco_batch_pool" AND application_id = :bid AND user_id = :uid',
                ['bid' => $batchId, 'uid' => $userId]
            );
            $this->db->execute('DELETE FROM neco_status_history WHERE batch_id = :bid', ['bid' => $batchId]);
            $this->db->execute('DELETE FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid', ['bid' => $batchId, 'uid' => $userId]);
            $this->db->execute('DELETE FROM neco_registration_batches WHERE id = :bid AND user_id = :uid', ['bid' => $batchId, 'uid' => $userId]);
        });

        Response::success(['deleted_batch_id' => $batchId], 'Draft batch deleted.');
    }

    /**
     * POST /api/neco/batches/:id/candidates
     * Adds one or multiple independent candidate rows to an owned draft batch (up to 500 candidates total).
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
        $strictNeco = !empty($input['strict_validation']);
        $rawList = [];
        if (isset($input['candidates'])) {
            if (!is_array($input['candidates']) || empty($input['candidates'])) {
                Response::error('candidates must be a non-empty array.', 422, ['candidates' => 'Non-empty array required.'], 'VALIDATION_ERROR');
            }
            $rawList = array_values($input['candidates']);
        } else {
            $rawList = [$input];
        }

        if (count($rawList) > self::NECO_MAX_BATCH_CANDIDATES) {
            Response::error(
                'Maximum ' . self::NECO_MAX_BATCH_CANDIDATES . ' candidates can be added per request.',
                422,
                null,
                'BATCH_LIMIT_EXCEEDED'
            );
        }

        $existingCountRow = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM neco_candidates WHERE batch_id = :bid',
            ['bid' => (string)$batch['id']]
        );
        $existingCount = (int)($existingCountRow['cnt'] ?? 0);
        if (($existingCount + count($rawList)) > self::NECO_MAX_BATCH_CANDIDATES) {
            Response::error(
                sprintf(
                    'Batch candidate limit (%d) would be exceeded (current: %d, incoming: %d). Split remaining rows into another cohort batch.',
                    self::NECO_MAX_BATCH_CANDIDATES,
                    $existingCount,
                    count($rawList)
                ),
                422,
                null,
                'BATCH_LIMIT_EXCEEDED'
            );
        }

        $schoolProfile = !empty($batch['school_profile_id'])
            ? $this->db->fetchOne('SELECT * FROM school_profiles WHERE id = :id LIMIT 1', ['id' => (string)$batch['school_profile_id']])
            : null;
        $defaults = $schoolProfile ? [
            'primary_school_name' => (string)($schoolProfile['school_name'] ?? ''),
            'exam_country' => (string)($schoolProfile['country'] ?? 'Nigeria'),
            'exam_state' => (string)($schoolProfile['state'] ?? ''),
            'exam_lga' => (string)($schoolProfile['lga'] ?? ''),
            'contact_address' => (string)($schoolProfile['address'] ?? ''),
        ] : [];

        $preparedList = [];
        $seenRequestedRefs = [];

        if ($strictNeco) {
            $valContext = $this->validationService->buildSessionValidationContext($session, (string)$batch['id'], $defaults);
            $seenBatchNins = [];
            foreach ($rawList as $idx => $candRaw) {
                if (!is_array($candRaw)) {
                    Response::error("Candidate at index {$idx} must be an object.", 422, null, 'VALIDATION_ERROR');
                }
                $evaluated = $this->validationService->validateBulkCandidate($candRaw, $valContext, $seenBatchNins);
                if (!empty($evaluated['errors_map'])) {
                    Response::error(
                        'Candidate validation failed. Please review highlighted fields.',
                        422,
                        $evaluated['errors_map'],
                        'VALIDATION_ERROR'
                    );
                }
                $requestedRef = isset($candRaw['application_reference']) ? trim((string)$candRaw['application_reference']) : '';
                if ($requestedRef !== '') {
                    $upperRef = strtoupper($requestedRef);
                    if (isset($seenRequestedRefs[$upperRef])) {
                        Response::error("Duplicate application_reference '{$upperRef}' in request.", 409, null, 'DUPLICATE_REFERENCE');
                    }
                    $seenRequestedRefs[$upperRef] = true;
                }
                $evaluated['_resolved_ref'] = $this->sanitizeReference(
                    $requestedRef !== '' ? $requestedRef : null,
                    'NCEE-CAND',
                    'neco_candidates',
                    'application_reference'
                );
                $seenRequestedRefs[$evaluated['_resolved_ref']] = true;
                $preparedList[] = $evaluated;
            }
        } else {
            foreach ($rawList as $idx => $candRaw) {
                if (!is_array($candRaw)) {
                    Response::error("Candidate at index {$idx} must be an object.", 422, null, 'VALIDATION_ERROR');
                }
                $prepared = $this->validateAndPrepareCandidate($candRaw, (string)$session['id'], $idx);
                $prepared['serial_no'] = isset($candRaw['serial_no']) && trim((string)$candRaw['serial_no']) !== ''
                    ? mb_substr(trim((string)$candRaw['serial_no']), 0, 40)
                    : null;
                $prepared['residence_state'] = mb_substr(NecoValidationService::normalizeNigeriaState((string)($candRaw['residence_state'] ?? '')), 0, 100);
                $prepared['residence_lga'] = mb_substr(trim((string)($candRaw['residence_lga'] ?? '')), 0, 100);
                $prepared['exam_neighbourhood'] = mb_substr(trim((string)($candRaw['exam_neighbourhood'] ?? '')), 0, 150);
                $prepared['passport_filename'] = isset($candRaw['passport_filename']) && trim((string)$candRaw['passport_filename']) !== ''
                    ? mb_substr(basename(str_replace('\\', '/', trim((string)$candRaw['passport_filename']))), 0, 255)
                    : null;
                $prepared['passport_sha256'] = null;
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
        }

        // Verify ownership for any explicitly supplied passport_document_ref
        foreach ($preparedList as &$pItem) {
            if (!empty($pItem['passport_document_ref'])) {
                $doc = $this->verifyOwnedPassportDocument($userId, (string)$pItem['passport_document_ref']);
                $pItem['passport_sha256'] = $doc['sha256_hash'] ?? null;
                if (empty($pItem['passport_filename']) && !empty($doc['original_name'])) {
                    $pItem['passport_filename'] = mb_substr((string)$doc['original_name'], 0, 255);
                }
            }
        }
        unset($pItem);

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
                    'SELECT COALESCE(MAX(`row_number`), 0) AS max_row FROM neco_candidates WHERE batch_id = :bid',
                    ['bid' => (string)$batch['id']]
                );
                $nextRow = (int)($maxRowRes['max_row'] ?? 0);

                $bulkRows = [];
                foreach ($preparedList as $cand) {
                    $nextRow++;
                    $candId = Security::generateUuid();
                    $appRef = (string)$cand['_resolved_ref'];
                    $bulkRows[] = [
                        'id' => $candId,
                        'app_ref' => $appRef,
                        'row_number' => $nextRow,
                        'prepared' => $cand,
                    ];
                    $createdIds[] = $candId;
                }
                $this->insertBatchCandidatesBulk(
                    (string)$batch['id'],
                    $userId,
                    $locked['school_profile_id'] ? (string)$locked['school_profile_id'] : null,
                    (string)$session['id'],
                    (string)$route['service_key'],
                    $bulkRows,
                    (string)$routingMeta['routing_snapshot_json'],
                    $unitPrice
                );
                foreach ($bulkRows as $bRow) {
                    if (!empty($bRow['prepared']['passport_document_ref'])) {
                        $this->db->execute(
                            'UPDATE uploaded_documents
                             SET application_domain = "neco_ncee", application_id = :aid, linked_at = COALESCE(linked_at, NOW())
                             WHERE id = :did AND user_id = :uid',
                            ['aid' => $bRow['id'], 'did' => (string)$bRow['prepared']['passport_document_ref'], 'uid' => $userId]
                        );
                    }
                }

                $this->recomputeBatchFinancialTotals((string)$batch['id'], $unitPrice, $unitInternalCost);

                $countRow = $this->db->fetchOne(
                    'SELECT COUNT(*) AS cnt FROM neco_candidates WHERE batch_id = :bid',
                    ['bid' => (string)$batch['id']]
                );
                $totalCount = (int)($countRow['cnt'] ?? 0);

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
            ? $this->db->fetchAll("SELECT * FROM neco_candidates WHERE id IN ({$placeholders}) ORDER BY `row_number` ASC", $createdIds)
            : [];
        $kpi = $this->computeBatchKpis((string)$batch['id']);

        Response::success([
            'batch' => $updatedBatch ? $this->formatBatchRow($updatedBatch) : null,
            'kpi' => $kpi,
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
             ORDER BY `row_number` ASC, created_at ASC',
            ['bid' => (string)$batch['id'], 'uid' => (string)$user['id']]
        );
        $kpi = $this->computeBatchKpis((string)$batch['id'], $rows, $batch);

        Response::success([
            'batch_id' => (string)$batch['id'],
            'batch_reference' => (string)$batch['batch_reference'],
            'kpi' => $kpi,
            'candidates' => array_map(fn(array $r) => $this->formatCandidateRow($r), $rows),
            'total' => count($rows),
        ], 'Batch candidates retrieved.');
    }

    /**
     * PUT /api/neco/batches/:id/candidates/:candidateId
     * Inline edit of a candidate row inside an owned draft batch (full NECO validation re-evaluated).
     */
    public function updateBatchCandidate(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        if ((string)$batch['status'] !== 'draft') {
            Response::error('Candidates can only be modified while the batch is in draft status.', 409, null, 'BATCH_LOCKED');
        }

        $candId = trim((string)$request->param('candidateId', ''));
        $existing = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE (id = :cid OR application_reference = :cref) AND batch_id = :bid LIMIT 1',
            ['cid' => $candId, 'cref' => $candId, 'bid' => (string)$batch['id']]
        );
        if (!$existing) {
            Response::notFound('Batch candidate record not found.');
        }
        if ((string)$existing['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this candidate record.');
        }
        if ((string)$existing['payment_status'] !== 'unpaid' || (string)$existing['application_status'] !== 'draft') {
            Response::error('Paid or submitted candidate rows cannot be edited here.', 409, null, 'CANDIDATE_LOCKED');
        }

        $session = $this->loadSessionOrFail((string)$batch['session_id'], true);
        [$route] = $this->resolveManualNecoRoute('neco_ncee_bulk');
        $input = $request->getBody();

        $merged = array_merge($existing, $input);
        $valContext = $this->validationService->buildSessionValidationContext($session, (string)$batch['id']);
        $seenBatchNins = [];
        $evaluated = $this->validationService->validateBulkCandidate(
            $merged,
            $valContext,
            $seenBatchNins,
            (string)$existing['id'],
            $existing
        );

        $passportRef = $evaluated['passport_document_ref'];
        $passportSha = $evaluated['passport_sha256'];
        if (!empty($passportRef) && $passportRef !== ($existing['passport_document_ref'] ?? '')) {
            $doc = $this->verifyOwnedPassportDocument($userId, (string)$passportRef, (string)$existing['id']);
            $passportSha = $doc['sha256_hash'] ?? null;
        }

        $rejectInvalid = !empty($input['reject_on_error']);
        if ($rejectInvalid && !empty($evaluated['errors_map'])) {
            Response::error('Candidate validation failed.', 422, $evaluated['errors_map'], 'VALIDATION_ERROR');
        }

        $unitPrice = $session['bulk_selling_price_per_candidate'] !== null
            ? round((float)$session['bulk_selling_price_per_candidate'], 2)
            : round((float)($route['selling_price'] ?? 0.0), 2);
        $unitInternalCost = (float)($session['internal_fulfilment_cost_per_candidate'] ?? $route['internal_fulfilment_cost'] ?? 0.0);

        $this->db->withTransaction(function () use ($existing, $batch, $userId, $evaluated, $passportRef, $passportSha, $unitPrice, $unitInternalCost): void {
            $this->db->execute(
                'UPDATE neco_candidates SET
                    serial_no = :serial_no,
                    surname = :surname,
                    first_name = :first_name,
                    middle_name = :middle_name,
                    gender = :gender,
                    date_of_birth = :date_of_birth,
                    nin_encrypted = :nin_encrypted,
                    nin_last4 = :nin_last4,
                    nin_hash = :nin_hash,
                    state_of_origin = :state_of_origin,
                    lga_of_origin = :lga_of_origin,
                    residence_state = :res_state,
                    residence_lga = :res_lga,
                    primary_school_name = :primary_school_name,
                    contact_address = :contact_address,
                    guardian_name = :guardian_name,
                    guardian_phone = :guardian_phone,
                    guardian_email = :guardian_email,
                    disability_status = :disability_status,
                    exam_country = :exam_country,
                    exam_state = :exam_state,
                    exam_lga = :exam_lga,
                    exam_neighbourhood = :exam_nb,
                    exam_centre_id = :exam_centre_id,
                    choice_nc_college_id = :choice_nc,
                    choice_ne_college_id = :choice_ne,
                    choice_nw_college_id = :choice_nw,
                    choice_se_college_id = :choice_se,
                    choice_ss_college_id = :choice_ss,
                    choice_sw_college_id = :choice_sw,
                    passport_document_ref = :passport_ref,
                    passport_filename = :passport_filename,
                    passport_sha256 = :passport_sha256,
                    validation_status = :validation_status,
                    validation_errors = :validation_errors,
                    unit_price = :unit_price
                 WHERE id = :id AND batch_id = :bid AND user_id = :uid AND payment_status = "unpaid"',
                [
                    'serial_no' => $evaluated['serial_no'],
                    'surname' => $evaluated['surname'],
                    'first_name' => $evaluated['first_name'],
                    'middle_name' => $evaluated['middle_name'],
                    'gender' => $evaluated['gender'],
                    'date_of_birth' => $evaluated['date_of_birth'],
                    'nin_encrypted' => $evaluated['nin_encrypted'],
                    'nin_last4' => $evaluated['nin_last4'],
                    'nin_hash' => $evaluated['nin_hash'],
                    'state_of_origin' => $evaluated['state_of_origin'],
                    'lga_of_origin' => $evaluated['lga_of_origin'],
                    'res_state' => $evaluated['residence_state'],
                    'res_lga' => $evaluated['residence_lga'],
                    'primary_school_name' => $evaluated['primary_school_name'],
                    'contact_address' => $evaluated['contact_address'],
                    'guardian_name' => $evaluated['guardian_name'],
                    'guardian_phone' => $evaluated['guardian_phone'],
                    'guardian_email' => $evaluated['guardian_email'],
                    'disability_status' => $evaluated['disability_status'],
                    'exam_country' => $evaluated['exam_country'],
                    'exam_state' => $evaluated['exam_state'],
                    'exam_lga' => $evaluated['exam_lga'],
                    'exam_nb' => $evaluated['exam_neighbourhood'],
                    'exam_centre_id' => $evaluated['exam_centre_id'],
                    'choice_nc' => $evaluated['choice_nc_college_id'],
                    'choice_ne' => $evaluated['choice_ne_college_id'],
                    'choice_nw' => $evaluated['choice_nw_college_id'],
                    'choice_se' => $evaluated['choice_se_college_id'],
                    'choice_ss' => $evaluated['choice_ss_college_id'],
                    'choice_sw' => $evaluated['choice_sw_college_id'],
                    'passport_ref' => $passportRef,
                    'passport_filename' => $evaluated['passport_filename'],
                    'passport_sha256' => $passportSha,
                    'validation_status' => $evaluated['validation_status'],
                    'validation_errors' => $evaluated['validation_errors_json'],
                    'unit_price' => $unitPrice,
                    'id' => (string)$existing['id'],
                    'bid' => (string)$batch['id'],
                    'uid' => $userId,
                ]
            );

            if (!empty($passportRef) && $passportRef !== ($existing['passport_document_ref'] ?? '')) {
                if (!empty($existing['passport_document_ref'])) {
                    $this->db->execute(
                        'UPDATE uploaded_documents SET application_domain = "neco_batch_pool", application_id = :bid WHERE id = :old_did AND user_id = :uid',
                        ['bid' => (string)$batch['id'], 'old_did' => (string)$existing['passport_document_ref'], 'uid' => $userId]
                    );
                }
                $this->db->execute(
                    'UPDATE uploaded_documents SET application_domain = "neco_ncee", application_id = :cid, linked_at = COALESCE(linked_at, NOW()) WHERE id = :did AND user_id = :uid',
                    ['cid' => (string)$existing['id'], 'did' => (string)$passportRef, 'uid' => $userId]
                );
            }

            $this->recomputeBatchFinancialTotals((string)$batch['id'], $unitPrice, $unitInternalCost);
        });

        $updated = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :id LIMIT 1', ['id' => (string)$existing['id']]);
        $updatedBatch = $this->loadOwnedBatchOrFail((string)$batch['id'], $userId);
        $kpi = $this->computeBatchKpis((string)$batch['id']);

        Response::success([
            'candidate' => $updated ? $this->formatCandidateRow($updated) : null,
            'batch' => $this->formatBatchRow($updatedBatch),
            'kpi' => $kpi,
        ], 'Candidate record updated.');
    }

    /**
     * DELETE /api/neco/batches/:id/candidates/:candidateId
     * Deletes an unpaid draft candidate row inside an owned draft batch and recomputes totals.
     */
    public function deleteBatchCandidate(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        if ((string)$batch['status'] !== 'draft') {
            Response::error('Candidates can only be removed while batch status is draft.', 409, null, 'BATCH_LOCKED');
        }

        $candId = trim((string)$request->param('candidateId', ''));
        $existing = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE (id = :cid OR application_reference = :cref) AND batch_id = :bid LIMIT 1',
            ['cid' => $candId, 'cref' => $candId, 'bid' => (string)$batch['id']]
        );
        if (!$existing) {
            Response::notFound('Candidate record not found in this batch.');
        }
        if ((string)$existing['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this candidate record.');
        }
        if ((string)$existing['payment_status'] !== 'unpaid' || (string)$existing['application_status'] !== 'draft') {
            Response::error('Paid or submitted candidate rows cannot be deleted.', 409, null, 'CANDIDATE_LOCKED');
        }

        $session = $this->loadSessionOrFail((string)$batch['session_id'], false);
        [$route] = $this->resolveManualNecoRoute('neco_ncee_bulk');
        $unitPrice = $session['bulk_selling_price_per_candidate'] !== null
            ? round((float)$session['bulk_selling_price_per_candidate'], 2)
            : round((float)($route['selling_price'] ?? 0.0), 2);
        $unitInternalCost = (float)($session['internal_fulfilment_cost_per_candidate'] ?? $route['internal_fulfilment_cost'] ?? 0.0);

        $targetCandId = (string)$existing['id'];
        $this->db->withTransaction(function () use ($targetCandId, $existing, $batch, $userId, $unitPrice, $unitInternalCost): void {
            if (!empty($existing['passport_document_ref'])) {
                $this->db->execute(
                    'UPDATE uploaded_documents
                     SET application_domain = "neco_batch_pool", application_id = :bid
                     WHERE id = :did AND user_id = :uid AND application_id = :cid',
                    [
                        'bid' => (string)$batch['id'],
                        'did' => (string)$existing['passport_document_ref'],
                        'uid' => $userId,
                        'cid' => $targetCandId,
                    ]
                );
            }
            $this->db->execute('DELETE FROM neco_status_history WHERE candidate_id = :cid', ['cid' => $targetCandId]);
            $this->db->execute('DELETE FROM neco_candidates WHERE id = :cid AND batch_id = :bid AND user_id = :uid', ['cid' => $targetCandId, 'bid' => (string)$batch['id'], 'uid' => $userId]);
            $this->recomputeBatchFinancialTotals((string)$batch['id'], $unitPrice, $unitInternalCost);
        });

        $updatedBatch = $this->loadOwnedBatchOrFail((string)$batch['id'], $userId);
        $kpi = $this->computeBatchKpis((string)$batch['id']);

        Response::success([
            'deleted_candidate_id' => $targetCandId,
            'batch' => $this->formatBatchRow($updatedBatch),
            'kpi' => $kpi,
        ], 'Candidate removed from draft batch.');
    }

    /**
     * GET /api/neco/template
     * Streams official .xlsx or .csv bulk candidate import template (no paid/external deps).
     */
    public function downloadTemplate(Request $request): void
    {
        Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $format = strtolower(trim((string)$request->query('format', 'xlsx')));
        if (!in_array($format, ['xlsx', 'csv'], true)) {
            Response::error('Invalid template format. Supported formats: xlsx, csv.', 422, ['format' => 'Use xlsx or csv.'], 'VALIDATION_ERROR');
        }

        if ($format === 'csv') {
            $csv = $this->excelParser->buildTemplateCsv();
            while (ob_get_level() > 0) {
                ob_end_clean();
            }
            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="neco_ncee_bulk_template.csv"');
            header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
            header('X-Content-Type-Options: nosniff');
            header('Content-Length: ' . strlen($csv));
            echo $csv;
            exit;
        }

        $sessionId = trim((string)$request->query('session_id', ''));
        $session = null;
        if ($sessionId !== '') {
            $session = $this->loadSessionOrFail($sessionId, false);
        } else {
            $session = $this->db->fetchOne(
                'SELECT * FROM neco_exam_sessions WHERE status IN ("open", "late_open") ORDER BY exam_year DESC, created_at DESC LIMIT 1'
            );
            if (!$session) {
                $session = $this->db->fetchOne(
                    'SELECT * FROM neco_exam_sessions WHERE status <> "archived" ORDER BY exam_year DESC, created_at DESC LIMIT 1'
                );
            }
            $session = $session ?: ['id' => '', 'session_code' => 'UNCONFIGURED', 'title' => 'NECO NCEE Session', 'age_cutoff_date' => ''];
        }

        $centres = !empty($session['id'])
            ? $this->db->fetchAll(
                'SELECT centre_code, centre_name, state, lga, portal_status, is_active
                 FROM neco_exam_centres WHERE session_id = :sid ORDER BY state ASC, centre_name ASC',
                ['sid' => (string)$session['id']]
            )
            : [];
        $colleges = $this->db->fetchAll(
            'SELECT id, college_code, name, geopolitical_zone, state, gender_policy, is_active
             FROM neco_unity_colleges ORDER BY geopolitical_zone ASC, name ASC'
        );

        try {
            $xlsxBinary = $this->excelParser->buildTemplateXlsx($session, $centres, $colleges);
        } catch (Throwable $e) {
            Security::logPrivateError('NecoNceeController::downloadTemplate', $e);
            Response::error('Unable to build Excel template right now. Please try CSV format.', 500);
        }

        while (ob_get_level() > 0) {
            ob_end_clean();
        }
        header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        header('Content-Disposition: attachment; filename="neco_ncee_bulk_template.xlsx"');
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        header('X-Content-Type-Options: nosniff');
        header('Content-Length: ' . strlen($xlsxBinary));
        echo $xlsxBinary;
        exit;
    }

    /**
     * POST /api/neco/batches/:id/import-excel
     * Parses .xlsx/.csv via pure-PHP NecoExcelParserService, runs dry-run preview (mode=preview)
     * or commits valid/needs_passport/invalid rows (mode=commit) into neco_candidates cleanly.
     */
    public function importBatchExcel(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        if ((string)$batch['status'] !== 'draft') {
            Response::error('Excel/CSV import is only permitted while batch status is draft.', 409, null, 'BATCH_LOCKED');
        }

        $mode = strtolower(trim((string)($_POST['mode'] ?? $request->query('mode', 'preview'))));
        if (!in_array($mode, ['preview', 'commit'], true)) {
            Response::error('mode must be preview or commit.', 422, ['mode' => 'Expected preview or commit.'], 'VALIDATION_ERROR');
        }

        $file = $_FILES['file'] ?? ($_FILES['spreadsheet'] ?? null);
        if (!$file || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Response::error('Please upload a valid .xlsx or .csv candidate spreadsheet.', 422, ['file' => 'Spreadsheet file is required.'], 'VALIDATION_ERROR');
        }

        try {
            $parsed = $this->excelParser->parseUploadedSpreadsheet($file);
        } catch (\InvalidArgumentException $e) {
            Response::error($e->getMessage(), 422, ['file' => $e->getMessage()], 'INVALID_SPREADSHEET');
        } catch (Throwable $e) {
            Security::logPrivateError('NecoNceeController::importBatchExcel', $e, ['user_id' => $userId]);
            Response::error('Failed to process uploaded spreadsheet.', 500);
        }

        if (empty($parsed['rows'])) {
            Response::error('Spreadsheet contains zero candidate data rows.', 422, ['file' => 'No candidate rows found below header.'], 'VALIDATION_ERROR');
        }

        $existingCountRow = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM neco_candidates WHERE batch_id = :bid',
            ['bid' => (string)$batch['id']]
        );
        $existingCount = (int)($existingCountRow['cnt'] ?? 0);
        if (($existingCount + count($parsed['rows'])) > self::NECO_MAX_BATCH_CANDIDATES) {
            Response::error(
                sprintf(
                    'Batch candidate limit (%d) would be exceeded (current: %d, spreadsheet rows: %d).',
                    self::NECO_MAX_BATCH_CANDIDATES,
                    $existingCount,
                    count($parsed['rows'])
                ),
                422,
                null,
                'BATCH_LIMIT_EXCEEDED'
            );
        }

        $session = $this->loadSessionOrFail((string)$batch['session_id'], true);
        [$route, $routingMeta] = $this->resolveManualNecoRoute('neco_ncee_bulk');

        $schoolProfile = !empty($batch['school_profile_id'])
            ? $this->db->fetchOne('SELECT * FROM school_profiles WHERE id = :id LIMIT 1', ['id' => (string)$batch['school_profile_id']])
            : null;
        $defaults = $schoolProfile ? [
            'primary_school_name' => (string)($schoolProfile['school_name'] ?? ''),
            'exam_country' => (string)($schoolProfile['country'] ?? 'Nigeria'),
            'exam_state' => (string)($schoolProfile['state'] ?? ''),
            'exam_lga' => (string)($schoolProfile['lga'] ?? ''),
            'contact_address' => (string)($schoolProfile['address'] ?? ''),
        ] : [];

        $valContext = $this->validationService->buildSessionValidationContext($session, (string)$batch['id'], $defaults);
        $seenBatchNins = [];

        $previewRows = [];
        $evaluatedRows = [];
        $biodataValidCount = 0;
        $invalidCount = 0;

        foreach ($parsed['rows'] as $entry) {
            $excelRowNo = (int)$entry['excel_row_number'];
            $rowAssoc = (array)$entry['data'];

            // Guard against blank optional NIN vs pre-existing formula check inside validator
            $evaluated = $this->validationService->validateBulkCandidate($rowAssoc, $valContext, $seenBatchNins);
            $hasErrors = !empty($evaluated['errors_map']);
            if ($hasErrors) {
                $invalidCount++;
            } else {
                $biodataValidCount++;
            }

            $evaluated['_excel_row_number'] = $excelRowNo;
            $evaluatedRows[] = $evaluated;

            $previewRows[] = [
                'excel_row_number' => $excelRowNo,
                'serial_no' => $evaluated['serial_no'],
                'surname' => $evaluated['surname'],
                'first_name' => $evaluated['first_name'],
                'middle_name' => $evaluated['middle_name'],
                'gender' => $evaluated['gender'],
                'date_of_birth' => $evaluated['date_of_birth'],
                'nin_masked' => !empty($evaluated['nin_last4']) ? '*******' . $evaluated['nin_last4'] : null,
                'state_of_origin' => $evaluated['state_of_origin'],
                'lga_of_origin' => $evaluated['lga_of_origin'],
                'primary_school_name' => $evaluated['primary_school_name'],
                'exam_centre_id' => $evaluated['exam_centre_id'],
                'exam_centre_code' => $rowAssoc['exam_centre_code'] ?? '',
                'passport_filename' => $evaluated['passport_filename'],
                'validation_status' => $evaluated['validation_status'],
                'status' => $hasErrors ? 'invalid' : 'valid',
                'errors' => $evaluated['validation_errors'],
            ];
        }

        if ($mode === 'preview') {
            Response::success([
                'mode' => 'preview',
                'format' => $parsed['format'],
                'total_rows' => count($previewRows),
                'valid_count' => $biodataValidCount,
                'invalid_count' => $invalidCount,
                'needs_passport_count' => $biodataValidCount,
                'rows' => $previewRows,
            ], 'Spreadsheet parsed and validated (dry-run preview).');
        }

        $unitPrice = $session['bulk_selling_price_per_candidate'] !== null
            ? round((float)$session['bulk_selling_price_per_candidate'], 2)
            : round((float)($route['selling_price'] ?? 0.0), 2);
        $unitInternalCost = (float)($session['internal_fulfilment_cost_per_candidate'] ?? $route['internal_fulfilment_cost'] ?? 0.0);

        $committedIds = [];
        try {
            $this->db->withTransaction(function () use (
                $batch,
                $userId,
                $session,
                $route,
                $routingMeta,
                $evaluatedRows,
                $unitPrice,
                $unitInternalCost,
                &$committedIds
            ): void {
                $locked = $this->db->fetchOne(
                    'SELECT id, status, school_profile_id FROM neco_registration_batches WHERE id = :id FOR UPDATE',
                    ['id' => (string)$batch['id']]
                );
                if (!$locked || (string)$locked['status'] !== 'draft') {
                    throw new \RuntimeException('BATCH_LOCKED');
                }

                $maxRowRes = $this->db->fetchOne(
                    'SELECT COALESCE(MAX(`row_number`), 0) AS max_row FROM neco_candidates WHERE batch_id = :bid',
                    ['bid' => (string)$batch['id']]
                );
                $nextRow = (int)($maxRowRes['max_row'] ?? 0);

                $bulkRefs = $this->generateUniqueCandidateReferences(count($evaluatedRows), 'NCEE-CAND');
                $bulkRows = [];
                foreach ($evaluatedRows as $idx => $cand) {
                    $nextRow++;
                    $candId = Security::generateUuid();
                    $bulkRows[] = [
                        'id' => $candId,
                        'app_ref' => $bulkRefs[$idx],
                        'row_number' => $nextRow,
                        'prepared' => $cand,
                    ];
                    $committedIds[] = $candId;
                }
                $this->insertBatchCandidatesBulk(
                    (string)$batch['id'],
                    $userId,
                    $locked['school_profile_id'] ? (string)$locked['school_profile_id'] : null,
                    (string)$session['id'],
                    (string)$route['service_key'],
                    $bulkRows,
                    (string)$routingMeta['routing_snapshot_json'],
                    $unitPrice
                );

                $this->recomputeBatchFinancialTotals((string)$batch['id'], $unitPrice, $unitInternalCost);

                $this->appendStatusHistory(
                    (string)$batch['id'],
                    null,
                    (string)$batch['batch_reference'],
                    'draft',
                    'draft',
                    'customer',
                    $userId,
                    sprintf('Imported %d candidate row(s) via %s spreadsheet.', count($committedIds), strtoupper($parsed['format'] ?? 'EXCEL')),
                    ['imported_count' => count($committedIds)],
                    true
                );
            });
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'BATCH_LOCKED') {
                Response::error('Batch is no longer in draft status.', 409, null, 'BATCH_LOCKED');
            }
            throw $e;
        }

        // Auto-match any already-uploaded unmatched batch pool passports right away
        $autoMatchedNow = $this->attemptPoolAutoMatchForBatch((string)$batch['id'], $userId);

        FootprintService::record([
            'category' => 'service',
            'action' => 'NECO_BATCH_EXCEL_IMPORTED',
            'user' => $user,
            'service_type' => (string)$route['service_key'],
            'reference' => (string)$batch['batch_reference'],
            'provider' => 'hambak_manual',
            'status' => 'successful',
            'metadata' => [
                'batch_id' => $batch['id'],
                'format' => $parsed['format'],
                'imported_count' => count($committedIds),
                'valid_biodata_count' => $biodataValidCount,
                'invalid_count' => $invalidCount,
                'auto_matched_passports' => $autoMatchedNow,
            ],
            'ip_address' => $request->getIp(),
            'user_agent' => $request->getUserAgent(),
        ]);

        $updatedBatch = $this->loadOwnedBatchOrFail((string)$batch['id'], $userId);
        $candidates = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY `row_number` ASC, created_at ASC',
            ['bid' => (string)$batch['id'], 'uid' => $userId]
        );
        $kpi = $this->computeBatchKpis((string)$batch['id'], $candidates, $updatedBatch);

        Response::success([
            'mode' => 'commit',
            'format' => $parsed['format'],
            'imported_count' => count($committedIds),
            'valid_count' => $biodataValidCount,
            'invalid_count' => $invalidCount,
            'auto_matched_passports' => $autoMatchedNow,
            'batch' => $this->formatBatchRow($updatedBatch),
            'kpi' => $kpi,
            'candidates' => array_map(fn(array $r) => $this->formatCandidateRow($r), $candidates),
        ], sprintf('Imported %d candidate row(s) into draft batch.', count($committedIds)), 201);
    }

    /**
     * POST /api/neco/batches/:id/passports/upload
     * Chunked multi-passport upload (<= 20 files/request, <1MB JPG/PNG >=150x150, GD verified)
     * with 4-tier auto-matching and SHA-256 duplicate photo detection.
     */
    public function uploadBatchPassports(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        if ((string)$batch['status'] !== 'draft') {
            Response::error('Passports can only be bulk-uploaded while batch status is draft.', 409, null, 'BATCH_LOCKED');
        }

        $lastErr = error_get_last();
        $phpTruncatedUploads = is_array($lastErr)
            && stripos((string)($lastErr['message'] ?? ''), 'allowable file uploads') !== false;
        $files = $this->normalizeUploadedFilesList();
        if (empty($files)) {
            Response::error('Please attach one or more JPG or PNG passport photographs (< 1MB).', 422, ['passports' => 'No image files uploaded.'], 'VALIDATION_ERROR');
        }
        if ($phpTruncatedUploads || count($files) > self::NECO_MAX_PASSPORT_CHUNK) {
            Response::error(
                'Upload at most ' . self::NECO_MAX_PASSPORT_CHUNK . ' passport images per chunk request to preserve server reliability.',
                422,
                ['passports' => 'Chunk limit exceeded.'],
                'CHUNK_LIMIT_EXCEEDED'
            );
        }

        $batchId = (string)$batch['id'];
        $candidates = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY `row_number` ASC, created_at ASC',
            ['bid' => $batchId, 'uid' => $userId]
        );

        $results = [];
        $uploadedCount = 0;
        $matchedCount = 0;
        $unmatchedCount = 0;
        $rejectedCount = 0;
        $duplicateWarnings = [];

        foreach ($files as $file) {
            $rawOriginalName = basename(str_replace(["\0", '\\'], '/', (string)($file['name'] ?? 'passport.jpg')));
            if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
                $rejectedCount++;
                $results[] = [
                    'original_name' => $rawOriginalName,
                    'status' => 'rejected',
                    'error' => 'Upload transfer failed or incomplete.',
                ];
                continue;
            }

            $tmpPath = (string)($file['tmp_name'] ?? '');
            $imgInfo = ($tmpPath !== '' && is_file($tmpPath) && !is_link($tmpPath)) ? @getimagesize($tmpPath) : false;
            if (!is_array($imgInfo)) {
                $rejectedCount++;
                $results[] = [
                    'original_name' => $rawOriginalName,
                    'status' => 'rejected',
                    'error' => 'Not a valid JPG or PNG image file.',
                ];
                continue;
            }
            $w = (int)($imgInfo[0] ?? 0);
            $h = (int)($imgInfo[1] ?? 0);
            if ($w < self::NECO_MIN_PASSPORT_DIM || $h < self::NECO_MIN_PASSPORT_DIM || $w > self::NECO_MAX_PASSPORT_DIM || $h > self::NECO_MAX_PASSPORT_DIM) {
                $rejectedCount++;
                $results[] = [
                    'original_name' => $rawOriginalName,
                    'status' => 'rejected',
                    'error' => sprintf('Dimensions (%dx%d) must be between 150x150 and 2500x2500 px.', $w, $h),
                ];
                continue;
            }

            // Redact raw 11-digit NIN filename before storing DB metadata (while still matching in memory below)
            $sanitizedFile = $file;
            $stemRaw = (string)pathinfo($rawOriginalName, PATHINFO_FILENAME);
            $extRaw = strtolower((string)pathinfo($rawOriginalName, PATHINFO_EXTENSION));
            if (preg_match('/^\d{11}$/', $stemRaw)) {
                $sanitizedFile['name'] = 'nin_*******' . substr($stemRaw, -4) . ($extRaw !== '' ? '.' . $extRaw : '.jpg');
            }

            try {
                $stored = ResultDocumentService::storeUploadedDocument($this->db, $sanitizedFile, $userId, [
                    'document_type' => 'neco_passport',
                    'application_domain' => 'neco_batch_pool',
                    'application_id' => $batchId,
                    'subdir' => 'neco_uploads',
                    'prefix' => 'neco_pass',
                    'file_url_prefix' => '/api/neco/passport/',
                    'max_bytes' => self::NECO_MAX_PASSPORT_BYTES,
                    'allowed_exts' => ['jpg', 'jpeg', 'png'],
                ]);
            } catch (Throwable $e) {
                $rejectedCount++;
                $results[] = [
                    'original_name' => $rawOriginalName,
                    'status' => 'rejected',
                    'error' => $e instanceof \InvalidArgumentException ? $e->getMessage() : 'Failed to store passport image safely.',
                ];
                continue;
            }

            $uploadedCount++;
            $docId = (string)$stored['id'];
            $sha256 = (string)$stored['sha256_hash'];

            // Run 4-tier auto-matching against current batch candidates
            $match = $this->findMatchingCandidateForPassport($rawOriginalName, $candidates);
            if ($match !== null) {
                $cand = $match['candidate'];
                $candId = (string)$cand['id'];
                $tier = $match['tier'];

                $dupCand = $this->findDuplicateShaCandidate($candidates, $sha256, $candId);
                $dupWarning = null;
                if ($dupCand !== null) {
                    $dupWarning = sprintf(
                        'Duplicate passport file detected: shares identical image checksum with candidate %s %s (%s).',
                        $dupCand['surname'],
                        $dupCand['first_name'],
                        $dupCand['application_reference']
                    );
                    $duplicateWarnings[] = $dupWarning;
                }

                $newValStatus = $this->computeValidationStatusWithPassport($cand);
                $this->db->withTransaction(function () use ($candId, $docId, $sha256, $newValStatus, $userId): void {
                    $this->db->execute(
                        'UPDATE neco_candidates
                         SET passport_document_ref = :did,
                             passport_sha256 = :sha,
                             validation_status = :vstatus
                         WHERE id = :cid AND user_id = :uid AND payment_status = "unpaid"',
                        [
                            'did' => $docId,
                             'sha' => $sha256,
                            'vstatus' => $newValStatus,
                            'cid' => $candId,
                            'uid' => $userId,
                        ]
                    );
                    $this->db->execute(
                        'UPDATE uploaded_documents
                         SET application_domain = "neco_ncee", application_id = :cid, linked_at = NOW()
                         WHERE id = :did AND user_id = :uid',
                        ['cid' => $candId, 'did' => $docId, 'uid' => $userId]
                    );
                });

                // Update local cache so later files in the same chunk don't overwrite the same candidate
                foreach ($candidates as &$cRef) {
                    if ((string)$cRef['id'] === $candId) {
                        $cRef['passport_document_ref'] = $docId;
                        $cRef['passport_sha256'] = $sha256;
                        $cRef['validation_status'] = $newValStatus;
                    }
                }
                unset($cRef);

                $matchedCount++;
                $results[] = [
                    'original_name' => $sanitizedFile['name'],
                    'document_id' => $docId,
                    'file_url' => $stored['file_url'],
                    'sha256_hash' => $sha256,
                    'status' => 'matched',
                    'match_tier' => $tier,
                    'matched_candidate_id' => $candId,
                    'matched_candidate_ref' => (string)$cand['application_reference'],
                    'matched_candidate_name' => trim((string)$cand['surname'] . ' ' . (string)$cand['first_name']),
                    'duplicate_warning' => $dupWarning,
                ];
            } else {
                $unmatchedCount++;
                $results[] = [
                    'original_name' => $sanitizedFile['name'],
                    'document_id' => $docId,
                    'file_url' => $stored['file_url'],
                    'sha256_hash' => $sha256,
                    'status' => 'unmatched',
                ];
            }
        }

        $refreshedCandidates = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY `row_number` ASC, created_at ASC',
            ['bid' => $batchId, 'uid' => $userId]
        );
        $kpi = $this->computeBatchKpis($batchId, $refreshedCandidates, $batch);
        $unmatchedDocs = $this->fetchUnmatchedPoolPassports($batchId, $userId);

        Response::success([
            'uploaded_count' => $uploadedCount,
            'matched_count' => $matchedCount,
            'unmatched_count' => $unmatchedCount,
            'rejected_count' => $rejectedCount,
            'duplicate_warnings' => array_values(array_unique($duplicateWarnings)),
            'results' => $results,
            'unmatched_passports' => $unmatchedDocs,
            'kpi' => $kpi,
            'candidates' => array_map(fn(array $r) => $this->formatCandidateRow($r), $refreshedCandidates),
        ], sprintf('Processed %d passport file(s): %d matched, %d unmatched, %d rejected.', count($files), $matchedCount, $unmatchedCount, $rejectedCount), 201);
    }

    /**
     * GET /api/neco/batches/:id/passports/unmatched
     */
    public function listBatchUnmatchedPassports(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        $unmatched = $this->fetchUnmatchedPoolPassports((string)$batch['id'], $userId);

        Response::success([
            'batch_id' => (string)$batch['id'],
            'unmatched_passports' => $unmatched,
            'total' => count($unmatched),
        ], 'Unmatched batch passports retrieved.');
    }

    /**
     * POST /api/neco/batches/:id/passports/assign
     * Manually links an uploaded batch passport photograph to a candidate inside the draft batch.
     */
    public function assignBatchPassport(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        if ((string)$batch['status'] !== 'draft') {
            Response::error('Passport assignment is only permitted on draft batches.', 409, null, 'BATCH_LOCKED');
        }

        $input = $request->getBody();
        $candidateId = trim((string)($input['candidate_id'] ?? ''));
        $documentId = trim((string)($input['document_id'] ?? ''));
        if ($candidateId === '' || $documentId === '') {
            Response::error('candidate_id and document_id are required.', 422, ['candidate_id' => 'Required.', 'document_id' => 'Required.'], 'VALIDATION_ERROR');
        }

        $batchId = (string)$batch['id'];
        $candidate = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE (id = :cid OR application_reference = :cref) AND batch_id = :bid LIMIT 1',
            ['cid' => $candidateId, 'cref' => $candidateId, 'bid' => $batchId]
        );
        if (!$candidate) {
            Response::notFound('Candidate not found in this batch.');
        }
        if ((string)$candidate['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this candidate record.');
        }
        if ((string)$candidate['payment_status'] !== 'unpaid') {
            Response::error('Cannot reassign passport on a paid candidate here.', 409, null, 'CANDIDATE_LOCKED');
        }

        $doc = $this->db->fetchOne(
            'SELECT * FROM uploaded_documents WHERE id = :did AND document_type = "neco_passport" LIMIT 1',
            ['did' => $documentId]
        );
        if (!$doc) {
            Response::notFound('Passport document not found.');
        }
        if ((string)$doc['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this passport document.');
        }

        // Prevent linking a passport actively held by another candidate
        $appDomain = (string)($doc['application_domain'] ?? '');
        $appId = (string)($doc['application_id'] ?? '');
        if ($appDomain === 'neco_ncee' && $appId !== '' && $appId !== (string)$candidate['id']) {
            $holder = $this->db->fetchOne('SELECT id FROM neco_candidates WHERE id = :cid LIMIT 1', ['cid' => $appId]);
            if ($holder) {
                Response::error('Passport is already assigned to another candidate.', 409, ['document_id' => 'Already assigned.'], 'PASSPORT_ALREADY_ASSIGNED');
            }
        }
        if ($appDomain === 'neco_batch_pool' && $appId !== '' && $appId !== $batchId) {
            Response::forbidden('Passport belongs to a different batch.');
        }

        if (ResultDocumentService::resolveStoredFilePath($doc) === null) {
            Response::error('Passport file missing or failed integrity check.', 422, null, 'VALIDATION_ERROR');
        }

        $realCandId = (string)$candidate['id'];
        $sha256 = (string)($doc['sha256_hash'] ?? '');
        $newValStatus = $this->computeValidationStatusWithPassport($candidate);

        $this->db->withTransaction(function () use ($realCandId, $candidate, $batchId, $documentId, $sha256, $newValStatus, $userId): void {
            if (!empty($candidate['passport_document_ref']) && (string)$candidate['passport_document_ref'] !== $documentId) {
                $this->db->execute(
                    'UPDATE uploaded_documents SET application_domain = "neco_batch_pool", application_id = :bid WHERE id = :old_did AND user_id = :uid',
                    ['bid' => $batchId, 'old_did' => (string)$candidate['passport_document_ref'], 'uid' => $userId]
                );
            }
            $this->db->execute(
                'UPDATE neco_candidates
                 SET passport_document_ref = :did, passport_sha256 = :sha, validation_status = :vstatus
                 WHERE id = :cid AND user_id = :uid',
                ['did' => $documentId, 'sha' => $sha256, 'vstatus' => $newValStatus, 'cid' => $realCandId, 'uid' => $userId]
            );
            $this->db->execute(
                'UPDATE uploaded_documents
                 SET application_domain = "neco_ncee", application_id = :cid, linked_at = NOW()
                 WHERE id = :did AND user_id = :uid',
                ['cid' => $realCandId, 'did' => $documentId, 'uid' => $userId]
            );
        });

        $siblings = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY `row_number` ASC',
            ['bid' => $batchId, 'uid' => $userId]
        );
        $dupCand = $sha256 !== '' ? $this->findDuplicateShaCandidate($siblings, $sha256, $realCandId) : null;
        $updatedCand = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :cid LIMIT 1', ['cid' => $realCandId]);
        $kpi = $this->computeBatchKpis($batchId, $siblings, $batch);
        $unmatched = $this->fetchUnmatchedPoolPassports($batchId, $userId);

        Response::success([
            'candidate' => $updatedCand ? $this->formatCandidateRow($updatedCand) : null,
            'duplicate_warning' => $dupCand ? sprintf(
                'Duplicate photo alert: %s %s (%s) uses the same passport image.',
                $dupCand['surname'],
                $dupCand['first_name'],
                $dupCand['application_reference']
            ) : null,
            'unmatched_passports' => $unmatched,
            'kpi' => $kpi,
        ], 'Passport photograph assigned to candidate.');
    }

    /**
     * GET /api/neco/candidates/:id/document (and /api/neco/applications/:id/document)
     * Strictly gated official candidate Photo Card / Result Document download.
     * Denies cross-user access (403) and unreleased/uncompleted candidates (403).
     */
    public function streamCandidateDocument(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $this->ensureNecoSchema();

        $idOrRef = trim((string)$request->param('id', ''));
        if ($idOrRef === '') {
            Response::error('Candidate ID or application reference is required.', 400);
        }

        try {
            $res = $this->trackingService->resolveSinglePhotocardForDownload($user, $idOrRef);
            $cand = $res['candidate'];
            $doc = $res['doc'];

            $this->trackingService->recordDownloadActivity(
                $user,
                (string)$cand['user_id'],
                'single_photocard',
                [
                    'batch_id' => !empty($cand['batch_id']) ? (string)$cand['batch_id'] : null,
                    'candidate_id' => (string)$cand['id'],
                    'document_id' => (string)$doc['id'],
                    'item_count' => 1,
                    'reference' => (string)$cand['application_reference'],
                    'sha256_verified' => !empty($res['sha256_verified']),
                ]
            );

            header('Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0');
            header('Pragma: no-cache');
            header('X-Content-Type-Options: nosniff');
            ResultDocumentService::streamUploadedFile($doc, $res['path'], 'attachment');
        } catch (Throwable $e) {
            $this->handleTrackingException($e, 'NecoStreamCandidateDocument');
        }
    }

    /**
     * GET /api/neco/batches/:id/report
     * Returns School Bulk Registration Summary Report (JSON or formula-safe CSV).
     * Strictly omits internal fulfilment costs, portal costs, and admin notes.
     */
    public function getBatchReport(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        $batchId = (string)$batch['id'];

        $schoolProfile = !empty($batch['school_profile_id'])
            ? $this->db->fetchOne(
                'SELECT id, school_name, school_type, registration_number, principal_name, contact_person, phone_number, email, country, state, lga, address, verification_status
                 FROM school_profiles WHERE id = :id AND user_id = :uid LIMIT 1',
                ['id' => (string)$batch['school_profile_id'], 'uid' => $userId]
            )
            : null;

        $candidates = $this->db->fetchAll(
            'SELECT c.*, ec.centre_code, ec.centre_name,
                    nc_col.college_code AS choice_nc_code, nc_col.name AS choice_nc_name,
                    ne_col.college_code AS choice_ne_code, ne_col.name AS choice_ne_name,
                    nw_col.college_code AS choice_nw_code, nw_col.name AS choice_nw_name,
                    se_col.college_code AS choice_se_code, se_col.name AS choice_se_name,
                    ss_col.college_code AS choice_ss_code, ss_col.name AS choice_ss_name,
                    sw_col.college_code AS choice_sw_code, sw_col.name AS choice_sw_name
             FROM neco_candidates c
             LEFT JOIN neco_exam_centres ec ON ec.id = c.exam_centre_id
             LEFT JOIN neco_unity_colleges nc_col ON nc_col.id = c.choice_nc_college_id
             LEFT JOIN neco_unity_colleges ne_col ON ne_col.id = c.choice_ne_college_id
             LEFT JOIN neco_unity_colleges nw_col ON nw_col.id = c.choice_nw_college_id
             LEFT JOIN neco_unity_colleges se_col ON se_col.id = c.choice_se_college_id
             LEFT JOIN neco_unity_colleges ss_col ON ss_col.id = c.choice_ss_college_id
             LEFT JOIN neco_unity_colleges sw_col ON sw_col.id = c.choice_sw_college_id
             WHERE c.batch_id = :bid AND c.user_id = :uid
             ORDER BY c.`row_number` ASC, c.created_at ASC',
            ['bid' => $batchId, 'uid' => $userId]
        );

        $releasedDocMap = [];
        $candIds = array_values(array_filter(array_map(fn($c) => (string)($c['id'] ?? ''), $candidates)));
        if (!empty($candIds)) {
            $ph = [];
            $dp = ['uid' => $userId];
            foreach ($candIds as $idx => $cid) {
                $k = 'rc_' . $idx;
                $ph[] = ':' . $k;
                $dp[$k] = $cid;
            }
            $docRows = $this->db->fetchAll(
                'SELECT id, record_id FROM identity_result_documents
                 WHERE domain = "neco_ncee" AND user_id = :uid AND record_id IN (' . implode(',', $ph) . ')
                   AND retrieval_status = "ready" AND verification_status = "verified" AND release_status = "released"',
                $dp
            );
            foreach ($docRows as $dr) {
                $releasedDocMap[(string)$dr['record_id']] = (string)$dr['id'];
            }
        }

        $kpi = $this->computeBatchKpis($batchId, $candidates, $batch);
        $completionTotals = NecoCustomerTrackingService::computeActualBatchTotals($candidates, $releasedDocMap);

        $reportRows = [];
        foreach ($candidates as $c) {
            $safeRow = $this->formatCandidateRow($c);
            $cid = (string)$c['id'];
            $isReleased = (
                strtolower((string)$safeRow['application_status']) === 'completed'
                && !empty($safeRow['result_document_ref'])
                && isset($releasedDocMap[$cid])
                && $releasedDocMap[$cid] === (string)$safeRow['result_document_ref']
            );
            $reportRows[] = [
                'row_number' => $safeRow['row_number'],
                'serial_no' => $safeRow['serial_no'] ?? null,
                'application_reference' => $safeRow['application_reference'],
                'surname' => $safeRow['surname'],
                'first_name' => $safeRow['first_name'],
                'middle_name' => $safeRow['middle_name'] ?? '',
                'full_name' => trim(($safeRow['surname'] ?? '') . ' ' . ($safeRow['first_name'] ?? '') . ' ' . ($safeRow['middle_name'] ?? '')),
                'gender' => $safeRow['gender'],
                'date_of_birth' => $safeRow['date_of_birth'],
                'nin_masked' => $safeRow['nin_masked'] ?? '',
                'state_of_origin' => $safeRow['state_of_origin'],
                'lga_of_origin' => $safeRow['lga_of_origin'],
                'primary_school_name' => $safeRow['primary_school_name'] ?? '',
                'exam_centre_code' => $c['centre_code'] ?? '',
                'exam_centre_name' => $c['centre_name'] ?? '',
                'choice_nc_code' => $c['choice_nc_code'] ?? ($c['choice_nc_name'] ?? ''),
                'choice_ne_code' => $c['choice_ne_code'] ?? ($c['choice_ne_name'] ?? ''),
                'choice_nw_code' => $c['choice_nw_code'] ?? ($c['choice_nw_name'] ?? ''),
                'choice_se_code' => $c['choice_se_code'] ?? ($c['choice_se_name'] ?? ''),
                'choice_ss_code' => $c['choice_ss_code'] ?? ($c['choice_ss_name'] ?? ''),
                'choice_sw_code' => $c['choice_sw_code'] ?? ($c['choice_sw_name'] ?? ''),
                'passport_status' => !empty($safeRow['passport_document_ref']) ? 'uploaded' : 'missing',
                'validation_status' => $safeRow['validation_status'],
                'payment_status' => $safeRow['payment_status'],
                'unit_price' => $safeRow['unit_price'],
                'application_status' => $safeRow['application_status'],
                'neco_exam_number' => $safeRow['neco_exam_number'] ?? '',
                'result_available' => $isReleased,
                'photocard_released' => $isReleased ? 'Yes' : 'No',
            ];
        }

        $format = strtolower(trim((string)$request->query('format', 'json')));
        if ($format === 'csv') {
            $fh = fopen('php://temp', 'r+');
            if ($fh === false) {
                Response::error('Failed to generate CSV report.', 500);
            }
            $headers = [
                'Row #', 'Serial No', 'Application Ref', 'Surname', 'First Name', 'Middle Name',
                'Gender', 'Date of Birth', 'NIN (Masked)', 'State of Origin', 'LGA of Origin',
                'Primary School', 'Exam Centre Code', 'Exam Centre Name',
                'NC Choice', 'NE Choice', 'NW Choice', 'SE Choice', 'SS Choice', 'SW Choice',
                'Passport Status', 'Validation Status', 'Payment Status', 'Unit Price (NGN)',
                'Application Status', 'NECO Exam Number', 'Photocard Released',
            ];
            fputcsv($fh, $headers);
            foreach ($reportRows as $r) {
                $cells = [
                    $r['row_number'],
                    $r['serial_no'] ?? '',
                    $r['application_reference'],
                    $r['surname'],
                    $r['first_name'],
                    $r['middle_name'],
                    $r['gender'],
                    $r['date_of_birth'],
                    $r['nin_masked'],
                    $r['state_of_origin'],
                    $r['lga_of_origin'],
                    $r['primary_school_name'],
                    $r['exam_centre_code'],
                    $r['exam_centre_name'],
                    $r['choice_nc_code'],
                    $r['choice_ne_code'],
                    $r['choice_nw_code'],
                    $r['choice_se_code'],
                    $r['choice_ss_code'],
                    $r['choice_sw_code'],
                    $r['passport_status'],
                    $r['validation_status'],
                    $r['payment_status'],
                    number_format((float)$r['unit_price'], 2, '.', ''),
                    $r['application_status'],
                    $r['neco_exam_number'],
                    $r['photocard_released'],
                ];
                fputcsv($fh, array_map(fn($val) => NecoValidationService::csvSafeCell($val), $cells));
            }
            rewind($fh);
            $csv = stream_get_contents($fh) ?: '';
            fclose($fh);

            $this->trackingService->recordDownloadActivity(
                $user,
                $userId,
                'batch_report_csv',
                [
                    'batch_id' => $batchId,
                    'item_count' => count($reportRows),
                    'reference' => (string)$batch['batch_reference'],
                    'sha256_verified' => true,
                ]
            );

            $safeBatchRef = preg_replace('/[^A-Za-z0-9_-]/', '_', (string)$batch['batch_reference']) ?: 'batch';
            while (ob_get_level() > 0) {
                ob_end_clean();
            }
            header('Content-Type: text/csv; charset=utf-8');
            header("Content-Disposition: attachment; filename=\"neco_school_report_{$safeBatchRef}.csv\"");
            header('Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0');
            header('X-Content-Type-Options: nosniff');
            header('Content-Length: ' . strlen($csv));
            echo $csv;
            exit;
        }

        $formattedBatch = $this->formatBatchRow($batch, false);
        if (!empty($completionTotals['is_partially_completed']) && strtolower((string)($formattedBatch['status'] ?? '')) === 'completed') {
            $formattedBatch['status'] = 'processing';
        }

        Response::success([
            'school_profile' => $schoolProfile ?: null,
            'batch' => $formattedBatch,
            'summary' => $kpi,
            'completion_totals' => $completionTotals,
            'candidates' => $reportRows,
            'generated_at' => gmdate('c'),
        ], 'NECO school batch report generated.');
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

    /**
     * Generates N unique candidate application references using chunked bulk DB checks.
     *
     * @return string[]
     */
    private function generateUniqueCandidateReferences(int $count, string $prefix = 'NCEE-CAND'): array
    {
        if ($count <= 0) {
            return [];
        }
        $year = date('Y');
        $unique = [];
        $attempts = 0;
        while (count($unique) < $count && $attempts < 10) {
            $attempts++;
            $needed = $count - count($unique);
            $pool = [];
            for ($i = 0; $i < $needed; $i++) {
                $ref = "{$prefix}-{$year}-" . strtoupper(bin2hex(random_bytes(4)));
                if (!isset($unique[$ref])) {
                    $pool[$ref] = true;
                }
            }
            $poolList = array_keys($pool);
            $existing = [];
            foreach (array_chunk($poolList, 250) as $chunk) {
                $inPh = implode(', ', array_fill(0, count($chunk), '?'));
                $rows = $this->db->fetchAll(
                    "SELECT application_reference FROM neco_candidates WHERE application_reference IN ({$inPh})",
                    $chunk
                );
                foreach ($rows as $r) {
                    $existing[(string)$r['application_reference']] = true;
                }
            }
            foreach ($poolList as $ref) {
                if (!isset($existing[$ref])) {
                    $unique[$ref] = true;
                    if (count($unique) >= $count) {
                        break;
                    }
                }
            }
        }
        if (count($unique) < $count) {
            throw new \RuntimeException('Failed to allocate unique candidate application references.');
        }
        return array_keys($unique);
    }

    /**
     * Bulk-inserts school bulk candidates in 100-row multi-row INSERT statements (replaces 500 single-row round-trips).
     *
     * @param array<int, array{id:string, app_ref:string, row_number:int, prepared:array}> $rows
     */
    private function insertBatchCandidatesBulk(
        string $batchId,
        string $userId,
        ?string $schoolProfileId,
        string $sessionId,
        string $serviceKey,
        array $rows,
        string $routingSnapshotJson,
        float $unitPrice
    ): void {
        if (empty($rows)) {
            return;
        }
        $columnsSql = '(
                id, application_reference, batch_id, user_id, school_profile_id, session_id,
                service_key, registration_type, `row_number`, serial_no,
                surname, first_name, middle_name, gender, date_of_birth,
                nin_encrypted, nin_last4, nin_hash,
                state_of_origin, lga_of_origin, residence_state, residence_lga,
                primary_school_name, contact_address,
                guardian_name, guardian_phone, guardian_email, disability_status,
                exam_country, exam_state, exam_lga, exam_neighbourhood, exam_centre_id,
                choice_nc_college_id, choice_ne_college_id, choice_nw_college_id,
                choice_se_college_id, choice_ss_college_id, choice_sw_college_id,
                passport_document_ref, passport_filename, passport_sha256,
                fulfilment_mode, provider_id, routing_snapshot,
                validation_status, validation_errors, payment_status, unit_price, application_status
            )';

        $rowPlaceholders = '(?, ?, ?, ?, ?, ?, ?, "school_bulk", ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "internal_manual", "hambak_manual", ?, ?, ?, "unpaid", ?, "draft")';

        foreach (array_chunk($rows, 100) as $chunk) {
            $valuesSql = implode(', ', array_fill(0, count($chunk), $rowPlaceholders));
            $params = [];
            foreach ($chunk as $item) {
                $p = $item['prepared'];
                $params[] = $item['id'];
                $params[] = $item['app_ref'];
                $params[] = $batchId;
                $params[] = $userId;
                $params[] = $schoolProfileId;
                $params[] = $sessionId;
                $params[] = $serviceKey;
                $params[] = $item['row_number'];
                $params[] = $p['serial_no'] ?? null;
                $params[] = $p['surname'];
                $params[] = $p['first_name'];
                $params[] = $p['middle_name'];
                $params[] = $p['gender'];
                $params[] = $p['date_of_birth'];
                $params[] = $p['nin_encrypted'];
                $params[] = $p['nin_last4'];
                $params[] = $p['nin_hash'];
                $params[] = $p['state_of_origin'];
                $params[] = $p['lga_of_origin'];
                $params[] = $p['residence_state'] ?? '';
                $params[] = $p['residence_lga'] ?? '';
                $params[] = $p['primary_school_name'];
                $params[] = $p['contact_address'];
                $params[] = $p['guardian_name'];
                $params[] = $p['guardian_phone'];
                $params[] = $p['guardian_email'];
                $params[] = $p['disability_status'];
                $params[] = $p['exam_country'];
                $params[] = $p['exam_state'];
                $params[] = $p['exam_lga'];
                $params[] = $p['exam_neighbourhood'] ?? '';
                $params[] = $p['exam_centre_id'];
                $params[] = $p['choice_nc_college_id'];
                $params[] = $p['choice_ne_college_id'];
                $params[] = $p['choice_nw_college_id'];
                $params[] = $p['choice_se_college_id'];
                $params[] = $p['choice_ss_college_id'];
                $params[] = $p['choice_sw_college_id'];
                $params[] = $p['passport_document_ref'];
                $params[] = $p['passport_filename'] ?? null;
                $params[] = $p['passport_sha256'] ?? null;
                $params[] = $routingSnapshotJson;
                $params[] = $p['validation_status'];
                $params[] = $p['validation_errors_json'];
                $params[] = $unitPrice;
            }
            $this->db->execute("INSERT INTO neco_candidates {$columnsSql} VALUES {$valuesSql}", $params);
        }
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
        $this->insertBatchCandidatesBulk(
            $batchId,
            $userId,
            $schoolProfileId,
            $sessionId,
            $serviceKey,
            [[
                'id' => $candidateId,
                'app_ref' => $appRef,
                'row_number' => $rowNumber,
                'prepared' => $prepared,
            ]],
            $routingSnapshotJson,
            $unitPrice
        );
    }

    private function recomputeBatchFinancialTotals(string $batchId, float $unitPrice, float $unitInternalCost): void
    {
        $row = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(unit_price), 0) AS sum_price FROM neco_candidates WHERE batch_id = :bid',
            ['bid' => $batchId]
        );
        $cnt = (int)($row['cnt'] ?? 0);
        $totAmt = $cnt > 0 ? round((float)($row['sum_price'] ?? ($unitPrice * $cnt)), 2) : 0.00;
        if ($cnt > 0 && $totAmt <= 0.0 && $unitPrice > 0.0) {
            $totAmt = round($unitPrice * $cnt, 2);
        }

        $this->db->execute(
            'UPDATE neco_registration_batches
             SET candidate_count = :cnt,
                 total_amount = :tot_amt,
                 total_internal_cost = :tot_cost
             WHERE id = :bid',
            [
                'cnt' => $cnt,
                'tot_amt' => $totAmt,
                'tot_cost' => round($unitInternalCost * $cnt, 2),
                'bid' => $batchId,
            ]
        );
    }

    private function computeBatchKpis(string $batchId, ?array $candidates = null, ?array $batch = null): array
    {
        if ($candidates === null) {
            $candidates = $this->db->fetchAll(
                'SELECT id, validation_status, application_status, payment_status, passport_document_ref, passport_sha256, unit_price
                 FROM neco_candidates WHERE batch_id = :bid',
                ['bid' => $batchId]
            );
        }

        $total = count($candidates);
        $valid = 0;
        $needsPassport = 0;
        $invalid = 0;
        $completed = 0;
        $pending = 0;
        $processing = 0;
        $queryRequired = 0;
        $estimatedTotal = 0.0;
        $shaCounts = [];

        foreach ($candidates as $c) {
            $vStatus = (string)($c['validation_status'] ?? 'pending');
            $aStatus = (string)($c['application_status'] ?? 'draft');
            $hasPassport = !empty($c['passport_document_ref']);

            if ($vStatus === 'invalid') {
                $invalid++;
            } elseif ($vStatus === 'valid' || ($vStatus === 'needs_passport' && $hasPassport)) {
                $valid++;
            } else {
                $needsPassport++;
            }

            if ($aStatus === 'completed') {
                $completed++;
            } elseif (in_array($aStatus, ['assigned', 'processing', 'under_review', 'photocard_uploaded', 'verified'], true)) {
                $processing++;
            } elseif ($aStatus === 'query_required') {
                $queryRequired++;
            } else {
                $pending++;
            }

            $estimatedTotal += (float)($c['unit_price'] ?? 0.0);
            $sha = trim((string)($c['passport_sha256'] ?? ''));
            if ($sha !== '') {
                $shaCounts[$sha] = ($shaCounts[$sha] ?? 0) + 1;
            }
        }

        $duplicatePhotos = 0;
        foreach ($shaCounts as $cnt) {
            if ($cnt > 1) {
                $duplicatePhotos += $cnt;
            }
        }

        $unmatchedRow = $this->db->fetchOne(
            'SELECT COUNT(*) AS cnt FROM uploaded_documents
             WHERE document_type = "neco_passport" AND application_domain = "neco_batch_pool" AND application_id = :bid',
            ['bid' => $batchId]
        );

        return [
            'total_candidates' => $total,
            'valid_count' => $valid,
            'needs_passport_count' => $needsPassport,
            'invalid_count' => $invalid,
            'completed_count' => $completed,
            'pending_count' => $pending,
            'processing_count' => $processing,
            'query_required_count' => $queryRequired,
            'unmatched_passports_count' => (int)($unmatchedRow['cnt'] ?? 0),
            'duplicate_photo_warnings' => $duplicatePhotos,
            'estimated_total_amount' => round($estimatedTotal, 2),
        ];
    }

    private function normalizeUploadedFilesList(): array
    {
        $raw = $_FILES['passports'] ?? ($_FILES['files'] ?? ($_FILES['passport'] ?? ($_FILES['file'] ?? null)));
        if (!is_array($raw)) {
            return [];
        }
        if (!is_array($raw['name'] ?? null)) {
            return [$raw];
        }
        $list = [];
        $count = count($raw['name']);
        for ($i = 0; $i < $count; $i++) {
            $list[] = [
                'name' => $raw['name'][$i] ?? '',
                'type' => $raw['type'][$i] ?? '',
                'tmp_name' => $raw['tmp_name'][$i] ?? '',
                'error' => $raw['error'][$i] ?? UPLOAD_ERR_NO_FILE,
                'size' => $raw['size'][$i] ?? 0,
            ];
        }
        return $list;
    }

    private function findMatchingCandidateForPassport(string $originalFilename, array $candidates): ?array
    {
        $baseLower = strtolower(basename(str_replace('\\', '/', $originalFilename)));
        $stem = trim((string)pathinfo($baseLower, PATHINFO_FILENAME));

        // Priority 1: Exact passport_filename match
        foreach ($candidates as $cand) {
            if (!empty($cand['passport_document_ref'])) {
                continue;
            }
            $expected = strtolower(trim((string)($cand['passport_filename'] ?? '')));
            if ($expected !== '' && $expected === $baseLower) {
                return ['tier' => 1, 'candidate' => $cand];
            }
        }

        // Priority 2: serial_no or application_reference match
        foreach ($candidates as $cand) {
            if (!empty($cand['passport_document_ref'])) {
                continue;
            }
            $serial = strtolower(trim((string)($cand['serial_no'] ?? '')));
            $appRef = strtolower(trim((string)($cand['application_reference'] ?? '')));
            if ($appRef !== '' && ($stem === $appRef || str_starts_with($stem, $appRef . '_') || str_starts_with($stem, $appRef . '-'))) {
                return ['tier' => 2, 'candidate' => $cand];
            }
            if ($serial !== '') {
                $serialNoZero = ltrim($serial, '0');
                $stemFirstToken = preg_split('/[_\-\s]+/', $stem)[0] ?? '';
                $tokenNoZero = ltrim($stemFirstToken, '0');
                if (
                    $stem === $serial
                    || $stemFirstToken === $serial
                    || ($serialNoZero !== '' && $tokenNoZero === $serialNoZero && preg_match('/^\d+$/', $stemFirstToken))
                ) {
                    return ['tier' => 2, 'candidate' => $cand];
                }
            }
        }

        // Priority 3: Strict 11-digit NIN filename match (only matches nin_hash; NIN never kept on disk)
        if (preg_match('/^\d{11}$/', $stem)) {
            $targetHash = hash('sha256', $stem);
            foreach ($candidates as $cand) {
                if (!empty($cand['passport_document_ref'])) {
                    continue;
                }
                if (!empty($cand['nin_hash']) && hash_equals((string)$cand['nin_hash'], $targetHash)) {
                    return ['tier' => 3, 'candidate' => $cand];
                }
            }
        }

        // Priority 4: Unambiguous surname_firstname normalized match
        $normStem = preg_replace('/[^a-z0-9]+/', '_', $stem) ?? '';
        $normStem = trim($normStem, '_');
        if ($normStem !== '') {
            $nameMatches = [];
            foreach ($candidates as $cand) {
                if (!empty($cand['passport_document_ref'])) {
                    continue;
                }
                $sn = trim(preg_replace('/[^a-z0-9]+/', '_', strtolower((string)($cand['surname'] ?? ''))) ?? '', '_');
                $fn = trim(preg_replace('/[^a-z0-9]+/', '_', strtolower((string)($cand['first_name'] ?? ''))) ?? '', '_');
                if ($sn === '' || $fn === '') {
                    continue;
                }
                $candTokens1 = $sn . '_' . $fn;
                $candTokens2 = $fn . '_' . $sn;
                if ($normStem === $candTokens1 || $normStem === $candTokens2) {
                    $nameMatches[] = $cand;
                }
            }
            if (count($nameMatches) === 1) {
                return ['tier' => 4, 'candidate' => $nameMatches[0]];
            }
        }

        return null;
    }

    private function findDuplicateShaCandidate(array $candidates, string $sha256, string $excludeCandId): ?array
    {
        if ($sha256 === '') {
            return null;
        }
        foreach ($candidates as $c) {
            if ((string)$c['id'] === $excludeCandId) {
                continue;
            }
            if (!empty($c['passport_sha256']) && hash_equals((string)$c['passport_sha256'], $sha256)) {
                return $c;
            }
        }
        return null;
    }

    private function computeValidationStatusWithPassport(array $cand): string
    {
        $errs = $cand['validation_errors'] ?? [];
        if (is_string($errs)) {
            $errs = json_decode($errs, true) ?: [];
        }
        if (is_array($errs) && !empty($errs)) {
            return 'invalid';
        }
        return 'valid';
    }

    private function fetchUnmatchedPoolPassports(string $batchId, string $userId): array
    {
        $rows = $this->db->fetchAll(
            'SELECT id, original_name, mime_type, file_size, sha256_hash, file_url, created_at
             FROM uploaded_documents
             WHERE user_id = :uid
               AND document_type = "neco_passport"
               AND application_domain = "neco_batch_pool"
               AND application_id = :bid
             ORDER BY created_at DESC',
            ['uid' => $userId, 'bid' => $batchId]
        );
        return array_map(static function (array $r): array {
            $r['document_ref'] = (string)$r['id'];
            $r['file_size'] = (int)($r['file_size'] ?? 0);
            $r['file_url'] = '/api/neco/passport/' . rawurlencode((string)$r['id']);
            return $r;
        }, $rows);
    }

    private function attemptPoolAutoMatchForBatch(string $batchId, string $userId): int
    {
        $poolDocs = $this->db->fetchAll(
            'SELECT id, original_name, sha256_hash FROM uploaded_documents
             WHERE user_id = :uid AND document_type = "neco_passport" AND application_domain = "neco_batch_pool" AND application_id = :bid',
            ['uid' => $userId, 'bid' => $batchId]
        );
        if (empty($poolDocs)) {
            return 0;
        }
        $candidates = $this->db->fetchAll(
            'SELECT * FROM neco_candidates WHERE batch_id = :bid AND user_id = :uid ORDER BY `row_number` ASC',
            ['bid' => $batchId, 'uid' => $userId]
        );
        $matched = 0;
        foreach ($poolDocs as $doc) {
            $match = $this->findMatchingCandidateForPassport((string)$doc['original_name'], $candidates);
            if ($match === null) {
                continue;
            }
            $cand = $match['candidate'];
            $candId = (string)$cand['id'];
            $docId = (string)$doc['id'];
            $sha256 = (string)($doc['sha256_hash'] ?? '');
            $newValStatus = $this->computeValidationStatusWithPassport($cand);
            $this->db->execute(
                'UPDATE neco_candidates SET passport_document_ref = :did, passport_sha256 = :sha, validation_status = :vs WHERE id = :cid AND user_id = :uid',
                ['did' => $docId, 'sha' => $sha256, 'vs' => $newValStatus, 'cid' => $candId, 'uid' => $userId]
            );
            $this->db->execute(
                'UPDATE uploaded_documents SET application_domain = "neco_ncee", application_id = :cid, linked_at = NOW() WHERE id = :did AND user_id = :uid',
                ['cid' => $candId, 'did' => $docId, 'uid' => $userId]
            );
            foreach ($candidates as &$cRef) {
                if ((string)$cRef['id'] === $candId) {
                    $cRef['passport_document_ref'] = $docId;
                }
            }
            unset($cRef);
            $matched++;
        }
        return $matched;
    }

    // =========================================================================
    // PHASE 4 — ATOMIC WALLET CHECKOUT, RECEIPTS & SAFE SELF-CANCELLATION
    // =========================================================================

    private function handlePaymentException(Throwable $e, string $context): never
    {
        $decoded = NecoPaymentService::decodeFailure($e);
        if ($decoded !== null) {
            Response::error(
                (string)($decoded['message'] ?? 'Payment operation could not be completed.'),
                (int)($decoded['status'] ?? 422),
                $decoded['data'] ?? null,
                (string)($decoded['code'] ?? 'NECO_PAYMENT_ERROR')
            );
        }
        Security::logPrivateError($context, $e);
        Response::error('An unexpected error occurred while processing your NECO payment request. Please retry safely.', 500, null, 'SERVER_ERROR');
    }

    /**
     * GET /api/neco/applications/:id/quote
     * Returns server-computed individual checkout quote, wallet balance, shortfall, and centre availability.
     */
    public function quoteIndividualApplication(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $idOrRef = trim((string)$request->param('id', ''));
        $cand = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE id = :id OR application_reference = :ref LIMIT 1',
            ['id' => $idOrRef, 'ref' => $idOrRef]
        );
        if (!$cand) {
            Response::notFound('NECO application not found.');
        }
        if ((string)$cand['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this NECO application.');
        }
        if ((string)$cand['registration_type'] !== 'individual') {
            Response::error('Only individual applications can be quoted here.', 422);
        }

        $session = $this->loadSessionOrFail((string)$cand['session_id'], false);
        [$route] = $this->resolveManualNecoRoute('neco_ncee_individual');

        try {
            $quote = $this->paymentService->quoteIndividual($cand, $session, $route, $userId);
            Response::success(['quote' => $quote], 'NECO individual checkout quote calculated.');
        } catch (Throwable $e) {
            $this->handlePaymentException($e, 'NecoQuoteIndividual');
        }
    }

    /**
     * POST /api/neco/applications/:id/pay
     * Atomic wallet checkout for an individual NECO NCEE candidate.
     */
    public function payIndividualApplication(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $idOrRef = trim((string)$request->param('id', ''));
        $cand = $this->db->fetchOne(
            'SELECT * FROM neco_candidates WHERE id = :id OR application_reference = :ref LIMIT 1',
            ['id' => $idOrRef, 'ref' => $idOrRef]
        );
        if (!$cand) {
            Response::notFound('NECO application not found.');
        }
        if ((string)$cand['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this NECO application.');
        }
        if ((string)$cand['registration_type'] !== 'individual') {
            Response::error('Use batch checkout to pay for school bulk candidates.', 422);
        }

        $input = $request->getBody();
        $idempotencyKey = $this->sanitizeIdempotencyKey(
            (string)($request->header('X-Idempotency-Key') ?? ($input['idempotency_key'] ?? ''))
        );
        if ($idempotencyKey === null) {
            Response::error(
                'A valid idempotency key is required for NECO wallet checkout.',
                422,
                ['idempotency_key' => 'Provide X-Idempotency-Key header or idempotency_key field (8-120 chars).'],
                'IDEMPOTENCY_KEY_REQUIRED'
            );
        }

        // Enforce Transaction PIN server-side before debit
        $this->pinService->requireValidPin($user, $input, 'neco_ncee_registration', 'neco_ncee_individual');

        $session = $this->loadSessionOrFail((string)$cand['session_id'], true);
        [$route, $routingMeta] = $this->resolveManualNecoRoute('neco_ncee_individual');
        $slaDueAt = $this->computeSlaDueAt($route, $session);

        try {
            $result = $this->paymentService->payIndividual(
                $cand,
                $session,
                $route,
                $routingMeta,
                $userId,
                $idempotencyKey,
                $slaDueAt
            );

            $updatedCand = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :id LIMIT 1', ['id' => (string)$cand['id']]);

            if (empty($result['idempotent_replay'])) {
                FootprintService::record([
                    'category' => 'financial',
                    'action' => 'NECO_INDIVIDUAL_PAID',
                    'user' => $user,
                    'service_type' => 'neco_ncee_individual',
                    'reference' => (string)$result['receipt']['payment_reference'],
                    'provider' => 'hambak_manual',
                    'status' => 'successful',
                    'amount' => (float)$result['receipt']['total_amount'],
                    'metadata' => [
                        'payment_id' => (string)$result['receipt']['id'],
                        'application_reference' => (string)$cand['application_reference'],
                        'candidate_id' => (string)$cand['id'],
                    ],
                ]);
                NecoNotificationService::notifyPaymentConfirmed(
                    $this->db,
                    $userId,
                    (string)$result['receipt']['payment_reference'],
                    (string)$cand['application_reference'],
                    (float)$result['receipt']['total_amount'],
                    1,
                    false
                );
            }

            Response::success(
                [
                    'payment' => $result['receipt'],
                    'application' => $updatedCand ? $this->formatCandidateRow($updatedCand) : null,
                    'wallet_balance_after' => $result['wallet_balance_after'],
                    'idempotent_replay' => $result['idempotent_replay'],
                ],
                $result['idempotent_replay']
                    ? 'NECO NCEE payment receipt retrieved (idempotent replay).'
                    : 'NECO NCEE individual registration paid and queued for HAMBAK manual processing.'
            );
        } catch (Throwable $e) {
            $this->handlePaymentException($e, 'NecoPayIndividual');
        }
    }

    /**
     * POST /api/neco/applications/:id/cancel
     * Safe self-cancellation & atomic wallet refund ONLY for paid, unclaimed, unassigned pending individual applications.
     */
    public function cancelIndividualApplication(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $idOrRef = trim((string)$request->param('id', ''));
        $cand = $this->db->fetchOne(
            'SELECT id, user_id FROM neco_candidates WHERE id = :id OR application_reference = :ref LIMIT 1',
            ['id' => $idOrRef, 'ref' => $idOrRef]
        );
        if (!$cand) {
            Response::notFound('NECO application not found.');
        }
        if ((string)$cand['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this NECO application.');
        }

        $input = $request->getBody();
        $reason = (string)($input['reason'] ?? $input['cancellation_reason'] ?? '');

        try {
            $cancelResult = $this->paymentService->cancelIndividual((string)$cand['id'], $userId, $reason);

            FootprintService::record([
                'category' => 'financial',
                'action' => 'NECO_INDIVIDUAL_CANCELLED_REFUNDED',
                'user' => $user,
                'service_type' => 'neco_ncee_individual',
                'reference' => (string)$cancelResult['refund_reference'],
                'provider' => 'hambak_manual',
                'status' => 'refunded',
                'amount' => (float)$cancelResult['refund_amount'],
                'metadata' => [
                    'candidate_id' => (string)$cand['id'],
                    'payment_reference' => (string)$cancelResult['payment_reference'],
                    'refund_reference' => (string)$cancelResult['refund_reference'],
                ],
            ]);

            $updatedCand = $this->db->fetchOne('SELECT * FROM neco_candidates WHERE id = :id LIMIT 1', ['id' => (string)$cand['id']]);
            Response::success(
                [
                    'cancellation' => $cancelResult,
                    'application' => $updatedCand ? $this->formatCandidateRow($updatedCand) : null,
                ],
                'NECO NCEE application cancelled and refunded to your wallet.'
            );
        } catch (Throwable $e) {
            $this->handlePaymentException($e, 'NecoCancelIndividual');
        }
    }

    /**
     * POST /api/neco/batches/:id/checkout-quote
     * Computes exact server-side total, eligibility breakdown, wallet shortfall, and centre availability
     * for selected candidate_ids (or all eligible unpaid candidates if omitted).
     */
    public function quoteBatchCheckout(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        $session = $this->loadSessionOrFail((string)$batch['session_id'], false);
        [$route] = $this->resolveManualNecoRoute('neco_ncee_bulk');

        $input = $request->getBody();
        $candidateIds = isset($input['candidate_ids']) && is_array($input['candidate_ids'])
            ? $input['candidate_ids']
            : null;

        try {
            $quote = $this->paymentService->quoteBatch($batch, $session, $route, $userId, $candidateIds);
            Response::success(['quote' => $quote], 'NECO school bulk checkout quote calculated.');
        } catch (Throwable $e) {
            $this->handlePaymentException($e, 'NecoQuoteBatch');
        }
    }

    /**
     * POST /api/neco/batches/:id/pay
     * Atomic wallet checkout for selected (or all eligible) candidates in a school bulk batch.
     */
    public function payBatchCheckout(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        $input = $request->getBody();

        $idempotencyKey = $this->sanitizeIdempotencyKey(
            (string)($request->header('X-Idempotency-Key') ?? ($input['idempotency_key'] ?? ''))
        );
        if ($idempotencyKey === null) {
            Response::error(
                'A valid idempotency key is required for NECO batch wallet checkout.',
                422,
                ['idempotency_key' => 'Provide X-Idempotency-Key header or idempotency_key field (8-120 chars).'],
                'IDEMPOTENCY_KEY_REQUIRED'
            );
        }

        // Enforce Transaction PIN server-side before debit
        $this->pinService->requireValidPin($user, $input, 'neco_ncee_registration', 'neco_ncee_bulk');

        $session = $this->loadSessionOrFail((string)$batch['session_id'], true);
        [$route, $routingMeta] = $this->resolveManualNecoRoute('neco_ncee_bulk');
        $slaDueAt = $this->computeSlaDueAt($route, $session);

        $candidateIds = isset($input['candidate_ids']) && is_array($input['candidate_ids'])
            ? $input['candidate_ids']
            : null;

        try {
            $result = $this->paymentService->payBatch(
                $batch,
                $session,
                $route,
                $routingMeta,
                $userId,
                $idempotencyKey,
                $candidateIds,
                $slaDueAt
            );

            $committedBatch = $this->db->fetchOne('SELECT * FROM neco_registration_batches WHERE id = :id LIMIT 1', ['id' => $result['committed_batch_id']]);
            $sourceBatch = $result['was_split']
                ? $this->db->fetchOne('SELECT * FROM neco_registration_batches WHERE id = :id LIMIT 1', ['id' => $result['source_batch_id']])
                : $committedBatch;

            if (empty($result['idempotent_replay'])) {
                FootprintService::record([
                    'category' => 'financial',
                    'action' => 'NECO_BULK_BATCH_PAID',
                    'user' => $user,
                    'service_type' => 'neco_ncee_bulk',
                    'reference' => (string)$result['receipt']['payment_reference'],
                    'provider' => 'hambak_manual',
                    'status' => 'successful',
                    'amount' => (float)$result['receipt']['total_amount'],
                    'metadata' => [
                        'payment_id' => (string)$result['receipt']['id'],
                        'committed_batch_id' => $result['committed_batch_id'],
                        'source_batch_id' => $result['source_batch_id'],
                        'was_split' => $result['was_split'],
                        'candidate_count' => $result['receipt']['candidate_count'],
                    ],
                ]);
                $orderRef = $committedBatch ? (string)$committedBatch['batch_reference'] : (string)$batch['batch_reference'];
                NecoNotificationService::notifyPaymentConfirmed(
                    $this->db,
                    $userId,
                    (string)$result['receipt']['payment_reference'],
                    $orderRef,
                    (float)$result['receipt']['total_amount'],
                    max(1, (int)($result['receipt']['candidate_count'] ?? 1)),
                    true
                );
            }

            Response::success(
                [
                    'payment' => $result['receipt'],
                    'committed_batch' => $committedBatch ? $this->formatBatchRow($committedBatch) : null,
                    'source_batch' => $sourceBatch ? $this->formatBatchRow($sourceBatch) : null,
                    'was_split' => $result['was_split'],
                    'wallet_balance_after' => $result['wallet_balance_after'],
                    'idempotent_replay' => $result['idempotent_replay'],
                ],
                $result['idempotent_replay']
                    ? 'NECO batch payment receipt retrieved (idempotent replay).'
                    : ($result['was_split']
                        ? 'Selected candidates paid and moved into a new committed batch for HAMBAK manual processing.'
                        : 'NECO school batch paid and queued for HAMBAK manual processing.')
            );
        } catch (Throwable $e) {
            $this->handlePaymentException($e, 'NecoPayBatch');
        }
    }

    /**
     * POST /api/neco/batches/:id/cancel
     * Safe self-cancellation & atomic refund ONLY for paid, unclaimed, unassigned pending batches.
     */
    public function cancelBatchCheckout(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $batch = $this->loadOwnedBatchOrFail((string)$request->param('id', ''), $userId);
        $input = $request->getBody();
        $reason = (string)($input['reason'] ?? $input['cancellation_reason'] ?? '');

        try {
            $cancelResult = $this->paymentService->cancelBatch((string)$batch['id'], $userId, $reason);

            FootprintService::record([
                'category' => 'financial',
                'action' => 'NECO_BULK_BATCH_CANCELLED_REFUNDED',
                'user' => $user,
                'service_type' => 'neco_ncee_bulk',
                'reference' => (string)$cancelResult['refund_reference'],
                'provider' => 'hambak_manual',
                'status' => 'refunded',
                'amount' => (float)$cancelResult['refund_amount'],
                'metadata' => [
                    'batch_id' => (string)$batch['id'],
                    'payment_reference' => (string)$cancelResult['payment_reference'],
                    'refund_reference' => (string)$cancelResult['refund_reference'],
                    'candidates_refunded' => $cancelResult['candidates_refunded'],
                ],
            ]);

            $updatedBatch = $this->db->fetchOne('SELECT * FROM neco_registration_batches WHERE id = :id LIMIT 1', ['id' => (string)$batch['id']]);
            Response::success(
                [
                    'cancellation' => $cancelResult,
                    'batch' => $updatedBatch ? $this->formatBatchRow($updatedBatch) : null,
                ],
                'NECO batch cancelled and refunded to your wallet.'
            );
        } catch (Throwable $e) {
            $this->handlePaymentException($e, 'NecoCancelBatch');
        }
    }

    /**
     * GET /api/neco/payments
     * Lists the authenticated user's NECO NCEE payment receipts (confidential internal costs stripped).
     */
    public function listPayments(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $limit = (int)($request->query('limit', 50));
        $payments = $this->paymentService->listUserPayments((string)$user['id'], $limit);
        Response::success(['payments' => $payments], 'NECO payment history loaded.');
    }

    /**
     * GET /api/neco/payments/:reference
     * Returns a single itemized payment receipt strictly owned by the authenticated user.
     */
    public function getPaymentReceipt(Request $request): void
    {
        $user = Auth::requireVerifiedEmail($request);
        $this->ensureNecoSchema();

        $userId = (string)$user['id'];
        $ref = trim((string)$request->param('reference', ''));
        $row = $this->db->fetchOne(
            'SELECT * FROM neco_batch_payments WHERE payment_reference = :ref OR id = :id LIMIT 1',
            ['ref' => $ref, 'id' => $ref]
        );
        if (!$row) {
            Response::notFound('NECO payment receipt not found.');
        }
        if ((string)$row['user_id'] !== $userId) {
            Response::forbidden('Access denied. You do not own this NECO payment receipt.');
        }

        $receipt = $this->paymentService->buildCustomerReceipt($row);
        Response::success(['payment' => $receipt], 'NECO payment receipt loaded.');
    }

    // =========================================================================
    // PHASE 5 — ADMIN MANUAL PROCESSING & FULFILMENT
    // =========================================================================

    private function handleAdminFulfilmentException(Throwable $e, string $tag): never
    {
        $info = NecoAdminFulfilmentService::decodeServiceException($e);
        if ($info['status'] >= 500) {
            error_log("[{$tag}] " . $e->getMessage());
            Response::error('An internal error occurred while processing the NECO fulfilment request.', 500, null, $info['code']);
        }
        Response::error(
            $info['message'],
            $info['status'],
            !empty($info['meta']) ? $info['meta'] : null,
            $info['code']
        );
    }

    /**
     * GET /api/admin/neco/queue
     */
    public function adminListQueue(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.view');
        $this->ensureNecoSchema();
        try {
            $data = $this->adminFulfilmentService->listQueue($actor, [
                'registration_type' => $request->query('registration_type', 'all'),
                'status' => $request->query('status', 'all'),
                'verification_status' => $request->query('verification_status', 'all'),
                'assignee' => $request->query('assignee', 'all'),
                'session_id' => $request->query('session_id', ''),
                'search' => $request->query('search', ''),
                'limit' => $request->query('limit', 50),
                'offset' => $request->query('offset', 0),
            ]);
            Response::success($data, 'NECO NCEE fulfilment queue loaded.');
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminQueue');
        }
    }

    /**
     * GET /api/admin/neco/batches/:id
     */
    public function adminGetBatchDetail(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.view');
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $detail = $this->adminFulfilmentService->getBatchDetail($actor, $id);
            Response::success($detail, 'NECO NCEE batch detail loaded.');
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminBatchDetail');
        }
    }

    /**
     * POST /api/admin/neco/batches/:id/quota-reference
     */
    public function adminSaveQuotaReference(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.process');
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $body = $request->all();
            $detail = $this->adminFulfilmentService->saveQuotaReference($actor, $id, is_array($body) ? $body : []);
            Response::success($detail, 'NECO portal quota reference saved.');
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminQuotaRef');
        }
    }

    /**
     * GET /api/admin/neco/batches/:id/export-sheet
     */
    public function adminExportBatchSheet(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.process');
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $export = $this->adminFulfilmentService->buildOperatorCsvExport($actor, $id);
            if (ob_get_level() > 0) {
                @ob_end_clean();
            }
            header('Content-Type: text/csv; charset=UTF-8');
            header('Content-Disposition: attachment; filename="' . $export['filename'] . '"');
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store, no-cache, must-revalidate, private');
            header('Content-Length: ' . strlen($export['csv']));
            echo $export['csv'];
            exit;
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminExportSheet');
        }
    }

    /**
     * GET /api/admin/neco/batches/:id/passports-zip
     */
    public function adminDownloadPassportsZip(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.process');
        $this->ensureNecoSchema();
        $zipPath = null;
        try {
            $id = trim((string)$request->param('id', ''));
            $archive = $this->adminFulfilmentService->buildPassportsZip($actor, $id);
            $zipPath = $archive['path'];
            if (!is_file($zipPath)) {
                Response::error('Generated passports archive could not be found.', 500);
            }
            if (ob_get_level() > 0) {
                @ob_end_clean();
            }
            header('Content-Type: application/zip');
            header('Content-Disposition: attachment; filename="' . $archive['filename'] . '"');
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store, no-cache, must-revalidate, private');
            header('Content-Length: ' . (string)filesize($zipPath));
            readfile($zipPath);
            @unlink($zipPath);
            exit;
        } catch (Throwable $e) {
            if ($zipPath && is_file($zipPath)) {
                @unlink($zipPath);
            }
            $this->handleAdminFulfilmentException($e, 'NecoAdminPassportsZip');
        }
    }

    /**
     * POST /api/admin/neco/candidates/:id/status
     */
    public function adminUpdateCandidateStatus(Request $request): void
    {
        $actor = Auth::requireAnyPermission($request, ['manual_fulfilment.process', 'manual_fulfilment.query']);
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $body = $request->all();
            $detail = $this->adminFulfilmentService->updateCandidateStatus($actor, $id, is_array($body) ? $body : []);
            Response::success($detail, 'Candidate status updated.');
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminCandStatus');
        }
    }

    /**
     * POST /api/admin/neco/candidates/:id/upload-photocard
     */
    public function adminUploadCandidatePhotocard(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.upload_result');
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $file = $_FILES['file'] ?? $_FILES['photocard'] ?? $_FILES['document'] ?? [];
            $examNo = isset($_POST['neco_exam_number']) ? (string)$_POST['neco_exam_number'] : null;
            $note = isset($_POST['note']) ? (string)$_POST['note'] : null;
            $result = $this->adminFulfilmentService->uploadCandidatePhotocard($actor, $id, is_array($file) ? $file : [], $examNo, $note);
            Response::success($result, 'Candidate photo card uploaded and queued for independent verification.');
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminUploadPhotocard');
        }
    }

    /**
     * GET /api/admin/neco/candidates/:id/photocard
     */
    public function adminStreamCandidatePhotocard(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.view');
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $disposition = strtolower(trim((string)$request->query('download', '0'))) === '1' ? 'attachment' : 'inline';
            $file = $this->adminFulfilmentService->getCandidatePhotocardForStaff($actor, $id);
            ResultDocumentService::streamUploadedFile($file['doc'], $file['path'], $disposition);
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminStreamPhotocard');
        }
    }

    /**
     * POST /api/admin/neco/candidates/:id/verify-photocard
     */
    public function adminVerifyCandidatePhotocard(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.verify_result');
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $body = $request->all();
            $decision = (string)($body['decision'] ?? '');
            $notes = (string)($body['notes'] ?? $body['verification_notes'] ?? '');
            $detail = $this->adminFulfilmentService->verifyCandidatePhotocard($actor, $id, $decision, $notes);
            $msg = strtolower(trim($decision)) === 'verify'
                ? 'Candidate photo card verified and ready for senior release approval.'
                : 'Candidate photo card rejected; re-upload requested.';
            Response::success($detail, $msg);
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminVerifyPhotocard');
        }
    }

    /**
     * POST /api/admin/neco/batches/:id/approve-completion
     */
    public function adminApproveCompletion(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.approve');
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $body = $request->all();
            $candidateId = isset($body['candidate_id']) ? (string)$body['candidate_id'] : null;
            $notes = (string)($body['notes'] ?? '');
            $result = $this->adminFulfilmentService->approveCompletion($actor, $id, $candidateId, $notes);
            $msg = !empty($result['approval']['batch_completed'])
                ? 'NECO batch approved, completed, and photo cards released.'
                : 'Candidate milestone approved and photo card released.';
            Response::success($result, $msg);
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminApproveCompletion');
        }
    }

    /**
     * POST /api/admin/neco/batches/:id/reject
     */
    public function adminRejectBatch(Request $request): void
    {
        $actor = Auth::requirePermission($request, 'manual_fulfilment.reject');
        $this->ensureNecoSchema();
        try {
            $id = trim((string)$request->param('id', ''));
            $body = $request->all();
            $reason = (string)($body['reason'] ?? '');
            $result = $this->adminFulfilmentService->rejectAndRefundBatch($actor, $id, $reason);
            Response::success($result, 'NECO batch rejected and refunded to customer wallet.');
        } catch (Throwable $e) {
            $this->handleAdminFulfilmentException($e, 'NecoAdminRejectBatch');
        }
    }

    // -------------------------------------------------------------------------
    // PHASE 6: CUSTOMER & SCHOOL TRACKING, SECURE ZIP DOWNLOADS & NOTIFICATIONS
    // -------------------------------------------------------------------------

    private function handleTrackingException(Throwable $e, string $context): never
    {
        $decoded = NecoCustomerTrackingService::decodeException($e);
        if ($decoded['status'] >= 500) {
            Security::logPrivateError($context, $e);
        }
        Response::error($decoded['message'], $decoded['status'], !empty($decoded['meta']) ? $decoded['meta'] : null, $decoded['code']);
    }

    private function streamZipAndCleanup(array $zipResult, array $actor): void
    {
        $zipPath = (string)$zipResult['path'];
        try {
            if (!is_file($zipPath) || (@filesize($zipPath) ?: 0) <= 0) {
                Response::error('Failed to prepare photo cards archive.', 500, null, 'ZIP_MISSING');
            }

            $this->trackingService->recordDownloadActivity(
                $actor,
                (string)$actor['id'],
                (string)$zipResult['download_type'],
                [
                    'batch_id' => $zipResult['batch_id'] ?? null,
                    'item_count' => (int)($zipResult['item_count'] ?? 1),
                    'reference' => (string)($zipResult['reference'] ?? ''),
                    'sha256_verified' => true,
                ]
            );

            $safeName = preg_replace('/[^A-Za-z0-9._-]/', '_', (string)$zipResult['filename']) ?: 'neco_photocards.zip';
            $size = (int)filesize($zipPath);
            while (ob_get_level() > 0) {
                ob_end_clean();
            }
            header('Content-Type: application/zip');
            header("Content-Disposition: attachment; filename=\"{$safeName}\"");
            header('Cache-Control: private, no-store, no-cache, must-revalidate, max-age=0');
            header('Pragma: no-cache');
            header('X-Content-Type-Options: nosniff');
            header('Content-Length: ' . $size);
            readfile($zipPath);
        } finally {
            if ($zipPath !== '' && is_file($zipPath)) {
                @unlink($zipPath);
            }
        }
        exit;
    }

    /**
     * GET /api/neco/tracking/overview
     * Unified customer individual & school bulk tracking history (strictly owned records, zero cost leaks).
     */
    public function getTrackingOverview(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $this->ensureNecoSchema();
        try {
            $overview = $this->trackingService->getTrackingOverview($user);
            Response::success($overview, 'NECO tracking overview retrieved.');
        } catch (Throwable $e) {
            $this->handleTrackingException($e, 'NecoGetTrackingOverview');
        }
    }

    /**
     * GET /api/neco/notifications
     * Strictly owned NECO lifecycle notification history.
     */
    public function listNecoNotifications(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $this->ensureNecoSchema();
        try {
            $limit = (int)$request->query('limit', 40);
            $items = $this->trackingService->listUserNecoNotifications($user, $limit);
            Response::success(['notifications' => $items, 'count' => count($items)], 'NECO notifications retrieved.');
        } catch (Throwable $e) {
            $this->handleTrackingException($e, 'NecoListNotifications');
        }
    }

    /**
     * GET /api/neco/batches/:id/photocards-zip
     * Streams a ZIP archive containing only verified & released photo cards for an owned batch.
     */
    public function downloadBatchPhotocardsZip(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $this->ensureNecoSchema();
        $batchIdOrRef = trim((string)$request->param('id', ''));
        if ($batchIdOrRef === '') {
            Response::error('Batch ID or reference is required.', 400);
        }
        try {
            $zipResult = $this->trackingService->buildReleasedPhotocardsZip($user, $batchIdOrRef, []);
            $this->streamZipAndCleanup($zipResult, $user);
        } catch (Throwable $e) {
            $this->handleTrackingException($e, 'NecoDownloadBatchPhotocardsZip');
        }
    }

    /**
     * POST /api/neco/photocards/download-zip
     * Streams a ZIP archive for multiple selected owned candidates (individual or within a batch).
     */
    public function downloadMultiPhotocardsZip(Request $request): void
    {
        $user = Auth::requireAuth($request);
        $this->ensureNecoSchema();
        $body = $request->getBody();
        $candidateIds = is_array($body['candidate_ids'] ?? null) ? $body['candidate_ids'] : [];
        $batchId = isset($body['batch_id']) && trim((string)$body['batch_id']) !== ''
            ? trim((string)$body['batch_id'])
            : null;
        try {
            $zipResult = $this->trackingService->buildReleasedPhotocardsZip($user, $batchId, $candidateIds);
            $this->streamZipAndCleanup($zipResult, $user);
        } catch (Throwable $e) {
            $this->handleTrackingException($e, 'NecoDownloadMultiPhotocardsZip');
        }
    }
}


