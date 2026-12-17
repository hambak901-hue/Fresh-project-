/**
 * @file server/services/aiGateway/gateway.ts
 * Unified Multi-Provider AI Gateway Engine for Express (mirrors PHP AiProviderGateway).
 */

import crypto from 'crypto';
import { db } from '../../db/database.js';
import { decryptProviderSecret } from './cryptoAndSsrf.js';
import { resolveAdapter } from './providerAdapters.js';
import type {
  AiCategory,
  AiGatewayRequest,
  AiModelRecord,
  AiProviderRecord,
  AiRoutingRuleRecord,
  BudgetAlertRecord,
  BudgetRecord,
  HttpTransportFn,
  NormalizedAiResponse,
  RoutingSimulationResult,
} from './types.js';

const VALID_CATEGORIES: AiCategory[] = ['text', 'image', 'video', 'audio_tts', 'audio_stt', 'embedding', 'multimodal'];
const CIRCUIT_COOLDOWN_MS = 60_000;
const FAILURE_THRESHOLD = 5;

export function resolveProviderSecret(provider: AiProviderRecord): string | null {
  if (provider.api_key_encrypted) {
    const dec = decryptProviderSecret(provider.api_key_encrypted);
    if (dec) return dec;
  }
  const envMap: Record<string, string> = {
    runware: 'RUNWARE_API_KEY',
    google_gemini: 'GEMINI_API_KEY',
    openai_compatible: 'OPENAI_API_KEY',
    anthropic: 'ANTHROPIC_API_KEY',
  };
  const key = envMap[String(provider.vendor_type || '').toLowerCase()];
  if (key && process.env[key]) {
    return process.env[key] as string;
  }
  return null;
}

export function estimateCostUsd(model: AiModelRecord, inputTokens: number, outputTokens: number, mediaUnits = 0): number {
  const inRate = Number(model.input_cost_usd || 0);
  const outRate = Number(model.output_cost_usd || 0);
  const unitRate = Number(model.unit_cost_usd || 0);
  const divisor = model.pricing_unit === 'per_1k_tokens' ? 1000 : 1_000_000;
  const units = Math.max(0, mediaUnits);
  const unitCharge = units > 0 ? unitRate * units : (inRate === 0 && outRate === 0 ? unitRate : 0);
  const total = ((inputTokens / divisor) * inRate) + ((outputTokens / divisor) * outRate) + unitCharge;
  return Number(Math.max(0, total).toFixed(6));
}

export function checkModelRequestLimits(model: AiModelRecord): { allowed: boolean; code: string; message: string } {
  const rpmLimit = model.rpm_limit ? Number(model.rpm_limit) : 0;
  const dailyLimit = model.daily_request_limit ? Number(model.daily_request_limit) : 0;
  const monthlyLimit = model.monthly_request_limit ? Number(model.monthly_request_limit) : 0;
  if (rpmLimit <= 0 && dailyLimit <= 0 && monthlyLimit <= 0) {
    return { allowed: true, code: 'OK', message: 'OK' };
  }
  const logs = ((db.data.hacos_usage_logs || []) as any[]).filter(
    (l) => l.model_id === model.id && l.status === 'success'
  );
  const now = Date.now();
  const todayKey = new Date(now).toISOString().slice(0, 10);
  const monthKey = todayKey.slice(0, 7);

  if (rpmLimit > 0) {
    const rpmCount = logs.filter((l) => now - new Date(l.created_at).getTime() < 60_000).length;
    if (rpmCount >= rpmLimit) {
      return {
        allowed: false,
        code: 'MODEL_RPM_LIMIT_REACHED',
        message: `Model '${model.display_name}' reached its ${rpmLimit} RPM limit.`,
      };
    }
  }
  if (dailyLimit > 0) {
    const dayCount = logs.filter((l) => String(l.created_at || '').slice(0, 10) === todayKey).length;
    if (dayCount >= dailyLimit) {
      return {
        allowed: false,
        code: 'MODEL_DAILY_LIMIT_REACHED',
        message: `Model '${model.display_name}' reached its ${dailyLimit} daily request limit.`,
      };
    }
  }
  if (monthlyLimit > 0) {
    const monthCount = logs.filter((l) => String(l.created_at || '').slice(0, 7) === monthKey).length;
    if (monthCount >= monthlyLimit) {
      return {
        allowed: false,
        code: 'MODEL_MONTHLY_LIMIT_REACHED',
        message: `Model '${model.display_name}' reached its ${monthlyLimit} monthly request limit.`,
      };
    }
  }
  return { allowed: true, code: 'OK', message: 'OK' };
}

export function checkEmployeeRequestLimits(aiEmployee: any): { allowed: boolean; code: string; message: string } {
  if (!aiEmployee?.id) return { allowed: true, code: 'OK', message: 'OK' };
  const dailyLimit = aiEmployee.daily_request_limit ? Number(aiEmployee.daily_request_limit) : 0;
  const monthlyLimit = aiEmployee.monthly_request_limit ? Number(aiEmployee.monthly_request_limit) : 0;
  if (dailyLimit <= 0 && monthlyLimit <= 0) return { allowed: true, code: 'OK', message: 'OK' };

  const logs = ((db.data.hacos_usage_logs || []) as any[]).filter(
    (l) => l.ai_employee_id === aiEmployee.id && l.status === 'success'
  );
  const todayKey = new Date().toISOString().slice(0, 10);
  const monthKey = todayKey.slice(0, 7);
  const dayCount = logs.filter((l) => String(l.created_at || '').slice(0, 10) === todayKey).length;
  const monthCount = logs.filter((l) => String(l.created_at || '').slice(0, 7) === monthKey).length;

  if (dailyLimit > 0 && dayCount >= dailyLimit) {
    const message = `AI Employee daily request limit reached (${dayCount} / ${dailyLimit} requests today).`;
    recordBudgetAlert({
      scope_type: 'ai_employee',
      scope_id: aiEmployee.id,
      ai_employee_id: aiEmployee.id,
      department_code: aiEmployee.department_code || null,
      alert_type: 'request_limit_exceeded',
      utilization_pct: 100,
      limit_usd: 0,
      spent_usd: 0,
      message,
    });
    return { allowed: false, code: 'AI_DAILY_REQUEST_LIMIT_EXCEEDED', message };
  }
  if (monthlyLimit > 0 && monthCount >= monthlyLimit) {
    const message = `AI Employee monthly request limit reached (${monthCount} / ${monthlyLimit} requests this month).`;
    recordBudgetAlert({
      scope_type: 'ai_employee',
      scope_id: aiEmployee.id,
      ai_employee_id: aiEmployee.id,
      department_code: aiEmployee.department_code || null,
      alert_type: 'request_limit_exceeded',
      utilization_pct: 100,
      limit_usd: 0,
      spent_usd: 0,
      message,
    });
    return { allowed: false, code: 'AI_MONTHLY_REQUEST_LIMIT_EXCEEDED', message };
  }
  return { allowed: true, code: 'OK', message: 'OK' };
}

export function recordBudgetAlert(alert: {
  budget_id?: string | null;
  budget_code?: string | null;
  scope_type: string;
  scope_id: string;
  ai_employee_id?: string | null;
  department_code?: string | null;
  alert_type: BudgetAlertRecord['alert_type'];
  utilization_pct: number;
  limit_usd: number;
  spent_usd: number;
  message: string;
}) {
  if (!Array.isArray(db.data.hacos_budget_alerts)) db.data.hacos_budget_alerts = [];
  const alerts = db.data.hacos_budget_alerts as BudgetAlertRecord[];
  const now = Date.now();
  const existing = alerts.find(
    (a) =>
      a.scope_type === alert.scope_type &&
      a.scope_id === alert.scope_id &&
      a.alert_type === alert.alert_type &&
      a.status === 'unread' &&
      now - new Date(a.created_at).getTime() < 3_600_000
  );
  if (existing) {
    existing.utilization_pct = Number(alert.utilization_pct.toFixed(2));
    existing.spent_usd = Number(alert.spent_usd.toFixed(6));
    existing.message = alert.message.slice(0, 490);
    return;
  }
  alerts.unshift({
    id: `bal_${crypto.randomBytes(6).toString('hex')}`,
    budget_id: alert.budget_id || null,
    budget_code: alert.budget_code || null,
    scope_type: alert.scope_type,
    scope_id: alert.scope_id,
    ai_employee_id: alert.ai_employee_id || null,
    department_code: alert.department_code ? String(alert.department_code).toUpperCase() : null,
    alert_type: alert.alert_type,
    utilization_pct: Number(alert.utilization_pct.toFixed(2)),
    limit_usd: Number(alert.limit_usd.toFixed(4)),
    spent_usd: Number(alert.spent_usd.toFixed(6)),
    message: alert.message.slice(0, 490),
    status: 'unread',
    acknowledged_by_user_id: null,
    acknowledged_at: null,
    created_at: new Date().toISOString(),
  });
  db.data.hacos_budget_alerts = alerts.slice(0, 300);
}

