<?php
/**
 * @file NecoValidationService.php
 * Centralized NECO NCEE Candidate Validation, Normalization & Formula Safety Service.
 *
 * Shared across individual, manual bulk row entry, Excel/CSV import, and passport matching.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use Hambak\Core\Encryption;
use HambakTech\Core\Database;
use Throwable;

class NecoValidationService
{
    public const ALLOWED_ZONES = ['NC', 'NE', 'NW', 'SE', 'SS', 'SW'];

    public const NIGERIA_STATES = [
        'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
        'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT Abuja', 'Gombe',
        'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara',
        'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau',
        'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
    ];

    public const ZONE_BY_STATE = [
        'Benue' => 'NC', 'FCT Abuja' => 'NC', 'Kogi' => 'NC', 'Kwara' => 'NC', 'Nasarawa' => 'NC', 'Niger' => 'NC', 'Plateau' => 'NC',
        'Adamawa' => 'NE', 'Bauchi' => 'NE', 'Borno' => 'NE', 'Gombe' => 'NE', 'Taraba' => 'NE', 'Yobe' => 'NE',
        'Jigawa' => 'NW', 'Kaduna' => 'NW', 'Kano' => 'NW', 'Katsina' => 'NW', 'Kebbi' => 'NW', 'Sokoto' => 'NW', 'Zamfara' => 'NW',
        'Abia' => 'SE', 'Anambra' => 'SE', 'Ebonyi' => 'SE', 'Enugu' => 'SE', 'Imo' => 'SE',
        'Akwa Ibom' => 'SS', 'Bayelsa' => 'SS', 'Cross River' => 'SS', 'Delta' => 'SS', 'Edo' => 'SS', 'Rivers' => 'SS',
        'Ekiti' => 'SW', 'Lagos' => 'SW', 'Ogun' => 'SW', 'Ondo' => 'SW', 'Osun' => 'SW', 'Oyo' => 'SW',
    ];

    private Database $db;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
    }

    /**
     * Checks whether a raw string starts with spreadsheet formula triggers (=, +, -, @, tab, CR).
     */
    public static function hasSpreadsheetFormulaPrefix(string $value, bool $allowLeadingPlusPhone = false): bool
    {
        if ($value === '') {
            return false;
        }
        $first = $value[0];
        if ($first === "\t" || $first === "\r") {
            return true;
        }
        $trimmed = ltrim($value);
        if ($trimmed === '') {
            return false;
        }
        if ($allowLeadingPlusPhone && preg_match('/^\+[0-9][0-9\s\-()]{5,20}$/', $trimmed)) {
            return false;
        }
        return in_array($trimmed[0], ['=', '+', '-', '@'], true);
    }

    /**
     * Neutralizes a scalar cell before CSV export so Excel / Sheets cannot interpret formulas.
     */
    public static function csvSafeCell(mixed $value): string
    {
        $s = str_replace(["\0", "\r\n", "\r", "\n"], ['', ' ', ' ', ' '], (string)($value ?? ''));
        if ($s !== '' && (in_array($s[0], ['=', '+', '-', '@', "\t", "\r"], true) || preg_match('/^\s+[=+\-@]/', $s))) {
            return "'" . $s;
        }
        return $s;
    }

    public static function normalizeNigeriaState(?string $raw): string
    {
        $clean = trim(str_replace("\0", '', (string)$raw));
        if ($clean === '') {
            return '';
        }

        $lower = strtolower(preg_replace('/\s+/', ' ', $clean) ?? $clean);
        $lowerNoState = preg_replace('/\s+state$/i', '', $lower) ?? $lower;
        $compact = str_replace(['-', '_', '.'], ' ', trim($lowerNoState));
        $compact = preg_replace('/\s+/', ' ', $compact) ?? $compact;

        $aliases = [
            'fct' => 'FCT Abuja',
            'abuja' => 'FCT Abuja',
            'fct abuja' => 'FCT Abuja',
            'federal capital territory' => 'FCT Abuja',
            'nassarawa' => 'Nasarawa',
            'akwaibom' => 'Akwa Ibom',
            'crossriver' => 'Cross River',
        ];
        if (isset($aliases[$compact])) {
            return $aliases[$compact];
        }

        foreach (self::NIGERIA_STATES as $canonical) {
            if (strtolower($canonical) === $compact) {
                return $canonical;
            }
        }

        return $clean;
    }

    public static function isOfficialNigeriaState(string $state): bool
    {
        return in_array($state, self::NIGERIA_STATES, true);
    }

    public static function normalizeGender(mixed $value): ?string
    {
        $g = strtoupper(trim((string)$value));
        if ($g === 'MALE') {
            $g = 'M';
        } elseif ($g === 'FEMALE') {
            $g = 'F';
        }
        return in_array($g, ['M', 'F'], true) ? $g : null;
    }

    /**
     * Normalizes ISO dates (YYYY-MM-DD), DD/MM/YYYY, DD-MM-YYYY, or Excel serial numbers into YYYY-MM-DD.
     */
    public static function normalizeDate(mixed $value): ?string
    {
        if (is_int($value) || is_float($value) || (is_string($value) && preg_match('/^\d{4,6}(\.\d+)?$/', trim($value)))) {
            $serial = (float)$value;
            if ($serial >= 30000 && $serial <= 70000) {
                $unix = (int)round(($serial - 25569) * 86400);
                $iso = gmdate('Y-m-d', $unix);
                if (self::isValidPastIsoDate($iso)) {
                    return $iso;
                }
            }
        }

        $s = trim((string)$value);
        if ($s === '') {
            return null;
        }

        if (preg_match('/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s.*)?$/', $s, $m)) {
            $iso = sprintf('%04d-%02d-%02d', (int)$m[1], (int)$m[2], (int)$m[3]);
            return self::isValidPastIsoDate($iso) ? $iso : null;
        }

        if (preg_match('/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/', $s, $m)) {
            $day = (int)$m[1];
            $month = (int)$m[2];
            $year = (int)$m[3];
            $iso = sprintf('%04d-%02d-%02d', $year, $month, $day);
            return self::isValidPastIsoDate($iso) ? $iso : null;
        }

        return null;
    }

    public static function isValidPastIsoDate(string $iso): bool
    {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $iso, $m)) {
            return false;
        }
        $year = (int)$m[1];
        $month = (int)$m[2];
        $day = (int)$m[3];
        if ($year < 1995 || !checkdate($month, $day, $year)) {
            return false;
        }
        return strtotime($iso) <= time();
    }

    public static function computeAgeOnDate(string $dobIso, string $refDateIso): ?int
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

    /**
     * Preloads session centres, active Unity Colleges, and existing non-draft NIN hashes
     * so 500-candidate batch validation executes cleanly without N+1 database queries.
     */
    public function buildSessionValidationContext(array $session, ?string $batchId = null, array $defaults = []): array
    {
        $sessionId = (string)$session['id'];

        $centres = $this->db->fetchAll(
            'SELECT id, session_id, centre_code, centre_name, country, state, lga, max_capacity, hambak_committed_count, portal_status, is_active
             FROM neco_exam_centres
             WHERE session_id = :sid',
            ['sid' => $sessionId]
        );
        $centresById = [];
        $centresByCode = [];
        $centresByName = [];
        $hasActiveCentres = false;
        foreach ($centres as $c) {
            $idKey = (string)$c['id'];
            $centresById[$idKey] = $c;
            $codeKey = strtoupper(trim((string)($c['centre_code'] ?? '')));
            if ($codeKey !== '') {
                $centresByCode[$codeKey] = $c;
            }
            $nameKey = strtolower(trim((string)($c['centre_name'] ?? '')));
            if ($nameKey !== '') {
                $centresByName[$nameKey][] = $c;
            }
            if (!empty($c['is_active']) && !in_array((string)($c['portal_status'] ?? ''), ['full_locked', 'inactive'], true)) {
                $hasActiveCentres = true;
            }
        }

        $colleges = $this->db->fetchAll(
            'SELECT id, college_code, name, geopolitical_zone, state, gender_policy, is_active
             FROM neco_unity_colleges'
        );
        $collegesById = [];
        $collegesByCode = [];
        $collegesByName = [];
        foreach ($colleges as $col) {
            $collegesById[(string)$col['id']] = $col;
            $cCode = strtoupper(trim((string)($col['college_code'] ?? '')));
            if ($cCode !== '') {
                $collegesByCode[$cCode] = $col;
            }
            $cName = strtolower(trim((string)($col['name'] ?? '')));
            if ($cName !== '') {
                $collegesByName[$cName] = $col;
            }
        }

        $ninRows = $this->db->fetchAll(
            'SELECT id, batch_id, nin_hash, application_status
             FROM neco_candidates
             WHERE session_id = :sid
               AND nin_hash IS NOT NULL
               AND nin_hash <> ""
               AND application_status NOT IN ("cancelled", "rejected")',
            ['sid' => $sessionId]
        );
        $existingNinHashes = [];
        foreach ($ninRows as $nr) {
            $hash = (string)$nr['nin_hash'];
            // Only flag submitted/paid records or candidates inside the same active draft batch
            $isSubmitted = (string)($nr['application_status'] ?? 'draft') !== 'draft';
            $isSameBatch = $batchId !== null && (string)($nr['batch_id'] ?? '') === $batchId;
            if ($isSubmitted || $isSameBatch) {
                $existingNinHashes[$hash] = (string)$nr['id'];
            }
        }

        return [
            'session' => $session,
            'batch_id' => $batchId,
            'centres_by_id' => $centresById,
            'centres_by_code' => $centresByCode,
            'centres_by_name' => $centresByName,
            'has_active_centres' => $hasActiveCentres,
            'colleges_by_id' => $collegesById,
            'colleges_by_code' => $collegesByCode,
            'colleges_by_name' => $collegesByName,
            'existing_nin_hashes' => $existingNinHashes,
            'defaults' => $defaults,
        ];
    }

    /**
     * Evaluates a school bulk candidate payload into normalized fields + validation_status + field errors.
     *
     * @param array<string, mixed> $input
     * @param array<string, mixed> $context
     * @param array<string, int|string> $seenBatchNins Mutable map (passed by ref across batch rows)
     * @param string|null $existingCandidateId Candidate ID when editing an existing row
     * @param array<string, mixed>|null $existingRow Existing DB row when editing
     * @return array<string, mixed>
     */
    public function validateBulkCandidate(
        array $input,
        array $context,
        array &$seenBatchNins = [],
        ?string $existingCandidateId = null,
        ?array $existingRow = null
    ): array {
        $errors = [];
        $session = $context['session'];
        $defaults = is_array($context['defaults'] ?? null) ? $context['defaults'] : [];

        $checkFormula = static function (string $field, string $val, bool $isPhone = false) use (&$errors): void {
            if ($val !== '' && self::hasSpreadsheetFormulaPrefix($val, $isPhone)) {
                $errors[$field] = "{$field} contains disallowed spreadsheet formula prefix characters.";
            }
        };

        $serialNo = trim((string)($input['serial_no'] ?? ($existingRow['serial_no'] ?? '')));
        if ($serialNo !== '') {
            $checkFormula('serial_no', $serialNo);
            if (mb_strlen($serialNo) > 40) {
                $errors['serial_no'] = 'serial_no exceeds 40 characters.';
            }
        }

        $surname = trim((string)($input['surname'] ?? ($existingRow['surname'] ?? '')));
        $firstName = trim((string)($input['first_name'] ?? ($existingRow['first_name'] ?? '')));
        $middleName = trim((string)($input['middle_name'] ?? ($existingRow['middle_name'] ?? '')));
        $checkFormula('surname', $surname);
        $checkFormula('first_name', $firstName);
        $checkFormula('middle_name', $middleName);

        if ($surname === '' || mb_strlen($surname) > 100) {
            $errors['surname'] = $surname === '' ? 'Surname is required.' : 'Surname exceeds 100 characters.';
        }
        if ($firstName === '' || mb_strlen($firstName) > 100) {
            $errors['first_name'] = $firstName === '' ? 'First name is required.' : 'First name exceeds 100 characters.';
        }
        if ($middleName !== '' && mb_strlen($middleName) > 100) {
            $errors['middle_name'] = 'Middle name exceeds 100 characters.';
        }

        $genderRaw = trim((string)($input['gender'] ?? ($existingRow['gender'] ?? '')));
        $checkFormula('gender', $genderRaw);
        $gender = self::normalizeGender($genderRaw);
        if ($gender === null) {
            $errors['gender'] = 'Gender must be M (Male) or F (Female).';
        }

        $dobInput = $input['date_of_birth'] ?? ($existingRow['date_of_birth'] ?? '');
        if (is_string($dobInput)) {
            $checkFormula('date_of_birth', trim($dobInput));
        }
        $dob = self::normalizeDate($dobInput);
        if ($dob === null) {
            $errors['date_of_birth'] = 'Date of birth must be a valid past YYYY-MM-DD date.';
        } elseif (!empty($session['age_cutoff_date'])) {
            $age = self::computeAgeOnDate($dob, (string)$session['age_cutoff_date']);
            if ($age !== null && $age < 10) {
                $errors['date_of_birth'] = sprintf(
                    'Candidate DOB %s will be %d years old by %s (minimum 10 years required).',
                    $dob,
                    max(0, $age),
                    (string)$session['age_cutoff_date']
                );
            }
        }

        // State & LGA of origin / residence
        $stateOrigin = self::normalizeNigeriaState((string)($input['state_of_origin'] ?? ($existingRow['state_of_origin'] ?? '')));
        $lgaOrigin = trim((string)($input['lga_of_origin'] ?? ($existingRow['lga_of_origin'] ?? '')));
        $resState = self::normalizeNigeriaState((string)($input['residence_state'] ?? ($existingRow['residence_state'] ?? '')));
        $resLga = trim((string)($input['residence_lga'] ?? ($existingRow['residence_lga'] ?? '')));
        $checkFormula('state_of_origin', $stateOrigin);
        $checkFormula('lga_of_origin', $lgaOrigin);
        $checkFormula('residence_state', $resState);
        $checkFormula('residence_lga', $resLga);

        if ($stateOrigin === '' || mb_strlen($stateOrigin) > 100) {
            $errors['state_of_origin'] = 'State of origin is required.';
        }
        if ($lgaOrigin === '' || mb_strlen($lgaOrigin) > 100) {
            $errors['lga_of_origin'] = 'LGA of origin is required.';
        }

        // School / Address / Guardian / Disability
        $primarySchool = trim((string)($input['primary_school_name'] ?? ($existingRow['primary_school_name'] ?? ($defaults['primary_school_name'] ?? ''))));
        $contactAddress = trim((string)($input['contact_address'] ?? ($existingRow['contact_address'] ?? ($defaults['contact_address'] ?? ''))));
        $guardianName = trim((string)($input['guardian_name'] ?? ($existingRow['guardian_name'] ?? '')));
        $guardianPhone = trim((string)($input['guardian_phone'] ?? ($input['parent_phone'] ?? ($existingRow['guardian_phone'] ?? ''))));
        $guardianEmail = trim((string)($input['guardian_email'] ?? ($existingRow['guardian_email'] ?? '')));
        $disability = trim((string)($input['disability_status'] ?? ($existingRow['disability_status'] ?? 'None')));
        if ($disability === '') {
            $disability = 'None';
        }

        $checkFormula('primary_school_name', $primarySchool);
        $checkFormula('contact_address', $contactAddress);
        $checkFormula('guardian_name', $guardianName);
        $checkFormula('parent_phone', $guardianPhone, true);
        $checkFormula('guardian_email', $guardianEmail);
        $checkFormula('disability_status', $disability);

        if ($primarySchool === '' || mb_strlen($primarySchool) > 255) {
            $errors['primary_school_name'] = $primarySchool === '' ? 'Primary school name is required.' : 'Primary school name exceeds 255 characters.';
        }
        if (mb_strlen($contactAddress) > 1000) {
            $errors['contact_address'] = 'Contact address exceeds 1000 characters.';
        }
        if ($guardianPhone !== '') {
            $digits = preg_replace('/\D+/', '', $guardianPhone) ?: '';
            if (strlen($digits) < 10 || mb_strlen($guardianPhone) > 30) {
                $errors['guardian_phone'] = 'Parent/guardian phone must contain at least 10 digits (max 30 chars).';
            }
        }
        if ($guardianEmail !== '' && !filter_var($guardianEmail, FILTER_VALIDATE_EMAIL)) {
            $errors['guardian_email'] = 'Parent/guardian email address is invalid.';
        }
        if (mb_strlen($disability) > 80) {
            $errors['disability_status'] = 'Disability status exceeds 80 characters.';
        }

        // NIN handling (optional unless configured in session metadata; encrypted at rest + duplicate detection)
        $sessionMeta = is_string($session['metadata'] ?? null)
            ? (json_decode((string)$session['metadata'], true) ?: [])
            : (is_array($session['metadata'] ?? null) ? $session['metadata'] : []);
        $ninRequired = !empty($sessionMeta['require_nin']);

        $rawNin = trim((string)($input['nin'] ?? ''));
        $ninEncrypted = $existingRow['nin_encrypted'] ?? null;
        $ninLast4 = $existingRow['nin_last4'] ?? null;
        $ninHash = $existingRow['nin_hash'] ?? null;
        if ($rawNin !== '') {
            $checkFormula('nin', $rawNin);
            if (!preg_match('/^\d{11}$/', $rawNin)) {
                $errors['nin'] = 'NIN must be exactly 11 numeric digits.';
            } else {
                try {
                    $ninEncrypted = Encryption::encrypt($rawNin);
                    $ninLast4 = substr($rawNin, -4);
                    $ninHash = hash('sha256', $rawNin);
                } catch (Throwable $e) {
                    $errors['nin'] = 'Identity encryption subsystem is unavailable.';
                }
            }
        } elseif ($ninRequired && empty($ninHash)) {
            $errors['nin'] = 'Candidate NIN is required for this examination session.';
        }

        if ($ninHash !== null && $ninHash !== '') {
            if (isset($seenBatchNins[$ninHash])) {
                $errors['nin'] = 'Duplicate NIN detected within this batch import (' . $seenBatchNins[$ninHash] . ').';
            } else {
                $existingOwnerCand = $context['existing_nin_hashes'][$ninHash] ?? null;
                if ($existingOwnerCand !== null && $existingOwnerCand !== $existingCandidateId) {
                    $errors['nin'] = 'Candidate NIN already exists in this NECO examination session.';
                } else {
                    $seenBatchNins[$ninHash] = $serialNo !== '' ? ('serial ' . $serialNo) : 'earlier row';
                }
            }
        }

        // Exam centre resolution (by exam_centre_id or exam_centre_code or exact centre_name)
        $examCountry = trim((string)($input['exam_country'] ?? ($existingRow['exam_country'] ?? ($defaults['exam_country'] ?? 'Nigeria')))) ?: 'Nigeria';
        $examState = self::normalizeNigeriaState((string)($input['exam_state'] ?? ($existingRow['exam_state'] ?? ($defaults['exam_state'] ?? ''))));
        $examLga = trim((string)($input['exam_lga'] ?? ($existingRow['exam_lga'] ?? ($defaults['exam_lga'] ?? ''))));
        $examNeighbourhood = trim((string)($input['exam_neighbourhood'] ?? ($existingRow['exam_neighbourhood'] ?? '')));
        $checkFormula('exam_state', $examState);
        $checkFormula('exam_lga', $examLga);
        $checkFormula('exam_neighbourhood', $examNeighbourhood);

        $rawCentreId = trim((string)($input['exam_centre_id'] ?? ($existingRow['exam_centre_id'] ?? '')));
        $rawCentreCode = strtoupper(trim((string)($input['exam_centre_code'] ?? '')));
        if ($rawCentreCode !== '') {
            $checkFormula('exam_centre_code', $rawCentreCode);
        }

        $resolvedCentre = null;
        if ($rawCentreCode !== '') {
            $resolvedCentre = $context['centres_by_code'][$rawCentreCode] ?? null;
            if (!$resolvedCentre) {
                $nameMatches = $context['centres_by_name'][strtolower($rawCentreCode)] ?? [];
                if (count($nameMatches) === 1) {
                    $resolvedCentre = $nameMatches[0];
                }
            }
            if (!$resolvedCentre) {
                $errors['exam_centre_code'] = "Exam centre code '{$rawCentreCode}' was not found for this exam session.";
            }
        } elseif ($rawCentreId !== '') {
            $resolvedCentre = $context['centres_by_id'][$rawCentreId] ?? null;
            if (!$resolvedCentre) {
                $errors['exam_centre_id'] = 'Selected exam centre is invalid for this exam session.';
            }
        } elseif (!empty($context['has_active_centres'])) {
            $errors['exam_centre_id'] = 'An active examination centre (ID or exam_centre_code) is required.';
        }

        $finalCentreId = null;
        if ($resolvedCentre !== null) {
            if (empty($resolvedCentre['is_active']) || in_array((string)($resolvedCentre['portal_status'] ?? ''), ['full_locked', 'inactive'], true)) {
                $errors[$rawCentreCode !== '' ? 'exam_centre_code' : 'exam_centre_id'] = 'Selected examination centre is locked, full, or inactive.';
            } elseif (
                $resolvedCentre['max_capacity'] !== null
                && (int)$resolvedCentre['hambak_committed_count'] >= (int)$resolvedCentre['max_capacity']
            ) {
                $errors[$rawCentreCode !== '' ? 'exam_centre_code' : 'exam_centre_id'] = 'Selected examination centre has reached capacity.';
            } else {
                $finalCentreId = (string)$resolvedCentre['id'];
                if ($examState === '') {
                    $examState = self::normalizeNigeriaState((string)$resolvedCentre['state']);
                }
                if ($examLga === '') {
                    $examLga = (string)$resolvedCentre['lga'];
                }
                if (!empty($resolvedCentre['country'])) {
                    $examCountry = (string)$resolvedCentre['country'];
                }
            }
        }

        // 6 Federal Unity College choices (ID or code, 1 per geopolitical zone NC..SW)
        $collegeZoneColumns = [
            'NC' => ['id_col' => 'choice_nc_college_id', 'code_col' => 'choice_nc_code'],
            'NE' => ['id_col' => 'choice_ne_college_id', 'code_col' => 'choice_ne_code'],
            'NW' => ['id_col' => 'choice_nw_college_id', 'code_col' => 'choice_nw_code'],
            'SE' => ['id_col' => 'choice_se_college_id', 'code_col' => 'choice_se_code'],
            'SS' => ['id_col' => 'choice_ss_college_id', 'code_col' => 'choice_ss_code'],
            'SW' => ['id_col' => 'choice_sw_college_id', 'code_col' => 'choice_sw_code'],
        ];
        $collegeValues = [];
        foreach ($collegeZoneColumns as $meta) {
            $collegeValues[$meta['id_col']] = $existingRow[$meta['id_col']] ?? null;
        }

        // Support school_choices array if passed by frontend modal/form
        if (is_array($input['school_choices'] ?? null)) {
            $seenZones = [];
            foreach ($input['school_choices'] as $ch) {
                if (!is_array($ch)) {
                    continue;
                }
                $z = strtoupper(trim((string)($ch['geopolitical_zone'] ?? ($ch['zone'] ?? ''))));
                $cid = trim((string)($ch['college_id'] ?? ($ch['school_id'] ?? '')));
                if (!isset($collegeZoneColumns[$z])) {
                    continue;
                }
                if (isset($seenZones[$z])) {
                    $errors["choice_{$z}"] = "Duplicate school preference zone '{$z}'.";
                    continue;
                }
                $seenZones[$z] = true;
                $input[$collegeZoneColumns[$z]['id_col']] = $cid;
            }
        }

        $seenCollegeIds = [];
        foreach ($collegeZoneColumns as $zone => $meta) {
            $idCol = $meta['id_col'];
            $codeCol = $meta['code_col'];
            $rawId = trim((string)($input[$idCol] ?? ''));
            $rawCode = strtoupper(trim((string)($input[$codeCol] ?? '')));
            if ($rawCode !== '') {
                $checkFormula($codeCol, $rawCode);
            }

            $college = null;
            if ($rawCode !== '') {
                $college = $context['colleges_by_code'][$rawCode] ?? ($context['colleges_by_name'][strtolower($rawCode)] ?? null);
                if (!$college) {
                    $errors[$codeCol] = "Unity College code '{$rawCode}' for zone {$zone} was not found.";
                    $collegeValues[$idCol] = null;
                    continue;
                }
            } elseif ($rawId !== '') {
                $college = $context['colleges_by_id'][$rawId] ?? null;
                if (!$college) {
                    $errors[$idCol] = "Selected Unity College for zone {$zone} is invalid.";
                    $collegeValues[$idCol] = null;
                    continue;
                }
            } elseif (!empty($collegeValues[$idCol])) {
                $college = $context['colleges_by_id'][(string)$collegeValues[$idCol]] ?? null;
            }

            if ($college !== null) {
                if (empty($college['is_active'])) {
                    $errors[$rawCode !== '' ? $codeCol : $idCol] = "Unity College for zone {$zone} is inactive.";
                    $collegeValues[$idCol] = null;
                } elseif (strtoupper((string)$college['geopolitical_zone']) !== $zone) {
                    $errors[$rawCode !== '' ? $codeCol : $idCol] = "Unity College '{$college['name']}' does not belong to zone {$zone}.";
                    $collegeValues[$idCol] = null;
                } elseif (isset($seenCollegeIds[(string)$college['id']])) {
                    $errors[$rawCode !== '' ? $codeCol : $idCol] = 'Duplicate Unity College selection is not permitted.';
                    $collegeValues[$idCol] = null;
                } else {
                    $seenCollegeIds[(string)$college['id']] = true;
                    $collegeValues[$idCol] = (string)$college['id'];
                }
            } else {
                // Require 6 choices if Unity Colleges exist in DB, unless explicitly empty batch draft setup
                if (!empty($context['colleges_by_id'])) {
                    $errors[$rawCode !== '' || array_key_exists($codeCol, $input) ? $codeCol : $idCol] = "Select 1 Unity College for geopolitical zone {$zone}.";
                }
            }
        }

        // Passport metadata (document_ref OR expected passport_filename)
        $passportRef = trim((string)($input['passport_document_ref'] ?? ($existingRow['passport_document_ref'] ?? '')));
        $passportFilename = trim((string)($input['passport_filename'] ?? ($existingRow['passport_filename'] ?? '')));
        $passportSha256 = trim((string)($input['passport_sha256'] ?? ($existingRow['passport_sha256'] ?? '')));

        if ($passportFilename !== '') {
            $checkFormula('passport_filename', $passportFilename);
            $passportFilename = basename(str_replace('\\', '/', $passportFilename));
            if (mb_strlen($passportFilename) > 255) {
                $errors['passport_filename'] = 'passport_filename exceeds 255 characters.';
            }
        }

        $validationErrorsList = [];
        foreach ($errors as $f => $msg) {
            $validationErrorsList[] = ['field' => (string)$f, 'message' => (string)$msg];
        }

        if (!empty($errors)) {
            $validationStatus = 'invalid';
        } elseif ($passportRef === '') {
            $validationStatus = 'needs_passport';
        } else {
            $validationStatus = 'valid';
        }

        return array_merge($collegeValues, [
            'serial_no' => $serialNo !== '' ? mb_substr($serialNo, 0, 40) : null,
            'surname' => mb_substr($surname, 0, 100),
            'first_name' => mb_substr($firstName, 0, 100),
            'middle_name' => $middleName !== '' ? mb_substr($middleName, 0, 100) : null,
            'gender' => $gender ?? 'M',
            'date_of_birth' => $dob ?? '2015-01-01',
            'nin_encrypted' => $ninEncrypted,
            'nin_last4' => $ninLast4,
            'nin_hash' => $ninHash,
            'state_of_origin' => mb_substr($stateOrigin, 0, 100),
            'lga_of_origin' => mb_substr($lgaOrigin, 0, 100),
            'residence_state' => mb_substr($resState, 0, 100),
            'residence_lga' => mb_substr($resLga, 0, 100),
            'primary_school_name' => mb_substr($primarySchool, 0, 255),
            'contact_address' => $contactAddress !== '' ? $contactAddress : null,
            'guardian_name' => $guardianName !== '' ? mb_substr($guardianName, 0, 191) : null,
            'guardian_phone' => $guardianPhone !== '' ? mb_substr($guardianPhone, 0, 30) : null,
            'guardian_email' => $guardianEmail !== '' ? mb_substr($guardianEmail, 0, 191) : null,
            'disability_status' => mb_substr($disability, 0, 80),
            'exam_country' => mb_substr($examCountry, 0, 100),
            'exam_state' => mb_substr($examState, 0, 100),
            'exam_lga' => mb_substr($examLga, 0, 100),
            'exam_neighbourhood' => mb_substr($examNeighbourhood, 0, 150),
            'exam_centre_id' => $finalCentreId,
            'passport_document_ref' => $passportRef !== '' ? $passportRef : null,
            'passport_filename' => $passportFilename !== '' ? $passportFilename : null,
            'passport_sha256' => $passportSha256 !== '' ? $passportSha256 : null,
            'validation_status' => $validationStatus,
            'validation_errors' => $validationErrorsList,
            'validation_errors_json' => json_encode($validationErrorsList, JSON_UNESCAPED_SLASHES),
            'errors_map' => $errors,
        ]);
    }
}
