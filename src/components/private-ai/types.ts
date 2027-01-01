/**
 * @file src/components/private-ai/types.ts
 * Shared TypeScript types for HAMBAK Private AI & LLM Development Studio.
 */

export type StudioViewSection =
  | 'chat'
  | 'coding'
  | 'explorer'
  | 'editor'
  | 'file_analysis'
  | 'database'
  | 'api_dev'
  | 'debugging'
  | 'terminal'
  | 'models'
  | 'devices'
  | 'knowledge'
  | 'logs'
  | 'settings'
  | 'env_deploy'
  | 'hacos_bridge';

export type StudioModelStatus =
  | 'uploaded'
  | 'integrity_checked'
  | 'metadata_inspected'
  | 'compatibility_checked'
  | 'ready_to_configure'
  | 'loaded'
  | 'running'
  | 'stopped'
  | 'error';

export interface StudioHostingInfo {
  mode: string;
  php_version: string;
  upload_max_filesize: string;
  post_max_size: string;
  max_execution_time: number;
  max_input_time?: number;
  recommended_chunk_mb?: number;
  disk_free_bytes?: number | null;
  memory_limit: string;
  private_storage: {
    path: string;
    outside_webroot: boolean;
    writable: boolean;
  };
  used_storage_bytes: number;
  quota_bytes: number;
  accepted_formats: string[];
  accepted_extensions: string[];
  note: string;
}

export interface StudioSettings {
  private_local_models_only: boolean;
  storage_quota_mb: number; // 0 = unlimited (bounded only by real disk space)
  chunk_size_mb: number;
  retention_days_conversations: number;
  retention_days_uploads: number;
  allow_mock_test_adapter: boolean;
  hacos_bridge_enabled?: boolean;
  hacos_bridge_require_approval?: boolean;
  hacos_browser_bridge_enabled?: boolean;
  default_deploy_target?: string;
}

export interface ModelCompatibilityBadge {
  tier: 'cpu_recommended' | 'cpu_moderate' | 'gpu_cuda_required' | 'vision_projector' | 'unsupported_file';
  label: string;
  warning: string | null;
  recommended_ram_mb: number;
}

export interface ModelNodeLocation {
  node_id: string;
  node_name: string;
  node_status: string;
  filename: string;
  size_mb: number | null;
  is_loaded: boolean;
  is_local_detected: boolean;
}

export interface ModelIntegrityReport {
  ok: boolean;
  file_exists: boolean;
  storage_path?: string;
  outside_webroot?: boolean;
  actual_size_bytes: number;
  expected_size_bytes: number;
  size_matches: boolean;
  actual_sha256?: string;
  expected_sha256?: string | null;
  checksum_matches: boolean | null;
  is_gguf?: boolean;
  magic_valid: boolean;
  verified_at: string;
  message: string;
}

export interface UnregisteredNodeModel {
  node_id: string;
  node_name: string;
  node_status: string;
  filename: string;
  size_mb: number | null;
  architecture?: string | null;
  quantization?: string | null;
  is_mmproj: boolean;
  standalone_llm: boolean;
}

export interface ModelStorageAudit {
  storage_root: string;
  outside_webroot: boolean;
  writable: boolean;
  disk_free_bytes: number | null;
  disk_total_bytes: number | null;
  total_registered_models: number;
  files_present_count: number;
  files_missing_count: number;
  total_db_bytes: number;
  total_disk_bytes: number;
  orphan_files: Array<{ filename: string; size_bytes: number; modified_at: string }>;
  failed_download_jobs: DownloadJob[];
  node_detected_models: UnregisteredNodeModel[];
  models: StudioModel[];
  checked_at_utc: string;
}