export function checkBudgetAvailability(
  aiEmployeeId: string,
  deptCode: string,
  providerId: string,
  modelId: string,
  estimatedCostUsd: number
): { allowed: boolean; code: string; message: string } {
  const todayKey = new Date().toISOString().slice(0, 10);
  const monthKey = todayKey.slice(0, 7);
  const cleanDept = deptCode.trim().toUpperCase();
  const cleanEmp = aiEmployeeId.trim();
  const activeReservations = ((db.data.hacos_budget_reservations || []) as any[]).filter((r) => r.status === 'reserved');

  if (cleanEmp) {
    const aiEmp = ((db.data.hacos_ai_employees || []) as any[]).find((e) => e.id === cleanEmp);
    if (aiEmp) {
      const logs = ((db.data.hacos_usage_logs || []) as any[]).filter(
        (l) => l.ai_employee_id === cleanEmp && l.status === 'success'
      );
      const empRes = activeReservations.filter((r) => r.ai_employee_id === cleanEmp);
      const todaySpent =
        logs
          .filter((l) => String(l.created_at || '').slice(0, 10) === todayKey)
          .reduce((acc, l) => acc + Number(l.actual_cost_usd ?? l.estimated_cost_usd ?? 0), 0) +
        empRes
          .filter((r) => String(r.created_at || '').slice(0, 10) === todayKey)
          .reduce((acc, r) => acc + Number(r.reserved_usd || 0), 0);
      const monthSpent =
        logs
          .filter((l) => String(l.created_at || '').slice(0, 7) === monthKey)
          .reduce((acc, l) => acc + Number(l.actual_cost_usd ?? l.estimated_cost_usd ?? 0), 0) +
        empRes
          .filter((r) => String(r.created_at || '').slice(0, 7) === monthKey)
          .reduce((acc, r) => acc + Number(r.reserved_usd || 0), 0);

      const dailyCap = Number(aiEmp.budget_daily_usd || 0);
      const monthlyCap = Number(aiEmp.budget_monthly_usd || 0);
      if (dailyCap > 0 && todaySpent + estimatedCostUsd > dailyCap) {
        const message = `AI Employee daily budget cap exceeded ($${todaySpent.toFixed(4)} spent + $${estimatedCostUsd.toFixed(4)} est > $${dailyCap.toFixed(4)} limit).`;
        recordBudgetAlert({
          scope_type: 'ai_employee',
          scope_id: cleanEmp,
          ai_employee_id: cleanEmp,
          department_code: cleanDept || aiEmp.department_code,
          alert_type: 'employee_limit_exceeded',
          utilization_pct: ((todaySpent + estimatedCostUsd) / dailyCap) * 100,
          limit_usd: dailyCap,
          spent_usd: todaySpent,
          message,
        });
        return { allowed: false, code: 'AI_DAILY_BUDGET_EXCEEDED', message };
      }
      if (monthlyCap > 0 && monthSpent + estimatedCostUsd > monthlyCap) {
        const message = `AI Employee monthly budget cap exceeded ($${monthSpent.toFixed(4)} spent + $${estimatedCostUsd.toFixed(4)} est > $${monthlyCap.toFixed(4)} limit).`;
        recordBudgetAlert({
          scope_type: 'ai_employee',
          scope_id: cleanEmp,
          ai_employee_id: cleanEmp,
          department_code: cleanDept || aiEmp.department_code,
          alert_type: 'employee_limit_exceeded',
          utilization_pct: ((monthSpent + estimatedCostUsd) / monthlyCap) * 100,
          limit_usd: monthlyCap,
          spent_usd: monthSpent,
          message,
        });
        return { allowed: false, code: 'AI_MONTHLY_BUDGET_EXCEEDED', message };
      }
    }
  }

  const budgets = ((db.data.hacos_budgets || []) as BudgetRecord[]).filter(
    (b) =>
      ['active', 'locked'].includes(b.status) &&
      [todayKey, monthKey].includes(b.period_key) &&
      ((b.scope_type === 'global' && b.scope_id === 'GLOBAL') ||
        (b.scope_type === 'department' && b.scope_id === cleanDept) ||
        (cleanEmp && b.scope_type === 'ai_employee' && b.scope_id === cleanEmp) ||
        (providerId && b.scope_type === 'provider' && b.scope_id === providerId) ||
        (modelId && b.scope_type === 'model' && b.scope_id === modelId))
  );

  for (const b of budgets) {
    if (b.status === 'locked') {
      return {
        allowed: false,
        code: 'BUDGET_SCOPE_LOCKED',
        message: `Budget '${b.budget_code}' (${b.scope_type}:${b.scope_id}) is locked.`,
      };
    }
    const limit = Number(b.limit_usd || 0);
    const spent =
      Math.max(Number(b.spent_estimated_usd || 0), Number(b.spent_actual_usd || 0)) + Number(b.reserved_usd || 0);
    const projected = spent + estimatedCostUsd;
    const utilPct = limit > 0 ? (projected / limit) * 100 : 0;

    if (limit > 0 && projected > limit && b.hard_stop_enabled) {
      const message = `Hard stop enforced on budget '${b.budget_code}' (${b.scope_type}:${b.scope_id}): $${spent.toFixed(4)} + $${estimatedCostUsd.toFixed(4)} exceeds $${limit.toFixed(4)} limit.`;
      recordBudgetAlert({
        budget_id: b.id,
        budget_code: b.budget_code,
        scope_type: b.scope_type,
        scope_id: b.scope_id,
        ai_employee_id: cleanEmp || null,
        department_code: b.scope_type === 'department' ? b.scope_id : cleanDept || null,
        alert_type: 'hard_stop_blocked',
        utilization_pct: utilPct,
        limit_usd: limit,
        spent_usd: spent,
        message,
      });
      return { allowed: false, code: 'BUDGET_HARD_STOP_REACHED', message };
    }

    const warnPct = Math.max(1, Math.min(100, Number(b.warning_threshold_pct || 80)));
    if (limit > 0 && utilPct >= warnPct) {
      b.last_warning_at = new Date().toISOString();
      recordBudgetAlert({
        budget_id: b.id,
        budget_code: b.budget_code,
        scope_type: b.scope_type,
        scope_id: b.scope_id,
        ai_employee_id: cleanEmp || null,
        department_code: b.scope_type === 'department' ? b.scope_id : cleanDept || null,
        alert_type: 'warning_threshold',
        utilization_pct: utilPct,
        limit_usd: limit,
        spent_usd: spent,
        message: `Budget '${b.budget_code}' (${b.scope_type}:${b.scope_id}) reached ${utilPct.toFixed(1)}% utilization ($${projected.toFixed(4)} / $${limit.toFixed(4)}).`,
      });
    }
  }

  return { allowed: true, code: 'OK', message: 'Budget available' };
}

function getMatchingBudgetsForPeriod(
  deptCode: string,
  empId: string,
  providerId: string,
  modelId: string,
  dayKey: string,
  monthKey: string
): BudgetRecord[] {
  return ((db.data.hacos_budgets || []) as BudgetRecord[]).filter(
    (b) =>
      ['active', 'locked'].includes(b.status) &&
      [dayKey, monthKey].includes(b.period_key) &&
      ((b.scope_type === 'global' && b.scope_id === 'GLOBAL') ||
        (b.scope_type === 'department' && b.scope_id === deptCode) ||
        (empId && b.scope_type === 'ai_employee' && b.scope_id === empId) ||
        (providerId && b.scope_type === 'provider' && b.scope_id === providerId) ||
        (modelId && b.scope_type === 'model' && b.scope_id === modelId))
  );
}

/**
 * Synchronous (single Node turn) atomic budget check + reservation + idempotency gate.
 * Keep strictly synchronous with zero `await` so concurrent Promise.all requests cannot interleave.
 */
