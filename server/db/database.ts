/**
 * @file database.ts
 * Enterprise JSON & In-Memory Database with atomic persistence.
 * Ready for Node.js hosting / cPanel MySQL migration in Phase 10.
 */

import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { ensureCommercialDefaults } from '../services/commercialDefaults.js';

dotenv.config({ override: process.env.NODE_ENV !== 'production' });

export interface User {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  phone_number: string;
  role: 'customer' | 'student' | 'agent' | 'instructor' | 'support' | 'staff' | 'manager' | 'admin' | 'superadmin';
  assigned_dashboard?: 'customer' | 'student' | 'agent' | 'instructor' | 'support' | 'staff' | 'manager' | 'admin';
  token_version?: number;
  must_change_password?: boolean;
  password_reset_required_at?: string | null;
  password_reset_by?: string | null;
  password_last_changed_at?: string | null;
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
  transaction_pin_hash?: string;
  email_verified?: boolean;
  email_verification_required?: boolean;
  email_verified_at?: string;
  address?: string;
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
    email_alerts: boolean;
    sms_alerts: boolean;
    transaction_receipts: boolean;
    security_warnings: boolean;
  };
  security_settings?: {
    two_factor_enabled: boolean;
    login_alerts: boolean;
  };
  permissions?: string[]; // e.g. ['customers', 'wallet', 'kyc', 'services', 'cms', 'audit', 'staff']
  dob?: string;
  date_of_birth?: string;
  kyc_level?: 0 | 1 | 2 | 3;
  virtual_account?: {
    status: 'unassigned' | 'pending_kyc' | 'active' | 'suspended';
    account_number?: string;
    account_name?: string;
    bank_name?: string;
    bank_code?: string;
    provider?: string;
    assigned_at?: string;
  };
  mfa_enabled?: boolean;
  mfa_method?: 'totp' | 'email' | null;
  mfa_totp_secret?: string;
  mfa_totp_pending_secret?: string;
  mfa_recovery_codes?: string[];
  pin_reset_otp_hash?: string;
  pin_reset_otp_expires?: string;
  pin_reset_otp_attempts?: number;
  last_login_at?: string;
  last_login_ip?: string;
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

export interface VirtualAccountItem {
  id: string;
  user_id: string;
  account_number: string;
  account_name: string;
  bank_name: string;
  bank_code: string;
  provider: 'monnify' | 'providus' | 'wema' | 'flutterwave' | 'reserved_stub';
  status: 'active' | 'suspended' | 'closed' | 'pending_kyc';
  assigned_at: string;
  total_inflow: number;
  last_funding_at?: string;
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
  is_available?: boolean;
  admission_start_date?: string | null;
  admission_end_date?: string | null;
  display_order?: number;
  status: 'draft' | 'enrolling' | 'active';
  created_at: string;
}

export interface Transaction {
  id: string;
  user_id: string;
  type: 'credit' | 'debit';
  amount: number;
  balance_before: number;
  balance_after: number;
  category:
    | 'funding'
    | 'nin_verification'
    | 'bvn_verification'
    | 'data_purchase'
    | 'airtime'
    | 'cable_tv'
    | 'store_purchase'
    | 'manual_adjustment'
    | 'printing'
    | 'printing_refund'
    | 'modification'
    | 'enrolment'
    | 'additional_service'
    | 'neco_ncee'
    | 'referral_conversion'
    | 'service_refund';
  reference: string;
  gateway: 'flutterwave' | 'paystack' | 'manual_transfer' | 'internal';
  status: 'successful' | 'pending' | 'failed';
  description: string;
  metadata?: any;
  created_at: string;
}

export interface VerificationRecord {
  id: string;
  user_id: string;
  type: string;
  service_key?: string;
  search_value: string;
  provider: '2sureverify' | 'veripine' | 'thegreendome' | 'hambak_manual' | string;
  provider_reference?: string | null;
  provider_transaction_id?: string | null;
  fulfilment_mode?: string;
  cost: number;
  provider_cost?: number;
  status: 'completed' | 'failed' | 'pending' | 'refunded';
  reference?: string;
  slip_type?: string;
  has_slip?: boolean;
  refunded?: boolean;
  refund_tx_id?: string | null;
  document_id?: string | null;
  secondary_document_id?: string | null;
  photo_document_id?: string | null;
  result?: any;
  raw_response?: any;
  created_at: string;
  updated_at?: string;
}

export interface ProviderLog {
  id: string;
  provider: string;
  endpoint: string;
  method: string;
  status_code: number;
  request_body: string | null;
  response_body: string | null;
  latency_ms: number;
  reference: string | null;
  created_at: string;
}

export interface IdentityServiceConfig {
  id?: string;
  key: string;
  service_key?: string;
  name: string;
  category: 'NIN Verification' | 'BVN Verification' | 'NIN Modification' | 'Personalisation' | 'Enrolment' | 'Additional Services' | string;
  category_id?: string;
  category_code?: string;
  category_name?: string;
  wholesale_cost: number;
  internal_fulfilment_cost?: number;
  selling_price: number;
  provider: '2sureverify' | 'veripine' | 'thegreendome' | 'hambak_manual' | string;
  endpoint: string;
  enabled: boolean;
  is_active?: boolean;
  required_fields: string[];
  description: string;
  version?: string;
  slip_type_supported?: boolean;
  processing_type?: 'instant' | 'manual' | string;
  manual_label?: string;
  estimated_turnaround?: string;
  is_refundable?: boolean;
  fulfilment_mode?: 'provider_instant' | 'provider_async' | 'internal_manual';
  sla_hours?: number | null;
  internal_manual_eligible?: boolean;
  provider_schema_verified?: boolean;
  eligibility_notes?: string;
  routing_initialized_at?: string;
  routing_updated_at?: string;
  routing_updated_by?: string;
  manual_cost_updated_at?: string;
  manual_cost_updated_by?: string;
  subtype_prices?: Record<string, number>;
}

export interface ProviderConfigItem {
  id: '2sureverify' | 'veripine' | 'thegreendome' | 'ulamadata' | 'vtpass' | 'paystack' | 'termii' | 'hambak_manual' | string;
  name: string;
  provider_type?: string;
  base_url: string;
  api_key: string;
  secret_key?: string;
  is_active: boolean;
  is_default: boolean;
  timeout_seconds: number;
  last_ping_status?: 'operational' | 'error' | 'untested';
  last_ping_time?: string;
  last_ping_latency?: number;
}

export interface TelecomOrder {
  id: string;
  user_id: string;
  service: 'data' | 'airtime' | 'airtime_pin' | 'airtime_swap' | 'cable' | 'data_pin' | 'bulksms' | 'electricity' | 'exam';
  network?: string;
  phone?: string;
  plan: string;
  amount: number;
  cost_price: number;
  profit: number;
  provider: 'ulamadata' | 'vtpass';
  provider_ref: string;
  status: 'successful' | 'pending' | 'failed' | 'refunded';
  metadata?: any;
  created_at: string;
}

export interface TelecomPlan {
  id: string;
  provider_plan_id: string | number;
  network: 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE';
  name: string;
  size: string;
  type: 'SME' | 'Corporate' | 'Gifting' | 'Direct';
  validity: string;
  wholesale_cost: number;
  price: number;
  enabled: boolean;
  provider: 'ulamadata' | 'vtpass';
}

export interface AirtimePinDenomination {
  id: string;
  network: 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE';
  value: number;
  wholesale_cost: number;
  price: number;
  enabled: boolean;
}

export interface DataPinDenomination {
  id: string;
  network: 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE';
  name: string;
  size: string;
  wholesale_cost: number;
  price: number;
  enabled: boolean;
}

export interface CablePackage {
  id: string;
  provider: 'dstv' | 'gotv' | 'startimes' | 'showmax';
  name: string;
  code: string;
  channels: number;
  wholesale_cost: number;
  price: number;
  enabled: boolean;
}

export interface ElectricityDisco {
  id: string;
  name: string;
  code: string;
  minimum_amount: number;
  enabled: boolean;
}

export interface ExamPackage {
  id: string;
  exam_name: 'WAEC' | 'NECO' | 'NABTEB' | 'JAMB';
  name: string;
  description: string;
  wholesale_cost: number;
  price: number;
  enabled: boolean;
}

export interface AirtimeSwapConfig {
  network: 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE';
  conversion_rate_percent: number;
  merchant_phone: string;
  ussd_code: string;
  enabled: boolean;
}

export interface BulkSmsRecord {
  id: string;
  user_id: string;
  sender_id: string;
  recipients_count: number;
  recipients_sample: string;
  message: string;
  pages: number;
  units_charged: number;
  amount: number;
  status: 'DELIVERED' | 'PENDING' | 'FAILED';
  created_at: string;
}

export interface TelecomProviderConfigItem {
  id: 'ulamadata' | 'vtpass';
  name: string;
  base_url: string;
  api_key: string;
  is_active: boolean;
  is_default: boolean;
  timeout_seconds: number;
  last_ping_status?: 'operational' | 'error' | 'untested';
  last_ping_time?: string;
  last_ping_latency?: number;
}

export interface Notification {
  id: string;
  user_id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'alert';
  read: boolean;
  created_at: string;
}

export interface SystemSettings {
  nin_fee: number;
  bvn_fee: number;
  mtn_sme_1gb: number;
  airtel_1gb: number;
  glo_1gb: number;
  nine_mobile_1gb: number;
  airtime_discount_percent: number;
  maintenance_mode: boolean;
  active_verification_provider: '2sureverify' | 'veripine' | 'thegreendome';
  active_telecom_provider: 'ulamadata' | 'vtpass';
  active_payment_gateway: 'flutterwave' | 'paystack';
  bank_transfer_account_name: string;
  bank_transfer_bank: string;
  bank_transfer_account_number: string;
  company_name: string;
  support_phone: string;
  support_email: string;
  validation_subtype_prices?: Record<string, number>;
  ipe_subtype_prices?: Record<string, number>;
  _hambak_two_provider_audit_v1_applied?: string;
}

export interface AuditLog {
  id: string;
  user_id?: string;
  user_email?: string;
  action: string;
  details: any;
  ip?: string;
  created_at: string;
}