export interface StudioModel {
  id: string;
  name: string;
  alias?: string | null;
  publisher?: string | null;
  architecture?: string | null;
  parameter_count?: string | null;
  format: string;
  quantization?: string | null;
  context_length?: number | null;
  licence?: string | null;
  checksum_sha256: string;
  storage_key: string;
  size_bytes: number;
  file_count: number;
  upload_owner_id?: string | null;
  status: StudioModelStatus;
  validation_notes?: string | null;
  created_at: string;
  updated_at: string;
  // Enriched Model Library & storage verification fields
  file_exists?: boolean;
  actual_size_bytes?: number;
  size_matches?: boolean;
  download_ready?: boolean;
  storage_root?: string;
  storage_path?: string | null;
  outside_webroot?: boolean;
  original_filename?: string;
  model_role?: 'text_llm' | 'vision_projector' | 'probe_or_config';
  is_standalone_llm?: boolean;
  compatibility?: ModelCompatibilityBadge;
  gguf_inspection?: Record<string, unknown> | null;
  integrity_check?: ModelIntegrityReport | null;
  download_job?: {
    id?: string | null;
    status?: string | null;
    percent?: number | null;
    downloaded_bytes?: number | null;
    total_bytes?: number | null;
    updated_at?: string | null;
  } | null;
  in_use?: boolean;
  in_use_reasons?: string[];
  node_locations?: ModelNodeLocation[];
  windows_node_dir?: string;
  node_download_endpoint?: string;
}

export interface StudioNode {
  id: string;
  name: string;
  mode: 'shared_hosting_management' | 'local_runtime' | 'vps_cpu' | 'gpu';
  endpoint_url: string | null;
  credential_hint: string | null;
  has_outbound_bearer?: boolean | number;
  runtime_type: 'llama_cpp' | 'llama_cpp_pull' | 'ollama' | 'vllm' | 'browser_webllm' | 'mock_test';
  runtime_version: string | null;
  hardware_json?: string | Record<string, unknown> | null;
  loaded_models_json?: string | Array<{ id?: string }> | null;
  queue_depth?: number;
  is_external_api: boolean;
  status: 'online' | 'offline' | 'degraded' | 'revoked';
  last_heartbeat_at: string | null;
  revoked_at: string | null;
  created_at: string;
  // Enriched unified device telemetry (optional for backward compatibility)
  device_class?: DeviceClass;
  device_label?: string;
  is_always_on?: boolean;
  freshly_online?: boolean;
  heartbeat_age_sec?: number | null;
  ram_total_gb?: number | null;
  ram_free_gb?: number | null;
  disk_free_gb?: number | null;
  storage_total_gb?: number | null;
  gpu_name?: string | null;
  cpu_cores?: number | null;
  cpu_load_pct?: number | null;
  workload_label?: string;
  accepts_tasks?: boolean;
  accepts_tasks_reason?: string;
  loaded_models?: string[];
  heartbeat_online?: boolean;
  credential_authenticated?: boolean | null;
  job_claim_authenticated?: boolean | null;
  runtime_ready?: boolean;
  model_loaded?: boolean;
  auth_failure_active?: boolean;
  last_claim_ok_at?: string | null;
  last_auth_error?: string | null;
  last_auth_failure_at?: string | null;
}

export interface StudioRuntimeHealth {
  status: string;
  mode: string;
  runtime_type: string;
  runtime_version?: string | null;
  node_name?: string;
  message: string;
  checked_at_utc: string;
}

export interface StudioMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  model_name?: string | null;
  runtime_mode?: string | null;
  is_mock: boolean;
  token_count: number;
  latency_ms: number;
  status: 'completed' | 'stopped' | 'unavailable' | 'error';
  created_at: string;
}

export interface StudioConversationSummary {
  id: string;
  title: string;
  mode: string;
  model_id: string | null;
  system_prompt?: string | null;
  message_count?: number;
  created_at: string;
  updated_at: string;
}

export interface StudioFileEntry {
  name: string;
  path: string;
  type: 'directory' | 'file';
  size_bytes?: number | null;
}

export interface StudioToolRun {
  id: string;
  conversation_id: string | null;
  tool_name: string;
  arguments_redacted: Record<string, unknown>;
  result_summary: string;
  diff_payload?: string | null;
  approval_status: 'not_required' | 'pending_approval' | 'approved' | 'rejected' | 'executed';
  actor_user_id: string;
  approved_by_user_id?: string | null;
  approved_at?: string | null;
  created_at: string;
}