export function reserveBudgetAtomically(
  requestId: string,
  idempotencyKey: string | undefined,
  aiEmployeeId: string,
  deptCode: string,
  providerId: string,
  modelId: string,
  estimatedCostUsd: number
): {
  allowed: boolean;
  idempotent_settled?: boolean;
  code: string;
  message: string;
  reservation_id?: string;
  reserved_usd?: number;
  reservation?: any;
} {
  if (!Array.isArray(db.data.hacos_budget_reservations)) db.data.hacos_budget_reservations = [];
  const reservations = db.data.hacos_budget_reservations as any[];

  const cleanIdem = idempotencyKey && idempotencyKey.trim() !== '' ? idempotencyKey.trim().slice(0, 120) : null;
  if (cleanIdem) {
    const existingRes = reservations.find((r) => r.idempotency_key === cleanIdem);
    if (existingRes) {
      if (existingRes.status === 'settled') {
        return {
          allowed: false,
          idempotent_settled: true,
          code: 'IDEMPOTENT_ALREADY_SETTLED',
          message: 'Request already completed for this idempotency_key.',
          reservation: existingRes,
        };
      }
      if (existingRes.status === 'reserved') {
        return {
          allowed: false,
          code: 'DUPLICATE_INFLIGHT_REQUEST',
          message: 'A matching request with this idempotency_key is already in progress.',
        };
      }
    }
  }

  const todayKey = new Date().toISOString().slice(0, 10);
  const monthKey = todayKey.slice(0, 7);
  const cleanDept = deptCode.trim().toUpperCase() || 'EXEC';
  const cleanEmp = aiEmployeeId.trim();
  const reserveUsd = Number(Math.max(0, estimatedCostUsd).toFixed(6));
  const pendingAlerts: Array<Parameters<typeof recordBudgetAlert>[0]> = [];

  if (cleanEmp) {
    const aiEmp = ((db.data.hacos_ai_employees || []) as any[]).find((e) => e.id === cleanEmp);
    if (aiEmp) {
      const logs = ((db.data.hacos_usage_logs || []) as any[]).filter(
        (l) => l.ai_employee_id === cleanEmp && l.status === 'success'
      );
      const empRes = reservations.filter((r) => r.ai_employee_id === cleanEmp && r.status === 'reserved');
      const todaySpent =
        logs
          .filter((l) => String(l.created_at || '').slice(0, 10) === todayKey)
          .reduce((acc, l) => acc + Number(l.actual_cost_usd ?? l.estimated_cost_usd ?? 0), 0) +
        empRes
          .filter((r) => String(r.created_at || '').slice(0, 10) === todayKey)
          .reduce((acc, r) => acc + Number(r.reserved_usd || 0), 0);
      const monthSpent =
        logs
          .filter((l) => String(l.created_at || '').slice(0, 7) === monthKey)
          .reduce((acc, l) => acc + Number(l.actual_cost_usd ?? l.estimated_cost_usd ?? 0), 0) +
        empRes
          .filter((r) => String(r.created_at || '').slice(0, 7) === monthKey)
          .reduce((acc, r) => acc + Number(r.reserved_usd || 0), 0);

      const dailyCap = Number(aiEmp.budget_daily_usd || 0);
      const monthlyCap = Number(aiEmp.budget_monthly_usd || 0);
      if (dailyCap > 0 && todaySpent + reserveUsd > dailyCap) {
        const message = `AI Employee daily budget cap exceeded ($${todaySpent.toFixed(4)} spent/reserved + $${reserveUsd.toFixed(4)} est > $${dailyCap.toFixed(4)} limit).`;
        recordBudgetAlert({
          scope_type: 'ai_employee',
          scope_id: cleanEmp,
          ai_employee_id: cleanEmp,
          department_code: cleanDept || aiEmp.department_code,
          alert_type: 'employee_limit_exceeded',
          utilization_pct: ((todaySpent + reserveUsd) / dailyCap) * 100,
          limit_usd: dailyCap,
          spent_usd: todaySpent,
          message,
        });
        return { allowed: false, code: 'AI_DAILY_BUDGET_EXCEEDED', message };
      }
      if (monthlyCap > 0 && monthSpent + reserveUsd > monthlyCap) {
        const message = `AI Employee monthly budget cap exceeded ($${monthSpent.toFixed(4)} spent/reserved + $${reserveUsd.toFixed(4)} est > $${monthlyCap.toFixed(4)} limit).`;
        recordBudgetAlert({
          scope_type: 'ai_employee',
          scope_id: cleanEmp,
          ai_employee_id: cleanEmp,
          department_code: cleanDept || aiEmp.department_code,
          alert_type: 'employee_limit_exceeded',
          utilization_pct: ((monthSpent + reserveUsd) / monthlyCap) * 100,
          limit_usd: monthlyCap,
          spent_usd: monthSpent,
          message,
        });
        return { allowed: false, code: 'AI_MONTHLY_BUDGET_EXCEEDED', message };
      }
    }
  }

  const budgets = getMatchingBudgetsForPeriod(cleanDept, cleanEmp, providerId, modelId, todayKey, monthKey);
  for (const b of budgets) {
    if (b.status === 'locked') {
      return {
        allowed: false,
        code: 'BUDGET_SCOPE_LOCKED',
        message: `Budget '${b.budget_code}' (${b.scope_type}:${b.scope_id}) is locked.`,
      };
    }
    const limit = Number(b.limit_usd || 0);
    const spent =
      Math.max(Number(b.spent_estimated_usd || 0), Number(b.spent_actual_usd || 0)) + Number(b.reserved_usd || 0);
    const projected = spent + reserveUsd;
    const utilPct = limit > 0 ? (projected / limit) * 100 : 0;

    if (limit > 0 && projected > limit && b.hard_stop_enabled) {
      const message = `Hard stop enforced on budget '${b.budget_code}' (${b.scope_type}:${b.scope_id}): $${spent.toFixed(4)} + $${reserveUsd.toFixed(4)} exceeds $${limit.toFixed(4)} limit.`;
      recordBudgetAlert({
        budget_id: b.id,
        budget_code: b.budget_code,
        scope_type: b.scope_type,
        scope_id: b.scope_id,
        ai_employee_id: cleanEmp || null,
        department_code: b.scope_type === 'department' ? b.scope_id : cleanDept || null,
        alert_type: 'hard_stop_blocked',
        utilization_pct: utilPct,
        limit_usd: limit,
        spent_usd: spent,
        message,
      });
      return { allowed: false, code: 'BUDGET_HARD_STOP_REACHED', message };
    }

    const warnPct = Math.max(1, Math.min(100, Number(b.warning_threshold_pct || 80)));
    if (limit > 0 && utilPct >= warnPct) {
      pendingAlerts.push({
        budget_id: b.id,
        budget_code: b.budget_code,
        scope_type: b.scope_type,
        scope_id: b.scope_id,
        ai_employee_id: cleanEmp || null,
        department_code: b.scope_type === 'department' ? b.scope_id : cleanDept || null,
        alert_type: 'warning_threshold',
        utilization_pct: utilPct,
        limit_usd: limit,
        spent_usd: spent,
        message: `Budget '${b.budget_code}' (${b.scope_type}:${b.scope_id}) reached ${utilPct.toFixed(1)}% utilization ($${projected.toFixed(4)} / $${limit.toFixed(4)}).`,
      });
    }
  }

  const nowIso = new Date().toISOString();
  const resId = `bres_${crypto.randomBytes(6).toString('hex')}`;
  reservations.push({
    id: resId,
    request_id: requestId.slice(0, 120),
    idempotency_key: cleanIdem,
    ai_employee_id: cleanEmp || null,
    department_code: cleanDept,
    provider_id: providerId || null,
    model_id: modelId || null,
    reserved_usd: reserveUsd,
    settled_estimated_usd: null,
    settled_actual_usd: null,
    status: 'reserved',
    created_at: nowIso,
    updated_at: nowIso,
  });

  for (const b of budgets) {
    b.reserved_usd = Number((Number(b.reserved_usd || 0) + reserveUsd).toFixed(6));
    if (pendingAlerts.some((a) => a.budget_id === b.id)) {
      b.last_warning_at = nowIso;
    }
    b.updated_at = nowIso;
  }
  for (const al of pendingAlerts) {
    recordBudgetAlert(al);
  }
  db.saveDatabase();

  return {
    allowed: true,
    code: 'OK',
    message: 'Budget reserved atomically',
    reservation_id: resId,
    reserved_usd: reserveUsd,
  };
}

export function reallocateReservationForFailover(
  reservationId: string,
  aiEmployeeId: string,
  deptCode: string,
  newProviderId: string,
  newModelId: string,
  newEstimatedCostUsd: number
): { allowed: boolean; code: string; message?: string; reserved_usd?: number } {
  const reservations = (db.data.hacos_budget_reservations || []) as any[];
  const row = reservations.find((r) => r.id === reservationId);
  if (!row || row.status !== 'reserved') {
    return { allowed: false, code: 'RESERVATION_NOT_ACTIVE', message: 'Budget reservation is no longer active.' };
  }
  const oldReserve = Number(row.reserved_usd || 0);
  const oldPid = String(row.provider_id || '');
  const oldMid = String(row.model_id || '');
  const newReserve = Number(Math.max(0, newEstimatedCostUsd).toFixed(6));
  const cleanDept = deptCode.trim().toUpperCase() || 'EXEC';
  const cleanEmp = aiEmployeeId.trim();
  const todayKey = String(row.created_at || new Date().toISOString()).slice(0, 10);
  const monthKey = todayKey.slice(0, 7);

  if (cleanEmp && newReserve > oldReserve) {
    const aiEmp = ((db.data.hacos_ai_employees || []) as any[]).find((e) => e.id === cleanEmp);
    if (aiEmp) {
      const logs = ((db.data.hacos_usage_logs || []) as any[]).filter(
        (l) => l.ai_employee_id === cleanEmp && l.status === 'success'
      );
      const empRes = reservations.filter((r) => r.ai_employee_id === cleanEmp && r.status === 'reserved');
      const todayTotal =
        logs
          .filter((l) => String(l.created_at || '').slice(0, 10) === todayKey)
          .reduce((acc, l) => acc + Number(l.actual_cost_usd ?? l.estimated_cost_usd ?? 0), 0) +
        Math.max(
          0,
          empRes
            .filter((r) => String(r.created_at || '').slice(0, 10) === todayKey)
            .reduce((acc, r) => acc + Number(r.reserved_usd || 0), 0) - oldReserve
        );
      const monthTotal =
        logs
          .filter((l) => String(l.created_at || '').slice(0, 7) === monthKey)
          .reduce((acc, l) => acc + Number(l.actual_cost_usd ?? l.estimated_cost_usd ?? 0), 0) +
        Math.max(
          0,
          empRes
            .filter((r) => String(r.created_at || '').slice(0, 7) === monthKey)
            .reduce((acc, r) => acc + Number(r.reserved_usd || 0), 0) - oldReserve
        );

      const dailyCap = Number(aiEmp.budget_daily_usd || 0);
      const monthlyCap = Number(aiEmp.budget_monthly_usd || 0);
      if (dailyCap > 0 && todayTotal + newReserve > dailyCap) {
        const message = `Failover candidate exceeds AI Employee daily budget cap ($${todayTotal.toFixed(4)} + $${newReserve.toFixed(4)} > $${dailyCap.toFixed(4)}).`;
        recordBudgetAlert({
          scope_type: 'ai_employee',
          scope_id: cleanEmp,
          ai_employee_id: cleanEmp,
          department_code: cleanDept,
          alert_type: 'employee_limit_exceeded',
          utilization_pct: ((todayTotal + newReserve) / dailyCap) * 100,
          limit_usd: dailyCap,
          spent_usd: todayTotal,
          message,
        });
        return { allowed: false, code: 'AI_DAILY_BUDGET_EXCEEDED', message };
      }
      if (monthlyCap > 0 && monthTotal + newReserve > monthlyCap) {
        const message = `Failover candidate exceeds AI Employee monthly budget cap ($${monthTotal.toFixed(4)} + $${newReserve.toFixed(4)} > $${monthlyCap.toFixed(4)}).`;
        recordBudgetAlert({
          scope_type: 'ai_employee',
          scope_id: cleanEmp,
          ai_employee_id: cleanEmp,
          department_code: cleanDept,
          alert_type: 'employee_limit_exceeded',
          utilization_pct: ((monthTotal + newReserve) / monthlyCap) * 100,
          limit_usd: monthlyCap,
          spent_usd: monthTotal,
          message,
        });
        return { allowed: false, code: 'AI_MONTHLY_BUDGET_EXCEEDED', message };
      }
    }
  }

  const allBudgets = ((db.data.hacos_budgets || []) as BudgetRecord[]).filter(
    (b) => ['active', 'locked'].includes(b.status) && [todayKey, monthKey].includes(b.period_key)
  );
  const oldBudgets: BudgetRecord[] = [];
  const newBudgets: BudgetRecord[] = [];
  for (const b of allBudgets) {
    const inOld =
      (b.scope_type === 'global' && b.scope_id === 'GLOBAL') ||
      (b.scope_type === 'department' && b.scope_id === cleanDept) ||
      (cleanEmp && b.scope_type === 'ai_employee' && b.scope_id === cleanEmp) ||
      (oldPid && b.scope_type === 'provider' && b.scope_id === oldPid) ||
      (oldMid && b.scope_type === 'model' && b.scope_id === oldMid);
    const inNew =
      (b.scope_type === 'global' && b.scope_id === 'GLOBAL') ||
      (b.scope_type === 'department' && b.scope_id === cleanDept) ||
      (cleanEmp && b.scope_type === 'ai_employee' && b.scope_id === cleanEmp) ||
      (newProviderId && b.scope_type === 'provider' && b.scope_id === newProviderId) ||
      (newModelId && b.scope_type === 'model' && b.scope_id === newModelId);

    if (inOld) oldBudgets.push(b);
    if (inNew) {
      if (b.status === 'locked') {
        return { allowed: false, code: 'BUDGET_SCOPE_LOCKED', message: `Failover scope budget '${b.budget_code}' is locked.` };
      }
      const limit = Number(b.limit_usd || 0);
      const baseReserved = Math.max(0, Number(b.reserved_usd || 0) - (inOld ? oldReserve : 0));
      const spent = Math.max(Number(b.spent_estimated_usd || 0), Number(b.spent_actual_usd || 0)) + baseReserved;
      const projected = spent + newReserve;
      if (limit > 0 && projected > limit && b.hard_stop_enabled) {
        const message = `Failover hard stop on '${b.budget_code}' (${b.scope_type}:${b.scope_id}): $${spent.toFixed(4)} + $${newReserve.toFixed(4)} exceeds $${limit.toFixed(4)} limit.`;
        recordBudgetAlert({
          budget_id: b.id,
          budget_code: b.budget_code,
          scope_type: b.scope_type,
          scope_id: b.scope_id,
          ai_employee_id: cleanEmp || null,
          department_code: b.scope_type === 'department' ? b.scope_id : cleanDept || null,
          alert_type: 'hard_stop_blocked',
          utilization_pct: (projected / limit) * 100,
          limit_usd: limit,
          spent_usd: spent,
          message,
        });
        return { allowed: false, code: 'BUDGET_HARD_STOP_REACHED', message };
      }
      newBudgets.push(b);
    }
  }

  const nowIso = new Date().toISOString();
  for (const ob of oldBudgets) {
    ob.reserved_usd = Number(Math.max(0, Number(ob.reserved_usd || 0) - oldReserve).toFixed(6));
    ob.updated_at = nowIso;
  }
  for (const nb of newBudgets) {
    nb.reserved_usd = Number((Number(nb.reserved_usd || 0) + newReserve).toFixed(6));
    nb.updated_at = nowIso;
  }
  row.provider_id = newProviderId || null;
  row.model_id = newModelId || null;
  row.reserved_usd = newReserve;
  row.updated_at = nowIso;
  db.saveDatabase();

  return { allowed: true, code: 'OK', reserved_usd: newReserve };
}

