/**
 * @file types.ts
 * HambakTech Enterprise TypeScript interfaces.
 */

export type UserRole =
  | 'customer'
  | 'student'
  | 'agent'
  | 'instructor'
  | 'support'
  | 'staff'
  | 'manager'
  | 'admin'
  | 'superadmin';

export type DashboardKey =
  | 'customer'
  | 'student'
  | 'agent'
  | 'instructor'
  | 'support'
  | 'staff'
  | 'manager'
  | 'admin';

export interface User {
  id: string;
  email: string;
  full_name: string;
  phone_number: string;
  role: UserRole;
  assigned_dashboard?: DashboardKey;
  dashboard_config?: RoleDashboardConfig;
  service_visibility?: {
    is_superadmin: boolean;
    disabled_domains: string[];
    disabled_categories: string[];
    disabled_services: string[];
    disabled_options: Array<{ service_domain: string; service_key: string | null; option_key: string }>;
    active_rules_count: number;
  };
  wallet_balance: number;
  kyc_status: 'unverified' | 'pending' | 'verified' | 'rejected';
  bvn?: string;
  nin?: string;
  tier: 1 | 2 | 3;
  referral_code: string;
  created_at: string;
  updated_at: string;
  status: 'active' | 'suspended';
  avatar_url?: string;
  has_transaction_pin?: boolean;
  requires_pin_setup?: boolean;
  pin_length?: number;
  email_verified?: boolean;
  email_verification_required?: boolean;
  email_verified_at?: string | null;
  must_change_password?: boolean;
  password_reset_required_at?: string | null;
  password_last_changed_at?: string | null;
  last_login_at?: string | null;
  address?: string;
  residential_address?: string;
  state?: string;
  lga?: string;
  bio?: string;
  kyc_documents?: Array<{
    id: string;
    id_type: string;
    id_number: string;
    doc_url?: string;
    submitted_at: string;
    status: 'pending' | 'verified' | 'rejected';
    review_notes?: string;
  }>;
  notification_preferences?: {
    email_notifications?: boolean;
    email_alerts: boolean;
    sms_alerts: boolean;
    transaction_receipts: boolean;
    security_warnings: boolean;
    push_enabled?: boolean;
    sound_enabled?: boolean;
    announcement_alerts?: boolean;
    promotional_alerts?: boolean;
    academy_alerts?: boolean;
  };
  security_settings?: {
    two_factor_enabled: boolean;
    login_alerts: boolean;
  };
  permissions?: string[];
  dob?: string;
  date_of_birth?: string;
  kyc_level?: 0 | 1 | 2 | 3;
  is_new?: boolean;
  tx_count?: number;
  orders_count?: number;
  verifications_count?: number;
  mfa_enabled?: boolean;
  mfa_method?: string;
  pin_is_locked?: boolean;
  pin_failed_attempts?: number;
  pin_locked_until?: string | null;
  referred_by_user_id?: string | null;
  referral_source?: string | null;
  referral_campaign_code?: string | null;
  virtual_account?: {
    status: 'unassigned' | 'pending_kyc' | 'pending' | 'active' | 'suspended';
    assignment_status?: 'not_requested' | 'pending' | 'assigned' | 'failed' | 'deactivated';
    account_number?: string;
    account_name?: string;
    bank_name?: string;
    bank_code?: string;
    bank_slug?: string;
    provider?: string;
    assigned_at?: string;
  };
}

export interface KycSubmission {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  target_level: 1 | 2 | 3;
  status: 'pending' | 'approved' | 'rejected' | 'info_requested';
  verification_method: 'automated' | 'manual' | 'hybrid';
  verification_reference?: string;
  full_legal_name: string;
  date_of_birth: string;
  phone_number: string;
  email: string;
  residential_address: string;
  state: string;
  lga: string;
  nin?: string;
  bvn?: string;
  id_type: 'nin_slip' | 'drivers_license' | 'voters_card' | 'international_passport';
  id_number: string;
  id_document_url?: string;
  selfie_url?: string;
  proof_of_address_url?: string;
  consent_obtained: boolean;
  consent_timestamp: string;
  submitted_at: string;
  reviewed_at?: string;
  reviewer_id?: string;
  reviewer_email?: string;
  reviewer_name?: string;
  review_notes?: string;
  rejection_reason?: string;
  additional_info_requested?: string;
  automated_verification_result?: {
    verified: boolean;
    provider: string;
    provider_label?: string;
    id_type_checked?: string;
    reference: string;
    name_matched: boolean;
    dob_checked?: boolean;
    dob_matched?: boolean | null;
    reason_code?: string;
    registry_name?: string;
    error_type?: string;
    timestamp: string;
  };
  review_history?: Array<{
    id: string;
    action: 'submitted' | 'approved' | 'rejected' | 'info_requested' | 'resubmitted';
    reviewer: string;
    notes: string;
    timestamp: string;
  }>;
}

export interface ServiceSecurityRule {
  service_key: string;
  service_name: string;
  category: 'telecom' | 'identity' | 'digital' | 'wallet';
  requires_pin: boolean;
  min_kyc_level: 0 | 1 | 2 | 3;
  daily_limit: number;
  description: string;
  updated_at?: string;
  updated_by?: string;
}

export type DvaProvisioningStatus =
  | 'not_requested'
  | 'awaiting_customer_info'
  | 'pending_identification'
  | 'processing'
  | 'active'
  | 'failed'
  | 'suspended'
  | 'deactivated'
  | 'under_review';

export interface VirtualAccountItem {
  id: string;
  user_id: string;
  account_number: string;
  account_name: string;
  bank_name: string;
  bank_code: string;
  bank_slug?: string | null;
  dedicated_account_id?: number | null;
  paystack_customer_code?: string | null;
  currency?: string;
  provider: 'paystack' | 'monnify' | 'providus' | 'wema' | 'flutterwave' | 'reserved_stub';
  status: 'active' | 'suspended' | 'closed' | 'pending_kyc' | 'pending';
  account_status?: string;
  assignment_status?: 'not_requested' | 'pending' | 'assigned' | 'failed' | 'deactivated';
  provisioning_status?: DvaProvisioningStatus;
  kyc_validation_status?: 'unverified' | 'pending' | 'verified' | 'failed';
  assigned_at: string;
  last_synced_at?: string | null;
  total_inflow: number;
  last_funding_at?: string | null;
  webhook_reference?: string;
}

export interface VirtualAccountStateResponse {
  success: boolean;
  has_virtual_account: boolean;
  dva_enabled: boolean;
  dva_feature_enabled?: boolean;
  rollout_mode?: 'testing_allowlist' | 'all_eligible' | 'paused';
  in_rollout_scope?: boolean;
  paystack_configured: boolean;
  eligible: boolean;
  email_verified?: boolean;
  has_bvn?: boolean;
  require_bvn?: boolean;
  dva_consent?: boolean;
  missing_requirements?: string[];
  required_level: number;
  current_level: number;
  status: 'active' | 'pending' | 'pending_kyc' | 'unassigned';
  assignment_status: 'not_requested' | 'pending' | 'assigned' | 'failed' | 'deactivated';
  provisioning_status?: DvaProvisioningStatus;
  kyc_validation_status?: 'unverified' | 'pending' | 'verified' | 'failed';
  error_code?: string | null;
  failure_reason?: string | null;
  assigned_at?: string | null;
  last_synced_at?: string | null;
  fee_bearer?: 'customer' | 'merchant';
  preferred_bank?: string;
  virtual_account: VirtualAccountItem | null;
  account_number?: string | null;
  account_name?: string | null;
  bank_name?: string | null;
  message?: string;
}

export interface PaystackDvaAdminStatusResponse {
  success: boolean;
  last_successful_webhook_at?: string | null;
  capability: {
    configured: boolean;
    capable: boolean;
    status_code?: number;
    reason: string;
    message: string;
    providers: Array<{
      id?: number;
      provider_slug?: string;
      bank_id?: number;
      bank_name?: string;
    }>;
  };
  policy: {
    enable_paystack_dva: boolean;
    enable_virtual_accounts: boolean;
    preferred_bank: string;
    fee_bearer: 'customer' | 'merchant';
    dva_rollout_mode?: 'testing_allowlist' | 'all_eligible' | 'paused';
    dva_test_user_emails?: string[];
    dva_require_bvn?: boolean;
    dva_auto_provision_on_register?: boolean;
    dva_auto_provision_on_wallet_open?: boolean;
  };
  totals: {
    eligible_customers_count?: number;
    assigned_accounts: number;
    active_accounts?: number;
    pending_accounts: number;
    awaiting_info_accounts?: number;
    suspended_accounts?: number;
    deactivated_accounts?: number;
    under_review_accounts?: number;
    failed_accounts: number;
    settled_count: number;
    under_review_count: number;
    disputed_count?: number;
    reversed_count?: number;
    reversed_disputed_count?: number;
    failed_settlement_count?: number;
    total_gross: number;
    total_paystack_fees: number;
    customer_borne_fees?: number;
    merchant_borne_fees?: number;
    net_settlement?: number;
    total_net_credited: number;
    wallet_liability_created?: number;
    under_review_amount?: number;
    reversed_amount?: number;
    reversed_disputed_amount?: number;
  };
  reconciliation?: {
    gross_deposits: number;
    customer_borne_fees: number;
    merchant_borne_fees: number;
    total_paystack_fees: number;
    net_settlement: number;
    wallet_liability_created: number;
    quarantined_count: number;
    quarantined_amount: number;
    disputed_count: number;
    reversed_count: number;
    reversed_amount: number;
  };
  accounts: Array<{
    id: string;
    user_id: string;
    customer_name?: string;
    customer_email?: string;
    kyc_level?: number;
    kyc_status?: string;
    provider: string;
    paystack_customer_code?: string | null;
    dedicated_account_id?: number | null;
    account_number: string;
    account_name?: string | null;
    bank_name: string;
    bank_slug?: string | null;
    bank_code?: string | null;
    account_status: string;
    kyc_validation_status: string;
    assignment_status: string;
    provisioning_status?: DvaProvisioningStatus;
    dva_consent?: boolean;
    error_code?: string | null;
    failure_reason?: string | null;
    deposits_count?: number;
    total_inflow: number;
    assigned_at?: string | null;
    last_synced_at?: string | null;
    last_funding_at?: string | null;
    last_deposit_at?: string | null;
    created_at: string;
    updated_at?: string;
  }>;
  accounts_pagination?: {
    page: number;
    limit: number;
    total: number;
    total_pages: number;
  };
  settlements: Array<{
    id: string;
    user_id?: string | null;
    customer_name?: string | null;
    customer_email?: string | null;
    paystack_reference: string;
    account_number: string;
    paystack_customer_code?: string | null;
    gross_amount: number;
    paystack_fee: number;
    customer_borne_fee?: number;
    merchant_borne_fee?: number;
    net_settlement_amount?: number;
    net_credit_amount: number;
    fee_bearer: 'customer' | 'merchant';
    fee_confirmed?: boolean;
    webhook_status?: string;
    quarantine_reason?: string | null;
    reversal_transaction_id?: string | null;
    reversal_reference?: string | null;
    reversal_reason?: string | null;
    dispute_status?: string | null;
    dispute_reference?: string | null;
    sender_bank?: string | null;
    sender_account_name?: string | null;
    sender_account_number_masked?: string | null;
    settlement_status: 'settled' | 'under_review' | 'failed' | 'disputed' | 'reversed';
    settled_at?: string | null;
    reversed_at?: string | null;
    resolved_at?: string | null;
    created_at: string;
  }>;
  settlements_pagination?: {
    page: number;
    limit: number;
    total: number;
    total_pages: number;
  };
  unmatched_settlements?: PaystackDvaAdminStatusResponse['settlements'];
}

export interface PaystackDvaCustomerDetailResponse {
  success: boolean;
  customer: {
    id: string;
    full_name: string;
    email: string;
    phone_number?: string;
    role: string;
    status: string;
    kyc_status: string;
    kyc_level: number;
    email_verified: boolean;
    wallet_balance: number;
    has_bvn: boolean;
    bvn_last4?: string | null;
    dva_consent: boolean;
    created_at: string;
  };
  virtual_account: PaystackDvaAdminStatusResponse['accounts'][number] | null;
  deposits: PaystackDvaAdminStatusResponse['settlements'];
  history: Array<{
    id: string;
    source: 'audit_log' | 'footprint';
    action: string;
    actor: string;
    status?: string;
    reference?: string;
    amount?: number | null;
    details?: Record<string, any>;
    created_at: string;
  }>;
}

export interface Transaction {
  id: string;
  user_id: string;
  type: 'credit' | 'debit';
  amount: number;
  balance_before: number;
  balance_after: number;
  category: 'funding' | 'nin_verification' | 'bvn_verification' | 'nin_modification' | 'bvn_modification' | 'nin_enrolment' | 'data_purchase' | 'airtime' | 'cable_tv' | 'store_purchase' | 'manual_adjustment' | 'printing' | 'printing_refund' | 'refund' | 'modification_refund' | 'enrolment_refund' | 'reversal' | string;
  reference: string;
  gateway: 'flutterwave' | 'paystack' | 'manual_transfer' | 'internal';
  status: 'successful' | 'pending' | 'failed';
  description: string;
  metadata?: any;
  created_at: string;
}

export type ResultAvailabilityState =
  | 'none'
  | 'processing'
  | 'result_available'
  | 'document_available'
  | 'document_unavailable'
  | 'failed_or_rejected';

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export interface ServiceCategoryItem {
  id: string;
  code: string;
  name: string;
  description?: string;
  icon?: string;
  display_order: number;
  is_active: boolean;
}

export interface ProviderServiceMapping {
  id: string;
  provider_id: string;
  service_key: string;
  service_name?: string;
  provider_endpoint: string;
  wholesale_cost: number;
  selling_price?: number | null;
  is_active: boolean;
  updated_at?: string;
}

export interface VerificationRecord {
  id: string;
  user_id: string;
  type: string;
  service_key?: string;
  search_value: string;
  provider: string;
  cost: number;
  provider_cost?: number;
  status: 'completed' | 'failed' | 'pending' | 'refunded' | 'rejected' | string;
  reference?: string;
  provider_reference?: string | null;
  provider_transaction_id?: string | null;
  slip_type?: string;
  has_slip?: boolean;
  result_availability_state?: ResultAvailabilityState;
  result_availability_message?: string | null;
  result?: any;
  created_at: string;
  fulfilment_mode?: FulfilmentMode | string;
  sla_due_at?: string | null;
  provider_status?: string | null;
  has_result_document?: boolean;
  result_document?: ResultDocumentMeta | null;
  secondary_result_document?: ResultDocumentMeta | null;
  result_photo_document?: ResultDocumentMeta | null;
  has_photo?: boolean;
  result_retrieval_status?: string | null;
  result_retrieval_error?: string | null;
  result_retrieved_at?: string | null;
  document_status?: 'not_requested' | 'pending' | 'available' | 'retrieval_failed' | 'provider_unavailable' | 'not_supported' | 'expired_or_unrecoverable' | string | null;
  document_status_label?: string | null;
  document_status_message?: string | null;
  provider_supports_slip?: boolean;
  document_type?: string | null;
  historical_recovery_status?: string | null;
  original_provider?: string | null;
  verification_status?: string | null;
}

export interface ProviderSubtypeOption {
  key: string;
  label: string;
  description?: string;
  wholesale_cost?: number;
  provider_cost?: number;
  price?: number;
  base_provider_cost?: number;
  markup_amount?: number;
  total_charge?: number;
}

export interface AdminOpsProviderOption {
  provider_id: string;
  provider_name: string;
  provider_endpoint?: string;
  endpoint?: string;
  fulfilment_mode?: FulfilmentMode | string;
  cost_source?: string;
  supported?: boolean;
  configured?: boolean;
  is_active?: boolean;
  selectable?: boolean;
  reason_tag?: 'Not Supported' | 'Not Configured' | string | null;
  reason_detail?: string | null;
  provider_cost: number | null;
  wholesale_cost?: number | null;
  price: number | null;
  base_provider_cost?: number;
  markup_type?: 'none' | 'fixed' | 'percentage';
  markup_rate?: number;
  markup_amount?: number;
  total_charge?: number;
  currency?: string;
  is_default?: boolean;
  executable?: boolean;
  unavailable_reason?: string | null;
  supports_subtypes?: boolean;
  default_slip_type?: string | null;
  slip_addon_applied?: boolean;
  slip_addon_cost?: number;
  slip_addon_provider_id?: string | null;
  subtypes?: ProviderSubtypeOption[];
}

export interface IdentityService {
  id?: string;
  key: string;
  service_key?: string;
  name: string;
  category: string;
  category_id?: string;
  category_name?: string;
  category_label?: string;
  is_refundable?: boolean;
  no_record_charge?: number;
  price: number;
  selling_price?: number;
  wholesale_cost?: number;
  internal_fulfilment_cost?: number;
  profit_per_transaction?: number;
  margin_percent?: number;
  provider?: string;
  provider_id?: string;
  selected_provider_id?: string;
  provider_options?: AdminOpsProviderOption[];
  supports_subtypes?: boolean;
  subtype_options?: ProviderSubtypeOption[];
  provider_cost?: number | null;
  cost_configured?: boolean;
  cost_error?: string | null;
  execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
  endpoint?: string;
  enabled?: boolean;
  is_active?: boolean;
  processing_type?: 'instant' | 'manual' | string;
  fulfilment_mode?: FulfilmentMode | string;
  sla_hours?: number | null;
  internal_manual_eligible?: boolean;
  provider_schema_verified?: boolean;
  manual_label?: string;
  estimated_turnaround?: string;
  required_fields: string[];
  description: string;
  slip_type_supported?: boolean;
}

export interface SlipTemplateItem {
  id: string;
  slip_code?: string;
  name: string;
  category: 'NIN' | 'BVN' | 'OTHER';
  price?: number | null;
  demo_image_url: string;
  description: string;
  supported_service: string;
  is_active: boolean;
  display_order: number;
  is_recommended?: boolean;
  badge?: string;
  watermark_text?: string;
  created_at: string;
  updated_at?: string;
}