export interface StudioKnowledgeSource {
  id: string;
  source_type: 'doc' | 'backend_php' | 'frontend_ts' | 'db_schema' | 'api_spec';
  source_key: string;
  title: string;
  version_hash: string;
  chunk_count: number;
  approval_status: 'pending' | 'approved' | 'rejected';
  indexed_at: string | null;
  updated_at: string;
}

export interface StudioAuditLog {
  id: string;
  actor_user_id: string;
  action: string;
  target_type: string;
  target_id: string;
  details?: Record<string, unknown>;
  created_at: string;
}

export interface StudioUploadSession {
  id: string;
  target_name: string;
  model_name: string;
  format: string;
  expected_size_bytes: number;
  uploaded_bytes: number;
  chunk_size_bytes: number;
  chunk_count: number;
  received_chunks: number[];
  expected_sha256: string | null;
  storage_key: string;
  status: string;
  created_at: string;
}

export interface StudioOverviewResponse {
  success: boolean;
  hosting: StudioHostingInfo;
  hardware?: HostHardwareProbe;
  scaling_matrix?: ScalingTierSpec[];
  settings: StudioSettings;
  models: StudioModel[];
  nodes: StudioNode[];
  online_nodes: number;
  conversations_count: number;
  pending_tool_approvals: number;
}

export interface CompatibilityReport {
  compatibility_status: 'compatible' | 'incompatible' | 'inspection_required' | 'no_node_connected';
  reason: string;
  estimated_ram_mb: number;
}

export interface EnvKeyEntry {
  key: string;
  category: string;
  configured: boolean;
  source: string;
}

export interface DeployReadiness {
  cpanel_api_configured: boolean;
  ftp_configured: boolean;
  sftp_configured: boolean;
  any_method_ready: boolean;
  missing_keys: string[];
  secret_values_exposed: boolean;
}

export interface StagedWorkspaceFile {
  path: string;
  size_bytes: number;
  updated_at: string;
}

export interface HacosBridgeStatus {
  success: boolean;
  enabled: boolean;
  require_approval: boolean;
  browser_bridge_enabled?: boolean;
  online_nodes: StudioNode[];
  requests: StudioToolRun[];
}

export interface HubModelSummary {
  id: string;
  downloads: number;
  likes: number;
  private: boolean;
  gated: boolean;
  last_modified: string | null;
}

export interface HubModelFile {
  path: string;
  size_bytes: number;
  download_url: string;
}

export interface DownloadJob {
  id: string;
  model_name: string;
  source_url: string;
  target_filename: string;
  format: string;
  storage_key: string;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  speed_mbps: number;
  status: 'queued' | 'downloading' | 'verifying' | 'completed' | 'cancelled' | 'failed';
  error_message: string | null;
  model_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  source: 'local' | 'camera' | 'image' | 'video' | 'github' | 'drive';
  preview_url?: string;
  text_excerpt?: string;
}

export interface ScalingTierSpec {
  tier: string;
  params_b: number;
  label: string;
  is_next_target: boolean;
  q4_weights_gb: number;
  ram_required_gb: number;
  vram_required_gb: number;
  fp16_vram_gb: number;
  recommended_hardware: string;
  multi_user_profile: string;
  preferred_runtime: string;
}

export interface HostHardwareProbe {
  environment_type: 'shared_cpanel_hosting' | 'dedicated_or_vps' | 'preview_container';
  php_version?: string;
  php_memory_limit?: string;
  php_memory_limit_mb?: number | null;
  max_execution_time_sec?: number;
  shell_exec_allowed: boolean;
  ffi_loaded: boolean;
  can_execute_gguf_directly_in_php: boolean;
  cpu_model: string | null;
  cpu_cores_visible: number | null;
  host_ram_total_mb: number | null;
  host_ram_available_mb: number | null;
  host_ram_note: string;
  gpu_detected: boolean;
  gpu_name: string | null;
  gpu_vram_total_mb: number;
  gpu_vram_free_mb: number;
  disk_free_gb: number | null;
  installed_runtimes: {
    llama_cpp: boolean;
    ollama: boolean;
    vllm: boolean;
  };
  any_local_runtime_installed: boolean;
  studio_management_operational: boolean;
  probed_at: string;
}

