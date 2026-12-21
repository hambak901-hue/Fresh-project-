<?php
/**
 * @file IdentityNormalizationService.php
 * Canonical identity payload unwrapping, date normalization, and KYC comparison
 * across 2SureVerify, Veripine, NIN, and BVN verification responses.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use DateTimeImmutable;

class IdentityNormalizationService
{
    /**
     * Safely unwrap nested provider envelopes (data -> data -> user_data / result)
     * while preserving top-level metadata keys such as pdf_base64, pdf_url, bvn, nin, and reference.
     */
    public static function unwrapPayload(array $raw): array
    {
        $layers = [];
        $current = $raw;
        $preservedMatches = null;
        for ($depth = 0; $depth < 5; $depth++) {
            if (!is_array($current)) {
                break;
            }
            $layers[] = $current;
            if (
                $preservedMatches === null
                && isset($current['matched_records'])
                && is_array($current['matched_records'])
                && array_is_list($current['matched_records'])
                && count($current['matched_records']) > 1
            ) {
                $preservedMatches = $current['matched_records'];
            }
            if (isset($current['user_data']) && is_array($current['user_data']) && !empty($current['user_data'])) {
                $current = $current['user_data'];
                continue;
            }
            if (
                isset($current['matches'])
                && is_array($current['matches'])
                && array_is_list($current['matches'])
                && isset($current['matches'][0])
                && is_array($current['matches'][0])
            ) {
                if ($preservedMatches === null && count($current['matches']) > 1) {
                    $preservedMatches = $current['matches'];
                }
                $current = $current['matches'][0];
                continue;
            }
            if (isset($current['data']) && is_array($current['data']) && !empty($current['data'])) {
                if (array_is_list($current['data']) && isset($current['data'][0]) && is_array($current['data'][0])) {
                    if ($preservedMatches === null && count($current['data']) > 1) {
                        $preservedMatches = $current['data'];
                    }
                    $current = $current['data'][0];
                } else {
                    $current = $current['data'];
                }
                continue;
            }
            if ($depth === 0 && isset($current['result']) && is_array($current['result']) && !empty($current['result'])) {
                $current = $current['result'];
                continue;
            }
            break;
        }

        $merged = [];
        foreach ($layers as $layer) {
            foreach ($layer as $k => $v) {
                if ($v === null || (is_string($v) && trim($v) === '')) {
                    if (!array_key_exists($k, $merged)) {
                        $merged[$k] = $v;
                    }
                    continue;
                }
                if (is_array($v) && in_array($k, ['data', 'user_data', 'result', 'matches'], true)) {
                    continue;
                }
                $merged[$k] = $v;
            }
        }

        if ($preservedMatches !== null && empty($merged['matched_records'])) {
            $merged['matched_records'] = $preservedMatches;
        }

        return $merged;
    }

    /**
     * Extract canonical identity profile fields from any NIN or BVN provider response.
     */
    public static function extractProfile(array $raw, bool $isBvnContext = false): array
    {
        $m = self::unwrapPayload($raw);

        $first = self::pickNonEmpty($m, ['firstname', 'firstName', 'first_name']);
        $middle = self::pickNonEmpty($m, ['middlename', 'middleName', 'middle_name', 'othername', 'otherName', 'other_name', 'otherNames', 'other_names']);
        $surname = self::pickNonEmpty($m, ['surname', 'lastName', 'last_name', 'lastname']);
        $nameOnCard = self::pickNonEmpty($m, ['name_on_card', 'nameOnCard', 'full_name', 'fullName', 'full_legal_name']);

        $parts = array_values(array_filter([$first, $middle, $surname], static fn ($x) => $x !== null && $x !== ''));
        $fullName = !empty($parts) ? implode(' ', $parts) : $nameOnCard;

        $nin = self::pickNonEmpty($m, ['nin', 'NIN']);
        if ($nin === null && !$isBvnContext) {
            $nin = self::pickNonEmpty($m, ['idNumber', 'id_number']);
        }
        $bvn = self::pickNonEmpty($m, ['bvn', 'BVN']);
        if ($bvn === null && $isBvnContext) {
            $bvn = self::pickNonEmpty($m, ['idNumber', 'id_number']);
        }

        $dob = self::pickNonEmpty($m, ['birthdate', 'birthDate', 'birthday', 'dateOfBirth', 'date_of_birth', 'dob']);
        $gender = self::pickNonEmpty($m, ['gender', 'sex']);
        $phone = self::pickNonEmpty($m, ['telephoneno', 'telephoneNo', 'phone', 'phoneNumber', 'phoneNumber1', 'phone_number', 'phone_number_1']);
        $email = self::pickNonEmpty($m, ['email', 'emailAddress', 'email_address']);
        $address = self::pickNonEmpty($m, ['address', 'residence_address', 'residential_address', 'residentialAddress', 'residence_AdressLine1']);
        $state = self::pickNonEmpty($m, ['residence_state', 'state_of_residence', 'stateOfResidence', 'state', 'state_of_origin', 'stateOfOrigin']);
        $lga = self::pickNonEmpty($m, ['residence_lga', 'lga_of_residence', 'lgaOfResidence', 'lga', 'lga_of_origin', 'lgaOfOrigin']);
        $nationality = self::pickNonEmpty($m, ['nationality', 'birthcountry', 'country']);
        $tracking = self::pickNonEmpty($m, ['tracking_id', 'trackingId']);
        $photo = self::normalizePhotoValue(self::pickNonEmpty($m, ['photo', 'base64Image', 'image', 'avatar']));

        $enrollmentBank = self::pickNonEmpty($m, ['enrollment_bank', 'enrollmentBank']);
        $enrollmentBranch = self::pickNonEmpty($m, ['enrollment_branch', 'enrollmentBranch']);
        $watchListed = self::pickNonEmpty($m, ['watch_listed', 'watchListed', 'watchlisted']);
        $levelOfAccount = self::pickNonEmpty($m, ['level_of_account', 'levelOfAccount']);
        $maritalStatus = self::pickNonEmpty($m, ['marital_status', 'maritalStatus']);
        $regDate = self::pickNonEmpty($m, ['registration_date', 'registrationDate']);

        return [
            'merged' => $m,
            'firstname' => $first,
            'middlename' => $middle,
            'surname' => $surname,
            'name_on_card' => $nameOnCard,
            'full_name' => $fullName,
            'nin' => $nin,
            'bvn' => $bvn,
            'birthdate' => $dob,
            'gender' => $gender,
            'telephoneno' => $phone,
            'email' => $email,
            'address' => $address,
            'residence_state' => $state,
            'residence_lga' => $lga,
            'nationality' => $nationality,
            'tracking_id' => $tracking,
            'photo' => $photo,
            'enrollment_bank' => $enrollmentBank,
            'enrollment_branch' => $enrollmentBranch,
            'watch_listed' => $watchListed,
            'level_of_account' => $levelOfAccount,
            'marital_status' => $maritalStatus,
            'registration_date' => $regDate,
        ];
    }

    /**
     * Normalize raw or prefixed portrait values into a clean data URI or URL.
     */
    public static function normalizePhotoValue(?string $raw): ?string
    {
        if ($raw === null) {
            return null;
        }
        $p = trim($raw);
        if ($p === '' || in_array(strtolower($p), ['null', 'undefined', 'n/a'], true)) {
            return null;
        }
        $isUrlOrAsset = str_starts_with($p, 'data:')
            || str_starts_with($p, 'http://')
            || str_starts_with($p, 'https://')
            || str_starts_with($p, '/assets/')
            || str_starts_with($p, '/uploads/');
        if ($isUrlOrAsset) {
            return $p;
        }
        $mime = str_starts_with($p, 'iVBOR') ? 'image/png' : 'image/jpeg';
        return "data:{$mime};base64," . $p;
    }

    /**
     * Parse Nigerian identity date strings unambiguously (NIBSS/NIMC formats).
     */
    public static function parseDateToYmd(?string $rawDate): ?string
    {
        $val = trim((string)$rawDate);
        if ($val === '' || in_array(strtolower($val), ['null', 'undefined', 'n/a', '0000-00-00'], true)) {
            return null;
        }

        // Handle ISO timestamps (e.g. 1990-05-12T00:00:00.000Z) directly when prefixed by YYYY-MM-DD
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/', $val, $m)) {
            if (checkdate((int)$m[2], (int)$m[3], (int)$m[1])) {
                return "{$m[1]}-{$m[2]}-{$m[3]}";
            }
        }

        $formats = [
            '!Y-m-d',
            '!Y/m/d',
            '!d-M-Y',
            '!d M Y',
            '!d-F-Y',
            '!d F Y',
            '!d-m-Y',
            '!d/m/Y',
            '!m/d/Y',
            '!d.m.Y',
            '!Ymd',
        ];

        foreach ($formats as $fmt) {
            $dt = DateTimeImmutable::createFromFormat($fmt, $val);
            if ($dt !== false) {
                $errors = DateTimeImmutable::getLastErrors();
                if (
                    $errors === false
                    || (($errors['warning_count'] ?? 0) === 0 && ($errors['error_count'] ?? 0) === 0)
                ) {
                    return $dt->format('Y-m-d');
                }
            }
        }

        $ts = strtotime($val);
        if ($ts !== false) {
            return date('Y-m-d', $ts);
        }

        return null;
    }

    /**
     * Tokenize a person's full name for fair, strict comparison (strips honorifics/punctuation).
     *
     * @return string[]
     */
    public static function tokenizeName(string $name): array
    {
        $clean = strtolower(trim($name));
        $clean = preg_replace('/[^a-z0-9\s]/', ' ', $clean) ?? $clean;
        $clean = preg_replace('/\s+/', ' ', trim($clean)) ?? '';
        if ($clean === '') {
            return [];
        }

        $honorifics = ['mr', 'mrs', 'miss', 'ms', 'dr', 'prof', 'engr', 'alhaji', 'alhaja', 'chief', 'pastor', 'rev'];
        $rawParts = explode(' ', $clean);
        $tokens = [];
        foreach ($rawParts as $p) {
            if (strlen($p) <= 1 || in_array($p, $honorifics, true)) {
                continue;
            }
            $tokens[] = $p;
        }
        return array_values(array_unique($tokens));
    }

    /**
     * Match a candidate name against one or more registry name variants.
     */
    public static function namesMatch(string $candidateName, string ...$registryVariants): bool
    {
        $candTokens = self::tokenizeName($candidateName);
        if (empty($candTokens)) {
            return false;
        }

        foreach ($registryVariants as $regVariant) {
            $regTokens = self::tokenizeName($regVariant);
            if (empty($regTokens)) {
                continue;
            }
            $hits = 0;
            foreach ($candTokens as $ct) {
                if (in_array($ct, $regTokens, true)) {
                    $hits++;
                    continue;
                }
                // Tolerate minor spelling transposition/vowel difference only on longer names (>= 5 chars)
                if (strlen($ct) >= 5) {
                    foreach ($regTokens as $rt) {
                        if (strlen($rt) >= 5 && levenshtein($ct, $rt) === 1) {
                            $hits++;
                            break;
                        }
                    }
                }
            }
            $requiredHits = min(2, count($candTokens), count($regTokens));
            if ($requiredHits > 0 && $hits >= $requiredHits) {
                return true;
            }
        }

        return false;
    }

    /**
     * Evaluate full KYC match between live registry payload and customer submission.
     */
    public static function matchKycIdentity(
        array $providerRes,
        string $submittedLegalName,
        ?string $accountFullName = null,
        ?string $submittedDob = null,
        bool $isBvnContext = false
    ): array {
        $profile = self::extractProfile($providerRes, $isBvnContext);
        $registryFullName = strtolower(trim((string)($profile['full_name'] ?? '')));
        $nameOnCard = strtolower(trim((string)($profile['name_on_card'] ?? '')));
        $registryDobRaw = trim((string)($profile['birthdate'] ?? ''));

        $registryHasName = ($registryFullName !== '' || $nameOnCard !== '');
        $legalMatched = $registryHasName && self::namesMatch($submittedLegalName, $registryFullName, $nameOnCard);

        $accountNameStr = trim((string)$accountFullName);
        if ($accountNameStr === '') {
            $accountMatched = true;
        } else {
            $accountMatched = $registryHasName && self::namesMatch($accountNameStr, $registryFullName, $nameOnCard);
        }

        $dobChecked = false;
        $dobMatched = true;
        $subYmd = self::parseDateToYmd($submittedDob);
        $regYmd = self::parseDateToYmd($registryDobRaw);

        if ($subYmd !== null && $registryDobRaw !== '') {
            $dobChecked = true;
            $dobMatched = ($regYmd !== null && $subYmd === $regYmd);
        }

        $reasonCode = 'matched';
        if (!$registryHasName) {
            $reasonCode = 'incomplete_registry_data';
        } elseif (!$legalMatched || !$accountMatched) {
            $reasonCode = 'name_mismatch';
        } elseif ($dobChecked && !$dobMatched) {
            $reasonCode = 'dob_mismatch';
        }

        $verified = $registryHasName && $legalMatched && $accountMatched && $dobMatched;

        return [
            'verified' => $verified,
            'legal_name_matched' => $legalMatched,
            'account_name_matched' => $accountMatched,
            'name_matched' => $legalMatched,
            'dob_checked' => $dobChecked,
            'dob_matched' => $dobChecked ? $dobMatched : null,
            'registry_has_name' => $registryHasName,
            'registry_name' => $registryFullName !== '' ? $registryFullName : $nameOnCard,
            'reason_code' => $reasonCode,
        ];
    }

    /**
     * Canonical human-readable provider label for admin UI and error messages.
     */
    public static function kycProviderLabel(string $providerId): string
    {
        return match (strtolower(trim($providerId))) {
            'veripine' => 'Veripine',
            '2sureverify' => '2SureVerify',
            'thegreendome' => 'TheGreenDome',
            default => ucfirst(trim($providerId)) ?: 'Selected Provider',
        };
    }

    /**
     * Distinguish genuine "no record found" / "restricted" / "invalid identifier" / "insufficient funds"
     * responses from technical provider errors and timeouts.
     */
    public static function classifyProviderError(string $message, int $httpCode = 0, mixed $raw = null): string
    {
        $rawText = '';
        if (is_string($raw)) {
            $rawText = $raw;
        } elseif (is_array($raw)) {
            $rawText = (string)json_encode($raw);
        }
        $combined = trim($message . ' ' . $rawText);

        if (
            $httpCode === 402
            || preg_match('/insufficient|low\s*balance|not\s+enough|no\s+funds|fund.*wallet|credit.*low|wallet.*balance/i', $combined)
        ) {
            return 'insufficient_funds';
        }
        if (preg_match('/restricted\s+by\s+the\s+user|user.?restricted|verification\s+type\s+restricted|blocked\s+by\s+user/i', $combined)) {
            return 'identifier_restricted';
        }
        if (
            $httpCode === 404
            || preg_match('/no\s+records?\s+found|record\s+not\s+found|not\s+found|does\s+not\s+exist|no\s+matching\s+identity/i', $combined)
        ) {
            return 'no_record_found';
        }
        if (
            $httpCode === 422
            || preg_match('/valid\s+11[- ]digit|invalid\s+(?:nin|bvn)|must\s+be\s+(?:exactly\s+)?11/i', $combined)
        ) {
            return 'invalid_identifier';
        }
        if (
            $httpCode === 0
            || $httpCode === 504
            || preg_match('/timed?\s*out|timeout/i', $combined)
        ) {
            return 'provider_timeout';
        }
        if ($httpCode === 503 && preg_match('/not\s+configured|api\s+key/i', $combined)) {
            return 'provider_unconfigured';
        }
        return 'provider_error';
    }

    private static function pickNonEmpty(array $src, array $keys): ?string
    {
        foreach ($keys as $k) {
            if (!array_key_exists($k, $src)) {
                continue;
            }
            $val = $src[$k];
            if ($val === null || is_array($val) || is_object($val)) {
                continue;
            }
            $str = trim((string)$val);
            if ($str !== '' && !in_array(strtolower($str), ['null', 'undefined'], true)) {
                return $str;
            }
        }
        return null;
    }
}