export function releaseBudgetReservation(reservationId: string, finalStatus: 'released' | 'expired' = 'released') {
  if (!reservationId) return;
  const reservations = (db.data.hacos_budget_reservations || []) as any[];
  const row = reservations.find((r) => r.id === reservationId);
  if (!row || row.status !== 'reserved') return;

  const oldReserve = Number(row.reserved_usd || 0);
  const dayKey = String(row.created_at || new Date().toISOString()).slice(0, 10);
  const monthKey = dayKey.slice(0, 7);
  const nowIso = new Date().toISOString();

  row.status = finalStatus;
  row.reserved_usd = 0;
  row.updated_at = nowIso;

  if (oldReserve > 0) {
    const budgets = getMatchingBudgetsForPeriod(
      String(row.department_code || ''),
      String(row.ai_employee_id || ''),
      String(row.provider_id || ''),
      String(row.model_id || ''),
      dayKey,
      monthKey
    );
    for (const b of budgets) {
      b.reserved_usd = Number(Math.max(0, Number(b.reserved_usd || 0) - oldReserve).toFixed(6));
      b.updated_at = nowIso;
    }
  }
  db.saveDatabase();
}

export function settleBudgetReservation(
  reservationId: string,
  finalEstimatedUsd: number,
  finalActualUsd: number | null
) {
  if (!reservationId) return;
  const reservations = (db.data.hacos_budget_reservations || []) as any[];
  const row = reservations.find((r) => r.id === reservationId);
  if (!row || ['released', 'expired'].includes(row.status)) return;

  const newEst = Number(Math.max(0, finalEstimatedUsd).toFixed(6));
  const newAct = finalActualUsd !== null ? Number(Math.max(0, finalActualUsd).toFixed(6)) : null;
  const dayKey = String(row.created_at || new Date().toISOString()).slice(0, 10);
  const monthKey = dayKey.slice(0, 7);
  const nowIso = new Date().toISOString();

  let oldReserve = 0;
  let estDelta = 0;
  let actDelta = 0;

  if (row.status === 'reserved') {
    oldReserve = Number(row.reserved_usd || 0);
    estDelta = newEst;
    actDelta = newAct ?? 0;
    row.status = 'settled';
    row.reserved_usd = 0;
    row.settled_estimated_usd = newEst;
    row.settled_actual_usd = newAct;
    row.updated_at = nowIso;
  } else {
    const prevEst = Number(row.settled_estimated_usd || 0);
    const prevAct = row.settled_actual_usd !== null && row.settled_actual_usd !== undefined ? Number(row.settled_actual_usd) : 0;
    estDelta = Number((newEst - prevEst).toFixed(6));
    actDelta = newAct !== null ? Number((newAct - prevAct).toFixed(6)) : 0;
    if (Math.abs(estDelta) < 0.000001 && Math.abs(actDelta) < 0.000001) {
      return;
    }
    row.settled_estimated_usd = newEst;
    if (newAct !== null) row.settled_actual_usd = newAct;
    row.updated_at = nowIso;
  }

  const budgets = ((db.data.hacos_budgets || []) as BudgetRecord[]).filter(
    (b) =>
      [dayKey, monthKey].includes(b.period_key) &&
      ((b.scope_type === 'global' && b.scope_id === 'GLOBAL') ||
        (b.scope_type === 'department' && b.scope_id === String(row.department_code || '')) ||
        (row.ai_employee_id && b.scope_type === 'ai_employee' && b.scope_id === String(row.ai_employee_id)) ||
        (row.provider_id && b.scope_type === 'provider' && b.scope_id === String(row.provider_id)) ||
        (row.model_id && b.scope_type === 'model' && b.scope_id === String(row.model_id)))
  );
  for (const b of budgets) {
    b.reserved_usd = Number(Math.max(0, Number(b.reserved_usd || 0) - oldReserve).toFixed(6));
    b.spent_estimated_usd = Number(Math.max(0, Number(b.spent_estimated_usd || 0) + estDelta).toFixed(6));
    b.spent_actual_usd = Number(Math.max(0, Number(b.spent_actual_usd || 0) + actDelta).toFixed(6));
    b.updated_at = nowIso;
  }
  db.saveDatabase();
}

export function incrementBudgetSpend(
  aiEmployeeId: string,
  deptCode: string,
  providerId: string,
  modelId: string,
  estimatedCostUsd: number,
  actualCostUsd: number | null
) {
  const todayKey = new Date().toISOString().slice(0, 10);
  const monthKey = todayKey.slice(0, 7);
  const cleanDept = deptCode.trim().toUpperCase();
  const cleanEmp = aiEmployeeId.trim();
  const est = Math.max(0, estimatedCostUsd);
  const act = actualCostUsd !== null ? Math.max(0, actualCostUsd) : 0;

  for (const b of (db.data.hacos_budgets || []) as BudgetRecord[]) {
    if (b.status !== 'active' || ![todayKey, monthKey].includes(b.period_key)) continue;
    const match =
      (b.scope_type === 'global' && b.scope_id === 'GLOBAL') ||
      (b.scope_type === 'department' && b.scope_id === cleanDept) ||
      (cleanEmp && b.scope_type === 'ai_employee' && b.scope_id === cleanEmp) ||
      (providerId && b.scope_type === 'provider' && b.scope_id === providerId) ||
      (modelId && b.scope_type === 'model' && b.scope_id === modelId);
    if (!match) continue;
    b.spent_estimated_usd = Number((Number(b.spent_estimated_usd || 0) + est).toFixed(6));
    b.spent_actual_usd = Number((Number(b.spent_actual_usd || 0) + act).toFixed(6));
    b.updated_at = new Date().toISOString();
  }
}