export interface HardwareCompatibilityReport {
  model_name: string;
  parameter_count: string;
  parameter_billions: number;
  quantization: string;
  context_length: number;
  weights_mb: number;
  kv_cache_mb: number;
  required_ram_mb: number;
  required_ram_gb: number;
  required_vram_mb: number;
  required_vram_gb: number;
  available_ram_mb: number;
  available_ram_gb: number;
  available_vram_mb: number;
  available_vram_gb: number;
  available_source: string;
  installed_runtime: string;
  runtime_compatible: boolean;
  can_load_and_run: boolean;
  can_handle_multiple_users: boolean;
  multi_user_verdict: 'multi_user_ready' | 'single_user_only' | 'not_runnable';
  estimated_concurrent_users: number;
  lifecycle_state: 'stored' | 'validated' | 'loaded' | 'running';
  recommended_tier: string;
  next_practical_target: string;
  explanation: string;
  host: HostHardwareProbe;
  connected_node: {
    id: string | null;
    name: string | null;
    runtime_type: string | null;
    status: string | null;
  } | null;
  scaling_matrix: ScalingTierSpec[];
}

export type BrowserModelLifecycleState =
  | 'stored'
  | 'validated'
  | 'prepared'
  | 'downloading_to_device'
  | 'loaded_locally'
  | 'running'
  | 'unloaded'
  | 'failed';

export interface BrowserRuntimeCatalogEntry {
  model_id: string;
  display_name: string;
  family: string;
  parameter_count: string;
  quantization: string;
  prepared_format: string;
  approx_download_mb: number;
  vram_required_mb: number;
  recommended_ram_gb: number;
  low_resource_required: boolean;
  required_features: string[];
  purpose: string;
  is_coding_focused: boolean;
  recommended_for: string;
}

export interface BrowserDeviceCapabilities {
  checked_at: string;
  device_label: string;
  browser_name: string;
  browser_version: string;
  is_mobile: boolean;
  webgpu_supported: boolean;
  webgpu_adapter_available: boolean;
  has_shader_f16: boolean;
  max_buffer_size_mb: number | null;
  max_storage_buffer_binding_mb: number | null;
  adapter_vendor: string | null;
  adapter_architecture: string | null;
  adapter_device: string | null;
  adapter_description: string | null;
  webassembly_supported: boolean;
  worker_supported: boolean;
  cross_origin_isolated: boolean;
  cache_storage_supported: boolean;
  device_memory_gb: number | null;
  device_memory_note: string;
  cpu_cores: number | null;
  storage_quota_mb: number | null;
  storage_usage_mb: number | null;
  storage_free_mb: number | null;
  model_id: string | null;
  model_fits_memory: boolean | null;
  model_fits_storage: boolean | null;
  model_features_met: boolean | null;
  verdict:
    | 'compatible'
    | 'tight_memory'
    | 'unsupported_no_webgpu'
    | 'unsupported_browser'
    | 'unsupported_features'
    | 'insufficient_storage';
  verdict_reason: string;
  warnings: string[];
}

export interface BrowserModelPrepReport {
  model_id: string;
  model_name: string;
  original_format: string;
  prepared_format: string;
  browser_ready: boolean;
  preparation_status: 'prepared' | 'requires_mlc_conversion' | 'unsupported_format';
  download_size_mb: number;
  required_vram_mb: number;
  recommended_device_ram_gb: number;
  lifecycle_state: BrowserModelLifecycleState;
  summary: string;
  technical_reason: string;
  conversion_commands: string[];
  suggested_prebuilt_model_id: string | null;
  checked_at: string;
}

export interface BrowserRuntimeMetrics {
  last_load_ms: number | null;
  last_ttft_ms: number | null;
  last_latency_ms: number | null;
  last_prompt_tokens: number;
  last_completion_tokens: number;
  last_tokens_per_sec: number | null;
  js_heap_used_mb: number | null;
  js_heap_limit_mb: number | null;
  estimated_vram_mb: number | null;
  runtime_stats_text: string | null;
  total_local_turns: number;
}