export interface ProviderConfigItem {
  id: string;
  name: string;
  provider_type?: string;
  base_url: string;
  api_key: string;
  api_key_masked?: string;
  secret_key?: string;
  secret_key_masked?: string;
  public_key?: string;
  public_key_masked?: string;
  has_api_key?: boolean;
  has_secret_key?: boolean;
  has_public_key?: boolean;
  balance?: number;
  is_active: boolean;
  is_default: boolean;
  timeout_seconds: number;
  is_configured?: boolean;
  desk_stats?: {
    active_staff_count: number;
    manual_services_count: number;
    open_manual_orders: number;
  };
  last_ping_status?: 'operational' | 'error' | 'untested' | 'unconfigured';
  last_ping_time?: string;
  last_ping_latency?: number;
}

export interface ProviderLogItem {
  id: string;
  provider?: string;
  provider_id?: string;
  endpoint: string;
  method: string;
  status_code: number;
  request_body: string | null;
  response_body: string | null;
  latency_ms: number;
  reference: string | null;
  created_at: string;
}

export interface TelecomVoucherItem {
  index: number;
  pin: string;
  serial: string;
  denomination_label?: string;
  value?: number;
  network?: string;
  load_code?: string;
  check_balance?: string;
  card_name?: string;
  created_at?: string;
}

export interface TelecomOrder {
  id: string;
  user_id?: string;
  reference?: string;
  service: 'data' | 'airtime' | 'airtime_pin' | 'airtime_swap' | 'cable' | 'data_pin' | 'bulksms' | 'electricity' | 'exam';
  service_type?: string;
  network: string;
  phone: string;
  recipient?: string;
  plan: string;
  amount: number;
  cost_price?: number;
  profit?: number;
  provider?: string;
  provider_id?: string;
  provider_ref: string;
  status: 'successful' | 'pending' | 'failed';
  metadata?: any;
  voucher_count?: number;
  vouchers?: TelecomVoucherItem[];
  face_value?: number;
  discount_saved?: number;
  token?: string;
  units?: string;
  customer_name?: string;
  customer_email?: string;
  created_at: string;
  updated_at?: string;
}

export interface TelecomSyncMeta {
  last_synced_at?: string | null;
  last_attempt_at?: string | null;
  last_error?: string | null;
  synced_count?: number;
  inserted_count?: number;
  updated_count?: number;
  reactivated_count?: number;
  in_stock_count?: number;
  anomalies_disabled?: number;
  missing_upstream_count?: number;
  confirmed_count?: number;
  total_fetched?: number;
  catalogue_supported?: boolean;
  matched_endpoint?: string | null;
}

export interface TelecomPlanItem {
  id: string;
  network: 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE' | string;
  network_id?: number | null;
  name: string;
  size: string;
  validity: string;
  type: string;
  plan_type?: string;
  price: number;
  wholesale_cost?: number;
  cost_price?: number;
  pricing_mode?: 'fixed' | 'markup_percent' | 'discount_percent' | 'default_markup' | string;
  fixed_price?: number | null;
  markup_percent?: number | null;
  discount_percent?: number | null;
  admin_price_locked?: boolean;
  margin?: number;
  margin_percent?: number;
  provider_plan_id?: number;
  provider_id?: string;
  provider?: string;
  is_active?: boolean;
  enabled: boolean;
  sync_disabled?: boolean;
  disabled_reason?: string | null;
  price_anomaly?: boolean;
  updated_at?: string;
}

export interface AirtimePinDenomination {
  id: string;
  network: string;
  network_id?: number;
  denomination: number;
  price: number;
  selling_price?: number;
  discount_percent: number;
  discount_rate?: number;
  available_stock: number;
  in_stock: boolean;
  max_quantity: number;
  enabled: boolean;
  is_active?: boolean;
  sync_disabled?: boolean;
  disabled_reason?: string | null;
  // Admin-only fields
  provider_plan_id?: number;
  wholesale_cost?: number;
  api_discount?: number;
  pricing_mode?: 'fixed' | 'markup_percent' | 'discount_percent' | 'default_markup' | string;
  fixed_price?: number | null;
  markup_percent?: number | null;
  admin_price_locked?: boolean;
  profit?: number;
  margin_percent?: number;
  price_anomaly?: boolean;
  updated_at?: string;
}

export interface DataPinDenomination {
  id: string;
  network: string;
  network_id?: number;
  size: string;
  plan_name: string;
  name?: string;
  validity?: string;
  price: number;
  selling_price?: number;
  available_stock: number;
  in_stock: boolean;
  max_quantity: number;
  enabled: boolean;
  is_active?: boolean;
  sync_disabled?: boolean;
  disabled_reason?: string | null;
  // Admin-only fields
  provider_plan_id?: number;
  wholesale_cost?: number;
  pricing_mode?: 'fixed' | 'markup_percent' | 'discount_percent' | 'default_markup' | string;
  fixed_price?: number | null;
  markup_percent?: number | null;
  discount_percent?: number | null;
  admin_price_locked?: boolean;
  profit?: number;
  margin_percent?: number;
  updated_at?: string;
}

export interface CablePackageItem {
  id: string;
  provider: 'DSTV' | 'GOTV' | 'STARTIMES' | 'SHOWMAX' | string;
  provider_id?: string;
  name: string;
  code: string;
  price: number;
  cost_price?: number;
  wholesale_cost?: number;
  channels: number;
  enabled: boolean;
}

export interface ElectricityDiscoItem {
  id: string;
  provider_id?: string;
  name: string;
  code: string;
  state?: string;
  min_amount?: number;
  min?: number;
  minimum_amount?: number;
  api_discount?: number;
  enabled: boolean;
}

export interface ExamPackageItem {
  id: string;
  name: string;
  exam_name?: string;
  code: string;
  price: number;
  cost_price: number;
  max_quantity?: number;
  description: string;
  enabled: boolean;
}

export interface AirtimeSwapConfigItem {
  network: string;
  conversion_rate: number;
  conversion_rate_percent?: number;
  merchant_phone: string;
  ussd_template: string;
  min_amount: number;
  max_amount: number;
  enabled: boolean;
}

export interface TelecomProviderStatus {
  id: string;
  name: string;
  is_primary: boolean;
  balance?: number;
  currency?: string;
  latency_ms?: number;
  status?: string;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'alert' | 'security';
  category?: string;
  action_link?: string | null;
  event_key?: string | null;
  read: boolean;
  created_at: string;
}

export interface SystemStatusResponse {
  status: string;
  phase: string;
  credentials: {
    veripine: { configured: boolean; keyMasked: string };
    sureverify: { configured: boolean; keyMasked: string };
    ulamaData: { configured: boolean; keyMasked: string };
    vtpass: { configured: boolean; apiKeyMasked: string; publicKeyMasked: string; secretKeyMasked: string };
    paystack?: { configured: boolean; publicKeyMasked?: string; secretKeyMasked?: string };
    flutterwave?: { configured: boolean; clientIdMasked: string; secretKeyMasked: string; encryptionKeyConfigured: boolean };
    smtpMail: { configured: boolean; host: string; port: number; user: string; supportEmail: string; webmailUrl: string };
    cpanel: { serverName: string; serverIp: string; sftpHost: string; sftpPort: number; sftpUser: string; sftpPassConfigured: boolean; nameservers: string[] };
  };
  stats: {
    totalUsers: number;
    totalTransactions: number;
    totalVerifications: number;
    totalOrders: number;
    activeSettings: any;
  };
  timestamp: string;
}

export interface PhaseInfo {
  number: string;
  title: string;
  description: string;
  status: 'completed' | 'in_progress' | 'pending';
  deliverables: string[];
}

export interface BrandSettings {
  company_name: string;
  short_brand_name?: string;
  tagline: string;
  logo_url: string;
  favicon_url: string;
  primary_color: string;
  secondary_color: string;
  font_family: string;
  whatsapp_number: string;
  business_phone?: string;
  support_phone: string;
  support_email: string;
  info_email?: string;
  office_address: string;
  business_reg_number?: string;
  founded_year?: string;
  social_links: {
    tiktok?: string;
    facebook?: string;
    telegram?: string;
    x?: string;
    twitter?: string;
    linkedin?: string;
    youtube?: string;
    whatsapp_channel?: string;
    instagram?: string;
    whatsapp?: string;
  };
  footer_text: string;
  copyright_text: string;
  seo_title: string;
  seo_description: string;
  seo_keywords: string;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  content: string;
  category:
    | 'update'
    | 'maintenance'
    | 'offer'
    | 'security'
    | 'general'
    | 'service_availability'
    | 'service_outage'
    | 'service_restoration'
    | 'promotional'
    | 'emergency';
  target_audience?: string;
  target_user_id?: string | null;
  service_category?: string | null;
  scheduled_at?: string | null;
  expires_at?: string | null;
  cancelled_at?: string | null;
  is_pinned: boolean;
  status: 'published' | 'draft' | 'scheduled' | 'cancelled';
  created_at: string;
  author: string;
  email_stats?: {
    sent_count: number;
    failed_count: number;
    total_logged: number;
    last_sent_at?: string | null;
  };
  in_app_stats?: {
    delivered: number;
    read: number;
    unread: number;
  };
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: 'general' | 'verification' | 'telecom' | 'wallet' | 'api';
  order: number;
}

export interface NavMenuItem {
  id: string;
  label: string;
  pageKey: string;
  enabled: boolean;
  order: number;
}

export interface CmsSections {
  hero: {
    badge: string;
    headline: string;
    subheadline: string;
    primaryCtaText: string;
    primaryCtaLink: string;
    secondaryCtaText: string;
    secondaryCtaLink: string;
    bannerImage: string;
  };
  companyIntro: {
    badge: string;
    title: string;
    description: string;
    founded: string;
    headquarters: string;
    infrastructure: string;
    stats: Array<{ label: string; value: string }>;
  };
  aboutOverview?: {
    title: string;
    content: string;
  };
  mission?: {
    title: string;
    content: string;
  };
  vision?: {
    title: string;
    content: string;
  };
  coreValues?: Array<{
    title: string;
    description: string;
  }>;
  businessObjectives?: string[];
  whyChooseUs?: Array<{
    title: string;
    description: string;
  }>;
  howItWorks: Array<{
    step: string;
    title: string;
    description: string;
  }>;
  benefits: Array<{
    id: string;
    title: string;
    description: string;
    icon: string;
  }>;
  customerServiceInfo?: {
    officeHours?: string;
    whatsappLabel?: string;
    businessLabel?: string;
    officeLabel?: string;
  };
  refundPolicy?: {
    title?: string;
    summary?: string;
    sections?: Array<{ heading: string; body: string }>;
  };
  academyOverview?: {
    title?: string;
    subtitle?: string;
    admissionNote?: string;
  };
  pageVisibility: {
    home: boolean;
    about: boolean;
    services: boolean;
    howItWorks?: boolean;
    academy?: boolean;
    contact: boolean;
    faq: boolean;
    announcements: boolean;
    terms: boolean;
    privacy: boolean;
    refundPolicy?: boolean;
    ratesCalculator: boolean;
  };
}

export interface PublicRates {
  nin_fee: number;
  bvn_fee: number;
  mtn_sme_1gb: number;
  airtel_1gb: number;
  glo_1gb: number;
  nine_mobile_1gb: number;
  airtime_discount_percent: number;
}

export interface PublicCmsResponse {
  success: boolean;
  branding: BrandSettings;
  cms_sections: CmsSections;
  announcements: AnnouncementItem[];
  faqs: FaqItem[];
  navigation: NavMenuItem[];
  rates: PublicRates;
  timestamp: string;
}

export interface AdminCmsResponse {
  success: boolean;
  branding: BrandSettings;
  cms_sections: CmsSections;
  announcements: AnnouncementItem[];
  faqs: FaqItem[];
  navigation: NavMenuItem[];
  settings: any;
}

export interface DashboardModuleConfig {
  id: string;
  name: string;
  description: string;
  icon: string;
  status: 'active' | 'coming_soon' | 'disabled';
  visible: boolean;
  coming_soon_message?: string;
  order?: number;
}

export interface StoreItem {
  id: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  description: string;
  image_url?: string;
  status: 'active' | 'draft' | 'out_of_stock';
  created_at: string;
}

export interface AcademyCourse {
  id: string;
  title: string;
  category?: string;
  level: string;
  duration: string;
  modules_count: number;
  price: number | null;
  description: string;
  curriculum_outline?: string | null;
  delivery_modes?: string;
  prerequisites?: string | null;
  requirements_text?: string | null;
  passing_score_percent?: number;
  min_attendance_percent?: number;
  min_lesson_completion_percent?: number;
  installment_allowed?: boolean;
  installment_min_percent?: number;
  is_available?: boolean;
  admission_start_date?: string | null;
  admission_end_date?: string | null;
  display_order?: number;
  status: 'draft' | 'enrolling' | 'active';
  created_at: string;
}

export type AcademyApplicationStatus =
  | 'pending'
  | 'under_review'
  | 'information_requested'
  | 'approved'
  | 'rejected'
  | 'enrolled'
  | 'withdrawn'
  | 'info_requested';

export interface AcademyApplicationEvent {
  id: string;
  application_id: string;
  from_status: string | null;
  to_status: string;
  action: string;
  actor_user_id?: string | null;
  actor_name: string;
  actor_role: string;
  notes?: string | null;
  metadata?: Record<string, any> | null;
  created_at: string;
}

export interface AcademyEnrollmentRequirements {
  met: boolean;
  missing: string[];
}

export interface AcademyAccessSummary {
  access_level: 'none' | 'applicant' | 'approved' | 'enrolled' | 'withdrawn';
  can_access_student_hub: boolean;
  has_active_enrollment: boolean;
  has_approved_awaiting_enrollment: boolean;
}

export interface AcademyInvitationInfo {
  email: string;
  full_name: string;
  phone?: string | null;
  application_ref: string;
  application_status: AcademyApplicationStatus;
  course_title: string;
  expires_at: string;
  requires_existing_login: boolean;
}

export interface AcademyApplication {
  id: string;
  application_ref: string;
  user_id?: string | null;
  course_id: string;
  course_title?: string;
  course_duration?: string;
  course_category?: string;
  full_name: string;
  email: string;
  phone: string;
  date_of_birth: string;
  age_at_submission: number;
  gender: string;
  address: string;
  state: string;
  lga: string;
  qualification?: string | null;
  study_mode: string;
  preferred_schedule: string;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  guardian_address?: string | null;
  guardian_relationship?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  passport_url?: string | null;
  status: AcademyApplicationStatus;
  admin_notes?: string | null;
  info_request_message?: string | null;
  applicant_response?: string | null;
  applicant_responded_at?: string | null;
  resubmission_count?: number;
  enrollment_requirements_met?: boolean;
  enrollment_exception?: boolean;
  enrollment_exception_reason?: string | null;
  enrolled_at?: string | null;
  withdrawn_at?: string | null;
  withdrawal_reason?: string | null;
  account_link_status?: 'unlinked' | 'invited' | 'linked';
  linked_user_role?: string | null;
  linked_user_verified?: boolean | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  student_id?: string | null;
  academic_status?: string | null;
  student?: AcademyStudent | null;
  timeline?: AcademyApplicationEvent[];
  enrollment_requirements?: AcademyEnrollmentRequirements;
  created_at: string;
  updated_at?: string;
}

export interface AcademyStudent {
  id: string;
  student_id: string;
  application_id: string;
  user_id?: string | null;
  course_id: string;
  cohort_id?: string | null;
  cohort_title?: string | null;
  cohort_code?: string | null;
  instructor_id?: string | null;
  instructor_name?: string | null;
  delivery_mode?: string;
  course_title?: string;
  course_duration?: string;
  course_category?: string;
  full_name: string;
  email: string;
  phone: string;
  photo_url?: string | null;
  enrollment_date: string;
  completion_date?: string | null;
  academic_status: 'active' | 'graduated' | 'suspended' | 'withdrawn';
  tuition_total?: number;
  tuition_paid?: number;
  overall_progress_percent?: number;
  attendance_percent?: number;
  assessment_average_percent?: number;
  certificate_eligible?: boolean;
  id_card_issued_at?: string | null;
  withdrawn_at?: string | null;
  withdrawal_reason?: string | null;
  qr_token?: string | null;
  created_at?: string;
}

export interface StudentVerificationResult {
  success: boolean;
  valid: boolean;
  verification_type?: 'student' | 'certificate';
  student_id: string;
  certificate_no?: string;
  full_name?: string;
  course_title?: string;
  course_duration?: string;
  academic_status?: string;
  enrollment_date?: string;
  completion_date?: string | null;
  id_card_issued_at?: string | null;
  grade_label?: string | null;
  final_score?: number | null;
  attendance_rate?: number | null;
  issued_at?: string | null;
  certificate_status?: 'active' | 'revoked' | null;
  message?: string;
  academy?: {
    name: string;
    email: string;
    address: string;
    business_reg_number: string;
    motto: string;
  };
}

export interface AcademyInstructor {
  id: string;
  user_id?: string | null;
  instructor_code: string;
  full_name: string;
  email: string;
  phone?: string | null;
  whatsapp_number?: string | null;
  specialization?: string | null;
  qualifications?: string | null;
  bio?: string | null;
  avatar_url?: string | null;
  status: 'active' | 'inactive';
  cohorts_count?: number;
  students_count?: number;
  created_at?: string;
}

export interface AcademyCohort {
  id: string;
  course_id: string;
  course_title?: string;
  instructor_id?: string | null;
  instructor_name?: string | null;
  instructor_whatsapp?: string | null;
  cohort_code: string;
  title: string;
  delivery_mode: 'physical' | 'online' | 'hybrid';
  campus_venue?: string | null;
  online_meeting_link?: string | null;
  schedule_summary?: string | null;
  timetable_json?: Array<{ day: string; start: string; end: string; topic?: string }> | null;
  start_date?: string | null;
  end_date?: string | null;
  capacity: number;
  enrolled_count?: number;
  status: 'upcoming' | 'active' | 'completed' | 'archived';
  created_at?: string;
}

export interface AcademyTimetableSession {
  id: string;
  cohort_id: string;
  cohort_code?: string;
  cohort_title?: string;
  course_id: string;
  course_title?: string;
  instructor_id?: string | null;
  instructor_name?: string | null;
  day_of_week: 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';
  session_date?: string | null;
  start_time: string;
  end_time: string;
  topic: string;
  delivery_mode: 'physical' | 'online' | 'hybrid';
  venue_or_link?: string | null;
}

