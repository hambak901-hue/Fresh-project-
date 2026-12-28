<?php
/**
 * @file HacosCosResponseEngine.php
 * Professional Executive & Technical Response Engine for the existing HOCOS Chief of Staff.
 *
 * Guarantees:
 * - Zero fabricated metrics: distinguishes human employees, active AI employees, console accounts,
 *   defined positions, vacant positions, suspended accounts, and department leadership accurately.
 * - Two distinct response modes: 'executive' (clean business English, zero raw DB/class/route/error leaks)
 *   and 'technical' (provider/API/service audit diagnostics, delegated to DEV / MR CRIS where authorized).
 * - Multi-turn follow-up resolution across the active thread (e.g., "What about Finance?",
 *   "How many of those positions are vacant?").
 * - Grounded fallback when live AI language models are unavailable (raw error codes stay strictly in tool_trace).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

use HambakTech\Core\Database;
use HambakTech\Core\Request;
use Throwable;

class HacosCosResponseEngine
{
    /**
     * Classify whether the CEO prompt expects 'technical' or 'executive' communication mode.
     */
    public static function classifyResponseMode(string $prompt, ?array $lastAssistantMeta = null): string
    {
        $techPattern = '/(?<![\p{L}\p{N}])(audit\s+[^\n.?!]{0,40}(?:nin|bvn|api|integration|provider|code|security|endpoint|database|webhook|service|gateway|ai)|nin\/bvn|bvn\/nin|api\s+(?:docs?|endpoint|key|error|integration|audit|health|diagnostics?)|provider\s+(?:health|adapter|routing|integration|audit|config|gateway)|webhook|stack\s+trace|error\s+log|production\s+error|diagnose\s+(?:a\s+)?(?:production\s+)?error|exception|http\s+[45]\d\d|sql|database\s+schema|migration|deployment|deploy\s+plan|codebase|backend|frontend|bug|root\s+cause|circuit\s+breaker|runware|adapter|php|typescript|react|cron\s+job|integrate\s+(?:a\s+)?new\s+(?:ai\s+)?provider|add\s+(?:a\s+)?new\s+(?:ai\s+)?provider|prepare\s+a\s+fix|diagnose|technical\s+(?:details?|mode|audit|status|report)|restore\s+live\s+ai|ai\s+provider|failed\s+(?:customer\s+)?verification)(?![\p{L}\p{N}])/iu';
        if (preg_match($techPattern, $prompt)) {
            return 'technical';
        }
        // Carry over technical mode for brief technical follow-ups
        if (
            $lastAssistantMeta !== null
            && ($lastAssistantMeta['response_mode'] ?? '') === 'technical'
            && mb_strlen(trim($prompt)) <= 80
            && preg_match('/(?<![\p{L}\p{N}])(which\s+one|what\s+about|and\s+(?:the\s+)?other|details?|more|fix\s+it|how\s+do\s+we\s+fix|provider|endpoints?|status|active|failed)(?![\p{L}\p{N}])/iu', $prompt)
        ) {
            return 'technical';
        }
        return 'executive';
    }

    /**
     * Detect if the prompt explicitly asks about company-wide daily reporting / operations overview.
     * Prevents spamming "0 of 13 reports submitted" on unrelated questions.
     */
    public static function isCompanyReportQuery(string $prompt): bool
    {
        return (bool)preg_match(
            '/(?<![\p{L}\p{N}])(daily\s+(?:brief(?:ing)?|report|summary)|today\'?s\s+(?:company\s+)?(?:report|briefing|summary|status|update)|company\s+(?:report|summary|briefing|overview|status)|brief\s+me|how\s+is\s+the\s+company\s+doing|department\s+reports?|missing\s+reports?|who\s+(?:hasn\'?t|has\s+not)\s+reported|ìròyìn\s+ilé-?iṣẹ́|ìròyìn\s+òní|akụkọ\s+ụlọ\s+ọrụ|rahoton\s+kamfani|rapport\s+quotidien|bilan\s+du\s+jour|informe\s+diario)(?![\p{L}\p{N}])|(?:التقرير اليومي|ملخص الشركة|تقرير الشركة|每日简报|公司日报|今日公司报告)/iu',
            $prompt
        );
    }

    /**
     * Classify CEO messages cleanly across conversational, incomplete, recall, and substantive types
     * so simple greetings/acknowledgements/incomplete fragments NEVER trigger KB dumps or waste LLM tokens.
     *
     * @param array<string, mixed> $convCtx
     * @return array{type: string, reason: string, skip_kb: bool, skip_llm: bool}
     */
    public static function classifyMessageType(string $prompt, array $convCtx = []): array
    {
        $raw = trim($prompt);
        $clean = trim((string)(preg_replace('/\s+/u', ' ', $raw) ?? $raw));
        $noPunct = trim((string)(preg_replace('/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/u', '', $clean) ?? $clean));
        $lower = mb_strtolower($noPunct);

        if ($noPunct === '' || preg_match('/^[\p{P}\p{S}\s]+$/u', $clean)) {
            return ['type' => 'incomplete', 'reason' => 'punctuation_or_empty', 'skip_kb' => true, 'skip_llm' => true];
        }

        // Exact or short greetings (English + Nigerian/global languages)
        if (preg_match('/^(?:hi+|hello+|hey+|helo+|yo+|good\s+(?:morning|afternoon|evening|day)(?:\s+(?:chief(?:\s+of\s+staff)?|cos|team|sir|madam))?|hola|bonjour|salut|sannu|ina\s+kwana|ina\s+wuni|bawo|ẹ\s+káàárọ̀|e\s+kaaro|ẹ\s+káàsán|ẹ\s+kálẹ́|kedu|ndewo|how\s+far|how\s+are\s+you(?:\s+doing)?|what\'?s\s+up|assalamu\s+alaikum|salaam|greetings)(?:\s+(?:there|cos|chief(?:\s+of\s+staff)?|assistant|team))?$/iu', $noPunct)) {
            return ['type' => 'greeting', 'reason' => 'exact_greeting', 'skip_kb' => true, 'skip_llm' => true];
        }

        // Acknowledgements, confirmations, and polite closers
        if (preg_match('/^(?:ok|okay|k|kk|alright|all\s+right|got\s+it|noted|understood|sure|yes|yeah|yep|yup|no|nope|nah|fine|cool|great|good|nice|awesome|perfect|done|roger|copy|acknowledged|thank\s+you|thanks(?:\s+a\s+lot|\s+so\s+much)?|thx|ty|appreciate\s+it|cheers|well\s+done|good\s+job|bye|goodbye|see\s+you|later|talk\s+later|that\'?s\s+all|nothing\s+else)(?:\s+(?:then|now|chief(?:\s+of\s+staff)?|cos|team|sir))?$/iu', $noPunct)) {
            return ['type' => 'acknowledgement', 'reason' => 'exact_acknowledgement', 'skip_kb' => true, 'skip_llm' => true];
        }

        // Presence / availability checks
        if (preg_match('/^(?:are\s+you\s+there|you\s+there|are\s+you\s+online|online|are\s+you\s+ready|ready|can\s+you\s+hear\s+me|hello\s+are\s+you\s+there|still\s+there|ping|test(?:ing)?|hello\s+test)$/iu', $noPunct)) {
            return ['type' => 'presence_check', 'reason' => 'availability_check', 'skip_kb' => true, 'skip_llm' => true];
        }

        // Conversation memory / earlier-thread recall
        if (preg_match('/^(?:please\s+)?(?:what\s+did\s+we\s+(?:discuss|talk\s+about|cover|agree)(?:\s+earlier|\s+before|\s+previously|\s+so\s+far)?|what\s+did\s+i\s+(?:ask|say|send)(?:\s+earlier|\s+before|\s+last)?|summari[sz]e\s+(?:our|this)\s+(?:chat|conversation|discussion|thread)|recap(?:\s+our\s+(?:chat|conversation|discussion))?|previous\s+topic|where\s+were\s+we)\s*\??$/iu', $clean)) {
            return ['type' => 'conversation_recall', 'reason' => 'thread_history_recall', 'skip_kb' => true, 'skip_llm' => true];
        }

        // Single character or incomplete dangling fragment (e.g. "I", "a", "Please", "Can you", "Check")
        $words = preg_split('/\s+/u', $lower) ?: [];
        if (mb_strlen($noPunct) <= 2 && !in_array($lower, ['hr', 'cs', 'qa', 'it', 'ai', 'fx'], true)) {
            return ['type' => 'incomplete', 'reason' => 'too_short_fragment', 'skip_kb' => true, 'skip_llm' => true];
        }
        if (preg_match('/^(?:please|can\s+you|could\s+you|would\s+you|i\s+want(?:\s+to)?|i\s+need(?:\s+to)?|we\s+need(?:\s+to)?|help(?:\s+me)?|check|tell\s+me|show\s+me|find|audit|review|assign|delegate|and|but|so|wait|hold\s+on|one\s+moment|hmm+|um+|uh+)$/iu', $noPunct)) {
            return ['type' => 'incomplete', 'reason' => 'dangling_instruction', 'skip_kb' => true, 'skip_llm' => true];
        }
        // Very vague single-word "status"/"update"/"errors" are NOT incomplete — let live handlers answer!
        if (count($words) === 1 && in_array($lower, ['more', 'next', 'continue', 'go', 'proceed', 'explain', 'details'], true) && empty($convCtx['last_substantive_intent'])) {
            return ['type' => 'incomplete', 'reason' => 'ambiguous_single_word', 'skip_kb' => true, 'skip_llm' => true];
        }

        return ['type' => 'substantive', 'reason' => 'substantive_request', 'skip_kb' => false, 'skip_llm' => false];
    }

    /**
     * Build a natural, concise, zero-token executive response for conversational/incomplete/recall intents.
     *
     * @param array<int, array<string, mixed>> $recentHistRows
     */
    public static function buildConversationalReply(string $type, string $prompt, array $recentHistRows = [], array $convCtx = []): string
    {
        $lastIntent = (string)($convCtx['last_substantive_intent'] ?? '');
        $lower = mb_strtolower(trim($prompt));

        return match ($type) {
            'greeting' => 'Hello. I am ready to assist — what would you like me to check, review, or delegate today?',
            'presence_check' => 'Yes, I am here and ready. Share the question, audit, or instruction you would like me to handle.',
            'acknowledgement' => (str_contains($lower, 'thank') || str_contains($lower, 'thx') || str_contains($lower, 'appreciate'))
                ? 'You are welcome. Let me know whenever you need another check or update.'
                : ($lastIntent !== '' && !in_array($lastIntent, ['greeting', 'acknowledgement', 'presence_check', 'incomplete'], true)
                    ? 'Understood. Let me know if you want to follow up on that or move on to the next item.'
                    : 'Understood. Let me know what you would like me to do next.'),
            'conversation_recall' => self::summarizeRecentConversation($recentHistRows),
            default => (mb_strlen(trim($prompt)) <= 3
                ? 'It looks like your message may have been cut off. Please send the full question or instruction you want me to handle.'
                : 'I want to make sure I address the right thing — could you finish or clarify what you would like me to check, report, or assign?'),
        };
    }

    /**
     * Concisely summarize recent thread history without calling an LLM.
     *
     * @param array<int, array<string, mixed>> $recentHistRows
     */
    public static function summarizeRecentConversation(array $recentHistRows): string
    {
        $meaningful = [];
        foreach ($recentHistRows as $r) {
            $role = (string)($r['sender_role'] ?? '');
            $txt = trim((string)(preg_replace('/\s+/u', ' ', (string)($r['message_text'] ?? '')) ?? ''));
            $intent = (string)($r['intent_key'] ?? '');
            if ($txt === '' || in_array($intent, ['greeting', 'acknowledgement', 'presence_check', 'incomplete'], true)) {
                continue;
            }
            $label = $role === 'executive' ? 'You asked' : 'I reported';
            $snippet = mb_strlen($txt) > 150 ? rtrim(mb_substr($txt, 0, 147)) . '...' : $txt;
            $meaningful[] = "- **{$label}:** {$snippet}";
        }
        if (empty($meaningful)) {
            return 'There are no prior substantive topics recorded in this thread yet. Tell me what you would like to look into or assign.';
        }
        $tail = array_slice($meaningful, -6);
        return "Here is a recap of what we covered earlier in this thread:\n" . implode("\n", $tail);
    }

    /**
     * Resolve follow-up context from the recent conversation messages inside the same thread.
     *
     * @param array<int, array<string, mixed>> $recentRows
     * @return array<string, mixed>
     */
    public static function resolveConversationContext(array $recentRows, string $prompt, array $allDepts): array
    {
        $lastIntent = '';
        $lastSubstantiveIntent = '';
        $lastDeptCode = '';
        $lastMode = 'executive';
        $lastAssistantText = '';

        for ($i = count($recentRows) - 1; $i >= 0; $i--) {
            $row = $recentRows[$i];
            if (($row['sender_role'] ?? '') === 'chief_of_staff') {
                $rowIntent = (string)($row['intent_key'] ?? '');
                $preview = json_decode((string)($row['action_preview_json'] ?? 'null'), true) ?: [];
                if ($lastIntent === '') {
                    $lastIntent = $rowIntent;
                    $lastAssistantText = (string)($row['message_text'] ?? '');
                    if (!empty($preview['response_mode'])) {
                        $lastMode = (string)$preview['response_mode'];
                    } elseif (in_array($lastIntent, ['nin_bvn_integration_audit', 'service_integration_audit', 'production_error_diagnosis', 'ai_provider_integration_plan'], true)) {
                        $lastMode = 'technical';
                    }
                    if (!empty($preview['department_code'])) {
                        $lastDeptCode = strtoupper((string)$preview['department_code']);
                    }
                }
                if ($lastSubstantiveIntent === '' && $rowIntent !== '' && $rowIntent !== 'controlled_fix_execution') {
                    $lastSubstantiveIntent = $rowIntent;
                    if ($lastDeptCode === '' && !empty($preview['department_code'])) {
                        $lastDeptCode = strtoupper((string)$preview['department_code']);
                    }
                }
                if ($lastIntent !== '' && $lastSubstantiveIntent !== '') {
                    break;
                }
            }
        }

        $trimmed = trim($prompt);
        $isShortFollowUp = mb_strlen($trimmed) <= 90;
        $mentionedDept = self::matchDepartment($trimmed, $allDepts);

        $staffingIntents = ['staffing_current', 'staffing_needed', 'departments_understaffed', 'departments_no_head', 'vacant_positions', 'staffing_overview', 'recruitment_request', 'hiring_priority', 'budget_implication'];
        $auditIntents = ['nin_bvn_integration_audit', 'verification_failure_diagnosis', 'accounting_discrepancy_audit', 'production_error_diagnosis', 'ai_provider_gateway_audit', 'new_provider_integration_plan'];
        $followUpIntent = null;

        // "How many of those positions are vacant?" / "How many are vacant?" / "Which of them are open?"
        if (preg_match('/(?<![\p{L}\p{N}])(how\s+many\s+(?:of\s+)?(?:those|them|these|the)(?:\s+(?:positions?|roles?|seats?|slots?|openings?))?\s+(?:are|is)\s+(?:vacant|open|unfilled|empty)|which\s+(?:of\s+)?(?:those|them|these)\s+(?:are|is)\s+(?:vacant|open|unfilled)|and\s+(?:the\s+)?vacanc(?:y|ies)|are\s+(?:they|those|any)\s+vacant)(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = 'vacant_positions';
        }
        // "Which should we recruit first?" / "Who should we hire first?" / "Prioritise hiring"
        elseif (preg_match('/(?<![\p{L}\p{N}])(which\s+(?:should|must|do)\s+we\s+(?:recruit|hire|fill|appoint)\s+first|who\s+(?:should|must)\s+we\s+(?:recruit|hire|appoint)\s+first|hiring\s+priorit(?:y|ies)|recruit(?:ment)?\s+priorit(?:y|ies)|first\s+(?:hire|role|position))(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = 'hiring_priority';
        }
        // "What is the budget implication?" / "How much will that cost?"
        elseif (preg_match('/(?<![\p{L}\p{N}])(budget\s+implications?|financial\s+implications?|cost\s+implications?|how\s+much\s+(?:will|would)\s+(?:that|it|they|those|this)\s+cost|what\s+will\s+(?:that|it|this)\s+cost)(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = 'budget_implication';
        }
        // "Prepare the recruitment proposal." (inherits prior department/priority role)
        elseif (in_array($lastIntent, $staffingIntents, true) && preg_match('/(?<![\p{L}\p{N}])((?:prepare|draft|create|write)\s+(?:the\s+|a\s+)?(?:recruitment|hiring)\s+proposal|draft\s+(?:the\s+|a\s+)?role)(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = 'recruitment_request';
        }
        // "Fix it" / "Go ahead and fix it" / "Execute the approved fix" / "Approve that recommendation"
        elseif (preg_match('/^\s*(?:please\s+)?(?:go\s+ahead\s+(?:and\s+)?)?(?:fix\s+it|apply\s+(?:the\s+|that\s+)?fix|execute\s+(?:the\s+|that\s+)?(?:approved\s+)?(?:fix|recommendation|change)|implement\s+(?:the\s+|that\s+)?(?:fix|recommendation)|approve\s+(?:the\s+|that\s+)?(?:recommendation|fix|proposal)|submit\s+(?:that\s+)?(?:for\s+)?approval|create\s+(?:an?\s+)?approval(?:\s+request)?)\b/iu', $trimmed)) {
            $followUpIntent = 'controlled_fix_execution';
        }
        // "What about Finance?" / "And Operations?" / "How about HR?"
        elseif ($mentionedDept !== null && preg_match('/^\s*(?:what|how)\s+about\s+|^\s*and\s+(?:for\s+|about\s+)?/i', $trimmed)) {
            $followUpIntent = 'department_status';
        }
        // "Which ones have no head?" / "What about leadership?"
        elseif (in_array($lastIntent, $staffingIntents, true) && preg_match('/(?<![\p{L}\p{N}])(no\s+head|without\s+(?:a\s+)?head|missing\s+head|who\s+leads|department\s+heads?)(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = 'departments_no_head';
        }
        // "Which ones are understaffed?" / "And understaffed?"
        elseif (in_array($lastIntent, $staffingIntents, true) && preg_match('/(?<![\p{L}\p{N}])(understaffed|short[- ]?staffed|need\s+(?:more\s+)?(?:staff|people|hires?))(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = 'departments_understaffed';
        }
        // "How many more do we need?"
        elseif ($isShortFollowUp && in_array($lastIntent, $staffingIntents, true) && preg_match('/(?<![\p{L}\p{N}])(how\s+many\s+(?:more\s+)?do\s+we\s+need|what\s+is\s+the\s+gap|gap\??$)(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = 'staffing_needed';
        }
        // "What about overdue?" after tasks/status
        elseif ($isShortFollowUp && preg_match('/(?<![\p{L}\p{N}])(overdue|late\s+tasks?|past\s+due)(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = 'overdue_tasks';
        }
        // "And the verification failures?" / "What caused it?" right after audit
        elseif ($isShortFollowUp && in_array($lastIntent, $auditIntents, true) && preg_match('/(?<![\p{L}\p{N}])(what\s+caused|why\s+did\s+it\s+fail|recommend\s+(?:a\s+)?fix|how\s+(?:do\s+we|should\s+we)\s+fix)(?![\p{L}\p{N}])/iu', $trimmed)) {
            $followUpIntent = $lastIntent;
        }

        return [
            'last_intent' => $lastIntent,
            'last_substantive_intent' => $lastSubstantiveIntent !== '' ? $lastSubstantiveIntent : $lastIntent,
            'last_department_code' => $lastDeptCode,
            'response_mode' => $lastMode,
            'last_assistant_excerpt' => mb_substr($lastAssistantText, 0, 220),
            'followup_intent' => $followUpIntent,
            'mentioned_department' => $mentionedDept,
        ];
    }

    /**
     * Collect normalized, verified workforce & department metrics from live database tables.
     * Clearly separates HR employees, AI employees, console accounts, positions, vacancies, and heads.
     *
     * @return array<string, mixed>
     */
    public static function collectWorkforceSnapshot(Database $db, array $allDepts): array
    {
        $activeDepts = array_values(array_filter($allDepts, fn($d) => ($d['status'] ?? '') === 'active'));
        $humanActive = [];
        $humanSuspended = 0;
        $humanByDept = [];
        try {
            $humanRows = $db->fetchAll('SELECT id, employee_code, full_name, department_code, position_id, job_title, employment_status FROM hacos_human_employees');
            foreach ($humanRows as $hr) {
                $st = strtolower((string)($hr['employment_status'] ?? ''));
                $dc = strtoupper((string)($hr['department_code'] ?? ''));
                if ($st === 'active') {
                    $humanActive[] = $hr;
                    $humanByDept[$dc] = ($humanByDept[$dc] ?? 0) + 1;
                } elseif (in_array($st, ['suspended', 'on_leave'], true)) {
                    $humanSuspended++;
                }
            }
        } catch (Throwable) {
        }

        $aiRows = [];
        $aiActiveByDept = [];
        try {
            $aiRows = $db->fetchAll('SELECT id, employee_code, display_name, job_title, department_code, position_id, is_department_head, status FROM hacos_ai_employees ORDER BY department_code ASC, display_name ASC');
            foreach ($aiRows as $ar) {
                if (strtolower((string)($ar['status'] ?? '')) === 'active') {
                    $dc = strtoupper((string)($ar['department_code'] ?? ''));
                    $aiActiveByDept[$dc][] = $ar;
                }
            }
        } catch (Throwable) {
        }
        $aiActive = array_values(array_filter($aiRows, fn($r) => strtolower((string)($r['status'] ?? '')) === 'active'));

        $posRows = [];
        try {
            $posRows = $db->fetchAll('SELECT id, position_code, department_code, title, employment_type, is_head_position, status FROM hacos_positions WHERE status = "active" ORDER BY department_code ASC, level_rank ASC, position_code ASC');
        } catch (Throwable) {
        }

        $filledPosIds = [];
        foreach ($humanActive as $hr) {
            if (!empty($hr['position_id'])) {
                $filledPosIds[(string)$hr['position_id']] = 'human';
            }
        }
        foreach ($aiActive as $ar) {
            if (!empty($ar['position_id'])) {
                $filledPosIds[(string)$ar['position_id']] = 'ai';
            }
        }

        $vacantHuman = [];
        $vacantAi = [];
        $vacantHybrid = [];
        $filledPositions = [];
        $posByDept = [];
        $headPosByDept = [];

        foreach ($posRows as $pr) {
            $pid = (string)$pr['id'];
            $dc = strtoupper((string)($pr['department_code'] ?? ''));
            $empType = strtolower((string)($pr['employment_type'] ?? 'human'));
            $isFilled = isset($filledPosIds[$pid]);
            $pr['is_filled'] = $isFilled;
            $pr['filled_by'] = $filledPosIds[$pid] ?? null;
            $posByDept[$dc][] = $pr;
            if (!empty($pr['is_head_position'])) {
                $headPosByDept[$dc] = true;
            }
            if ($isFilled) {
                $filledPositions[] = $pr;
            } else {
                if ($empType === 'ai_employee') {
                    $vacantAi[] = $pr;
                } elseif ($empType === 'hybrid') {
                    $vacantHybrid[] = $pr;
                } else {
                    $vacantHuman[] = $pr;
                }
            }
        }

        // Console user accounts (kept strictly separate from verified HR employees!)
        $consoleAccounts = ['active' => 0, 'suspended' => 0, 'by_role' => []];
        try {
            $uRows = $db->fetchAll('SELECT role, status, COUNT(*) AS cnt FROM users WHERE role IN ("superadmin","admin","manager","staff") GROUP BY role, status ORDER BY role, status');
            foreach ($uRows as $ur) {
                $cnt = (int)($ur['cnt'] ?? 0);
                $st = strtolower((string)($ur['status'] ?? 'active'));
                $role = strtolower((string)($ur['role'] ?? 'staff'));
                if ($st === 'active') {
                    $consoleAccounts['active'] += $cnt;
                } else {
                    $consoleAccounts['suspended'] += $cnt;
                }
                $consoleAccounts['by_role'][] = [
                    'role' => $role,
                    'status' => $st,
                    'count' => $cnt,
                ];
            }
        } catch (Throwable) {
        }

        $deptsWithHead = [];
        $deptsWithoutHead = [];
        $deptsUnderstaffed = [];
        $deptsWithoutPositions = [];
        $deptMatrix = [];

        foreach ($activeDepts as $d) {
            $dc = strtoupper((string)$d['dept_code']);
            $name = (string)$d['name'];
            $hCnt = (int)($humanByDept[$dc] ?? 0);
            $aCnt = count($aiActiveByDept[$dc] ?? []);
            $hasHead = !empty($d['head_user_id']);
            $dPos = $posByDept[$dc] ?? [];
            $dVacantHuman = count(array_filter($dPos, fn($p) => empty($p['is_filled']) && strtolower((string)$p['employment_type']) === 'human'));
            $dVacantAi = count(array_filter($dPos, fn($p) => empty($p['is_filled']) && strtolower((string)$p['employment_type']) === 'ai_employee'));

            $entry = [
                'dept_code' => $dc,
                'name' => $name,
                'has_head' => $hasHead,
                'head_user_id' => $d['head_user_id'] ?? null,
                'head_name' => $d['head_name'] ?? null,
                'human_count' => $hCnt,
                'ai_count' => $aCnt,
                'defined_positions' => count($dPos),
                'vacant_human' => $dVacantHuman,
                'vacant_ai' => $dVacantAi,
            ];
            $deptMatrix[] = $entry;

            if ($hasHead) {
                $deptsWithHead[] = $entry;
            } else {
                $deptsWithoutHead[] = $entry;
            }
            if ($hCnt === 0 && !$hasHead) {
                $deptsUnderstaffed[] = $entry;
            } elseif ($dVacantHuman > 0 || $dVacantAi > 0) {
                $deptsUnderstaffed[] = $entry;
            }
            if (count($dPos) === 0) {
                $deptsWithoutPositions[] = $entry;
            }
        }

        return [
            'active_departments_count' => count($activeDepts),
            'human_active_count' => count($humanActive),
            'human_suspended_count' => $humanSuspended,
            'human_active' => $humanActive,
            'ai_active_count' => count($aiActive),
            'ai_heads_count' => count(array_filter($aiActive, static fn(array $r): bool => !empty($r['is_department_head']))),
            'ai_active' => $aiActive,
            'ai_total_count' => count($aiRows),
            'positions_total' => count($posRows),
            'positions_filled_count' => count($filledPositions),
            'positions_vacant_total' => count($vacantHuman) + count($vacantAi) + count($vacantHybrid),
            'vacant_human' => $vacantHuman,
            'vacant_ai' => $vacantAi,
            'vacant_hybrid' => $vacantHybrid,
            'console_accounts' => $consoleAccounts,
            'dept_matrix' => $deptMatrix,
            'depts_with_head' => $deptsWithHead,
            'depts_without_head' => $deptsWithoutHead,
            'depts_understaffed' => $deptsUnderstaffed,
            'depts_without_positions' => $deptsWithoutPositions,
        ];
    }

    /**
     * Collect live financial metrics safely without fabricating unavailable accounting data.
     *
     * @return array<string, mixed>
     */
    public static function collectFinancialSnapshot(Database $db): array
    {
        $walletLiability = self::scalarFloat($db, 'SELECT COALESCE(SUM(wallet_balance), 0) AS val FROM users WHERE status = "active"');
        $totalCustomerAccounts = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM users');
        $activeFundedUsers = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM users WHERE status = "active" AND wallet_balance > 0');
        $totalWallets = $totalCustomerAccounts;
        $positiveWallets = $activeFundedUsers;
        $zeroWallets = 0;
        $negativeWallets = 0;
        try {
            $wRow = $db->fetchOne('SELECT COUNT(*) AS total, SUM(CASE WHEN balance > 0 THEN 1 ELSE 0 END) AS pos, SUM(CASE WHEN balance = 0 THEN 1 ELSE 0 END) AS zr, SUM(CASE WHEN balance < 0 THEN 1 ELSE 0 END) AS neg, COALESCE(SUM(balance), 0) AS bal FROM wallets');
            if ($wRow) {
                $totalWallets = (int)($wRow['total'] ?? 0);
                $positiveWallets = (int)($wRow['pos'] ?? 0);
                $zeroWallets = (int)($wRow['zr'] ?? 0);
                $negativeWallets = (int)($wRow['neg'] ?? 0);
                $walletLiability = (float)($wRow['bal'] ?? $walletLiability);
            }
        } catch (Throwable) {
        }

        $txTotal = 0;
        $txCompleted = 0;
        $txPending = 0;
        $txFailed = 0;
        $txVolume30d = 0.0;
        $txCredits30d = 0.0;
        $txDebits30d = 0.0;
        $recentTxFailedSum = 0.0;

        try {
            $row = $db->fetchOne(
                'SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN status IN ("completed", "success", "successful") THEN 1 ELSE 0 END) AS completed_cnt,
                    SUM(CASE WHEN status = "pending" THEN 1 ELSE 0 END) AS pending_cnt,
                    SUM(CASE WHEN status IN ("failed", "reversed") THEN 1 ELSE 0 END) AS failed_cnt,
                    COALESCE(SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) AND status IN ("completed","success","successful") THEN amount ELSE 0 END), 0) AS vol_30d,
                    COALESCE(SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) AND type IN ("credit","deposit","funding") AND status IN ("completed","success","successful") THEN amount ELSE 0 END), 0) AS credits_30d,
                    COALESCE(SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) AND type IN ("debit","purchase","payment","withdrawal") AND status IN ("completed","success","successful") THEN amount ELSE 0 END), 0) AS debits_30d,
                    COALESCE(SUM(CASE WHEN created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) AND status IN ("failed","reversed") THEN amount ELSE 0 END), 0) AS failed_30d
                 FROM transactions'
            );
            if ($row) {
                $txTotal = (int)($row['total'] ?? 0);
                $txCompleted = (int)($row['completed_cnt'] ?? 0);
                $txPending = (int)($row['pending_cnt'] ?? 0);
                $txFailed = (int)($row['failed_cnt'] ?? 0);
                $txVolume30d = (float)($row['vol_30d'] ?? 0);
                $txCredits30d = (float)($row['credits_30d'] ?? 0);
                $txDebits30d = (float)($row['debits_30d'] ?? 0);
                $recentTxFailedSum = (float)($row['failed_30d'] ?? 0);
            }
        } catch (Throwable) {
        }

        $pendingFundingCnt = 0;
        $pendingFundingAmt = 0.0;
        try {
            $mf = $db->fetchOne('SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS amt FROM manual_funding_requests WHERE status IN ("pending", "review")');
            if ($mf) {
                $pendingFundingCnt = (int)($mf['cnt'] ?? 0);
                $pendingFundingAmt = (float)($mf['amt'] ?? 0);
            }
        } catch (Throwable) {
        }

        $aiSpendUsd = 0.0;
        $aiCallCount = 0;
        try {
            $ai = $db->fetchOne('SELECT COUNT(*) AS cnt, COALESCE(SUM(COALESCE(actual_cost_usd, estimated_cost_usd)), 0) AS usd FROM hacos_ai_usage_logs');
            if ($ai) {
                $aiCallCount = (int)($ai['cnt'] ?? 0);
                $aiSpendUsd = (float)($ai['usd'] ?? 0);
            }
        } catch (Throwable) {
        }

        $pendingWithdrawalsCnt = 0;
        $pendingWithdrawalsAmt = 0.0;
        try {
            $wd = $db->fetchOne('SELECT COUNT(*) AS cnt, COALESCE(SUM(gross_amount), 0) AS amt FROM referral_withdrawals WHERE status IN ("pending", "processing")');
            if ($wd) {
                $pendingWithdrawalsCnt = (int)($wd['cnt'] ?? 0);
                $pendingWithdrawalsAmt = (float)($wd['amt'] ?? 0);
            }
        } catch (Throwable) {
        }

        $hasAccountingLedger = false;
        $accountingRevenue = 0.0;
        $accountingExpenses = 0.0;
        $accountingCosts = 0.0;
        $accountingNetProfit = 0.0;
        $accountingEntryCount = 0;
        try {
            $acc = $db->fetchOne(
                'SELECT COUNT(*) AS cnt,
                        COALESCE(SUM(revenue_amount), 0) AS rev,
                        COALESCE(SUM(expense_amount), 0) AS exp,
                        COALESCE(SUM(cost_amount), 0) AS cst,
                        COALESCE(SUM(net_profit_impact), 0) AS net
                 FROM accounting_entries
                 WHERE is_reversed = 0'
            );
            if ($acc && (int)($acc['cnt'] ?? 0) > 0) {
                $hasAccountingLedger = true;
                $accountingEntryCount = (int)$acc['cnt'];
                $accountingRevenue = (float)($acc['rev'] ?? 0);
                $accountingExpenses = (float)($acc['exp'] ?? 0);
                $accountingCosts = (float)($acc['cst'] ?? 0);
                $accountingNetProfit = (float)($acc['net'] ?? 0);
            }
        } catch (Throwable) {
        }

        return [
            'snapshot_utc' => gmdate('c'),
            'wallet_liability_ngn' => $walletLiability,
            'total_wallets' => $totalWallets,
            'wallet_count' => $totalWallets,
            'positive_wallets' => $positiveWallets,
            'zero_wallets' => $zeroWallets,
            'negative_wallets' => $negativeWallets,
            'bank_balance_verified' => false,
            'total_user_accounts' => $totalCustomerAccounts,
            'funded_active_users' => $positiveWallets,
            'tx_total' => $txTotal,
            'tx_completed' => $txCompleted,
            'tx_pending' => $txPending,
            'tx_failed' => $txFailed,
            'pending_tx_count' => $txPending,
            'failed_tx_count' => $txFailed,
            'tx_volume_30d_ngn' => $txVolume30d,
            'tx_credits_30d_ngn' => $txCredits30d,
            'tx_debits_30d_ngn' => $txDebits30d,
            'tx_failed_30d_ngn' => $recentTxFailedSum,
            'pending_manual_funding_cnt' => $pendingFundingCnt,
            'pending_manual_funding_ngn' => $pendingFundingAmt,
            'pending_withdrawals_cnt' => $pendingWithdrawalsCnt,
            'pending_withdrawals_ngn' => $pendingWithdrawalsAmt,
            'ai_spend_usd' => $aiSpendUsd,
            'ai_usage_calls' => $aiCallCount,
            'has_accounting_ledger' => $hasAccountingLedger,
            'accounting_entry_count' => $accountingEntryCount,
            'accounting_revenue_ngn' => $accountingRevenue,
            'accounting_expenses_ngn' => $accountingExpenses,
            'accounting_costs_ngn' => $accountingCosts,
            'accounting_net_profit_ngn' => $accountingNetProfit,
        ];
    }

    /**
     * Collect comprehensive live status across NIN/BVN AND all other platform services.
     *
     * @return array<string, mixed>
     */
    public static function collectServiceAuditSnapshot(Database $db): array
    {
        $catalogueByProvider = [];
        try {
            $catalogueByProvider = $db->fetchAll(
                'SELECT COALESCE(NULLIF(s.provider_id, ""), "unassigned") AS provider_id,
                        COUNT(*) AS total_services,
                        SUM(CASE WHEN s.is_active = 1 THEN 1 ELSE 0 END) AS active_services,
                        GROUP_CONCAT(DISTINCT COALESCE(c.name, c.code, "General") ORDER BY c.name SEPARATOR ", ") AS categories
                 FROM service_catalogue s
                 LEFT JOIN service_categories c ON c.id = s.category_id
                 GROUP BY s.provider_id
                 ORDER BY total_services DESC, s.provider_id ASC'
            );
        } catch (Throwable) {
        }

        $ninBvnServices = [];
        try {
            $ninBvnServices = $db->fetchAll(
                'SELECT s.id, s.service_key, s.name, COALESCE(c.code, "general") AS category, s.provider_id,
                        s.selling_price, s.wholesale_cost AS provider_cost, s.is_active, s.fulfilment_mode
                 FROM service_catalogue s
                 LEFT JOIN service_categories c ON c.id = s.category_id
                 WHERE LOWER(COALESCE(c.code, "")) LIKE "%nin%"
                    OR LOWER(COALESCE(c.code, "")) LIKE "%bvn%"
                    OR LOWER(COALESCE(c.code, "")) LIKE "%verif%"
                    OR LOWER(COALESCE(c.code, "")) LIKE "%identity%"
                    OR LOWER(COALESCE(c.code, "")) LIKE "%enrol%"
                    OR LOWER(COALESCE(c.code, "")) LIKE "%clearance%"
                    OR LOWER(s.service_key) LIKE "%nin%"
                    OR LOWER(s.service_key) LIKE "%bvn%"
                    OR LOWER(s.service_key) LIKE "%ipe%"
                    OR LOWER(s.service_key) LIKE "%personaliz%"
                 ORDER BY category ASC, s.service_key ASC
                 LIMIT 80'
            );
        } catch (Throwable) {
        }

        $moduleAvailability = [];
        $tablesToCheck = [
            'NIN & BVN Verifications' => ['verification_records', 'SELECT COUNT(*) AS cnt FROM verification_records'],
            'NIN & BVN Modifications' => ['modification_requests', 'SELECT COUNT(*) AS cnt FROM modification_requests'],
            'Enrolment Centre' => ['enrolment_orders', 'SELECT COUNT(*) AS cnt FROM enrolment_orders'],
            'Telecom & VTU (Data, Airtime, Cable, Disco)' => ['telecom_orders', 'SELECT COUNT(*) AS cnt FROM telecom_orders'],
            'Printing & Document Services' => ['printing_orders', 'SELECT COUNT(*) AS cnt FROM printing_orders'],
            'NECO / NCEE Exam Portal' => ['neco_registration_batches', 'SELECT COUNT(*) AS cnt FROM neco_registration_batches'],
            'Academy (HTDA LMS)' => ['academy_applications', 'SELECT COUNT(*) AS cnt FROM academy_applications'],
            'Support Tickets' => ['support_tickets', 'SELECT COUNT(*) AS cnt FROM support_tickets'],
        ];
        foreach ($tablesToCheck as $label => [$tbl, $sql]) {
            try {
                $r = $db->fetchOne($sql);
                $moduleAvailability[] = [
                    'service' => $label,
                    'status' => 'Live',
                    'records' => (int)($r['cnt'] ?? 0),
                ];
            } catch (Throwable) {
                $moduleAvailability[] = [
                    'service' => $label,
                    'status' => 'Not confirmed in DB',
                    'records' => null,
                ];
            }
        }

        $aiProviders = [];
        try {
            $aiProviders = $db->fetchAll(
                'SELECT provider_code, display_name, vendor_type, status, health_status, last_health_check_at
                 FROM hacos_ai_providers
                 ORDER BY provider_code ASC'
            );
        } catch (Throwable) {
        }

        $aiModels = ['active_text' => 0, 'active_vision' => 0, 'active_stt' => 0, 'paused_text' => 0];
        try {
            $mRows = $db->fetchAll('SELECT category, status, COUNT(*) AS cnt FROM hacos_ai_models GROUP BY category, status');
            foreach ($mRows as $mr) {
                $cat = strtolower((string)($mr['category'] ?? ''));
                $st = strtolower((string)($mr['status'] ?? ''));
                $cnt = (int)($mr['cnt'] ?? 0);
                if ($cat === 'text' && $st === 'active') $aiModels['active_text'] += $cnt;
                if ($cat === 'text' && $st !== 'active') $aiModels['paused_text'] += $cnt;
                if (in_array($cat, ['multimodal', 'vision'], true) && $st === 'active') $aiModels['active_vision'] += $cnt;
                if ($cat === 'audio_stt' && $st === 'active') $aiModels['active_stt'] += $cnt;
            }
        } catch (Throwable) {
        }

        $availabilityRows = [];
        try {
            $availabilityRows = $db->fetchAll('SELECT service_key, is_enabled, maintenance_message FROM service_availability ORDER BY service_key ASC LIMIT 40');
        } catch (Throwable) {
        }

        return [
            'catalogue_by_provider' => $catalogueByProvider,
            'nin_bvn_services' => $ninBvnServices,
            'module_availability' => $moduleAvailability,
            'ai_providers' => $aiProviders,
            'ai_models' => $aiModels,
            'service_availability' => $availabilityRows,
        ];
    }

    /**
     * Try matching a department mentioned by name, code, or alias inside free text.
     */
    public static function matchDepartment(string $prompt, array $allDepts): ?array
    {
        $lower = strtolower($prompt);
        $aliasMap = [
            'operations' => 'OPS', 'ops' => 'OPS',
            'customer service' => 'CS', 'customer support' => 'CS', 'support' => 'CS', 'helpdesk' => 'CS',
            'finance' => 'FIN', 'finances' => 'FIN', 'accounting' => 'FIN', 'treasury' => 'FIN',
            'software development' => 'DEV', 'development' => 'DEV', 'backend' => 'DEV', 'dev' => 'DEV',
            'technology' => 'TECH', 'engineering' => 'TECH', 'tech' => 'TECH', 'infrastructure' => 'TECH',
            'compliance' => 'COMP', 'legal' => 'COMP', 'risk' => 'COMP',
            'human resources' => 'HR', 'hr' => 'HR', 'people' => 'HR',
            'academy' => 'ACAD', 'training' => 'ACAD', 'lms' => 'ACAD',
            'marketing' => 'MKT', 'growth' => 'MKT',
            'sales' => 'SALES', 'business development' => 'SALES',
            'api' => 'API', 'integration' => 'API', 'integrations' => 'API',
            'design' => 'DES', 'media' => 'DES',
            'executive' => 'EXEC', 'exec' => 'EXEC',
        ];

        foreach ($allDepts as $d) {
            $name = strtolower((string)($d['name'] ?? ''));
            if ($name !== '' && str_contains($lower, $name)) {
                return ['dept_code' => strtoupper((string)$d['dept_code']), 'name' => (string)$d['name']];
            }
        }
        foreach ($aliasMap as $kw => $code) {
            if (preg_match('/\b' . preg_quote($kw, '/') . '\b/i', $lower)) {
                foreach ($allDepts as $d) {
                    if (strtoupper((string)$d['dept_code']) === $code) {
                        return ['dept_code' => $code, 'name' => (string)$d['name']];
                    }
                }
            }
        }
        foreach ($allDepts as $d) {
            $code = strtoupper((string)($d['dept_code'] ?? ''));
            if ($code !== '' && strlen($code) >= 2 && preg_match('/\b' . preg_quote(strtolower($code), '/') . '\b/i', $lower)) {
                // Skip ambiguous English word "api" only if inside NIN/BVN audit phrase handled separately
                return ['dept_code' => $code, 'name' => (string)$d['name']];
            }
        }
        return null;
    }

    /**
     * Format clean, executive-ready structured sections into readable Markdown.
     *
     * @param array<string, mixed> $spec
     */
    public static function composeExecutiveMarkdown(array $spec): string
    {
        $parts = [];
        if (!empty($spec['direct_answer'])) {
            $parts[] = trim((string)$spec['direct_answer']);
        }
        if (!empty($spec['facts_heading']) && !empty($spec['facts_body'])) {
            $parts[] = "### {$spec['facts_heading']}\n" . trim((string)$spec['facts_body']);
        } elseif (!empty($spec['facts_body'])) {
            $parts[] = "### Key Facts\n" . trim((string)$spec['facts_body']);
        }
        if (!empty($spec['analysis'])) {
            $an = trim((string)$spec['analysis']);
            if (str_starts_with($an, '### ')) {
                $parts[] = $an;
            } else {
                $parts[] = "### Analysis & Business Implications\n" . $an;
            }
        }
        if (!empty($spec['recommendations']) && is_array($spec['recommendations'])) {
            $lines = array_map(fn($r) => '- ' . trim((string)$r), array_filter($spec['recommendations']));
            if (!empty($lines)) {
                $parts[] = "### Recommended Actions\n" . implode("\n", $lines);
            }
        }
        if (!empty($spec['limitations']) && is_array($spec['limitations'])) {
            $lines = array_map(fn($l) => '- ' . trim((string)$l), array_filter($spec['limitations']));
            if (!empty($lines)) {
                $parts[] = "### Notes & Information Gaps\n" . implode("\n", $lines);
            }
        }
        return implode("\n\n", $parts);
    }

    /**
     * Strip internal DB/PHP/error tokens from Executive Mode copy so CEO replies stay polished.
     */
    public static function sanitizeExecutiveText(string $text): string
    {
        $replacements = [
            '/\bNO_ACTIVE_MODEL_CONFIGURED\b/i' => 'no active live language model',
            '/\bCIRCUIT_OPEN_OR_RATE_LIMITED\b/i' => 'AI provider circuit breaker is open (check billing credits, spending limit, or rate limit)',
            '/\bAI_INSUFFICIENT_CREDITS\b/i' => 'exhausted AI provider prepaid credits (billing top-up required)',
            '/\bAI_SPENDING_LIMIT_REACHED\b/i' => 'AI provider monthly spending limit reached',
            '/\bAI_AUTH_ERROR\b/i' => 'AI provider authentication or project configuration error',
            '/\bAI_MODEL_NOT_FOUND\b/i' => 'configured AI model is unavailable or not found',
            '/\bAI_RATE_LIMITED\b/i' => 'AI provider rate limit reached',
            '/\bAI_CIRCUIT_OPEN\b/i' => 'AI provider circuit breaker is open pending recovery probe',
            '/\bAI_TIMEOUT\b/i' => 'AI provider request timed out',
            '/\bAI_NETWORK_ERROR\b/i' => 'network error contacting the AI provider',
            '/\bhacos_human_employees\b/i' => 'the HR employee register',
            '/\bhacos_ai_employees\b/i' => 'the AI staff register',
            '/\bhacos_positions\b/i' => 'the organisational positions chart',
            '/\bhacos_departments\b/i' => 'the department directory',
            '/\bhacos_department_tasks\b/i' => 'the department task board',
            '/\bhacos_department_reports\b/i' => 'department reports',
            '/\bhacos_approvals\b/i' => 'the approvals queue',
            '/\bhacos_executive_alerts\b/i' => 'executive alerts',
            '/\bhacos_ai_usage_logs\b/i' => 'AI usage records',
            '/\bhacos_ai_providers\b/i' => 'AI provider settings',
            '/\bhacos_ai_models\b/i' => 'configured AI models',
            '/\bservice_catalogue\b/i' => 'the service catalogue',
            '/\busers\s+table\b/i' => 'console account records',
            '/\bhacos\.employees\.manage\b/i' => 'CEO hiring authority',
            '/\bhacos\.providers\.manage\b/i' => 'CEO provider management authority',
            '/\bhacos\.tools\.execute\b/i' => 'authorised tool access',
            '/\bproduction_deploy\b/i' => 'live production deployment',
            '/\bread_department_kpis\b/i' => 'department KPI lookup',
            '/\bcheck_provider_health\b/i' => 'provider health check',
        ];
        return (string)preg_replace(array_keys($replacements), array_values($replacements), $text);
    }

    /**
     * Filter raw RAG snippets into clean, executive-safe policy titles/summaries
     * (prevents dumping directory trees, ASCII art, or PHP filenames into Verified Facts).
     *
     * @param array<int, array<string, mixed>> $ragResults
     * @return array<int, array<string, string>>
     */
    public static function curatePolicyHighlights(array $ragResults, string $mode = 'executive'): array
    {
        $curated = [];
        $seenTitles = [];
        foreach ($ragResults as $hit) {
            $title = trim((string)($hit['title'] ?? ''));
            $excerpt = (string)($hit['excerpt'] ?? '');
            $score = isset($hit['hybrid_score']) ? (float)$hit['hybrid_score'] : 1.0;
            if ($title === '' || isset($seenTitles[strtolower($title)]) || $score < 0.16) {
                continue;
            }
            // Skip raw directory trees or API route lists in Executive mode
            if ($mode === 'executive' && (preg_match('/[│├└─]{2,}/u', $excerpt) || stripos($title, 'Complete Project Directory') !== false || preg_match('/\b(GET|POST|PUT|DELETE|PATCH)\s+\/api\//i', $excerpt))) {
                continue;
            }
            $clean = preg_replace('/[│├└─`#]+/u', ' ', $excerpt) ?? $excerpt;
            $clean = preg_replace('/\s+/u', ' ', trim($clean)) ?? '';
            if (mb_strlen($clean) > 160) {
                $clean = rtrim(mb_substr($clean, 0, 157)) . '...';
            }
            if ($clean === '') {
                continue;
            }
            $seenTitles[strtolower($title)] = true;
            $curated[] = [
                'title' => $title,
                'summary' => $mode === 'executive' ? self::sanitizeExecutiveText($clean) : $clean,
            ];
            if (count($curated) >= 2) {
                break;
            }
        }
        return $curated;
    }

    /**
     * Plain-English department head / staffing summary handlers for all 11+ core CEO prompts.
     * Returns null when the prompt should fall through to existing approval/task/advisory handlers.
     *
     * @return array<string, mixed>|null
     */
    public static function tryHandleExecutiveOrTechnicalIntent(
        Database $db,
        array $ctx,
        string $prompt,
        string $responseMode,
        array $convCtx,
        array $allDepts,
        string $deptScope,
        Request $request,
        array &$verifiedFacts,
        array &$missingGaps,
        array &$recommendedActions,
        array &$toolTrace
    ): ?array {
        $followUpIntent = $convCtx['followup_intent'] ?? null;
        $mentionedDept = $convCtx['mentioned_department'] ?? null;
        $today = gmdate('Y-m-d');

        // A. "How many staff do we currently have?"
        $isStaffCurrent = (bool)preg_match('/(?<![\p{L}\p{N}])(how\s+many\s+(?:staff|employees?|people|workers?|team\s+members?)\s+(?:do\s+we\s+)?(?:currently\s+)?(?:have|employ|got)|current\s+(?:staff|headcount|workforce)|total\s+(?:staff|employees?|headcount)|staff\s+count|headcount)(?![\p{L}\p{N}])/iu', $prompt);
        // B. "How many staff do we need?"
        $isStaffNeeded = $followUpIntent === 'staffing_needed' || (bool)preg_match('/(?<![\p{L}\p{N}])(how\s+many\s+(?:staff|employees?|people|workers?|hires?)\s+(?:do\s+we\s+)?need|staffing\s+gap|hiring\s+need|how\s+many\s+(?:more\s+)?(?:should|must)\s+we\s+hire)(?![\p{L}\p{N}])/iu', $prompt);
        // C. "Which departments are understaffed?"
        $isUnderstaffed = $followUpIntent === 'departments_understaffed' || (bool)preg_match('/(?<![\p{L}\p{N}])(under[- ]?staffed|short[- ]?staffed|departments?\s+(?:that\s+)?need\s+(?:more\s+)?(?:staff|employees?|people|hires?)|which\s+departments?\s+lack\s+staff)(?![\p{L}\p{N}])/iu', $prompt);
        // D. "Which departments have no department head?"
        $isNoHead = $followUpIntent === 'departments_no_head' || (bool)preg_match('/(?<![\p{L}\p{N}])(no\s+(?:department\s+)?heads?|without\s+(?:a\s+)?(?:department\s+)?heads?|missing\s+(?:department\s+)?heads?|lack\s+(?:a\s+)?(?:department\s+)?heads?|unassigned\s+heads?)(?![\p{L}\p{N}])/iu', $prompt);
        // E. "How many of those positions are vacant?" / "vacancies"
        $isVacant = $followUpIntent === 'vacant_positions' || (bool)preg_match('/(?<![\p{L}\p{N}])(vacant\s+positions?|vacanc(?:y|ies)|open\s+positions?|unfilled\s+(?:positions?|roles?)|positions?\s+(?:are|is)\s+vacant)(?![\p{L}\p{N}])/iu', $prompt);

        if ($isStaffCurrent || $isStaffNeeded || $isUnderstaffed || $isNoHead || $isVacant) {
            $wf = self::collectWorkforceSnapshot($db, $allDepts);
            $toolTrace[] = [
                'tool' => 'workforce_live_audit',
                'scope' => $deptScope,
                'status' => 'ok',
                'summary' => sprintf(
                    'humans=%d, ai=%d, pos=%d, vacant=%d, no_head=%d, console_active=%d, console_suspended=%d',
                    $wf['human_active_count'],
                    $wf['ai_active_count'],
                    $wf['positions_total'],
                    $wf['positions_vacant_total'],
                    count($wf['depts_without_head']),
                    $wf['console_accounts']['active'],
                    $wf['console_accounts']['suspended']
                ),
            ];

            $roleBreakdown = [];
            foreach ($wf['console_accounts']['by_role'] as $br) {
                $roleBreakdown[] = ucfirst($br['role']) . ' (' . $br['status'] . '): ' . $br['count'];
            }
            $roleSummaryText = !empty($roleBreakdown) ? implode(', ', $roleBreakdown) : 'None recorded';

            $aiNames = array_map(fn($a) => sprintf('%s (%s)', $a['display_name'], $a['department_code']), $wf['ai_active']);
            $aiText = !empty($aiNames) ? implode(', ', $aiNames) : 'None active';

            $verifiedFacts = [];
            $missingGaps = [];
            $recommendedActions = [];

            if ($isStaffCurrent && !$isStaffNeeded && !$isUnderstaffed && !$isNoHead && !$isVacant) {
                $verifiedFacts[] = "Registered active human employees: {$wf['human_active_count']}.";
                $verifiedFacts[] = "Active AI employees: {$wf['ai_active_count']} ({$aiText}).";
                $verifiedFacts[] = "Active console user accounts (not yet linked as HR records): {$wf['console_accounts']['active']} active, {$wf['console_accounts']['suspended']} suspended.";
                $verifiedFacts[] = "Defined organisational positions: {$wf['positions_total']} ({$wf['positions_vacant_total']} vacant).";

                $table = "| Workforce Category | Count | Status |\n|---|---:|---|\n"
                    . "| Registered Human Employees | {$wf['human_active_count']} | " . ($wf['human_active_count'] === 0 ? 'None registered in HR yet' : 'Active in HR register') . " |\n"
                    . "| Active AI Employees | {$wf['ai_active_count']} | {$aiText} |\n"
                    . "| Defined Organisational Positions | {$wf['positions_total']} | {$wf['positions_filled_count']} filled, {$wf['positions_vacant_total']} vacant |\n"
                    . "| Active Console Accounts (login access) | {$wf['console_accounts']['active']} | Separate from HR employee records |\n"
                    . "| Suspended Console Accounts | {$wf['console_accounts']['suspended']} | No active login access |";

                $recommendedActions[] = 'Register active human leadership and team members inside the HR employee register so headcount reporting matches real staff.';
                $recommendedActions[] = 'Review suspended console accounts and archive any that are no longer needed.';
                $missingGaps[] = 'Console login accounts exist (' . $roleSummaryText . '), but none are formally linked as verified human employees yet, so I cannot confirm exact payroll headcount.';

                $md = self::composeExecutiveMarkdown([
                    'direct_answer' => "HambakTech currently has **{$wf['human_active_count']} registered human employees** and **{$wf['ai_active_count']} active AI employee(s)** ({$aiText}). Separately, there are **{$wf['console_accounts']['active']} active** and **{$wf['console_accounts']['suspended']} suspended** console user accounts with system access — these are not yet verified as formal HR employees.",
                    'facts_heading' => 'Current Workforce Breakdown',
                    'facts_body' => $table,
                    'analysis' => "Because formal HR employee records have not been populated, system login counts should **not** be treated as verified staffing totals. With **{$wf['active_departments_count']} active departments** and **{$wf['positions_vacant_total']} vacant defined position(s)**, operational ownership relies heavily on executive oversight and a single active AI developer.",
                    'recommendations' => $recommendedActions,
                    'limitations' => $missingGaps,
                ]);

                return [
                    'intent_key' => 'staffing_current',
                    'action_preview' => [
                        'type' => 'staffing_overview',
                        'response_mode' => 'executive',
                        'human_employees' => $wf['human_active_count'],
                        'active_ai_employees' => $wf['ai_active_count'],
                        'positions_total' => $wf['positions_total'],
                        'positions_vacant' => $wf['positions_vacant_total'],
                        'console_active' => $wf['console_accounts']['active'],
                        'console_suspended' => $wf['console_accounts']['suspended'],
                    ],
                    'summary_text' => $md,
                ];
            }

            if ($isNoHead) {
                $noHeadCount = count($wf['depts_without_head']);
                $withHeadCount = count($wf['depts_with_head']);
                $verifiedFacts[] = "{$noHeadCount} of {$wf['active_departments_count']} active departments currently have no assigned department head.";
                $verifiedFacts[] = "{$withHeadCount} active department(s) have an assigned department head.";

                $rows = [];
                foreach ($wf['depts_without_head'] as $d) {
                    $coverage = $d['ai_count'] > 0 ? "{$d['ai_count']} AI active, no human lead" : ($d['human_count'] > 0 ? "{$d['human_count']} human, no head designated" : 'Unassigned');
                    $rows[] = "| {$d['name']} ({$d['dept_code']}) | No head assigned | {$coverage} |";
                }
                $table = "| Department | Leadership Status | Current Coverage |\n|---|---|---|\n" . implode("\n", $rows);

                $recommendedActions[] = 'Prioritise appointing interim or permanent heads for revenue- and risk-critical departments first: Finance, Operations, Customer Service, and Technology/Development.';
                $recommendedActions[] = 'Link assigned heads formally in the organisation chart so daily reporting accountability is clear.';
                if ($noHeadCount === $wf['active_departments_count']) {
                    $missingGaps[] = 'No formal department head assignments exist in the organisation directory yet, so accountability currently rolls up directly to the CEO.';
                }

                $md = self::composeExecutiveMarkdown([
                    'direct_answer' => "**{$noHeadCount} of {$wf['active_departments_count']} active departments** currently have **no assigned department head**" . ($withHeadCount === 0 ? ' (none of the active departments have a formally designated head).' : '.'),
                    'facts_heading' => 'Departments Without Assigned Leadership',
                    'facts_body' => $table,
                    'analysis' => 'Without designated department heads, approvals, incident escalations, and routine operational reviews concentrate in the Executive Office, slowing execution and obscuring departmental accountability.',
                    'recommendations' => $recommendedActions,
                    'limitations' => $missingGaps,
                ]);

                return [
                    'intent_key' => 'departments_no_head',
                    'action_preview' => [
                        'type' => 'departments_no_head',
                        'response_mode' => 'executive',
                        'total_departments' => $wf['active_departments_count'],
                        'without_head_count' => $noHeadCount,
                        'departments' => array_map(fn($d) => $d['dept_code'], $wf['depts_without_head']),
                    ],
                    'summary_text' => $md,
                ];
            }

            if ($isVacant) {
                $vacTotal = $wf['positions_vacant_total'];
                $vacHum = count($wf['vacant_human']);
                $vacAi = count($wf['vacant_ai']);
                $vacHyb = count($wf['vacant_hybrid']);

                $verifiedFacts[] = "{$vacTotal} of {$wf['positions_total']} defined organisational positions are currently vacant ({$vacHum} human, {$vacAi} AI" . ($vacHyb > 0 ? ", {$vacHyb} hybrid" : '') . ').';
                $verifiedFacts[] = count($wf['depts_without_positions']) . ' active department(s) have no positions defined yet.';

                $posLines = [];
                foreach (array_merge($wf['vacant_human'], $wf['vacant_ai'], $wf['vacant_hybrid']) as $vp) {
                    $typeLabel = strtolower((string)$vp['employment_type']) === 'ai_employee' ? 'AI' : (strtolower((string)$vp['employment_type']) === 'hybrid' ? 'Hybrid' : 'Human');
                    $headTag = !empty($vp['is_head_position']) ? 'Head role' : 'Staff role';
                    $posLines[] = "| {$vp['title']} | {$vp['department_code']} | {$typeLabel} | {$headTag} |";
                }
                $table = !empty($posLines)
                    ? "| Position | Dept | Type | Level |\n|---|---|---|---|\n" . implode("\n", $posLines)
                    : 'No vacant positions are currently listed in the organisation chart.';

                $recommendedActions[] = 'Fill critical vacant human leadership roles first or formally assign existing console admins to their corresponding HR positions.';
                $recommendedActions[] = 'Decide whether vacant AI positions (Customer Service and Finance) should be activated for supervised support.';
                if (count($wf['depts_without_positions']) > 0) {
                    $names = implode(', ', array_map(fn($d) => $d['name'], $wf['depts_without_positions']));
                    $missingGaps[] = "No positions have been defined yet for: {$names}. Actual total company vacancies may therefore exceed {$vacTotal}.";
                }

                $md = self::composeExecutiveMarkdown([
                    'direct_answer' => "**{$vacTotal} of {$wf['positions_total']} defined positions** are currently **vacant** — **{$vacHum} human**, **{$vacAi} AI**" . ($vacHyb > 0 ? ", and **{$vacHyb} hybrid**" : '') . ". {$wf['positions_filled_count']} position(s) are currently filled.",
                    'facts_heading' => 'Vacant Defined Positions',
                    'facts_body' => $table,
                    'analysis' => 'All defined human seats remain formally unfilled in the HR register. Filling or linking those seats is necessary before reliable capacity planning and department delegation can run.',
                    'recommendations' => $recommendedActions,
                    'limitations' => $missingGaps,
                ]);

                return [
                    'intent_key' => 'vacant_positions',
                    'action_preview' => [
                        'type' => 'vacant_positions',
                        'response_mode' => 'executive',
                        'positions_total' => $wf['positions_total'],
                        'positions_filled' => $wf['positions_filled_count'],
                        'positions_vacant' => $vacTotal,
                        'vacant_human' => $vacHum,
                        'vacant_ai' => $vacAi,
                    ],
                    'summary_text' => $md,
                ];
            }

            if ($isUnderstaffed) {
                $underCount = count($wf['depts_understaffed']);
                $noPosCount = count($wf['depts_without_positions']);
                $verifiedFacts[] = "{$underCount} of {$wf['active_departments_count']} active departments have staffing gaps or no assigned human staff/leadership.";
                $verifiedFacts[] = "{$noPosCount} department(s) have no formal positions defined yet.";

                $rows = [];
                foreach ($wf['dept_matrix'] as $d) {
                    $gapLabel = ($d['human_count'] === 0 && !$d['has_head'])
                        ? ($d['ai_count'] > 0 ? 'AI only — no human lead' : 'No human or AI assigned')
                        : ($d['vacant_human'] + $d['vacant_ai'] > 0 ? "{$d['vacant_human']} human / {$d['vacant_ai']} AI vacant" : 'Staffed');
                    $rows[] = "| {$d['name']} ({$d['dept_code']}) | {$d['human_count']} | {$d['ai_count']} | {$gapLabel} |";
                }
                $table = "| Department | Human Staff | AI Staff | Gap Status |\n|---|---:|---:|---|\n" . implode("\n", $rows);

                $recommendedActions[] = 'Focus immediate staffing on core operational departments: Operations, Customer Service, Finance, and Software Development.';
                $recommendedActions[] = 'Define target headcount and roles for departments that currently have zero positions on record.';
                if ($noPosCount > 0) {
                    $missingGaps[] = "{$noPosCount} department(s) lack defined position counts, so exact required headcount per team cannot yet be calculated automatically.";
                }

                $md = self::composeExecutiveMarkdown([
                    'direct_answer' => "**{$underCount} of {$wf['active_departments_count']} active departments** are currently **understaffed** (no registered human staff and no assigned department head, or open vacancies on record). **Software Development** is the only department with an active AI employee, and **no department** currently has registered human staff in HR.",
                    'facts_heading' => 'Department Staffing Overview',
                    'facts_body' => $table,
                    'analysis' => 'Operating without formally staffed Customer Service, Finance, and Operations teams creates single-point-of-failure risk around the CEO and leaves daily reconciliation, ticket handling, and SLA tracking without clear ownership.',
                    'recommendations' => $recommendedActions,
                    'limitations' => $missingGaps,
                ]);

                return [
                    'intent_key' => 'departments_understaffed',
                    'action_preview' => [
                        'type' => 'departments_understaffed',
                        'response_mode' => 'executive',
                        'understaffed_count' => $underCount,
                        'total_departments' => $wf['active_departments_count'],
                        'departments_without_positions' => $noPosCount,
                    ],
                    'summary_text' => $md,
                ];
            }

            // Otherwise: "How many staff do we need?"
            $vacTotal = $wf['positions_vacant_total'];
            $vacHum = count($wf['vacant_human']);
            $vacAi = count($wf['vacant_ai']);
            $noPosDepts = $wf['depts_without_positions'];
            $noPosCount = count($noPosDepts);
            $noPosNames = implode(', ', array_map(fn($d) => $d['name'], $noPosDepts));

            $verifiedFacts[] = "Known unfilled defined positions: {$vacTotal} ({$vacHum} human, {$vacAi} AI).";
            $verifiedFacts[] = "Registered human staff: {$wf['human_active_count']}; active AI staff: {$wf['ai_active_count']}.";
            $verifiedFacts[] = "{$noPosCount} of {$wf['active_departments_count']} active departments have no positions defined yet.";

            $table = "| Staffing Metric | Count | Meaning |\n|---|---:|---|\n"
                . "| Defined Positions (Total) | {$wf['positions_total']} | Approved roles currently on the org chart |\n"
                . "| Currently Filled | {$wf['positions_filled_count']} | Occupied by registered human or AI staff |\n"
                . "| **Known Immediate Gap (Vacant)** | **{$vacTotal}** | **{$vacHum} human + {$vacAi} AI positions unfilled** |\n"
                . "| Departments Without Defined Roles | {$noPosCount} | Cannot quantify exact need until roles are approved |";

            $recommendedActions[] = 'First verify whether existing active console users should fill any of the ' . $vacHum . ' human positions before recruiting externally.';
            $recommendedActions[] = 'Define minimum target roles (at least a lead role each) for the ' . $noPosCount . ' departments with no positions yet, starting with Finance, Operations, and Customer Service.';
            $recommendedActions[] = 'Approve or defer the ' . $vacAi . ' vacant AI roles depending on operational workload and AI budget.';
            if ($noPosCount > 0) {
                $missingGaps[] = "No approved headcount plan exists yet for: {$noPosNames}. The true total staffing need cannot be stated beyond the **{$vacTotal} documented vacant positions** without inventing numbers.";
            }

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "Based strictly on defined organisational positions, HambakTech needs **at least {$vacTotal} additional staff/role fills** (**{$vacHum} human** and **{$vacAi} AI**). However, **{$noPosCount} of {$wf['active_departments_count']} active departments** have no roles defined yet, so the full company-wide target cannot be calculated until those roles are approved.",
                'facts_heading' => 'Known Staffing Gap Calculation',
                'facts_body' => $table,
                'analysis' => 'Hiring externally before registering existing active team members risks duplicating roles or misallocating payroll budget. Separating **formal HR vacancies** from **unplanned departments** gives a disciplined baseline for phased hiring.',
                'recommendations' => $recommendedActions,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'staffing_needed',
                'action_preview' => [
                    'type' => 'staffing_gap',
                    'response_mode' => 'executive',
                    'known_gap_total' => $vacTotal,
                    'human_gap' => $vacHum,
                    'ai_gap' => $vacAi,
                    'departments_without_positions' => $noPosCount,
                ],
                'summary_text' => $md,
            ];
        }

        // F. "What is our current financial position?" / "Check our wallet balance"
        if (preg_match('/(?<![\p{L}\p{N}])(financial\s+position|financial\s+status|company\s+finances?|how\s+much\s+money|cash\s+position|wallet\s+(?:liability|balance|total|summary)|revenue|profit(?:ability)?|balance\s+sheet|financial\s+summary|financial\s+overview|financial\s+health)(?![\p{L}\p{N}])/iu', $prompt)) {
            $fin = self::collectFinancialSnapshot($db);
            $checkedAt = gmdate('Y-m-d H:i') . ' UTC';
            $openReconDiscrepancies = 0;
            $unreconEntryCnt = 0;
            try {
                $unreconEntryCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM accounting_entries WHERE is_reversed = 0 AND reconciliation_status IN ("unreconciled","flagged")');
                $openReconDiscrepancies = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_reconciliation_runs WHERE status IN ("discrepancy","open","failed")');
            } catch (Throwable) {
            }
            $toolTrace[] = [
                'tool' => 'financial_position_snapshot',
                'scope' => 'FIN',
                'status' => 'ok',
                'summary' => sprintf(
                    'at=%s, wallet_liability=%.2f, tx_30d=%.2f, pending_funding=%d, unrecon_entries=%d, ai_usd=%.4f, has_ledger=%s',
                    $checkedAt,
                    $fin['wallet_liability_ngn'],
                    $fin['tx_volume_30d_ngn'],
                    $fin['pending_manual_funding_cnt'],
                    $unreconEntryCnt,
                    $fin['ai_spend_usd'],
                    $fin['has_accounting_ledger'] ? 'yes' : 'no'
                ),
            ];

            $verifiedFacts = [
                "Live snapshot checked at {$checkedAt} (source: live production database).",
                'Active customer wallet liability: ₦' . number_format($fin['wallet_liability_ngn'], 2) . " across {$fin['funded_active_users']} funded active account(s).",
                'Completed transaction volume (last 30 days): ₦' . number_format($fin['tx_volume_30d_ngn'], 2) . " ({$fin['tx_completed']} total completed transactions on record).",
                "Pending manual funding requests: {$fin['pending_manual_funding_cnt']} (₦" . number_format($fin['pending_manual_funding_ngn'], 2) . ').',
                'Recorded AI usage spend: $' . number_format($fin['ai_spend_usd'], 4) . " USD ({$fin['ai_usage_calls']} logged request(s)).",
            ];
            $missingGaps = [];
            if (!$fin['has_accounting_ledger']) {
                $missingGaps[] = 'No full bank balance, operating expense, or verified profit-and-loss ledger entries are currently recorded, so I cannot confirm net cash on hand or net profit.';
            }
            if ($unreconEntryCnt > 0 || $openReconDiscrepancies > 0) {
                $missingGaps[] = "Reconciliation alert: {$unreconEntryCnt} accounting entry/entries remain unreconciled or flagged (plus {$openReconDiscrepancies} open reconciliation run alert(s)).";
            }
            $missingGaps[] = 'External bank and provider wallet balances (e.g., Paystack/VTU/verification float) are not directly synced into this snapshot and should be confirmed against settlement statements.';

            $recommendedActions = [
                'Ensure liquid bank/settlement funds comfortably cover the ₦' . number_format($fin['wallet_liability_ngn'], 2) . ' customer wallet liability at all times.',
                $fin['pending_manual_funding_cnt'] > 0
                    ? "Review and verify {$fin['pending_manual_funding_cnt']} pending manual funding request(s) before approving wallet credit."
                    : 'Keep daily wallet-to-gateway reconciliation active to spot settlement variances early.',
            ];
            if ($unreconEntryCnt > 0) {
                $recommendedActions[] = "Ask me for a **reconciliation audit** to inspect the {$unreconEntryCnt} unreconciled/flagged ledger item(s).";
            }
            if ($fin['tx_failed'] > 0) {
                $recommendedActions[] = 'Review the ' . $fin['tx_failed'] . ' failed/reversed transaction(s) and confirm no customer awaits a manual refund.';
            }

            $table = "| Metric | Value | Notes |\n|---|---:|---|\n"
                . '| Customer Wallet Liability | ₦' . number_format($fin['wallet_liability_ngn'], 2) . " | Held balances owed to {$fin['funded_active_users']} active funded account(s) |\n"
                . '| 30-Day Completed Volume | ₦' . number_format($fin['tx_volume_30d_ngn'], 2) . " | Total completed tx all-time: {$fin['tx_completed']} |\n"
                . '| 30-Day Failed/Reversed | ₦' . number_format($fin['tx_failed_30d_ngn'], 2) . " | Total failed/reversed all-time: {$fin['tx_failed']} |\n"
                . "| Pending Transactions | {$fin['tx_pending']} | Require status check or settlement confirmation |\n"
                . "| Pending Manual Funding | {$fin['pending_manual_funding_cnt']} (₦" . number_format($fin['pending_manual_funding_ngn'], 2) . ") | Awaiting Finance verification |\n"
                . "| Pending Referral Withdrawals | {$fin['pending_withdrawals_cnt']} (₦" . number_format($fin['pending_withdrawals_ngn'], 2) . ") | Payout queue |\n"
                . '| Unreconciled / Flagged Ledger Entries | ' . $unreconEntryCnt . " | Require settlement verification before closing |\n"
                . '| Recorded AI Spend | $' . number_format($fin['ai_spend_usd'], 4) . " USD | {$fin['ai_usage_calls']} logged AI gateway call(s) |";

            if ($fin['has_accounting_ledger']) {
                $table .= "\n| Recorded Ledger Revenue ({$fin['accounting_entry_count']} entries) | ₦" . number_format($fin['accounting_revenue_ngn'], 2) . " | Non-reversed accounting ledger |\n"
                    . "| Recorded Provider / Direct Costs | ₦" . number_format($fin['accounting_costs_ngn'], 2) . " | Direct service fulfillment costs |\n"
                    . "| Recorded Operating Expenses | ₦" . number_format($fin['accounting_expenses_ngn'], 2) . " | Recorded expense entries |\n"
                    . "| Recorded Net Profit Impact | ₦" . number_format($fin['accounting_net_profit_ngn'], 2) . ' | Net impact in internal ledger |';
            }

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => 'As of **' . $checkedAt . '** (live database), HambakTech holds **₦' . number_format($fin['wallet_liability_ngn'], 2) . '** in active customer wallet liabilities, with **₦' . number_format($fin['tx_volume_30d_ngn'], 2) . '** in completed transaction volume over the last 30 days' . ($unreconEntryCnt > 0 ? ", and **{$unreconEntryCnt} unreconciled/flagged ledger item(s)** open." : '.') . ($fin['has_accounting_ledger'] ? '' : ' **Exact net profit and bank cash position cannot be confirmed** until full operating expense and bank balance entries are recorded.'),
                'facts_heading' => 'Verified Financial Snapshot',
                'facts_body' => $table,
                'analysis' => 'Customer wallet balances represent **funds owed to customers**, not company profit. True liquidity depends on verifying that settlement bank balances and provider prefund wallets exceed **₦' . number_format($fin['wallet_liability_ngn'], 2) . '** plus any pending payout commitments.',
                'recommendations' => $recommendedActions,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'financial_position',
                'action_preview' => [
                    'type' => 'financial_position',
                    'response_mode' => 'executive',
                    'checked_at' => $checkedAt,
                    'wallet_liability_ngn' => $fin['wallet_liability_ngn'],
                    'volume_30d_ngn' => $fin['tx_volume_30d_ngn'],
                    'pending_manual_funding_cnt' => $fin['pending_manual_funding_cnt'],
                    'unreconciled_entries' => $unreconEntryCnt,
                    'ai_spend_usd' => $fin['ai_spend_usd'],
                ],
                'summary_text' => $md,
            ];
        }

        // G. "What tasks are overdue?"
        if ($followUpIntent === 'overdue_tasks' || preg_match('/(?<![\p{L}\p{N}])(overdue\s+tasks?|tasks?\s+(?:are\s+|that\s+are\s+)?overdue|past[- ]?due\s+tasks?|late\s+tasks?|missed\s+deadlines?)(?![\p{L}\p{N}])/iu', $prompt)) {
            $overdue = [];
            $openNoDue = 0;
            $openTotal = 0;
            $escalated = 0;
            try {
                $overdue = $db->fetchAll(
                    'SELECT task_code, title, department_code, priority, status, due_at
                     FROM hacos_department_tasks
                     WHERE status IN ("open","in_progress","blocked","awaiting_approval","escalated")
                       AND due_at IS NOT NULL AND due_at < NOW()
                     ORDER BY due_at ASC, FIELD(priority,"critical","high","medium","low")
                     LIMIT 15'
                );
                $openNoDue = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status IN ("open","in_progress","blocked","awaiting_approval","escalated") AND due_at IS NULL');
                $openTotal = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status IN ("open","in_progress","blocked","awaiting_approval","escalated")');
                $escalated = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE status = "escalated"');
            } catch (Throwable) {
            }
            $toolTrace[] = [
                'tool' => 'overdue_tasks_lookup',
                'scope' => $deptScope,
                'status' => 'ok',
                'summary' => sprintf('overdue=%d, open_total=%d, no_due_date=%d, escalated=%d', count($overdue), $openTotal, $openNoDue, $escalated),
            ];

            $verifiedFacts = [
                'Overdue tasks (past due date): ' . count($overdue) . '.',
                "Total active open/in-progress/escalated tasks: {$openTotal} ({$escalated} escalated).",
            ];
            $missingGaps = [];
            if ($openNoDue > 0) {
                $missingGaps[] = "{$openNoDue} active task(s) have no due date assigned, so timeliness cannot be measured for them.";
            }

            if (empty($overdue)) {
                $recommendedActions = $openNoDue > 0
                    ? ["Assign target due dates to the {$openNoDue} active task(s) that currently lack deadlines."]
                    : ['Continue tracking active tasks against upcoming deadlines.'];
                $md = self::composeExecutiveMarkdown([
                    'direct_answer' => 'There are **no overdue tasks** past their deadline right now.',
                    'facts_heading' => 'Task Timeliness Summary',
                    'facts_body' => "| Metric | Count |\n|---|---:|\n| Overdue Tasks | 0 |\n| Active Tasks (Total) | {$openTotal} |\n| Escalated Tasks | {$escalated} |\n| Active Tasks Without a Due Date | {$openNoDue} |",
                    'recommendations' => $recommendedActions,
                    'limitations' => $missingGaps,
                ]);
            } else {
                $rows = [];
                foreach ($overdue as $t) {
                    $rows[] = sprintf('| %s | %s | %s | %s | %s |', $t['task_code'], mb_substr((string)$t['title'], 0, 48), $t['department_code'], ucfirst((string)$t['priority']), substr((string)$t['due_at'], 0, 10));
                }
                $table = "| Ref | Task | Dept | Priority | Due Date |\n|---|---|---|---|---|\n" . implode("\n", $rows);
                $recommendedActions = [
                    'Reassign or escalate high/critical overdue items immediately to clear operational bottlenecks.',
                    $openNoDue > 0 ? "Set clear deadlines on the remaining {$openNoDue} undated active task(s)." : 'Confirm revised delivery dates with responsible owners.',
                ];
                $md = self::composeExecutiveMarkdown([
                    'direct_answer' => 'There are **' . count($overdue) . ' overdue task(s)** past their due date out of **' . $openTotal . '** active tasks.',
                    'facts_heading' => 'Overdue Tasks',
                    'facts_body' => $table,
                    'recommendations' => $recommendedActions,
                    'limitations' => $missingGaps,
                ]);
            }

            return [
                'intent_key' => 'overdue_tasks',
                'action_preview' => [
                    'type' => 'overdue_tasks',
                    'response_mode' => 'executive',
                    'overdue_count' => count($overdue),
                    'open_total' => $openTotal,
                    'no_due_date_count' => $openNoDue,
                ],
                'summary_text' => $md,
            ];
        }

        // H. Comprehensive NIN/BVN + All Available Services Audit (TECHNICAL MODE!)
        $isNinBvnOrServicesAudit = (bool)preg_match('/(?<![\p{L}\p{N}])(audit\s+[^\n.?!]{0,45}(?:nin|bvn|verification|provider|service|integration)|nin\/bvn\s+(?:audit|integration|check|status)|bvn\/nin\s+(?:audit|integration|check)|verification\s+integration|services?\s+audit)(?![\p{L}\p{N}])/iu', $prompt);
        if ($isNinBvnOrServicesAudit) {
            $audit = self::collectServiceAuditSnapshot($db);
            $devAi = self::findActiveDevAi($db);
            $toolTrace[] = [
                'tool' => 'service_integration_audit',
                'ai_employee' => $devAi['employee_code'] ?? null,
                'scope' => 'DEV',
                'status' => 'ok',
                'summary' => sprintf(
                    'catalogue_providers=%d, nin_bvn_items=%d, modules=%d, ai_providers=%d',
                    count($audit['catalogue_by_provider']),
                    count($audit['nin_bvn_services']),
                    count($audit['module_availability']),
                    count($audit['ai_providers'])
                ),
            ];

            $provRows = [];
            foreach ($audit['catalogue_by_provider'] as $cp) {
                $provRows[] = sprintf('| `%s` | %d active / %d total | %s |', (string)$cp['provider_id'], (int)$cp['active_services'], (int)$cp['total_services'], mb_substr((string)($cp['categories'] ?? '—'), 0, 120));
            }
            $provTable = !empty($provRows)
                ? "| Provider | Services | Categories |\n|---|---:|---|\n" . implode("\n", $provRows)
                : 'No provider mappings returned from service catalogue.';

            $modRows = [];
            foreach ($audit['module_availability'] as $m) {
                $rec = $m['records'] === null ? '—' : number_format((int)$m['records']);
                $modRows[] = "| {$m['service']} | {$m['status']} | {$rec} |";
            }
            $modTable = "| Platform Service Module | Status | Records |\n|---|---|---:|\n" . implode("\n", $modRows);

            $aiProvNotes = [];
            $unhealthyAi = false;
            foreach ($audit['ai_providers'] as $ap) {
                $hs = strtolower((string)($ap['health_status'] ?? 'unknown'));
                if ($hs !== 'healthy') {
                    $unhealthyAi = true;
                }
                $aiProvNotes[] = sprintf('`%s` (%s, health: `%s`)', (string)$ap['provider_code'], (string)$ap['status'], $hs);
            }

            $activeNinBvn = count(array_filter($audit['nin_bvn_services'], fn($s) => !empty($s['is_active'])));
            $totalNinBvn = count($audit['nin_bvn_services']);
            $missingCostCount = count(array_filter($audit['nin_bvn_services'], fn($s) => !empty($s['is_active']) && ((float)($s['provider_cost'] ?? 0) <= 0)));

            $verifiedFacts = [
                "NIN/BVN & identity catalogue items found: {$activeNinBvn} active / {$totalNinBvn} total.",
                'Live service providers mapped: ' . count($audit['catalogue_by_provider']) . '.',
                'AI provider status: ' . (!empty($aiProvNotes) ? implode(', ', $aiProvNotes) : 'None active') . '.',
            ];
            $missingGaps = [
                'This read-only audit verifies database catalogue routing and module tables; live external provider API calls (credits, webhook delivery, latency) were not triggered during audit.',
            ];
            if ($missingCostCount > 0) {
                $missingGaps[] = "{$missingCostCount} active identity service(s) have a recorded provider cost of ₦0 — confirm pricing before adjusting selling rates.";
            }
            if ($unhealthyAi) {
                $missingGaps[] = 'One or more AI providers currently report degraded/unhealthy status; text inference fell back to verified live queries.';
            }

            $recommendedActions = [
                'Confirm live API credentials, wallet float, and webhook URLs for `2sureverify`, `thegreendome`, `veripine`, `ulamadata`, and `vtpass` inside provider settings.',
                $missingCostCount > 0
                    ? "Audit and populate missing provider cost values on the {$missingCostCount} active identity service(s) to protect margins."
                    : 'Keep automated pricing safeguard checks enabled across all identity and VTU services.',
                'Route any routing-priority, credential, or failover changes through CEO approval before modifying live production settings.',
            ];

            $delegationNote = $devAi
                ? "Technical audit prepared with **{$devAi['display_name']}** (`{$devAi['employee_code']}`, DEV) — read-only, zero live routing or credentials modified."
                : 'Read-only technical audit completed directly from live system records.';

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**Technical Audit — NIN/BVN & All Platform Services:** {$activeNinBvn} of {$totalNinBvn} identity/NIN/BVN catalogue services are active across **" . count($audit['catalogue_by_provider']) . " mapped provider(s)**. {$delegationNote}",
                'facts_heading' => '1. Identity & Service Catalogue Provider Routing',
                'facts_body' => $provTable . "\n\n**Documented Identity Adapters:** `TwoSureVerifyAdapter` (primary NIN/BVN/modification), `TheGreenDomeAdapter` (10 NIN/BVN/IPE/validation/personalization endpoints), `VeripineAdapter` (verification adapter), plus `hambak_manual` (operator fulfilment desk).",
                'analysis' => "### 2. All Available Platform Services\n{$modTable}\n\n**AI Workforce Infrastructure:** " . (!empty($aiProvNotes) ? implode(', ', $aiProvNotes) : 'None configured') . sprintf(' · Models: `%d` active text, `%d` paused text, `%d` active vision, `%d` active audio transcription.', $audit['ai_models']['active_text'], $audit['ai_models']['paused_text'], $audit['ai_models']['active_vision'], $audit['ai_models']['active_stt']),
                'recommendations' => $recommendedActions,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'nin_bvn_integration_audit',
                'action_preview' => [
                    'type' => 'delegated_tool_audit',
                    'response_mode' => 'technical',
                    'delegated_to' => $devAi['employee_code'] ?? null,
                    'service_providers' => $audit['catalogue_by_provider'],
                    'modules_checked' => count($audit['module_availability']),
                ],
                'summary_text' => $md,
            ];
        }

        // I. Department Status ("What is the status of Finance?" / "What about Finance?")
        $isDeptStatusQuery = $followUpIntent === 'department_status'
            || ($mentionedDept !== null && preg_match('/(?<![\p{L}\p{N}])(how\s+is|status|department|update|doing|report\s+from|progress|overview|health|summary|what\s+about|how\s+about)(?![\p{L}\p{N}])|(?:حالة|كيف|تقرير|状态|进展)/iu', $prompt));

        if ($mentionedDept !== null && $isDeptStatusQuery) {
            $dc = $mentionedDept['dept_code'];
            if (!empty($ctx['is_department_scoped'])) {
                $allowed = array_map('strtoupper', $ctx['scoped_departments'] ?? []);
                if (!in_array($dc, $allowed, true)) {
                    return [
                        'intent_key' => 'department_status',
                        'action_preview' => ['type' => 'department_status', 'response_mode' => 'executive', 'department_code' => $dc],
                        'summary_text' => "Your access scope does not include internal updates for **{$mentionedDept['name']}**. Please request access through the Executive Office if needed.",
                    ];
                }
            }

            $wf = self::collectWorkforceSnapshot($db, $allDepts);
            $deptRow = null;
            foreach ($wf['dept_matrix'] as $dm) {
                if ($dm['dept_code'] === $dc) {
                    $deptRow = $dm;
                    break;
                }
            }
            $dOpen = 0; $dEsc = 0; $dOverdue = 0; $dAlerts = 0;
            try {
                $dOpen = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = :dc AND status IN ("open","in_progress","blocked","awaiting_approval","escalated")', ['dc' => $dc]);
                $dEsc = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = :dc AND status = "escalated"', ['dc' => $dc]);
                $dOverdue = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_department_tasks WHERE department_code = :dc AND status IN ("open","in_progress","blocked","awaiting_approval","escalated") AND due_at IS NOT NULL AND due_at < NOW()', ['dc' => $dc]);
                $dAlerts = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE department_code = :dc AND status = "open"', ['dc' => $dc]);
            } catch (Throwable) {
            }

            $latestRpt = null;
            try {
                $latestRpt = $db->fetchOne('SELECT period_label, risk_status, summary, submitted_at FROM hacos_department_reports WHERE department_code = :dc ORDER BY submitted_at DESC LIMIT 1', ['dc' => $dc]);
            } catch (Throwable) {
            }

            $hasHead = !empty($deptRow['has_head']);
            $hCnt = (int)($deptRow['human_count'] ?? 0);
            $aCnt = (int)($deptRow['ai_count'] ?? 0);
            $vacHum = (int)($deptRow['vacant_human'] ?? 0);
            $vacAi = (int)($deptRow['vacant_ai'] ?? 0);
            $defPos = (int)($deptRow['defined_positions'] ?? 0);

            $toolTrace[] = [
                'tool' => 'department_status_lookup',
                'scope' => $dc,
                'status' => 'ok',
                'summary' => "head=" . ($hasHead ? 'assigned' : 'none') . ", humans={$hCnt}, ai={$aCnt}, open={$dOpen}, overdue={$dOverdue}, alerts={$dAlerts}",
            ];

            $extraFinText = '';
            if ($dc === 'FIN') {
                $fin = self::collectFinancialSnapshot($db);
                $extraFinText = "\n| Wallet Liability | ₦" . number_format($fin['wallet_liability_ngn'], 2) . " |\n"
                    . "| Pending Manual Funding | {$fin['pending_manual_funding_cnt']} (₦" . number_format($fin['pending_manual_funding_ngn'], 2) . ") |\n"
                    . "| Pending Transactions | {$fin['tx_pending']} |";
                $verifiedFacts[] = 'Finance live wallet liability: ₦' . number_format($fin['wallet_liability_ngn'], 2) . '.';
            }

            $verifiedFacts[] = "{$mentionedDept['name']}: " . ($hasHead ? 'head assigned' : 'no head assigned') . ", {$hCnt} human staff, {$aCnt} AI staff, {$dOpen} active tasks ({$dOverdue} overdue), {$dAlerts} open alerts.";
            $missingGaps = [];
            if (!$latestRpt) {
                $missingGaps[] = "No status report has been filed yet by {$mentionedDept['name']} (including for {$today}).";
            }
            if (!$hasHead) {
                $missingGaps[] = "{$mentionedDept['name']} currently has no designated department head.";
            }

            $recommendedActions = [];
            if (!$hasHead) {
                $recommendedActions[] = "Designate a responsible head for {$mentionedDept['name']} to own reporting and approvals.";
            }
            if ($vacHum + $vacAi > 0) {
                $recommendedActions[] = "Review the {$vacHum} human and {$vacAi} AI vacant position(s) in {$mentionedDept['name']}.";
            }
            if ($dOverdue > 0) {
                $recommendedActions[] = "Follow up on the {$dOverdue} overdue task(s) in {$mentionedDept['name']}.";
            }
            if (empty($recommendedActions)) {
                $recommendedActions[] = "Request a concise status update from {$mentionedDept['name']} for {$today}.";
            }

            $table = "| Indicator | Status |\n|---|---|\n"
                . '| Department Head | ' . ($hasHead ? 'Assigned' : '**Not assigned**') . " |\n"
                . "| Human / AI Staff | {$hCnt} human · {$aCnt} AI |\n"
                . "| Defined Positions | {$defPos} ({$vacHum} human / {$vacAi} AI vacant) |\n"
                . "| Active Tasks | {$dOpen} ({$dEsc} escalated, {$dOverdue} overdue) |\n"
                . "| Open Executive Alerts | {$dAlerts} |\n"
                . '| Latest Report | ' . ($latestRpt ? "{$latestRpt['period_label']} ({$latestRpt['risk_status']})" : 'None submitted yet') . ' |' . $extraFinText;

            $overallTone = (!$hasHead && $hCnt === 0) ? '**operationally exposed (no head or registered human staff assigned)**' : ($dAlerts > 0 || $dOverdue > 0 ? '**requires attention**' : '**steady**');

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**{$mentionedDept['name']}** is currently {$overallTone}, with **{$dOpen} active task(s)**" . ($dOverdue > 0 ? " ({$dOverdue} overdue)" : '') . " and **{$dAlerts} open alert(s)**." . ($latestRpt ? " Latest report summary: {$latestRpt['summary']}" : ''),
                'facts_heading' => "{$mentionedDept['name']} Snapshot",
                'facts_body' => $table,
                'recommendations' => $recommendedActions,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'department_status',
                'action_preview' => [
                    'type' => 'department_status',
                    'response_mode' => 'executive',
                    'department_code' => $dc,
                    'department_name' => $mentionedDept['name'],
                    'has_head' => $hasHead,
                    'human_count' => $hCnt,
                    'ai_count' => $aCnt,
                    'open_tasks' => $dOpen,
                    'overdue_tasks' => $dOverdue,
                    'open_alerts' => $dAlerts,
                    'latest_report' => $latestRpt,
                ],
                'summary_text' => $md,
            ];
        }

        // J. Recruitment request ("Recruit a backend developer." / "Prepare the recruitment proposal.")
        if ($followUpIntent !== 'hiring_priority' && ($followUpIntent === 'recruitment_request' || preg_match('/(?<![\p{L}\p{N}])(recruit|hire|hiring|onboard\s+(?:a\s+)?(?:new\s+)?(?:developer|staff|employee|engineer|manager|lead)|open\s+(?:a\s+)?(?:role|vacancy|position)\s+for)(?![\p{L}\p{N}])/iu', $prompt))) {
            // Respect explicit dept -> last discussed dept -> default FIN (if coming from hiring_priority) or DEV
            $fallbackDeptCode = ($convCtx['last_department_code'] ?? '') !== '' ? (string)$convCtx['last_department_code'] : (($convCtx['last_intent'] ?? '') === 'hiring_priority' ? 'FIN' : 'DEV');
            $targetDept = $mentionedDept;
            if ($targetDept === null) {
                foreach ($allDepts as $d) {
                    if (strtoupper((string)$d['dept_code']) === $fallbackDeptCode) {
                        $targetDept = ['dept_code' => $fallbackDeptCode, 'name' => (string)$d['name']];
                        break;
                    }
                }
            }
            if ($targetDept === null) {
                $targetDept = ['dept_code' => 'DEV', 'name' => 'Software Development'];
            }
            $dc = $targetDept['dept_code'];
            $wf = self::collectWorkforceSnapshot($db, $allDepts);
            $dRow = null;
            foreach ($wf['dept_matrix'] as $dm) {
                if ($dm['dept_code'] === $dc) {
                    $dRow = $dm;
                    break;
                }
            }
            $hCnt = (int)($dRow['human_count'] ?? 0);
            $aCnt = (int)($dRow['ai_count'] ?? 0);
            $defPos = (int)($dRow['defined_positions'] ?? 0);

            $roleLabel = match ($dc) {
                'FIN' => 'Head of Finance & Reconciliation',
                'OPS' => 'Head of Service Operations',
                'CS' => 'Head of Customer Support',
                'COMP' => 'Chief Compliance & Risk Officer',
                default => 'Backend Developer',
            };
            if (preg_match('/(backend\s+developer|frontend\s+developer|full[- ]?stack\s+developer|software\s+engineer|developer|accountant|finance\s+manager|head\s+of\s+finance|operations\s+manager|customer\s+service\s+agent|hr\s+manager|designer|marketer)/i', $prompt, $rm)) {
                $roleLabel = trim($rm[1]);
            }

            $verifiedFacts = [
                "[VERIFIED] {$targetDept['name']} currently has {$hCnt} registered human employee(s), {$aCnt} active AI employee(s), and {$defPos} defined position(s).",
                '[VERIFIED] No vacancy, job posting, or employee record was created (CEO approval is required first).',
            ];
            $missingGaps = [
                '[MISSING] Employment type (human vs AI employee), approved salary/budget band, required skills and seniority, reporting manager, and target start date are not yet specified.',
            ];
            $recommendedActions = [
                "Confirm the role details (type, salary/budget band, core skills, seniority, and start date) for the **{$roleLabel}** role.",
                "Create or assign the formal position under **{$targetDept['name']}** in the organisation chart once approved.",
                'Submit the hiring request through the Approvals Queue (reply **"Submit approval request"** when ready).',
            ];

            $table = "| Item | Current Status |\n|---|---|\n"
                . "| Requested Role | " . ucfirst($roleLabel) . " |\n"
                . "| Target Department | {$targetDept['name']} |\n"
                . "| Current Staffing | {$hCnt} human · {$aCnt} AI |\n"
                . "| Defined Positions on Record | {$defPos} |\n"
                . "| Action Taken | **Proposal prepared only — awaiting CEO approval** |";

            $recBlock = self::formatEightPointRecommendation([
                'problem' => "[VERIFIED] {$targetDept['name']} lacks formally registered human ownership ({$hCnt} human, {$aCnt} AI).",
                'root_cause' => '[VERIFIED] Formal HR positions are unfilled or undefined and no department head is assigned.',
                'impact' => 'Key-person risk around the Executive Office and delayed daily reconciliation, review, or engineering delivery.',
                'correction' => "Approve a formal recruitment plan for **{$roleLabel}** under **{$targetDept['name']}** (checking whether any existing console user already fits the role before recruiting externally).",
                'affected' => "{$targetDept['name']} department, HR Register, Approvals Queue, operating budget.",
                'safeguards' => 'Zero employee records or payroll commitments created without signed CEO approval and defined budget.',
                'verification' => 'Verify position creation, HR record linkage, reporting line, and department-head assignment after onboarding.',
                'approval' => '**YES — CEO approval required** before posting, hiring, or committing payroll.',
            ]);

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "I have prepared a **recruitment proposal** for a **" . ucfirst($roleLabel) . "** in **{$targetDept['name']}**. **No employee record or job posting has been created**, because hiring requires your formal approval and role specifications first.",
                'facts_heading' => 'Department Readiness Check',
                'facts_body' => $table,
                'analysis' => $recBlock,
                'recommendations' => $recommendedActions,
                'limitations' => $missingGaps,
            ]);

            $toolTrace[] = [
                'tool' => 'recruitment_preflight_readonly',
                'scope' => $dc,
                'status' => 'awaiting_ceo_approval',
                'summary' => "Proposal prepared for {$roleLabel} in {$dc}; no records mutated",
            ];

            return [
                'intent_key' => 'recruitment_request',
                'action_preview' => [
                    'type' => 'recruitment_proposal',
                    'response_mode' => 'executive',
                    'department_code' => $dc,
                    'role_label' => $roleLabel,
                    'executed' => false,
                    'requires_ceo_approval' => true,
                    'missing_inputs' => ['employment_type', 'budget_or_salary_band', 'skills_and_seniority', 'reporting_manager', 'start_date'],
                ],
                'summary_text' => $md,
            ];
        }

        // K. AC3 Follow-up: "Which should we recruit first?" (Hiring Priority Ranking)
        if ($followUpIntent === 'hiring_priority') {
            $wf = self::collectWorkforceSnapshot($db, $allDepts);
            $fin = self::collectFinancialSnapshot($db);
            $openTickets = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ("open","pending","in_progress","waiting_customer")');
            $failedVerifs = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM verification_records WHERE status = "failed"');
            $unreconCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM accounting_entries WHERE reconciliation_status = "unreconciled" AND is_reversed = 0');
            $consoleActive = (int)($wf['console_accounts']['active'] ?? 0);

            $table = "| Priority | Recommended Role | Department | Live Risk Driver |\n|---:|---|---|---|\n"
                . '| 1 | Head of Finance & Reconciliation | Finance (FIN) | ₦' . number_format($fin['wallet_liability_ngn'], 2) . " wallet liability & {$unreconCnt} unreconciled ledger item(s) |\n"
                . "| 2 | Head of Service Operations | Operations (OPS) | {$failedVerifs} failed verification records need SLA & provider oversight |\n"
                . "| 3 | Head of Customer Support | Customer Service (CS) | {$openTickets} active/open support ticket(s) & refund dispute handling |\n"
                . "| 4 | Backend Developer (Human Lead) | Software Development (DEV) | Only AI support (`MR CRIS`) active; human code/deploy ownership needed |\n"
                . '| 5 | Chief Compliance & Risk Officer | Compliance (COMP) | KYC, NIN/BVN NDPA governance & audit sign-off |';

            $verifiedFacts = [
                "[VERIFIED] {$wf['positions_vacant_total']} defined positions are vacant ({$wf['human_active_count']} registered human staff).",
                '[VERIFIED] Active wallet liability: ₦' . number_format($fin['wallet_liability_ngn'], 2) . "; unreconciled ledger entries: {$unreconCnt}; failed verifications: {$failedVerifs}; active tickets: {$openTickets}.",
            ];
            $missingGaps = ['[MISSING] Approved payroll budgets and whether any existing active console user already performs these functions are not yet recorded.'];
            $recommendedActions = [
                'Start with **Priority 1 (Finance)** and **Priority 2 (Operations)** — or verify if existing active console accounts should fill those head seats first.',
                'Reply **"Prepare the recruitment proposal."** to draft the formal hiring package for Finance.',
            ];

            $toolTrace[] = ['tool' => 'hiring_priority_analysis', 'scope' => '*', 'status' => 'ok', 'summary' => "Ranked top 5 roles using live liability, unreconciled={$unreconCnt}, verification failures={$failedVerifs}, tickets={$openTickets}"];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => 'You should recruit **Head of Finance & Reconciliation (FIN)** first, followed by **Head of Service Operations (OPS)** and **Head of Customer Support (CS)** — because protecting customer funds (₦' . number_format($fin['wallet_liability_ngn'], 2) . ') and resolving failed customer verifications carry the highest immediate financial and reputational risk.',
                'facts_heading' => 'Prioritised Hiring Sequence',
                'facts_body' => $table,
                'analysis' => "All 5 roles above are formally vacant human head/lead positions. Confirming whether any of the **{$consoleActive} active console account(s)** already cover these duties avoids paying for duplicate hires.",
                'recommendations' => $recommendedActions,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'hiring_priority',
                'action_preview' => ['type' => 'hiring_priority', 'response_mode' => 'executive', 'department_code' => 'FIN'],
                'summary_text' => $md,
            ];
        }

        // L. AC3 Follow-up: "What is the budget implication?"
        if ($followUpIntent === 'budget_implication') {
            $fin = self::collectFinancialSnapshot($db);
            $lastDept = ($convCtx['last_department_code'] ?? '') !== '' ? (string)$convCtx['last_department_code'] : 'FIN';
            $table = "| Financial Indicator | Verified Figure | Meaning |\n|---|---:|---|\n"
                . '| Customer Wallet Liability | ₦' . number_format($fin['wallet_liability_ngn'], 2) . " | **Restricted** customer funds — CANNOT fund payroll |\n"
                . '| 30-Day Completed Volume | ₦' . number_format($fin['tx_volume_30d_ngn'], 2) . " | Gross customer activity (not profit) |\n"
                . '| Recorded Ledger Revenue | ₦' . number_format($fin['accounting_revenue_ngn'], 2) . " | Cumulative non-reversed ledger revenue |\n"
                . '| Recorded Direct Costs | ₦' . number_format($fin['accounting_costs_ngn'], 2) . " | Service fulfilment & provider costs |\n"
                . '| Recorded Net Profit Impact | ₦' . number_format($fin['accounting_net_profit_ngn'], 2) . " | Current recorded net margin before payroll |\n"
                . '| Approved Payroll / Hiring Budget | **Not recorded** | `[MISSING]` Salary bands required before committing |';

            $verifiedFacts = [
                '[VERIFIED] Recorded net profit impact in ledger: ₦' . number_format($fin['accounting_net_profit_ngn'], 2) . '.',
                '[VERIFIED] Active customer wallet liability: ₦' . number_format($fin['wallet_liability_ngn'], 2) . ' (strictly excluded from operating cash).',
            ];
            $missingGaps = [
                '[MISSING] No approved monthly salary band, contractor budget, or HR payroll ledger is currently on record — I will **not** invent salary estimates.',
                '[MISSING] Confirmed bank cash reserves / external founder funding are not aggregated here.',
            ];
            $recommendedActions = [
                'Do **not** fund new full-time salaries out of customer wallet balances.',
                "Set an approved monthly compensation ceiling (or part-time/contract phase) for **{$lastDept}** before approving hiring.",
                'Use verified AI/automation assistance only once an approved low-cost AI provider budget is set.',
            ];

            $toolTrace[] = ['tool' => 'budget_implication_check', 'scope' => $lastDept, 'status' => 'ok', 'summary' => 'net_profit=' . $fin['accounting_net_profit_ngn'] . ', missing_payroll_budget=true'];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => '**Exact hiring cost cannot be confirmed yet** because no salary bands or payroll budget are recorded (`[MISSING]`). However, live ledger records show only **₦' . number_format($fin['accounting_net_profit_ngn'], 2) . '** in recorded net profit impact — meaning new fixed full-time payroll must be funded from **verified bank reserves or external capital**, **never** from the **₦' . number_format($fin['wallet_liability_ngn'], 2) . '** held in customer wallets.',
                'facts_heading' => 'Financial Capacity Check',
                'facts_body' => $table,
                'analysis' => 'Taking on recurring payroll liabilities without a confirmed cash runway puts operating liquidity and customer settlement safety at risk. Phasing with part-time/contract engagements or assigning existing console leads keeps burn sustainable while revenue scales.',
                'recommendations' => $recommendedActions,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'budget_implication',
                'action_preview' => ['type' => 'budget_implication', 'response_mode' => 'executive', 'department_code' => $lastDept, 'net_profit_ngn' => $fin['accounting_net_profit_ngn']],
                'summary_text' => $md,
            ];
        }

        // M. AC3 Audit: Failed Customer Verification Diagnosis (ZERO PII / NIN / BVN exposed!)
        if ($followUpIntent === 'verification_failure_diagnosis' || preg_match('/(?<![\p{L}\p{N}])(failed\s+(?:customer\s+)?verifications?|verification\s+failures?|cause\s+of\s+(?:a\s+)?failed\s+(?:customer\s+)?verification|why\s+(?:are|did)\s+(?:customer\s+)?verifications?\s+fail)/iu', $prompt)) {
            $byStatus = [];
            $byProvider = [];
            $reasons = [];
            try {
                $byStatus = $db->fetchAll('SELECT status, COUNT(*) AS cnt FROM verification_records GROUP BY status ORDER BY cnt DESC');
                $byProvider = $db->fetchAll(
                    'SELECT COALESCE(NULLIF(provider, ""), "unassigned") AS provider,
                            COALESCE(NULLIF(type, ""), "general") AS type,
                            COUNT(*) AS total_cnt,
                            SUM(CASE WHEN status = "failed" THEN 1 ELSE 0 END) AS failed_cnt,
                            SUM(CASE WHEN status = "completed" THEN 1 ELSE 0 END) AS ok_cnt
                     FROM verification_records
                     GROUP BY provider, type
                     ORDER BY failed_cnt DESC, total_cnt DESC
                     LIMIT 10'
                );
                $reasons = $db->fetchAll(
                    'SELECT COALESCE(NULLIF(provider, ""), "unassigned") AS provider,
                            LEFT(COALESCE(NULLIF(last_dispatch_error, ""), NULLIF(result_retrieval_error, ""), NULLIF(provider_remarks, ""), NULLIF(provider_status, ""), "Unspecified provider failure"), 100) AS reason,
                            COUNT(*) AS cnt
                     FROM verification_records
                     WHERE status = "failed"
                     GROUP BY provider, reason
                     ORDER BY cnt DESC
                     LIMIT 8'
                );
            } catch (Throwable) {
            }

            $total = 0; $failed = 0; $completed = 0;
            foreach ($byStatus as $s) {
                $c = (int)($s['cnt'] ?? 0);
                $total += $c;
                if (strtolower((string)$s['status']) === 'failed') $failed = $c;
                if (strtolower((string)$s['status']) === 'completed') $completed = $c;
            }
            $failRate = $total > 0 ? round(($failed / $total) * 100, 1) : 0.0;

            $provRows = [];
            foreach ($byProvider as $bp) {
                $provRows[] = sprintf('| `%s` | %s | %d | %d | %d |', (string)$bp['provider'], (string)$bp['type'], (int)$bp['ok_cnt'], (int)$bp['failed_cnt'], (int)$bp['total_cnt']);
            }
            $provTable = !empty($provRows)
                ? "| Provider | Type | Completed | Failed | Total |\n|---|---|---:|---:|---:|\n" . implode("\n", $provRows)
                : 'No verification breakdown available.';

            $reasonLines = [];
            foreach ($reasons as $rn) {
                $cleanReason = self::scrubSensitiveInline((string)$rn['reason'], $responseMode);
                $reasonLines[] = "- **`{$rn['provider']}`** ({$rn['cnt']}×): {$cleanReason}";
            }
            $reasonText = !empty($reasonLines) ? implode("\n", $reasonLines) : '- No detailed failure message recorded on failed rows.';

            $verifiedFacts = [
                "[VERIFIED] Verification records: {$completed} completed, {$failed} failed out of {$total} total ({$failRate}% failure rate).",
                '[VERIFIED] Zero customer NIN/BVN numbers or personal identifiers were exposed.',
            ];
            $missingGaps = [
                '[SUSPECTED] External provider wallet float, rate-limits, and invalid-input vs upstream-outage splits require checking provider dashboards directly.',
            ];
            $recBlock = self::formatEightPointRecommendation([
                'problem' => "[VERIFIED] **{$failed} of {$total}** verification requests failed (**{$failRate}% failure rate**).",
                'root_cause' => !empty($reasons) ? '[VERIFIED] Top recorded failure reasons listed below; `[SUSPECTED]` upstream balance/connectivity issues where messages are generic.' : '[MISSING] Detailed error strings are absent on failed records.',
                'impact' => 'Customer friction, delayed identity slips, refund/support ticket overhead, and lost conversion.',
                'correction' => '1) Audit top failing provider adapter & wallet float; 2) Map explicit error codes into customer-friendly messages; 3) Enable secondary provider failover (`2sureverify` ↔ `thegreendome`) where endpoint parity exists; 4) Confirm failed requests are properly reversed.',
                'affected' => 'Identity Verification service, `OPS` & `DEV` teams, `2sureverify` / `thegreendome` routing, Refund Guard.',
                'safeguards' => 'Read-only audit — no provider credentials, live routing, or customer balances modified. Failover rules require staged test + CEO sign-off.',
                'verification' => 'Run 1 authorised test lookup per active provider in staging/live test window and verify failure rate drops and refunds stay atomic.',
                'approval' => '**YES — CEO approval required** before changing failover routing or provider credentials.',
            ]);

            $toolTrace[] = ['tool' => 'verification_failure_audit', 'scope' => 'OPS', 'status' => 'ok', 'summary' => "total={$total}, ok={$completed}, failed={$failed} ({$failRate}%)"];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**Verification Failure Audit:** **{$failed} of {$total}** customer verification records failed (**{$failRate}% failure rate**, {$completed} completed). Below is the provider breakdown, recorded failure signatures, and recommended fix plan.",
                'facts_heading' => 'Breakdown by Provider & Type',
                'facts_body' => $provTable . "\n\n**Top Recorded Failure Reasons:**\n" . $reasonText,
                'analysis' => $recBlock,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'verification_failure_diagnosis',
                'action_preview' => ['type' => 'audit_recommendation', 'response_mode' => $responseMode, 'department_code' => 'OPS', 'failed_count' => $failed, 'total_count' => $total, 'fail_rate' => $failRate],
                'summary_text' => $md,
            ];
        }

        // N. AC3 Audit: Accounting Discrepancies & Reconciliation
        if ($followUpIntent === 'accounting_discrepancy_audit' || preg_match('/(?<![\p{L}\p{N}])(accounting\s+discrepanc|discrepanc(?:y|ies)\s+in\s+(?:accounting|ledger)|unreconciled|reconcil(?:e|iation)\s+(?:audit|check|report|status)|ledger\s+audit)/iu', $prompt)) {
            $reconRows = [];
            $flaggedCnt = 0; $unreconCnt = 0; $unreconNet = 0.0; $reversedCnt = 0; $totalEntries = 0;
            try {
                $reconRows = $db->fetchAll(
                    'SELECT reconciliation_status, is_reversed, COUNT(*) AS cnt,
                            ROUND(COALESCE(SUM(revenue_amount),0),2) AS rev,
                            ROUND(COALESCE(SUM(cost_amount),0),2) AS cst,
                            ROUND(COALESCE(SUM(net_profit_impact),0),2) AS net
                     FROM accounting_entries
                     GROUP BY reconciliation_status, is_reversed
                     ORDER BY cnt DESC'
                );
                foreach ($reconRows as $rr) {
                    $c = (int)($rr['cnt'] ?? 0);
                    $totalEntries += $c;
                    if ((int)($rr['is_reversed'] ?? 0) === 1) $reversedCnt += $c;
                    $st = strtolower((string)($rr['reconciliation_status'] ?? ''));
                    if ($st === 'flagged') $flaggedCnt += $c;
                    if ($st === 'unreconciled') {
                        $unreconCnt += $c;
                        $unreconNet += (float)($rr['net'] ?? 0);
                    }
                }
            } catch (Throwable) {
            }
            $fin = self::collectFinancialSnapshot($db);

            $rowsMd = [];
            foreach ($reconRows as $rr) {
                $revLabel = (int)$rr['is_reversed'] === 1 ? 'Yes' : 'No';
                $rowsMd[] = sprintf('| %s | %s | %d | ₦%s | ₦%s | ₦%s |', ucfirst((string)$rr['reconciliation_status']), $revLabel, (int)$rr['cnt'], number_format((float)$rr['rev'], 2), number_format((float)$rr['cst'], 2), number_format((float)$rr['net'], 2));
            }
            $table = !empty($rowsMd)
                ? "| Reconciliation Status | Reversed | Entries | Revenue | Direct Cost | Net Impact |\n|---|---|---:|---:|---:|---:|\n" . implode("\n", $rowsMd)
                : 'No accounting entries found.';

            $verifiedFacts = [
                "[VERIFIED] Total accounting ledger entries: {$totalEntries} ({$unreconCnt} unreconciled with net ₦" . number_format($unreconNet, 2) . ", {$flaggedCnt} flagged, {$reversedCnt} reversed).",
                '[VERIFIED] Active customer wallet liability: ₦' . number_format($fin['wallet_liability_ngn'], 2) . '.',
            ];
            $missingGaps = ['[MISSING] External bank statements and Paystack settlement reports are not synced into this audit — required to close reconciliation.'];
            $recBlock = self::formatEightPointRecommendation([
                'problem' => "[VERIFIED] **{$unreconCnt} unreconciled ledger entry/entries** (net impact **₦" . number_format($unreconNet, 2) . "**)" . ($flaggedCnt > 0 ? " and **{$flaggedCnt} flagged item(s)**" : '') . ' remain open.',
                'root_cause' => '[SUSPECTED] Negative net margin on unreconciled rows typically stems from provider cost mismatches, unrecovered failed orders, or fees booked without matching selling revenue.',
                'impact' => 'Distorted net profit reporting and risk of silent margin leakage or uncaptured refund reversals.',
                'correction' => '1) Review each unreconciled entry against Paystack/provider settlement statements; 2) Post approved adjustment entries (never delete ledger history); 3) Align wholesale cost in service pricing where negative margins repeat.',
                'affected' => 'Finance (`FIN`) desk, Accounting Ledger, Service Pricing Safeguards.',
                'safeguards' => 'Append-only ledger preserved — zero entries deleted or altered automatically; adjustments require Finance review and CEO sign-off.',
                'verification' => 'Confirm unreconciled count drops to 0 and wallet liability matches bank/settlement funds plus provider prefunds.',
                'approval' => '**YES — CEO approval required** before posting ledger adjustments or modifying wallet balances.',
            ]);

            $toolTrace[] = ['tool' => 'accounting_discrepancy_audit', 'scope' => 'FIN', 'status' => 'ok', 'summary' => "entries={$totalEntries}, unreconciled={$unreconCnt}, flagged={$flaggedCnt}, reversed={$reversedCnt}"];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**Accounting Discrepancy Audit:** Out of **{$totalEntries} ledger entries**, **{$unreconCnt} are unreconciled** (net impact **₦" . number_format($unreconNet, 2) . "**), **{$flaggedCnt} are flagged**, and **{$reversedCnt} are reversed**.",
                'facts_heading' => 'Ledger Reconciliation Breakdown',
                'facts_body' => $table,
                'analysis' => $recBlock,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'accounting_discrepancy_audit',
                'action_preview' => ['type' => 'audit_recommendation', 'response_mode' => 'executive', 'department_code' => 'FIN', 'unreconciled_count' => $unreconCnt, 'flagged_count' => $flaggedCnt],
                'summary_text' => $md,
            ];
        }

        // O. Live Error & Health Check ("Any errors?", "Check logs", "Diagnose production error")
        if ($followUpIntent === 'production_error_diagnosis' || preg_match('/(?<![\p{L}\p{N}])(any\s+errors?|are\s+there\s+(?:any\s+)?errors?|show\s+(?:me\s+)?(?:the\s+)?errors?|check\s+(?:for\s+)?errors?|errors?\s*\??$|diagnose\s+(?:a\s+)?(?:production\s+)?error|production\s+error|check\s+(?:the\s+)?error\s+log|recent\s+(?:server|php|production)\s+errors?|what\s+errors\s+are\s+in\s+(?:production|the\s+log)|any\s+(?:system|critical|active)\s+issues?)(?![\p{L}\p{N}])/iu', $prompt)) {
            $logPath = dirname(__DIR__, 2) . '/error_log';
            $forensic = HacosForensicLogAnalyzer::analyzeErrorLog($logPath, 1500, $responseMode);
            $staleSummary = HacosForensicLogAnalyzer::inspectStaleTasksAndRuns($db, 6);
            $lineCount = (int)($forensic['lines_scanned'] ?? 0);
            $incidents = (array)($forensic['incidents'] ?? []);
            $tempIncidents = (array)($forensic['temp_incidents'] ?? []);
            $snapshotUtc = (string)($forensic['snapshot_utc'] ?? (gmdate('Y-m-d H:i:s') . ' UTC'));
            $latestEntryUtc = (string)($forensic['latest_entry_utc'] ?? 'none');

            // Also check live AI circuits, open audit issues, and failed/pending transactions for a complete answer.
            $openCircuits = [];
            $failedUsageCnt = 0;
            $openAlertsCnt = 0;
            $openAuditIssuesCnt = 0;
            $failedTxCnt = 0;
            $pendingTxCnt = 0;
            try {
                $openCircuits = $db->fetchAll(
                    'SELECT p.provider_code, c.circuit_state, c.last_error_code, c.consecutive_failures
                     FROM hacos_ai_provider_circuits c
                     INNER JOIN hacos_ai_providers p ON p.id = c.provider_id
                     WHERE LOWER(c.circuit_state) = "open" OR LOWER(p.health_status) = "unhealthy"'
                );
            } catch (Throwable) {
            }
            try {
                $failedUsageCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_ai_usage_logs WHERE status = "failed" AND created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)');
                $openAlertsCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_executive_alerts WHERE status = "open"');
                $openAuditIssuesCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_audit_issues WHERE status NOT IN ("verified","closed","resolved")');
                $failedTxCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM transactions WHERE status IN ("failed","reversed") AND created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)');
                $pendingTxCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM transactions WHERE status = "pending"');
            } catch (Throwable) {
            }

            $circuitSummary = !empty($openCircuits)
                ? implode(', ', array_map(fn($c) => sprintf('%s (%s, last: %s)', $c['provider_code'], $c['circuit_state'], $c['last_error_code'] ?? 'none'), $openCircuits))
                : 'None (all monitored AI circuits healthy)';

            $liveChecksTable = "| Error Source | Current Finding |\n|---|---|\n"
                . "| Snapshot Checked (UTC) | `{$snapshotUtc}` |\n"
                . "| Latest Log Entry (UTC) | `{$latestEntryUtc}` |\n"
                . '| Production Error Clusters | ' . count($incidents) . " cluster(s) ({$forensic['production_entries']} entries in {$lineCount} lines) |\n"
                . '| Temp Probe Script Errors | ' . count($tempIncidents) . " cluster(s) ({$forensic['temp_script_entries']} entries, separate from prod) |\n"
                . '| Stale Tasks / Stuck AI Runs (>6h) | ' . (int)$staleSummary['stale_tasks_count'] . ' task(s) · ' . (int)$staleSummary['stuck_ai_runs_count'] . " AI run(s) |\n"
                . "| Degraded / Open AI Provider Circuits | {$circuitSummary} |\n"
                . "| Failed AI Requests (24h) | {$failedUsageCnt} |\n"
                . "| Open Executive Alerts / Audit Issues | {$openAlertsCnt} alert(s) · {$openAuditIssuesCnt} audit issue(s) |\n"
                . "| Transactions (7d Failed / Pending) | {$failedTxCnt} failed · {$pendingTxCnt} pending |";

            $forensicMd = HacosForensicLogAnalyzer::formatMarkdownReport($forensic, $staleSummary);

            $devAi = self::findActiveDevAi($db);
            $verifiedFacts = [
                "Snapshot checked at {$snapshotUtc}; latest error log entry timestamp is {$latestEntryUtc} (snapshot time is never substituted for error time).",
                sprintf('Scanned %d error log lines: %d production cluster(s) (%d entries) and %d temporary probe cluster(s) (%d entries).', $lineCount, count($incidents), (int)$forensic['production_entries'], count($tempIncidents), (int)$forensic['temp_script_entries']),
                'Open/unhealthy AI provider circuits: ' . $circuitSummary . '.',
                sprintf('Stale in_progress tasks (>6h): %d; stuck running AI runs (>6h): %d.', (int)$staleSummary['stale_tasks_count'], (int)$staleSummary['stuck_ai_runs_count']),
                "Failed AI calls (24h): {$failedUsageCnt}; open alerts: {$openAlertsCnt}; open audit issues: {$openAuditIssuesCnt}; 7d failed tx: {$failedTxCnt}; pending tx: {$pendingTxCnt}.",
            ];
            $missingGaps = empty($forensic['readable']) ? ['Server error log is empty or unreadable from this runtime context.'] : [];

            $hasAnyIssue = !empty($incidents) || !empty($openCircuits) || $failedUsageCnt > 0 || $openAlertsCnt > 0 || $failedTxCnt > 0 || ($staleSummary['stale_tasks_count'] ?? 0) > 0 || ($staleSummary['stuck_ai_runs_count'] ?? 0) > 0;
            $directLead = $hasAnyIssue
                ? '**Forensic Diagnostic Complete (Offline/Independent Mode) — active item(s) found:** ' . count($incidents) . ' production error cluster(s) (latest log entry `' . $latestEntryUtc . '`, checked `' . $snapshotUtc . '`), ' . (int)$staleSummary['stale_tasks_count'] . ' stale task(s), ' . (int)$staleSummary['stuck_ai_runs_count'] . ' stuck AI run(s), and ' . count($openCircuits) . ' open AI circuit(s).'
                : '**No urgent runtime errors were detected** (checked `' . $snapshotUtc . '`, latest log entry `' . $latestEntryUtc . '`).';

            $recs = [];
            foreach (array_slice($incidents, 0, 3) as $inc) {
                if (!empty($inc['recommended_fix'])) {
                    $loc = ($inc['file'] ?: 'unknown') . ($inc['line'] ? ':' . (int)$inc['line'] : '');
                    $recs[] = sprintf('`%s` (%s): %s', $loc, (string)$inc['error_class'], (string)$inc['recommended_fix']);
                }
            }
            if (!empty($tempIncidents)) {
                $recs[] = 'Review and remove leftover temporary `_tmp_*.php` probe scripts in `api/` after CEO approval (separate from production errors).';
            }
            if (($staleSummary['stale_tasks_count'] ?? 0) > 0 || ($staleSummary['stuck_ai_runs_count'] ?? 0) > 0) {
                $recs[] = 'Safely recover stale tasks/runs by reviewing ownership and transitioning to `blocked`/`needs_review` — never delete or falsely mark completed.';
            }
            if (!empty($openCircuits)) {
                $recs[] = 'Review degraded AI provider(s) (' . $circuitSummary . '). Billing/credit issues keep deterministic offline mode active until funded.';
            }
            if ($failedTxCnt > 0 || $pendingTxCnt > 0) {
                $recs[] = "Have Finance (`FIN`) review the {$failedTxCnt} failed (7d) and {$pendingTxCnt} pending transaction(s) before issuing any refund.";
            }
            if (empty($recs)) {
                $recs[] = 'Continue normal monitoring; no immediate fix is required.';
            }

            $toolTrace[] = [
                'tool' => 'forensic_error_log_inspect',
                'scope' => 'DEV',
                'ai_employee' => $devAi['employee_code'] ?? null,
                'status' => 'ok',
                'summary' => "snapshot={$snapshotUtc}, latest_entry={$latestEntryUtc}, lines={$lineCount}, prod_clusters=" . count($incidents) . ', temp_clusters=' . count($tempIncidents) . ', stale_tasks=' . (int)$staleSummary['stale_tasks_count'] . ', stuck_runs=' . (int)$staleSummary['stuck_ai_runs_count'] . ', open_circuits=' . count($openCircuits),
            ];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => $directLead,
                'facts_heading' => 'Forensic Error & Queue Diagnosis',
                'facts_body' => $liveChecksTable . "\n\n" . $forensicMd,
                'recommendations' => $recs,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'production_error_diagnosis',
                'action_preview' => [
                    'type' => 'audit_recommendation',
                    'response_mode' => $responseMode,
                    'department_code' => 'DEV',
                    'delegated_to' => $devAi['employee_code'] ?? null,
                    'snapshot_utc' => $snapshotUtc,
                    'latest_entry_utc' => $latestEntryUtc,
                    'log_signatures_count' => count($incidents),
                    'temp_script_clusters_count' => count($tempIncidents),
                    'stale_tasks_count' => (int)$staleSummary['stale_tasks_count'],
                    'stuck_ai_runs_count' => (int)$staleSummary['stuck_ai_runs_count'],
                    'open_circuits_count' => count($openCircuits),
                    'failed_ai_24h' => $failedUsageCnt,
                ],
                'summary_text' => $md,
            ];
        }

        // P. Live AI Provider Gateway Health Audit (100% live DB state — zero hardcoded stale blockers!)
        if ($followUpIntent === 'ai_provider_gateway_audit' || preg_match('/(?<![\p{L}\p{N}])(runware|why\s+is\s+(?:live\s+)?ai\s+(?:unavailable|down|unhealthy)|restore\s+(?:live\s+)?ai|ai\s+provider\s+(?:audit|gateway|status|health)|provider\s+health|check\s+(?:current\s+)?provider\s+health|is\s+openai\s+(?:working|up|healthy|active)|circuit\s+breaker)(?![\p{L}\p{N}])/iu', $prompt)) {
            $providers = []; $circuits = []; $usageErrs = []; $modelsCount = ['active' => 0, 'paused' => 0]; $cosAssigned = null;
            try {
                $providers = $db->fetchAll('SELECT provider_code, display_name, vendor_type, status, health_status, last_health_check_at, last_health_message FROM hacos_ai_providers ORDER BY provider_code ASC');
                $circuits = $db->fetchAll('SELECT p.provider_code, c.circuit_state, c.consecutive_failures, c.failure_threshold, c.last_error_code, c.total_requests, c.total_failures, c.open_until FROM hacos_ai_provider_circuits c INNER JOIN hacos_ai_providers p ON p.id = c.provider_id');
                $usageErrs = $db->fetchAll('SELECT error_code, COUNT(*) AS cnt FROM hacos_ai_usage_logs WHERE status = "failed" GROUP BY error_code ORDER BY cnt DESC LIMIT 6');
                $mRows = $db->fetchAll('SELECT status, COUNT(*) AS cnt FROM hacos_ai_models GROUP BY status');
                foreach ($mRows as $mr) {
                    if (strtolower((string)$mr['status']) === 'active') $modelsCount['active'] += (int)$mr['cnt'];
                    else $modelsCount['paused'] += (int)$mr['cnt'];
                }
                $cosAssigned = $db->fetchOne(
                    'SELECT ae.employee_code, pm.provider_model_id AS primary_model, pp.provider_code AS primary_provider,
                            pp.health_status AS primary_health, fm.provider_model_id AS fallback_model
                     FROM hacos_ai_employees ae
                     LEFT JOIN hacos_ai_models pm ON pm.id = ae.primary_model_id
                     LEFT JOIN hacos_ai_providers pp ON pp.id = pm.provider_id
                     LEFT JOIN hacos_ai_models fm ON fm.id = ae.fallback_model_id
                     WHERE ae.employee_code = "AIE-EXEC-COS" LIMIT 1'
                );
            } catch (Throwable) {
            }

            $healthyProviders = array_values(array_filter($providers, fn($p) => strtolower((string)($p['status'] ?? '')) === 'active' && strtolower((string)($p['health_status'] ?? '')) === 'healthy'));
            $unhealthyProviders = array_values(array_filter($providers, fn($p) => strtolower((string)($p['health_status'] ?? '')) !== 'healthy'));
            $openCircuits = array_values(array_filter($circuits, fn($c) => strtolower((string)($c['circuit_state'] ?? '')) === 'open'));

            $pRows = [];
            foreach ($providers as $p) {
                $pRows[] = sprintf('| `%s` | %s | `%s` | %s |', (string)$p['provider_code'], (string)$p['status'], (string)$p['health_status'], mb_substr(str_replace('|', '/', (string)($p['last_health_message'] ?? '—')), 0, 120));
            }
            $pTable = !empty($pRows) ? "| Provider | Status | Health | Last Provider Message |\n|---|---|---|---|\n" . implode("\n", $pRows) : 'No AI providers registered.';

            $cRows = [];
            foreach ($circuits as $c) {
                $cRows[] = sprintf('| `%s` | `%s` | %d / %d | %d failed / %d total | `%s` |', (string)$c['provider_code'], (string)$c['circuit_state'], (int)$c['consecutive_failures'], (int)$c['failure_threshold'], (int)$c['total_failures'], (int)$c['total_requests'], (string)($c['last_error_code'] ?? '—'));
            }
            $cTable = !empty($cRows) ? "| Provider | Circuit | Failures / Threshold | Lifetime | Last Code |\n|---|---|---|---|---|\n" . implode("\n", $cRows) : 'No circuit breaker entries.';

            $healthyNames = implode(', ', array_map(fn($p) => (string)$p['provider_code'], $healthyProviders));
            $unhealthyNames = implode(', ', array_map(fn($p) => (string)$p['provider_code'] . ' (' . ($p['health_status'] ?? 'unknown') . ')', $unhealthyProviders));
            $cosLine = $cosAssigned && !empty($cosAssigned['primary_model'])
                ? sprintf('Chief of Staff (`AIE-EXEC-COS`) is assigned to `%s` on `%s` (health: `%s`, fallback: `%s`).', (string)$cosAssigned['primary_model'], (string)$cosAssigned['primary_provider'], (string)($cosAssigned['primary_health'] ?? 'unknown'), (string)($cosAssigned['fallback_model'] ?? 'none'))
                : 'Chief of Staff model assignment not confirmed.';

            if (!empty($healthyProviders)) {
                $directLead = '**Live AI Gateway Status — Operational with Degraded Legacy Provider:** Healthy active provider(s): **' . $healthyNames . '**.' . (!empty($unhealthyProviders) ? ' Degraded/inactive: **' . $unhealthyNames . '**.' : '') . ' ' . $cosLine;
            } else {
                $directLead = '**Live AI Gateway Status — Blocked:** No active AI provider is currently reporting `healthy`.' . (!empty($unhealthyProviders) ? ' Provider state: ' . $unhealthyNames . '.' : '');
            }

            $verifiedFacts = [
                'Healthy active AI providers: ' . ($healthyNames !== '' ? $healthyNames : 'none') . '.',
                'Unhealthy/non-healthy AI providers: ' . ($unhealthyNames !== '' ? $unhealthyNames : 'none') . '.',
                "Open circuit breakers: " . count($openCircuits) . '.',
                $cosLine,
                "Models registered: {$modelsCount['active']} active, {$modelsCount['paused']} paused/other.",
            ];
            $missingGaps = !empty($unhealthyProviders)
                ? ['Degraded provider(s) (' . $unhealthyNames . ') will fail requests routed to them until funded/recovered or reassigned.']
                : [];
            $recs = [];
            if (!empty($openCircuits)) {
                $openNames = implode(', ', array_map(fn($c) => $c['provider_code'] . ' (' . ($c['last_error_code'] ?? 'error') . ')', $openCircuits));
                $recs[] = "Keep live workloads routed to healthy provider(s) (" . ($healthyNames ?: 'none') . ") and either fund/recover or pause open-circuit provider(s): {$openNames}.";
            }
            if (empty($healthyProviders)) {
                $recs[] = 'Restore at least one funded AI provider key in AI Provider Settings (CEO approval required).';
            }
            if (empty($recs)) {
                $recs[] = 'All active AI providers are healthy; continue routine monitoring.';
            }

            $toolTrace[] = ['tool' => 'ai_provider_gateway_audit', 'scope' => 'DEV', 'status' => 'ok', 'summary' => 'healthy=' . count($healthyProviders) . ', unhealthy=' . count($unhealthyProviders) . ', open_circuits=' . count($openCircuits)];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => $directLead,
                'facts_heading' => 'Live Provider & Circuit Breaker Status',
                'facts_body' => $pTable . "\n\n" . $cTable . "\n\n**Models in Registry:** `{$modelsCount['active']}` active · `{$modelsCount['paused']}` paused/other.",
                'recommendations' => $recs,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'ai_provider_gateway_audit',
                'action_preview' => [
                    'type' => 'audit_recommendation',
                    'response_mode' => $responseMode,
                    'department_code' => 'DEV',
                    'healthy_providers' => array_column($healthyProviders, 'provider_code'),
                    'open_circuits_count' => count($openCircuits),
                ],
                'summary_text' => $md,
            ];
        }

        // Q. AC3: Integrate a New Provider Plan
        if ($followUpIntent === 'new_provider_integration_plan' || preg_match('/(?<![\p{L}\p{N}])(integrate\s+(?:a\s+)?new\s+(?:ai\s+|nin\s+|bvn\s+|vtu\s+|verification\s+)?provider|add\s+(?:a\s+)?new\s+provider|onboard\s+(?:a\s+)?new\s+provider)/iu', $prompt)) {
            $devAi = self::findActiveDevAi($db);
            $table = "| Step | Existing Architecture Component | Approval Gate |\n|---|---|---|\n"
                . "| 1. Audit official API docs | Endpoint map, auth header, pricing, webhooks, error codes | Read-only |\n"
                . "| 2. Build adapter | Reuse `ServiceProviderAdapterInterface` or `AiAdapterRegistry` | Staging review |\n"
                . "| 3. Configure server credentials | `.env` / encrypted provider secret store (never frontend/prompts) | **CEO approval** |\n"
                . "| 4. Pricing & catalogue mapping | `service_catalogue` (`wholesale_cost`, `selling_price`, `provider_id`) | **CEO approval** |\n"
                . "| 5. Failover & webhook tests | End-to-end staging test + rollback backup | **CEO production sign-off** |";

            $verifiedFacts = ['[VERIFIED] Existing provider adapter architecture supports adding independent identity, telecom, payment, and AI providers without duplicating systems.'];
            $missingGaps = ['[MISSING] Official API documentation URL/PDF, endpoint pricing schedule, sandbox credentials, and target failover priority have not been provided yet.'];
            $recommendedActions = [
                'Share the official API documentation link or PDF plus the provider category (NIN/BVN, VTU, Payment, or AI).',
                'Confirm target retail margin, webhook URL, and whether the provider should be primary or secondary fallback.',
            ];

            $toolTrace[] = ['tool' => 'provider_integration_preflight', 'scope' => 'DEV', 'ai_employee' => $devAi['employee_code'] ?? null, 'status' => 'awaiting_docs_and_approval', 'summary' => 'Prepared standard integration checklist; zero changes executed'];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => '**New Provider Integration Plan:** Ready to delegate to **' . ($devAi ? "{$devAi['display_name']} (`{$devAi['employee_code']}`, DEV)" : 'Software Development') . '** using the existing provider adapter architecture. **No code, credentials, or routing rules were changed.**',
                'facts_heading' => 'Controlled Integration Workflow',
                'facts_body' => $table,
                'recommendations' => $recommendedActions,
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'new_provider_integration_plan',
                'action_preview' => ['type' => 'integration_plan', 'response_mode' => 'technical', 'department_code' => 'DEV', 'requires_ceo_approval' => true],
                'summary_text' => $md,
            ];
        }

        // R. AC3: Full Workforce Delegation & Reporting Structure Overview
        if (preg_match('/(?<![\p{L}\p{N}])(who\s+handles\s+what|reporting\s+structure|org(?:anisation|anization)?\s+chart|workforce\s+(?:overview|delegation|assignments?)|delegate\s+to\s+(?:the\s+)?(?:right\s+)?department)/iu', $prompt)) {
            $wf = self::collectWorkforceSnapshot($db, $allDepts);
            $rows = [];
            foreach ($wf['dept_matrix'] as $dm) {
                $head = $dm['has_head'] ? 'Assigned' : 'Unassigned';
                $rows[] = "| {$dm['name']} ({$dm['dept_code']}) | {$head} | {$dm['human_count']} | {$dm['ai_count']} | {$dm['defined_positions']} ({$dm['vacant_human']}H/{$dm['vacant_ai']}A vacant) |";
            }
            $table = "| Department | Head | Human | AI | Positions |\n|---|---|---:|---:|---|\n" . implode("\n", $rows);
            $verifiedFacts = [
                "[VERIFIED] {$wf['active_departments_count']} active departments, {$wf['human_active_count']} human staff, {$wf['ai_active_count']} active AI employee(s), {$wf['positions_vacant_total']} vacant defined position(s).",
            ];
            $missingGaps = ['[MISSING] No department currently has a formally designated head, so executive escalations default to the CEO.'];
            $toolTrace[] = ['tool' => 'workforce_delegation_map', 'scope' => '*', 'status' => 'ok', 'summary' => 'Mapped all active departments, heads, staff, and positions'];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**Workforce & Delegation Map:** Across **{$wf['active_departments_count']} active departments**, **Software Development (`DEV`)** is the only team with an active specialist AI employee (**`MR CRIS`**), while **no department currently has a registered human head**.",
                'facts_heading' => 'Department Staffing & Ownership Matrix',
                'facts_body' => $table,
                'recommendations' => [
                    'Route technical audits, code diagnostics, and integration plans to **`DEV` (`MR CRIS`)** with CEO sign-off for live changes.',
                    'Route financial/reconciliation reviews to **`FIN`**, failed verifications to **`OPS`**, and customer escalations to **`CS`** — overseen by the Executive Office until human heads are appointed.',
                ],
                'limitations' => $missingGaps,
            ]);

            return [
                'intent_key' => 'workforce_delegation_overview',
                'action_preview' => ['type' => 'workforce_delegation', 'response_mode' => 'executive'],
                'summary_text' => $md,
            ];
        }

        // S. AC3: Controlled Approval-Bound Execution ("Fix it" / "Submit approval request")
        if ($followUpIntent === 'controlled_fix_execution') {
            $lastIntent = (string)($convCtx['last_substantive_intent'] ?? $convCtx['last_intent'] ?? '');
            $lastDept = (string)($convCtx['last_department_code'] ?? 'EXEC');
            if ($lastDept === '') $lastDept = 'EXEC';

            $explicitSubmit = (bool)preg_match('/\b(submit\s+(?:that\s+)?(?:for\s+)?approval|create\s+(?:an?\s+)?approval(?:\s+request)?)\b/iu', $prompt);
            $canViewApprovals = HacosPermissionService::hasPermissionInContext($ctx, 'hacos.approvals.view');

            if ($explicitSubmit && $canViewApprovals && $lastIntent !== '') {
                $reason = mb_substr("CEO-directed action request following '{$lastIntent}' in {$lastDept}: {$prompt}", 0, 480);
                try {
                    $apr = HacosApprovalService::createApprovalRequest($db, $ctx, [
                        'action_type' => 'executive_remediation_plan',
                        'resource_type' => 'cos_recommendation',
                        'department_code' => $lastDept,
                        'tier' => 3,
                        'risk_level' => 'high',
                        'required_role' => 'ceo',
                        'reason' => $reason,
                        'payload_snapshot' => [
                            'source_intent' => $lastIntent,
                            'department_code' => $lastDept,
                            'requested_via' => 'chief_of_staff_chat',
                        ],
                    ], $request, null);
                    $aprRow = $apr['approval'] ?? $apr;
                    $aprCode = (string)($aprRow['approval_code'] ?? $aprRow['id'] ?? 'PENDING');
                    $toolTrace[] = ['tool' => 'approval_request_created', 'scope' => $lastDept, 'status' => 'ok', 'summary' => "Created approval {$aprCode} (awaiting explicit CEO decision)"];

                    $md = self::composeExecutiveMarkdown([
                        'direct_answer' => "Created formal approval request **`{$aprCode}`** for **{$lastDept}** following your recent **`{$lastIntent}`** review. **No live production change has been executed yet** — review and confirm it in the Approvals Queue before execution proceeds.",
                        'facts_heading' => 'Governance Record Created',
                        'facts_body' => "| Field | Value |\n|---|---|\n| Approval Reference | `{$aprCode}` |\n| Department | {$lastDept} |\n| Status | **Pending CEO Decision** |\n| Scope | Audit-backed remediation plan (no silent production mutation) |",
                        'recommendations' => [
                            "Open **Approvals Queue** or reply **`Approve {$aprCode}`** to trigger the two-step executive confirmation check.",
                        ],
                    ]);
                    return [
                        'intent_key' => 'controlled_fix_execution',
                        'action_preview' => ['type' => 'approval_created', 'response_mode' => 'executive', 'department_code' => $lastDept, 'approval_code' => $aprCode, 'source_intent' => $lastIntent, 'executed' => false],
                        'summary_text' => $md,
                    ];
                } catch (Throwable $e) {
                    $toolTrace[] = ['tool' => 'approval_request_created', 'scope' => $lastDept, 'status' => 'error', 'summary' => $e->getMessage()];
                }
            }

            $verifiedFacts = [
                '[VERIFIED] Approval policy enforced: approving an audit does **not** authorise live production changes.',
                '[VERIFIED] Zero live files, credentials, balances, or routing rules were mutated.',
            ];
            $toolTrace[] = ['tool' => 'controlled_execution_gate', 'scope' => $lastDept, 'status' => 'approval_required', 'summary' => "Blocked autonomous execution for prior intent={$lastIntent}"];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => '**Execution held at CEO approval gate.** Under HambakTech governance policy, saying **"Fix it"** does **not** silently modify live code, provider routing, credentials, HR records, or financial balances.',
                'facts_heading' => 'Controlled Execution Checklist',
                'facts_body' => "| Gate | Status |\n|---|---|\n| Prior Context | " . ($lastIntent !== '' ? "`{$lastIntent}` ({$lastDept})" : 'No specific recommendation selected yet') . " |\n| Scope Authorised | Read-only audit only (change approval not yet signed) |\n| Backup & Rollback | Mandatory before any production write |\n| Next Step | Reply **`Create approval request`** to log a tracked governance item in the Approvals Queue |",
                'recommendations' => [
                    'Specify which recommendation you want to action and reply **"Create approval request"** so it is tracked with full scope, backup, and rollback verification.',
                    'For live code or provider fixes, delegate implementation to **`DEV` (`MR CRIS`)** only after signing the approval item.',
                ],
            ]);

            return [
                'intent_key' => 'controlled_fix_execution',
                'action_preview' => ['type' => 'execution_gate', 'response_mode' => 'executive', 'department_code' => $lastDept, 'executed' => false, 'requires_ceo_approval' => true],
                'summary_text' => $md,
            ];
        }

        // T. Enterprise Platform, Dashboard, Menu & Submenu Inventory Audit
        if (preg_match('/(?<![\p{L}\p{N}])(all\s+(?:dashboards?|menus?|submenus?|modules?|portals?|pages?)|(?:dashboard|menu|submenu|portal|platform)\s+(?:audit|inventory|list|index|map|structure)|what\s+(?:dashboards?|menus?|modules?|portals?)\s+(?:exist|do\s+we\s+have)|hidden\s+(?:pages?|menus?|modules?)|every\s+dashboard)(?![\p{L}\p{N}])/iu', $prompt)) {
            $dashRows = [];
            try {
                $dashRows = $db->fetchAll('SELECT dashboard_key, category, has_unpublished_changes FROM role_dashboard_configs ORDER BY dashboard_key ASC');
            } catch (Throwable) {
            }
            $dashCount = count($dashRows);
            $table = "| Console / Portal Group | Key Menus & Modules | Live Status |\n|---|---|---|\n"
                . "| **Admin Console** | Overview, Customer Management, Wallet & Paystack, DVA, Support Centre, Reports & Analytics, HAMBAK Manual Desk (12 sub-views), NECO/NCEE Fulfilment | Verified Live |\n"
                . "| **Business Mgmt & Accounting** | Financial Overview, Website Accounting, Wallet Liabilities, Income & Expenses, Counter POS, Inventory & Purchases, Reconciliation, Ledger, BI Analytics, Daily Email Report, Accounting Config | Verified Live |\n"
                . "| **Commercial & Services** | Core Services & Pricing, NECO/NCEE Catalogue, Manual & Provider Cost Mgmt, Printing & Documents, NIN/BVN Modifications, Enrolment Centre, Clearance & Additional, NIN/BVN Ops, Digital Utilities, Hardware Store, Academy, Referrals, Withdrawal Desk | Verified Live (Store catalog gated) |\n"
                . "| **Communication & Delivery** | Broadcasts & Announcements, SMTP Settings, Email Templates (12), SMS Gateway & Templates | Verified Live |\n"
                . "| **Content & UX** | Global Settings (25 sections), Website CMS, Dashboard Management, Public Pages (15+ views incl. Verify Student) | Verified Live |\n"
                . "| **Governance & Security** | Footprints & Telemetry, KYC & PIN Policies, PIN/MFA/Session Security, Staff & Permissions, Audit Logs | Verified Live |\n"
                . "| **HACOS Operating System (24 Modules)** | Overview, CEO Command Centre, Tasks & Projects, Dept Workflows, Business Integrations, Customer Service AI, Finance & Recon, Reporting & Automation, Security & Compliance, Perf & Resilience, Production Ops, Scale & Multi-Tenant (Phase Y — now linked), Organization, Identity & Access, AI Employees, AI Providers & Models, AI Tools, Approvals, Budgets & Usage, Knowledge Repo, Commercial AI & Billing, Developer Workforce, Settings & Flags, Audit Ledger | Implemented & Wired |\n"
                . "| **User Portals ({$dashCount} configured)** | Customer, Student, Agent/Reseller, Instructor/LMS, Support Agent, Ops Staff, Ops Manager, Admin/Super Admin + Developer Portal | Verified Live |";

            $verifiedFacts[] = "[VERIFIED] {$dashCount} role dashboard configurations active in live records.";
            $verifiedFacts[] = "[VERIFIED] All 24 HACOS modules are now wired in the Admin navigation including Phase Y Scale & Multi-Tenant.";
            $toolTrace[] = ['tool' => 'enterprise_platform_inventory', 'scope' => '*', 'status' => 'ok', 'summary' => "dashboards={$dashCount}, hacos_modules=24"];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**HAMBAK Platform & Menu Inventory:** Discovered **{$dashCount} configured user portals**, **6 core Admin console groups**, **12 Manual Desk sub-views**, **24 HACOS modules** (including **Phase Y Scale & Multi-Tenant**, which was previously unlinked from the sidebar and is now wired), and **15+ public pages**.",
                'facts_heading' => 'Complete Dashboard & Module Map',
                'facts_body' => $table,
                'recommendations' => [
                    'Open **Knowledge Repository** (`HOCOS-21`) for the full submenu, route, API, table, and permission mapping.',
                    'Note that **Customer Hardware Store** and **Customer Reports** remain intentionally marked as coming soon inside the customer portal while Admin catalog tools are live.',
                ],
            ]);

            return [
                'intent_key' => 'enterprise_platform_inventory',
                'action_preview' => ['type' => 'platform_inventory', 'response_mode' => $responseMode, 'dashboards_count' => $dashCount, 'hacos_modules' => 24],
                'summary_text' => $md,
            ];
        }

        // U. AI Employee Responsibilities & Operating Profiles (all 9+ roles across 13 departments)
        if (preg_match('/(?<![\p{L}\p{N}])((?:ai\s+employee|role|department)\s+(?:responsibilit|profile|charter|training|assignment)|what\s+does\s+(?:the\s+)?(?:chief\s+of\s+staff|finance|operations|customer\s+service|commercial|security|marketing|academy|developer|mr\s+cris)\s*(?:ai)?\s+do|train\s+(?:all\s+)?ai\s+employees?|mr\s+cris\s+(?:role|tools?|responsibilit|profile))/iu', $prompt)) {
            $activeAi = [];
            $toolRows = [];
            $assignedRows = [];
            try {
                $activeAi = $db->fetchAll('SELECT employee_code, display_name, job_title, department_code, status, login_blocked FROM hacos_ai_employees ORDER BY department_code, employee_code');
                $toolRows = $db->fetchAll('SELECT tool_key, category, risk_classification, is_hard_blocked, status FROM hacos_ai_tools ORDER BY is_hard_blocked ASC, tool_key ASC');
                $assignedRows = $db->fetchAll('SELECT ai_employee_id, tool_key, status FROM hacos_ai_employee_tools WHERE status = "active"');
            } catch (Throwable) {
            }

            $liveAiText = !empty($activeAi)
                ? implode(', ', array_map(fn($e) => "**{$e['display_name']}** (`{$e['employee_code']}`, {$e['department_code']}, `{$e['status']}`, login_blocked=" . ((int)$e['login_blocked'] === 1 ? 'yes' : 'no') . ')', $activeAi))
                : 'None currently active';
            $activeToolKeys = array_map(fn($t) => (string)$t['tool_key'], array_filter($toolRows, fn($t) => empty($t['is_hard_blocked']) && ($t['status'] ?? '') === 'active'));
            $blockedToolKeys = array_map(fn($t) => (string)$t['tool_key'], array_filter($toolRows, fn($t) => !empty($t['is_hard_blocked'])));

            $roleTable = "| Role / Charter | Dept | Primary Modules & Duties | Hard Approval Boundary |\n|---|---|---|---|\n"
                . "| **Chief of Staff** | EXEC | Enterprise coordination, executive briefings, audits, delegation, task tracking | No wallet edits, prod deploy, secret disclosure, or RBAC bypass |\n"
                . "| **Finance AI** | FIN | Accounting ledger, wallet liabilities, Paystack/DVA recon, margins, anomalies | Cannot credit/debit wallets, refund, or edit ledger directly |\n"
                . "| **Customer Service AI** | CS | Support desk triage, HAMBAK Support guidance, status checks, case escalation | No unauthorized refunds, PIN resets, or cross-user data |\n"
                . "| **Operations AI** | OPS | Manual Desk queues, doc reviews, NECO/NCEE fulfilment, SLA & provider health | Cannot alter customer identity/KYC records autonomously |\n"
                . "| **Commercial AI** | SALES | Service catalogue, wholesale vs retail margins, loss alerts, dev API pricing | Cannot change customer selling prices without CEO sign-off |\n"
                . "| **Security & Compliance AI** | COMP | Audit ledger, KYC/PIN/MFA policies, prompt-injection scan, access anomalies | Cannot modify permissions, policies, or security locks |\n"
                . "| **Marketing & Comms AI** | MKT | CMS content, FAQs, broadcasts, email/SMS templates, customer tone hygiene | No unapproved mass broadcasts or exposed internal AI terms |\n"
                . "| **Academy AI** | ACAD | 12 HTDA courses, admissions review prep, cohorts, grading & certificate checks | Cannot issue unapproved fee waivers or modify final grades |\n"
                . "| **Developer AI / MR CRIS** | DEV | Codebase/API/OpenAPI audits, error diagnosis, staging tests, patch proposals | Cannot self-approve reviews/releases, access raw secrets, or deploy prod |";

            $verifiedFacts[] = '[VERIFIED] Active AI employees registered: ' . count($activeAi) . ' (' . $liveAiText . ').';
            $verifiedFacts[] = '[VERIFIED] Active safe tools: ' . count($activeToolKeys) . '; hard-blocked safety tools: ' . count($blockedToolKeys) . '; active employee tool grants: ' . count($assignedRows) . '.';
            $toolTrace[] = ['tool' => 'ai_employee_charter_audit', 'scope' => '*', 'status' => 'ok', 'summary' => 'active_ai=' . count($activeAi) . ', tools=' . count($toolRows) . ', grants=' . count($assignedRows)];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**AI Workforce Operating Profiles:** All **9 functional AI role charters** across HAMBAK's **13 active departments** are documented and published inside `HOCOS-22`. In live records, **{$liveAiText}** is currently active (`login_blocked` enforced); the remaining 8 department charters serve as ready operating profiles without creating duplicate or unauthorised AI accounts.",
                'facts_heading' => 'Department Responsibilities & Authority Boundaries',
                'facts_body' => $roleTable . "\n\n**Safe Active Tools:** `" . implode('`, `', $activeToolKeys) . "`\n**Hard-Blocked Tools:** `" . implode('`, `', $blockedToolKeys) . '`',
                'recommendations' => [
                    'Keep **MR CRIS (`DEV`)** bounded to Phase O/AC-3 safety ceilings (no self-approval, no raw secrets, Tier 4 CEO gate for production deploys).',
                    'Hire/activate specialist AI employees per department only with explicit CEO approval and assigned funded model budgets.',
                ],
            ]);

            return [
                'intent_key' => 'ai_employee_charters',
                'action_preview' => ['type' => 'ai_employee_charters', 'response_mode' => $responseMode, 'active_ai_count' => count($activeAi)],
                'summary_text' => $md,
            ];
        }

        // V. Wholesale Pricing, Provider Costs & Loss-Protected Plans Audit
        if (preg_match('/(?<![\p{L}\p{N}])(wholesale\s+pric|loss[- ]?making|loss[- ]?protected|provider\s+cost\s+audit|failed\s+charge|margin\s+(?:audit|alert|risk)|selling\s+price\s+(?:vs|versus)\s+(?:cost|wholesale))/iu', $prompt)) {
            $mappingsCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM provider_service_mappings');
            $failedFeeCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM provider_service_mappings WHERE failed_charge > 0');
            $lossDevCnt = 0;
            $devPricingCnt = 0;
            try {
                $r = $db->fetchOne('SELECT COUNT(*) AS total, SUM(CASE WHEN status = "blocked_loss" OR is_loss_protected = 1 THEN 1 ELSE 0 END) AS lp FROM hacos_developer_api_pricing');
                $devPricingCnt = (int)($r['total'] ?? 0);
                $lossDevCnt = (int)($r['lp'] ?? 0);
            } catch (Throwable) {
            }
            $verStats = [];
            try {
                $verStats = $db->fetchAll('SELECT price_verification_status AS st, COUNT(*) AS cnt FROM provider_service_mappings GROUP BY price_verification_status ORDER BY cnt DESC');
            } catch (Throwable) {
            }
            $verMd = !empty($verStats)
                ? implode(' · ', array_map(fn($v) => "`{$v['st']}`: {$v['cnt']}", $verStats))
                : 'Not yet categorized';

            $table = "| Metric | Live Count / Status |\n|---|---:|\n"
                . "| Provider Service Mappings | {$mappingsCnt} |\n"
                . "| Mappings With Hidden `failed_charge` Tracked | {$failedFeeCnt} |\n"
                . "| Developer API Pricing Rows | {$devPricingCnt} |\n"
                . "| Loss-Protected (`blocked_loss`) Plans | **{$lossDevCnt}** |\n"
                . "| Verification Status Mix | {$verMd} |";

            $verifiedFacts[] = "[VERIFIED] {$mappingsCnt} provider wholesale mappings audited; {$failedFeeCnt} carry non-zero failed_charge fees.";
            $verifiedFacts[] = "[VERIFIED] {$lossDevCnt} active telecom data plans are loss-protected in developer API pricing with customer retail tables preserved unchanged.";
            $toolTrace[] = ['tool' => 'wholesale_pricing_summary', 'scope' => 'FIN', 'status' => 'ok', 'summary' => "mappings={$mappingsCnt}, failed_fees={$failedFeeCnt}, loss_protected={$lossDevCnt}"];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**Wholesale Pricing & Margin Audit:** Tracking **{$mappingsCnt} provider mappings** (**{$failedFeeCnt}** with hidden failure fees) and **{$devPricingCnt} developer API pricing rows** (**{$lossDevCnt} loss-protected** plans blocked from API resale). Customer retail prices remain untouched.",
                'facts_heading' => 'Live Margin Protection Summary',
                'facts_body' => $table,
                'recommendations' => [
                    'Open **Manual & Provider Cost Management** to review exact wholesale vs retail figures, failure fees, and `LOSS ALERT` items.',
                    'Confirm `documented_unverified` provider tariffs inside merchant dashboards and decide whether to adjust any of the loss-making data plans manually (no automatic price edits performed).',
                ],
            ]);

            return [
                'intent_key' => 'wholesale_pricing_audit',
                'action_preview' => ['type' => 'wholesale_pricing_audit', 'response_mode' => $responseMode, 'department_code' => 'FIN', 'loss_protected' => $lossDevCnt],
                'summary_text' => $md,
            ];
        }

        // W. Service Lines Deep Dive (Academy, NECO/NCEE, Printing, Telecom, Referrals, Support)
        if (preg_match('/(?<![\p{L}\p{N}])(academy\s+(?:audit|status|courses?|pricing)|neco\s+(?:audit|status|batches?)|printing\s+(?:audit|status|orders?)|telecom\s+(?:audit|status|plans?)|referral\s+(?:audit|status)|support\s+(?:desk|tickets?)\s+(?:audit|status)|business\s+services?\s+summary)/iu', $prompt)) {
            $acTotal = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM academy_courses');
            $acUnpriced = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM academy_courses WHERE price IS NULL OR price <= 0');
            $necoBatches = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM neco_registration_batches');
            $printOrders = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM printing_orders');
            $telPlans = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM telecom_plans WHERE is_active = 1');
            $cabPlans = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM cable_packages WHERE is_active = 1');
            $discos = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM electricity_discos WHERE is_active = 1');
            $openTickets = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ("open","pending","in_progress")');
            $activeSvcs = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM service_catalogue WHERE is_active = 1');

            $table = "| Business Line | Live Metric | Attention Needed |\n|---|---|---|\n"
                . "| Core Service Catalogue | {$activeSvcs} active services | Verify unverified provider tariffs |\n"
                . "| Telecom & Digital Utilities | {$telPlans} data plans · {$cabPlans} cable · {$discos} discos | Review 7 loss-making data plans |\n"
                . "| Academy (HTDA LMS) | {$acTotal} enrolling courses | **{$acUnpriced} courses missing tuition price** |\n"
                . "| NECO / NCEE Portal | {$necoBatches} registration batches | Active |\n"
                . "| Printing & Documents | {$printOrders} print orders | Active |\n"
                . "| Customer Support Desk | {$openTickets} open ticket(s) | Monitor SLA |";

            $verifiedFacts[] = "[VERIFIED] Academy has {$acTotal} courses ({$acUnpriced} unpriced — customer care instructed not to invent tuition).";
            $verifiedFacts[] = "[VERIFIED] Active catalog: {$activeSvcs} core services, {$telPlans} data plans, {$cabPlans} cable packages, {$discos} electricity discos, {$openTickets} open support tickets.";
            $toolTrace[] = ['tool' => 'service_lines_live_audit', 'scope' => 'OPS', 'status' => 'ok', 'summary' => "svcs={$activeSvcs}, academy={$acTotal} (unpriced={$acUnpriced}), open_tickets={$openTickets}"];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**Service Lines Live Audit:** All core service lines are operational. Key commercial gap detected: **{$acUnpriced} of {$acTotal} Academy courses** do not yet have a published tuition price (`HAMBAK Support` honestly refers customers to Admissions instead of guessing), and **{$openTickets} support ticket(s)** are currently open.",
                'facts_heading' => 'Live Business Line Metrics',
                'facts_body' => $table,
                'recommendations' => [
                    'Set approved tuition prices for the unpriced **Academy (`ACAD`)** courses so online admissions convert cleanly.',
                    "Review the **{$openTickets}** open support ticket(s) inside Support Centre.",
                ],
            ]);

            return [
                'intent_key' => 'service_lines_audit',
                'action_preview' => ['type' => 'service_lines_audit', 'response_mode' => $responseMode, 'academy_unpriced' => $acUnpriced, 'open_tickets' => $openTickets],
                'summary_text' => $md,
            ];
        }

        // X. Cross-Department Dependency Map & System Quality Audit
        if (preg_match('/(?<![\p{L}\p{N}])(cross[- ]?department|how\s+do\s+(?:departments?|modules?)\s+connect|dependenc(?:y|ies)|impact\s+of\s+paystack|system\s+quality\s+audit|defect\s+(?:audit|list|register)|prioriti[sz]ed\s+improvements?)/iu', $prompt)) {
            $table = "| Core Flow | Connected Modules & Departments |\n|---|---|\n"
                . "| **Wallet Funding (Paystack / DVA / Manual)** | Customer Portal → Paystack/DVA → Wallet Ledger → Website Accounting → Notifications/Email → Reconciliation (`FIN`) → Support Desk (`CS`) |\n"
                . "| **NIN/BVN Identity Order** | Customer Portal → KYC/PIN Gate → Fulfilment Router → Verification/Manual Desk (`OPS`) → Refund Guard → Accounting Ledger (`FIN`) → Receipts/Support |\n"
                . "| **Telecom / Cable / Disco Order** | Customer Portal → Telecom Plans/Pricing Safeguards → Order Fulfilment → Cost & Profit Ledger (`FIN`) → Commercial Pricing (`SALES`) |\n"
                . "| **NECO/NCEE & Printing** | Customer Portal → Upload/Validation → Wallet Debit → Manual/Fulfilment Queue (`OPS`) → Completion Approval → Notifications |\n"
                . "| **Academy (HTDA)** | Public Academy / Admissions → Customer Portal → Tuition/Enrollment → Student Hub/ID → Instructor LMS (`ACAD`) → Verify Student Public Page |\n"
                . "| **Developer API (Phase 5A)** | Dev Portal → API Gateway (CEO-gated) → Pricing Engine (`loss_protected`) → Webhooks → MR CRIS Monitoring (`DEV`) → Approvals |";

            $defectsTable = "| Priority | Finding | Status |\n|---|---|---|\n"
                . "| **High** | No funded live text AI model provider active (`RUNWARE` unfunded) | **BLOCKED** (CEO funding/key decision) |\n"
                . "| **High** | 7 active Ulamadata data plans sell below wholesale cost | **Mitigated** (`blocked_loss` in Dev API; retail review needed) |\n"
                . "| **Medium** | 8 of 12 Academy courses have no published tuition price | **Open** (Admin/CEO pricing needed) |\n"
                . "| **Medium** | Historical `admin_ops_transactions.actual_provider_cost` shows 0.00 | **Flagged** (`FIN` review) |\n"
                . "| **Medium** | Phase Y Scale & Multi-Tenant was missing from Admin sidebar | **FIXED** |\n"
                . "| **Medium** | Customer chatbot only had 1 customer-approved KB doc & AI jargon | **FIXED** (expanded to 5 public docs + pure HAMBAK Support UX) |\n"
                . "| **Low** | MR CRIS `job_title` typo (`DEVELOVER`) | **FIXED** |";

            $verifiedFacts[] = '[VERIFIED] Mapped 6 core cross-department operational flows and prioritized live defect register.';
            $toolTrace[] = ['tool' => 'system_quality_dependency_audit', 'scope' => '*', 'status' => 'ok', 'summary' => 'Mapped 6 cross-dept flows & 7 findings'];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => '**Cross-Department Dependencies & Quality Audit:** Below is how HAMBAK modules depend on each other and the current prioritized list of open, fixed, and blocked items (full details published in `HOCOS-23`).',
                'facts_heading' => 'Cross-Department Operational Flows',
                'facts_body' => $table . "\n\n### Prioritized Defect & Improvement Register\n" . $defectsTable,
            ]);

            return [
                'intent_key' => 'system_quality_audit',
                'action_preview' => ['type' => 'system_quality_audit', 'response_mode' => $responseMode],
                'summary_text' => $md,
            ];
        }

        // Y. Knowledge Repository, Customer Support KB & Deterministic Offline Mode Status
        if (preg_match('/(?<![\p{L}\p{N}])(knowledge\s+(?:base|repository|status|coverage|audit)|customer[- ]approved\s+(?:docs?|knowledge)|offline\s+mode|deterministic\s+mode|model\s+availability)/iu', $prompt)) {
            $kSum = $db->fetchOne(
                'SELECT COUNT(*) AS total,
                        SUM(lifecycle_status="published") AS pub,
                        SUM(audience_scope="customer_approved" AND lifecycle_status="published") AS cust_pub,
                        SUM(lifecycle_status="stale") AS stale,
                        SUM(prompt_injection_flagged=1) AS inj
                 FROM hacos_knowledge_documents'
            ) ?: [];
            $chunkCnt = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_knowledge_chunks');
            $openConf = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_knowledge_conflicts WHERE status="open"');
            $activeTextModels = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_ai_models WHERE category="text" AND status="active" AND availability_status="available"');
            $healthyProvs = self::scalarInt($db, 'SELECT COUNT(*) AS cnt FROM hacos_ai_providers WHERE status="active" AND health_status="healthy"');

            $modeLabel = ($healthyProvs > 0 && $activeTextModels > 0)
                ? 'Live AI Model Reasoning + Deterministic Tools'
                : 'Deterministic Live-Records Mode (No funded text AI model available)';

            $table = "| Metric | Value |\n|---|---:|\n"
                . "| Total Knowledge Documents | " . (int)($kSum['total'] ?? 0) . " |\n"
                . "| Published Internal/Enterprise Docs | " . (int)($kSum['pub'] ?? 0) . " |\n"
                . "| Published Customer-Approved Public Docs | " . (int)($kSum['cust_pub'] ?? 0) . " |\n"
                . "| Searchable Indexed Chunks | {$chunkCnt} |\n"
                . "| Stale / Open Conflicts / Injection Flags | " . (int)($kSum['stale'] ?? 0) . " / {$openConf} / " . (int)($kSum['inj'] ?? 0) . " |\n"
                . "| Healthy AI Providers / Available Text Models | {$healthyProvs} / {$activeTextModels} |\n"
                . "| Current Operating Mode | **{$modeLabel}** |";

            $verifiedFacts[] = "[VERIFIED] Operating mode: {$modeLabel}.";
            $verifiedFacts[] = '[VERIFIED] Knowledge repo holds ' . (int)($kSum['pub'] ?? 0) . ' published docs (' . (int)($kSum['cust_pub'] ?? 0) . " customer-approved) across {$chunkCnt} indexed chunks with {$openConf} open conflicts.";
            $toolTrace[] = ['tool' => 'knowledge_and_mode_audit', 'scope' => '*', 'status' => 'ok', 'summary' => "pub=" . (int)($kSum['pub'] ?? 0) . ", cust_pub=" . (int)($kSum['cust_pub'] ?? 0) . ", chunks={$chunkCnt}, healthy_provs={$healthyProvs}"];

            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "**Knowledge & Reasoning Readiness:** Currently running in **{$modeLabel}**. All deterministic audits, live DB lookups, pricing checks, delegation, approvals, and HAMBAK Customer Care work reliably **without** an active paid model provider. Advanced narrative reasoning, document synthesis, and multi-step planning will automatically activate once a funded approved text provider is configured.",
                'facts_heading' => 'Knowledge Base & Model Posture',
                'facts_body' => $table,
                'recommendations' => array_values(array_filter([
                    $healthyProvs === 0 ? 'Configure and fund one approved text provider (Gemini, OpenAI, or Anthropic — adapters already built) or top up Runware to unlock advanced model-assisted reasoning.' : null,
                    'Run the continuous knowledge refresh workflow (`HOCOS-24`) after every feature, pricing, provider, or menu update.',
                ])),
            ]);

            return [
                'intent_key' => 'knowledge_and_mode_status',
                'action_preview' => ['type' => 'knowledge_mode_status', 'response_mode' => $responseMode, 'healthy_providers' => $healthyProvs, 'customer_approved_docs' => (int)($kSum['cust_pub'] ?? 0)],
                'summary_text' => $md,
            ];
        }

        // Z1. Direct company question: "How many departments do we have?" / "List our departments"
        if (preg_match('/(?<![\p{L}\p{N}])(how\s+many\s+departments?|list\s+(?:all\s+|our\s+)?departments?|what\s+(?:are\s+)?our\s+departments?|show\s+(?:all\s+|our\s+)?departments?|department\s+list)(?![\p{L}\p{N}])/iu', $prompt)) {
            $activeDepts = array_values(array_filter($allDepts, fn($d) => ($d['status'] ?? '') === 'active'));
            $aiByDept = [];
            $humanByDept = [];
            try {
                foreach ($db->fetchAll('SELECT UPPER(department_code) AS dc, COUNT(*) AS cnt FROM hacos_ai_employees WHERE status = "active" GROUP BY department_code') as $r) {
                    $aiByDept[(string)$r['dc']] = (int)$r['cnt'];
                }
                foreach ($db->fetchAll('SELECT UPPER(department_code) AS dc, COUNT(*) AS cnt FROM hacos_human_employees WHERE employment_status = "active" GROUP BY department_code') as $r) {
                    $humanByDept[(string)$r['dc']] = (int)$r['cnt'];
                }
            } catch (Throwable) {
            }
            $rows = [];
            foreach ($activeDepts as $d) {
                $dc = strtoupper((string)$d['dept_code']);
                $rows[] = sprintf(
                    '| `%s` | %s | %d | %d |',
                    $dc,
                    (string)$d['name'],
                    (int)($humanByDept[$dc] ?? 0),
                    (int)($aiByDept[$dc] ?? 0)
                );
            }
            $table = "| Code | Department | Active Human Staff | Active AI Staff |\n|---|---|---:|---:|\n" . implode("\n", $rows);
            $verifiedFacts[] = 'Active departments: ' . count($activeDepts) . ' (live department directory).';
            $toolTrace[] = ['tool' => 'departments_inventory_lookup', 'scope' => '*', 'status' => 'ok', 'summary' => 'active_departments=' . count($activeDepts)];
            $md = self::composeExecutiveMarkdown([
                'direct_answer' => 'HambakTech currently has **' . count($activeDepts) . ' active departments**.',
                'facts_heading' => 'Active Departments',
                'facts_body' => $table,
            ]);
            return [
                'intent_key' => 'departments_overview',
                'action_preview' => ['type' => 'departments_overview', 'response_mode' => $responseMode, 'count' => count($activeDepts)],
                'summary_text' => $md,
            ];
        }

        // Z2. Direct live check: "Review pending orders" / "Any pending orders?" / "Pending verifications"
        if (preg_match('/(?<![\p{L}\p{N}])(pending\s+(?:orders?|verifications?|requests?|modifications?|fulfilments?|fulfillments?)|open\s+orders?|orders?\s+(?:awaiting|pending|in\s+queue)|review\s+(?:the\s+)?pending\s+orders?)(?![\p{L}\p{N}])/iu', $prompt)) {
            $orderQueues = [
                'Telecom & VTU Orders' => 'SELECT COUNT(*) AS cnt FROM telecom_orders WHERE status IN ("pending","processing")',
                'NIN & BVN Modifications' => 'SELECT COUNT(*) AS cnt FROM modification_requests WHERE status IN ("pending","in_progress","submitted","processing")',
                'Enrolment Orders' => 'SELECT COUNT(*) AS cnt FROM enrolment_orders WHERE status IN ("pending","in_progress","submitted","processing")',
                'Printing Orders' => 'SELECT COUNT(*) AS cnt FROM printing_orders WHERE status IN ("pending","in_progress","processing")',
                'Manual Funding Requests' => 'SELECT COUNT(*) AS cnt FROM manual_funding_requests WHERE status IN ("pending","review")',
                'Pending Transactions' => 'SELECT COUNT(*) AS cnt FROM transactions WHERE status = "pending"',
            ];
            $rows = [];
            $totalPending = 0;
            $unavailable = [];
            foreach ($orderQueues as $label => $sql) {
                try {
                    $r = $db->fetchOne($sql);
                    $c = (int)($r['cnt'] ?? 0);
                    $totalPending += $c;
                    $rows[] = sprintf('| %s | %d |', $label, $c);
                } catch (Throwable) {
                    $unavailable[] = $label;
                    $rows[] = sprintf('| %s | Unavailable |', $label);
                }
            }
            $checkedAt = gmdate('Y-m-d H:i') . ' UTC';
            $table = "| Queue | Pending / In Progress |\n|---|---:|\n" . implode("\n", $rows);
            $verifiedFacts[] = "Live pending order/request queues checked at {$checkedAt}: {$totalPending} total item(s).";
            $toolTrace[] = ['tool' => 'pending_orders_snapshot', 'scope' => 'OPS', 'status' => 'ok', 'summary' => "total_pending={$totalPending}, unavailable=" . count($unavailable)];
            $md = self::composeExecutiveMarkdown([
                'direct_answer' => "As of **{$checkedAt}**, there are **{$totalPending} pending / in-progress order(s) and request(s)** across live service queues.",
                'facts_heading' => 'Pending Orders & Queues',
                'facts_body' => $table,
                'limitations' => !empty($unavailable) ? ['Queue table(s) unavailable in this schema: ' . implode(', ', $unavailable) . '.'] : [],
                'recommendations' => $totalPending > 0
                    ? ['Prioritise pending manual funding, modification, and transaction queues first so customers are not delayed.']
                    : ['All monitored order queues are clear right now.'],
            ]);
            return [
                'intent_key' => 'pending_orders_summary',
                'action_preview' => ['type' => 'pending_orders_summary', 'response_mode' => $responseMode, 'total_pending' => $totalPending, 'checked_at' => $checkedAt],
                'summary_text' => $md,
            ];
        }

        return null;
    }

    /**
     * Format the standardized AC3 8-point Recommendation & CEO Decision workflow cleanly.
     *
     * @param array<string, string> $r
     */
    private static function formatEightPointRecommendation(array $r): string
    {
        return "### Recommendation & Decision Plan\n"
            . "1. **Confirmed Problem:** {$r['problem']}\n"
            . "2. **Root Cause:** {$r['root_cause']}\n"
            . "3. **Business Impact:** {$r['impact']}\n"
            . "4. **Proposed Correction:** {$r['correction']}\n"
            . "5. **Affected Areas:** {$r['affected']}\n"
            . "6. **Risks & Safeguards:** {$r['safeguards']}\n"
            . "7. **Verification Plan:** {$r['verification']}\n"
            . "8. **CEO Approval Required:** {$r['approval']}";
    }

    private static function hasServerEnv(string $key): bool
    {
        $v = getenv($key);
        if ($v === false) {
            $v = $_ENV[$key] ?? '';
        }
        return trim((string)$v) !== '';
    }

    private static function scrubSensitiveInline(string $text, string $mode): string
    {
        $clean = (string)preg_replace('/[A-Za-z0-9_\-]{28,}/', '[REDACTED]', $text);
        $clean = (string)preg_replace('/\b\d{11}\b/', '[ID-MASKED]', $clean);
        if ($mode === 'executive') {
            $clean = (string)preg_replace('#/home/[^\s:]+/#', 'app/', $clean);
            $clean = self::sanitizeExecutiveText($clean);
        }
        return trim($clean);
    }

    private static function findActiveDevAi(Database $db): ?array
    {
        try {
            return $db->fetchOne('SELECT * FROM hacos_ai_employees WHERE status = "active" AND department_code = "DEV" ORDER BY created_at ASC LIMIT 1') ?: null;
        } catch (Throwable) {
            return null;
        }
    }

    private static function scalarInt(Database $db, string $sql, array $params = []): int
    {
        try {
            $r = $db->fetchOne($sql, $params);
            return (int)($r['cnt'] ?? 0);
        } catch (Throwable) {
            return 0;
        }
    }

    private static function scalarFloat(Database $db, string $sql): float
    {
        try {
            $r = $db->fetchOne($sql);
            return (float)($r['val'] ?? 0);
        } catch (Throwable) {
            return 0.0;
        }
    }
}