export interface HacosLocalTask {
  id: string;
  department: string;
  prompt: string;
  approval_status: string;
  created_at: string;
}

export interface StudioKnowledgeHit {
  citation: string;
  chunk_id: string;
  source_id: string;
  source_key: string;
  source_type: string;
  title: string;
  heading: string;
  chunk_index: number;
  snippet: string;
  score: number;
}

export interface StudioInferenceJob {
  id: string;
  request_source: string;
  conversation_id?: string | null;
  assistant_message_id?: string | null;
  node_id?: string | null;
  model_id?: string | null;
  model_name?: string | null;
  runtime_type: string;
  status: 'queued' | 'claimed' | 'generating' | 'completed' | 'failed' | 'cancelled' | 'expired';
  streamed_content?: string | null;
  result_content?: string | null;
  citations?: StudioKnowledgeHit[];
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  tokens_per_sec?: number | null;
  latency_ms: number;
  error_message?: string | null;
  cancel_requested?: number | boolean;
  created_at: string;
  completed_at?: string | null;
}

export interface StudioUsageLogsResponse {
  success: boolean;
  summary: {
    downloaded_models: number;
    compatible_llm_models: number;
    projector_only_models: number;
    online_nodes: number;
    offline_nodes: number;
    revoked_nodes: number;
    jobs_completed: number;
    jobs_failed: number;
    jobs_cancelled: number;
    jobs_active: number;
  };
  jobs: StudioInferenceJob[];
  models: StudioModel[];
  nodes: StudioNode[];
  audit_logs: StudioAuditLog[];
}

export type DeviceClass =
  | 'always_on_server'
  | 'laptop_hp'
  | 'laptop_toshiba'
  | 'desktop_or_laptop'
  | 'android_local'
  | 'ios_local'
  | 'browser_local'
  | 'mock_test';

export interface UnifiedDeviceModel {
  filename: string;
  size_mb: number | null;
  architecture?: string | null;
  quantization?: string | null;
  context_length?: number | null;
  is_mmproj?: boolean;
  standalone_llm?: boolean;
  lifecycle_state?: string | null;
  sha256_verified?: boolean | null;
  sha256?: string | null;
  inference_verified?: boolean | null;
  error_message?: string | null;
  fit?: Record<string, unknown> | null;
}

export interface UnifiedDevice {
  id: string;
  name: string;
  mode: string;
  runtime_type: string;
  runtime_version: string | null;
  status: 'online' | 'offline' | 'revoked';
  raw_status: string;
  is_external_api: boolean;
  credential_hint: string | null;
  has_outbound_bearer: boolean;
  endpoint_url: string | null;
  last_heartbeat_at: string | null;
  heartbeat_age_sec: number | null;
  freshly_online: boolean;
  device_class: DeviceClass;
  device_label: string;
  is_always_on: boolean;
  os_platform: string | null;
  cpu_cores: number | null;
  cpu_features: string[];
  cpu_arch?: string | null;
  cpu_load_pct: number | null;
  ram_total_gb: number | null;
  ram_free_gb: number | null;
  disk_free_gb: number | null;
  storage_total_gb: number | null;
  swap_total_gb?: number | null;
  abi?: string | null;
  device_model?: string | null;
  soc_model?: string | null;
  android_version?: string | null;
  sdk_int?: number | null;
  form_factor?: string | null;
  battery_pct?: number | null;
  charging?: boolean | null;
  thermal_c?: number | null;
  thermal_status?: string | null;
  paused_reason?: string | null;
  runtime_phase?: string | null;
  llama_running?: boolean | null;
  standby_ready?: boolean | null;
  active_model?: string | null;
  last_error?: string | null;
  last_exit_code?: number | null;
  last_exit_reason?: string | null;
  last_stderr_tail?: string | null;
  restart_count?: number | null;
  auto_restart_allowed?: boolean | null;
  user_stopped?: boolean | null;
  cpu_backends_installed?: string[];
  cpu_backends_dir?: string | null;
  backends_colocated_with_exe?: boolean | null;
  backend_load_ok?: boolean | null;
  loaded_backend_name?: string | null;
  backend_error?: string | null;
  backend_warning?: string | null;
  gguf_inference_verified?: boolean | null;
  compatibility_status?: string | null;
  build_profile?: string | { label?: string; march_flag?: string; profile_id?: string; supported?: boolean } | null;
  inference_engine?: string | null;
  recommended_tier?: string | null;
  recommended_models?: string | null;
  last_tok_per_sec?: number | null;
  wake_lock_active?: boolean | null;
  gpu_name: string | null;
  gpu_vram_total_gb: number | null;
  gpu_vram_free_gb: number | null;
  queue_depth: number;
  max_concurrent: number;
  workload_label: string;
  loaded_models: string[];
  available_models: UnifiedDeviceModel[];
  accepts_tasks: boolean;
  accepts_tasks_reason: string;
  heartbeat_online?: boolean;
  credential_authenticated?: boolean | null;
  job_claim_authenticated?: boolean | null;
  runtime_ready?: boolean;
  model_loaded?: boolean;
  auth_failure_active?: boolean;
  last_claim_ok_at?: string | null;
  last_auth_error?: string | null;
  last_auth_failure_at?: string | null;
  created_at: string | null;
}