export interface AcademyLesson {
  id: string;
  module_id: string;
  course_id: string;
  title: string;
  topic_name?: string | null;
  content_type: 'text' | 'video' | 'pdf' | 'practical' | 'mixed';
  body_content?: string | null;
  video_url?: string | null;
  resource_file_path?: string | null;
  resource_file_name?: string | null;
  has_resource_file?: boolean;
  duration_mins: number;
  sort_order: number;
  is_published: boolean;
  progress_status?: 'not_started' | 'in_progress' | 'completed';
  progress_percent?: number;
  completed_at?: string | null;
  created_at?: string;
}

export interface AcademyModule {
  id: string;
  course_id: string;
  course_title?: string;
  title: string;
  subject_area?: string | null;
  description?: string | null;
  sort_order: number;
  is_published: boolean;
  lessons: AcademyLesson[];
}

export interface AcademyLab {
  id: string;
  name: string;
  room_code: string;
  location?: string | null;
  capacity: number;
  equipment_summary?: string | null;
  status: 'active' | 'maintenance' | 'inactive';
  workstations_count?: number;
  available_workstations_count?: number;
}

export interface AcademyWorkstation {
  id: string;
  lab_id: string;
  lab_name?: string;
  room_code?: string;
  asset_tag: string;
  label: string;
  specs?: string | null;
  status: 'available' | 'maintenance' | 'retired';
}

export interface AcademyPracticalBooking {
  id: string;
  workstation_id: string;
  workstation_label?: string;
  asset_tag?: string;
  lab_id: string;
  lab_name?: string;
  room_code?: string;
  student_id: string;
  student_code?: string;
  student_name?: string;
  cohort_id?: string | null;
  lesson_id?: string | null;
  booking_date: string;
  slot_label: string;
  purpose?: string | null;
  status: 'booked' | 'checked_in' | 'completed' | 'cancelled' | 'no_show';
  completion_notes?: string | null;
  verified_at?: string | null;
  created_at?: string;
}

export interface AcademyAssessmentQuestion {
  id: string;
  question: string;
  type: 'mcq' | 'short_text';
  options?: string[];
  correct_option?: string;
  points: number;
}

export interface AcademySubmission {
  id: string;
  assessment_id: string;
  student_id: string;
  student_code?: string;
  student_name?: string;
  answers_json?: Record<string, string> | null;
  text_response?: string | null;
  attachment_path?: string | null;
  attachment_name?: string | null;
  has_attachment?: boolean;
  auto_score?: number | null;
  manual_score?: number | null;
  final_score?: number | null;
  max_score: number;
  feedback?: string | null;
  status: 'draft' | 'submitted' | 'graded' | 'returned';
  submitted_at?: string | null;
  graded_at?: string | null;
}

export interface AcademyAssessment {
  id: string;
  course_id: string;
  course_title?: string;
  cohort_id?: string | null;
  cohort_title?: string | null;
  module_id?: string | null;
  instructor_id?: string | null;
  assessment_type: 'assignment' | 'quiz' | 'exam';
  title: string;
  instructions?: string | null;
  questions_json?: AcademyAssessmentQuestion[] | null;
  max_score: number;
  passing_score: number;
  weight_percent: number;
  duration_mins?: number | null;
  due_at?: string | null;
  is_published: boolean;
  allow_resubmit: boolean;
  submission?: AcademySubmission | null;
  submissions_count?: number;
  graded_count?: number;
}

export interface AcademyAttendanceRecord {
  id: string;
  cohort_id: string;
  cohort_title?: string;
  course_title?: string;
  class_date: string;
  session_topic?: string | null;
  student_id: string;
  student_code?: string;
  student_name?: string;
  status: 'present' | 'absent' | 'late' | 'excused';
  notes?: string | null;
  marked_at?: string | null;
}

export interface AcademyTuitionInvoice {
  id: string;
  invoice_no: string;
  student_id: string;
  student_code?: string;
  student_name?: string;
  course_id: string;
  course_title?: string;
  cohort_id?: string | null;
  total_amount: number;
  paid_amount: number;
  balance_due: number;
  installment_allowed: boolean;
  min_initial_amount: number;
  due_date?: string | null;
  status: 'unpaid' | 'partially_paid' | 'paid' | 'waived';
  notes?: string | null;
}

export interface AcademyPayment {
  id: string;
  invoice_id: string;
  student_id: string;
  student_code?: string;
  student_name?: string;
  course_id: string;
  course_title?: string;
  payment_ref: string;
  receipt_no: string;
  amount: number;
  channel: 'wallet' | 'paystack' | 'bank_transfer' | 'manual';
  gateway_reference?: string | null;
  proof_file_path?: string | null;
  payer_name?: string | null;
  notes?: string | null;
  status: 'pending' | 'confirmed' | 'rejected' | 'refunded';
  verified_at?: string | null;
  created_at: string;
}

export interface AcademyCertificate {
  id: string;
  certificate_no: string;
  student_id: string;
  student_code?: string;
  course_id: string;
  cohort_id?: string | null;
  qr_token: string;
  student_name_snapshot: string;
  course_title_snapshot: string;
  grade_label: string;
  final_score: number;
  attendance_rate: number;
  completion_rate: number;
  issued_at: string;
  status: 'active' | 'revoked';
  revoked_at?: string | null;
  revoke_reason?: string | null;
  override_eligibility?: boolean;
  override_reason?: string | null;
}

export interface AcademyEligibilityStatus {
  eligible: boolean;
  lesson_completion_percent: number;
  required_lesson_completion_percent: number;
  attendance_percent: number;
  required_attendance_percent: number;
  assessment_average_percent: number;
  required_passing_score_percent: number;
  tuition_paid: number;
  tuition_total: number;
  tuition_cleared: boolean;
  unmet_reasons: string[];
  grade_label: string;
}

