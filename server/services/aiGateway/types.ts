/**
 * @file server/services/aiGateway/types.ts
 * Normalized contracts for HambakTech Phase F Multi-Provider AI Gateway & Runware Adapter.
 */

export type AiCategory =
  | 'text'
  | 'image'
  | 'video'
  | 'audio_tts'
  | 'audio_stt'
  | 'embedding'
  | 'multimodal';

export interface AiProviderRecord {
  id: string;
  provider_code: string;
  display_name: string;
  vendor_type: string;
  base_url: string;
  auth_mode: 'bearer' | 'header_key' | 'query_key' | 'none';
  auth_header_name?: string | null;
  api_key_encrypted?: string | null;
  key_version: number;
  key_fingerprint?: string | null;
  secret_masked?: string | null;
  modalities: string[];
  rpm_limit: number;
  tpm_limit: number;
  timeout_sec: number;
  data_retention_policy: string;
  health_status: 'unknown' | 'healthy' | 'degraded' | 'unhealthy';
  last_health_check_at?: string | null;
  last_health_message?: string | null;
  status: 'active' | 'paused' | 'disabled';
  created_at: string;
  updated_at: string;
}

export interface AiModelRecord {
  id: string;
  provider_id: string;
  provider_model_id: string;
  display_name: string;
  category: AiCategory;
  capabilities: string[];
  input_modalities?: string[];
  output_modalities?: string[];
  context_window_tokens: number;
  max_input_tokens: number;
  max_output_tokens: number;
  supports_tool_calling: boolean;
  supports_structured_output: boolean;
  pricing_unit: string;
  input_cost_usd: number;
  output_cost_usd: number;
  unit_cost_usd: number;
  rpm_limit?: number | null;
  tpm_limit?: number | null;
  daily_request_limit?: number | null;
  monthly_request_limit?: number | null;
  pricing_notes?: string | null;
  pricing_verified?: boolean;
  pricing_basis?: string | null;
  pricing_source?: string | null;
  pricing_version?: number | null;
  pricing_effective_date?: string | null;
  cost_currency?: string | null;
  description?: string | null;
  capabilities_verified?: boolean;
  capabilities_verified_at?: string | null;
  capabilities_verified_by?: string | null;
  capability_source?: string | null;
  model_schema?: Record<string, any> | null;
  supported_parameters?: string[] | null;
  last_synced_at?: string | null;
  provider_sync_source?: string | null;
  discovery_metadata?: Record<string, any> | null;
  is_default_for_category: boolean;
  availability_status: 'available' | 'degraded' | 'unavailable' | 'deprecated';
  health_status?: 'unknown' | 'healthy' | 'degraded' | 'unhealthy';
  last_health_check_at?: string | null;
  last_health_message?: string | null;
  consecutive_failures?: number;
  avg_latency_ms?: number;
  total_requests?: number;
  total_failures?: number;
  status: 'active' | 'paused' | 'disabled';
  created_at: string;
  updated_at: string;
}

export interface AiRoutingRuleRecord {
  id: string;
  rule_code: string;
  name: string;
  priority: number;
  country_code: string;
  department_code: string;
  ai_employee_id?: string | null;
  task_type: string;
  task_category: AiCategory | '*';
  routing_strategy: 'priority_order' | 'lowest_cost' | 'lowest_latency' | 'capability_match';
  primary_model_id?: string | null;
  fallback_model_ids: string[];
  required_capabilities: string[];
  required_input_modalities: string[];
  required_output_modalities: string[];
  require_tool_calling: boolean;
  require_structured_output: boolean;
  max_tokens_cap: number;
  temperature_cap: number;
  status: 'active' | 'paused' | 'disabled';
  created_at: string;
  updated_at: string;
}