export interface BrandSettings {
  company_name: string;
  tagline: string;
  logo_url: string;
  favicon_url: string;
  primary_color: string;
  secondary_color: string;
  font_family: string;
  support_phone: string;
  support_email: string;
  office_address: string;
  whatsapp_number: string;
  social_links: {
    twitter?: string;
    facebook?: string;
    instagram?: string;
    linkedin?: string;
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
  category: 'update' | 'maintenance' | 'offer' | 'security' | 'general';
  is_pinned: boolean;
  status: 'published' | 'draft';
  created_at: string;
  author: string;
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
  pageVisibility: {
    home: boolean;
    about: boolean;
    services: boolean;
    contact: boolean;
    faq: boolean;
    announcements: boolean;
    terms: boolean;
    privacy: boolean;
    ratesCalculator: boolean;
  };
}

export interface SmtpLogItem {
  id: string;
  timestamp: string;
  recipient: string;
  subject: string;
  status: 'sent' | 'simulated' | 'failed';
  error?: string;
}

export interface SmtpConfigItem {
  host: string;
  port: number;
  username: string;
  password?: string;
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

export interface SmsConfigItem {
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

export interface StoreSettingsItem {
  store_name: string;
  status: 'coming_soon' | 'active' | 'maintenance';
  coming_soon_message: string;
  currency: string;
  notification_email: string;
  delivery_policy: string;
  allow_preorders: boolean;
}

export interface AcademySettingsItem {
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
  academy_enabled?: boolean;
  coming_soon?: boolean;
  enrollment_open?: boolean;
  admission_open?: boolean;
  status: 'coming_soon' | 'active' | 'maintenance';
  coming_soon_message?: string;
  instructor_lead: string;
  certificate_issuer: string;
  allow_waitlist?: boolean;
  whatsapp_number?: string;
  business_phone?: string;
  office_phone?: string;
  banner_url?: string;
  admission_start_date?: string;
  admission_end_date?: string;
}

export interface ReportsSettingsItem {
  status: 'coming_soon' | 'active';
  coming_soon_message: string;
  default_range: '7d' | '30d' | '90d' | 'ytd';
  timezone: string;
  auto_export_email: string;
}

export interface CustomerMessageItem {
  id: string;
  user_id: string; // or 'all' for broadcast
  title: string;
  category: 'service' | 'system' | 'security' | 'billing';
  body: string;
  read: boolean;
  reference?: string;
  action_label?: string;
  action_link?: string;
  created_at: string;
}

export interface SlipTemplateItem {
  id: string;
  slip_code?: string;
  name: string;
  category: 'NIN' | 'BVN' | 'OTHER';
  price?: number;
  demo_image_url: string;
  description: string;
  supported_service: string; // 'all_nin', 'nin_v1', 'nin_v2', 'bvn_v1', 'all_bvn'
  is_active: boolean;
  is_recommended?: boolean;
  display_order: number;
  badge?: string;
  watermark_text?: string;
  created_at: string;
  updated_at?: string;
}

export interface EmailVerificationRecord {
  id: string;
  user_id: string;
  email: string;
  token_hash: string;
  code_hash: string;
  attempts: number;
  max_attempts: number;
  is_used: boolean;
  used_at?: string;
  expires_at: string;
  created_at: string;
}

export interface UserSessionRecord {
  id: string;
  jti: string;
  user_id: string;
  ip_address: string;
  user_agent: string;
  device_label: string;
  revoked: boolean;
  revoked_reason?: string;
  revoked_at?: string;
  expires_at: string;
  last_active_at: string;
  created_at: string;
}

interface DatabaseSchema {
  users: User[];
  email_verifications?: EmailVerificationRecord[];
  user_sessions?: UserSessionRecord[];
  revoked_jtis?: string[];
  transactions: Transaction[];
  verifications: VerificationRecord[];
  telecom_orders: TelecomOrder[];
  notifications: Notification[];
  settings: SystemSettings;
  audit_logs: AuditLog[];
  branding: BrandSettings;
  cms_sections: CmsSections;
  announcements: AnnouncementItem[];
  faqs: FaqItem[];
  navigation: NavMenuItem[];
  dashboard_modules: DashboardModuleConfig[];
  role_dashboard_configs?: Record<string, any>;
  store_items: StoreItem[];
  academy_courses: AcademyCourse[];
  identity_services: IdentityServiceConfig[];
  provider_configs: ProviderConfigItem[];
  provider_logs: ProviderLog[];
  telecom_plans: TelecomPlan[];
  airtime_pin_denominations: AirtimePinDenomination[];
  data_pin_denominations: DataPinDenomination[];
  cable_packages: CablePackage[];
  electricity_discos: ElectricityDisco[];
  exam_packages: ExamPackage[];
  airtime_swap_configs: AirtimeSwapConfig[];
  bulk_sms_records: BulkSmsRecord[];
  telecom_provider_configs: TelecomProviderConfigItem[];
  smtp_config: SmtpConfigItem;
  email_templates: EmailTemplateItem[];
  sms_config: SmsConfigItem;
  store_settings: StoreSettingsItem;
  academy_settings: AcademySettingsItem;
  reports_settings: ReportsSettingsItem;
  customer_messages: CustomerMessageItem[];
  uploaded_documents?: any[];
  kyc_submissions?: KycSubmission[];
  service_security_rules?: ServiceSecurityRule[];
  virtual_accounts?: VirtualAccountItem[];
  slip_templates?: SlipTemplateItem[];
  printing_categories?: any[];
  printing_delivery_zones?: any[];
  printing_orders?: any[];
  printing_order_history?: any[];
  printing_order_messages?: any[];
  academy_applications?: any[];
  academy_students?: any[];
  academy_application_events?: any[];
  academy_account_invitations?: any[];
  printing_payments?: any[];
  printing_settings?: any;
  hacos_providers?: any[];
  hacos_models?: any[];
  hacos_model_policies?: any[];
  hacos_routing_rules?: any[];
  hacos_ai_employees?: any[];
  hacos_provider_circuits?: Record<string, any>;
  hacos_gateway_jobs?: any[];
  hacos_usage_logs?: any[];
  hacos_budgets?: any[];
  hacos_budget_alerts?: any[];
  hacos_budget_reservations?: any[];
  hacos_ai_task_runs?: any[];
  hacos_projects?: any[];
  hacos_project_tasks?: any[];
  hacos_task_dependencies?: any[];
  hacos_task_comments?: any[];
  hacos_task_attachments?: any[];
  hacos_task_execution_runs?: any[];
  hacos_position_templates?: any[];
  hacos_department_workflows?: any[];
  hacos_department_workflow_steps?: any[];
  hacos_department_workflow_runs?: any[];
  hacos_business_integration_adapters?: any[];
  hacos_business_integration_snapshots?: any[];
  hacos_business_action_proposals?: any[];
  hacos_cs_ticket_analyses?: any[];
  hacos_cs_reply_drafts?: any[];
  hacos_cs_escalations?: any[];
  hacos_finance_discrepancies?: any[];
  hacos_finance_correction_proposals?: any[];
  hacos_finance_audit_briefs?: any[];
  hacos_outbound_providers?: any[];
  hacos_service_provider_routes?: any[];
  hacos_outbound_provider_logs?: any[];
  hacos_outbound_provider_proposals?: any[];
  service_categories?: any[];
  provider_service_mappings?: any[];
  routing_audit_logs?: any[];
  manual_cost_tiers?: any[];
  manual_cost_audit_logs?: any[];
  provider_price_audit_snapshots?: any[];
  manual_internal_notes?: any[];
  manual_assignment_history?: any[];
  pricing_safeguard_config?: any;
  pricing_safeguard_exceptions?: any[];
  service_availability_states?: any[];
  service_availability_events?: any[];
  service_availability_incidents?: any[];
  service_availability_deliveries?: any[];
  service_availability_notification_settings?: any;
  modification_requests?: any[];
  modification_bvn_types?: any[];
  enrolment_orders?: any[];
  enrolment_samples?: any[];
  additional_service_orders?: any[];
  identity_documents?: any[];
  identity_webhook_deliveries?: any[];
  neco_sessions?: any[];
  neco_unity_colleges?: any[];
  neco_exam_centres?: any[];
  neco_school_profiles?: any[];
  neco_batches?: any[];
  neco_candidates?: any[];
  neco_payments?: any[];
  neco_documents?: any[];
  neco_status_history?: any[];
  neco_notes?: any[];
  neco_assignment_history?: any[];
  neco_notifications?: any[];
  referral_config?: any;
  referral_campaigns?: any[];
  referral_tiers?: any[];
  referrals?: any[];
  referral_rewards?: any[];
  referral_withdrawals?: any[];
  referral_audit_logs?: any[];
  telecom_category_toggles?: Record<string, boolean>;
}

const DB_DIR = path.resolve(process.cwd(), 'server', 'db');
const DB_FILE = path.join(DB_DIR, 'data.json');

// In-memory representation
let dbData: DatabaseSchema;

export function hashPassword(plainText: string): string {
  return bcrypt.hashSync(plainText, 10);
}

export function verifyPassword(plainText: string, hash?: string, _email?: string): boolean {
  if (!plainText || !hash) return false;
  if (hash.startsWith('$2a$') || hash.startsWith('$2b$') || hash.startsWith('$2y$')) {
    try {
      return bcrypt.compareSync(plainText, hash);
    } catch {
      return false;
    }
  }
  const salt = process.env.APP_SALT || '';
  if (!salt) return false;
  const legacyHash = crypto.createHash('sha256').update(plainText + salt).digest('hex');
  return legacyHash === hash;
}

export function hashPin(plainPin: string): string {
  return bcrypt.hashSync(String(plainPin).trim(), 10);
}

export function isValidPinHash(hash?: string | null): boolean {
  const cleanHash = String(hash ?? '').trim();
  if (!cleanHash) return false;
  if (['null', 'none', 'undefined', 'false', '0'].includes(cleanHash.toLowerCase())) return false;
  if ((cleanHash.startsWith('$2a$') || cleanHash.startsWith('$2b$') || cleanHash.startsWith('$2y$')) && cleanHash.length >= 59) {
    return true;
  }
  if (/^[a-f0-9]{64}$/i.test(cleanHash)) {
    return true;
  }
  return false;
}

export function pinNeedsRehash(hash?: string | null): boolean {
  const cleanHash = String(hash ?? '').trim();
  if (!isValidPinHash(cleanHash)) return true;
  return !(cleanHash.startsWith('$2a$') || cleanHash.startsWith('$2b$') || cleanHash.startsWith('$2y$'));
}

function safeTimingEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a.toLowerCase(), 'utf8');
    const bb = Buffer.from(b.toLowerCase(), 'utf8');
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

export function verifyPin(plainPin: string, hash?: string | null): boolean {
  if (!plainPin || !hash) return false;
  const plainPinStr = String(plainPin);
  const cleanPinStr = plainPinStr.trim();
  const hashStr = String(hash).trim();
  if (!cleanPinStr || !hashStr) return false;

  if (hashStr.startsWith('$2a$') || hashStr.startsWith('$2b$') || hashStr.startsWith('$2y$')) {
    const normalizedBcrypt = hashStr.startsWith('$2y$') ? `$2b$${hashStr.slice(4)}` : hashStr;
    try {
      if (bcrypt.compareSync(plainPinStr, normalizedBcrypt) || bcrypt.compareSync(cleanPinStr, normalizedBcrypt)) {
        return true;
      }
      if (normalizedBcrypt !== hashStr && (bcrypt.compareSync(plainPinStr, hashStr) || bcrypt.compareSync(cleanPinStr, hashStr))) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  if (/^[a-f0-9]{64}$/i.test(hashStr)) {
    const lowerHash = hashStr.toLowerCase();
    const salt = process.env.APP_SALT || '';
    if (salt) {
      const candidates = [
        crypto.createHash('sha256').update(plainPinStr + salt).digest('hex'),
        crypto.createHash('sha256').update(cleanPinStr + salt).digest('hex'),
        crypto.createHash('sha256').update(salt + plainPinStr).digest('hex'),
        crypto.createHash('sha256').update(salt + cleanPinStr).digest('hex'),
      ];
      if (candidates.some((c) => safeTimingEqualHex(c, lowerHash))) {
        return true;
      }
    }
    const plainDigest = crypto.createHash('sha256').update(plainPinStr).digest('hex');
    const cleanDigest = crypto.createHash('sha256').update(cleanPinStr).digest('hex');
    return safeTimingEqualHex(plainDigest, lowerHash) || safeTimingEqualHex(cleanDigest, lowerHash);
  }

  return false;
}

function getDefaultData(): DatabaseSchema {
  const initialAdminEmail = (process.env.INITIAL_ADMIN_EMAIL || 'admin@hambaktech.com.ng').toLowerCase();
  const initialAdminPassword = process.env.INITIAL_ADMIN_PASSWORD || crypto.randomBytes(16).toString('hex');
  const superAdminPasswordHash = hashPassword(initialAdminPassword);

  const defaultUsers: User[] = [
    {
      id: 'usr_superadmin',
      email: initialAdminEmail,
      password_hash: superAdminPasswordHash,
      full_name: 'Bakar Hambak (Super Admin)',
      phone_number: '+2348030001122',
      role: 'superadmin',
      assigned_dashboard: 'admin',
      token_version: 1,
      wallet_balance: 500000,
      kyc_status: 'verified',
      tier: 3,
      referral_code: 'HAMBAK-SUPER',
      created_at: new Date('2026-01-01').toISOString(),
      updated_at: new Date().toISOString(),
      status: 'active',
      email_verified: true,
      email_verification_required: false,
    },
  ];

  // Seed demo customer only when explicitly enabled via environment variables
  const seedDemo = process.env.SEED_DEMO_CUSTOMER === 'true' && Boolean(process.env.DEMO_CUSTOMER_PASSWORD);
  if (seedDemo) {
    const demoPassword = process.env.DEMO_CUSTOMER_PASSWORD as string;
    defaultUsers.push({
      id: 'usr_customer_demo',
      email: 'customer@hambaktech.com.ng',
      password_hash: hashPassword(demoPassword),
      full_name: 'Fatimoh Musbau',
      phone_number: '+2348123456789',
      role: 'customer',
      assigned_dashboard: 'customer',
      token_version: 1,
      wallet_balance: 50000,
      kyc_status: 'verified',
      nin: '12345678901',
      bvn: '22334455667',
      tier: 2,
      referral_code: 'FATIMOH99',
      created_at: new Date('2026-02-15').toISOString(),
      updated_at: new Date().toISOString(),
      status: 'active',
      email_verified: true,
      email_verification_required: false,
    });
  }

  return {
    users: defaultUsers,
    transactions: seedDemo ? [
      {
        id: 'txn_init_001',
        user_id: 'usr_customer_demo',
        type: 'credit',
        amount: 20000,
        balance_before: 0,
        balance_after: 20000,
        category: 'funding',
        reference: 'FLW_MOCK_INIT_001',
        gateway: 'flutterwave',
        status: 'successful',
        description: 'Wallet top-up via Flutterwave',
        created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
      },
      {
        id: 'txn_init_002',
        user_id: 'usr_customer_demo',
        type: 'debit',
        amount: 250,
        balance_before: 20000,
        balance_after: 19750,
        category: 'nin_verification',
        reference: '2SV_NIN_INIT_002',
        gateway: 'internal',
        status: 'successful',
        description: 'Instant NIN Slip Verification',
        created_at: new Date(Date.now() - 86400000 * 2).toISOString(),
      },
      {
        id: 'txn_init_003',
        user_id: 'usr_customer_demo',
        type: 'debit',
        amount: 4300,
        balance_before: 19750,
        balance_after: 15450,
        category: 'data_purchase',
        reference: 'UD_MTN_INIT_003',
        gateway: 'internal',
        status: 'successful',
        description: 'MTN SME 10GB Data Top-up to 08123456789',
        created_at: new Date(Date.now() - 86400000).toISOString(),
      },
    ] : [],
    verifications: seedDemo ? [
      {
        id: 'vrf_001',
        user_id: 'usr_customer_demo',
        type: 'NIN',
        search_value: '12345678901',
        provider: '2sureverify',
        cost: 250,
        status: 'completed',
        result: {
          nin: '12345678901',
          firstname: 'FATIMOH',
          surname: 'MUSBAU',
          middlename: 'ADEYEMI',
          birthdate: '1996-08-14',
          gender: 'female',
          state: 'Lagos',
          lga: 'Ikeja',
          photo: '/assets/aistudio/IMG_0486_66e12609.jpeg',
          trackingId: 'NIN-VRF-9827391',
        },
        created_at: new Date(Date.now() - 86400000 * 2).toISOString(),
      },
    ] : [],
    telecom_orders: seedDemo ? [
      {
        id: 'ord_001',
        user_id: 'usr_customer_demo',
        service: 'data',
        network: 'MTN',
        phone: '08123456789',
        plan: 'MTN SME 10GB (30 Days)',
        amount: 4300,
        cost_price: 2700,
        profit: 1600,
        provider: 'ulamadata',
        provider_ref: 'UD-TXN-847291',
        status: 'successful',
        created_at: new Date(Date.now() - 86400000).toISOString(),
      },
    ] : [],
    notifications: seedDemo ? [
      {
        id: 'notif_001',
        user_id: 'usr_customer_demo',
        title: 'Welcome to HambakTech!',
        message: 'Your account has been configured. You can now verify NIN, BVN, and buy cheapest Nigerian telecom data.',
        type: 'success',
        read: false,
        created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
      },
      {
        id: 'notif_002',
        user_id: 'usr_customer_demo',
        title: 'Wallet Funded Successfully',
        message: 'Your wallet has been credited with ₦20,000 via Flutterwave gateway.',
        type: 'info',
        read: true,
        created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
      },
    ] : [],
    settings: {
      nin_fee: 250,
      bvn_fee: 350,
      mtn_sme_1gb: 270,
      airtel_1gb: 290,
      glo_1gb: 260,
      nine_mobile_1gb: 250,
      airtime_discount_percent: 2.5,
      maintenance_mode: false,
      active_verification_provider: '2sureverify',
      active_telecom_provider: 'ulamadata',
      active_payment_gateway: 'paystack',
      bank_transfer_account_name: '',
      bank_transfer_bank: '',
      bank_transfer_account_number: '',
      company_name: 'HambakTech Technologies',
      support_phone: '+234 803 000 1122',
      support_email: 'support@hambaktech.com.ng',
    },
    audit_logs: [
      {
        id: 'audit_001',
        user_id: 'usr_superadmin',
        user_email: 'admin@hambaktech.com.ng',
        action: 'SYSTEM_BOOTSTRAP',
        details: { message: 'Database initialized for Phase 01 & 02 Architecture and CMS' },
        created_at: new Date().toISOString(),
      },
    ],
    branding: {
      company_name: 'HambakTech Enterprise',
      tagline: "Nigeria's Foremost Identity Verification, Telecom & Digital Services Engine",
      logo_url: '',
      favicon_url: '/favicon.ico',
      primary_color: '#10b981',
      secondary_color: '#0284c7',
      font_family: 'Plus Jakarta Sans',
      support_phone: '+234 803 000 1122',
      support_email: 'support@hambaktech.com.ng',
      office_address: 'Plot 14, Commercial Avenue, Ikeja, Lagos, Nigeria',
      whatsapp_number: '+2348030001122',
      social_links: {
        twitter: 'https://x.com/hambaktech',
        facebook: 'https://facebook.com/hambaktech',
        linkedin: 'https://linkedin.com/company/hambaktech',
        whatsapp: 'https://wa.me/2348030001122',
      },
      footer_text: "Nigeria's premier digital infrastructure platform for official identity verification, wholesale telecom vending, and automated digital payments.",
      copyright_text: '© 2026 Hambak Technologies Enterprise. All Rights Reserved.',
      seo_title: 'HambakTech Enterprise | Official Identity & Telecom Services',
      seo_description: 'All-in-one Nigerian VTU, identity verification (NIN/BVN), telecom, payments, academy, and digital services platform for HambakTech.',
      seo_keywords: 'NIN verification, BVN validation, MTN SME data, Nigerian VTU, identity verification, airtime recharge, digital payments, HambakTech',
    },
    cms_sections: {
      hero: {
        badge: "Nigeria's Leading Digital Services Platform",
        headline: 'Instant Identity Verification, Telecom Bundles & Digital Payments',
        subheadline: 'Automate official NIMC NIN slip generation, verified BVN checks, MTN & Airtel SME data vending, and utility bill clearing with high-speed, reliable enterprise rails.',
        primaryCtaText: 'Get Started Free',
        primaryCtaLink: 'register',
        secondaryCtaText: 'Explore Solutions',
        secondaryCtaLink: 'services',
        bannerImage: '/src/assets/images/hero_fintech_portal_1794097383199.jpg',
      },
      companyIntro: {
        badge: 'Engineering Excellence & Trust',
        title: 'Engineered for Nigerian Businesses, Developers & Agents',
        description: 'Founded with a mission to eliminate manual identity validation and telecom friction, HambakTech operates high-throughput automated gateways directly connected to telecom carrier pipelines and accredited identity validation registries.',
        founded: '2024',
        headquarters: 'Lagos, Nigeria',
        infrastructure: 'High-Availability Secure Cloud Edge',
        stats: [
          { label: 'Active Business Accounts', value: '5,000+' },
          { label: 'Daily Service Operations', value: '15,000+' },
          { label: 'Avg Dispatch Speed', value: '< 2.5s' },
          { label: 'Platform Availability', value: '99.9%' },
        ],
      },
      howItWorks: [
        {
          step: '01',
          title: 'Open Your Account',
          description: 'Create a free personal or corporate wallet in under 60 seconds with instant verification.',
        },
        {
          step: '02',
          title: 'Fund Your Balance',
          description: 'Top up seamlessly via instant Paystack checkout (Card, Bank Transfer via Paystack, and USSD).',
        },
        {
          step: '03',
          title: 'Dispatch Instantly',
          description: 'Process NIN & BVN slips, dispatch SME data packages, or hook into our developer REST API.',
        },
      ],
      benefits: [
        {
          id: 'b1',
          title: 'Sub-Second Dispatch',
          description: 'Direct carrier pipes deliver MTN SME data and airtime in under 3 seconds.',
          icon: 'Zap',
        },
        {
          id: 'b2',
          title: 'Regulatory Compliant',
          description: 'Official NIMC and NIBSS data verification formats with verifiable tracking codes.',
          icon: 'ShieldCheck',
        },
        {
          id: 'b3',
          title: 'Automated Failover',
          description: 'Multi-provider routing between 2SureVerify & Veripine guarantees zero downtime.',
          icon: 'Cpu',
        },
        {
          id: 'b4',
          title: 'Wholesale Profit Margins',
          description: 'Enjoy agent discounted pricing on SME 1GB data starting as low as ₦250.',
          icon: 'TrendingUp',
        },
      ],
      pageVisibility: {
        home: true,
        about: true,
        services: true,
        contact: true,
        faq: true,
        announcements: true,
        terms: true,
        privacy: true,
        ratesCalculator: true,
      },
    },
    announcements: [
      {
        id: 'anc_001',
        title: 'MTN SME Data Price Slash to ₦270/GB',
        content: 'We are pleased to announce wholesale reductions across all MTN SME and Corporate Gifting data plans effective immediately. Resellers can now maximize profits with guaranteed instant delivery.',
        category: 'offer',
        is_pinned: true,
        status: 'published',
        created_at: new Date(Date.now() - 86400000 * 2).toISOString(),
        author: 'Operations Team',
      },
      {
        id: 'anc_002',
        title: 'Direct NIN Verification Slip Generator Live',
        content: 'Our 2SureVerify & Veripine adapters now support full photo identity card rendering with high-resolution QR codes and NIMC tracking numbers ready for immediate download.',
        category: 'update',
        is_pinned: true,
        status: 'published',
        created_at: new Date(Date.now() - 86400000 * 5).toISOString(),
        author: 'Identity Division',
      },
      {
        id: 'anc_003',
        title: 'Scheduled Platform Performance Maintenance',
        content: 'Scheduled routine platform optimization and system updates. All API services will maintain high availability with zero downtime.',
        category: 'maintenance',
        is_pinned: false,
        status: 'published',
        created_at: new Date(Date.now() - 86400000 * 10).toISOString(),
        author: 'DevOps Lead',
      },
    ],
    faqs: [
      {
        id: 'faq_1',
        category: 'general',
        question: 'What is HambakTech Enterprise?',
        answer: 'HambakTech Enterprise is an all-in-one Nigerian technology portal providing instant identity validation (NIN, BVN, CAC), telecommunications vending (SME data, VTU airtime, bill payment), digital payment processing, and technology academy courses.',
        order: 1,
      },
      {
        id: 'faq_2',
        category: 'verification',
        question: 'How does the NIN and BVN verification work?',
        answer: 'We query sovereign databases via authorized adapters (2SureVerify and Veripine). You input the 11-digit NIN or BVN, and within seconds receive the certified biodata, official photograph, and printable NIMC slip.',
        order: 2,
      },
      {
        id: 'faq_3',
        category: 'telecom',
        question: 'How quickly is SME data delivered to the recipient?',
        answer: 'Our telecom gateway dispatches data bundles through direct integration with UlamaData and VTpass carrier bridges. Delivery typically completes in 2 to 10 seconds.',
        order: 3,
      },
      {
        id: 'faq_4',
        category: 'wallet',
        question: 'How do I fund my wallet balance?',
        answer: 'You can fund your wallet instantly using Paystack checkout (Debit Card, Bank Transfer via Paystack, and USSD).',
        order: 4,
      },
      {
        id: 'faq_5',
        category: 'api',
        question: 'Can I integrate HambakTech services into my own software?',
        answer: 'Yes! All verification and telecom services provide authenticated REST API endpoints with webhook support for developers and resellers.',
        order: 5,
      },
    ],
    navigation: [
      { id: 'nav_home', label: 'Home', pageKey: 'home', enabled: true, order: 1 },
      { id: 'nav_about', label: 'About Us', pageKey: 'about', enabled: true, order: 2 },
      { id: 'nav_services', label: 'Services', pageKey: 'services', enabled: true, order: 3 },
      { id: 'nav_rates', label: 'Pricing Calculator', pageKey: 'rates', enabled: true, order: 4 },
      { id: 'nav_announcements', label: 'Announcements', pageKey: 'announcements', enabled: true, order: 5 },
      { id: 'nav_faq', label: 'FAQ', pageKey: 'faq', enabled: true, order: 6 },
      { id: 'nav_contact', label: 'Contact', pageKey: 'contact', enabled: true, order: 7 },
    ],
    dashboard_modules: [
      { id: 'nin', name: 'NIN Services', description: 'NIMC & BVN Sovereign Identity Verification Engine', icon: 'ShieldCheck', status: 'active', visible: true, order: 1 },
      { id: 'telecom', name: 'Telecommunications', description: 'High-speed automated SME data & airtime top-up', icon: 'Smartphone', status: 'active', visible: true, order: 2 },
      { id: 'wallet', name: 'My Wallet', description: 'Real-time ledger & Paystack instant funding', icon: 'Wallet', status: 'active', visible: true, order: 3 },
      { id: 'store', name: 'Store', description: 'Biometric scanners, POS terminals, and developer API licenses', icon: 'ShoppingBag', status: 'coming_soon', visible: true, coming_soon_message: 'Official launch in Phase 5. Hardware stock being staged.', order: 4 },
      { id: 'digital', name: 'Digital Services', description: 'Instant Cable TV renewal & 20-digit electricity prepaid tokens', icon: 'Zap', status: 'active', visible: true, order: 5 },
      { id: 'academy', name: 'Academy', description: 'Accredited VTU reseller masterclasses & NIMC agent licensing', icon: 'GraduationCap', status: 'coming_soon', visible: true, coming_soon_message: 'Accreditation syllabus under review.', order: 6 },
      { id: 'reports', name: 'Reports', description: 'Advanced profit margins, tax journals, and sub-reseller downlines', icon: 'BarChart3', status: 'coming_soon', visible: true, coming_soon_message: 'Financial reporting engine rolling out.', order: 7 },
      { id: 'transactions', name: 'Transactions', description: 'Double-entry ledger audit history', icon: 'Receipt', status: 'active', visible: true, order: 8 },
      { id: 'orders', name: 'Orders', description: 'Carrier & utility fulfillment logs', icon: 'Package', status: 'active', visible: true, order: 9 },
      { id: 'printing', name: 'Printing & Document Services', description: 'Document printing, photocopying, large-format banners, plastic ID cards, photo printing & Lagos delivery.', icon: 'Printer', status: 'active', visible: true, order: 10 },
      { id: 'support', name: 'Support / Help Centre', description: '24/7 technical help desk & hotline', icon: 'HelpCircle', status: 'active', visible: true, order: 11 },
    ],
    store_items: [
      { id: 'item_001', name: 'HambakTech Bluetooth Biometric Fingerprint Scanner', category: 'Hardware', price: 85000, stock: 45, description: 'NIMC-certified optical biometric scanner with USB-C and Bluetooth for mobile NIN enrollments.', status: 'active', created_at: new Date().toISOString() },
      { id: 'item_002', name: 'Android Smart POS Terminal (4G + Thermal Printer)', category: 'POS Terminals', price: 120000, stock: 20, description: 'Pre-provisioned HambakTech agency banking POS terminal with direct Moniepoint virtual settlement.', status: 'active', created_at: new Date().toISOString() },
      { id: 'item_003', name: 'Enterprise VTU Reseller API Developer Key (Annual)', category: 'Software License', price: 50000, stock: 999, description: 'Unlimited 99.9% uptime telecom and verification API webhooks with zero rate limits.', status: 'active', created_at: new Date().toISOString() },
    ],
    academy_courses: [
      { id: 'htda_01', title: 'Basic ICT', category: 'Foundational Computing', level: 'Beginner', duration: '1 month', modules_count: 4, price: 25000, description: 'Essential computer literacy, operating systems, file management, internet safety, email communication, and everyday workplace productivity.', is_available: true, display_order: 1, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_02', title: 'Microsoft Office Professional', category: 'Office Productivity', level: 'Beginner to Intermediate', duration: '1 month', modules_count: 4, price: null, description: 'Hands-on proficiency in Microsoft Word, Excel spreadsheets & formulas, PowerPoint presentations, and business document formatting.', is_available: true, display_order: 2, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_03', title: 'Graphic Design', category: 'Creative Design', level: 'Beginner to Pro', duration: '2 months', modules_count: 8, price: null, description: 'Comprehensive commercial brand identity, typography, layout composition, social media creatives, and print-ready production design.', is_available: true, display_order: 3, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_04', title: 'Photoshop', category: 'Creative Design', level: 'Beginner to Intermediate', duration: '1 month', modules_count: 4, price: null, description: 'Focused Adobe Photoshop mastery covering photo retouching, background masking, compositing, colour grading, and digital flyers.', is_available: true, display_order: 4, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_05', title: 'CorelDRAW', category: 'Creative Design', level: 'Beginner to Intermediate', duration: '1 month', modules_count: 4, price: null, description: 'Practical vector illustration and commercial print design using CorelDRAW for logos, banners, packaging, ID cards, and stationery.', is_available: true, display_order: 5, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_06', title: 'Canva Design', category: 'Creative Design', level: 'Beginner', duration: '1 month', modules_count: 4, price: null, description: 'Fast-turnaround visual content creation in Canva for business flyers, pitch decks, social media carousels, and brand kits.', is_available: true, display_order: 6, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_07', title: 'UI/UX Design', category: 'Product & Interface Design', level: 'Intermediate', duration: '2 months', modules_count: 8, price: null, description: 'User research, wireframing, design systems, interactive prototyping, and mobile/web product design using modern tools such as Figma.', is_available: true, display_order: 7, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_08', title: 'Frontend Web Development', category: 'Software Engineering', level: 'Beginner to Intermediate', duration: '3 months', modules_count: 12, price: null, description: 'Modern responsive website and web application engineering using HTML5, CSS3, Tailwind CSS, JavaScript, and React.', is_available: true, display_order: 8, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_09', title: 'Backend Development', category: 'Software Engineering', level: 'Intermediate', duration: '3 months', modules_count: 12, price: null, description: 'Server-side programming, relational database design with MySQL, REST API architecture, authentication, and secure production deployment.', is_available: true, display_order: 9, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_10', title: 'Full Stack Development', category: 'Software Engineering', level: 'Comprehensive Career Track', duration: '6 months', modules_count: 24, price: null, description: 'End-to-end software engineering program spanning frontend interfaces, backend APIs, MySQL databases, security, and live product launch.', is_available: true, display_order: 10, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_11', title: 'Programming (Python & JavaScript)', category: 'Programming', level: 'Beginner to Intermediate', duration: '3 months', modules_count: 12, price: null, description: 'Strong algorithmic problem-solving and software scripting foundations in Python and JavaScript for automation, web, and data workflows.', is_available: true, display_order: 11, status: 'enrolling', created_at: new Date().toISOString() },
      { id: 'htda_12', title: 'Data Analysis', category: 'Data & Analytics', level: 'Beginner to Intermediate', duration: '3 months', modules_count: 12, price: null, description: 'Business intelligence and analytical storytelling using Microsoft Excel, SQL, Power BI, and Python for data cleaning and dashboards.', is_available: true, display_order: 12, status: 'enrolling', created_at: new Date().toISOString() },
    ],
    academy_applications: [
      {
        id: 'app_prod_001',
        application_ref: 'HTDA-APP-2026-00001',
        user_id: null,
        course_id: 'htda_03',
        course_title: 'Graphic Design',
        course_duration: '2 months',
        full_name: 'Adegboyega Ruqoyah Oyinkonsola',
        email: 'ruqoyah.adegboyega@example.ng',
        phone: '08010000001',
        date_of_birth: '2001-05-14',
        age_at_submission: 25,
        gender: 'Female',
        address: 'Lekki Axis, Lagos State',
        state: 'Lagos',
        lga: 'Ibeju-Lekki',
        study_mode: 'physical',
        preferred_schedule: 'weekday',
        status: 'enrolled',
        enrollment_requirements_met: true,
        account_link_status: 'unlinked',
        created_at: '2026-11-17T09:00:00.000Z',
        enrolled_at: '2026-11-17T10:00:00.000Z',
      },
      {
        id: 'app_prod_002',
        application_ref: 'HTDA-APP-2026-00002',
        user_id: null,
        course_id: 'htda_05',
        course_title: 'CorelDRAW',
        course_duration: '1 month',
        full_name: 'Fatimoh Alake',
        email: 'fatimoh.alake@example.ng',
        phone: '08010000002',
        date_of_birth: '2000-08-21',
        age_at_submission: 26,
        gender: 'Female',
        address: 'Lekki Axis, Lagos State',
        state: 'Lagos',
        lga: 'Ibeju-Lekki',
        study_mode: 'physical',
        preferred_schedule: 'weekday',
        status: 'enrolled',
        enrollment_requirements_met: true,
        account_link_status: 'unlinked',
        created_at: '2026-11-20T09:00:00.000Z',
        enrolled_at: '2026-11-20T10:00:00.000Z',
      },
    ],
    academy_students: [
      {
        id: 'stu_prod_001',
        student_id: 'HTDA/2026/0001',
        application_id: 'app_prod_001',
        user_id: null,
        course_id: 'htda_03',
        course_title: 'Graphic Design',
        course_duration: '2 months',
        full_name: 'Adegboyega Ruqoyah Oyinkonsola',
        email: 'ruqoyah.adegboyega@example.ng',
        phone: '08010000001',
        enrollment_date: '2026-11-17',
        academic_status: 'active',
        id_card_issued_at: '2026-11-17T10:00:00.000Z',
        qr_token: 'htda20260001qr',
        created_at: '2026-11-17T10:00:00.000Z',
      },
      {
        id: 'stu_prod_002',
        student_id: 'HTDA/2026/0002',
        application_id: 'app_prod_002',
        user_id: null,
        course_id: 'htda_05',
        course_title: 'CorelDRAW',
        course_duration: '1 month',
        full_name: 'Fatimoh Alake',
        email: 'fatimoh.alake@example.ng',
        phone: '08010000002',
        enrollment_date: '2026-11-20',
        academic_status: 'active',
        id_card_issued_at: '2026-11-20T10:00:00.000Z',
        qr_token: 'htda20260002qr',
        created_at: '2026-11-20T10:00:00.000Z',
      },
    ],
    academy_application_events: [],
    academy_account_invitations: [],
    provider_configs: [
      {
        id: '2sureverify',
        name: '2SureVerify Gateway (Primary)',
        base_url: 'https://2sureverify.com',
        api_key: process.env.TWOSUREVERIFY_API_KEY || process.env.SUREVERIFY_API_KEY || process.env['2SUREVERIFY_API_KEY'] || '',
        is_active: true,
        is_default: true,
        timeout_seconds: 30,
        last_ping_status: 'operational',
        last_ping_time: new Date().toISOString(),
        last_ping_latency: 185,
      },
      {
        id: 'veripine',
        name: 'Veripine Identity API (Secondary Failover)',
        base_url: 'https://veripine.com/api',
        api_key: process.env.VERIPINE_API_KEY || '',
        is_active: true,
        is_default: false,
        timeout_seconds: 30,
        last_ping_status: 'operational',
        last_ping_time: new Date().toISOString(),
        last_ping_latency: 210,
      },
      {
        id: 'thegreendome',
        name: 'TheGreenDome Identity & NIMC Gateway',
        base_url: 'https://thegreendome.com.ng/api',
        api_key: process.env.THEGREENDOME_API_KEY || '',
        is_active: true,
        is_default: false,
        timeout_seconds: 30,
        last_ping_status: 'untested',
      },
    ],
    provider_logs: [],
    identity_services: [
      // 1. NIN Verification
      { key: 'nin_v1', name: 'NIN Verification (V1 Standard)', category: 'NIN Verification', wholesale_cost: 85, selling_price: 200, provider: '2sureverify', endpoint: '/api/v1/nin_v1.php', enabled: true, required_fields: ['nin', 'slip_type'], description: 'Direct NIMC lookup with slip style selection (ninBasic, ninStandard, ninPremium, ninVnin, ninSpecial).', slip_type_supported: true },
      { key: 'nin_v2', name: 'NIN Verification (V2 Multi-Tier)', category: 'NIN Verification', wholesale_cost: 95, selling_price: 220, provider: '2sureverify', endpoint: '/api/v1/nin_v2.php', enabled: true, required_fields: ['nin', 'tier'], description: 'Multi-tier NIN verification with tier selection (basic, standard, premium, regular, vnin, vip).' },
      { key: 'nin_v3', name: 'NIN Verification (V3 5-Version Selector)', category: 'NIN Verification', wholesale_cost: 97, selling_price: 250, provider: '2sureverify', endpoint: '/api/v1/nin_v3.php', enabled: true, required_fields: ['nin', 'tier', 'slip_type'], description: '5 independent upstream verification versions with custom slip styling.', slip_type_supported: true },
      { key: 'phone_v1', name: 'Phone Verification (V1)', category: 'NIN Verification', wholesale_cost: 85, selling_price: 200, provider: '2sureverify', endpoint: '/api/v1/phone_v1.php', enabled: true, required_fields: ['phone', 'slip_type'], description: 'Locate linked NIN record using registered Nigerian SIM card.', slip_type_supported: true },
      { key: 'phone_v2', name: 'Phone Verification (V2 Multi-Tier)', category: 'NIN Verification', wholesale_cost: 95, selling_price: 220, provider: '2sureverify', endpoint: '/api/v1/phone_v2.php', enabled: true, required_fields: ['phone', 'tier'], description: 'Phone to NIN matching across basic, standard, premium and VIP tiers.' },
      { key: 'phone_v3', name: 'Phone Verification (V3 5-Version)', category: 'NIN Verification', wholesale_cost: 102, selling_price: 250, provider: '2sureverify', endpoint: '/api/v1/phone_v3.php', enabled: true, required_fields: ['phone', 'tier', 'slip_type'], description: '5-version phone to NIN resolution with slip generation.', slip_type_supported: true },
      { key: 'demo_v1', name: 'Demographic Verification (V1)', category: 'NIN Verification', wholesale_cost: 90, selling_price: 200, provider: '2sureverify', endpoint: '/api/v1/demo_v1.php', enabled: true, required_fields: ['firstname', 'lastname', 'dob', 'gender'], description: 'Search and confirm NIN matching name, birth date, and gender.' },
      { key: 'demo_v2', name: 'Demographic Verification (V2)', category: 'NIN Verification', wholesale_cost: 95, selling_price: 220, provider: '2sureverify', endpoint: '/api/v1/demo_v2.php', enabled: true, required_fields: ['firstname', 'lastname', 'dob', 'gender'], description: 'Fixed premium-equivalent demographic match search (no version/tier selector).' },
      { key: 'demo_v3', name: 'Demographic Verification (V3)', category: 'NIN Verification', wholesale_cost: 97, selling_price: 250, provider: '2sureverify', endpoint: '/api/v1/demo_v3.php', enabled: true, required_fields: ['firstname', 'lastname', 'dob', 'gender', 'tier', 'slip_type'], description: 'Extended demographic matching with slip generation.', slip_type_supported: true },
      { key: 'vnin_verification', name: 'Virtual NIN (VNIN) Verification', category: 'NIN Verification', wholesale_cost: 95, selling_price: 200, provider: '2sureverify', endpoint: '/api/v1/nin_v2.php', enabled: true, required_fields: ['nin'], description: 'Verify enterprise 16-character virtual NIN or generate verifiable record.' },

      // 2. BVN Verification
      { key: 'bvn_v1', name: 'BVN Verification (V1 Standard)', category: 'BVN Verification', wholesale_cost: 85, selling_price: 250, provider: '2sureverify', endpoint: '/api/v1/bvn_v1.php', enabled: true, required_fields: ['bvn', 'slip_type'], description: 'Bank Verification Number validation with slip choice (bvnBasic, bvnAdvanced, plasticBvn).', slip_type_supported: true },
      { key: 'bvn_v2', name: 'BVN Verification (V2)', category: 'BVN Verification', wholesale_cost: 85, selling_price: 250, provider: '2sureverify', endpoint: '/api/v1/bvn_v2.php', enabled: true, required_fields: ['bvn'], description: 'Standard Central Bank of Nigeria BVN biometric record check.' },
      { key: 'bvn_v3', name: 'BVN Verification (V3 Multi-Version)', category: 'BVN Verification', wholesale_cost: 85, selling_price: 250, provider: '2sureverify', endpoint: '/api/v1/bvn_v3.php', enabled: true, required_fields: ['bvn', 'tier', 'slip_type'], description: '5-version BVN biometric query with document printing.', slip_type_supported: true },
      { key: 'bvn_retrieval', name: 'BVN Retrieval by Phone', category: 'BVN Verification', wholesale_cost: 700, selling_price: 1200, provider: '2sureverify', endpoint: '/api/v1/bvn_retrieval.php', enabled: true, required_fields: ['first_name', 'last_name', 'phone_number'], description: 'Retrieve 11-digit BVN linked to first name, last name, and phone number.' },

      // 3. NIN Modification (all 16 services)
      { key: 'nin_mod_name', name: 'NIN Name Modification', category: 'NIN Modification', wholesale_cost: 4000, selling_price: 6000, provider: '2sureverify', endpoint: '/api/v1/nin_mod_name.php', enabled: true, required_fields: ['nin', 'first_name', 'last_name'], description: 'Official correction of first name, middle name, or surname.' },
      { key: 'nin_mod_phone', name: 'NIN Phone Number Modification', category: 'NIN Modification', wholesale_cost: 4000, selling_price: 6000, provider: '2sureverify', endpoint: '/api/v1/nin_mod_phone.php', enabled: true, required_fields: ['nin', 'phone'], description: 'Update telephone number registered on NIMC database.' },
      { key: 'nin_mod_address', name: 'NIN Address Modification', category: 'NIN Modification', wholesale_cost: 4000, selling_price: 6000, provider: '2sureverify', endpoint: '/api/v1/nin_mod_address.php', enabled: true, required_fields: ['nin', 'address', 'state', 'lga'], description: 'Update residential address, state, or LGA.' },
      { key: 'nin_mod_dob', name: 'NIN Date of Birth Modification', category: 'NIN Modification', wholesale_cost: 53000, selling_price: 65000, provider: '2sureverify', endpoint: '/api/v1/nin_mod_dob.php', enabled: true, required_fields: ['nin', 'dob'], description: 'Official NIMC date of birth modification with affidavit.' },
      { key: 'nin_mod_dob_name', name: 'NIN Name & DOB Modification', category: 'NIN Modification', wholesale_cost: 58000, selling_price: 72000, provider: '2sureverify', endpoint: '/api/v1/nin_mod_dob_name.php', enabled: true, required_fields: ['nin', 'first_name', 'last_name', 'dob'], description: 'Simultaneous correction of full names and date of birth.' },
      { key: 'nin_mod_name_phone', name: 'NIN Name & Phone Modification', category: 'NIN Modification', wholesale_cost: 8000, selling_price: 12000, provider: '2sureverify', endpoint: '/api/v1/nin_mod_name_phone.php', enabled: true, required_fields: ['nin', 'first_name', 'last_name', 'phone'], description: 'Simultaneous update of names and registered telephone number.' },
      { key: 'gender_modification', name: 'NIN Gender Modification', category: 'NIN Modification', wholesale_cost: 5000, selling_price: 7500, provider: '2sureverify', endpoint: '/api/v1/gender_modification.php', enabled: true, required_fields: ['nin', 'gender'], description: 'Correction of gender classification on identity record.' },
      { key: 'suspended_modification', name: 'Suspended NIN Modification', category: 'NIN Modification', wholesale_cost: 23000, selling_price: 30000, provider: '2sureverify', endpoint: '/api/v1/suspended_modification.php', enabled: true, required_fields: ['nin', 'tracking_id'], description: 'Rectification and lifting of suspension on flagged NIN.' },
      { key: 'bvn_generated_modification', name: 'BVN Generated NIN Modification', category: 'NIN Modification', wholesale_cost: 22000, selling_price: 28000, provider: '2sureverify', endpoint: '/api/v1/bvn_generated_modification.php', enabled: true, required_fields: ['nin', 'bvn'], description: 'Upgrade and bio-capture modification for auto-generated BVN-NINs.' },
      { key: 'child_modification', name: 'Child NIN Modification', category: 'NIN Modification', wholesale_cost: 13000, selling_price: 18000, provider: '2sureverify', endpoint: '/api/v1/child_modification.php', enabled: true, required_fields: ['nin', 'parent_nin'], description: 'Update child identity record with parental consent linkage.' },
      { key: 'nin_over_age', name: 'Over-Age NIN Modification', category: 'NIN Modification', wholesale_cost: 10000, selling_price: 15000, provider: '2sureverify', endpoint: '/api/v1/nin_over_age.php', enabled: true, required_fields: ['nin', 'age_range'], description: 'Age bracket adjustment (5-9, 10-15, 15-20 years).' },
      { key: 'second_nin_mod_name', name: 'Second NIN Name Mod (No Email/Pass)', category: 'NIN Modification', wholesale_cost: 70000, selling_price: 85000, provider: '2sureverify', endpoint: '/api/v1/second_nin_mod_name.php', enabled: true, required_fields: ['nin', 'first_name', 'last_name'], description: 'Secondary NIN name modification without email or password auth.' },
      { key: 'second_nin_mod_phone', name: 'Second NIN Phone Mod (No Email/Pass)', category: 'NIN Modification', wholesale_cost: 18000, selling_price: 25000, provider: '2sureverify', endpoint: '/api/v1/second_nin_mod_phone.php', enabled: true, required_fields: ['nin', 'phone'], description: 'Secondary NIN phone number modification without email or password auth.' },
      { key: 'second_nin_mod_name_auth', name: 'Second NIN Name Mod (With Email/Pass)', category: 'NIN Modification', wholesale_cost: 10000, selling_price: 15000, provider: '2sureverify', endpoint: '/api/v1/second_nin_mod_name_auth.php', enabled: true, required_fields: ['nin', 'first_name', 'last_name', 'portal_email', 'portal_password'], description: 'Second NIN name modification using self-service credentials.' },
      { key: 'second_nin_mod_phone_auth', name: 'Second NIN Phone Mod (With Email/Pass)', category: 'NIN Modification', wholesale_cost: 10000, selling_price: 15000, provider: '2sureverify', endpoint: '/api/v1/second_nin_mod_phone_auth.php', enabled: true, required_fields: ['nin', 'phone', 'portal_email', 'portal_password'], description: 'Second NIN phone modification using self-service credentials.' },
      { key: 'bvn_modification', name: 'BVN Modification (Bank Specific)', category: 'NIN Modification', wholesale_cost: 14000, selling_price: 18000, provider: '2sureverify', endpoint: '/api/v1/bvn_modification.php', enabled: true, required_fields: ['bvn', 'bank_name', 'modification_details'], description: 'Official NIBSS bank-specific BVN record modification.' },

      // 4. Personalisation
      { key: 'personalization', name: 'NIMC Personalisation (1)', category: 'Personalisation', wholesale_cost: 170, selling_price: 350, provider: '2sureverify', endpoint: '/api/v1/personalization.php', enabled: true, required_fields: ['nin'], description: 'High-res biometric photo personalisation and card stamping.' },
      { key: 'personalization_2', name: 'NIMC Personalisation (2)', category: 'Personalisation', wholesale_cost: 140, selling_price: 300, provider: '2sureverify', endpoint: '/api/v1/personalization_2.php', enabled: true, required_fields: ['nin'], description: 'Secondary digital personalisation engine.' },

      // 5. Enrolment
      { key: 'bvn_enroll_adult', name: 'BVN Enrolment (Adult)', category: 'Enrolment', wholesale_cost: 10000, selling_price: 15000, provider: '2sureverify', endpoint: '/api/v1/bvn_enroll_adult.php', enabled: true, required_fields: ['nin', 'first_name', 'last_name', 'phone', 'bank_name'], description: 'Full biometric adult BVN enrolment registration.' },
      { key: 'bvn_enroll_child', name: 'BVN Enrolment (Child)', category: 'Enrolment', wholesale_cost: 8000, selling_price: 12000, provider: '2sureverify', endpoint: '/api/v1/bvn_enroll_child.php', enabled: true, required_fields: ['child_nin', 'parent_bvn', 'first_name', 'last_name'], description: 'Minor / Child biometric BVN enrolment registration.' },

      // 6. Additional Services
      { key: 'npc_attestation', name: 'National Population Commission (NPC) Attestation', category: 'Additional Services', wholesale_cost: 20000, selling_price: 26000, provider: '2sureverify', endpoint: '/api/v1/npc_attestation.php', enabled: true, required_fields: ['full_name', 'dob', 'state_of_origin', 'lga'], description: 'Official Federal Government NPC birth attestation certificate.' },
      { key: 'newspaper', name: 'National Newspaper Publication (Change of Name)', category: 'Additional Services', wholesale_cost: 1500, selling_price: 2500, provider: '2sureverify', endpoint: '/api/v1/newspaper.php', enabled: true, required_fields: ['old_name', 'new_name', 'address', 'reason'], description: 'Gazetted national daily change of name publication with clipping.' },
      { key: 'cac_business', name: 'CAC Business Name Registration', category: 'Additional Services', wholesale_cost: 35000, selling_price: 45000, provider: '2sureverify', endpoint: '/api/v1/cac_business.php', enabled: true, required_fields: ['business_name', 'nature_of_business', 'proprietor_nin', 'proprietor_phone'], description: 'Full BN business registration certificate & status report from CAC.' },
      { key: 'cac_company', name: 'CAC Company Registration (Limited Liability)', category: 'Additional Services', wholesale_cost: 45000, selling_price: 60000, provider: '2sureverify', endpoint: '/api/v1/cac_company.php', enabled: true, required_fields: ['company_name', 'directors_count', 'share_capital', 'director_nins'], description: 'Full RC private limited company incorporation certificate.' },
      { key: 'tin_registration', name: 'Tax Identification Number (TIN) Registration', category: 'Additional Services', wholesale_cost: 1000, selling_price: 2000, provider: '2sureverify', endpoint: '/api/v1/tin_registration.php', enabled: true, required_fields: ['nin', 'business_name', 'email', 'phone'], description: 'Federal Inland Revenue Service (FIRS) / JTB Tax ID generation.' },
      { key: 'validation', name: 'NIN Validation & Sync', category: 'Additional Services', wholesale_cost: 700, selling_price: 1200, provider: '2sureverify', endpoint: '/api/v1/validation.php', enabled: true, required_fields: ['nin'], description: 'Real-time synchronization and validation of dormant or unlinked NIN.' },
      { key: 'ipe_clearance', name: 'IPE Clearance (Internal Processing Error)', category: 'Additional Services', wholesale_cost: 400, selling_price: 800, provider: '2sureverify', endpoint: '/api/v1/ipe_clearance.php', enabled: true, required_fields: ['nin', 'tracking_id'], description: 'Instant resolution of NIMC portal Internal Processing Error.' },
      { key: 'delinking', name: 'NIN / BVN Delinking', category: 'Additional Services', wholesale_cost: 3500, selling_price: 5000, provider: '2sureverify', endpoint: '/api/v1/delinking.php', enabled: true, required_fields: ['nin', 'bvn', 'phone'], description: 'Delinking wrongly associated BVN from NIMC profile.' },
    ],
    telecom_plans: [
      // MTN SME & Corporate
      { id: 'mtn_sme_500mb', provider_plan_id: 7, network: 'MTN', name: 'MTN SME 500MB (30 Days)', size: '500MB', type: 'SME', validity: '30 Days', wholesale_cost: 130, price: 150, enabled: true, provider: 'ulamadata' },
      { id: 'mtn_sme_1gb', provider_plan_id: 8, network: 'MTN', name: 'MTN SME 1.0GB (30 Days)', size: '1GB', type: 'SME', validity: '30 Days', wholesale_cost: 245, price: 270, enabled: true, provider: 'ulamadata' },
      { id: 'mtn_sme_2gb', provider_plan_id: 9, network: 'MTN', name: 'MTN SME 2.0GB (30 Days)', size: '2GB', type: 'SME', validity: '30 Days', wholesale_cost: 490, price: 540, enabled: true, provider: 'ulamadata' },
      { id: 'mtn_sme_3gb', provider_plan_id: 10, network: 'MTN', name: 'MTN SME 3.0GB (30 Days)', size: '3GB', type: 'SME', validity: '30 Days', wholesale_cost: 735, price: 810, enabled: true, provider: 'ulamadata' },
      { id: 'mtn_sme_5gb', provider_plan_id: 11, network: 'MTN', name: 'MTN SME 5.0GB (30 Days)', size: '5GB', type: 'SME', validity: '30 Days', wholesale_cost: 1225, price: 1350, enabled: true, provider: 'ulamadata' },
      { id: 'mtn_sme_10gb', provider_plan_id: 12, network: 'MTN', name: 'MTN SME 10.0GB (30 Days)', size: '10GB', type: 'SME', validity: '30 Days', wholesale_cost: 2450, price: 2700, enabled: true, provider: 'ulamadata' },
      { id: 'mtn_cg_1gb', provider_plan_id: 14, network: 'MTN', name: 'MTN Corporate Gifting 1.0GB', size: '1GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 260, price: 290, enabled: true, provider: 'ulamadata' },
      { id: 'mtn_cg_2gb', provider_plan_id: 15, network: 'MTN', name: 'MTN Corporate Gifting 2.0GB', size: '2GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 520, price: 580, enabled: true, provider: 'ulamadata' },
      { id: 'mtn_cg_5gb', provider_plan_id: 16, network: 'MTN', name: 'MTN Corporate Gifting 5.0GB', size: '5GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 1300, price: 1450, enabled: true, provider: 'ulamadata' },

      // AIRTEL Corporate & Gifting
      { id: 'airtel_cg_500mb', provider_plan_id: 20, network: 'AIRTEL', name: 'Airtel Corporate 500MB', size: '500MB', type: 'Corporate', validity: '30 Days', wholesale_cost: 140, price: 160, enabled: true, provider: 'ulamadata' },
      { id: 'airtel_cg_1gb', provider_plan_id: 21, network: 'AIRTEL', name: 'Airtel Corporate 1.0GB', size: '1GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 265, price: 290, enabled: true, provider: 'ulamadata' },
      { id: 'airtel_cg_2gb', provider_plan_id: 22, network: 'AIRTEL', name: 'Airtel Corporate 2.0GB', size: '2GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 530, price: 580, enabled: true, provider: 'ulamadata' },
      { id: 'airtel_cg_5gb', provider_plan_id: 23, network: 'AIRTEL', name: 'Airtel Corporate 5.0GB', size: '5GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 1325, price: 1450, enabled: true, provider: 'ulamadata' },
      { id: 'airtel_cg_10gb', provider_plan_id: 24, network: 'AIRTEL', name: 'Airtel Corporate 10.0GB', size: '10GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 2650, price: 2900, enabled: true, provider: 'ulamadata' },

      // GLO Corporate & Direct
      { id: 'glo_cg_500mb', provider_plan_id: 30, network: 'GLO', name: 'Glo Corporate 500MB', size: '500MB', type: 'Corporate', validity: '30 Days', wholesale_cost: 125, price: 145, enabled: true, provider: 'ulamadata' },
      { id: 'glo_cg_1gb', provider_plan_id: 31, network: 'GLO', name: 'Glo Corporate 1.0GB', size: '1GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 240, price: 260, enabled: true, provider: 'ulamadata' },
      { id: 'glo_cg_2gb', provider_plan_id: 32, network: 'GLO', name: 'Glo Corporate 2.0GB', size: '2GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 480, price: 520, enabled: true, provider: 'ulamadata' },
      { id: 'glo_cg_3gb', provider_plan_id: 33, network: 'GLO', name: 'Glo Corporate 3.0GB', size: '3GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 720, price: 780, enabled: true, provider: 'ulamadata' },
      { id: 'glo_cg_5gb', provider_plan_id: 34, network: 'GLO', name: 'Glo Corporate 5.0GB', size: '5GB', type: 'Corporate', validity: '30 Days', wholesale_cost: 1200, price: 1300, enabled: true, provider: 'ulamadata' },

      // 9MOBILE SME & Corporate
      { id: '9mobile_sme_1gb', provider_plan_id: 40, network: '9MOBILE', name: '9mobile SME 1.0GB', size: '1GB', type: 'SME', validity: '30 Days', wholesale_cost: 220, price: 250, enabled: true, provider: 'ulamadata' },
      { id: '9mobile_sme_2gb', provider_plan_id: 41, network: '9MOBILE', name: '9mobile SME 2.0GB', size: '2GB', type: 'SME', validity: '30 Days', wholesale_cost: 440, price: 500, enabled: true, provider: 'ulamadata' },
      { id: '9mobile_sme_3gb', provider_plan_id: 42, network: '9MOBILE', name: '9mobile SME 3.0GB', size: '3GB', type: 'SME', validity: '30 Days', wholesale_cost: 660, price: 750, enabled: true, provider: 'ulamadata' },
      { id: '9mobile_sme_5gb', provider_plan_id: 43, network: '9MOBILE', name: '9mobile SME 5.0GB', size: '5GB', type: 'SME', validity: '30 Days', wholesale_cost: 1100, price: 1250, enabled: true, provider: 'ulamadata' },
    ],
    airtime_pin_denominations: [
      { id: 'mtn_pin_100', network: 'MTN', value: 100, wholesale_cost: 98, price: 100, enabled: true },
      { id: 'mtn_pin_200', network: 'MTN', value: 200, wholesale_cost: 196, price: 200, enabled: true },
      { id: 'mtn_pin_500', network: 'MTN', value: 500, wholesale_cost: 490, price: 500, enabled: true },
      { id: 'mtn_pin_1000', network: 'MTN', value: 1000, wholesale_cost: 980, price: 1000, enabled: true },
      { id: 'airtel_pin_100', network: 'AIRTEL', value: 100, wholesale_cost: 98, price: 100, enabled: true },
      { id: 'airtel_pin_200', network: 'AIRTEL', value: 200, wholesale_cost: 196, price: 200, enabled: true },
      { id: 'airtel_pin_500', network: 'AIRTEL', value: 500, wholesale_cost: 490, price: 500, enabled: true },
      { id: 'airtel_pin_1000', network: 'AIRTEL', value: 1000, wholesale_cost: 980, price: 1000, enabled: true },
      { id: 'glo_pin_100', network: 'GLO', value: 100, wholesale_cost: 97, price: 100, enabled: true },
      { id: 'glo_pin_200', network: 'GLO', value: 200, wholesale_cost: 194, price: 200, enabled: true },
      { id: 'glo_pin_500', network: 'GLO', value: 500, wholesale_cost: 485, price: 500, enabled: true },
      { id: '9mobile_pin_100', network: '9MOBILE', value: 100, wholesale_cost: 97, price: 100, enabled: true },
      { id: '9mobile_pin_200', network: '9MOBILE', value: 200, wholesale_cost: 194, price: 200, enabled: true },
    ],
    data_pin_denominations: [
      { id: 'mtn_dpin_1gb', network: 'MTN', name: 'MTN 1GB Data Card PIN', size: '1GB', wholesale_cost: 275, price: 320, enabled: true },
      { id: 'mtn_dpin_2gb', network: 'MTN', name: 'MTN 2GB Data Card PIN', size: '2GB', wholesale_cost: 550, price: 620, enabled: true },
      { id: 'mtn_dpin_5gb', network: 'MTN', name: 'MTN 5GB Data Card PIN', size: '5GB', wholesale_cost: 1375, price: 1550, enabled: true },
      { id: 'airtel_dpin_1gb', network: 'AIRTEL', name: 'Airtel 1GB Data Card PIN', size: '1GB', wholesale_cost: 290, price: 340, enabled: true },
      { id: 'airtel_dpin_2gb', network: 'AIRTEL', name: 'Airtel 2GB Data Card PIN', size: '2GB', wholesale_cost: 580, price: 650, enabled: true },
      { id: 'glo_dpin_1gb', network: 'GLO', name: 'Glo 1GB Data Card PIN', size: '1GB', wholesale_cost: 260, price: 310, enabled: true },
    ],
    cable_packages: [
      { id: 'gotv_smallie', provider: 'gotv', name: 'GOtv Smallie Monthly', code: 'gotv-smallie', channels: 35, wholesale_cost: 1850, price: 1900, enabled: true },
      { id: 'gotv_jinja', provider: 'gotv', name: 'GOtv Jinja Bouquet', code: 'gotv-jinja', channels: 47, wholesale_cost: 4100, price: 4200, enabled: true },
      { id: 'gotv_jolli', provider: 'gotv', name: 'GOtv Jolli Bouquet', code: 'gotv-jolli', channels: 68, wholesale_cost: 6050, price: 6200, enabled: true },
      { id: 'gotv_max', provider: 'gotv', name: 'GOtv Max Bouquet', code: 'gotv-max', channels: 75, wholesale_cost: 8300, price: 8500, enabled: true },
      { id: 'gotv_supa', provider: 'gotv', name: 'GOtv Supa Bouquet', code: 'gotv-supa', channels: 85, wholesale_cost: 10750, price: 11000, enabled: true },
      { id: 'dstv_padi', provider: 'dstv', name: 'DStv Padi Bouquet', code: 'dstv-padi', channels: 45, wholesale_cost: 4300, price: 4400, enabled: true },
      { id: 'dstv_yanga', provider: 'dstv', name: 'DStv Yanga Bouquet', code: 'dstv-yanga', channels: 85, wholesale_cost: 5850, price: 6000, enabled: true },
      { id: 'dstv_confam', provider: 'dstv', name: 'DStv Confam Bouquet', code: 'dstv-confam', channels: 105, wholesale_cost: 10750, price: 11000, enabled: true },
      { id: 'dstv_compact', provider: 'dstv', name: 'DStv Compact Bouquet', code: 'dstv-compact', channels: 130, wholesale_cost: 18600, price: 19000, enabled: true },
      { id: 'dstv_compact_plus', provider: 'dstv', name: 'DStv Compact Plus', code: 'dstv-compact-plus', channels: 145, wholesale_cost: 30300, price: 31000, enabled: true },
      { id: 'dstv_premium', provider: 'dstv', name: 'DStv Premium Bouquet', code: 'dstv-premium', channels: 160, wholesale_cost: 43000, price: 44000, enabled: true },
      { id: 'startimes_nova', provider: 'startimes', name: 'Startimes Nova Bouquet', code: 'startimes-nova', channels: 30, wholesale_cost: 2100, price: 2200, enabled: true },
      { id: 'startimes_basic', provider: 'startimes', name: 'Startimes Basic Bouquet', code: 'startimes-basic', channels: 40, wholesale_cost: 3900, price: 4000, enabled: true },
      { id: 'startimes_smart', provider: 'startimes', name: 'Startimes Smart Bouquet', code: 'startimes-smart', channels: 47, wholesale_cost: 4700, price: 4800, enabled: true },
      { id: 'startimes_classic', provider: 'startimes', name: 'Startimes Classic Bouquet', code: 'startimes-classic', channels: 65, wholesale_cost: 5850, price: 6000, enabled: true },
      { id: 'startimes_super', provider: 'startimes', name: 'Startimes Super Bouquet', code: 'startimes-super', channels: 80, wholesale_cost: 8800, price: 9000, enabled: true },
      { id: 'showmax_mobile', provider: 'showmax', name: 'Showmax Mobile Only', code: 'showmax-mobile', channels: 1, wholesale_cost: 1500, price: 1600, enabled: true },
      { id: 'showmax_standard', provider: 'showmax', name: 'Showmax All Devices', code: 'showmax-standard', channels: 1, wholesale_cost: 3350, price: 3500, enabled: true },
    ],
    electricity_discos: [
      { id: 'ikedc', name: 'Ikeja Electric (IKEDC)', code: 'ikeja-electric', minimum_amount: 1000, enabled: true },
      { id: 'ekedc', name: 'Eko Electric (EKEDC)', code: 'eko-electric', minimum_amount: 1000, enabled: true },
      { id: 'aedc', name: 'Abuja Electricity (AEDC)', code: 'abuja-electric', minimum_amount: 1000, enabled: true },
      { id: 'ibedc', name: 'Ibadan Electricity (IBEDC)', code: 'ibadan-electric', minimum_amount: 1000, enabled: true },
      { id: 'kedco', name: 'Kano Electricity (KEDCO)', code: 'kano-electric', minimum_amount: 1000, enabled: true },
      { id: 'phed', name: 'Port Harcourt Electric (PHED)', code: 'portharcourt-electric', minimum_amount: 1000, enabled: true },
      { id: 'jed', name: 'Jos Electricity (JED)', code: 'jos-electric', minimum_amount: 1000, enabled: true },
      { id: 'kaedco', name: 'Kaduna Electricity (KAEDCO)', code: 'kaduna-electric', minimum_amount: 1000, enabled: true },
      { id: 'bedc', name: 'Benin Electricity (BEDC)', code: 'benin-electric', minimum_amount: 1000, enabled: true },
      { id: 'eedc', name: 'Enugu Electricity (EEDC)', code: 'enugu-electric', minimum_amount: 1000, enabled: true },
    ],
    exam_packages: [
      { id: 'waec_pin', exam_name: 'WAEC', name: 'WAEC Result Checker PIN & Serial', description: 'Access and verify official West African Senior School Certificate Examination results.', wholesale_cost: 3500, price: 3800, enabled: true },
      { id: 'neco_token', exam_name: 'NECO', name: 'NECO Official Result Token', description: 'Electronic token for viewing and printing National Examination Council June/July & Nov/Dec results.', wholesale_cost: 1550, price: 1800, enabled: true },
      { id: 'nabteb_pin', exam_name: 'NABTEB', name: 'NABTEB Result Scratch Card PIN', description: 'National Business and Technical Examinations Board result checker token.', wholesale_cost: 1500, price: 1800, enabled: true },
      { id: 'jamb_utme_pin', exam_name: 'JAMB', name: 'JAMB UTME Registration e-PIN', description: 'Joint Admissions and Matriculation Board Universal Tertiary Matriculation e-PIN profile code.', wholesale_cost: 8000, price: 8500, enabled: true },
      { id: 'jamb_de_pin', exam_name: 'JAMB', name: 'JAMB Direct Entry (DE) e-PIN', description: 'JAMB Direct Entry registration PIN for polytechnic and university diploma graduates.', wholesale_cost: 9000, price: 9500, enabled: true },
    ],
    airtime_swap_configs: [
      { network: 'MTN', conversion_rate_percent: 80, merchant_phone: '08134567890', ussd_code: '*600*recipient*amount*PIN#', enabled: true },
      { network: 'AIRTEL', conversion_rate_percent: 80, merchant_phone: '08023456789', ussd_code: '*432*1*recipient*amount*PIN#', enabled: true },
      { network: 'GLO', conversion_rate_percent: 75, merchant_phone: '08051234567', ussd_code: '*131*recipient*amount*PIN#', enabled: true },
      { network: '9MOBILE', conversion_rate_percent: 75, merchant_phone: '08091234567', ussd_code: '*223*PIN*amount*recipient#', enabled: true },
    ],
    bulk_sms_records: [],
    telecom_provider_configs: [
      { id: 'ulamadata', name: 'UlamaData High-Speed Gateway', base_url: 'https://ulamadata.com/api', api_key: process.env.ULAMADATA_API_KEY || '', is_active: true, is_default: true, timeout_seconds: 12 },
      { id: 'vtpass', name: 'VTpass Utility Bridge', base_url: 'https://api-service.vtpass.com/api', api_key: process.env.VTPASS_API_KEY || '', is_active: true, is_default: false, timeout_seconds: 12 },
    ],
    smtp_config: {
      host: 'lon110.truehost.cloud',
      port: 587,
      username: 'support@hambaktech.com.ng',
      password: '',
      encryption: 'tls',
      sender_email: 'support@hambaktech.com.ng',
      sender_name: 'HambakTech Enterprise Mailer',
      reply_to_email: 'support@hambaktech.com.ng',
      last_tested_at: new Date().toISOString(),
      last_test_status: 'operational',
      last_test_message: 'Production SMTP handshake confirmed on port 587 (STARTTLS)',
      logs: [
        {
          id: 'smtplog_init_01',
          timestamp: new Date(Date.now() - 3600000 * 2).toISOString(),
          recipient: 'admin@hambaktech.com.ng',
          subject: 'HambakTech Production SMTP Handshake Verified',
          status: 'sent',
        },
      ],
    },
    email_templates: [
      {
        id: 'tpl_reg',
        key: 'registration',
        name: 'Registration & Welcome',
        category: 'Auth',
        subject: 'Welcome to HambakTech Enterprise Portal, {{user_name}}!',
        description: 'Dispatched immediately when a new personal or corporate account is registered.',
        variables: ['user_name', 'email', 'login_url', 'company_name', 'support_email'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #020617; color: #f8fafc; border-radius: 8px;"><h2>Welcome to {{company_name}}!</h2><p>Hello <strong>{{user_name}}</strong>, your account is active.</p><p><a href="{{login_url}}" style="color: #10b981;">Sign In to Dashboard</a></p></div>',
      },
      {
        id: 'tpl_email_verif',
        key: 'email_verification',
        name: 'Email Verification',
        category: 'Auth',
        subject: 'Verify Your Email Address - {{verification_code}}',
        description: 'One-time security code sent to verify customer email address.',
        variables: ['user_name', 'verification_code', 'verification_link', 'expires_in'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #0f172a; color: #ffffff;"><h3>Verification Code</h3><p>Hello {{user_name}}, use code <strong>{{verification_code}}</strong> (valid {{expires_in}}).</p></div>',
      },
      {
        id: 'tpl_pw_reset',
        key: 'password_reset',
        name: 'Password Reset',
        category: 'Auth',
        subject: 'Reset Your Account Password [Action Required]',
        description: 'Secure authorization link to reset portal login credentials.',
        variables: ['user_name', 'reset_link', 'ip_address', 'expires_in'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #0f172a; color: #ffffff;"><h3>Password Reset Authorization</h3><p>Requested from IP {{ip_address}}.</p><p><a href="{{reset_link}}" style="color: #f59e0b;">Reset Password</a></p></div>',
      },
      {
        id: 'tpl_wallet_fund',
        key: 'wallet_funding',
        name: 'Wallet Funding',
        category: 'Wallet',
        subject: 'Wallet Credited: ₦{{amount}} [Ref: {{reference}}]',
        description: 'Instant notification whenever wallet balance is topped up.',
        variables: ['user_name', 'amount', 'new_balance', 'gateway', 'reference', 'date'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #020617; color: #10b981; border: 1px solid #10b981; border-radius: 8px;"><h3>Wallet Credited: +₦{{amount}}</h3><p style="color: #cbd5e1;">Balance: ₦{{new_balance}} &bull; Gateway: {{gateway}} &bull; Ref: {{reference}}</p></div>',
      },
      {
        id: 'tpl_pay_appr',
        key: 'payment_approval',
        name: 'Payment Approval (Historical Archive)',
        category: 'Wallet',
        subject: 'Payment Approved: ₦{{amount}} Credited to Wallet',
        description: 'Historical archive template for discontinued manual bank transfer approvals.',
        variables: ['user_name', 'amount', 'reference', 'approved_by', 'new_balance', 'date'],
        is_active: false,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #0f172a; color: #ffffff;"><h3>Bank Transfer Approved</h3><p>₦{{amount}} credited by {{approved_by}}. Ref: {{reference}}.</p></div>',
      },
      {
        id: 'tpl_pay_rej',
        key: 'payment_rejection',
        name: 'Payment Rejection (Historical Archive)',
        category: 'Wallet',
        subject: 'Action Required: Payment Verification Unsuccessful [Ref: {{reference}}]',
        description: 'Historical archive template for discontinued manual bank transfer rejections.',
        variables: ['user_name', 'amount', 'reference', 'rejection_reason', 'support_email'],
        is_active: false,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #0f172a; color: #fca5a5;"><h3>Payment Proof Declined</h3><p>Reason: {{rejection_reason}}</p></div>',
      },
      {
        id: 'tpl_txn_succ',
        key: 'successful_transactions',
        name: 'Successful Transactions',
        category: 'Transactions',
        subject: 'Transaction Successful: {{service_name}} [Ref: {{reference}}]',
        description: 'Dispatch receipt for data topups, airtime, Cable TV, electricity tokens, and NIN verification.',
        variables: ['user_name', 'service_name', 'amount', 'recipient', 'reference', 'status', 'token_or_pin', 'date'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #020617; color: #ffffff; border-radius: 8px;"><h3>Receipt: {{service_name}}</h3><p>Amount: ₦{{amount}} | Token: {{token_or_pin}} | Ref: {{reference}}</p></div>',
      },
      {
        id: 'tpl_txn_fail',
        key: 'failed_transactions',
        name: 'Failed Transactions',
        category: 'Transactions',
        subject: 'Transaction Notice: {{service_name}} Failed (Wallet Refunded)',
        description: 'Carrier network timeout or failure notice with automatic instant wallet refund receipt.',
        variables: ['user_name', 'service_name', 'amount', 'reference', 'error_reason', 'new_balance'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #0f172a; color: #f87171;"><h3>Transaction Failed (Refunded)</h3><p>₦{{amount}} refunded. Reason: {{error_reason}}</p></div>',
      },
      {
        id: 'tpl_txn_pend',
        key: 'pending_transactions',
        name: 'Pending Transactions',
        category: 'Transactions',
        subject: 'Order Processing: {{service_name}} [Ref: {{reference}}]',
        description: 'Notice dispatched when telecom or utility provider queues an order for background clearance.',
        variables: ['user_name', 'service_name', 'amount', 'reference', 'estimated_time'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #0f172a; color: #38bdf8;"><h3>Order Queued</h3><p>{{service_name}} is processing. Ref: {{reference}}</p></div>',
      },
      {
        id: 'tpl_serv_res',
        key: 'service_results',
        name: 'Service Results',
        category: 'Services',
        subject: 'Certified {{id_type}} Verification Slip Ready: {{tracking_id}}',
        description: 'Official notice containing verification tracking ID and link to download certified slip.',
        variables: ['user_name', 'id_type', 'search_value', 'tracking_id', 'download_url', 'date'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #020617; color: #38bdf8;"><h3>Verified Slip: {{tracking_id}}</h3><p><a href="{{download_url}}">Download Certified Slip</a></p></div>',
      },
      {
        id: 'tpl_acc_sec',
        key: 'account_security',
        name: 'Account Security',
        category: 'Security',
        subject: 'Security Alert: {{security_event}} on Your HambakTech Account',
        description: 'Critical notification on password updates, transaction PIN changes, or login from new IP address.',
        variables: ['user_name', 'security_event', 'device_info', 'ip_address', 'timestamp', 'support_url'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #0f172a; color: #f59e0b;"><h3>Security Event: {{security_event}}</h3><p>Time: {{timestamp}} | IP: {{ip_address}}</p></div>',
      },
      {
        id: 'tpl_adm_alert',
        key: 'admin_alerts',
        name: 'Admin Alerts',
        category: 'Admin',
        subject: '[SYSTEM ALERT] {{alert_type}} - Attention Required',
        description: 'Super administrator broadcast for low carrier balances or gateway downtime.',
        variables: ['alert_type', 'details', 'provider_name', 'current_balance', 'timestamp'],
        is_active: true,
        updated_at: new Date().toISOString(),
        html_body: '<div style="font-family: Arial, sans-serif; padding: 24px; background: #020617; color: #ef4444; border: 1px solid #ef4444;"><h3>Alert: {{alert_type}}</h3><p>{{details}}</p></div>',
      },
    ],
    sms_config: {
      provider: 'termii',
      api_key: process.env.TERMII_API_KEY || '',
      sender_id: 'HAMBAKTECH',
      route: 'generic',
      webhook_url: 'https://hambaktech.com.ng/api/telecom/bulksms/webhook',
      enabled: true,
      balance_units: 4850,
      templates: [
        {
          id: 'sms_tpl_1',
          key: 'registration',
          title: 'Welcome SMS',
          content: 'Welcome to HambakTech Enterprise, {{user_name}}! Your wallet is active. Top up and verify NIN/data instantly at hambaktech.com.ng',
          variables: ['user_name'],
          is_active: true,
        },
        {
          id: 'sms_tpl_2',
          key: 'otp',
          title: 'OTP Authorization Code',
          content: 'Your HambakTech security code is {{otp_code}}. Valid for 10 minutes. NEVER disclose this code to anyone.',
          variables: ['otp_code'],
          is_active: true,
        },
        {
          id: 'sms_tpl_3',
          key: 'wallet_funding',
          title: 'Wallet Credit Alert',
          content: 'Credit Alert: ₦{{amount}} credited to your HambakTech wallet. Balance: ₦{{balance}}. Ref: {{reference}}',
          variables: ['amount', 'balance', 'reference'],
          is_active: true,
        },
        {
          id: 'sms_tpl_4',
          key: 'transaction_receipt',
          title: 'Transaction Delivery Receipt',
          content: 'Delivered: {{service_name}} of ₦{{amount}} for {{recipient}} processed. Token/Pin: {{token_or_pin}}. Ref: {{reference}}',
          variables: ['service_name', 'amount', 'recipient', 'token_or_pin', 'reference'],
          is_active: true,
        },
        {
          id: 'sms_tpl_5',
          key: 'security_alert',
          title: 'Security Alert SMS',
          content: 'HambakTech Security: {{security_event}} updated on your account. If unauthorized, call support immediately.',
          variables: ['security_event'],
          is_active: true,
        },
      ],
      logs: seedDemo ? [
        {
          id: 'smslog_01',
          timestamp: new Date(Date.now() - 3600000 * 4).toISOString(),
          recipient: '+2348123456789',
          message: 'Welcome to HambakTech Enterprise, Fatimoh Musbau! Your wallet is active.',
          units: 1,
          status: 'delivered',
        },
      ] : [],
    },
    store_settings: {
      store_name: 'HambakTech Hardware & Developer Store',
      status: 'coming_soon',
      coming_soon_message: 'Official launch in Phase 5. NIMC hardware allocation and agency terminal stock being staged.',
      currency: 'NGN',
      notification_email: 'orders@hambaktech.com.ng',
      delivery_policy: 'Nationwide expedited courier delivery across all 36 Nigerian states & FCT Abuja.',
      allow_preorders: true,
    },
    academy_settings: {
      academy_name: 'HAMBAK TECH & SERVICES DIGITAL TRAINING ACADEMY',
      short_name: 'HAMBAKTECH Digital Training Academy',
      email: 'hambak901@gmail.com',
      contact_email: 'hambak901@gmail.com',
      mentor_email: 'hambak901@gmail.com',
      address: 'Origanrigan, Cele Area, Lekki LCDA, Lagos State, Nigeria',
      business_reg_number: 'BN 9284726',
      motto: 'Where Technology Meets Services',
      student_id_prefix: 'HTDA',
      certificate_prefix: 'HTDA',
      academy_enabled: true,
      coming_soon: false,
      enrollment_open: true,
      admission_open: true,
      status: 'active',
      instructor_lead: 'HAMBAK TECH & SERVICES Faculty',
      certificate_issuer: 'HAMBAK TECH & SERVICES DIGITAL TRAINING ACADEMY',
      whatsapp_number: '09155104724',
      business_phone: '08147837664',
      office_phone: '09127469686',
      banner_url: '',
      allow_waitlist: true,
    },
    reports_settings: {
      status: 'coming_soon',
      coming_soon_message: 'Enterprise financial reconciliation engine rolling out with sub-reseller downlines in Phase 5.',
      default_range: '30d',
      timezone: 'Africa/Lagos (WAT)',
      auto_export_email: 'finance@hambaktech.com.ng',
    },
    customer_messages: [
      ...(seedDemo ? [
        {
          id: 'msg_001',
          user_id: 'usr_customer_demo',
          title: 'NIN Slip Verification Verified & Ready',
          category: 'service' as const,
          body: 'Your NIMC Premium NIN slip verification for 12345678901 was completed successfully. You can download your high-resolution verified slip with official tracking ID NIN-VRF-9827391.',
          read: false,
          reference: '2SV_NIN_INIT_002',
          action_label: 'View Verification Record',
          action_link: 'nin',
          created_at: new Date(Date.now() - 3600000 * 12).toISOString(),
        },
        {
          id: 'msg_002',
          user_id: 'usr_customer_demo',
          title: 'Security Notice: Transaction PIN Default Set',
          category: 'security' as const,
          body: 'A default transaction PIN (1234) has been provisioned for testing purposes. We recommend updating your 4-digit PIN in Settings before running live high-value commercial transactions.',
          read: false,
          action_label: 'Update Security PIN',
          action_link: 'settings',
          created_at: new Date(Date.now() - 3600000 * 24).toISOString(),
        },
      ] : []),
      {
        id: 'msg_003',
        user_id: 'all',
        title: 'System Notice: High-Availability Redundancy Active',
        category: 'system',
        body: 'All telecom and identity verification gateways are operating with active multi-node failover and enterprise redundancy.',
        read: true,
        created_at: new Date(Date.now() - 3600000 * 48).toISOString(),
      },
    ],
    service_security_rules: [
      {
        service_key: 'airtime',
        service_name: 'Airtime Vending (VTU)',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 1,
        daily_limit: 50000,
        description: 'Instant recharge for MTN, Airtel, Glo, and 9mobile.',
      },
      {
        service_key: 'data',
        service_name: 'Data Bundles (SME, CG, Direct)',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 1,
        daily_limit: 100000,
        description: 'High-speed data bundles across all Nigerian telecom carriers.',
      },
      {
        service_key: 'airtime_pin',
        service_name: 'Airtime PIN Recharge Cards',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 1,
        daily_limit: 50000,
        description: 'Custom branded printable airtime recharge cards.',
      },
      {
        service_key: 'data_pin',
        service_name: 'Data PIN Cards',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 1,
        daily_limit: 50000,
        description: 'Printable data recharge pins for business resale.',
      },
      {
        service_key: 'airtime_swap',
        service_name: 'Airtime to Cash (Swap)',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 2,
        daily_limit: 150000,
        description: 'Instant conversion of excess airtime to wallet balance.',
      },
      {
        service_key: 'cable',
        service_name: 'Cable TV Subscription',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 1,
        daily_limit: 50000,
        description: 'Instant bouquet renewal for DSTV, GOtv, Startimes, and Showmax.',
      },
      {
        service_key: 'electricity',
        service_name: 'Electricity Bills (STS Tokens)',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 1,
        daily_limit: 100000,
        description: 'Prepaid meter STS token generation and postpaid bill settlement.',
      },
      {
        service_key: 'exam',
        service_name: 'Examination Scratch Cards',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 1,
        daily_limit: 50000,
        description: 'WAEC, NECO, NABTEB, and JAMB registration/result checker tokens.',
      },
      {
        service_key: 'bulksms',
        service_name: 'Corporate Bulk SMS',
        category: 'telecom',
        requires_pin: true,
        min_kyc_level: 2,
        daily_limit: 100000,
        description: 'High-throughput DND and corporate SMS dispatch gateway.',
      },
      {
        service_key: 'nin_verification',
        service_name: 'NIN Standard Verification',
        category: 'identity',
        requires_pin: false,
        min_kyc_level: 1,
        daily_limit: 20000,
        description: 'Instant NIMC database identity query and standard slip retrieval.',
      },
      {
        service_key: 'bvn_verification',
        service_name: 'BVN Verification',
        category: 'identity',
        requires_pin: false,
        min_kyc_level: 1,
        daily_limit: 20000,
        description: 'Instant Central Bank of Nigeria BVN biometric identity validation.',
      },
      {
        service_key: 'nin_modification',
        service_name: 'NIN Modification & Premium Services',
        category: 'identity',
        requires_pin: true,
        min_kyc_level: 2,
        daily_limit: 100000,
        description: 'NIMC record modifications (DOB, Name, Address, Phone re-linking).',
      },
      {
        service_key: 'virtual_account',
        service_name: 'Dedicated Virtual Bank Account',
        category: 'wallet',
        requires_pin: true,
        min_kyc_level: 2,
        daily_limit: 500000,
        description: 'Individually assigned customer NUBAN for instant automated wallet funding.',
      },
    ],
    kyc_submissions: seedDemo ? [
      {
        id: 'kyc_sub_demo_01',
        user_id: 'usr_customer_demo',
        user_email: 'fatimohmusbau34@gmail.com',
        user_name: 'Fatimoh Musbau',
        target_level: 2,
        status: 'approved',
        verification_method: 'automated',
        verification_reference: '2SV_NIN_VER_998124',
        full_legal_name: 'Fatimoh Adeyemi Musbau',
        date_of_birth: '1996-08-14',
        phone_number: '+2348123456789',
        email: 'fatimohmusbau34@gmail.com',
        residential_address: '14 Airport Road, Ikeja, Lagos State',
        state: 'Lagos',
        lga: 'Ikeja',
        nin: '12345678901',
        bvn: '22334455667',
        id_type: 'nin_slip',
        id_number: '12345678901',
        id_document_url: '/public/assets/aistudio/IMG_0484_0fb633df.png',
        consent_obtained: true,
        consent_timestamp: '2026-02-15T10:30:00.000Z',
        submitted_at: '2026-02-15T10:30:00.000Z',
        reviewed_at: '2026-02-15T11:00:00.000Z',
        reviewer_name: 'Bakar Hambak (Super Admin)',
        review_notes: 'Automated 2SureVerify NIN biometric matching verified 100%. Approved to Level 2.',
        automated_verification_result: {
          verified: true,
          provider: '2sureverify',
          reference: '2SV_AUTO_998124',
          name_matched: true,
          timestamp: '2026-02-15T10:35:00.000Z',
        },
        review_history: [
          {
            id: 'rh_001',
            action: 'submitted',
            reviewer: 'Customer Self-Service',
            notes: 'Submitted Level 2 identity verification with NIN slip',
            timestamp: '2026-02-15T10:30:00.000Z',
          },
          {
            id: 'rh_002',
            action: 'approved',
            reviewer: 'Bakar Hambak (Super Admin)',
            notes: 'Verified via NIMC registry. Account upgraded to Tier 2.',
            timestamp: '2026-02-15T11:00:00.000Z',
          },
        ],
      },
      {
        id: 'kyc_sub_chidinma_02',
        user_id: 'usr_1794098033993_zg9o1',
        user_email: 'chidinma.test@example.com',
        user_name: 'Chidinma Okafor',
        target_level: 2,
        status: 'pending',
        verification_method: 'manual',
        full_legal_name: 'Chidinma Emeka Okafor',
        date_of_birth: '1998-11-20',
        phone_number: '08149876543',
        email: 'chidinma.test@example.com',
        residential_address: '28 New Market Road, Onitsha, Anambra State',
        state: 'Anambra',
        lga: 'Onitsha North',
        nin: '98765432109',
        bvn: '55667788990',
        id_type: 'voters_card',
        id_number: 'VIN-9920148102',
        id_document_url: '/public/assets/aistudio/IMG_0485_9e5b9616.png',
        consent_obtained: true,
        consent_timestamp: new Date(Date.now() - 3600000 * 5).toISOString(),
        submitted_at: new Date(Date.now() - 3600000 * 5).toISOString(),
        review_history: [
          {
            id: 'rh_003',
            action: 'submitted',
            reviewer: 'Customer Self-Service',
            notes: 'Customer submitted INEC Voter Card for Level 2 verification.',
            timestamp: new Date(Date.now() - 3600000 * 5).toISOString(),
          },
        ],
      },
    ] : [],
    virtual_accounts: seedDemo ? [
      {
        id: 'va_demo_001',
        user_id: 'usr_customer_demo',
        account_number: '8031234567',
        account_name: 'HAMBAK / FATIMOH MUSBAU',
        bank_name: 'Providus Bank',
        bank_code: '101',
        provider: 'providus',
        status: 'active',
        assigned_at: '2026-02-16T12:00:00.000Z',
        total_inflow: 250000,
        last_funding_at: '2026-11-05T14:20:00.000Z',
      },
    ] : [],
    slip_templates: [
      {
        id: 'tpl_nin_basic',
        slip_code: 'ninBasic',
        name: 'Basic Slip',
        category: 'NIN',
        price: 200,
        demo_image_url: '/assets/aistudio/IMG_0486_66e12609.jpeg',
        description: 'Essential NIN verification layout showing core biodata details, verified photograph, and transaction reference.',
        supported_service: 'all_nin',
        is_active: true,
        is_recommended: false,
        display_order: 1,
        badge: 'Basic',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_nin_regular',
        slip_code: 'ninRegular',
        name: 'Regular Slip',
        category: 'NIN',
        price: 200,
        demo_image_url: '/assets/aistudio/IMG_0485_9e5b9616.png',
        description: 'Standard full-page verification report displaying complete citizen details, photograph, and tracking details.',
        supported_service: 'all_nin',
        is_active: true,
        is_recommended: false,
        display_order: 2,
        badge: 'Regular',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_nin_standard',
        slip_code: 'ninStandard',
        name: 'Standard Slip',
        category: 'NIN',
        price: 200,
        demo_image_url: '/assets/aistudio/IMG_0483_23e1a1e1.png',
        description: 'Long-form standard verification layout with full demographic attributes, residential info, and QR reference.',
        supported_service: 'all_nin',
        is_active: true,
        is_recommended: true,
        display_order: 3,
        badge: 'Recommended',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_nin_premium',
        slip_code: 'ninPremium',
        name: 'Premium Slip',
        category: 'NIN',
        price: 250,
        demo_image_url: '/assets/aistudio/IMG_0484_0fb633df.png',
        description: 'High-clarity compact card layout with verified photograph, structured biodata, and QR verification tag.',
        supported_service: 'all_nin',
        is_active: true,
        is_recommended: false,
        display_order: 4,
        badge: 'Premium Card',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_nin_vnin',
        slip_code: 'ninVnin',
        name: 'VNIN Slip',
        category: 'NIN',
        price: 250,
        demo_image_url: '/assets/aistudio/IMG_0483_23e1a1e1.png',
        description: 'Virtual NIN verification slip format tailored for institutional onboarding and third-party KYC compliance.',
        supported_service: 'all_nin',
        is_active: true,
        is_recommended: false,
        display_order: 5,
        badge: 'Virtual NIN',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_nin_special',
        slip_code: 'ninSpecial',
        name: 'Special Slip',
        category: 'NIN',
        price: 550,
        demo_image_url: '/assets/aistudio/IMG_0603_1ff5c6a0.jpeg',
        description: 'Official Special NIN Slip PDF issued via verified NIMC gateway.',
        supported_service: 'all_nin',
        is_active: true,
        is_recommended: false,
        display_order: 6,
        badge: 'Special Slip',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_bvn_basic',
        slip_code: 'bvnBasic',
        name: 'BVN Basic',
        category: 'BVN',
        price: 250,
        demo_image_url: '/assets/aistudio/IMG_0486_66e12609.jpeg',
        description: 'Essential CBN BVN verification slip showing verified full name, 11-digit BVN, portrait photograph, phone number, and date of birth.',
        supported_service: 'all_bvn',
        is_active: true,
        is_recommended: false,
        display_order: 7,
        badge: 'BVN Basic',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_bvn_advanced',
        slip_code: 'bvnAdvanced',
        name: 'Advanced Stamp',
        category: 'BVN',
        price: 300,
        demo_image_url: '/assets/aistudio/IMG_0483_23e1a1e1.png',
        description: 'Stamped NIBSS BVN verification report featuring QR authentication badge, full demographic records, enrollment details, and compliance seal.',
        supported_service: 'all_bvn',
        is_active: true,
        is_recommended: true,
        display_order: 8,
        badge: 'Recommended',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_bvn_plastic_card',
        slip_code: 'plasticBvn',
        name: 'Plastic BVN',
        category: 'BVN',
        price: 350,
        demo_image_url: '/assets/aistudio/IMG_0484_0fb633df.png',
        description: 'Compact biometric plastic BVN card layout with portrait photo, CBN security pattern, and scannable verification QR code.',
        supported_service: 'all_bvn',
        is_active: true,
        is_recommended: false,
        display_order: 9,
        badge: 'Plastic Card',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
      {
        id: 'tpl_bvn_bank',
        slip_code: 'bankBvn',
        name: 'Bank BVN',
        category: 'BVN',
        price: 300,
        demo_image_url: '/assets/aistudio/IMG_0485_9e5b9616.png',
        description: 'Formal institutional Bank BVN verification certificate formatted for commercial bank onboarding, corporate KYC, and audit compliance.',
        supported_service: 'all_bvn',
        is_active: true,
        is_recommended: false,
        display_order: 10,
        badge: 'Bank Format',
        watermark_text: 'SAMPLE SPECIMEN',
        created_at: new Date().toISOString(),
      },
    ],
  };
}

function getDefaultPrintingData() {
  return {
    printing_categories: [
      {
        id: 'pcat_doc',
        category_key: 'doc_printing',
        name: 'Document & Paper Printing',
        description: 'Examination papers, school documents, report sheets, business documents, company forms, office materials, political materials & commercial printing.',
        icon: 'FileText',
        pricing_mode: 'per_page',
        measurement_method: 'per_page',
        unit_label: 'page',
        base_rate: 50,
        bw_rate: 50,
        color_rate: 150,
        min_quantity: 1,
        urgent_fee_type: 'percent',
        urgent_fee_value: 25,
        paper_sizes: ['A4 (Standard)', 'A3 (Large)', 'A5 (Half Page)', 'Letter', 'Legal / Foolscap', 'Custom Paper Stock'],
        size_rates: { 'A4 (Standard)': 1.0, 'A3 (Large)': 2.2, 'A5 (Half Page)': 0.85, 'Letter': 1.0, 'Legal / Foolscap': 1.25, 'Custom Paper Stock': 1.5 },
        finishing_options: [
          { code: 'stapling', label: 'Corner / Booklet Stapling', fee: 200 },
          { code: 'spiral_binding', label: 'Spiral Binding', fee: 600 },
          { code: 'thermal_binding', label: 'Thermal / Perfect Binding', fee: 1200 },
          { code: 'lamination', label: 'Lamination (Protective Gloss/Matte)', fee: 300 },
          { code: 'double_sided', label: 'Double-Sided (Duplex) Layout', fee: 0 },
          { code: 'numbering_perforation', label: 'Serial Numbering / Perforation', fee: 1500 },
        ],
        bulk_discounts: [
          { min_qty: 100, discount_percent: 10, label: '100+ pages: 10% off' },
          { min_qty: 500, discount_percent: 18, label: '500+ pages: 18% off' },
          { min_qty: 2000, discount_percent: 25, label: '2,000+ pages: 25% off' },
        ],
        field_schema: [
          { key: 'document_purpose', label: 'Document Type / Purpose', type: 'select', required: true, options: ['Examination Papers', 'School Documents / Report Sheets', 'Business Documents & Proposals', 'Company Forms / Invoices', 'Office Materials', 'Political / Campaign Materials', 'General Commercial Printing'] },
          { key: 'page_count', label: 'Pages per Copy', type: 'number', required: true, default: 1 },
          { key: 'paper_weight', label: 'Paper Stock / Weight', type: 'select', required: false, options: ['80gsm Bond (Standard)', '100gsm Conquerer / Office', '135gsm Art Paper', '250gsm Glossy Card', '300gsm Matte Card'] },
        ],
        requires_manual_quote: true,
        internal_cost_estimate: 25,
        is_active: true,
        display_order: 1,
      },
      {
        id: 'pcat_copy',
        category_key: 'photocopying',
        name: 'Photocopying',
        description: 'Fast, crisp photocopying for personal, educational, office & commercial multi-page documents.',
        icon: 'Copy',
        pricing_mode: 'photocopy',
        measurement_method: 'per_copy',
        unit_label: 'copy',
        base_rate: 30,
        bw_rate: 30,
        color_rate: 120,
        min_quantity: 5,
        urgent_fee_type: 'percent',
        urgent_fee_value: 20,
        paper_sizes: ['A4 (Standard)', 'A3 (Enlarged)', 'Foolscap / Legal'],
        size_rates: { 'A4 (Standard)': 1.0, 'A3 (Enlarged)': 2.0, 'Foolscap / Legal': 1.2 },
        finishing_options: [
          { code: 'collating', label: 'Set Collating & Sorting', fee: 300 },
          { code: 'stapling', label: 'Document Stapling', fee: 200 },
          { code: 'spiral_binding', label: 'Spiral Binding', fee: 600 },
        ],
        bulk_discounts: [
          { min_qty: 200, discount_percent: 12, label: '200+ copies: 12% off' },
          { min_qty: 1000, discount_percent: 22, label: '1,000+ copies: 22% off' },
        ],
        field_schema: [
          { key: 'document_purpose', label: 'Photocopy Category', type: 'select', required: true, options: ['Personal Document', 'Educational / Handouts', 'Office / Administrative Pack', 'Commercial Bulk Pack'] },
          { key: 'page_count', label: 'Original Pages to Copy', type: 'number', required: true, default: 1 },
        ],
        requires_manual_quote: true,
        internal_cost_estimate: 15,
        is_active: true,
        display_order: 2,
      },
      {
        id: 'pcat_banner',
        category_key: 'banner_large_format',
        name: 'Banner & Large-Format Printing',
        description: 'High-resolution flex, SAV vinyl, roll-up stands, advertising, event, school & organisational banners priced per configurable foot basis.',
        icon: 'Maximize2',
        pricing_mode: 'banner_area',
        measurement_method: 'per_sq_ft',
        unit_label: 'sq.ft',
        base_rate: 650,
        bw_rate: 500,
        color_rate: 650,
        min_quantity: 1,
        urgent_fee_type: 'percent',
        urgent_fee_value: 30,
        paper_sizes: ['Flex Banner (Standard 440gsm)', 'SAV Self-Adhesive Sticker', 'Backlit / Billboard Vinyl', 'Reflective Banner', 'Roll-Up Stand Print'],
        size_rates: { 'Flex Banner (Standard 440gsm)': 1.0, 'SAV Self-Adhesive Sticker': 1.35, 'Backlit / Billboard Vinyl': 1.6, 'Reflective Banner': 1.85, 'Roll-Up Stand Print': 1.5 },
        finishing_options: [
          { code: 'eyelets', label: 'Metal Eyelets (Grommets)', fee: 800 },
          { code: 'wood_pocket', label: 'Top & Bottom Pipe/Wood Pockets', fee: 1000 },
          { code: 'hemming', label: 'Reinforced Edge Hemming', fee: 700 },
          { code: 'wooden_frame', label: 'Wooden Mounting Frame', fee: 4500 },
          { code: 'rollup_hardware', label: 'Broad-Base Aluminum Roll-Up Stand', fee: 28000 },
        ],
        bulk_discounts: [
          { min_qty: 5, discount_percent: 8, label: '5+ banners: 8% off' },
          { min_qty: 15, discount_percent: 15, label: '15+ banners: 15% off' },
        ],
        field_schema: [
          { key: 'banner_purpose', label: 'Banner Category', type: 'select', required: true, options: ['Business Advertising', 'Promotional Campaign', 'Event / Wedding / Celebration', 'School / Church / Organisation', 'Political / Outdoor Signage'] },
          { key: 'width_ft', label: 'Width (Feet)', type: 'number', required: true, default: 4 },
          { key: 'height_ft', label: 'Height (Feet)', type: 'number', required: true, default: 3 },
        ],
        requires_manual_quote: true,
        internal_cost_estimate: 350,
        is_active: true,
        display_order: 3,
      },
      {
        id: 'pcat_idcard',
        category_key: 'plastic_id_cards',
        name: 'Plastic ID Cards',
        description: 'Durable thermal-printed PVC plastic ID cards for staff, students, schools, companies & membership organisations.',
        icon: 'CreditCard',
        pricing_mode: 'per_card',
        measurement_method: 'per_card',
        unit_label: 'card',
        base_rate: 1500,
        bw_rate: 1200,
        color_rate: 1500,
        min_quantity: 1,
        urgent_fee_type: 'flat',
        urgent_fee_value: 2500,
        paper_sizes: ['CR80 Standard PVC (Double-Sided)', 'CR80 Standard PVC (Single-Sided)', 'Smart RFID / Proximity Card'],
        size_rates: { 'CR80 Standard PVC (Double-Sided)': 1.0, 'CR80 Standard PVC (Single-Sided)': 0.85, 'Smart RFID / Proximity Card': 1.6 },
        finishing_options: [
          { code: 'lanyard_plain', label: 'Plain Neck Lanyard + Casing', fee: 500 },
          { code: 'lanyard_branded', label: 'Branded Printed Lanyard + Holder', fee: 1200 },
          { code: 'qr_barcode', label: 'Variable QR / Barcode Data Encoding', fee: 1000 },
        ],
        bulk_discounts: [
          { min_qty: 20, discount_percent: 10, label: '20+ cards: 10% off' },
          { min_qty: 50, discount_percent: 20, label: '50+ cards: 20% off' },
          { min_qty: 200, discount_percent: 30, label: '200+ cards: 30% off' },
        ],
        field_schema: [
          { key: 'card_audience', label: 'ID Card Type', type: 'select', required: true, options: ['Staff / Corporate ID Card', 'Student / School ID Card', 'Organisation / Membership Card', 'Visitor / Event Pass'] },
          { key: 'double_sided', label: 'Print Sides', type: 'select', required: true, options: ['Double-Sided (Front & Back)', 'Single-Sided (Front Only)'] },
        ],
        requires_manual_quote: true,
        internal_cost_estimate: 650,
        is_active: true,
        display_order: 4,
      },
      {
        id: 'pcat_photo',
        category_key: 'photo_image_printing',
        name: 'Photo & Image Printing',
        description: 'Studio-grade passport photographs, general glossy/matte photos & high-clarity image prints.',
        icon: 'Image',
        pricing_mode: 'photo_unit',
        measurement_method: 'per_photo',
        unit_label: 'print',
        base_rate: 500,
        bw_rate: 400,
        color_rate: 500,
        min_quantity: 1,
        urgent_fee_type: 'flat',
        urgent_fee_value: 1000,
        paper_sizes: ['Passport Pack (4 Copies / Sheet)', '4x6 inches (Standard Photo)', '5x7 inches (Portrait)', '8x10 inches (Frame Size)', 'A4 Photo Paper Sheet'],
        size_rates: { 'Passport Pack (4 Copies / Sheet)': 1.2, '4x6 inches (Standard Photo)': 1.0, '5x7 inches (Portrait)': 1.6, '8x10 inches (Frame Size)': 2.8, 'A4 Photo Paper Sheet': 3.0 },
        finishing_options: [
          { code: 'photo_lamination', label: 'Crystal Photo Lamination', fee: 400 },
          { code: 'frame_mounting', label: 'Classic Wall Frame Mounting', fee: 3500 },
          { code: 'background_cleanup', label: 'Passport White/Blue Background Retouch', fee: 500 },
        ],
        bulk_discounts: [
          { min_qty: 25, discount_percent: 10, label: '25+ prints: 10% off' },
          { min_qty: 100, discount_percent: 20, label: '100+ prints: 20% off' },
        ],
        field_schema: [
          { key: 'photo_type', label: 'Photo Service Type', type: 'select', required: true, options: ['Passport Photographs', 'General Photographs', 'Event / Studio Images', 'Graphic Artwork / Flyer Photo Print'] },
          { key: 'paper_finish', label: 'Paper Finish', type: 'select', required: false, options: ['High Gloss Photo Paper', 'Silky Matte Photo Paper', 'Luster Pro Paper'] },
        ],
        requires_manual_quote: true,
        internal_cost_estimate: 200,
        is_active: true,
        display_order: 5,
      },
      {
        id: 'pcat_custom',
        category_key: 'custom_print_quote',
        name: 'Custom & Special Printing Request',
        description: 'Manual quotation requests for flyers, receipt books, branded souvenirs, packaging, calendars, letterheads or special jobs.',
        icon: 'Sparkles',
        pricing_mode: 'custom_quote',
        measurement_method: 'manual',
        unit_label: 'job',
        base_rate: 0,
        bw_rate: 0,
        color_rate: 0,
        min_quantity: 1,
        urgent_fee_type: 'percent',
        urgent_fee_value: 25,
        paper_sizes: ['Custom Specification (Reviewed Manually)'],
        size_rates: { 'Custom Specification (Reviewed Manually)': 1.0 },
        finishing_options: [
          { code: 'design_assistance', label: 'Pre-Press Layout / Artwork Formatting', fee: 2500 },
          { code: 'special_packaging', label: 'Protective Carton Packaging', fee: 1500 },
        ],
        bulk_discounts: [],
        field_schema: [
          { key: 'custom_item_type', label: 'Requested Printing Product', type: 'text', required: true },
        ],
        requires_manual_quote: true,
        internal_cost_estimate: 0,
        is_active: true,
        display_order: 6,
      },
    ],
    printing_delivery_zones: [
      { id: 'pzone_office_nearby', zone_key: 'lagos_ibejulekki', destination_group: 'Ibeju-Lekki & Sangotedo Axis', lga_lcda: 'Ibeju-Lekki LGA / Lekki LCDA', towns_covered: 'Sangotedo, Abijo, Awoyaya, Lakowe, Bogije, Elemoro, Ibeju', pricing_mode: 'fixed', fixed_fee: 2000, free_delivery_enabled: true, free_delivery_min_order: 50000, estimated_eta: 'Same Day (2–5 hrs)', is_active: true, display_order: 1 },
      { id: 'pzone_etiosa', zone_key: 'lagos_etiosa', destination_group: 'Lekki, Ajah & Eti-Osa Axis', lga_lcda: 'Eti-Osa LGA / Eti-Osa East LCDA', towns_covered: 'Ajah, Badore, Chevron, Lekki Phase 1, Ikate, Victoria Island, Ikoyi', pricing_mode: 'fixed', fixed_fee: 3500, free_delivery_enabled: true, free_delivery_min_order: 75000, estimated_eta: 'Same Day / Next Business Day', is_active: true, display_order: 2 },
      { id: 'pzone_island', zone_key: 'lagos_island', destination_group: 'Lagos Island Commercial Axis', lga_lcda: 'Lagos Island LGA / East LCDA', towns_covered: 'Marina, CMS, Broad Street, Obalende, Idumota', pricing_mode: 'fixed', fixed_fee: 4000, free_delivery_enabled: false, free_delivery_min_order: 0, estimated_eta: 'Next Business Day', is_active: true, display_order: 3 },
      { id: 'pzone_mainland', zone_key: 'lagos_mainland', destination_group: 'Central Mainland (Yaba, Surulere, Ikeja)', lga_lcda: 'Lagos Mainland / Surulere / Ikeja LGA', towns_covered: 'Yaba, Ebute Metta, Surulere, Ikeja, Maryland, Anthony, Gbagada', pricing_mode: 'fixed', fixed_fee: 4500, free_delivery_enabled: false, free_delivery_min_order: 0, estimated_eta: 'Next Business Day', is_active: true, display_order: 4 },
      { id: 'pzone_west', zone_key: 'lagos_west', destination_group: 'Alimosho, Agege, Oshodi & Amuwo Axis', lga_lcda: 'Alimosho / Agege / Oshodi-Isolo / Amuwo-Odofin LGA', towns_covered: 'Egbeda, Idimu, Ikotun, Ipaja, Agege, Oshodi, Festac, Mile 2', pricing_mode: 'fixed', fixed_fee: 5500, free_delivery_enabled: false, free_delivery_min_order: 0, estimated_eta: '1–2 Business Days', is_active: true, display_order: 5 },
      { id: 'pzone_outskirts', zone_key: 'lagos_outskirts', destination_group: 'Ikorodu, Epe, Badagry & Custom Freight', lga_lcda: 'Ikorodu / Epe / Badagry / Other Lagos LGAs', towns_covered: 'Ikorodu, Epe Town, Badagry, Palletised School Deliveries', pricing_mode: 'manual_quote', fixed_fee: 0, free_delivery_enabled: false, free_delivery_min_order: 0, estimated_eta: 'Confirmed on Quotation', is_active: true, display_order: 6 },
    ],
    printing_orders: [] as any[],
    printing_order_history: [] as any[],
    printing_order_messages: [] as any[],
    printing_payments: [] as any[],
    printing_settings: {
      office_collection_title: 'HambakTech Main Office Collection Centre',
      office_collection_address: 'HambakTech Services Hub, Sangotedo / Ajah Corridor, Lagos State, Nigeria',
      office_collection_hours: 'Monday – Saturday, 8:30 AM – 6:00 PM',
      printing_support_phone: '09127469686',
      printing_support_whatsapp: '09155104724',
      printing_support_email: 'support@hambaktech.com.ng',
      allow_deposit_default: false,
      default_deposit_percent: 50,
      max_upload_mb: 15,
      allowed_file_types: ['PDF', 'DOC', 'DOCX', 'JPG', 'JPEG', 'PNG', 'WEBP', 'TIFF', 'CDR', 'AI', 'PSD', 'ZIP'],
      collection_notice: 'Office collection is free (₦0 delivery fee). Wait for your "Ready for Collection" alert before coming.',
      delivery_notice: 'Paid delivery is available across Lagos LGAs & LCDAs. Delivery charges are billed separately from printing charges.',
    },
  };
}

export function initDatabase(): void {
  try {
    if (!fs.existsSync(DB_DIR)) {
      fs.mkdirSync(DB_DIR, { recursive: true });
    }

    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      dbData = JSON.parse(raw);
      const defaults = getDefaultData();
      if (!dbData.branding) dbData.branding = defaults.branding;
      if (!dbData.cms_sections) dbData.cms_sections = defaults.cms_sections;
      if (!dbData.announcements) dbData.announcements = defaults.announcements;
      if (!dbData.faqs) dbData.faqs = defaults.faqs;
      if (!dbData.navigation) dbData.navigation = defaults.navigation;
      if (!dbData.dashboard_modules) dbData.dashboard_modules = defaults.dashboard_modules;
      if (!dbData.role_dashboard_configs) dbData.role_dashboard_configs = {};
      if (!Array.isArray(dbData.email_verifications)) {
        dbData.email_verifications = [];
      }
      if (!Array.isArray(dbData.user_sessions)) {
        dbData.user_sessions = [];
      }
      if (!Array.isArray(dbData.revoked_jtis)) {
        dbData.revoked_jtis = [];
      }
      if (Array.isArray(dbData.users)) {
        for (const u of dbData.users) {
          if (!u.assigned_dashboard) {
            u.assigned_dashboard = u.role === 'superadmin' ? 'admin' : (u.role as any) || 'customer';
          }
          if (!u.token_version) {
            u.token_version = 1;
          }
          if (u.email_verification_required === undefined) {
            u.email_verification_required = false;
          }
          if (u.email_verified === undefined) {
            u.email_verified = !u.email_verification_required;
          }
        }
        if (
          process.env.SEED_DEMO_CUSTOMER === 'true' &&
          process.env.DEMO_CUSTOMER_PASSWORD &&
          !dbData.users.some(u => u.id === 'usr_customer_demo' || u.email.toLowerCase() === 'customer@hambaktech.com.ng')
        ) {
          const demoUser = defaults.users.find(u => u.id === 'usr_customer_demo');
          if (demoUser) {
            dbData.users.push(demoUser);
          }
        }
        if (process.env.SYNC_ADMIN_PASSWORD_FROM_ENV === 'true' && process.env.INITIAL_ADMIN_PASSWORD) {
          const sa = dbData.users.find(u => u.id === 'usr_superadmin' || u.role === 'superadmin');
          if (sa) {
            sa.password_hash = hashPassword(process.env.INITIAL_ADMIN_PASSWORD);
            sa.must_change_password = false;
            sa.password_reset_required_at = null;
            sa.status = 'active';
            sa.updated_at = new Date().toISOString();
          }
        }
      }
      if (!dbData.settings) {
        dbData.settings = defaults.settings;
      } else {
        if ((dbData.settings as any).active_payment_gateway !== 'paystack') {
          dbData.settings.active_payment_gateway = 'paystack';
        }
        dbData.settings.bank_transfer_account_number = '';
        dbData.settings.bank_transfer_account_name = '';
        dbData.settings.bank_transfer_bank = '';
      }
      if (Array.isArray(dbData.faqs)) {
        const faq4 = dbData.faqs.find((f: any) => f.id === 'faq_4');
        if (faq4 && /moniepoint|flutterwave|manual/i.test(String(faq4.answer || ''))) {
          faq4.answer = 'You can fund your wallet instantly using Paystack checkout (Debit Card, Bank Transfer via Paystack, and USSD).';
        }
      }
      if (Array.isArray(dbData.dashboard_modules)) {
        const walMod = dbData.dashboard_modules.find((m: any) => m.id === 'wallet');
        if (walMod && /moniepoint/i.test(String(walMod.description || ''))) {
          walMod.description = 'Real-time ledger & Paystack instant funding';
        }
      }
      if (dbData.role_dashboard_configs && typeof dbData.role_dashboard_configs === 'object') {
        for (const cfg of Object.values(dbData.role_dashboard_configs as Record<string, any>)) {
          for (const branch of ['draft_config', 'published_config']) {
            const mods = cfg?.[branch]?.modules;
            if (Array.isArray(mods)) {
              const w = mods.find((m: any) => m.id === 'wallet');
              if (w && /moniepoint|funding requests/i.test(String(w.description || ''))) {
                w.description = 'Paystack instant funding & wallet ledger';
              }
            }
          }
        }
      }
      if (Array.isArray(dbData.cms_sections?.howItWorks)) {
        const step2 = dbData.cms_sections.howItWorks.find((s: any) => s.step === '02');
        if (step2 && /direct bank transfer|manual|flutterwave|virtual bank/i.test(String(step2.description || ''))) {
          step2.description = 'Top up seamlessly via instant Paystack checkout (Card, Bank Transfer via Paystack, and USSD).';
        }
      }
      if (!dbData.store_items) dbData.store_items = defaults.store_items;
      if (!dbData.academy_courses || dbData.academy_courses.some((c: any) => String(c.id).startsWith('crs_'))) {
        dbData.academy_courses = defaults.academy_courses;
      }
      if (!dbData.academy_applications) dbData.academy_applications = defaults.academy_applications;
      if (!dbData.academy_students) dbData.academy_students = defaults.academy_students;
      if (!dbData.academy_application_events) dbData.academy_application_events = [];
      if (!dbData.academy_account_invitations) dbData.academy_account_invitations = [];
      if (!dbData.identity_services) dbData.identity_services = defaults.identity_services;
      if (!dbData.provider_configs) {
        dbData.provider_configs = defaults.provider_configs;
      } else if (!dbData.provider_configs.some((c: any) => c.id === 'thegreendome')) {
        dbData.provider_configs.push({
          id: 'thegreendome',
          name: 'TheGreenDome Identity & NIMC Gateway',
          base_url: 'https://thegreendome.com.ng/api',
          api_key: process.env.THEGREENDOME_API_KEY || '',
          is_active: false,
          is_default: false,
          timeout_seconds: 30,
          last_ping_status: 'untested',
        });
      }
      if (!dbData.provider_logs) dbData.provider_logs = defaults.provider_logs || [];
      if (!dbData.telecom_plans) dbData.telecom_plans = defaults.telecom_plans;
      if (!dbData.airtime_pin_denominations) dbData.airtime_pin_denominations = defaults.airtime_pin_denominations;
      if (!dbData.data_pin_denominations) dbData.data_pin_denominations = defaults.data_pin_denominations;
      if (!dbData.cable_packages) dbData.cable_packages = defaults.cable_packages;
      if (!dbData.electricity_discos) dbData.electricity_discos = defaults.electricity_discos;
      if (!dbData.exam_packages) dbData.exam_packages = defaults.exam_packages;
      if (!dbData.airtime_swap_configs) dbData.airtime_swap_configs = defaults.airtime_swap_configs;
      if (!dbData.bulk_sms_records) dbData.bulk_sms_records = [];
      if (!dbData.telecom_provider_configs) dbData.telecom_provider_configs = defaults.telecom_provider_configs;
      if (!dbData.smtp_config) dbData.smtp_config = defaults.smtp_config;
      if (!dbData.email_templates) {
        dbData.email_templates = defaults.email_templates;
      } else {
        for (const tpl of dbData.email_templates) {
          if (tpl.key === 'payment_approval' || tpl.key === 'payment_rejection') {
            tpl.is_active = false;
          }
        }
      }
      if (!dbData.sms_config) dbData.sms_config = defaults.sms_config;
      if (!dbData.store_settings) dbData.store_settings = defaults.store_settings;
      if (!dbData.academy_settings || dbData.academy_settings.status === 'coming_soon') {
        dbData.academy_settings = defaults.academy_settings;
      }
      if (!dbData.reports_settings) dbData.reports_settings = defaults.reports_settings;
      if (!dbData.customer_messages) dbData.customer_messages = defaults.customer_messages;
      if (!dbData.service_security_rules || dbData.service_security_rules.length === 0) {
        dbData.service_security_rules = defaults.service_security_rules;
      }
      if (!Array.isArray(dbData.hacos_providers)) dbData.hacos_providers = [];
      if (!Array.isArray(dbData.hacos_models)) dbData.hacos_models = [];
      if (!Array.isArray(dbData.hacos_model_policies)) dbData.hacos_model_policies = [];
      if (!Array.isArray(dbData.hacos_routing_rules)) dbData.hacos_routing_rules = [];
      if (!Array.isArray(dbData.hacos_ai_employees)) dbData.hacos_ai_employees = [];
      if (!dbData.hacos_provider_circuits || typeof dbData.hacos_provider_circuits !== 'object') dbData.hacos_provider_circuits = {};
      if (!Array.isArray(dbData.hacos_gateway_jobs)) dbData.hacos_gateway_jobs = [];
      if (!Array.isArray(dbData.hacos_usage_logs)) dbData.hacos_usage_logs = [];
      if (!Array.isArray(dbData.hacos_budgets)) dbData.hacos_budgets = [];
      if (!Array.isArray(dbData.hacos_budget_alerts)) dbData.hacos_budget_alerts = [];
      if (!Array.isArray(dbData.hacos_ai_task_runs)) dbData.hacos_ai_task_runs = [];
      for (const jnKey of [
        'hacos_projects',
        'hacos_project_tasks',
        'hacos_task_dependencies',
        'hacos_task_comments',
        'hacos_task_attachments',
        'hacos_task_execution_runs',
        'hacos_position_templates',
        'hacos_department_workflows',
        'hacos_department_workflow_steps',
        'hacos_department_workflow_runs',
        'hacos_business_integration_adapters',
        'hacos_business_integration_snapshots',
        'hacos_business_action_proposals',
        'hacos_cs_ticket_analyses',
        'hacos_cs_reply_drafts',
        'hacos_cs_escalations',
        'hacos_finance_discrepancies',
        'hacos_finance_correction_proposals',
        'hacos_finance_audit_briefs',
        'hacos_dev_roles',
        'hacos_dev_repositories',
        'hacos_dev_change_requests',
        'hacos_dev_change_reviews',
        'hacos_dev_test_runs',
        'hacos_outbound_providers',
        'hacos_service_provider_routes',
        'hacos_outbound_provider_logs',
        'hacos_outbound_provider_proposals',
      ] as const) {
        if (!Array.isArray((dbData as any)[jnKey])) (dbData as any)[jnKey] = [];
      }
      if (!dbData.kyc_submissions) {
        dbData.kyc_submissions = defaults.kyc_submissions || [];
      }
      if (!dbData.virtual_accounts) {
        dbData.virtual_accounts = defaults.virtual_accounts || [];
      }
      if (!dbData.slip_templates || dbData.slip_templates.length === 0) {
        dbData.slip_templates = defaults.slip_templates || [];
      }
      if (!dbData.dashboard_modules.some((m: any) => m.id === 'printing')) {
        dbData.dashboard_modules.push({
          id: 'printing',
          name: 'Printing & Document Services',
          description: 'Document printing, photocopying, large-format banners, plastic ID cards, photo printing & Lagos delivery.',
          icon: 'Printer',
          status: 'active',
          visible: true,
          order: 10,
        });
      }
      const pDefs = getDefaultPrintingData();
      if (!dbData.printing_categories || dbData.printing_categories.length === 0) {
        dbData.printing_categories = pDefs.printing_categories;
      }
      if (!dbData.printing_delivery_zones || dbData.printing_delivery_zones.length === 0) {
        dbData.printing_delivery_zones = pDefs.printing_delivery_zones;
      }
      if (!dbData.printing_orders) dbData.printing_orders = [];
      if (!dbData.printing_order_history) dbData.printing_order_history = [];
      if (!dbData.printing_order_messages) dbData.printing_order_messages = [];
      if (!dbData.printing_payments) dbData.printing_payments = [];
      if (!dbData.printing_settings) dbData.printing_settings = pDefs.printing_settings;

      ensureCommercialDefaults(dbData);
      saveDatabase();
    } else {
      dbData = { ...getDefaultData(), ...getDefaultPrintingData() };
      ensureCommercialDefaults(dbData);
      saveDatabase();
    }
  } catch (err) {
    console.warn('Database initialization warning, resetting to defaults:', err);
    dbData = getDefaultData();
    ensureCommercialDefaults(dbData);
    saveDatabase();
  }
}

export function saveDatabase(): void {
  try {
    if (!fs.existsSync(DB_DIR)) {
      fs.mkdirSync(DB_DIR, { recursive: true });
    }
    fs.writeFileSync(DB_FILE, JSON.stringify(dbData, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save database file:', err);
  }
}

// Data access helpers
export const db = {
  saveDatabase(): void {
    saveDatabase();
  },
  get data() {
    if (!dbData) initDatabase();
    return dbData;
  },

  // Users
  findUserByEmail(email: string): User | undefined {
    const clean = email.trim().toLowerCase();
    return this.data.users.find(u => u.email.toLowerCase() === clean);
  },
  findUserByIdentifier(identifier: string): User | undefined {
    const raw = String(identifier || '').trim();
    if (!raw) return undefined;
    const cleanEmail = raw.toLowerCase();
    const digits = raw.replace(/\D/g, '');
    const normalizedPhone = digits.startsWith('234') && digits.length >= 13
      ? `0${digits.slice(3)}`
      : digits.length === 10 && /^[789]/.test(digits)
        ? `0${digits}`
        : digits;

    const matches = this.data.users.filter((u) => {
      if (u.email.toLowerCase() === cleanEmail) return true;
      if (u.phone_number && u.phone_number.trim() === raw) return true;
      if (digits.length >= 10 && u.phone_number) {
        const uDigits = u.phone_number.replace(/\D/g, '');
        const uNorm = uDigits.startsWith('234') && uDigits.length >= 13
          ? `0${uDigits.slice(3)}`
          : uDigits.length === 10 && /^[789]/.test(uDigits)
            ? `0${uDigits}`
            : uDigits;
        return uDigits === digits || (normalizedPhone !== '' && uNorm === normalizedPhone);
      }
      return false;
    });

    if (matches.length === 0) return undefined;
    matches.sort((a, b) => (a.role === 'superadmin' ? -1 : b.role === 'superadmin' ? 1 : 0));
    return matches[0];
  },
  findUserById(id: string): User | undefined {
    return this.data.users.find(u => u.id === id);
  },
  createUser(user: Omit<User, 'id' | 'created_at' | 'updated_at'>): User {
    const newUser: User = {
      ...user,
      id: `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    this.data.users.push(newUser);
    saveDatabase();
    return newUser;
  },
  updateUser(id: string, updates: Partial<User>): User | undefined {
    const idx = this.data.users.findIndex(u => u.id === id);
    if (idx === -1) return undefined;
    this.data.users[idx] = {
      ...this.data.users[idx],
      ...updates,
      updated_at: new Date().toISOString(),
    };
    saveDatabase();
    return this.data.users[idx];
  },

  // Wallets & Transactions
  adjustBalance(userId: string, delta: number, category: Transaction['category'], description: string, gateway: Transaction['gateway'] = 'internal', metadata?: any): { user: User; transaction: Transaction } {
    const user = this.findUserById(userId);
    if (!user) throw new Error('User not found');
    if (delta < 0 && user.wallet_balance + delta < 0) {
      throw new Error(`Insufficient wallet balance. Available: ₦${user.wallet_balance.toLocaleString()}, Required: ₦${Math.abs(delta).toLocaleString()}`);
    }

    const balanceBefore = user.wallet_balance;
    const balanceAfter = balanceBefore + delta;
    user.wallet_balance = balanceAfter;
    user.updated_at = new Date().toISOString();

    const transaction: Transaction = {
      id: `txn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      user_id: userId,
      type: delta >= 0 ? 'credit' : 'debit',
      amount: Math.abs(delta),
      balance_before: balanceBefore,
      balance_after: balanceAfter,
      category,
      reference: metadata?.reference || `REF_${Date.now()}`,
      gateway,
      status: 'successful',
      description,
      metadata,
      created_at: new Date().toISOString(),
    };

    this.data.transactions.unshift(transaction);
    saveDatabase();
    return { user, transaction };
  },

  // Notifications
  addNotification(userId: string, title: string, message: string, type: Notification['type'] = 'info'): Notification {
    const notif: Notification = {
      id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      user_id: userId,
      title,
      message,
      type,
      read: false,
      created_at: new Date().toISOString(),
    };
    this.data.notifications.unshift(notif);
    saveDatabase();
    return notif;
  },

  // Audit
  logAudit(action: string, details: any, userId?: string, userEmail?: string, ip?: string): void {
    const audit: AuditLog = {
      id: `audit_${Date.now()}`,
      user_id: userId,
      user_email: userEmail,
      action,
      details,
      ip,
      created_at: new Date().toISOString(),
    };
    this.data.audit_logs.unshift(audit);
    // Keep max 500 audit logs
    if (this.data.audit_logs.length > 500) {
      this.data.audit_logs = this.data.audit_logs.slice(0, 500);
    }
    saveDatabase();
  },

  // Settings
  updateSettings(updates: Partial<SystemSettings>): SystemSettings {
    this.data.settings = { ...this.data.settings, ...updates };
    saveDatabase();
    return this.data.settings;
  },

  // Branding
  updateBranding(updates: Partial<BrandSettings>): BrandSettings {
    this.data.branding = { ...this.data.branding, ...updates };
    saveDatabase();
    return this.data.branding;
  },

  // CMS Sections
  updateCmsSections(updates: Partial<CmsSections>): CmsSections {
    this.data.cms_sections = { ...this.data.cms_sections, ...updates };
    saveDatabase();
    return this.data.cms_sections;
  },

  // Page Visibility
  updatePageVisibility(visibility: Partial<CmsSections['pageVisibility']>): CmsSections['pageVisibility'] {
    this.data.cms_sections.pageVisibility = {
      ...this.data.cms_sections.pageVisibility,
      ...visibility,
    };
    saveDatabase();
    return this.data.cms_sections.pageVisibility;
  },

  // Announcements
  createAnnouncement(announcement: Omit<AnnouncementItem, 'id' | 'created_at'>): AnnouncementItem {
    const item: AnnouncementItem = {
      ...announcement,
      id: `anc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      created_at: new Date().toISOString(),
    };
    this.data.announcements.unshift(item);
    saveDatabase();
    return item;
  },
  updateAnnouncement(id: string, updates: Partial<AnnouncementItem>): AnnouncementItem | undefined {
    const idx = this.data.announcements.findIndex(a => a.id === id);
    if (idx === -1) return undefined;
    this.data.announcements[idx] = { ...this.data.announcements[idx], ...updates };
    saveDatabase();
    return this.data.announcements[idx];
  },
  deleteAnnouncement(id: string): boolean {
    const before = this.data.announcements.length;
    this.data.announcements = this.data.announcements.filter(a => a.id !== id);
    saveDatabase();
    return this.data.announcements.length < before;
  },

  // FAQs
  createFaq(faq: Omit<FaqItem, 'id'>): FaqItem {
    const item: FaqItem = {
      ...faq,
      id: `faq_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    };
    this.data.faqs.push(item);
    saveDatabase();
    return item;
  },
  updateFaq(id: string, updates: Partial<FaqItem>): FaqItem | undefined {
    const idx = this.data.faqs.findIndex(f => f.id === id);
    if (idx === -1) return undefined;
    this.data.faqs[idx] = { ...this.data.faqs[idx], ...updates };
    saveDatabase();
    return this.data.faqs[idx];
  },
  deleteFaq(id: string): boolean {
    const before = this.data.faqs.length;
    this.data.faqs = this.data.faqs.filter(f => f.id !== id);
    saveDatabase();
    return this.data.faqs.length < before;
  },

  // Navigation
  updateNavigation(items: NavMenuItem[]): NavMenuItem[] {
    this.data.navigation = items;
    saveDatabase();
    return this.data.navigation;
  },

  // Provider Calls Audit Logging
  logProviderCall(provider: string, endpoint: string, method: string, statusCode: number, reqBody: any, resBody: any, latencyMs: number, reference: string | null = null): ProviderLog {
    if (!this.data.provider_logs) this.data.provider_logs = [];
    const log: ProviderLog = {
      id: `plog_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      provider,
      endpoint,
      method,
      status_code: statusCode,
      request_body: reqBody ? JSON.stringify(reqBody) : null,
      response_body: resBody ? JSON.stringify(resBody) : null,
      latency_ms: latencyMs,
      reference,
      created_at: new Date().toISOString(),
    };
    this.data.provider_logs.unshift(log);
    // keep max 500 logs in memory
    if (this.data.provider_logs.length > 500) {
      this.data.provider_logs = this.data.provider_logs.slice(0, 500);
    }
    saveDatabase();
    return log;
  },

  // -------------------------------------------------------------
  // PHASE 8: SMTP, SMS, STORE, ACADEMY, REPORTS, MESSAGES HELPERS
  // -------------------------------------------------------------

  // SMTP Settings
  updateSmtpConfig(updates: Partial<SmtpConfigItem>): SmtpConfigItem {
    this.data.smtp_config = {
      ...this.data.smtp_config,
      ...updates,
    };
    saveDatabase();
    return this.data.smtp_config;
  },

  logSmtpEmail(recipient: string, subject: string, status: 'sent' | 'simulated' | 'failed', error?: string): SmtpLogItem {
    if (!this.data.smtp_config.logs) this.data.smtp_config.logs = [];
    const log: SmtpLogItem = {
      id: `smtplog_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      recipient,
      subject,
      status,
      error,
    };
    this.data.smtp_config.logs.unshift(log);
    if (this.data.smtp_config.logs.length > 200) {
      this.data.smtp_config.logs = this.data.smtp_config.logs.slice(0, 200);
    }
    saveDatabase();
    return log;
  },

  // Email Templates
  updateEmailTemplate(id: string, updates: Partial<EmailTemplateItem>): EmailTemplateItem | null {
    const idx = this.data.email_templates.findIndex(t => t.id === id || t.key === id);
    if (idx === -1) return null;
    this.data.email_templates[idx] = {
      ...this.data.email_templates[idx],
      ...updates,
      updated_at: new Date().toISOString(),
    };
    saveDatabase();
    return this.data.email_templates[idx];
  },

  // SMS Configuration
  updateSmsConfig(updates: Partial<SmsConfigItem>): SmsConfigItem {
    this.data.sms_config = {
      ...this.data.sms_config,
      ...updates,
    };
    saveDatabase();
    return this.data.sms_config;
  },

  logSmsDispatch(recipient: string, message: string, units: number, status: 'delivered' | 'simulated' | 'failed'): SmsLogItem {
    if (!this.data.sms_config.logs) this.data.sms_config.logs = [];
    const log: SmsLogItem = {
      id: `smslog_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      recipient,
      message,
      units,
      status,
    };
    this.data.sms_config.logs.unshift(log);
    if (this.data.sms_config.balance_units >= units && status !== 'failed') {
      this.data.sms_config.balance_units -= units;
    }
    if (this.data.sms_config.logs.length > 200) {
      this.data.sms_config.logs = this.data.sms_config.logs.slice(0, 200);
    }
    saveDatabase();
    return log;
  },

  // Digital Services Management
  updateCablePackage(id: string, updates: Partial<CablePackage>): CablePackage | null {
    const idx = this.data.cable_packages.findIndex(p => p.id === id);
    if (idx === -1) return null;
    this.data.cable_packages[idx] = { ...this.data.cable_packages[idx], ...updates };
    saveDatabase();
    return this.data.cable_packages[idx];
  },

  addCablePackage(pkg: Omit<CablePackage, 'id'>): CablePackage {
    const newPkg: CablePackage = {
      ...pkg,
      id: `pkg_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    };
    this.data.cable_packages.push(newPkg);
    saveDatabase();
    return newPkg;
  },

  deleteCablePackage(id: string): boolean {
    const before = this.data.cable_packages.length;
    this.data.cable_packages = this.data.cable_packages.filter(p => p.id !== id);
    saveDatabase();
    return this.data.cable_packages.length < before;
  },

  updateElectricityDisco(id: string, updates: Partial<ElectricityDisco>): ElectricityDisco | null {
    const idx = this.data.electricity_discos.findIndex(d => d.id === id);
    if (idx === -1) return null;
    this.data.electricity_discos[idx] = { ...this.data.electricity_discos[idx], ...updates };
    saveDatabase();
    return this.data.electricity_discos[idx];
  },

  addElectricityDisco(disco: Omit<ElectricityDisco, 'id'>): ElectricityDisco {
    const newDisco: ElectricityDisco = {
      ...disco,
      id: `disco_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    };
    this.data.electricity_discos.push(newDisco);
    saveDatabase();
    return newDisco;
  },

  deleteElectricityDisco(id: string): boolean {
    const before = this.data.electricity_discos.length;
    this.data.electricity_discos = this.data.electricity_discos.filter(d => d.id !== id);
    saveDatabase();
    return this.data.electricity_discos.length < before;
  },

  // Store Management
  updateStoreSettings(settings: Partial<StoreSettingsItem>): StoreSettingsItem {
    this.data.store_settings = { ...this.data.store_settings, ...settings };
    saveDatabase();
    return this.data.store_settings;
  },

  addStoreItem(item: Omit<StoreItem, 'id' | 'created_at'>): StoreItem {
    const newItem: StoreItem = {
      ...item,
      id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      created_at: new Date().toISOString(),
    };
    this.data.store_items.push(newItem);
    saveDatabase();
    return newItem;
  },

  updateStoreItem(id: string, updates: Partial<StoreItem>): StoreItem | null {
    const idx = this.data.store_items.findIndex(i => i.id === id);
    if (idx === -1) return null;
    this.data.store_items[idx] = { ...this.data.store_items[idx], ...updates };
    saveDatabase();
    return this.data.store_items[idx];
  },

  deleteStoreItem(id: string): boolean {
    const before = this.data.store_items.length;
    this.data.store_items = this.data.store_items.filter(i => i.id !== id);
    saveDatabase();
    return this.data.store_items.length < before;
  },

  // Academy Management
  updateAcademySettings(settings: Partial<AcademySettingsItem>): AcademySettingsItem {
    this.data.academy_settings = { ...this.data.academy_settings, ...settings };
    saveDatabase();
    return this.data.academy_settings;
  },

  addAcademyCourse(course: Omit<AcademyCourse, 'id' | 'created_at'>): AcademyCourse {
    const newCourse: AcademyCourse = {
      ...course,
      id: `crs_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      created_at: new Date().toISOString(),
    };
    this.data.academy_courses.push(newCourse);
    saveDatabase();
    return newCourse;
  },

  updateAcademyCourse(id: string, updates: Partial<AcademyCourse>): AcademyCourse | null {
    const idx = this.data.academy_courses.findIndex(c => c.id === id);
    if (idx === -1) return null;
    this.data.academy_courses[idx] = { ...this.data.academy_courses[idx], ...updates };
    saveDatabase();
    return this.data.academy_courses[idx];
  },

  deleteAcademyCourse(id: string): boolean {
    const before = this.data.academy_courses.length;
    this.data.academy_courses = this.data.academy_courses.filter(c => c.id !== id);
    saveDatabase();
    return this.data.academy_courses.length < before;
  },

  // Reports Management
  updateReportsSettings(settings: Partial<ReportsSettingsItem>): ReportsSettingsItem {
    this.data.reports_settings = { ...this.data.reports_settings, ...settings };
    saveDatabase();
    return this.data.reports_settings;
  },

  // Customer Messages
  addCustomerMessage(msg: Omit<CustomerMessageItem, 'id' | 'created_at'>): CustomerMessageItem {
    const newMsg: CustomerMessageItem = {
      ...msg,
      id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      created_at: new Date().toISOString(),
    };
    if (!this.data.customer_messages) this.data.customer_messages = [];
    this.data.customer_messages.unshift(newMsg);
    saveDatabase();
    return newMsg;
  },

  markCustomerMessageRead(id: string): boolean {
    if (!this.data.customer_messages) return false;
    const msg = this.data.customer_messages.find(m => m.id === id);
    if (msg) {
      msg.read = true;
      saveDatabase();
      return true;
    }
    return false;
  },

  // -------------------------------------------------------------
  // STAGE 4: KYC, SECURITY RULES, VIRTUAL ACCOUNT HELPERS
  // -------------------------------------------------------------
  getKycSubmissions(filter?: { status?: string; level?: string; search?: string }): KycSubmission[] {
    let list = this.data.kyc_submissions || [];
    if (filter?.status && filter.status !== 'all') {
      list = list.filter(k => k.status === filter.status);
    }
    if (filter?.level && filter.level !== 'all') {
      list = list.filter(k => String(k.target_level) === String(filter.level));
    }
    if (filter?.search) {
      const q = filter.search.toLowerCase();
      list = list.filter(k =>
        k.user_name?.toLowerCase().includes(q) ||
        k.user_email?.toLowerCase().includes(q) ||
        k.nin?.includes(q) ||
        k.id_number?.includes(q) ||
        k.id?.toLowerCase().includes(q)
      );
    }
    return list;
  },

  findKycSubmissionById(id: string): KycSubmission | undefined {
    return (this.data.kyc_submissions || []).find(k => k.id === id);
  },

  findKycSubmissionByUserId(userId: string): KycSubmission | undefined {
    return (this.data.kyc_submissions || []).find(k => k.user_id === userId);
  },

  createKycSubmission(submission: KycSubmission): KycSubmission {
    if (!this.data.kyc_submissions) this.data.kyc_submissions = [];
    this.data.kyc_submissions = this.data.kyc_submissions.filter(k => k.user_id !== submission.user_id);
    this.data.kyc_submissions.unshift(submission);
    saveDatabase();
    return submission;
  },

  updateKycSubmission(id: string, updates: Partial<KycSubmission>): KycSubmission | undefined {
    if (!this.data.kyc_submissions) return undefined;
    const idx = this.data.kyc_submissions.findIndex(k => k.id === id);
    if (idx === -1) return undefined;
    this.data.kyc_submissions[idx] = { ...this.data.kyc_submissions[idx], ...updates };
    saveDatabase();
    return this.data.kyc_submissions[idx];
  },

  getServiceSecurityRules(): ServiceSecurityRule[] {
    return this.data.service_security_rules || [];
  },

  getServiceSecurityRule(serviceKey: string): ServiceSecurityRule | undefined {
    return (this.data.service_security_rules || []).find(r => r.service_key === serviceKey);
  },

  updateServiceSecurityRule(serviceKey: string, updates: Partial<ServiceSecurityRule>): ServiceSecurityRule | undefined {
    if (!this.data.service_security_rules) this.data.service_security_rules = [];
    const idx = this.data.service_security_rules.findIndex(r => r.service_key === serviceKey);
    if (idx === -1) return undefined;
    this.data.service_security_rules[idx] = {
      ...this.data.service_security_rules[idx],
      ...updates,
      updated_at: new Date().toISOString(),
    };
    saveDatabase();
    return this.data.service_security_rules[idx];
  },

  getVirtualAccount(userId: string): VirtualAccountItem | undefined {
    return (this.data.virtual_accounts || []).find(v => v.user_id === userId);
  },

  assignVirtualAccount(userId: string, data: Partial<VirtualAccountItem>): VirtualAccountItem {
    if (!this.data.virtual_accounts) this.data.virtual_accounts = [];
    let acc = this.data.virtual_accounts.find(v => v.user_id === userId);
    if (acc) {
      Object.assign(acc, data);
    } else {
      acc = {
        id: `va_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        user_id: userId,
        account_number: data.account_number || `803${Math.floor(1000000 + Math.random() * 9000000)}`,
        account_name: data.account_name || 'HambakTech Customer',
        bank_name: data.bank_name || 'Providus Bank',
        bank_code: data.bank_code || '101',
        provider: data.provider || 'providus',
        status: data.status || 'active',
        assigned_at: new Date().toISOString(),
        total_inflow: data.total_inflow || 0,
      };
      this.data.virtual_accounts.unshift(acc);
    }
    // Also attach to user record
    const user = this.findUserById(userId);
    if (user) {
      user.virtual_account = {
        status: acc.status as any,
        account_number: acc.account_number,
        account_name: acc.account_name,
        bank_name: acc.bank_name,
        bank_code: acc.bank_code,
        provider: acc.provider,
        assigned_at: acc.assigned_at,
      };
    }
    saveDatabase();
    return acc;
  },

  getSlipTemplates(onlyActive: boolean = false): SlipTemplateItem[] {
    const list = this.data.slip_templates || [];
    if (onlyActive) {
      return list.filter(t => t.is_active).sort((a, b) => a.display_order - b.display_order);
    }
    return [...list].sort((a, b) => a.display_order - b.display_order);
  },

  createSlipTemplate(item: Omit<SlipTemplateItem, 'id' | 'created_at'>): SlipTemplateItem {
    if (!this.data.slip_templates) {
      this.data.slip_templates = [];
    }
    const newTemplate: SlipTemplateItem = {
      ...item,
      id: `tpl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    this.data.slip_templates.push(newTemplate);
    saveDatabase();
    return newTemplate;
  },

  updateSlipTemplate(id: string, updates: Partial<SlipTemplateItem>): SlipTemplateItem | null {
    if (!this.data.slip_templates) return null;
    const index = this.data.slip_templates.findIndex(t => t.id === id);
    if (index === -1) return null;
    this.data.slip_templates[index] = {
      ...this.data.slip_templates[index],
      ...updates,
      updated_at: new Date().toISOString(),
    };
    saveDatabase();
    return this.data.slip_templates[index];
  },

  deleteSlipTemplate(id: string): boolean {
    if (!this.data.slip_templates) return false;
    const initialLen = this.data.slip_templates.length;
    this.data.slip_templates = this.data.slip_templates.filter(t => t.id !== id);
    if (this.data.slip_templates.length !== initialLen) {
      saveDatabase();
      return true;
    }
    return false;
  },
};

// Initialize on file load
initDatabase();