export interface AcademyAnnouncement {
  id: string;
  course_id?: string | null;
  course_title?: string | null;
  cohort_id?: string | null;
  cohort_title?: string | null;
  target_role: 'all' | 'student' | 'instructor';
  title: string;
  message: string;
  priority: 'normal' | 'important' | 'urgent';
  send_in_app: boolean;
  send_email: boolean;
  whatsapp_broadcast_text?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

export interface AcademyReportSummary {
  admissions_by_status: Array<{ status: string; count: number }>;
  enrollment_by_course: Array<{ course_id: string; title: string; enrolled_count: number; active_count: number; graduated_count: number }>;
  tuition_summary: {
    total_billed: number;
    total_collected: number;
    total_outstanding: number;
    pending_verifications: number;
  };
  attendance_average_percent: number;
  progress_average_percent: number;
  certificates_issued: number;
  certificates_revoked: number;
  practical_bookings_completed: number;
}

export interface AuditLogItem {
  id: string;
  user_id?: string;
  user_email?: string;
  actor_role?: string | null;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  outcome?: string | null;
  request_reference?: string | null;
  details: any;
  ip?: string;
  ip_address?: string;
  user_agent?: string;
  created_at: string;
}

export interface PrintingOverviewSummary {
  total_orders: number;
  pending_review: number;
  awaiting_payment: number;
  processing: number;
  ready_or_transit: number;
  completed: number;
}

export interface AdminAnalyticsPoint {
  key: string;
  label: string;
  revenue: number;
  cost: number;
  margin: number;
  funding: number;
  tx_count: number;
  new_customers: number;
}

export interface AdminOverviewData {
  generated_at?: string;
  metrics: {
    totalCustomers: number;
    activeCustomers: number;
    suspendedCustomers: number;
    totalStaff: number;
    totalWalletBalances: number;
    totalWalletFunding: number;
    totalServiceSales: number;
    completed_service_revenue?: number;
    wallet_tx_service_sales?: number;
    wallet_tx_revenue_gap?: number;
    printing_unpaid_quote_cost?: number;
    reconciliation_note?: string | null;
    providerExpenditure: number;
    external_provider_cost?: number;
    internal_fulfilment_cost?: number;
    grossProfit: number;
    successfulTransactions: number;
    pendingTransactions: number;
    failedTransactions: number;
    pendingFundingApprovals: number;
    pendingKycCount: number;
    today_registrations?: number;
  };
  vertical_breakdown?: {
    printing?: { revenue: number; cost: number; profit: number; unpaid_quote_cost?: number; unpaid_quote_value?: number; included: boolean };
    neco?: { revenue: number; cost: number; profit: number; included: boolean };
    academy?: { revenue: number; cost: number; profit: number; included: boolean };
    store?: { revenue: number; cost: number; profit: number; included: boolean; note?: string };
  } | null;
  analytics_series?: {
    daily: AdminAnalyticsPoint[];
    weekly: AdminAnalyticsPoint[];
    monthly: AdminAnalyticsPoint[];
  } | null;
  hacos_summary?: {
    active_departments: number;
    active_ai_staff: number;
    open_alerts: number;
    pending_approvals: number;
    open_tasks: number;
    overdue_tasks: number;
    open_tickets: number;
    last_cos_update?: string | null;
    llm_providers_funded?: boolean;
  } | null;
  open_alerts_preview?: Array<{
    alert_code: string;
    department_code: string;
    severity: string;
    title: string;
    created_at?: string;
  }>;
  providers?: Array<{
    id: string;
    name: string;
    provider_type?: string;
    is_active: number | boolean;
    is_default?: number | boolean;
    balance?: number | string | null;
    last_ping_status?: string | null;
    last_ping_latency?: number | null;
    last_ping_at?: string | null;
  }>;
  printing_summary?: PrintingOverviewSummary;
  printingSummary?: PrintingOverviewSummary;
  paystack_dva_summary?: {
    eligible_customers: number;
    active_accounts: number;
    pending_accounts: number;
    failed_accounts: number;
    successful_deposits: number;
    gross_deposits: number;
    total_fees: number;
    net_settlements: number;
    wallet_credits: number;
    quarantined_count: number;
    quarantined_amount: number;
    reversed_disputed_count: number;
    reversed_disputed_amount: number;
    enable_paystack_dva?: boolean;
    dva_rollout_mode?: string;
    last_successful_webhook_at?: string | null;
  } | null;
  paystackDvaSummary?: {
    eligible_customers: number;
    active_accounts: number;
    pending_accounts: number;
    failed_accounts: number;
    successful_deposits: number;
    gross_deposits: number;
    total_fees: number;
    net_settlements: number;
    wallet_credits: number;
    quarantined_count: number;
    quarantined_amount: number;
    reversed_disputed_count: number;
    reversed_disputed_amount: number;
    enable_paystack_dva?: boolean;
    dva_rollout_mode?: string;
    last_successful_webhook_at?: string | null;
  } | null;
  recentRegistrations: User[];
  recentOrders: TelecomOrder[];
  pendingFundings: Transaction[];
  providerStatus: {
    veripine: { configured: boolean; status: string; keyMasked: string };
    sureverify: { configured: boolean; status: string; keyMasked: string };
    ulamaData: { configured: boolean; status: string; keyMasked: string };
    vtpass: { configured: boolean; status: string; apiKeyMasked: string };
    paystack?: { configured: boolean; status: string; keyMasked?: string };
    flutterwave?: { configured: boolean; status: string; clientIdMasked: string };
    smtpMail: { configured: boolean; status: string; host: string; port: number };
    cpanel: { configured: boolean; status: string; host: string; serverIp: string };
  };
}

// -------------------------------------------------------------
// PHASE 8 INTERFACES
// -------------------------------------------------------------

export interface SmtpLogItem {
  id: string;
  timestamp: string;
  recipient: string;
  subject: string;
  status: 'sent' | 'simulated' | 'failed';
  error?: string;
}

export interface SmtpConfig {
  host: string;
  port: number;
  username: string;
  password?: string;
  password_masked?: string;
  encryption: 'tls' | 'ssl' | 'none';
  sender_email: string;
  sender_name: string;
  reply_to_email: string;
  last_tested_at?: string;
  last_test_status?: 'operational' | 'error' | 'untested';
  last_test_message?: string;
  logs: SmtpLogItem[];
}

export interface EmailTemplateItem {
  id: string;
  key: string;
  name: string;
  category: 'Auth' | 'Wallet' | 'Transactions' | 'Services' | 'Security' | 'Admin';
  subject: string;
  html_body: string;
  description: string;
  variables: string[];
  is_active: boolean;
  updated_at: string;
}

export interface SmsTemplateItem {
  id: string;
  key: string;
  title: string;
  content: string;
  variables: string[];
  is_active: boolean;
}

export interface SmsLogItem {
  id: string;
  timestamp: string;
  recipient: string;
  message: string;
  units: number;
  status: 'delivered' | 'simulated' | 'failed';
}

export interface SmsConfig {
  provider: 'termii' | 'bulksms_nigeria' | 'twilio' | 'custom_webhook';
  api_key: string;
  sender_id: string;
  route: 'generic' | 'dnd' | 'whatsapp';
  webhook_url?: string;
  enabled: boolean;
  balance_units: number;
  templates: SmsTemplateItem[];
  logs: SmsLogItem[];
}

export interface StoreSettings {
  store_name: string;
  status: 'coming_soon' | 'active' | 'maintenance';
  coming_soon_message: string;
  currency: string;
  notification_email: string;
  delivery_policy: string;
  allow_preorders: boolean;
}

export interface AcademySettings {
  academy_name: string;
  short_name?: string;
  email?: string;
  contact_email?: string;
  mentor_email?: string;
  address?: string;
  business_reg_number?: string;
  motto?: string;
  student_id_prefix?: string;
  certificate_prefix?: string;
  status: 'coming_soon' | 'active' | 'maintenance';
  coming_soon?: boolean;
  coming_soon_message?: string;
  admission_open?: boolean;
  enrollment_open?: boolean;
  admission_start_date?: string;
  admission_end_date?: string;
  instructor_lead: string;
  certificate_issuer: string;
  allow_waitlist?: boolean;
  whatsapp_number?: string;
  business_phone?: string;
  office_phone?: string;
  banner_url?: string;
}

export interface ReportsSettings {
  status: 'coming_soon' | 'active';
  coming_soon_message: string;
  default_range: '7d' | '30d' | '90d' | 'ytd';
  timezone: string;
  auto_export_email: string;
}

export interface CustomerMessage {
  id: string;
  user_id: string;
  title: string;
  category: 'service' | 'system' | 'security' | 'billing';
  body: string;
  read: boolean;
  reference?: string;
  action_label?: string;
  action_link?: string;
  created_at: string;
}

export interface CustomerReportsAnalytics {
  totalSpent: number;
  totalFunded: number;
  currentBalance: number;
  categoryBreakdown: {
    nin_verification: number;
    bvn_verification: number;
    data_purchase: number;
    airtime: number;
    cable_tv: number;
    store_purchase: number;
  };
  ordersCount: number;
  verificationsCount: number;
  transactionsCount: number;
  recentTransactions: Transaction[];
}

export interface AdminReportsData {
  settings: ReportsSettings;
  analytics: {
    totalVolume: number;
    totalFunding: number;
    totalTelecomCost: number;
    totalTelecomProfit: number;
    totalVerifCost: number;
    estimatedGrossMargin: number;
    transactionCount: number;
    categoryBreakdown: Record<string, number>;
    ordersCount: number;
    verificationsCount: number;
  };
}

export interface KycSubmission {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  target_level: 1 | 2 | 3;
  status: 'pending' | 'approved' | 'rejected' | 'info_requested';
  verification_method: 'automated' | 'manual' | 'hybrid';
  verification_reference?: string;
  full_legal_name: string;
  date_of_birth: string;
  phone_number: string;
  email: string;
  residential_address: string;
  state: string;
  lga: string;
  nin?: string;
  bvn?: string;
  id_type: 'nin_slip' | 'drivers_license' | 'voters_card' | 'international_passport';
  id_number: string;
  id_document_url?: string;
  selfie_url?: string;
  proof_of_address_url?: string;
  consent_obtained: boolean;
  consent_timestamp: string;
  submitted_at: string;
  reviewed_at?: string;
  reviewer_id?: string;
  reviewer_email?: string;
  reviewer_name?: string;
  review_notes?: string;
  rejection_reason?: string;
  additional_info_requested?: string;
  automated_verification_result?: {
    verified: boolean;
    provider: string;
    provider_label?: string;
    id_type_checked?: string;
    reference: string;
    name_matched: boolean;
    dob_checked?: boolean;
    dob_matched?: boolean | null;
    reason_code?: string;
    registry_name?: string;
    error_type?: string;
    timestamp: string;
  };
  review_history?: Array<{
    id: string;
    action: 'submitted' | 'approved' | 'rejected' | 'info_requested' | 'resubmitted';
    reviewer: string;
    notes: string;
    timestamp: string;
  }>;
}

export interface ServiceSecurityRule {
  service_key: string;
  service_name: string;
  category: 'telecom' | 'identity' | 'digital' | 'wallet';
  requires_pin: boolean;
  min_kyc_level: 0 | 1 | 2 | 3;
  daily_limit: number;
  description: string;
  updated_at?: string;
  updated_by?: string;
}


export interface ActivityFootprint {
  id: string;
  user_id: string | null;
  user_email: string | null;
  user_name: string | null;
  category: 'auth' | 'wallet' | 'service' | 'admin' | 'security' | 'visitor';
  action: string;
  service_type: string | null;
  reference: string | null;
  provider: string | null;
  status: 'pending' | 'processing' | 'successful' | 'failed';
  amount: number | null;
  error_message: string | null;
  metadata: Record<string, any> | null;
  ip_address: string | null;
  user_agent: string | null;
  device_info: string | null;
  browser_info: string | null;
  created_at: string;
}

export interface FootprintStats {
  total_activities: number;
  today_logins: number;
  today_customer_logins?: number;
  today_staff_logins?: number;
  today_services: number;
  wallet_operations: number;
  failed_activities: number;
  unique_ips: number;
}

export interface AdminCreateCustomerPayload {
  full_name: string;
  email: string;
  phone_number: string;
  role: UserRole;
  assigned_dashboard?: DashboardKey;
  permissions?: string[];
  status: 'active' | 'pending' | 'suspended';
  tier: number;
  password?: string;
  initial_balance?: number;
  notify_customer?: boolean;
  date_of_birth?: string;
  residential_address?: string;
  state?: string;
  lga?: string;
  id_type?: 'nin_slip' | 'drivers_license' | 'voters_card' | 'international_passport' | string;
  id_number?: string;
  nin?: string;
  bvn?: string;
  referral_code?: string;
  kyc_consent?: boolean;
  consent_obtained?: boolean;
}

// Stage 3 — Manual NIN & BVN Modification Types

export interface ModificationRequiredDocument {
  key: string;
  label: string;
  required: boolean;
  description?: string;
  accepted_formats?: string[];
  max_size_mb?: number;
  provider_file_param?: string;
}

export interface ModificationFormFieldOption {
  value: string;
  label: string;
}

export interface ModificationFieldCondition {
  field: string;
  values: string[];
}

export interface ModificationFormField {
  key: string;
  label: string;
  type: 'text' | 'tel' | 'email' | 'password' | 'date' | 'select' | 'textarea' | 'bvn_enrollment_type';
  required: boolean;
  placeholder?: string;
  help_text?: string;
  helper?: string;
  maxLength?: number;
  conditional_on?: ModificationFieldCondition;
  provider_param?: string;
  validation_hint?: string;
  section?: string;
  options?: ModificationFormFieldOption[];
}

export interface ModificationPayloadMappingSpec {
  service_key: string;
  endpoint: string;
  method: string;
  provider_schema_verified: boolean;
  verification_note?: string;
  fields: Record<string, string>;
  files: Record<string, string>;
  field_trace?: Array<{
    customer_field: string;
    internal_field: string;
    provider_param: string;
    required: boolean;
  }>;
  file_trace?: Array<{
    doc_key: string;
    provider_file_param: string;
    required: boolean;
  }>;
}

export interface ModificationProcessingTier {
  tier_key: string;
  tier_label: string;
  selling_price: number;
  price?: number;
  turnaround_min_value: number;
  turnaround_max_value: number | null;
  turnaround_unit: 'hours' | 'days';
  turnaround_label: string;
  sla_hours: number;
  is_default: boolean;
  display_order: number;
  // Admin-only optional fields
  internal_cost?: number;
  provider_cost?: number;
  manual_margin?: number;
  manual_margin_percent?: number;
}

export interface ModificationServiceItem {
  id: string;
  key: string;
  service_key: string;
  category: 'nin_modification' | 'bvn_modification' | string;
  identity_type: 'NIN' | 'BVN';
  name: string;
  description: string;
  selling_price: number;
  price: number;
  is_active: boolean;
  enabled: boolean;
  processing_type: 'manual' | string;
  manual_label: string;
  estimated_turnaround: string;
  supported_notes?: string;
  required_fields: string[];
  required_documents: ModificationRequiredDocument[];
  form_schema: ModificationFormField[];
  processing_tiers?: ModificationProcessingTier[];
  updated_at?: string | null;
  // Admin-only private fields
  provider_id?: string;
  provider?: string;
  selected_provider_id?: string;
  provider_options?: AdminOpsProviderOption[];
  provider_cost?: number | null;
  cost_configured?: boolean;
  cost_error?: string | null;
  execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
  endpoint?: string;
  wholesale_cost?: number;
  profit?: number;
  margin_percent?: number;
  provider_schema_verified?: boolean;
  payload_mapping?: ModificationPayloadMappingSpec;
  fulfilment_mode?: FulfilmentMode | string;
  sla_hours?: number | null;
  internal_fulfilment_cost?: number;
  internal_manual_eligible?: boolean;
}

export interface ModificationBvnTypeItem {
  id: string;
  enrollment_type: string;
  label: string;
  selling_price: number;
  price?: number;
  is_active: boolean;
  provider_synced_at?: string | null;
  // Admin-only private fields
  wholesale_cost?: number;
  provider_cost?: number;
  profit?: number;
}

export interface ModificationDocumentAttachment {
  id: string;
  doc_key: string;
  doc_label?: string;
  file_name?: string;
  original_name?: string;
  mime_type?: string;
  size_bytes?: number;
  file_size?: number;
  file_url: string;
}

export type ModificationRequestStatus =
  | 'pending'
  | 'under_review'
  | 'assigned'
  | 'processing'
  | 'query_required'
  | 'completed'
  | 'failed'
  | 'rejected'
  | 'refunded';

export type DocumentChecklistStatus = 'pending' | 'verified' | 'needs_reupload' | 'rejected';

export interface DocumentChecklistEntry {
  status: DocumentChecklistStatus | string;
  note?: string;
  reviewed_by?: string;
  reviewed_at?: string;
}

export interface StaffAssigneeItem {
  id: string;
  full_name: string;
  email: string;
  role: string;
}

export interface ModificationRequestItem {
  id: string;
  request_number: string;
  user_id: string;
  identity_type: 'NIN' | 'BVN' | 'ADDITIONAL' | string;
  service_key: string;
  service_name: string;
  report_layout?: 'thegreendome_personalization' | string | null;
  is_express_report?: boolean;
  masked_identifier: string;
  submitted_fields: Record<string, any>;
  supporting_documents: ModificationDocumentAttachment[];
  document_review_checklist?: Record<string, DocumentChecklistEntry>;
  requested_corrections?: string | null;
  assigned_to?: string | null;
  assigned_staff_name?: string | null;
  assigned_at?: string | null;
  enrollment_type?: string | null;
  customer_price: number;
  is_refundable?: boolean;
  payment_reference: string;
  refund_reference?: string | null;
  provider_reference?: string | null;
  provider_transaction_id?: string | null;
  provider_status?: string | null;
  provider_refunded?: boolean | null;
  provider_refunded_amount?: number;
  provider_remarks?: string | null;
  processing_tier_key?: string | null;
  processing_tier_label?: string | null;
  estimated_completion_text: string;
  status: ModificationRequestStatus | string;
  reviewed_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at?: string | null;
  // Phase 2 — Official Result Document & Query Review Metadata
  has_result_document?: boolean;
  result_document_id?: string | null;
  result_source?: 'provider_issued' | 'admin_uploaded' | string | null;
  result_document?: ResultDocumentMeta | null;
  secondary_result_document?: ResultDocumentMeta | null;
  result_photo_document?: ResultDocumentMeta | null;
  has_photo?: boolean;
  provider_tracking_id?: string | null;
  result_details?: Record<string, any> | null;
  result_retrieval_status?: string | null;
  result_retrieval_error?: string | null;
  result_retrieved_at?: string | null;
  document_status?: 'not_requested' | 'pending' | 'available' | 'retrieval_failed' | 'provider_unavailable' | 'not_supported' | 'expired_or_unrecoverable' | string | null;
  document_status_label?: string | null;
  document_status_message?: string | null;
  provider_supports_slip?: boolean;
  document_type?: string | null;
  historical_recovery_status?: string | null;
  original_provider?: string | null;
  verification_status?: string | null;
  result_availability_state?: ResultAvailabilityState;
  result_availability_message?: string | null;
  query_review_status?: string | null;
  additional_info_history?: AdditionalInfoHistoryEntry[];
  status_history?: ModificationStatusHistoryItem[];
  // Admin-only fields
  customer_name?: string | null;
  customer_email?: string | null;
  customer_phone?: string | null;
  provider_cost?: number;
  profit?: number;
  provider_id?: string;
  endpoint?: string;
  admin_notes?: string | null;
  reviewed_by?: string | null;
  provider_response?: any;
  // Phase 3 Unified Routing & HAMBAK MANUAL fields
  fulfilment_mode?: FulfilmentMode | string;
  sla_due_at?: string | null;
  claimed_by?: string | null;
  claimed_at?: string | null;
  awaiting_admin_review?: boolean;
  completion_approved_by?: string | null;
  completion_approved_at?: string | null;
  internal_fulfilment_cost?: number;
  routing_snapshot?: Record<string, any> | null;
  express_slip?: ExpressSlipStatus | null;
}

export interface ExpressSlipStatus {
  slip_type: string;
  slip_label: string;
  slip_status: 'awaiting_primary' | 'pending' | 'processing' | 'completed' | 'failed_retryable' | 'cancelled_primary_failed' | string;
  slip_provider_id: string;
  slip_cost: number;
  has_slip_document: boolean;
  can_retry_slip: boolean;
  attempts: number;
  last_error?: string | null;
  completed_at?: string | null;
}

export interface ModificationStatusHistoryItem {
  id: string;
  previous_status?: string | null;
  new_status: string;
  actor_type: 'customer' | 'provider' | 'admin' | 'system' | string;
  actor_id?: string | null;
  remarks?: string | null;
  is_customer_visible?: boolean;
  created_at: string;
}

export interface ResultDocumentMeta {
  id: string;
  document_source: 'provider_issued' | 'admin_uploaded' | string;
  is_provider_issued: boolean;
  source_label: string;
  original_name: string;
  mime_type: string;
  document_format?: 'pdf' | 'image';
  file_size: number;
  sha256_hash?: string | null;
  provider_tracking_id?: string | null;
  created_at?: string | null;
  file_url: string;
  preview_url?: string;
  download_url?: string;
}

export interface AdditionalInfoHistoryEntry {
  id?: string;
  submitted_at: string;
  note?: string;
  document_ids?: Record<string, string>;
  documents?: Array<{ id: string; original_name?: string }>;
  review_status?: string;
  review_state?: string;
  reviewed_at?: string;
  admin_feedback?: string;
}

export interface ModificationAdminStats {
  total_all: number;
  nin_count: number;
  bvn_count: number;
  pending_count: number;
  processing_count: number;
  query_count: number;
  completed_count: number;
  failed_count: number;
  refunded_count: number;
  total_revenue: number;
  total_provider_cost: number;
  total_margin: number;
}

export interface UnverifiedServiceNotice {
  service_key: string;
  name: string;
  supported: false;
  status: 'not_yet_supported' | string;
  label: string;
  description: string;
  alternative_service_key?: string | null;
  alternative_label?: string | null;
}

export interface AdditionalServiceCatalogItem {
  id: string;
  key: string;
  service_key: string;
  category: 'additional_services' | string;
  category_label?: string;
  identity_type: 'ADDITIONAL' | string;
  name: string;
  description: string;
  selling_price: number;
  price: number;
  is_active: boolean;
  enabled: boolean;
  is_refundable: boolean;
  no_record_charge?: number;
  supports_slip_type?: boolean;
  default_slip_type?: string | null;
  supports_pdf_slip?: boolean;
  slip_addon_applied?: boolean;
  slip_addon_cost?: number;
  slip_addon_provider_id?: string | null;
  slip_addon_endpoint?: string | null;
  tracking_id_min_length?: number;
  tracking_id_max_length?: number;
  processing_type: 'manual' | string;
  manual_label: string;
  estimated_turnaround: string;
  supported_notes?: string;
  required_fields: string[];
  required_documents: ModificationRequiredDocument[];
  form_schema: ModificationFormField[];
  updated_at?: string | null;
  // Admin-only fields
  provider_id?: string;
  provider?: string;
  selected_provider_id?: string;
  provider_options?: AdminOpsProviderOption[];
  supports_subtypes?: boolean;
  subtype_options?: ProviderSubtypeOption[];
  provider_cost?: number | null;
  cost_configured?: boolean;
  cost_error?: string | null;
  execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
  endpoint?: string;
  status_endpoint?: string;
  wholesale_cost?: number;
  profit?: number;
  margin_percent?: number;
  provider_schema_verified?: boolean;
  payload_mapping?: any;
  fulfilment_mode?: FulfilmentMode | string;
  sla_hours?: number | null;
  internal_fulfilment_cost?: number;
  internal_manual_eligible?: boolean;
}

export type AdditionalServiceRequest = ModificationRequestItem;

export interface AdditionalServicesAdminStats {
  total_all: number;
  pending_count: number;
  processing_count: number;
  query_count: number;
  completed_count: number;
  failed_count: number;
  refunded_count: number;
  total_revenue: number;
  total_provider_cost: number;
  total_margin: number;
}

// Stage 4 — HAMBAK Enrolment Centre (Verified Manual NIN Enrolment Types)

export interface EnrolmentSampleDocument {
  id: string;
  service_key: string;
  title: string;
  description?: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  is_active: boolean;
  file_url: string;
  created_at?: string | null;
}

export interface EnrolmentServiceItem {
  id: string;
  key: string;
  service_key: string;
  category: 'enrolment' | string;
  identity_domain: 'NIN';
  enrolment_type: 'NIN_ADULT' | 'NIN_CHILD' | string;
  name: string;
  description: string;
  selling_price: number;
  price: number;
  is_active: boolean;
  enabled: boolean;
  verified_provider_service: boolean;
  processing_type: 'manual' | string;
  manual_label: string;
  estimated_turnaround: string;
  supported_notes?: string;
  required_fields: string[];
  required_documents: ModificationRequiredDocument[];
  form_schema: ModificationFormField[];
  sample_documents: EnrolmentSampleDocument[];
  updated_at?: string | null;
  // Admin-only private fields
  provider_id?: string;
  provider?: string;
  selected_provider_id?: string;
  provider_options?: AdminOpsProviderOption[];
  provider_cost?: number | null;
  cost_configured?: boolean;
  cost_error?: string | null;
  execution_context?: 'CUSTOMER' | 'ADMIN_INTERNAL';
  endpoint?: string;
  wholesale_cost?: number;
  profit?: number;
  margin_percent?: number;
  provider_schema_verified?: boolean;
  payload_mapping?: ModificationPayloadMappingSpec;
  fulfilment_mode?: FulfilmentMode | string;
  sla_hours?: number | null;
  internal_fulfilment_cost?: number;
  internal_manual_eligible?: boolean;
}

export type EnrolmentOrderStatus =
  | 'pending'
  | 'under_review'
  | 'assigned'
  | 'processing'
  | 'query_required'
  | 'completed'
  | 'failed'
  | 'rejected'
  | 'refunded';

export interface EnrolmentOrderItem {
  id: string;
  order_number: string;
  user_id: string;
  enrolment_type: 'NIN_ADULT' | 'NIN_CHILD' | string;
  identity_domain: 'NIN' | string;
  service_key: string;
  service_name: string;
  applicant_name: string;
  applicant_phone_masked: string;
  submitted_fields: Record<string, any>;
  supporting_documents: ModificationDocumentAttachment[];
  document_review_checklist?: Record<string, DocumentChecklistEntry>;
  requested_corrections?: string | null;
  assigned_to?: string | null;
  assigned_staff_name?: string | null;
  assigned_at?: string | null;
  customer_price: number;
  payment_reference: string;
  refund_reference?: string | null;
  provider_remarks?: string | null;
  estimated_completion_text: string;
  status: EnrolmentOrderStatus | string;
  reviewed_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at?: string | null;
  // Phase 2 — Official Result Document Metadata
  has_result_document?: boolean;
  result_document_id?: string | null;
  result_source?: 'provider_issued' | 'admin_uploaded' | string | null;
  result_document?: ResultDocumentMeta | null;
  secondary_result_document?: ResultDocumentMeta | null;
  provider_tracking_id?: string | null;
  result_details?: Record<string, any> | null;
  result_retrieval_status?: string | null;
  result_retrieval_error?: string | null;
  result_retrieved_at?: string | null;
  document_status?: 'not_requested' | 'pending' | 'available' | 'retrieval_failed' | 'provider_unavailable' | 'not_supported' | 'expired_or_unrecoverable' | string | null;
  document_status_label?: string | null;
  document_status_message?: string | null;
  provider_supports_slip?: boolean;
  document_type?: string | null;
  historical_recovery_status?: string | null;
  original_provider?: string | null;
  verification_status?: string | null;
  result_availability_state?: ResultAvailabilityState;
  result_availability_message?: string | null;
  query_review_status?: string | null;
  additional_info_history?: AdditionalInfoHistoryEntry[];
  status_history?: ModificationStatusHistoryItem[];
  // Admin-only fields
  provider_reference?: string | null;
  provider_transaction_id?: string | null;
  provider_status?: string | null;
  provider_refunded?: boolean | null;
  provider_refunded_amount?: number;
  customer_name?: string | null;
  customer_email?: string | null;
  customer_phone?: string | null;
  provider_cost?: number;
  profit?: number;
  fulfilment_mode?: FulfilmentMode | string;
  sla_due_at?: string | null;
  claimed_by?: string | null;
  claimed_at?: string | null;
  awaiting_admin_review?: boolean;
  completion_approved_by?: string | null;
  completion_approved_at?: string | null;
  internal_fulfilment_cost?: number;
  routing_snapshot?: Record<string, any> | null;
  provider_id?: string;
  endpoint?: string;
  admin_notes?: string | null;
  reviewed_by?: string | null;
  provider_response?: any;
}

export interface EnrolmentAdminStats {
  total_all: number;
  adult_count: number;
  child_count: number;
  pending_count: number;
  processing_count: number;
  query_count: number;
  completed_count: number;
  failed_count: number;
  refunded_count: number;
  total_revenue: number;
  total_provider_cost: number;
  total_margin: number;
}

export interface EnrolmentUnverifiedNotice {
  service_key: string;
  name: string;
  identity_domain: string;
  status: string;
  reason: string;
}

// Phase 11 — Compulsory Transaction PIN, MFA, Sessions, Referrals & Withdrawal Centre

export interface SessionPolicy {
  role_scope: 'admin' | 'customer';
  idle_timeout_minutes: number;
  max_lifetime_minutes: number;
  expires_at: string;
}

export interface PinPolicy {
  enforce_transaction_pin: boolean;
  require_pin_activation_for_all_customers: boolean;
  pin_length: 4 | 5 | 6;
  allow_weak_pins: boolean;
  pin_max_attempts: number;
  pin_lockout_minutes: number;
  otp_reset_expiry_minutes: number;
  protected_categories: {
    nin_verification?: boolean;
    bvn_verification?: boolean;
    nin_modification?: boolean;
    bvn_modification?: boolean;
    nin_enrolment?: boolean;
    identity_verification?: boolean;
    identity_modification?: boolean;
    identity_enrolment?: boolean;
    telecom_data?: boolean;
    telecom_airtime?: boolean;
    telecom_pins?: boolean;
    telecom_swap?: boolean;
    telecom_bills?: boolean;
    telecom_bulksms?: boolean;
    telecom_sms?: boolean;
    wallet_transfer?: boolean;
    referral_wallet_conversion?: boolean;
    referral_withdrawal?: boolean;
    [key: string]: boolean | undefined;
  };
}

export interface PinUserStatusRow {
  id: string;
  full_name: string;
  email: string;
  phone_number: string;
  status: string;
  kyc_level: number;
  has_transaction_pin: boolean | number;
  pin_failed_attempts: number;
  pin_locked_until?: string | null;
  pin_set_at?: string | null;
  pin_updated_by_admin_at?: string | null;
  created_at: string;
}

export interface MfaChallengeResponse {
  challenge_token: string;
  method: 'email_otp' | 'totp' | string;
  masked_email: string;
  expires_in_minutes: number;
}

export interface MfaStatus {
  enabled: boolean;
  preferred_method: 'email_otp' | 'totp' | string;
  totp_configured: boolean;
  recovery_codes_remaining: number;
  required_by_policy: boolean;
}

export interface MfaPolicy {
  enforce_mfa_for_superadmin: boolean;
  enforce_mfa_for_admin: boolean;
  allow_customer_mfa: boolean;
  allow_email_otp: boolean;
  allow_totp: boolean;
  otp_expiry_minutes: number;
  max_otp_attempts?: number;
  totp_issuer: string;
}

export interface SessionSecuritySettings {
  session_timeout_minutes: number;
  admin_session_timeout_minutes: number;
  bind_user_agent: boolean;
  login_max_attempts: number;
  login_lockout_minutes: number;
  enforce_cors_allowlist?: boolean;
  allowed_origins?: string;
}

export interface UserSessionItem {
  id: string;
  user_id?: string;
  ip_address: string;
  device_label: string;
  is_current?: boolean;
  last_seen_at: string;
  expires_at: string;
  created_at: string;
  full_name?: string;
  email?: string;
  role?: string;
}

export interface ReferralQualifyingServices {
  data?: boolean;
  airtime?: boolean;
  airtime_pin?: boolean;
  data_pin?: boolean;
  cable?: boolean;
  electricity?: boolean;
  exam_pin?: boolean;
  bulksms?: boolean;
  nin_verification?: boolean;
  bvn_verification?: boolean;
  nin_modification?: boolean;
  bvn_modification?: boolean;
  enrolment?: boolean;
  nin_enrolment?: boolean;
  additional_services?: boolean;
  neco_ncee?: boolean;
  printing?: boolean;
  store?: boolean;
  telecom_data?: boolean;
  telecom_airtime?: boolean;
  telecom_pins?: boolean;
  telecom_bills?: boolean;
  academy?: boolean;
  [key: string]: boolean | undefined;
}

export interface ReferralPublicProgram {
  enabled: boolean;
  program_name: string;
  reward_mode: 'fixed' | 'percent_of_spend' | 'percent_of_margin' | 'points' | 'hybrid';
  trigger_mode:
    | 'signup_verified'
    | 'first_qualifying_transaction'
    | 'every_qualifying_transaction'
    | 'first_qualifying_tx'
    | 'every_qualifying_tx'
    | 'up_to_n_tx';
  flat_reward_naira: number;
  percent_of_spend: number;
  percent_of_margin: number;
  points_per_qualifying_tx: number;
  points_per_1000_naira: number;
  point_value_naira: number;
  min_qualifying_spend: number;
  settlement_hold_hours: number;
  max_rewards_per_referee: number;
  qualifying_services: ReferralQualifyingServices;
  wallet_conversion_enabled: boolean;
  min_wallet_conversion_naira: number;
  min_points_conversion: number;
  wallet_conversion_fee_naira: number;
  withdrawal_enabled: boolean;
  min_withdrawal_naira: number;
  max_withdrawal_naira: number;
  daily_withdrawal_limit_naira: number;
  withdrawal_fee_type: 'flat' | 'percent';
  withdrawal_fee_value: number;
  require_kyc_level_for_withdrawal: number;
  terms_summary: string;
  whatsapp_share_template: string;
}

export interface ReferralProgramConfig extends ReferralPublicProgram {
  code_prefix: string;
  code_length: number;
  min_net_margin_naira: number;
  monthly_reward_cap_naira: number;
  block_self_referral: boolean;
  block_same_ip_signup: boolean;
  max_signups_per_ip_24h: number;
  notify_email_on_reward: boolean;
  notify_email_on_withdrawal: boolean;
}

export interface ReferralCampaign {
  id: string;
  campaign_code: string;
  name: string;
  description?: string;
  reward_mode: string;
  reward_value: number;
  points_bonus: number;
  min_spend: number;
  budget_cap: number;
  spent_budget: number;
  starts_at?: string | null;
  ends_at?: string | null;
  is_active: boolean | number;
  created_at?: string;
}

export interface ReferralTier {
  id: string;
  tier_key: string;
  name: string;
  min_qualified_referrals: number;
  min_referred_volume: number;
  reward_multiplier: number;
  bonus_cash: number;
  bonus_points: number;
  reseller_only: boolean | number;
  display_order: number;
  is_active: boolean | number;
}

export interface ReferralRecordItem {
  id: string;
  status: 'registered' | 'qualified' | 'flagged' | 'blocked';
  attribution_channel: string;
  campaign_code?: string | null;
  qualifying_tx_count: number;
  qualifying_spend_total: number;
  reward_earned_total: number;
  qualified_at?: string | null;
  created_at: string;
  customer_label?: string;
  phone_masked?: string;
  // Admin fields
  referrer_name?: string;
  referrer_email?: string;
  referrer_code?: string;
  referred_name?: string;
  referred_email?: string;
  referred_phone?: string;
  referral_code_used?: string;
  signup_ip?: string;
  flag_reason?: string | null;
}

export interface ReferralRewardItem {
  id: string;
  service_category: string;
  service_key?: string | null;
  source_reference: string;
  gross_amount: number;
  reward_mode: string;
  reward_cash: number;
  reward_points: number;
  status: 'pending' | 'available' | 'reversed' | 'rejected' | 'paid_out' | 'skipped';
  status_reason?: string | null;
  settles_at?: string | null;
  settled_at?: string | null;
  reversed_at?: string | null;
  created_at: string;
  referred_customer?: string;
  // Admin fields
  referrer_name?: string;
  referrer_email?: string;
  referred_name?: string;
  referred_email?: string;
  wholesale_cost?: number;
  net_margin?: number;
}

export interface ReferralPointsEntry {
  id: string;
  entry_type: 'CREDIT' | 'DEBIT' | 'REVERSAL';
  points: number;
  balance_before: number;
  balance_after: number;
  reference: string;
  naira_value: number;
  conversion_rate: number;
  description: string;
  created_at: string;
}

export interface ReferralWithdrawalItem {
  id: string;
  withdrawal_number: string;
  bank_name: string;
  account_number: string;
  account_name: string;
  gross_amount: number;
  fee_amount: number;
  net_amount: number;
  status: 'pending' | 'approved' | 'processing' | 'paid' | 'rejected' | 'failed' | 'cancelled';
  payment_reference?: string | null;
  rejection_reason?: string | null;
  admin_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  paid_by?: string | null;
  paid_at?: string | null;
  created_at: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  kyc_level?: number;
}

export interface ReferralDashboardData {
  referral_code: string;
  referral_link: string;
  balance: {
    pending_balance: number;
    available_balance: number;
    reserved_for_withdrawal: number;
    transferred_to_wallet_total: number;
    total_withdrawn: number;
    reversed_total: number;
    points_balance: number;
    points_redeemed_total: number;
  };
  stats: {
    total_referrals: number;
    qualified_referrals: number;
    pending_referrals: number;
    referred_volume: number;
    lifetime_earned: number;
  };
  current_tier: ReferralTier | null;
  tiers: ReferralTier[];
  referred_users: ReferralRecordItem[];
  rewards: ReferralRewardItem[];
  withdrawals: ReferralWithdrawalItem[];
  points_ledger: ReferralPointsEntry[];
  trend: Array<{
    day: string;
    referrals_count: number;
    qualified_count: number;
    rewards_total: number;
  }>;
  config: ReferralPublicProgram;
  pin_policy?: PinPolicy;
}

export interface ReferralGrowthReport {
  generated_at: string;
  summary: {
    total_referrals: number;
    qualified_referrals: number;
    flagged_referrals: number;
    blocked_referrals: number;
    active_referrers: number;
    conversion_rate_percent: number;
    qualifying_transactions: number;
    referred_revenue: number;
    wholesale_cost: number;
    gateway_fees: number;
    pending_reward_liability: number;
    approved_rewards_naira: number;
    reversed_rewards_naira: number;
    total_reward_cost: number;
    net_referral_contribution: number;
    roi_percent: number;
    total_converted_to_wallet: number;
    total_cash_paid_out: number;
    pending_withdrawal_amount: number;
    pending_withdrawal_count: number;
    outstanding_available_balances: number;
    outstanding_points_liability: number;
  };
  service_breakdown: Array<{
    service_category: string;
    tx_count: number;
    revenue: number;
    wholesale_cost: number;
    net_margin: number;
    rewards_cost: number;
  }>;
  top_referrers: Array<{
    id: string;
    full_name: string;
    email: string;
    referral_code: string;
    total_referred: number;
    qualified_count: number;
    generated_revenue: number;
    rewards_earned: number;
    available_balance: number;
    points_balance: number;
  }>;
  campaigns: Array<{
    id: string;
    campaign_code: string;
    name: string;
    reward_mode: string;
    reward_value: number;
    budget_cap: number;
    spent_budget: number;
    is_active: number | boolean;
    signups: number;
    qualified_signups: number;
    generated_revenue: number;
  }>;
}

// =========================================================================
// INTEGRATED BUSINESS MANAGEMENT & ACCOUNTING TYPES (11 MODULES)
// =========================================================================

export interface AccountingPeriodSummary {
  period: {
    date_from: string | null;
    date_to: string | null;
    start_utc: string;
    end_utc: string;
  };
  website_gross_sales: number;
  website_refunds: number;
  website_revenue: number;
  physical_revenue: number;
  other_income: number;
  total_business_revenue: number;
  provider_costs: number;
  direct_inventory_cogs: number;
  gateway_pos_fees: number;
  operating_expenses: number;
  total_costs_and_expenses: number;
  unverified_cost_count?: number;
  unverified_cost_revenue?: number;
  gross_margin: number;
  net_profit: number;
  profit_margin_percent: number;
  wallet_funding_inflow: number;
  customer_wallet_deposits: number;
  net_wallet_liability_delta: number;
  counts: {
    active_entries: number;
    website_sales: number;
    refunds: number;
    physical_sales: number;
  };
  physical_payment_split: {
    cash: number;
    pos: number;
    transfer: number;
    pos_fees: number;
  };
  channels: Record<string, { inflow: number; outflow: number; fees: number }>;
  website_domains: Array<{
    service_domain: string;
    tx_count: number;
    refund_count: number;
    gross_sales: number;
    refunds: number;
    net_revenue: number;
    provider_cost: number;
    net_profit: number;
  }>;
}

export interface AccountingEntryItem {
  id: string;
  entry_number: string;
  entry_date: string;
  occurred_at: string;
  occurred_lagos: string;
  source_origin: 'website' | 'physical' | 'expense' | 'income' | 'inventory' | 'reconciliation' | 'adjustment';
  source_table?: string | null;
  source_id?: string | null;
  entry_category: string;
  service_domain: string;
  title: string;
  description?: string | null;
  reference?: string | null;
  gross_amount: number | string;
  revenue_amount: number | string;
  cost_amount: number | string;
  fee_amount: number | string;
  expense_amount: number | string;
  net_profit_impact: number | string;
  wallet_liability_delta: number | string;
  payment_channel: string;
  account_code?: string | null;
  reconciliation_status: 'unreconciled' | 'reconciled' | 'flagged' | 'na';
  reconciliation_id?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  staff_user_id?: string | null;
  staff_name?: string | null;
  is_reversed: number | boolean;
  reversal_of_entry_id?: string | null;
  reversed_at?: string | null;
  metadata?: any;
}

export interface AccountingChannelBalance {
  account_code: string;
  account_name: string;
  account_type: 'cash' | 'pos' | 'bank' | 'gateway' | 'liability';
  bank_name?: string | null;
  account_number?: string | null;
  opening_balance: number;
  total_gross_inflow?: number;
  total_inflow: number;
  total_outflow: number;
  total_customer_fees?: number;
  total_fees: number;
  expected_balance: number;
}

export interface AccountingWalletLiabilitySummary {
  total_customer_liability: number;
  total_customers: number;
  funded_wallets_count: number;
  negative_wallets_count: number;
  negative_exposure: number;
  internal_admin_wallets_total: number;
  internal_admin_wallets_count: number;
  balance_mismatch_count: number;
  referral_liability_total: number;
  referral_available_liability: number;
  referral_reserved_withdrawal: number;
}

export interface AccountingPhysicalSaleItem {
  id: string;
  receipt_number: string;
  sale_date: string;
  occurred_at: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  service_category: string;
  service_name: string;
  description?: string | null;
  quantity: number | string;
  unit_price: number | string;
  gross_amount: number | string;
  discount_amount: number | string;
  net_amount: number | string;
  direct_cost: number | string;
  inventory_item_id?: string | null;
  inventory_qty_used: number | string;
  payment_mode: 'cash' | 'pos' | 'transfer' | 'split';
  cash_amount: number | string;
  pos_amount: number | string;
  transfer_amount: number | string;
  pos_fee: number | string;
  pos_rrn?: string | null;
  bank_reference?: string | null;
  attendant_user_id?: string | null;
  attendant_name?: string | null;
  status: 'completed' | 'voided' | 'refunded';
  void_reason?: string | null;
  created_at?: string;
}

export interface AccountingExpenseIncomeItem {
  id: string;
  voucher_number: string;
  record_type: 'expense' | 'other_income';
  entry_date: string;
  occurred_at: string;
  category: string;
  title: string;
  description?: string | null;
  party_name?: string | null;
  amount: number | string;
  fee_amount: number | string;
  payment_method: 'cash' | 'pos' | 'bank_transfer' | 'wallet' | 'other';
  account_code?: string | null;
  reference?: string | null;
  attachment_note?: string | null;
  recorded_by?: string | null;
  recorded_by_name?: string | null;
  status: 'active' | 'voided';
  void_reason?: string | null;
}

export interface AccountingInventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit_label: string;
  current_stock: number | string;
  reorder_level: number | string;
  average_unit_cost: number | string;
  default_selling_price: number | string;
  supplier_name?: string | null;
  is_active: number | boolean;
  notes?: string | null;
}