function buildRoutingPlan(
  request: Partial<AiGatewayRequest> & { task_category?: AiCategory | '*' }
): {
  resolved: Array<{ provider: AiProviderRecord; model: AiModelRecord }>;
  matched_rule_id: string | null;
  matched_rule_code: string | null;
  matched_assignment_id: string | null;
  matched_source: RoutingSimulationResult['matched_source'];
  routing_strategy: string;
  skipped_candidates: Array<{ model_id: string; display_name: string; reason: string }>;
} {
  const providers = (db.data.hacos_providers || []) as AiProviderRecord[];
  const models = (db.data.hacos_models || []) as AiModelRecord[];
  const policies = (db.data.hacos_model_policies || []) as any[];
  const rules = (db.data.hacos_routing_rules || []) as AiRoutingRuleRecord[];
  const staffAssignments = ((db.data as any).hacos_staff_model_assignments || []) as any[];
  const employees = (db.data.hacos_ai_employees || []) as any[];

  const aiEmpId = String(request.ai_employee_id || '').trim();
  const aiEmployee = aiEmpId ? employees.find((e) => e.id === aiEmpId) : null;

  const deptCode = String(request.department_code || aiEmployee?.department_code || 'EXEC').trim().toUpperCase() || 'EXEC';
  const countryCode = String(request.country_code || aiEmployee?.country_code || 'NG').trim().toUpperCase() || 'NG';
  const userId = String(request.user_id || '').trim();
  const roleSlug = String(request.role_slug || '').trim().toLowerCase();
  const category = String(request.category || request.task_category || 'text').trim().toLowerCase() as AiCategory;
  const taskType = String(request.task_type || '*').trim().toLowerCase() || '*';
  const explicitModelId = request.model_id ? String(request.model_id).trim() : '';

  const reqCaps = new Set((request.required_capabilities || []).map((c) => String(c).trim().toLowerCase()).filter(Boolean));
  const reqInMods = new Set((request.required_input_modalities || []).map((m) => String(m).trim().toLowerCase()).filter(Boolean));
  const reqOutMods = new Set((request.required_output_modalities || []).map((m) => String(m).trim().toLowerCase()).filter(Boolean));
  let requireToolCalling = Boolean(request.require_tool_calling || (request.tools && request.tools.length > 0));
  let requireStructured = Boolean(request.require_structured_output || request.response_format);

  let matchedRule: AiRoutingRuleRecord | null = null;
  let matchedAssignment: any = null;
  let matchedSource: RoutingSimulationResult['matched_source'] = 'none';
  let strategy = 'priority_order';
  const candidateIds: string[] = [];

  if (explicitModelId) {
    candidateIds.push(explicitModelId);
    matchedSource = 'explicit_model';
  }

  // 1. Match routing rules sorted by specificity + priority ASC
  const matchingRules = rules
    .filter(
      (r) =>
        r.status === 'active' &&
        (r.task_category === category || r.task_category === '*') &&
        (String(r.department_code || '*').toUpperCase() === deptCode || r.department_code === '*') &&
        (String(r.country_code || '*').toUpperCase() === countryCode || r.country_code === '*') &&
        (String(r.task_type || '*').toLowerCase() === taskType || r.task_type === '*') &&
        (!r.ai_employee_id || r.ai_employee_id === aiEmpId)
    )
    .sort((a, b) => {
      const aEmp = a.ai_employee_id && a.ai_employee_id === aiEmpId ? 0 : 1;
      const bEmp = b.ai_employee_id && b.ai_employee_id === aiEmpId ? 0 : 1;
      if (aEmp !== bEmp) return aEmp - bEmp;
      const aTt = String(a.task_type || '*').toLowerCase() === taskType ? 0 : 1;
      const bTt = String(b.task_type || '*').toLowerCase() === taskType ? 0 : 1;
      if (aTt !== bTt) return aTt - bTt;
      const aDc = String(a.department_code || '*').toUpperCase() === deptCode ? 0 : 1;
      const bDc = String(b.department_code || '*').toUpperCase() === deptCode ? 0 : 1;
      if (aDc !== bDc) return aDc - bDc;
      const aCc = String(a.country_code || '*').toUpperCase() === countryCode ? 0 : 1;
      const bCc = String(b.country_code || '*').toUpperCase() === countryCode ? 0 : 1;
      if (aCc !== bCc) return aCc - bCc;
      return Number(a.priority || 100) - Number(b.priority || 100);
    });

  if (matchingRules.length > 0) {
    matchedRule = matchingRules[0];
    strategy = matchedRule.routing_strategy || 'priority_order';
    if (matchedSource === 'none') matchedSource = 'routing_rule';
    if (matchedRule.primary_model_id) candidateIds.push(matchedRule.primary_model_id);
    for (const fid of matchedRule.fallback_model_ids || []) {
      if (fid) candidateIds.push(fid);
    }
    for (const c of matchedRule.required_capabilities || []) reqCaps.add(String(c).toLowerCase());
    for (const m of matchedRule.required_input_modalities || []) reqInMods.add(String(m).toLowerCase());
    for (const m of matchedRule.required_output_modalities || []) reqOutMods.add(String(m).toLowerCase());
    requireToolCalling = requireToolCalling || Boolean(matchedRule.require_tool_calling);
    requireStructured = requireStructured || Boolean(matchedRule.require_structured_output);
  }

  // 1b. CEO Staff / Role / Department / AI Employee model assignments precedence:
  // human_user -> ai_employee -> role -> department
  const assignmentCandidates = staffAssignments
    .filter((a) => {
      if (String(a.status || '') !== 'active') return false;
      const tc = String(a.task_category || 'text').toLowerCase();
      if (tc !== category && tc !== '*') return false;
      const scope = String(a.assignment_scope || 'department').toLowerCase();
      if (scope === 'human_user') return Boolean(userId && String(a.user_id || '') === userId);
      if (scope === 'ai_employee') return Boolean(aiEmpId && String(a.ai_employee_id || '') === aiEmpId);
      if (scope === 'role') return Boolean(roleSlug && String(a.role_slug || '').toLowerCase() === roleSlug);
      if (scope === 'department') return String(a.department_code || '').toUpperCase() === deptCode;
      return false;
    })
    .sort((a, b) => {
      const rank = (sc: string) => (sc === 'human_user' ? 0 : sc === 'ai_employee' ? 1 : sc === 'role' ? 2 : 3);
      return rank(String(a.assignment_scope || '')) - rank(String(b.assignment_scope || ''));
    });

  if (assignmentCandidates.length > 0) {
    matchedAssignment = assignmentCandidates[0];
    if (matchedSource === 'none') matchedSource = 'staff_assignment';
    if (matchedAssignment.primary_model_id) candidateIds.push(String(matchedAssignment.primary_model_id));
    for (const fid of matchedAssignment.fallback_model_ids || []) {
      if (fid) candidateIds.push(String(fid));
    }
    for (const c of matchedAssignment.required_capabilities || []) reqCaps.add(String(c).toLowerCase());
  }

  // 2. AI Employee model assignments
  if (aiEmployee) {
    if (aiEmployee.primary_model_id) {
      if (matchedSource === 'none') matchedSource = 'ai_employee_assignment';
      candidateIds.push(String(aiEmployee.primary_model_id));
    }
    if (aiEmployee.fallback_model_id) {
      if (matchedSource === 'none') matchedSource = 'ai_employee_assignment';
      candidateIds.push(String(aiEmployee.fallback_model_id));
    }
  }

  // 3. Department model policy
  const policy = policies.find(
    (p) =>
      String(p.department_code || '').toUpperCase() === deptCode &&
      String(p.task_category || '').toLowerCase() === category &&
      p.status === 'active'
  );
  if (policy) {
    if (matchedSource === 'none') matchedSource = 'department_policy';
    if (policy.primary_model_id) candidateIds.push(String(policy.primary_model_id));
    if (policy.fallback_model_id) candidateIds.push(String(policy.fallback_model_id));
    for (const am of policy.allowed_model_ids || []) candidateIds.push(String(am));
  }

  // 4. Category default models if none specified or dynamic strategy
  if (candidateIds.length === 0 || ['lowest_cost', 'lowest_latency', 'capability_match'].includes(strategy)) {
    const catModels = [...models]
      .filter((m) => m.category === category)
      .sort((a, b) => Number(b.is_default_for_category) - Number(a.is_default_for_category));
    for (const cm of catModels) {
      if (!candidateIds.includes(cm.id)) candidateIds.push(cm.id);
    }
    if (matchedSource === 'none' && candidateIds.length > 0) matchedSource = 'category_default';
  }

  const uniqueCandidateIds = Array.from(new Set(candidateIds.filter(Boolean)));
  const resolved: Array<{ provider: AiProviderRecord; model: AiModelRecord }> = [];
  const skipped: Array<{ model_id: string; display_name: string; reason: string }> = [];

  for (const mid of uniqueCandidateIds) {
    const mdl = models.find((m) => m.id === mid);
    if (!mdl) {
      skipped.push({ model_id: mid, display_name: mid, reason: 'MODEL_NOT_FOUND' });
      continue;
    }
    if (mdl.status !== 'active') {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: `MODEL_STATUS_${mdl.status.toUpperCase()}` });
      continue;
    }
    if (!['available', 'degraded'].includes(mdl.availability_status)) {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: `MODEL_${mdl.availability_status.toUpperCase()}` });
      continue;
    }
    const prv = providers.find((p) => p.id === mdl.provider_id);
    if (!prv || prv.status !== 'active') {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: `PROVIDER_${(prv?.status || 'missing').toUpperCase()}` });
      continue;
    }
    const circuit = getCircuit(prv.id);
    if (circuit.circuit_state === 'open' && circuit.open_until && new Date(circuit.open_until).getTime() > Date.now()) {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: 'PROVIDER_CIRCUIT_OPEN' });
      continue;
    }

    const mCaps = new Set((mdl.capabilities || []).map((c) => String(c).toLowerCase()));
    const mIn = new Set((mdl.input_modalities || []).map((m) => String(m).toLowerCase()));
    const mOut = new Set((mdl.output_modalities || []).map((m) => String(m).toLowerCase()));

    if (Array.from(reqCaps).some((c) => !mCaps.has(c))) {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: 'MISSING_REQUIRED_CAPABILITY' });
      continue;
    }
    if (Array.from(reqInMods).some((m) => !mIn.has(m))) {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: 'MISSING_INPUT_MODALITY' });
      continue;
    }
    if (Array.from(reqOutMods).some((m) => !mOut.has(m))) {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: 'MISSING_OUTPUT_MODALITY' });
      continue;
    }
    if (requireToolCalling && !mdl.supports_tool_calling) {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: 'NO_TOOL_CALLING_SUPPORT' });
      continue;
    }
    if (requireStructured && !mdl.supports_structured_output) {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: 'NO_STRUCTURED_OUTPUT_SUPPORT' });
      continue;
    }

    const limCheck = checkModelRequestLimits(mdl);
    if (!limCheck.allowed) {
      skipped.push({ model_id: mid, display_name: mdl.display_name, reason: limCheck.code });
      continue;
    }

    resolved.push({ provider: prv, model: mdl });
  }

  if (resolved.length > 1 && !explicitModelId) {
    if (strategy === 'lowest_cost') {
      resolved.sort(
        (a, b) => estimateCostUsd(a.model, 1000, 1000, 1) - estimateCostUsd(b.model, 1000, 1000, 1)
      );
    } else if (strategy === 'lowest_latency') {
      resolved.sort((a, b) => (a.model.avg_latency_ms || 999999) - (b.model.avg_latency_ms || 999999));
    }
  }

  return {
    resolved,
    matched_rule_id: matchedRule ? matchedRule.id : null,
    matched_rule_code: matchedRule ? matchedRule.rule_code : null,
    matched_assignment_id: matchedAssignment ? String(matchedAssignment.id) : null,
    matched_source: matchedSource,
    routing_strategy: strategy,
    skipped_candidates: skipped,
  };
}