export interface BudgetRecord {
  id: string;
  budget_code: string;
  scope_type: 'global' | 'department' | 'ai_employee' | 'provider' | 'model';
  scope_id: string;
  period_type: 'daily' | 'monthly';
  period_key: string;
  currency_code: string;
  limit_usd: number;
  spent_estimated_usd: number;
  spent_actual_usd: number;
  reserved_usd?: number;
  warning_threshold_pct: number;
  hard_stop_enabled: boolean;
  status: 'active' | 'paused' | 'locked' | 'archived';
  last_warning_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BudgetAlertRecord {
  id: string;
  budget_id?: string | null;
  budget_code?: string | null;
  scope_type: string;
  scope_id: string;
  ai_employee_id?: string | null;
  department_code?: string | null;
  alert_type: 'warning_threshold' | 'hard_stop_blocked' | 'employee_limit_exceeded' | 'request_limit_exceeded';
  utilization_pct: number;
  limit_usd: number;
  spent_usd: number;
  message: string;
  status: 'unread' | 'acknowledged';
  acknowledged_by_user_id?: string | null;
  acknowledged_at?: string | null;
  created_at: string;
}

export interface RoutingSimulationResult {
  selected_model: (AiModelRecord & { provider_code?: string; provider_name?: string }) | null;
  fallback_chain: Array<AiModelRecord & { provider_code?: string; provider_name?: string }>;
  matched_rule_id: string | null;
  matched_rule_code: string | null;
  matched_assignment_id?: string | null;
  matched_source: 'explicit_model' | 'routing_rule' | 'staff_assignment' | 'ai_employee_assignment' | 'department_policy' | 'category_default' | 'none';
  routing_strategy: string;
  skipped_candidates: Array<{ model_id: string; display_name: string; reason: string }>;
}

export interface AiGatewayRequest {
  category: AiCategory;
  task_type?: string;
  department_code?: string;
  country_code?: string;
  user_id?: string;
  role_slug?: string;
  ai_employee_id?: string;
  model_id?: string;
  required_capabilities?: string[];
  required_input_modalities?: string[];
  required_output_modalities?: string[];
  require_tool_calling?: boolean;
  require_structured_output?: boolean;
  prompt?: string;
  system_prompt?: string;
  messages?: Array<{ role: 'system' | 'user' | 'assistant' | 'tool'; content: string }>;
  tools?: Array<Record<string, any>>;
  response_format?: Record<string, any>;
  max_tokens?: number;
  temperature?: number;
  width?: number;
  height?: number;
  steps?: number;
  cfg_scale?: number;
  seed?: number;
  number_results?: number;
  output_format?: 'JPG' | 'PNG' | 'WEBP';
  output_type?: 'URL' | 'base64Data' | 'dataURI';
  negative_prompt?: string;
  duration?: number;
  delivery_method?: 'sync' | 'async';
  voice?: string;
  speed?: number;
  timeout_sec?: number;
  max_retries?: number;
  simulate_error?: string;
  idempotency_key?: string;
}

export interface NormalizedMediaItem {
  kind: 'image' | 'video' | 'audio';
  uuid?: string | null;
  url?: string | null;
  base64_data?: string | null;
  data_uri?: string | null;
  url_ephemeral_ttl_warning?: boolean;
}

export interface NormalizedAiResponse {
  ok: boolean;
  request_id?: string;
  provider_id?: string;
  provider_code?: string;
  vendor_type: string;
  model_id?: string;
  model_display_name?: string;
  category: AiCategory;
  status: 'completed' | 'processing' | 'failed';
  progress?: number;
  task_uuid?: string | null;
  matched_rule_id?: string | null;
  matched_assignment_id?: string | null;
  matched_source?: string;
  skipped_candidates?: Array<{ model_id: string; display_name: string; reason: string }>;
  output_text: string;
  tool_calls: Array<Record<string, any>>;
  media: NormalizedMediaItem[];
  embeddings?: any;
  input_tokens: number;
  output_tokens: number;
  cached_tokens?: number;
  media_units: number;
  estimated_cost_usd?: number;
  actual_cost_usd: number | null;
  cost_basis: 'estimated' | 'provider_reported' | 'reconciled' | 'unknown';
  cost_snapshot_id?: string | null;
  pricing_version?: number | null;
  pricing_basis?: string | null;
  pricing_source?: string | null;
  usage_units?: number;
  usage_unit_type?: string | null;
  latency_ms: number;
  http_status: number;
  finish_reason: string;
  retry_count?: number;
  failover_used?: boolean;
  idempotent_replay?: boolean;
  error_code?: string;
  message?: string;
  retryable?: boolean;
  retry_after_sec?: number;
}

export interface AdapterCapabilityMatrix {
  vendor_type: string;
  display_name: string;
  official_endpoint?: string;
  supported_categories: AiCategory[];
  unsupported_categories: AiCategory[];
  supports_tool_calling: boolean;
  supports_structured_output: boolean;
  supports_async_polling: boolean;
  supports_provider_cost_reporting: boolean;
  auth_modes: string[];
  url_retention_note?: string;
}

export interface HttpTransportResult {
  ok: boolean;
  http_status: number;
  headers: Record<string, string>;
  body: string;
  error?: string;
  ssrf_blocked?: boolean;
  latency_ms: number;
}

export type HttpTransportFn = (
  method: string,
  url: string,
  headers: Record<string, string>,
  body: string | null,
  timeoutSec: number
) => Promise<HttpTransportResult>;

export interface AiProviderAdapter {
  readonly vendorType: string;
  getCapabilityMatrix(): AdapterCapabilityMatrix;
  validateRequest(model: AiModelRecord, request: AiGatewayRequest): { code: string; message: string } | null;
  execute(
    provider: AiProviderRecord,
    model: AiModelRecord,
    request: AiGatewayRequest,
    apiKey: string | null,
    httpTransport?: HttpTransportFn
  ): Promise<NormalizedAiResponse>;
  pollTask(
    provider: AiProviderRecord,
    model: AiModelRecord,
    taskUuid: string,
    apiKey: string | null,
    httpTransport?: HttpTransportFn
  ): Promise<NormalizedAiResponse>;
  healthCheck(
    provider: AiProviderRecord,
    apiKey: string | null,
    httpTransport?: HttpTransportFn
  ): Promise<{ health_status: 'healthy' | 'degraded' | 'unhealthy'; http_status: number; latency_ms: number; message: string }>;
}