export interface AccountingInventoryMovement {
  id: string;
  item_id: string;
  item_name?: string;
  sku?: string;
  unit_label?: string;
  movement_type: 'purchase' | 'sale_deduction' | 'usage' | 'adjustment_in' | 'adjustment_out' | 'wastage';
  quantity_delta: number | string;
  unit_cost: number | string;
  total_cost: number | string;
  stock_before: number | string;
  stock_after: number | string;
  payment_method?: string | null;
  supplier_name?: string | null;
  reference?: string | null;
  notes?: string | null;
  recorded_by_name?: string | null;
  entry_date: string;
  occurred_at: string;
}

export interface AccountingReconciliationItem {
  id: string;
  reconcile_number: string;
  reconcile_date: string;
  account_code: string;
  channel_name: string;
  opening_balance: number | string;
  expected_inflow: number | string;
  expected_outflow: number | string;
  expected_fees: number | string;
  expected_closing: number | string;
  actual_counted: number | string;
  variance_amount: number | string;
  status: 'balanced' | 'shortage' | 'surplus' | 'pending_review' | 'approved';
  notes?: string | null;
  submitted_by_name?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  created_at?: string;
}

export interface AccountingConfig {
  business_currency: string;
  timezone: string;
  daily_email_enabled: boolean;
  daily_email_hour_lagos: number;
  daily_email_minute_lagos: number;
  daily_email_cutoff_time: string;
  daily_email_recipients: string[];
  report_sections: Record<string, boolean>;
  pos_fee_percent: number;
  pos_fee_cap: number;
  paystack_fee_percent: number;
  paystack_flat_fee: number;
  paystack_flat_threshold: number;
  paystack_fee_cap: number;
  flutterwave_fee_percent: number;
  flutterwave_fee_cap: number;
  gateway_fee_borne_by: 'company' | 'customer';
  low_stock_alert_default: number;
  variance_alert_threshold: number;
  restrict_reversals_to_superadmin: boolean;
  restrict_config_to_superadmin: boolean;
  exclude_internal_admin_wallets_from_liability: boolean;
  auto_sync_on_dashboard_load: boolean;
}

export interface AccountingAccountRecord {
  id: string;
  account_code: string;
  account_name: string;
  account_type: 'cash' | 'pos' | 'bank' | 'gateway' | 'liability';
  bank_name?: string | null;
  account_number?: string | null;
  opening_balance: number | string;
  opening_date?: string | null;
  is_active: number | boolean;
  notes?: string | null;
}

export interface AccountingReportLog {
  id: string;
  report_key: string;
  report_type: 'daily_midday' | 'manual_preview' | 'manual_send';
  lagos_report_date: string;
  prev_day_date: string;
  cutoff_time_lagos: string;
  recipients: string;
  status: 'sent' | 'failed' | 'skipped';
  error_message?: string | null;
  summary_snapshot?: any;
  triggered_by: string;
  sent_at: string;
}

// ============================================================================
// PRINTING & DOCUMENT SERVICES MODULE TYPES
// ============================================================================

export type PrintingOrderStatus =
  | 'Pending Review'
  | 'Under Review'
  | 'Awaiting Quotation'
  | 'Quotation Sent'
  | 'Awaiting Payment'
  | 'Payment Confirmed'
  | 'Processing'
  | 'On Hold'
  | 'Ready for Collection'
  | 'Ready for Dispatch'
  | 'Out for Delivery'
  | 'Completed'
  | 'Rejected'
  | 'Cancelled'
  | 'Refunded';

export interface PrintingFinishingOption {
  code: string;
  label: string;
  fee: number;
}

export interface PrintingBulkDiscount {
  min_qty: number;
  discount_percent: number;
  label?: string;
}

export interface PrintingFieldSchema {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select';
  required?: boolean;
  default?: string | number;
  options?: string[];
}