export function resolveModelChain(
  deptCode: string,
  category: AiCategory,
  explicitModelId?: string,
  extra?: Partial<AiGatewayRequest>
): Array<{ provider: AiProviderRecord; model: AiModelRecord }> {
  return buildRoutingPlan({
    ...(extra || {}),
    department_code: deptCode,
    category,
    model_id: explicitModelId,
  }).resolved;
}

export function inspectRoutingPlan(
  request: Partial<AiGatewayRequest> & { task_category?: AiCategory | '*' }
): RoutingSimulationResult {
  const plan = buildRoutingPlan(request);
  const formatted = plan.resolved.map(({ provider, model }) => ({
    ...model,
    provider_code: provider.provider_code,
    provider_name: provider.display_name,
  }));
  return {
    selected_model: formatted[0] || null,
    fallback_chain: formatted.slice(1),
    matched_rule_id: plan.matched_rule_id,
    matched_rule_code: plan.matched_rule_code,
    matched_assignment_id: plan.matched_assignment_id,
    matched_source: plan.matched_source,
    routing_strategy: plan.routing_strategy,
    skipped_candidates: plan.skipped_candidates,
  };
}

function getCircuit(providerId: string) {
  if (!db.data.hacos_provider_circuits) db.data.hacos_provider_circuits = {};
  if (!db.data.hacos_provider_circuits[providerId]) {
    db.data.hacos_provider_circuits[providerId] = {
      provider_id: providerId,
      circuit_state: 'closed',
      consecutive_failures: 0,
      failure_threshold: FAILURE_THRESHOLD,
      open_until: null,
      last_error_code: null,
      last_error_message: null,
      last_latency_ms: 0,
      total_requests: 0,
      total_failures: 0,
      rpm_window_start: null,
      rpm_window_count: 0,
    };
  }
  return db.data.hacos_provider_circuits[providerId];
}

function canCallProvider(provider: AiProviderRecord): boolean {
  const c = getCircuit(provider.id);
  const now = Date.now();
  if (c.circuit_state === 'open' && c.open_until) {
    if (new Date(c.open_until).getTime() > now) return false;
    c.circuit_state = 'half_open';
  }
  if (c.rpm_window_start && now - new Date(c.rpm_window_start).getTime() < 60_000) {
    if (Number(c.rpm_window_count || 0) >= Math.max(1, provider.rpm_limit || 60)) return false;
  }
  return true;
}

function recordSuccess(provider: AiProviderRecord, model: AiModelRecord, latencyMs: number) {
  const c = getCircuit(provider.id);
  const now = Date.now();
  c.circuit_state = 'closed';
  c.consecutive_failures = 0;
  c.open_until = null;
  c.last_latency_ms = latencyMs;
  c.total_requests = Number(c.total_requests || 0) + 1;
  if (!c.rpm_window_start || now - new Date(c.rpm_window_start).getTime() >= 60_000) {
    c.rpm_window_start = new Date(now).toISOString();
    c.rpm_window_count = 1;
  } else {
    c.rpm_window_count = Number(c.rpm_window_count || 0) + 1;
  }
  provider.health_status = 'healthy';
  provider.last_health_check_at = new Date(now).toISOString();

  model.health_status = 'healthy';
  model.last_health_check_at = new Date(now).toISOString();
  model.last_health_message = 'Gateway execution succeeded';
  model.consecutive_failures = 0;
  model.total_requests = Number(model.total_requests || 0) + 1;
  if (latencyMs > 0) {
    const prev = Number(model.avg_latency_ms || 0);
    model.avg_latency_ms = prev > 0 ? Math.round((prev + latencyMs) / 2) : latencyMs;
  }
}

function recordFailure(provider: AiProviderRecord, model: AiModelRecord, errorCode: string, message: string, latencyMs: number) {
  const c = getCircuit(provider.id);
  c.consecutive_failures = Number(c.consecutive_failures || 0) + 1;
  c.total_requests = Number(c.total_requests || 0) + 1;
  c.total_failures = Number(c.total_failures || 0) + 1;
  c.last_error_code = errorCode;
  c.last_error_message = message;
  c.last_latency_ms = latencyMs;
  if (c.consecutive_failures >= (c.failure_threshold || FAILURE_THRESHOLD)) {
    c.circuit_state = 'open';
    c.open_until = new Date(Date.now() + CIRCUIT_COOLDOWN_MS).toISOString();
    provider.health_status = 'unhealthy';
  } else {
    provider.health_status = 'degraded';
  }
  provider.last_health_check_at = new Date().toISOString();
  provider.last_health_message = message.slice(0, 250);

  model.consecutive_failures = Number(model.consecutive_failures || 0) + 1;
  model.total_requests = Number(model.total_requests || 0) + 1;
  model.total_failures = Number(model.total_failures || 0) + 1;
  model.health_status = model.consecutive_failures >= 3 ? 'unhealthy' : 'degraded';
  model.last_health_check_at = new Date().toISOString();
  model.last_health_message = message.slice(0, 250);
  if (latencyMs > 0 && !model.avg_latency_ms) {
    model.avg_latency_ms = latencyMs;
  }
}

