/**
 * @file scripts/tests/hacos_cos_intelligence.test.ts
 * Zero-token static & structural verification tests for the HOCOS Chief of Staff
 * intelligence pipeline fixes (CEO Command Centre Audit).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Conversational fast path skips KB RAG and LLM tokens for greetings/acks/incomplete/recall', () => {
  const engine = read('backend/services/Hacos/HacosCosResponseEngine.php');
  const cmd = read('backend/services/Hacos/HacosCommandCentreService.php');

  assert.match(engine, /public static function classifyMessageType\(/);
  assert.match(engine, /'type'\s*=>\s*'greeting'/);
  assert.match(engine, /'type'\s*=>\s*'acknowledgement'/);
  assert.match(engine, /'type'\s*=>\s*'presence_check'/);
  assert.match(engine, /'type'\s*=>\s*'conversation_recall'/);
  assert.match(engine, /'type'\s*=>\s*'incomplete'/);
  assert.match(engine, /'skip_kb'\s*=>\s*true,\s*'skip_llm'\s*=>\s*true/);
  assert.match(engine, /public static function buildConversationalReply\(/);
  assert.match(engine, /public static function summarizeRecentConversation\(/);

  assert.match(cmd, /ZERO-TOKEN CONVERSATIONAL FAST PATH/);
  assert.match(cmd, /"direct_conversational"/);
  assert.match(cmd, /empty\(\$msgType\['skip_kb'\]\)/);
});

test('Knowledge retrieval strictly excludes prompt-injection-flagged docs/chunks and deduplicates docs', () => {
  const kb = read('backend/services/Hacos/HacosKnowledgeService.php');

  assert.match(kb, /COALESCE\(d\.prompt_injection_flagged,\s*0\)\s*=\s*0/);
  assert.match(kb, /if\s*\(\$scan\['flagged'\]\)\s*\{\s*\$injectionBlocked\+\+;[\s\S]{0,120}continue;/);
  assert.match(kb, /if\s*\(empty\(\$queryTerms\)\)/);
  assert.match(kb, /\$kwOverlap\s*<\s*0\.25/);
  assert.match(kb, /\$seenDocs/);
  assert.doesNotMatch(kb, /\$semanticScore\s*<\s*0\.08/);
});

test('CoS routes OpenAI calls through AIE-EXEC-COS and excludes unhealthy providers/open circuits', () => {
  const cmd = read('backend/services/Hacos/HacosCommandCentreService.php');

  assert.match(cmd, /employee_code\s*=\s*"AIE-EXEC-COS"/);
  assert.match(cmd, /\$gwRequest\['ai_employee'\]\s*=\s*\$cosAiEmployee;/);
  assert.match(cmd, /\$gwRequest\['ai_employee_id'\]\s*=\s*\(string\)\$cosAiEmployee\['id'\];/);
  assert.match(cmd, /LOWER\(COALESCE\(p\.health_status,\s*""\)\)\s*<>\s*"unhealthy"/);
  assert.match(cmd, /LOWER\(COALESCE\(c\.circuit_state,\s*"closed"\)\)\s*<>\s*"open"/);
});

test('LLM failures are transparently disclosed instead of silently masked by generic policy dumps', () => {
  const cmd = read('backend/services/Hacos/HacosCommandCentreService.php');
  const ui = read('src/components/hacos/HacosCosMessageItem.tsx');

  assert.doesNotMatch(cmd, /Based on your approved company knowledge and live records, here is what I found relevant to your question:/);
  assert.match(cmd, /private static function formatLlmFailureDisclosure\(/);
  assert.match(cmd, /'llm_failed_disclosed'/);
  assert.match(ui, /llm_failed_disclosed/);
});

test('Live error check, provider health, departments overview, and pending orders handlers exist and avoid stale hardcoding', () => {
  const engine = read('backend/services/Hacos/HacosCosResponseEngine.php');

  assert.match(engine, /any\\s\+errors\?/i);
  assert.match(engine, /provider\\s\+health/i);
  assert.match(engine, /'intent_key'\s*=>\s*'departments_overview'/);
  assert.match(engine, /'intent_key'\s*=>\s*'pending_orders_summary'/);
  assert.match(engine, /unreconciled_entries/);
  assert.doesNotMatch(engine, /Live AI reasoning is offline because the only active provider/);
  assert.doesNotMatch(engine, /Live `RUNWARE` failure root cause: `AI_INSUFFICIENT_CREDITS`/);
});

test('Multi-part instruction orchestrator and honest task status labels are wired', () => {
  const cmd = read('backend/services/Hacos/HacosCommandCentreService.php');

  assert.match(cmd, /private static function handleMultiPartInstruction\(/);
  assert.match(cmd, /'intent_key'\s*=>\s*'multi_part_execution'/);
  assert.match(cmd, /Creating a task does \*\*not\*\* mean the work is complete/);
  assert.match(cmd, /Only \*\*Verified\*\* tasks have passed review/);
  assert.match(cmd, /'open',\s*'assigned'\s*=>\s*'Assigned'/);
  assert.match(cmd, /'in_progress'\s*=>\s*'In progress'/);
  assert.match(cmd, /'awaiting_review',.*=>\s*'Awaiting review'/);
  assert.match(cmd, /'verified'\s*=>\s*'Verified'/);
});

test('Continuous learning lessons are keyword-filtered instead of blindly attached to every message', () => {
  const cmd = read('backend/services/Hacos/HacosCommandCentreService.php');

  assert.match(cmd, /\$lessonQueryTerms\s*=\s*HacosKnowledgeService::extractKeywords/);
  assert.match(cmd, /if\s*\(\$hits\s*>=\s*1\)/);
  assert.match(cmd, /Relevant approved company lessons applied:/);
});

test('Curate policy highlights enforces score threshold and title deduplication', () => {
  const engine = read('backend/services/Hacos/HacosCosResponseEngine.php');

  assert.match(engine, /\$seenTitles/);
  assert.match(engine, /\$score\s*<\s*0\.16/);
});