export interface PrintingCategory {
  id: string;
  category_key: string;
  name: string;
  description: string;
  icon: string;
  pricing_mode: string;
  measurement_method: 'per_page' | 'per_copy' | 'per_sq_ft' | 'per_linear_ft' | 'per_card' | 'per_photo' | 'manual' | string;
  unit_label: string;
  base_rate: number;
  bw_rate: number;
  color_rate: number;
  min_quantity: number;
  urgent_fee_type: 'flat' | 'percent';
  urgent_fee_value: number;
  paper_sizes: string[];
  size_rates: Record<string, number>;
  finishing_options: PrintingFinishingOption[];
  bulk_discounts: PrintingBulkDiscount[];
  field_schema: PrintingFieldSchema[];
  requires_manual_quote: boolean;
  internal_cost_estimate?: number;
  is_active: boolean;
  display_order: number;
  updated_at?: string;
}

export interface PrintingDeliveryZone {
  id: string;
  zone_key: string;
  destination_group: string;
  lga_lcda: string;
  towns_covered: string;
  pricing_mode: 'fixed' | 'manual_quote' | 'free';
  fixed_fee: number;
  free_delivery_enabled: boolean;
  free_delivery_min_order: number;
  estimated_eta: string;
  is_active: boolean;
  display_order: number;
  updated_at?: string;
}

export interface PrintingSettings {
  office_collection_title: string;
  office_collection_address: string;
  office_collection_hours: string;
  printing_support_phone: string;
  printing_support_whatsapp: string;
  printing_support_email: string;
  allow_deposit_default: boolean;
  default_deposit_percent: number;
  max_upload_mb: number;
  allowed_file_types: string[];
  collection_notice: string;
  delivery_notice: string;
}

export interface PrintingEstimate {
  category_key: string;
  category_name: string;
  measurement_method: string;
  unit_label: string;
  quantity: number;
  page_count: number;
  width_ft: number;
  height_ft: number;
  sq_ft: number;
  linear_ft: number;
  effective_units: number;
  unit_rate: number;
  size_multiplier: number;
  gross_printing_charge: number;
  discount_percent: number;
  discount_label: string | null;
  discount_amount: number;
  printing_charge: number;
  finishing_items: Array<{ code: string; label: string; fee: number }>;
  finishing_charge: number;
  is_urgent: boolean;
  urgent_charge: number;
  printing_subtotal: number;
  collection_method: 'office_collection' | 'paid_delivery';
  delivery_charge: number;
  delivery_manual_quote: boolean;
  free_delivery_qualified: boolean;
  total_estimate: number;
  manual_quote_required: boolean;
}

export interface PrintingUploadedFile {
  id: string;
  file_name: string;
  file_url: string;
  mime_type: string;
  file_size: number;
}

export interface PrintingOrder {
  id: string;
  order_reference: string;
  user_id: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  category_key: string;
  category_name: string;
  service_title: string;
  status: PrintingOrderStatus;
  specs: Record<string, any>;
  uploaded_files: PrintingUploadedFile[];
  quantity: number;
  color_mode: 'bw' | 'color' | 'mixed' | 'full_color';
  paper_size: string | null;
  width_ft: number | null;
  height_ft: number | null;
  sq_ft: number | null;
  finishing_requirements: string[];
  is_urgent: boolean;
  special_instructions: string | null;
  estimated_printing_charge: number;
  printing_charge: number;
  finishing_charge: number;
  urgent_charge: number;
  discount_amount: number;
  delivery_charge: number;
  total_amount: number;
  deposit_enabled: boolean;
  deposit_percent: number;
  deposit_amount: number;
  required_initial_payment: number;
  amount_paid: number;
  balance_due: number;
  payment_status: 'unpaid' | 'deposit_paid' | 'partially_paid' | 'paid' | 'refunded';
  delivery_payment_status: 'not_applicable' | 'pending' | 'paid' | 'free_authorized';
  collection_method: 'office_collection' | 'paid_delivery';
  delivery_zone_id: string | null;
  delivery_recipient_name: string | null;
  delivery_recipient_phone: string | null;
  delivery_destination: string | null;
  delivery_lga_lcda: string | null;
  delivery_town: string | null;
  delivery_address: string | null;
  delivery_landmark: string | null;
  free_delivery_authorized: boolean;
  dispatch_confirmed: boolean;
  dispatch_confirmed_by?: string | null;
  dispatch_confirmed_by_name?: string | null;
  dispatch_confirmed_at?: string | null;
  quote_notes: string | null;
  quote_decision: 'pending' | 'approved' | 'declined' | null;
  quote_sent_at?: string | null;
  quote_responded_at?: string | null;
  quote_decline_reason?: string | null;
  assigned_staff_id: string | null;
  assigned_staff_name: string | null;
  tracking_note: string | null;
  due_date?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
  // Admin-only fields (stripped from customer endpoints)
  internal_production_cost?: number;
  internal_notes?: string;
  estimated_margin?: number;
}

export interface PrintingOrderHistoryItem {
  id: string;
  order_id: string;
  from_status: string | null;
  to_status: string;
  actor_id: string | null;
  actor_name: string;
  actor_role: string;
  note: string | null;
  created_at: string;
}

export interface PrintingOrderMessage {
  id: string;
  order_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: string;
  message: string;
  attachment_url?: string | null;
  is_internal: boolean;
  created_at: string;
}

export interface PrintingPaymentRecord {
  id: string;
  order_id: string;
  user_id: string;
  reference: string;
  payment_scope: 'full' | 'deposit' | 'balance' | 'delivery';
  gateway: 'wallet' | 'paystack' | 'flutterwave' | 'manual_transfer' | 'cash' | 'pos';
  amount: number;
  status: 'pending' | 'confirmed' | 'rejected' | 'refunded';
  proof_url?: string | null;
  payer_name: string;
  bank_reference?: string | null;
  remarks?: string | null;
  confirmed_by?: string | null;
  confirmed_by_name?: string | null;
  confirmed_at?: string | null;
  created_at: string;
  order_reference?: string;
  customer_name?: string;
  customer_email?: string;
  service_title?: string;
}

export interface PrintingAdminMetrics {
  success: boolean;
  total_orders: number;
  pending_requests: number;
  quotations_pending_customer: number;
  awaiting_payment: number;
  active_production: number;
  ready_for_collection: number;
  ready_for_dispatch: number;
  completed_orders: number;
  pending_payment_verifications: number;
  pending_payment_volume: number;
  total_quoted_revenue: number;
  total_collected: number;
  total_delivery_revenue: number;
  total_internal_cost: number;
  estimated_gross_profit: number;
  status_counts: Record<string, number>;
}

export interface PrintingReportsData {
  success: boolean;
  by_category: Array<{
    category_key: string;
    category_name: string;
    order_count: number;
    quoted_total: number;
    collected_total: number;
    delivery_total: number;
    internal_cost_total: number;
    margin: number;
  }>;
  by_staff: Array<{
    staff_name: string;
    total_jobs: number;
    completed_jobs: number;
  }>;
}

export interface RoleCatalogItem {
  slug: UserRole;
  name: string;
  category: 'portal' | 'console';
  default_dashboard: DashboardKey;
  description: string;
  default_permissions: string[];
  requires_superadmin: boolean;
  is_protected?: boolean;
}

export interface DashboardCatalogItem {
  key: DashboardKey;
  name: string;
  category: 'portal' | 'console';
  description: string;
}

export interface RoleDashboardModuleItem {
  id: string;
  label: string;
  description?: string;
  status: 'active' | 'coming_soon' | 'disabled';
  visible: boolean;
  order: number;
  coming_soon_message?: string;
}

export interface RoleDashboardAnnouncementBanner {
  enabled: boolean;
  title: string;
  message: string;
  tone: 'info' | 'emerald' | 'amber';
}

export interface RoleDashboardConfig {
  dashboard_key: DashboardKey;
  category: 'portal' | 'console';
  title: string;
  subtitle: string;
  badge_text: string;
  default_tab: string;
  announcement_banner: RoleDashboardAnnouncementBanner;
  sections: Record<string, boolean>;
  features: Record<string, boolean>;
  modules: RoleDashboardModuleItem[];
  required_permissions?: string[];
}

export interface RoleDashboardConfigRecord {
  dashboard_key: DashboardKey;
  published_config: RoleDashboardConfig;
  draft_config: RoleDashboardConfig | null;
  has_draft: boolean;
  has_unpublished_changes?: boolean;
  updated_by?: string | null;
  updated_at?: string | null;
  published_by?: string | null;
  published_at?: string | null;
}

export interface AdminDashboardPreviewResponse {
  success: boolean;
  preview: {
    target_dashboard: DashboardKey;
    target_role: UserRole;
    category: 'portal' | 'console';
    mode: 'published' | 'draft';
    has_draft?: boolean;
    config: RoleDashboardConfig;
    academy_preview?: {
      courses_count: number;
      enrollments_count: number;
      courses?: AcademyCourse[];
      settings?: AcademySettings;
      sample_students?: AcademyStudent[];
    };
  };
}

// =============================================================================
// Phase 3 — Unified Service Routing & Fulfilment Engine + HAMBAK MANUAL
// =============================================================================

export type FulfilmentMode = 'provider_instant' | 'provider_async' | 'internal_manual';

export interface ModeApplicationCount {
  total: number;
  pending: number;
  completed: number;
}

export interface ServiceApplicationCounts {
  total: number;
  pending: number;
  completed: number;
  failed_refunded: number;
  by_mode: {
    provider_instant: ModeApplicationCount;
    provider_async: ModeApplicationCount;
    internal_manual: ModeApplicationCount;
  };
}

export interface RoutingApplicationSummary {
  total: number;
  pending: number;
  completed: number;
  failed_refunded: number;
  by_mode: {
    provider_instant: ModeApplicationCount;
    provider_async: ModeApplicationCount;
    internal_manual: ModeApplicationCount;
  };
}

export interface ProviderServiceMappingItem {
  id: string;
  provider_id: string;
  provider_name: string;
  provider_type: string;
  provider_is_active: boolean;
  provider_is_configured: boolean;
  service_key: string;
  service_name: string;
  category_code?: string;
  provider_endpoint: string;
  provider_plan_code: string;
  wholesale_cost: number;
  is_active: boolean;
  schema_verified: boolean;
  schema_verified_at?: string | null;
  schema_verified_by?: string | null;
  schema_verification_notes?: string | null;
  is_current_route: boolean;
  service_is_active: boolean;
}

export interface ServiceRoutingItem {
  id: string;
  category_id?: string | null;
  service_key: string;
  key: string;
  name: string;
  description?: string | null;
  selling_price: number;
  price: number;
  wholesale_cost: number;
  provider_id: string;
  provider: string;
  endpoint?: string | null;
  mapping_endpoint?: string | null;
  mapping_plan_code?: string | null;
  is_active: boolean;
  enabled: boolean;
  processing_type: 'instant' | 'manual' | string;
  manual_label?: string | null;
  estimated_turnaround?: string | null;
  is_refundable: boolean;
  fulfilment_mode: FulfilmentMode;
  internal_fulfilment_cost: number;
  sla_hours: number | null;
  internal_manual_eligible: boolean;
  provider_schema_verified: boolean;
  eligibility_notes?: string | null;
  routing_initialized_at?: string | null;
  routing_updated_at?: string | null;
  routing_updated_by?: string | null;
  category_code?: string;
  category_name?: string;
  category?: string;
  mapping_schema_verified?: boolean;
  mapping_schema_notes?: string | null;
  provider_name?: string;
  provider_type?: string;
  provider_is_active?: boolean;
  provider_is_configured?: boolean;
  provider_options?: AdminOpsProviderOption[];
  supports_subtypes?: boolean;
  subtype_options?: ProviderSubtypeOption[];
  is_instant_registry_sku: boolean;
  active_cost: number;
  profit_per_transaction: number;
  margin_percent: number;
  turnaround_unit?: 'hours' | 'days';
  manual_margin?: number;
  manual_margin_percent?: number;
  external_margin?: number | null;
  external_margin_percent?: number | null;
  manual_cost_updated_at?: string | null;
  manual_cost_updated_by?: string | null;
  application_counts?: ServiceApplicationCounts;
}

export interface RoutingAuditLogItem {
  id: string;
  service_key: string;
  previous_mode?: FulfilmentMode | string | null;
  new_mode: FulfilmentMode | string;
  previous_provider_id?: string | null;
  new_provider_id?: string | null;
  previous_internal_eligible?: boolean | number | null;
  new_internal_eligible?: boolean | number | null;
  previous_schema_verified?: boolean | number | null;
  new_schema_verified?: boolean | number | null;
  previous_wholesale_cost?: number | null;
  new_wholesale_cost?: number | null;
  previous_internal_cost?: number | null;
  new_internal_cost?: number | null;
  previous_sla_hours?: number | null;
  new_sla_hours?: number | null;
  reason: string;
  actor_user_id?: string | null;
  actor_email?: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  ip_address?: string | null;
  created_at: string;
}

export type ManualFulfilmentDomain =
  | 'all'
  | 'nin_modification'
  | 'bvn_modification'
  | 'additional_service'
  | 'enrolment'
  | 'verification'
  | 'neco_ncee';

export type ManualFulfilmentQueueKey =
  | 'all_manual'
  | 'unassigned'
  | 'unclaimed'
  | 'assigned'
  | 'my_claimed'
  | 'awaiting_document_review'
  | 'processing'
  | 'in_progress'
  | 'awaiting_clarification'
  | 'awaiting_customer_info'
  | 'awaiting_result_verification'
  | 'awaiting_completion_review'
  | 'awaiting_completion_approval'
  | 'sla_breached'
  | 'completed'
  | 'rejected'
  | 'rejected_refunded'
  | 'cancelled';

export type ManualFulfilmentSectionKey =
  | 'overview'
  | 'queue'
  | 'my_assigned'
  | 'unassigned'
  | 'doc_review'
  | 'clarifications'
  | 'result_verification'
  | 'completion_approval'
  | 'completed'
  | 'rejected_cancelled'
  | 'history'
  | 'staff_workload';

export type ManualNoteCategory =
  | 'general'
  | 'document_review'
  | 'verification'
  | 'clarification'
  | 'escalation'
  | 'supervision';

export interface ManualInternalNoteItem {
  id: string;
  domain: string;
  record_id: string;
  reference_number: string;
  author_id: string;
  author_name: string;
  category: ManualNoteCategory | string;
  content: string;
  created_at: string;
}

export interface ManualAssignmentHistoryItem {
  id: string;
  domain: string;
  record_id: string;
  action: 'claim' | 'unclaim' | 'release' | 'assign' | 'reassign' | 'accept' | 'decline' | string;
  previous_assignee_id?: string | null;
  new_assignee_id?: string | null;
  new_assignee_name?: string | null;
  actor_id: string;
  actor_name: string;
  reason?: string | null;
  created_at: string;
}

export interface ManualClarificationDocRequirement {
  key: string;
  label: string;
  required?: boolean;
}

export interface ManualClarificationRequest {
  title: string;
  explanation: string;
  required_information?: string[];
  document_requirements?: Array<string | ManualClarificationDocRequirement>;
  submission_deadline?: string | null;
  requested_at?: string | null;
  requested_by_id?: string | null;
  requested_by_name?: string | null;
}

export interface ManualFulfilmentOrder {
  id: string;
  domain: Exclude<ManualFulfilmentDomain, 'all'>;
  reference_number: string;
  service_key: string;
  service_name: string;
  processing_tier_key?: string | null;
  processing_tier_label?: string | null;
  estimated_completion_text?: string | null;
  customer_id: string;
  customer_name?: string | null;
  customer_email?: string | null;
  customer_phone?: string | null;
  masked_identifier: string;
  status: string;
  fulfilment_mode: 'internal_manual' | string;
  provider_id: string;
  customer_price: number;
  internal_fulfilment_cost: number;
  net_margin: number;
  is_refundable: boolean;
  refund_reference?: string | null;
  sla_due_at?: string | null;
  sla_remaining_minutes?: number | null;
  sla_breached: boolean;
  claimed_by?: string | null;
  claimed_by_name?: string | null;
  claimed_at?: string | null;
  assigned_by?: string | null;
  assigned_by_name?: string | null;
  assigned_to?: string | null;
  assigned_staff_name?: string | null;
  assigned_at?: string | null;
  assignment_accepted_at?: string | null;
  awaiting_admin_review: boolean;
  result_verification_status?: 'none' | 'pending_verification' | 'verified' | 'rejected' | string;
  result_verified_by?: string | null;
  result_verified_by_name?: string | null;
  result_verified_at?: string | null;
  result_verification_notes?: string | null;
  completion_approved_by?: string | null;
  completion_approved_by_name?: string | null;
  completion_approved_at?: string | null;
  requested_corrections?: string | null;
  clarification_deadline?: string | null;
  clarification_request?: ManualClarificationRequest | null;
  query_review_status?: string | null;
  provider_remarks?: string | null;
  admin_notes?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  submitted_fields: Record<string, any>;
  supporting_documents: ModificationDocumentAttachment[];
  document_review_checklist: Record<string, DocumentChecklistEntry>;
  additional_info_history: AdditionalInfoHistoryEntry[];
  status_history: ModificationStatusHistoryItem[];
  internal_notes?: ManualInternalNoteItem[];
  assignment_history?: ManualAssignmentHistoryItem[];
  routing_snapshot?: Record<string, any> | null;
  created_at: string;
  updated_at?: string | null;
  completed_at?: string | null;
  has_result_document?: boolean;
  result_document_id?: string | null;
  result_source?: string | null;
  result_document?: ResultDocumentMeta | null;
  secondary_result_document?: ResultDocumentMeta | null;
  provider_tracking_id?: string | null;
  result_details?: Record<string, any> | null;
  result_availability_state?: ResultAvailabilityState;
  result_availability_message?: string | null;
}

export interface ManualFulfilmentPagination {
  total: number;
  page: number;
  limit: number;
  offset: number;
  total_pages: number;
}

export interface ManualFulfilmentOrdersResponse {
  success: boolean;
  orders: ManualFulfilmentOrder[];
  total_matched: number;
  pagination?: ManualFulfilmentPagination;
  queue_counts: Partial<Record<ManualFulfilmentQueueKey, number>> & Record<string, number>;
  domain_counts: Record<Exclude<ManualFulfilmentDomain, 'all'> | 'all', number> & Record<string, number>;
  staff_members: StaffAssigneeItem[];
  can_approve_completion: boolean;
}