export async function executeGatewayRequest(
  request: AiGatewayRequest,
  httpTransport?: HttpTransportFn
): Promise<NormalizedAiResponse> {
  const category = String(request.category || 'text').toLowerCase() as AiCategory;
  const aiEmpId = String(request.ai_employee_id || '').trim();
  const aiEmployee = aiEmpId
    ? ((db.data.hacos_ai_employees || []) as any[]).find((e) => e.id === aiEmpId) || null
    : null;
  const deptCode = String(request.department_code || aiEmployee?.department_code || 'EXEC').toUpperCase();
  const requestId = `gw_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  if (!VALID_CATEGORIES.includes(category)) {
    return {
      ok: false, request_id: requestId, vendor_type: 'gateway', category: 'text', status: 'failed',
      output_text: '', tool_calls: [], media: [], input_tokens: 0, output_tokens: 0, media_units: 0,
      actual_cost_usd: null, cost_basis: 'estimated', latency_ms: 0, http_status: 422, finish_reason: 'error',
      error_code: 'INVALID_CATEGORY', message: `Unsupported gateway category '${category}'.`,
    };
  }

  const promptText = String(request.prompt || (request.messages || []).map((m) => m.content).join('\n')).trim();
  if (promptText.length > 32000) {
    return {
      ok: false, request_id: requestId, vendor_type: 'gateway', category, status: 'failed',
      output_text: '', tool_calls: [], media: [], input_tokens: 0, output_tokens: 0, media_units: 0,
      actual_cost_usd: null, cost_basis: 'estimated', latency_ms: 0, http_status: 422, finish_reason: 'error',
      error_code: 'PROMPT_TOO_LARGE', message: 'Prompt exceeds maximum 32,000-byte gateway ceiling.',
    };
  }

  const plan = buildRoutingPlan(request);
  const chain = plan.resolved;
  if (chain.length === 0) {
    return {
      ok: false, request_id: requestId, vendor_type: 'gateway', category, status: 'failed',
      output_text: '', tool_calls: [], media: [], input_tokens: 0, output_tokens: 0, media_units: 0,
      actual_cost_usd: null, cost_basis: 'estimated', latency_ms: 0, http_status: 422, finish_reason: 'error',
      error_code: 'NO_ACTIVE_MODEL_CONFIGURED',
      message: `No eligible active provider model matches the routing policy and capability constraints for '${category}'.`,
      skipped_candidates: plan.skipped_candidates,
    };
  }

  if (aiEmployee) {
    const reqLimitCheck = checkEmployeeRequestLimits(aiEmployee);
    if (!reqLimitCheck.allowed) {
      if (!Array.isArray(db.data.hacos_usage_logs)) db.data.hacos_usage_logs = [];
      db.data.hacos_usage_logs.unshift({
        id: `ulg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        request_id: requestId,
        ai_employee_id: aiEmployee.id,
        triggered_by_user_id: request.user_id || null,
        department_code: deptCode,
        country_code: request.country_code || 'NG',
        provider_id: chain[0].provider.id,
        provider_code: chain[0].provider.provider_code,
        model_id: chain[0].model.id,
        model_name: chain[0].model.display_name,
        capability: category,
        input_tokens: 0,
        output_tokens: 0,
        cached_tokens: 0,
        total_tokens: 0,
        fallback_used: false,
        media_units: 0,
        estimated_cost_usd: 0,
        actual_cost_usd: null,
        cost_basis: 'estimated',
        latency_ms: 0,
        http_status: 429,
        status: 'blocked',
        error_code: reqLimitCheck.code,
        created_at: new Date().toISOString(),
      });
      db.saveDatabase();
      return {
        ok: false, request_id: requestId, vendor_type: chain[0].provider.vendor_type, category, status: 'failed',
        output_text: '', tool_calls: [], media: [], input_tokens: 0, output_tokens: 0, media_units: 0,
        estimated_cost_usd: 0, actual_cost_usd: null, cost_basis: 'estimated', latency_ms: 0, http_status: 429,
        finish_reason: 'blocked', error_code: reqLimitCheck.code, message: reqLimitCheck.message,
      };
    }
  }

  const selected = chain[0];
  const isMedia = ['image', 'video', 'audio_tts'].includes(category);
  const estIn = isMedia ? 0 : Math.max(32, Math.ceil(promptText.length / 4));
  const estOut = isMedia
    ? 0
    : Math.max(64, Math.min(Number(request.max_tokens ?? aiEmployee?.max_tokens_per_run ?? 1024), Number(selected.model.max_output_tokens || 4096)));
  const estMedia = isMedia ? Math.max(1, Number(request.number_results ?? 1)) : 0;
  const estCostCheck = estimateCostUsd(selected.model, estIn, estOut, estMedia);

  const budgetCheck = reserveBudgetAtomically(
    requestId,
    request.idempotency_key,
    aiEmpId,
    deptCode,
    selected.provider.id,
    selected.model.id,
    estCostCheck
  );
  if (!budgetCheck.allowed) {
    if (budgetCheck.idempotent_settled && budgetCheck.reservation?.request_id) {
      const cachedJob = ((db.data.hacos_gateway_jobs || []) as any[]).find(
        (j) => j.request_id === budgetCheck.reservation.request_id
      );
      if (cachedJob) {
        return {
          ok: true,
          idempotent_replay: true,
          request_id: cachedJob.request_id,
          task_uuid: cachedJob.task_uuid || null,
          provider_id: cachedJob.provider_id,
          provider_code: cachedJob.provider_code,
          vendor_type: cachedJob.vendor_type,
          model_id: cachedJob.model_id,
          model_display_name: cachedJob.model_name,
          category: cachedJob.category,
          status: cachedJob.status,
          progress: cachedJob.status === 'completed' ? 100 : 50,
          output_text: cachedJob.output_text || '',
          tool_calls: [],
          media: cachedJob.media || [],
          input_tokens: Number(cachedJob.input_tokens || 0),
          output_tokens: Number(cachedJob.output_tokens || 0),
          media_units: Number(cachedJob.media_units || 0),
          estimated_cost_usd: Number(cachedJob.estimated_cost_usd || 0),
          actual_cost_usd: cachedJob.actual_cost_usd ?? null,
          cost_basis: cachedJob.cost_basis || 'estimated',
          latency_ms: Number(cachedJob.latency_ms || 0),
          http_status: Number(cachedJob.http_status || 200),
          finish_reason: cachedJob.finish_reason || 'stop',
          retry_count: Number(cachedJob.retry_count || 0),
          failover_used: false,
        };
      }
    }

    const isDupInflight = budgetCheck.code === 'DUPLICATE_INFLIGHT_REQUEST';
    if (!Array.isArray(db.data.hacos_usage_logs)) db.data.hacos_usage_logs = [];
    db.data.hacos_usage_logs.unshift({
      id: `ulg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      request_id: requestId,
      ai_employee_id: aiEmpId || null,
      triggered_by_user_id: request.user_id || null,
      department_code: deptCode,
      country_code: request.country_code || 'NG',
      provider_id: selected.provider.id,
      provider_code: selected.provider.provider_code,
      model_id: selected.model.id,
      model_name: selected.model.display_name,
      capability: category,
      input_tokens: estIn,
      output_tokens: 0,
      cached_tokens: 0,
      total_tokens: estIn,
      fallback_used: false,
      media_units: 0,
      estimated_cost_usd: estCostCheck,
      actual_cost_usd: null,
      cost_basis: 'estimated',
      latency_ms: 0,
      http_status: isDupInflight ? 409 : 402,
      status: isDupInflight ? 'blocked' : 'budget_blocked',
      error_code: budgetCheck.code,
      created_at: new Date().toISOString(),
    });
    db.saveDatabase();
    return {
      ok: false, request_id: requestId, vendor_type: selected.provider.vendor_type, category, status: 'failed',
      output_text: '', tool_calls: [], media: [], input_tokens: estIn, output_tokens: 0, media_units: 0,
      estimated_cost_usd: estCostCheck, actual_cost_usd: null, cost_basis: 'estimated', latency_ms: 0,
      http_status: isDupInflight ? 409 : 402,
      finish_reason: isDupInflight ? 'blocked' : 'budget_blocked',
      error_code: budgetCheck.code, message: budgetCheck.message,
    };
  }

  const reservationId = budgetCheck.reservation_id || '';
  let lastError = 'Provider execution failed.';
  let lastErrorCode = 'PROVIDER_UNAVAILABLE';
  let failoverUsed = false;

  for (let idx = 0; idx < chain.length; idx++) {
    if (idx > 0) {
      failoverUsed = true;
      const candOut = isMedia
        ? 0
        : Math.max(64, Math.min(Number(request.max_tokens ?? aiEmployee?.max_tokens_per_run ?? 1024), Number(chain[idx].model.max_output_tokens || 4096)));
      const candEst = estimateCostUsd(chain[idx].model, estIn, candOut, estMedia);
      const realloc = reallocateReservationForFailover(
        reservationId,
        aiEmpId,
        deptCode,
        chain[idx].provider.id,
        chain[idx].model.id,
        candEst
      );
      if (!realloc.allowed) {
        lastErrorCode = realloc.code;
        lastError = realloc.message || 'Failover model blocked by budget ceiling.';
        continue;
      }
    }
    const { provider, model } = chain[idx];
    const adapter = resolveAdapter(provider.vendor_type);

    const valErr = adapter.validateRequest(model, { ...request, category });
    if (valErr) {
      lastErrorCode = valErr.code;
      lastError = valErr.message;
      continue;
    }

    if (!canCallProvider(provider)) {
      lastErrorCode = 'CIRCUIT_OPEN_OR_RATE_LIMITED';
      lastError = `Provider ${provider.provider_code} circuit is open or local RPM ceiling reached.`;
      continue;
    }

    const secret = resolveProviderSecret(provider);
    if (provider.auth_mode !== 'none' && provider.vendor_type !== 'mock_sandbox' && !secret) {
      lastErrorCode = 'MISSING_CREDENTIALS';
      lastError = `Provider ${provider.provider_code} API key missing or failed decryption.`;
      continue;
    }

    const maxRetries = Math.max(0, Math.min(2, Number(request.max_retries ?? aiEmployee?.retry_limit ?? 1)));
    let attempt = 0;
    let res: NormalizedAiResponse | null = null;
    while (attempt <= maxRetries) {
      res = await adapter.execute(provider, model, { ...request, category }, secret, httpTransport);
      if (res.ok || !res.retryable || attempt >= maxRetries) break;
      attempt++;
      if (!httpTransport && res.retry_after_sec && res.retry_after_sec > 0) {
        await new Promise((r) => setTimeout(r, Math.min(2, res!.retry_after_sec!) * 200));
      }
    }

    if (res && res.ok) {
      recordSuccess(provider, model, res.latency_ms);
      const inTok = res.input_tokens > 0 ? res.input_tokens : estIn;
      const outTok = res.output_tokens > 0 ? res.output_tokens : (category === 'embedding' ? 0 : estOut);
      const cachedTok = Math.max(0, Number(res.cached_tokens || 0));
      const mediaUnits = res.media_units > 0 ? res.media_units : estMedia;
      const estCost = estimateCostUsd(model, inTok, outTok, mediaUnits);
      const actualCost = res.actual_cost_usd;
      const hasKnownRate =
        Number(model.input_cost_usd || 0) > 0 ||
        Number(model.output_cost_usd || 0) > 0 ||
        Number(model.unit_cost_usd || 0) > 0 ||
        Boolean(model.pricing_verified);
      let costBasis = res.cost_basis || (actualCost !== null ? 'provider_reported' : hasKnownRate ? 'estimated' : 'unknown');
      if (actualCost === null && !hasKnownRate && costBasis === 'estimated') {
        costBasis = 'unknown';
      }
      const taskUuid = res.task_uuid || crypto.randomUUID();
      const snapshots = ((db.data as any).hacos_provider_cost_snapshots || []) as any[];
      const latestSnap = snapshots
        .filter((s) => s.model_id === model.id)
        .sort((a, b) => Number(b.version_number || 0) - Number(a.version_number || 0))[0] || null;
      const costSnapshotId = latestSnap?.id || null;
      const pricingVersion = latestSnap?.version_number ? Number(latestSnap.version_number) : (model.pricing_version ?? 1);
      const pricingBasis = latestSnap?.pricing_basis || model.pricing_basis || model.pricing_unit || 'per_request';
      const pricingSource = latestSnap?.pricing_source || model.pricing_source || (actualCost !== null ? 'provider_reported' : 'unverified');
      const usageUnitType = isMedia ? 'media_units' : category === 'audio_stt' ? 'seconds' : 'tokens';
      const usageUnits = isMedia ? Math.max(1, mediaUnits) : (inTok + outTok);

      if (!Array.isArray(db.data.hacos_gateway_jobs)) db.data.hacos_gateway_jobs = [];
      db.data.hacos_gateway_jobs.unshift({
        id: `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        request_id: requestId,
        task_uuid: taskUuid,
        provider_id: provider.id,
        provider_code: provider.provider_code,
        vendor_type: provider.vendor_type,
        model_id: model.id,
        model_name: model.display_name,
        ai_employee_id: aiEmpId || null,
        department_code: deptCode,
        category,
        status: res.status === 'processing' ? 'processing' : 'completed',
        retry_count: attempt,
        finish_reason: res.finish_reason,
        input_tokens: inTok,
        output_tokens: outTok,
        media_units: mediaUnits,
        estimated_cost_usd: estCost,
        actual_cost_usd: actualCost,
        cost_basis: costBasis,
        cost_snapshot_id: costSnapshotId,
        pricing_version: pricingVersion,
        pricing_basis: pricingBasis,
        pricing_source: pricingSource,
        usage_units: usageUnits,
        usage_unit_type: usageUnitType,
        latency_ms: res.latency_ms,
        http_status: res.http_status,
        output_text: res.output_text || '',
        media: res.media || [],
        created_at: new Date().toISOString(),
      });
      db.data.hacos_gateway_jobs = db.data.hacos_gateway_jobs.slice(0, 200);

      if (!Array.isArray(db.data.hacos_usage_logs)) db.data.hacos_usage_logs = [];
      db.data.hacos_usage_logs.unshift({
        id: `ulg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        request_id: requestId,
        user_id: request.user_id || null,
        triggered_by_user_id: request.user_id || null,
        ai_employee_id: aiEmpId || null,
        employee_code: aiEmployee?.employee_code || null,
        ai_employee_name: aiEmployee?.display_name || null,
        department_code: deptCode,
        country_code: request.country_code || 'NG',
        provider_id: provider.id,
        provider_code: provider.provider_code,
        provider_name: provider.display_name,
        model_id: model.id,
        provider_model_id: model.provider_model_id,
        model_name: model.display_name,
        capability: category,
        input_tokens: inTok,
        output_tokens: outTok,
        cached_tokens: cachedTok,
        total_tokens: inTok + outTok,
        media_units: mediaUnits,
        estimated_cost_usd: estCost,
        actual_cost_usd: actualCost,
        cost_basis: costBasis,
        cost_snapshot_id: costSnapshotId,
        pricing_version: pricingVersion,
        pricing_basis: pricingBasis,
        pricing_source: pricingSource,
        fallback_used: failoverUsed,
        usage_units: usageUnits,
        usage_unit_type: usageUnitType,
        latency_ms: res.latency_ms,
        http_status: res.http_status,
        status: 'success',
        created_at: new Date().toISOString(),
      });
      db.data.hacos_usage_logs = db.data.hacos_usage_logs.slice(0, 500);
      settleBudgetReservation(reservationId, estCost, actualCost);
      db.saveDatabase();

      return {
        ...res,
        request_id: requestId,
        task_uuid: taskUuid,
        provider_id: provider.id,
        provider_code: provider.provider_code,
        model_id: model.id,
        model_display_name: model.display_name,
        matched_rule_id: plan.matched_rule_id,
        matched_assignment_id: plan.matched_assignment_id,
        matched_source: plan.matched_source,
        input_tokens: inTok,
        output_tokens: outTok,
        cached_tokens: cachedTok,
        media_units: mediaUnits,
        estimated_cost_usd: estCost,
        actual_cost_usd: actualCost,
        cost_basis: costBasis,
        cost_snapshot_id: costSnapshotId,
        pricing_version: pricingVersion,
        pricing_basis: pricingBasis,
        pricing_source: pricingSource,
        usage_units: usageUnits,
        usage_unit_type: usageUnitType,
        retry_count: attempt,
        failover_used: failoverUsed,
      };
    }

    lastErrorCode = res?.error_code || 'PROVIDER_UNAVAILABLE';
    lastError = res?.message || 'Provider execution failed.';
    recordFailure(provider, model, lastErrorCode, lastError, res?.latency_ms || 0);
  }

  releaseBudgetReservation(reservationId, 'released');

  if (!Array.isArray(db.data.hacos_usage_logs)) db.data.hacos_usage_logs = [];
  db.data.hacos_usage_logs.unshift({
    id: `ulg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    request_id: requestId,
    triggered_by_user_id: request.user_id || null,
    ai_employee_id: aiEmpId || null,
    employee_code: aiEmployee?.employee_code || null,
    ai_employee_name: aiEmployee?.display_name || null,
    department_code: deptCode,
    country_code: request.country_code || 'NG',
    provider_id: chain[0].provider.id,
    provider_code: chain[0].provider.provider_code,
    provider_name: chain[0].provider.display_name,
    model_id: chain[0].model.id,
    provider_model_id: chain[0].model.provider_model_id,
    model_name: chain[0].model.display_name,
    capability: category,
    input_tokens: 0,
    output_tokens: 0,
    cached_tokens: 0,
    total_tokens: 0,
    media_units: 0,
    estimated_cost_usd: 0,
    actual_cost_usd: null,
    cost_basis: 'estimated',
    fallback_used: failoverUsed,
    latency_ms: 0,
    http_status: 502,
    status: 'failed',
    error_code: lastErrorCode,
    created_at: new Date().toISOString(),
  });
  db.saveDatabase();

  return {
    ok: false,
    request_id: requestId,
    vendor_type: chain[0].provider.vendor_type,
    category,
    status: 'failed',
    output_text: '',
    tool_calls: [],
    media: [],
    input_tokens: 0,
    output_tokens: 0,
    cached_tokens: 0,
    media_units: 0,
    estimated_cost_usd: 0,
    actual_cost_usd: null,
    cost_basis: 'estimated',
    latency_ms: 0,
    http_status: 422,
    finish_reason: 'error',
    failover_used: failoverUsed,
    error_code: lastErrorCode,
    message: lastError,
  };
}