export interface InfrastructureCostTier {
  tier: string;
  specs: string;
  models: string;
  est_monthly_usd: string;
}

export interface InfrastructureStatus {
  cpanel_control_plane: string;
  always_on_registered_count: number;
  always_on_online_count: number;
  always_on_ready: boolean;
  laptops_online_count: number;
  android_online_count: number;
  ready_runtimes_count: number;
  laptop_independent: boolean;
  recommendation: string;
  cost_tiers: InfrastructureCostTier[];
}

export interface RuntimeBinaryArtifact {
  id: string;
  version: string;
  platform: string;
  abi: string;
  cpu_arch?: string;
  required_features: string[];
  march_flag?: string;
  priority?: number;
  min_sdk?: number;
  status: string;
  universal?: boolean;
  inference_verified?: boolean;
  filename: string;
  download_url?: string;
  static_url?: string;
  size_bytes: number;
  sha256: string;
  shared_libs_bundled?: boolean;
  file_exists_on_disk?: boolean;
  available?: boolean;
  source_evidence?: string;
}

export interface RuntimeBinaryManifest {
  schema_version: number;
  kit_version: string;
  updated_at?: string;
  min_android_sdk?: number;
  recommended_android_sdk?: number;
  min_physical_ram_gb?: number;
  min_free_storage_gb?: number;
  manifest_exists?: boolean;
  artifacts: RuntimeBinaryArtifact[];
}

export interface AndroidRuntimeAssessment {
  windows_kit_supported_on_android: boolean;
  android_kit_available?: boolean;
  android_kit_version?: string;
  android_kit_endpoint?: string;
  runtime_binaries_endpoint?: string;
  recommended_mobile_mode: string;
  optional_local_options: string[];
  ram_sizing_note?: string;
  storage_note: string;
}

export interface IosRuntimeAssessment {
  android_kit_supported_on_ios: boolean;
  safari_webllm_available: boolean;
  native_ios_project_path: string;
  recommended_ios_mode: string;
  signing_note: string;
}

export interface DevicesOverviewResponse {
  success: boolean;
  devices: UnifiedDevice[];
  infrastructure: InfrastructureStatus;
  recommended_node: UnifiedDevice | null;
  routing_summary: string;
  recent_jobs: StudioInferenceJob[];
  android_runtime_assessment: AndroidRuntimeAssessment;
  ios_runtime_assessment?: IosRuntimeAssessment;
  runtime_binaries?: RuntimeBinaryManifest;
  checked_at_utc: string;
}

export interface RoutingInfo {
  device_class: DeviceClass | null;
  device_label?: string | null;
  fallback_used: boolean;
  fallback_reason: string | null;
  requested_node_status?: string | null;
  explanation: string;
  alternatives?: UnifiedDevice[];
}

export interface RuntimeRoutePreview {
  success: boolean;
  selected_device: UnifiedDevice | null;
  fallback_used: boolean;
  fallback_reason: string | null;
  requested_node_status: string | null;
  explanation: string;
  alternatives: UnifiedDevice[];
}