// ===========================================================================
// Phase 7G — Confidential HAMBAK MANUAL Cost Management & External Price Audit
// ===========================================================================

export interface ManualCostTierItem {
  id: string;
  service_key: string;
  tier_key: string;
  tier_label: string;
  internal_cost: number;
  selling_price?: number | null;
  is_customer_selectable?: boolean;
  turnaround_min_value: number;
  turnaround_max_value: number | null;
  turnaround_unit: 'hours' | 'days';
  turnaround_label: string;
  sla_hours: number;
  is_default: boolean;
  display_order: number;
  manual_margin: number;
  manual_margin_percent: number;
  updated_by?: string | null;
  updated_at?: string | null;
}

export interface ManualCostServiceItem extends ServiceRoutingItem {
  is_priority_cost_service: boolean;
  priority_rank: number;
  turnaround_unit: 'hours' | 'days';
  manual_margin: number;
  manual_margin_percent: number;
  external_margin: number | null;
  external_margin_percent: number | null;
  cost_tiers: ManualCostTierItem[];
}

export interface ManualCostAuditLogItem {
  id: string;
  service_key: string;
  tier_key: string;
  tier_label?: string | null;
  action_type: string;
  previous_cost: number | null;
  new_cost: number | null;
  previous_sla_hours: number | null;
  new_sla_hours: number | null;
  previous_turnaround?: string | null;
  new_turnaround?: string | null;
  previous_turnaround_unit?: 'hours' | 'days' | string | null;
  new_turnaround_unit?: 'hours' | 'days' | string | null;
  previous_is_default?: boolean | null;
  new_is_default?: boolean | null;
  reason: string;
  actor_user_id?: string | null;
  actor_email?: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  ip_address?: string | null;
  created_at: string;
}

export interface ProviderServiceOptionPriceItem {
  id: string;
  provider_id: string;
  service_key: string;
  main_category: string;
  subcategory?: string | null;
  option_group: string;
  option_key: string;
  option_label: string;
  provider_endpoint?: string | null;
  provider_service_id?: string | null;
  provider_api_price: number | null;
  documented_price: number | null;
  wholesale_cost: number | null;
  customer_selling_price: number | null;
  has_customer_override?: boolean;
  failed_charge?: number;
  expected_profit?: number | null;
  margin_percent?: number | null;
  is_loss_making?: boolean;
  is_refundable?: boolean;
  is_active?: boolean;
  price_source: string;
  sync_status: string;
  notes?: string | null;
  last_verified_at?: string | null;
}

export interface ProviderPriceAuditItem {
  id: string;
  provider_id: string;
  provider_name: string;
  service_key: string;
  service_name: string;
  main_category?: string | null;
  provider_endpoint?: string | null;
  provider_service_id?: string | null;
  provider_cost: number | null;
  selling_price?: number | null;
  expected_profit?: number | null;
  margin_percent?: number | null;
  is_loss_making?: boolean;
  failed_charge?: number;
  price_verification_status?: string | null;
  price_verification_source?: string | null;
  price_source?: string | null;
  sync_status?: string | null;
  last_verified_at?: string | null;
  currency: string;
  availability_status: 'AVAILABLE' | 'NOT AVAILABLE' | 'ERROR' | string;
  last_successful_check_at?: string | null;
  last_checked_at?: string | null;
  retrieval_error?: string | null;
  raw_summary?: Record<string, any> | null;
  option_prices?: ProviderServiceOptionPriceItem[];
  option_count?: number;
  loss_option_count?: number;
  updated_at?: string | null;
}

export interface ProviderPriceAuditSummary {
  total_audited_items: number;
  available_count: number;
  not_available_count: number;
  error_count: number;
  loss_making_count?: number;
  total_options?: number;
  verified_options?: number;
  doc_only_options?: number;
  unverified_options?: number;
  mismatch_options?: number;
  loss_making_options?: number;
  last_checked_at?: string | null;
}

export interface ProviderPriceAuditResponse {
  success?: boolean;
  snapshots: ProviderPriceAuditItem[];
  summary: ProviderPriceAuditSummary;
}

export interface CustomerServiceOptionEntry {
  option_group: string;
  option_key: string;
  option_label: string;
  price: number;
  is_refundable: boolean;
}

export interface CustomerServiceOptionsGroup {
  service_key: string;
  service_name: string;
  category: string;
  base_price: number;
  fulfilment_type: 'instant' | 'standard' | string;
  options: CustomerServiceOptionEntry[];
}

export interface ProviderHealthSnapshotItem {
  provider_id: string;
  is_active: boolean;
  is_configured: boolean;
  is_online: boolean;
  balance_endpoint_supported: boolean;
  balance_status: 'sufficient' | 'insufficient' | 'unknown' | string;
  wallet_balance: number | null;
  health_status: string;
  http_status: number | null;
  latency_ms: number | null;
  last_error: string | null;
  last_checked_at: string | null;
}

export interface RoutingCapabilityRow {
  service_key: string;
  service_name: string;
  category_code: string;
  is_active: boolean;
  fulfilment_mode: string;
  primary_provider: string;
  primary_balance_status: string;
  primary_online: boolean;
  primary_option_stats?: {
    option_count: number;
    active_option_count: number;
    min_wholesale: number | null;
    max_wholesale: number | null;
  } | null;
  eligible_alternatives: Array<{
    provider_id: string;
    balance_status: string;
    is_online: boolean;
    is_configured: boolean;
  }>;
  fallback_eligible: boolean;
  customer_price: number;
  base_wholesale_cost: number;
  expected_margin: number | null;
}

export interface RoutingDecisionItem {
  id: string;
  reference: string | null;
  service_key: string;
  option_group: string | null;
  option_key: string | null;
  primary_provider: string | null;
  selected_provider: string | null;
  eligible_providers: string[];
  rejected_providers: Array<{ provider_id: string; code: string; reason: string }>;
  wholesale_cost: number | null;
  customer_price: number | null;
  expected_margin: number | null;
  balance_status: string;
  decision_status: string;
  attempt_status: string | null;
  failure_classification: string | null;
  reason: string | null;
  created_at: string;
}

export interface RoutingIntelligenceResponse {
  success?: boolean;
  message?: string;
  providers: ProviderHealthSnapshotItem[];
  capability_matrix: RoutingCapabilityRow[];
  recent_decisions: RoutingDecisionItem[];
  summary: {
    total_services: number;
    fallback_ready_services: number;
    manual_services: number;
    unknown_balance_providers: number;
    insufficient_balance_providers: number;
    recent_decision_count: number;
  };
  checked_at: string;
}

export interface ManualCostsOverviewResponse {
  success: boolean;
  services: ManualCostServiceItem[];
  providers: Array<{
    id: string;
    name: string;
    provider_type?: string;
    is_active?: boolean;
    is_configured?: boolean;
  }>;
  hambak_manual_active: boolean;
  audit_logs: ManualCostAuditLogItem[];
  provider_price_audit: ProviderPriceAuditResponse;
}

// ============================================================================
// NECO NCEE Registration Module (Phase 2 — Individual Registration)
// ============================================================================

export type NecoGeopoliticalZone = 'NC' | 'NE' | 'NW' | 'SE' | 'SS' | 'SW';

export interface NecoExamSessionItem {
  id: string;
  session_code: string;
  exam_year: number;
  title: string;
  age_cutoff_date?: string | null;
  registration_opens_at?: string | null;
  registration_closes_at?: string | null;
  late_registration_closes_at?: string | null;
  exam_date?: string | null;
  official_neco_fee?: number | null;
  individual_selling_price?: number | null;
  bulk_selling_price_per_candidate?: number | null;
  sla_hours?: number | null;
  status: 'draft' | 'open' | 'late_open' | 'closed' | 'archived' | string;
}

export interface NecoExamCentreItem {
  id: string;
  session_id: string;
  centre_code: string;
  centre_name: string;
  country: string;
  state: string;
  lga: string;
  max_capacity?: number | null;
  hambak_committed_count?: number;
  portal_status: string;
  is_active: boolean | number;
}

export interface NecoUnityCollegeItem {
  id: string;
  college_code: string;
  name: string;
  geopolitical_zone: NecoGeopoliticalZone;
  state: string;
  gender_policy?: string;
  is_active: boolean | number;
}

export interface NecoConfigResponse {
  success: boolean;
  services: Array<{
    id: string;
    service_key: string;
    name: string;
    description?: string;
    selling_price: number;
    fulfilment_mode: 'internal_manual' | string;
    provider_id: 'hambak_manual' | string;
    sla_hours?: number | null;
    is_active: boolean | number;
  }>;
  sessions: NecoExamSessionItem[];
  unity_colleges: NecoUnityCollegeItem[];
  exam_centres: NecoExamCentreItem[];
  pricing: {
    service_key: string;
    individual_price: number;
    currency: string;
    sla_target_hours: number;
  };
  disclosures: {
    manual_processing: boolean;
    manual_notice: string;
    timeline_notice: string;
  };
  fulfilment_policy: {
    fulfilment_mode: 'internal_manual' | string;
    provider_id: 'hambak_manual' | string;
    external_api_allowed: boolean;
    geopolitical_zones: NecoGeopoliticalZone[];
  };
}

export interface NecoSchoolChoiceInput {
  geopolitical_zone: NecoGeopoliticalZone;
  state: string;
  college_id: string;
}