export async function pollGatewayTask(taskUuid: string, httpTransport?: HttpTransportFn): Promise<NormalizedAiResponse> {
  const jobs = (db.data.hacos_gateway_jobs || []) as any[];
  const job = jobs.find((j) => j.task_uuid === taskUuid);
  if (!job) {
    return {
      ok: false, vendor_type: 'gateway', category: 'video', status: 'failed', output_text: '', tool_calls: [], media: [],
      input_tokens: 0, output_tokens: 0, media_units: 0, actual_cost_usd: null, cost_basis: 'estimated', latency_ms: 0,
      http_status: 404, finish_reason: 'error', error_code: 'TASK_NOT_FOUND', message: 'Gateway task_uuid not found.',
    };
  }
  const provider = (db.data.hacos_providers || []).find((p: AiProviderRecord) => p.id === job.provider_id) as AiProviderRecord | undefined;
  const model = (db.data.hacos_models || []).find((m: AiModelRecord) => m.id === job.model_id) as AiModelRecord | undefined;
  if (!provider || !model) {
    return {
      ok: false, vendor_type: 'gateway', category: 'video', status: 'failed', output_text: '', tool_calls: [], media: [],
      input_tokens: 0, output_tokens: 0, media_units: 0, actual_cost_usd: null, cost_basis: 'estimated', latency_ms: 0,
      http_status: 404, finish_reason: 'error', error_code: 'PROVIDER_NOT_FOUND', message: 'Associated provider or model not found.',
    };
  }

  const adapter = resolveAdapter(provider.vendor_type);
  const res = await adapter.pollTask(provider, model, taskUuid, resolveProviderSecret(provider), httpTransport);
  if (res.ok) {
    const nextStatus = res.status === 'processing' ? 'processing' : 'completed';
    const actualUsd =
      res.actual_cost_usd !== null && res.actual_cost_usd !== undefined
        ? Number(Number(res.actual_cost_usd).toFixed(6))
        : (job.actual_cost_usd ?? null);
    const estUsd = Number(job.estimated_cost_usd || 0);
    const hasKnownRate =
      Number(model.input_cost_usd || 0) > 0 ||
      Number(model.output_cost_usd || 0) > 0 ||
      Number(model.unit_cost_usd || 0) > 0 ||
      Boolean(model.pricing_verified);
    const costBasis: NormalizedAiResponse['cost_basis'] =
      actualUsd !== null
        ? (res.cost_basis || 'provider_reported')
        : hasKnownRate
        ? 'estimated'
        : 'unknown';

    job.status = nextStatus;
    job.actual_cost_usd = actualUsd;
    job.cost_basis = costBasis;
    job.finish_reason = res.finish_reason;
    job.latency_ms = res.latency_ms;
    if (res.media?.length) {
      job.media = res.media;
    }

    if (job.request_id) {
      const logRow = ((db.data.hacos_usage_logs || []) as any[]).find((l) => l.request_id === job.request_id);
      if (logRow) {
        logRow.actual_cost_usd = actualUsd;
        logRow.cost_basis = costBasis;
        logRow.latency_ms = res.latency_ms;
      }
      const resRow = ((db.data.hacos_budget_reservations || []) as any[]).find((r) => r.request_id === job.request_id);
      if (resRow?.id) {
        settleBudgetReservation(resRow.id, estUsd, actualUsd);
      }
    }
    db.saveDatabase();
  } else if (!res.retryable && job.status === 'processing') {
    job.status = 'failed';
    job.error_code = String(res.error_code || 'POLL_FAILED').slice(0, 64);
    job.error_message = String(res.message || 'Async polling failed').slice(0, 250);
    db.saveDatabase();
  }
  return res;
}