export interface NecoCandidateApplication {
  id: string;
  application_reference: string;
  idempotency_key?: string | null;
  batch_id?: string | null;
  user_id: string;
  session_id: string;
  session_code?: string;
  session_title?: string;
  exam_year?: number;
  service_key: string;
  registration_type: 'individual' | 'school_bulk' | string;
  surname: string;
  first_name: string;
  middle_name?: string | null;
  gender: 'M' | 'F';
  date_of_birth: string;
  nin_masked?: string | null;
  nin_last4?: string | null;
  state_of_origin: string;
  lga_of_origin: string;
  residence_state?: string;
  residence_lga?: string;
  primary_school_name?: string;
  contact_address?: string | null;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  guardian_email?: string | null;
  disability_status: string;
  exam_country: string;
  exam_state: string;
  exam_lga: string;
  exam_neighbourhood?: string;
  exam_centre_id?: string | null;
  centre_name?: string | null;
  centre_code?: string | null;
  choice_nc_college_id?: string | null;
  choice_ne_college_id?: string | null;
  choice_nw_college_id?: string | null;
  choice_se_college_id?: string | null;
  choice_ss_college_id?: string | null;
  choice_sw_college_id?: string | null;
  choice_details?: Record<string, NecoUnityCollegeItem>;
  passport_document_ref?: string | null;
  passport_url?: string | null;
  declaration_accepted: boolean;
  declaration_accepted_at?: string | null;
  fulfilment_mode: 'internal_manual' | string;
  provider_id: 'hambak_manual' | string;
  validation_status: string;
  payment_status: 'unpaid' | 'paid' | 'refunded' | string;
  payment_reference?: string | null;
  paid_at?: string | null;
  refund_reference?: string | null;
  refunded_at?: string | null;
  cancelled_at?: string | null;
  unit_price: number;
  application_status: string;
  submitted_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface NecoStatusHistoryItem {
  id: string;
  previous_status?: string | null;
  new_status: string;
  actor_type: string;
  remarks?: string | null;
  metadata?: Record<string, any> | null;
  created_at: string;
}

export interface NecoPassportUploadResult {
  id: string;
  document_ref: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  width: number;
  height: number;
  sha256_hash: string;
  file_url: string;
}

// ============================================================================
// NECO NCEE Registration Module (Phase 3 — School Bulk Registration)
// ============================================================================

export type NecoSchoolType =
  | 'private_primary'
  | 'public_primary'
  | 'tutorial_centre'
  | 'registered_agent';

export interface NecoSchoolProfile {
  id: string;
  user_id: string;
  school_name: string;
  school_type: NecoSchoolType | string;
  registration_number?: string | null;
  principal_name?: string | null;
  contact_person: string;
  phone_number: string;
  email: string;
  country: string;
  state: string;
  lga: string;
  address: string;
  verification_status: 'unverified' | 'verified' | 'rejected' | string;
  created_at?: string;
  updated_at?: string;
}

export interface NecoBatchKpi {
  total_candidates: number;
  valid_count: number;
  needs_passport_count: number;
  invalid_count: number;
  completed_count: number;
  pending_count: number;
  processing_count: number;
  query_required_count: number;
  unmatched_passports_count: number;
  duplicate_photo_warnings: number;
  estimated_total_amount: number;
}

export interface NecoBatchSummary {
  id: string;
  batch_reference: string;
  user_id: string;
  school_profile_id: string;
  school_name?: string;
  session_id: string;
  session_code?: string;
  session_title?: string;
  exam_year?: number;
  service_key: string;
  registration_type: 'school_bulk' | string;
  batch_title: string;
  candidate_count: number;
  paid_candidate_count: number;
  completed_candidate_count: number;
  failed_or_cancelled_count: number;
  total_amount: number;
  total_refunded: number;
  fulfilment_mode: 'internal_manual' | string;
  provider_id: 'hambak_manual' | string;
  sla_due_at?: string | null;
  payment_reference?: string | null;
  status: string;
  claimed_by?: string | null;
  assigned_to?: string | null;
  awaiting_admin_review?: boolean;
  submitted_at?: string | null;
  cancelled_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface NecoCandidateValidationErrorItem {
  field: string;
  message: string;
}

export interface NecoBatchCandidateItem extends NecoCandidateApplication {
  row_number?: number;
  serial_no?: string | null;
  has_nin?: boolean;
  passport_filename?: string | null;
  passport_sha256?: string | null;
  validation_errors?: Array<NecoCandidateValidationErrorItem | string> | null;
  neco_exam_number?: string | null;
  result_document_ref?: string | null;
}

export interface NecoExcelPreviewRow {
  excel_row_number: number;
  serial_no?: string | null;
  surname: string;
  first_name: string;
  middle_name?: string | null;
  gender: string;
  date_of_birth: string;
  nin_masked?: string | null;
  state_of_origin: string;
  lga_of_origin: string;
  primary_school_name: string;
  exam_centre_id?: string | null;
  exam_centre_code?: string;
  passport_filename?: string | null;
  validation_status: 'valid' | 'needs_passport' | 'invalid' | string;
  status: 'valid' | 'invalid';
  errors: Array<NecoCandidateValidationErrorItem | string>;
}

export interface NecoExcelImportResponse {
  success: boolean;
  message?: string;
  mode: 'preview' | 'commit';
  format: 'xlsx' | 'csv' | string;
  total_rows?: number;
  imported_count?: number;
  valid_count: number;
  invalid_count: number;
  needs_passport_count?: number;
  auto_matched_passports?: number;
  rows?: NecoExcelPreviewRow[];
  batch?: NecoBatchSummary;
  kpi?: NecoBatchKpi;
  candidates?: NecoBatchCandidateItem[];
}

export interface NecoUnmatchedPassportItem {
  id: string;
  document_ref: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  sha256_hash?: string | null;
  file_url: string;
  created_at?: string;
}

export interface NecoBatchPassportUploadResultItem {
  original_name: string;
  document_id?: string;
  file_url?: string;
  sha256_hash?: string;
  status: 'matched' | 'unmatched' | 'rejected';
  match_tier?: number;
  matched_candidate_id?: string;
  matched_candidate_ref?: string;
  matched_candidate_name?: string;
  duplicate_warning?: string | null;
  error?: string;
}

export interface NecoBatchPassportUploadResponse {
  success: boolean;
  message?: string;
  uploaded_count: number;
  matched_count: number;
  unmatched_count: number;
  rejected_count: number;
  duplicate_warnings: string[];
  results: NecoBatchPassportUploadResultItem[];
  unmatched_passports: NecoUnmatchedPassportItem[];
  kpi: NecoBatchKpi;
  candidates: NecoBatchCandidateItem[];
}

export interface NecoBatchReportCandidateItem {
  row_number: number;
  serial_no?: string | null;
  application_reference: string;
  surname: string;
  first_name: string;
  middle_name: string;
  full_name: string;
  gender: string;
  date_of_birth: string;
  nin_masked: string;
  state_of_origin: string;
  lga_of_origin: string;
  primary_school_name: string;
  exam_centre_code: string;
  exam_centre_name: string;
  choice_nc_code: string;
  choice_ne_code: string;
  choice_nw_code: string;
  choice_se_code: string;
  choice_ss_code: string;
  choice_sw_code: string;
  passport_status: 'uploaded' | 'missing' | string;
  validation_status: string;
  payment_status: string;
  unit_price: number;
  application_status: string;
  neco_exam_number: string;
  result_available: boolean;
}

export interface NecoBatchReportResponse {
  success: boolean;
  school_profile: NecoSchoolProfile | null;
  batch: NecoBatchSummary;
  summary: NecoBatchKpi;
  candidates: NecoBatchReportCandidateItem[];
  generated_at: string;
}

export interface NecoCentreAvailabilityQuote {
  id: string;
  centre_code: string | null;
  centre_name: string;
  state?: string;
  lga?: string;
  portal_status?: string;
  max_capacity?: number | null;
  committed_count?: number;
  remaining_slots: number | null;
  needed_slots: number;
  available: boolean;
  reason?: string | null;
}

export interface NecoIndividualQuote {
  registration_type: 'individual';
  candidate_id: string;
  application_reference: string;
  session_id: string;
  session_title: string;
  payment_status: string;
  application_status: string;
  candidate_count: number;
  unit_price: number;
  total_amount: number;
  currency: string;
  wallet_balance: number;
  wallet_status: string;
  has_sufficient_balance: boolean;
  shortfall: number;
  centre: NecoCentreAvailabilityQuote | null;
  eligible: boolean;
  can_pay: boolean;
  issues: string[];
  fulfilment_mode: 'internal_manual';
}

export interface NecoIneligibleCandidateQuote {
  candidate_id: string;
  application_reference: string;
  candidate_name: string;
  issues: string[];
}

export interface NecoBatchCheckoutQuote {
  registration_type: 'school_bulk';
  batch_id: string;
  batch_reference: string;
  batch_title?: string | null;
  total_in_batch: number;
  selected_count: number;
  eligible_count: number;
  eligible_candidate_ids: string[];
  ineligible_count: number;
  ineligible_candidates: NecoIneligibleCandidateQuote[];
  missing_candidate_ids: string[];
  already_paid_candidate_ids: string[];
  will_split_batch: boolean;
  unit_price: number;
  total_amount: number;
  currency: string;
  wallet_balance: number;
  wallet_status: string;
  has_sufficient_balance: boolean;
  shortfall: number;
  centres: NecoCentreAvailabilityQuote[];
  all_centres_available: boolean;
  can_pay: boolean;
  fulfilment_mode: 'internal_manual';
}

export interface NecoPaymentReceiptItem {
  id: string;
  candidate_id: string;
  batch_id: string | null;
  application_reference: string;
  serial_no: string | null;
  candidate_name: string;
  unit_price: number;
  application_status: string;
  payment_status: string;
  refund_status: 'none' | 'refunded';
  refund_reference: string | null;
  refunded_at: string | null;
  exam_centre_code: string | null;
  exam_centre_name: string | null;
  exam_state: string | null;
}

export interface NecoPaymentReceipt {
  id: string;
  payment_reference: string;
  registration_type: 'individual' | 'school_bulk';
  batch_id: string | null;
  batch_reference: string | null;
  batch_title: string | null;
  batch_status: string | null;
  source_batch_id: string | null;
  transaction_id: string | null;
  candidate_count: number;
  unit_price?: number;
  total_amount: number;
  refunded_amount: number;
  currency: string;
  status: 'pending' | 'successful' | 'partially_refunded' | 'refunded' | 'failed';
  fulfilment_mode?: 'internal_manual';
  paid_at: string | null;
  refunded_at: string | null;
  created_at: string | null;
  items?: NecoPaymentReceiptItem[];
  idempotent_replay?: boolean;
  wallet_balance_after?: number;
}

export interface NecoCancellationResult {
  candidate_id?: string;
  application_reference?: string;
  batch_id?: string;
  batch_reference?: string;
  payment_reference: string;
  refund_reference: string;
  refund_amount: number;
  candidates_refunded?: number;
  slots_released?: number;
  wallet_balance_after: number | null;
  status: 'refunded';
  already_refunded: boolean;
  cancelled_at: string;
}

// --- NECO NCEE Phase 5: Admin Manual Processing & Fulfilment ---
export interface NecoAdminQueueKpis {
  total: number;
  individual_count: number;
  bulk_count: number;
  pending_count: number;
  in_progress_count: number;
  query_required_count: number;
  pending_verification_count: number;
  ready_for_approval_count: number;
  completed_count: number;
  rejected_or_refunded_count: number;
  unassigned_count: number;
  sla_breached_count: number;
  total_paid_candidates: number;
  total_completed_candidates: number;
}

export interface NecoAdminBatchSummary {
  id: string;
  batch_reference: string;
  user_id: string;
  school_profile_id: string | null;
  session_id: string;
  session_title: string | null;
  session_code: string | null;
  exam_year: number | null;
  service_key: string;
  registration_type: 'individual' | 'school_bulk';
  batch_title: string | null;
  school_name: string | null;
  school_type: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  primary_candidate_name: string | null;
  primary_candidate_ref: string | null;
  candidate_count: number;
  paid_candidate_count: number;
  completed_candidate_count: number;
  failed_or_cancelled_count: number;
  uploaded_photocard_count: number;
  pending_verification_count: number;
  verified_candidate_count: number;
  query_candidate_count: number;
  total_amount: number;
  total_refunded: number;
  total_portal_cost?: number;
  total_internal_cost?: number;
  estimated_margin?: number;
  fulfilment_mode: string;
  provider_id: string;
  routing_snapshot: Record<string, unknown> | null;
  sla_due_at: string | null;
  sla_breached: boolean;
  payment_reference: string | null;
  fulfilment_reference: string | null;
  remita_rrr: string | null;
  neco_quota_reference: string | null;
  quota_slots_purchased: number | null;
  status: string;
  claimed_by: string | null;
  claimed_at: string | null;
  assigned_by: string | null;
  assigned_to: string | null;
  assigned_staff_name: string | null;
  assigned_at: string | null;
  assignment_accepted_at: string | null;
  awaiting_admin_review: boolean;
  result_verification_status: 'none' | 'pending_verification' | 'verified' | 'rejected';
  result_verified_by: string | null;
  result_verified_at: string | null;
  result_verification_notes: string | null;
  completion_approved_by: string | null;
  completion_approved_at: string | null;
  clarification_deadline: string | null;
  requested_corrections: string | null;
  admin_notes: string | null;
  document_review_checklist: Record<string, unknown> | null;
  submitted_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancellation_reason: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface NecoAdminCandidateChoice {
  id: string;
  college_code: string | null;
  name: string;
  state: string;
  gender_policy: string;
}

export interface NecoAdminResultDocument {
  id: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  sha256_hash: string;
  version_number: number;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  verification_status: 'pending_verification' | 'verified' | 'rejected' | 'superseded' | string;
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  verification_notes: string | null;
  release_status: 'locked' | 'released' | 'revoked' | string;
  released_at: string | null;
  created_at: string | null;
  can_actor_verify: boolean;
}

export interface NecoAdminCandidateDetail {
  id: string;
  application_reference: string;
  batch_id: string;
  row_number: number;
  surname: string;
  first_name: string;
  middle_name: string | null;
  full_name: string;
  gender: 'M' | 'F';
  date_of_birth: string;
  nin_last4: string | null;
  state_of_origin: string;
  lga_of_origin: string;
  primary_school_name: string;
  contact_address: string;
  guardian_name: string | null;
  guardian_phone: string | null;
  guardian_email: string | null;
  disability_status: string;
  exam_country: string;
  exam_state: string;
  exam_lga: string;
  exam_centre_id: string | null;
  exam_centre: {
    id: string;
    centre_code: string | null;
    centre_name: string | null;
    state: string | null;
    lga: string | null;
    max_capacity: number | null;
    hambak_committed_count: number;
    portal_status: string | null;
  } | null;
  choices: Record<'NC' | 'NE' | 'NW' | 'SE' | 'SS' | 'SW', NecoAdminCandidateChoice | null>;
  passport_document_ref: string | null;
  passport_url: string | null;
  result_document_ref: string | null;
  photocard_url: string | null;
  result_document: NecoAdminResultDocument | null;
  payment_reference: string | null;
  payment_status: 'unpaid' | 'paid' | 'refunded';
  paid_at: string | null;
  unit_price: number;
  portal_cost?: number;
  internal_cost?: number;
  validation_status: string;
  application_status: string;
  neco_exam_number: string | null;
  result_verification_status: 'none' | 'pending_verification' | 'verified' | 'rejected';
  result_verified_by: string | null;
  result_verified_at: string | null;
  result_verification_notes: string | null;
  completion_approved_by: string | null;
  completion_approved_at: string | null;
  clarification_note: string | null;
  refund_reference: string | null;
  refunded_at: string | null;
  updated_at: string | null;
}

export interface NecoAdminBatchDetailResponse {
  success?: boolean;
  message?: string;
  batch: NecoAdminBatchSummary;
  school: {
    id: string;
    school_name: string | null;
    school_type: string | null;
    registration_number: string | null;
    principal_name: string | null;
    contact_person: string | null;
    phone_number: string | null;
    email: string | null;
    state: string | null;
    lga: string | null;
    address: string | null;
  } | null;
  candidates: NecoAdminCandidateDetail[];
  payments: Array<{
    id: string;
    payment_reference: string;
    registration_type: string;
    candidate_count: number;
    total_amount: number;
    refunded_amount: number;
    portal_cost_total?: number;
    internal_cost_total?: number;
    transaction_id: string | null;
    status: string;
    paid_at: string | null;
    refunded_at: string | null;
    created_at: string | null;
  }>;
  notes: Array<{
    id: string;
    author_id: string;
    author_name: string;
    category: string;
    content: string;
    created_at: string;
  }>;
  assignment_history: Array<{
    id: string;
    action: string;
    previous_assignee_id: string | null;
    new_assignee_id: string | null;
    new_assignee_name: string | null;
    actor_id: string;
    actor_name: string;
    reason: string | null;
    created_at: string;
  }>;
  assignable_staff: Array<{
    id: string;
    full_name: string;
    email: string;
    role: string;
  }>;
  can_view_financial_costs: boolean;
  is_senior_approver: boolean;
}

export interface NecoAdminQueueResponse {
  success?: boolean;
  orders: NecoAdminBatchSummary[];
  total: number;
  limit: number;
  offset: number;
  can_view_financial_costs: boolean;
  is_supervisor: boolean;
  is_senior_approver: boolean;
  kpis: NecoAdminQueueKpis;
}

// =========================================================================
// NECO NCEE PHASE 6: CUSTOMER & SCHOOL TRACKING, DOCUMENTS & NOTIFICATIONS
// =========================================================================

export interface NecoTrackingCandidate {
  id: string;
  application_reference: string;
  batch_id: string | null;
  batch_reference: string | null;
  row_number: number;
  registration_type: 'individual' | 'school_bulk' | string;
  candidate_name: string;
  surname: string;
  first_name: string;
  middle_name: string | null;
  gender: string;
  date_of_birth: string;
  exam_year: number | null;
  session_title: string | null;
  exam_state: string;
  exam_centre_code: string | null;
  exam_centre_name: string | null;
  payment_status: string;
  payment_reference: string | null;
  paid_at: string | null;
  unit_price: number;
  application_status: string;
  neco_exam_number: string | null;
  clarification_note: string | null;
  cancellation_reason: string | null;
  refund_reference: string | null;
  submitted_at: string | null;
  updated_at: string | null;
  completed_at: string | null;
  latest_status_update: string;
  photocard_released: boolean;
  document_version: number | null;
  document_mime_type: string | null;
  document_released_at: string | null;
  photocard_download_url: string | null;
  download_count: number;
  last_downloaded_at: string | null;
}

export interface NecoTrackingBatchTotals {
  total_registered: number;
  paid_candidates: number;
  unpaid_candidates: number;
  completed_candidates: number;
  outstanding_candidates: number;
  in_progress_candidates: number;
  query_required_candidates: number;
  rejected_cancelled_candidates: number;
  released_photocards_count: number;
  progress_percent: number;
  is_partially_completed: boolean;
  is_fully_completed: boolean;
  batch_completion_state:
    | 'empty'
    | 'closed'
    | 'draft'
    | 'in_progress'
    | 'query_required'
    | 'partially_completed'
    | 'completed'
    | string;
}

export interface NecoTrackingBatch {
  id: string;
  batch_reference: string;
  batch_title: string | null;
  exam_year: number | null;
  session_title: string | null;
  status: string;
  payment_reference: string | null;
  total_amount: number;
  total_refunded: number;
  requested_corrections: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  totals: NecoTrackingBatchTotals;
  report_json_url: string;
  report_csv_url: string;
  photocards_zip_url: string | null;
  candidates: NecoTrackingCandidate[];
}

export interface NecoTrackingOverviewResponse {
  success?: boolean;
  summary: {
    total_candidates: number;
    individual_count: number;
    school_batch_count: number;
    paid_candidates: number;
    in_progress_candidates: number;
    query_required_candidates: number;
    completed_candidates: number;
    rejected_cancelled_candidates: number;
    released_photocards_count: number;
  };
  school_profile: {
    id: string;
    school_name: string;
    school_type: string;
    registration_number: string | null;
    state: string | null;
    lga: string | null;
    verification_status: string;
  } | null;
  individual_applications: NecoTrackingCandidate[];
  school_batches: NecoTrackingBatch[];
}

export interface NecoNotificationItem {
  id: string;
  event_type:
    | 'application_received'
    | 'payment_confirmed'
    | 'processing_started'
    | 'additional_info_required'
    | 'registration_completed'
    | 'photocard_available'
    | 'update'
    | string;
  event_key: string | null;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error' | string;
  action_link: string | null;
  is_read: boolean;
  created_at: string | null;
}

export interface NecoAdminSessionRecord extends NecoExamSessionItem {
  internal_fulfilment_cost_per_candidate?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface NecoAdminSessionPayload {
  id?: string;
  session_code: string;
  exam_year: number;
  title: string;
  age_cutoff_date?: string | null;
  registration_opens_at?: string | null;
  registration_closes_at?: string | null;
  late_registration_closes_at?: string | null;
  exam_date?: string | null;
  official_neco_fee?: number | null;
  individual_selling_price?: number | null;
  bulk_selling_price_per_candidate?: number | null;
  internal_fulfilment_cost_per_candidate?: number | null;
  sla_hours?: number;
  status: 'draft' | 'open' | 'late_open' | 'closed' | 'archived' | string;
}

export interface NecoAdminUnityCollegePayload {
  id?: string;
  college_code?: string;
  name: string;
  geopolitical_zone: NecoGeopoliticalZone;
  state: string;
  gender_policy?: 'coed' | 'boys' | 'girls' | string;
  is_active?: boolean;
}

export interface NecoAdminExamCentrePayload {
  session_id: string;
  centre_code: string;
  centre_name: string;
  country?: string;
  state: string;
  lga: string;
  max_capacity?: number | null;
  portal_status: 'open' | 'nearly_full' | 'full_locked' | 'inactive' | string;
  is_active?: boolean;
}

// ============================================================================
// Centralized Service Availability, Incident Alerts & Web Push Types
// ============================================================================

export interface ServiceAvailabilityItem {
  service_domain: string;
  service_key: string;
  service_name: string;
  provider_id?: string | null;
  customer_price?: number | null;
  provider_cost?: number | null;
  margin?: number | null;
  db_active: boolean;
  admin_status: string;
  provider_status: string;
  effective_status: string;
  bucket: 'available' | 'unavailable' | 'suspended' | 'provider_error' | 'pending_activation' | 'discontinued';
  customer_visible: boolean;
  can_activate: boolean;
  pricing_allowed: boolean;
  config_valid: boolean;
  block_reasons: string[];
  consecutive_failures: number;
  failure_threshold: number;
  total_failures: number;
  total_successes: number;
  last_failure_at?: string | null;
  last_failure_code?: string | null;
  last_failure_reason?: string | null;
  last_success_at?: string | null;
  last_health_check_at?: string | null;
  recovery_detected_at?: string | null;
  admin_reason?: string | null;
  updated_by_name?: string | null;
  updated_at?: string | null;
  network?: string;
  plan_type?: string;
  provider_plan_id?: string | number | null;
  fulfilment_mode?: string;
}

export interface ServiceAvailabilityEventItem {
  id: string;
  service_domain: string;
  service_key: string;
  event_type: string;
  previous_status?: string | null;
  new_status?: string | null;
  provider_id?: string | null;
  failure_code?: string | null;
  summary?: string | null;
  actor_id?: string | null;
  actor_name?: string | null;
  metadata_json?: string | null;
  created_at: string;
}

export interface ServiceAvailabilityOverview {
  catalog_version: string;
  counts: {
    total: number;
    available: number;
    unavailable: number;
    suspended: number;
    provider_error: number;
    pending_activation: number;
    discontinued: number;
  };
  total_filtered: number;
  items: ServiceAvailabilityItem[];
  recent_events: ServiceAvailabilityEventItem[];
  priority_watch?: {
    locked_loss_plans: string[];
    monitored_route_errors: string[];
  };
}

export interface AvailabilityIncidentItem {
  id: string;
  incident_code: string;
  service_domain: string;
  service_key: string;
  service_name: string;
  provider_id?: string | null;
  network_or_category?: string | null;
  event_type: string;
  incident_status: 'OPEN' | 'PENDING_ACTIVATION' | 'RESOLVED';
  severity: 'critical' | 'warning' | 'info' | string;
  effective_status?: string | null;
  failure_code?: string | null;
  failure_summary?: string | null;
  impact_note?: string | null;
  action_url?: string | null;
  affected_customers_count: number;
  admin_notified_count: number;
  customer_notified_count: number;
  is_read: boolean | number;
  opened_at?: string | null;
  last_event_at?: string | null;
  recovered_at?: string | null;
  resolved_at?: string | null;
}

export interface AvailabilityNotificationDeliveryItem {
  id: string;
  incident_id?: string | null;
  audience: string;
  recipient_name?: string | null;
  recipient_contact?: string | null;
  channel: string;
  event_type: string;
  service_domain?: string | null;
  service_key?: string | null;
  title: string;
  status: string;
  attempts: number;
  max_attempts: number;
  error_message?: string | null;
  next_retry_at?: string | null;
  sent_at?: string | null;
  created_at: string;
}

export interface AvailabilityNotificationSettings {
  channels: {
    in_app: boolean;
    email: boolean;
    whatsapp: boolean;
    sms: boolean;
  };
  channel_capabilities?: Record<string, { configured: boolean; label: string; note: string }>;
  notify_admins_on_incident: boolean;
  notify_admins_email: boolean;
  notify_customers_on_unavailable: boolean;
  notify_customers_on_restored: boolean;
  notify_customers_email: boolean;
  cooldown_minutes: number;
  reminder_interval_minutes: number;
  customer_lookback_days: number;
  low_balance_threshold: number;
  max_retry_attempts: number;
}

export interface AvailabilityNotificationOverview {
  counts: {
    active_incidents: number;
    newly_unavailable: number;
    recovered: number;
    pending_activation: number;
    auth_failures: number;
    repeated_errors: number;
    unread_count: number;
    total_incidents: number;
    total_deliveries: number;
    sent_deliveries: number;
    failed_deliveries: number;
  };
  incidents: AvailabilityIncidentItem[];
  deliveries: AvailabilityNotificationDeliveryItem[];
  settings: AvailabilityNotificationSettings;
}

export interface CustomerPushDevice {
  id: string;
  platform: string;
  device_label: string;
  is_active: boolean | number;
  last_success_at?: string | null;
  created_at: string;
}

export interface AdminPushStats {
  vapid_ready: boolean;
  subscriptions: {
    total: number;
    active: number;
    subscribed_users: number;
    android: number;
    ios: number;
    desktop: number;
  };
  deliveries: {
    total: number;
    sent: number;
    failed: number;
    expired: number;
    pending: number;
  };
  recent_errors: Array<{
    id: string;
    user_id: string;
    title: string;
    category: string;
    http_status: number;
    status: string;
    attempts: number;
    error_message?: string | null;
    created_at: string;
  }>;
}






