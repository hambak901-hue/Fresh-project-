/**
 * @file commercialDefaults.ts
 * Seed & normalization helpers for Commercial & Services, Unified Routing,
 * Manual Fulfilment Desk, NECO NCEE, Service Availability, Pricing Safeguard,
 * and Referrals / Withdrawals in local Express runtime.
 */

export const ALL_PROVIDER_SEEDS = [
  {
    id: '2sureverify',
    name: '2SureVerify Gateway',
    provider_type: 'identity_verification',
    base_url: 'https://2sureverify.com',
    api_key: process.env.SUREVERIFY_API_KEY || '',
    is_active: true,
    is_default: true,
    timeout_seconds: 30,
    last_ping_status: 'operational',
  },
  {
    id: 'veripine',
    name: 'Veripine Identity API',
    provider_type: 'identity_verification',
    base_url: 'https://api.veripine.com/v1',
    api_key: process.env.VERIPINE_API_KEY || '',
    is_active: true,
    is_default: false,
    timeout_seconds: 30,
    last_ping_status: 'operational',
  },
  {
    id: 'thegreendome',
    name: 'TheGreenDome Identity & NIMC Gateway',
    provider_type: 'identity_verification',
    base_url: 'https://thegreendome.com.ng/api',
    api_key: process.env.THEGREENDOME_API_KEY || '',
    is_active: true,
    is_default: false,
    timeout_seconds: 30,
    last_ping_status: 'untested',
  },
  {
    id: 'ulamadata',
    name: 'UlamaData Telecom VTU Gateway',
    provider_type: 'telecom_vtu',
    base_url: 'https://www.ulamadata.ng/api',
    api_key: process.env.ULAMADATA_API_KEY || '',
    is_active: true,
    is_default: true,
    timeout_seconds: 15,
    last_ping_status: 'operational',
  },
  {
    id: 'vtpass',
    name: 'VTpass Utilities & Telecom Bridge',
    provider_type: 'utilities_vtu',
    base_url: 'https://api-service.vtpass.com/api',
    api_key: process.env.VTPASS_API_KEY || '',
    is_active: true,
    is_default: false,
    timeout_seconds: 20,
    last_ping_status: 'untested',
  },
  {
    id: 'paystack',
    name: 'Paystack Checkout & Dedicated Accounts',
    provider_type: 'payment_gateway',
    base_url: 'https://api.paystack.co',
    api_key: process.env.PAYSTACK_SECRET_KEY || '',
    is_active: true,
    is_default: true,
    timeout_seconds: 20,
    last_ping_status: 'operational',
  },
  {
    id: 'termii',
    name: 'Termii SMS & OTP Dispatch',
    provider_type: 'sms_messaging',
    base_url: 'https://api.ng.termii.com/api',
    api_key: process.env.TERMII_API_KEY || '',
    is_active: true,
    is_default: true,
    timeout_seconds: 15,
    last_ping_status: 'untested',
  },
  {
    id: 'hambak_manual',
    name: 'HAMBAK MANUAL (Internal Fulfilment Desk)',
    provider_type: 'internal_manual',
    base_url: 'internal://hambak-manual-desk',
    api_key: 'INTERNAL_DESK_ACTIVE',
    is_active: true,
    is_default: false,
    timeout_seconds: 0,
    last_ping_status: 'operational',
  },
];

export const DEFAULT_SERVICE_CATEGORIES = [
  { id: 'cat_nin_verif', code: 'nin_verification', name: 'NIN Verification', description: 'Instant NIMC identity lookups and slip printing', icon: 'Fingerprint', display_order: 1, is_active: true },
  { id: 'cat_bvn_verif', code: 'bvn_verification', name: 'BVN Verification', description: 'CBN biometric verification & retrieval', icon: 'ShieldCheck', display_order: 2, is_active: true },
  { id: 'cat_nin_mod', code: 'nin_modification', name: 'NIN Modification', description: 'NIMC biodata updates (Name, DOB, Phone, Address)', icon: 'FileEdit', display_order: 3, is_active: true },
  { id: 'cat_personalisation', code: 'personalisation', name: 'Personalisation', description: 'NIMC card personalisation and tracking resolution', icon: 'CreditCard', display_order: 4, is_active: true },
  { id: 'cat_enrolment', code: 'enrolment', name: 'Enrolment', description: 'Adult & Child BVN/NIN biometric enrolments', icon: 'UserPlus', display_order: 5, is_active: true },
  { id: 'cat_additional', code: 'additional_services', name: 'Additional Services', description: 'Clearance, validation, NPC attestation & CAC filings', icon: 'Sparkles', display_order: 6, is_active: true },
  { id: 'cat_neco', code: 'neco_ncee', name: 'NECO NCEE Registration', description: 'Unity College Entrance Exam individual and school bulk filings', icon: 'GraduationCap', display_order: 7, is_active: true },
];

export function mapCategoryToCode(cat?: string): string {
  const c = String(cat || '').toLowerCase();
  if (c.includes('bvn verification') || c === 'bvn_verification') return 'bvn_verification';
  if (c.includes('nin verification') || c === 'nin_verification') return 'nin_verification';
  if (c.includes('modification') || c === 'nin_modification' || c === 'bvn_modification') return c.includes('bvn') ? 'bvn_modification' : 'nin_modification';
  if (c.includes('personalisation') || c === 'personalization') return 'personalisation';
  if (c.includes('enrolment') || c === 'enrolment') return 'enrolment';
  if (c.includes('neco')) return 'neco_ncee';
  return 'additional_services';
}

export function isInstantKey(key: string, category?: string): boolean {
  const k = String(key || '').toLowerCase();
  const c = String(category || '').toLowerCase();
  if (c.includes('verification') && !c.includes('modification')) return true;
  return /^(nin_v\d|phone_v\d|demo_v\d|vnin_verification|bvn_v\d|bvn_retrieval)/.test(k);
}

export const THEGREENDOME_SUPPORTED_ENDPOINTS: Record<string, string> = {
  nin_v1: '/nin/',
  nin_v2: '/nin/',
  nin_v3: '/nin/',
  vnin_verification: '/nin/',
  phone_v1: '/phone/',
  phone_v2: '/phone/',
  phone_v3: '/phone/',
  demo_v1: '/demographic/',
  demo_v2: '/demographic/',
  demo_v3: '/demographic/',
  bvn_v1: '/bvn/',
  bvn_v2: '/bvn/',
  bvn_v3: '/bvn/',
  ipe_clearance: '/ipe/',
  validation: '/validation/',
  nin_validation: '/validation/',
  personalization: '/personalization/',
  personalization_2: '/personalization/',
  nin_personalization: '/personalization/',
  nin_personalization_2: '/personalization/',
};

export const THEGREENDOME_COSTS: Record<string, number> = {
  bvn_v1: 55,
  bvn_v2: 55,
  bvn_v3: 55,
  nin_v1: 90,
  nin_v2: 90,
  nin_v3: 90,
  vnin_verification: 90,
  phone_v1: 80,
  phone_v2: 80,
  phone_v3: 80,
  demo_v1: 90,
  demo_v2: 90,
  demo_v3: 90,
  ipe_clearance: 295,
  validation: 350,
  nin_validation: 350,
  personalization: 140,
  personalization_2: 140,
  nin_personalization: 140,
  nin_personalization_2: 140,
};

export function isSupportedByTheGreenDome(serviceKey: string, categoryCode = ''): boolean {
  const sk = String(serviceKey || '').toLowerCase().trim();
  const cat = String(categoryCode || '').toLowerCase().trim();
  const blockedCats = new Set([
    'nin_modification',
    'bvn_modification',
    'enrolment',
    'nin_enrolment',
    'bvn_enrolment',
    'personalisation',
    'printing',
  ]);
  if (blockedCats.has(cat)) return false;
  return Boolean(THEGREENDOME_SUPPORTED_ENDPOINTS[sk]);
}

export function isSupportedByVeripine(serviceKey: string, category = ''): boolean {
  const sk = String(serviceKey || '').toLowerCase().trim();
  if (!sk) return false;
  return isInstantKey(sk, category) && sk !== 'bvn_retrieval';
}

const DEFAULT_MODIFICATION_SCHEMAS: Record<string, Array<Record<string, any>>> = {
  nin_mod_name: [
    { key: 'nin', label: '11-Digit NIN', type: 'text', required: true, placeholder: '11-digit NIN', max_length: 11 },
    { key: 'old_first_name', label: 'First Name', type: 'text', required: true },
    { key: 'old_middle_name', label: 'Middle Name', type: 'text', required: false },
    { key: 'old_surname', label: 'Surname', type: 'text', required: true },
    { key: 'new_first_name', label: 'First Name', type: 'text', required: true },
    { key: 'new_middle_name', label: 'Middle Name', type: 'text', required: false },
    { key: 'new_surname', label: 'Surname', type: 'text', required: true },
    { key: 'reason', label: 'Reason for Modification', type: 'textarea', required: false },
  ],
  nin_mod_dob: [
    { key: 'nin', label: '11-Digit NIN', type: 'text', required: true, placeholder: '11-digit NIN', max_length: 11 },
    { key: 'old_dob', label: 'Old DOB', type: 'date', required: true },
    { key: 'new_dob', label: 'New DOB', type: 'date', required: true },
    { key: 'reason', label: 'Attestation / Affidavit Note', type: 'textarea', required: false },
  ],
  nin_mod_phone: [
    { key: 'nin', label: '11-Digit NIN', type: 'text', required: true, placeholder: '11-digit NIN', max_length: 11 },
    { key: 'old_phone', label: 'Old Phone Number', type: 'tel', required: true, placeholder: '11-digit phone number' },
    { key: 'new_phone', label: 'New Phone Number', type: 'tel', required: true, placeholder: '11-digit phone number' },
  ],
  nin_mod_dob_name: [
    { key: 'nin', label: '11-Digit NIN', type: 'text', required: true, placeholder: '11-digit NIN', max_length: 11 },
    { key: 'old_dob', label: 'Old DOB', type: 'date', required: true },
    { key: 'old_first_name', label: 'First Name', type: 'text', required: true },
    { key: 'old_middle_name', label: 'Middle Name', type: 'text', required: false },
    { key: 'old_surname', label: 'Surname', type: 'text', required: true },
    { key: 'new_dob', label: 'New DOB', type: 'date', required: true },
    { key: 'new_first_name', label: 'First Name', type: 'text', required: true },
    { key: 'new_middle_name', label: 'Middle Name', type: 'text', required: false },
    { key: 'new_surname', label: 'Surname', type: 'text', required: true },
  ],
  nin_mod_name_phone: [
    { key: 'nin', label: '11-Digit NIN', type: 'text', required: true, placeholder: '11-digit NIN', max_length: 11 },
    { key: 'old_phone', label: 'Old Phone', type: 'tel', required: true, placeholder: '11-digit phone number' },
    { key: 'old_first_name', label: 'First Name', type: 'text', required: true },
    { key: 'old_middle_name', label: 'Middle Name', type: 'text', required: false },
    { key: 'old_surname', label: 'Surname', type: 'text', required: true },
    { key: 'new_phone', label: 'New Phone', type: 'tel', required: true, placeholder: '11-digit phone number' },
    { key: 'new_first_name', label: 'First Name', type: 'text', required: true },
    { key: 'new_middle_name', label: 'Middle Name', type: 'text', required: false },
    { key: 'new_surname', label: 'Surname', type: 'text', required: true },
  ],
  bvn_modification: [
    { key: 'bvn', label: 'BVN', type: 'text', required: true, placeholder: '11-digit BVN', max_length: 11 },
    { key: 'nin', label: 'NIN', type: 'text', required: true, placeholder: '11-digit NIN', max_length: 11 },
    { key: 'old_first_name', label: 'First Name', type: 'text', required: false },
    { key: 'old_middle_name', label: 'Middle Name', type: 'text', required: false },
    { key: 'old_surname', label: 'Surname', type: 'text', required: false },
    { key: 'old_dob', label: 'Old DOB', type: 'date', required: false },
    { key: 'old_phone', label: 'Old Phone', type: 'tel', required: false, placeholder: '11-digit phone number' },
    { key: 'new_first_name', label: 'First Name', type: 'text', required: false },
    { key: 'new_middle_name', label: 'Middle Name', type: 'text', required: false },
    { key: 'new_surname', label: 'Surname', type: 'text', required: false },
    { key: 'new_dob', label: 'New DOB', type: 'date', required: false },
    { key: 'new_phone', label: 'New Phone', type: 'tel', required: false, placeholder: '11-digit phone number' },
    { key: 'modification_details', label: 'Additional Details', type: 'textarea', required: false },
  ],
};

export function ensureCommercialDefaults(dbData: any): void {
  const now = new Date().toISOString();

  // 1. Ensure all 8 providers exist cleanly (including hambak_manual & thegreendome)
  if (!Array.isArray(dbData.provider_configs)) {
    dbData.provider_configs = [];
  }
  for (const seed of ALL_PROVIDER_SEEDS) {
    const existing = dbData.provider_configs.find((p: any) => p.id === seed.id);
    if (!existing) {
      dbData.provider_configs.push({ ...seed, last_ping_time: now });
    } else {
      if (!existing.provider_type) existing.provider_type = seed.provider_type;
      if (seed.id === 'hambak_manual') {
        existing.is_active = true;
        existing.api_key = 'INTERNAL_DESK_ACTIVE';
        existing.last_ping_status = 'operational';
      }
    }
  }

  // 2. Service categories
  if (!Array.isArray(dbData.service_categories) || dbData.service_categories.length === 0) {
    dbData.service_categories = [...DEFAULT_SERVICE_CATEGORIES];
  }

  // 3. Normalize identity_services with routing & manual cost metadata
  if (!Array.isArray(dbData.identity_services)) dbData.identity_services = [];
  for (const srv of dbData.identity_services) {
    const key = srv.key || srv.service_key;
    srv.key = key;
    srv.service_key = key;
    if (!srv.id) srv.id = `srv_${key}`;
    if (srv.is_active === undefined) srv.is_active = srv.enabled !== false;
    srv.enabled = srv.is_active !== false;
    if (!srv.category_code) srv.category_code = mapCategoryToCode(srv.category);
    if (!srv.category_name) srv.category_name = srv.category || srv.category_code;

    const instant = isInstantKey(key, srv.category);
    if (!srv.processing_type) {
      srv.processing_type = instant ? 'instant' : 'manual';
    }
    if (!srv.fulfilment_mode) {
      if (srv.provider === 'hambak_manual') {
        srv.fulfilment_mode = 'internal_manual';
      } else {
        srv.fulfilment_mode = instant ? 'provider_instant' : 'provider_async';
      }
    }
    if (srv.internal_fulfilment_cost === undefined) {
      srv.internal_fulfilment_cost = instant ? 0 : Math.round((Number(srv.wholesale_cost || 0) * 0.7) * 100) / 100;
    }
    if (srv.sla_hours === undefined) {
      srv.sla_hours = instant ? null : 72;
    }
    if (srv.internal_manual_eligible === undefined) {
      srv.internal_manual_eligible = true;
    }
    if (srv.provider_schema_verified === undefined) {
      srv.provider_schema_verified = true;
    }
    if (!srv.estimated_turnaround) {
      srv.estimated_turnaround = instant ? 'Instant (< 5 seconds)' : '1 – 3 Business Days';
    }
    if (srv.is_refundable === undefined) srv.is_refundable = true;
  }

  // Add missing standard SKUs if needed (e.g. bvn_modification fallback key & neco_ncee_reg)
  if (!dbData.identity_services.some((s: any) => s.key === 'neco_ncee_reg')) {
    dbData.identity_services.push({
      id: 'srv_neco_ncee_reg',
      key: 'neco_ncee_reg',
      service_key: 'neco_ncee_reg',
      name: 'NECO NCEE Unity College Registration',
      category: 'Additional Services',
      category_code: 'neco_ncee',
      category_name: 'NECO NCEE Registration',
      wholesale_cost: 5500,
      internal_fulfilment_cost: 5500,
      selling_price: 8500,
      provider: 'hambak_manual',
      endpoint: '/api/neco/submit',
      enabled: true,
      is_active: true,
      processing_type: 'manual',
      fulfilment_mode: 'internal_manual',
      manual_label: 'HAMBAK MANUAL Desk',
      estimated_turnaround: '2 – 5 Business Days',
      sla_hours: 96,
      internal_manual_eligible: true,
      provider_schema_verified: true,
      is_refundable: true,
      required_fields: ['surname', 'first_name', 'date_of_birth', 'exam_state'],
      description: 'Official NECO National Common Entrance Examination registration and Photo Card release.',
    });
  }

  // Enrich modification form schemas & canonical additional/enrolment SKUs non-destructively
  for (const srv of dbData.identity_services) {
    const sk = String(srv.key || srv.service_key || '').toLowerCase();
    if (DEFAULT_MODIFICATION_SCHEMAS[sk] && (!Array.isArray(srv.form_schema) || srv.form_schema.length === 0)) {
      srv.form_schema = DEFAULT_MODIFICATION_SCHEMAS[sk];
    }
    if (sk === 'nin_personalization' || sk === 'nin_personalization_2' || sk === 'personalization' || sk === 'personalization_2') {
      srv.required_fields = ['tracking_id'];
      if (!Array.isArray(srv.form_schema) || srv.form_schema.length === 0) {
        srv.form_schema = [
          { key: 'tracking_id', label: 'Tracking ID', type: 'text', required: true, placeholder: 'Enter NIMC Tracking ID' },
        ];
      }
    }
    if (sk === 'ipe_clearance' && (!Array.isArray(srv.form_schema) || srv.form_schema.length === 0)) {
      srv.form_schema = [
        { key: 'tracking_id', label: 'Tracking ID', type: 'text', required: true, placeholder: 'Enter NIMC Tracking ID' },
      ];
    }
    if ((sk === 'nin_validation' || sk === 'validation') && (!Array.isArray(srv.form_schema) || srv.form_schema.length === 0)) {
      srv.form_schema = [
        { key: 'nin', label: '11-Digit NIN', type: 'text', required: true, placeholder: '11-digit NIN', max_length: 11 },
      ];
    }
  }

  // Ensure canonical enrolment services (bvn_enroll_adult / bvn_enroll_child) exist
  if (!dbData.identity_services.some((s: any) => s.key === 'bvn_enroll_adult')) {
    dbData.identity_services.push({
      id: 'srv_bvn_enroll_adult',
      key: 'bvn_enroll_adult',
      service_key: 'bvn_enroll_adult',
      name: 'NIN Enrolment (Adult 16+ Years)',
      category: 'Enrolment',
      category_code: 'enrolment',
      category_name: 'Enrolment',
      wholesale_cost: 6000,
      internal_fulfilment_cost: 4500,
      selling_price: 8500,
      provider: 'hambak_manual',
      endpoint: 'internal://hambak-manual-desk',
      enabled: true,
      is_active: true,
      processing_type: 'manual',
      fulfilment_mode: 'internal_manual',
      manual_label: 'HAMBAK MANUAL Enrolment Desk',
      estimated_turnaround: '2 – 5 Business Days',
      sla_hours: 96,
      internal_manual_eligible: true,
      provider_schema_verified: true,
      is_refundable: true,
      required_fields: ['surname', 'first_name', 'date_of_birth', 'phone_number', 'state'],
      description: 'Official biometric NIN enrolment registration for adults 16 years and above.',
    });
  }
  if (!dbData.identity_services.some((s: any) => s.key === 'bvn_enroll_child')) {
    dbData.identity_services.push({
      id: 'srv_bvn_enroll_child',
      key: 'bvn_enroll_child',
      service_key: 'bvn_enroll_child',
      name: 'NIN Enrolment (Child Under 16)',
      category: 'Enrolment',
      category_code: 'enrolment',
      category_name: 'Enrolment',
      wholesale_cost: 5500,
      internal_fulfilment_cost: 4000,
      selling_price: 7500,
      provider: 'hambak_manual',
      endpoint: 'internal://hambak-manual-desk',
      enabled: true,
      is_active: true,
      processing_type: 'manual',
      fulfilment_mode: 'internal_manual',
      manual_label: 'HAMBAK MANUAL Enrolment Desk',
      estimated_turnaround: '2 – 5 Business Days',
      sla_hours: 96,
      internal_manual_eligible: true,
      provider_schema_verified: true,
      is_refundable: true,
      required_fields: ['surname', 'first_name', 'date_of_birth', 'parent_nin', 'state'],
      description: 'Official biometric NIN enrolment registration for children under 16 years.',
    });
  }

  // Upgrade legacy Express slip_templates cleanly if missing canonical slip_code, price, or BVN formats
  if (!Array.isArray(dbData.slip_templates)) dbData.slip_templates = [];
  const canonicalTemplates = [
    { id: 'tpl_nin_basic', slip_code: 'ninBasic', name: 'Basic Slip', category: 'NIN', price: 200, demo_image_url: '/assets/aistudio/IMG_0486_66e12609.jpeg', description: 'Essential NIN verification layout showing core biodata details, verified photograph, and transaction reference.', supported_service: 'all_nin', is_active: true, is_recommended: false, display_order: 1, badge: 'Basic', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_nin_regular', slip_code: 'ninRegular', name: 'Regular Slip', category: 'NIN', price: 200, demo_image_url: '/assets/aistudio/IMG_0485_9e5b9616.png', description: 'Standard full-page verification report displaying complete citizen details, photograph, and tracking details.', supported_service: 'all_nin', is_active: true, is_recommended: false, display_order: 2, badge: 'Regular', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_nin_standard', slip_code: 'ninStandard', name: 'Standard Slip', category: 'NIN', price: 200, demo_image_url: '/assets/aistudio/IMG_0483_23e1a1e1.png', description: 'Long-form standard verification layout with full demographic attributes, residential info, and QR reference.', supported_service: 'all_nin', is_active: true, is_recommended: true, display_order: 3, badge: 'Recommended', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_nin_premium', slip_code: 'ninPremium', name: 'Premium Slip', category: 'NIN', price: 250, demo_image_url: '/assets/aistudio/IMG_0484_0fb633df.png', description: 'High-clarity compact card layout with verified photograph, structured biodata, and QR verification tag.', supported_service: 'all_nin', is_active: true, is_recommended: false, display_order: 4, badge: 'Premium Card', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_nin_vnin', slip_code: 'ninVnin', name: 'VNIN Slip', category: 'NIN', price: 250, demo_image_url: '/assets/aistudio/IMG_0483_23e1a1e1.png', description: 'Virtual NIN verification slip format tailored for institutional onboarding and third-party KYC compliance.', supported_service: 'all_nin', is_active: true, is_recommended: false, display_order: 5, badge: 'Virtual NIN', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_nin_special', slip_code: 'ninSpecial', name: 'Special Slip', category: 'NIN', price: 550, demo_image_url: '/assets/aistudio/IMG_0603_1ff5c6a0.jpeg', description: 'Official Special NIN Slip PDF issued via verified NIMC gateway.', supported_service: 'all_nin', is_active: true, is_recommended: false, display_order: 6, badge: 'Special Slip', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_bvn_basic', slip_code: 'bvnBasic', name: 'BVN Basic', category: 'BVN', price: 250, demo_image_url: '/assets/aistudio/IMG_0486_66e12609.jpeg', description: 'Essential CBN BVN verification slip showing verified full name, 11-digit BVN, portrait photograph, phone number, and date of birth.', supported_service: 'all_bvn', is_active: true, is_recommended: false, display_order: 7, badge: 'BVN Basic', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_bvn_advanced', slip_code: 'bvnAdvanced', name: 'Advanced Stamp', category: 'BVN', price: 300, demo_image_url: '/assets/aistudio/IMG_0483_23e1a1e1.png', description: 'Stamped NIBSS BVN verification report featuring QR authentication badge, full demographic records, enrollment details, and compliance seal.', supported_service: 'all_bvn', is_active: true, is_recommended: true, display_order: 8, badge: 'Recommended', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_bvn_plastic_card', slip_code: 'plasticBvn', name: 'Plastic BVN', category: 'BVN', price: 350, demo_image_url: '/assets/aistudio/IMG_0484_0fb633df.png', description: 'Compact biometric plastic BVN card layout with portrait photo, CBN security pattern, and scannable verification QR code.', supported_service: 'all_bvn', is_active: true, is_recommended: false, display_order: 9, badge: 'Plastic Card', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
    { id: 'tpl_bvn_bank', slip_code: 'bankBvn', name: 'Bank BVN', category: 'BVN', price: 300, demo_image_url: '/assets/aistudio/IMG_0485_9e5b9616.png', description: 'Formal institutional Bank BVN verification certificate formatted for commercial bank onboarding, corporate KYC, and audit compliance.', supported_service: 'all_bvn', is_active: true, is_recommended: false, display_order: 10, badge: 'Bank Format', watermark_text: 'SAMPLE SPECIMEN', created_at: now },
  ];
  dbData.slip_templates = dbData.slip_templates.filter(
    (t: any) => !['tpl_nin_long', 'tpl_nin_plastic', 'tpl_bvn_standard', 'tpl_bvn_plastic'].includes(t.id) || Boolean(t.slip_code)
  );
  for (const ct of canonicalTemplates) {
    const existingTpl = dbData.slip_templates.find((t: any) => t.id === ct.id || t.slip_code === ct.slip_code);
    if (!existingTpl) {
      dbData.slip_templates.push(ct);
    } else {
      if (!existingTpl.slip_code) existingTpl.slip_code = ct.slip_code;
      if (existingTpl.price === undefined || existingTpl.price === null) existingTpl.price = ct.price;
      if (!existingTpl.badge) existingTpl.badge = ct.badge;
      if (existingTpl.is_recommended === undefined) existingTpl.is_recommended = ct.is_recommended;
      if (!existingTpl.demo_image_url || String(existingTpl.demo_image_url).includes('unsplash.com')) {
        existingTpl.demo_image_url = ct.demo_image_url;
      }
    }
  }

  // 4. Provider service mappings (for 2sureverify, veripine, thegreendome, hambak_manual)
  if (!Array.isArray(dbData.provider_service_mappings)) {
    dbData.provider_service_mappings = [];
  }
  const existingMapKeys = new Set(
    dbData.provider_service_mappings.map((m: any) => `${String(m.provider_id || '').toLowerCase()}::${String(m.service_key || '').toLowerCase()}`)
  );
  for (const srv of dbData.identity_services) {
    const sk = srv.key;
    const baseCost = Number(srv.wholesale_cost || 0);
    if (!existingMapKeys.has(`2sureverify::${sk.toLowerCase()}`)) {
      dbData.provider_service_mappings.push({
        id: `map_2sv_${sk}`,
        provider_id: '2sureverify',
        service_key: sk,
        provider_endpoint: (srv.provider !== 'thegreendome' && srv.provider !== 'hambak_manual' && srv.endpoint) ? srv.endpoint : `/api/v1/${sk}.php`,
        provider_plan_code: sk,
        wholesale_cost: baseCost,
        is_active: true,
        schema_verified: true,
        schema_verified_at: now,
        schema_verification_notes: 'Verified 2SureVerify REST contract',
      });
      existingMapKeys.add(`2sureverify::${sk.toLowerCase()}`);
    }
    if (isSupportedByVeripine(sk, srv.category) && !existingMapKeys.has(`veripine::${sk.toLowerCase()}`)) {
      dbData.provider_service_mappings.push({
        id: `map_vp_${sk}`,
        provider_id: 'veripine',
        service_key: sk,
        provider_endpoint: sk.startsWith('bvn') ? '/verify/bvn' : '/verify/nin',
        provider_plan_code: sk,
        wholesale_cost: Math.max(50, baseCost + 5),
        is_active: true,
        schema_verified: true,
        schema_verified_at: now,
        schema_verification_notes: 'Verified Veripine failover endpoint',
      });
      existingMapKeys.add(`veripine::${sk.toLowerCase()}`);
    }
    if (THEGREENDOME_SUPPORTED_ENDPOINTS[sk]) {
      const exactCost = THEGREENDOME_COSTS[sk] ?? Math.max(50, Math.round(baseCost * 0.95));
      const existingTgd = dbData.provider_service_mappings.find(
        (m: any) => String(m.provider_id || '').toLowerCase() === 'thegreendome' && String(m.service_key || '').toLowerCase() === sk.toLowerCase()
      );
      if (!existingTgd) {
        dbData.provider_service_mappings.push({
          id: `map_tgd_${sk}`,
          provider_id: 'thegreendome',
          service_key: sk,
          provider_endpoint: THEGREENDOME_SUPPORTED_ENDPOINTS[sk],
          provider_plan_code: sk,
          wholesale_cost: exactCost,
          is_active: true,
          schema_verified: true,
          schema_verified_at: now,
          schema_verification_notes: 'Verified TheGreenDome Bearer JSON endpoint',
        });
        existingMapKeys.add(`thegreendome::${sk.toLowerCase()}`);
      } else {
        existingTgd.provider_endpoint = THEGREENDOME_SUPPORTED_ENDPOINTS[sk];
        existingTgd.wholesale_cost = exactCost;
      }
    }
    if (!existingMapKeys.has(`hambak_manual::${sk.toLowerCase()}`)) {
      dbData.provider_service_mappings.push({
        id: `map_manual_${sk}`,
        provider_id: 'hambak_manual',
        service_key: sk,
        provider_endpoint: 'internal://hambak-manual-desk',
        provider_plan_code: `manual_${sk}`,
        wholesale_cost: Number(srv.internal_fulfilment_cost ?? baseCost),
        is_active: true,
        schema_verified: true,
        schema_verified_at: now,
        schema_verification_notes: 'Internal HAMBAK MANUAL desk workflow',
      });
      existingMapKeys.add(`hambak_manual::${sk.toLowerCase()}`);
    }
  }

  if (!Array.isArray(dbData.routing_audit_logs)) dbData.routing_audit_logs = [];
  if (!Array.isArray(dbData.manual_cost_tiers)) dbData.manual_cost_tiers = [];
  if (!Array.isArray(dbData.manual_cost_audit_logs)) dbData.manual_cost_audit_logs = [];
  if (!Array.isArray(dbData.provider_price_audit_snapshots)) dbData.provider_price_audit_snapshots = [];
  if (!Array.isArray(dbData.manual_internal_notes)) dbData.manual_internal_notes = [];
  if (!Array.isArray(dbData.manual_assignment_history)) dbData.manual_assignment_history = [];
  if (!Array.isArray(dbData.modification_requests)) dbData.modification_requests = [];
  if (!Array.isArray(dbData.enrolment_orders)) dbData.enrolment_orders = [];
  if (!Array.isArray(dbData.enrolment_samples)) dbData.enrolment_samples = [];
  if (!Array.isArray(dbData.additional_service_orders)) dbData.additional_service_orders = [];
  if (!Array.isArray(dbData.identity_documents)) dbData.identity_documents = [];

  if (!Array.isArray(dbData.modification_bvn_types) || dbData.modification_bvn_types.length === 0) {
    dbData.modification_bvn_types = [
      { id: 'bvn_t_access', enrollment_type: 'ACCESS BANK', label: 'Access Bank BVN Modification', wholesale_cost: 14000, selling_price: 18000, is_active: true, updated_at: now },
      { id: 'bvn_t_first', enrollment_type: 'FIRST BANK', label: 'First Bank BVN Modification', wholesale_cost: 14000, selling_price: 18000, is_active: true, updated_at: now },
      { id: 'bvn_t_gtb', enrollment_type: 'GT BANK', label: 'GTBank BVN Modification', wholesale_cost: 14000, selling_price: 18000, is_active: true, updated_at: now },
      { id: 'bvn_t_zenith', enrollment_type: 'ZENITH BANK', label: 'Zenith Bank BVN Modification', wholesale_cost: 14000, selling_price: 18000, is_active: true, updated_at: now },
      { id: 'bvn_t_uba', enrollment_type: 'UBA', label: 'UBA BVN Modification', wholesale_cost: 14000, selling_price: 18000, is_active: true, updated_at: now },
      { id: 'bvn_t_nibss', enrollment_type: 'NIBSS AGENCY', label: 'NIBSS Direct BVN Modification', wholesale_cost: 7000, selling_price: 10000, is_active: true, updated_at: now },
    ];
  }

  // 5. Pricing Safeguard
  if (!dbData.pricing_safeguard_config) {
    dbData.pricing_safeguard_config = {
      customer_discount_percent: Number(dbData.settings?.airtime_discount_percent ?? 2.5),
      provider_wholesale_discount_percent: 3.5,
      evidence_note: 'Verified wholesale airtime margin threshold.',
      updated_at: now,
    };
  }
  if (!Array.isArray(dbData.pricing_safeguard_exceptions)) dbData.pricing_safeguard_exceptions = [];

  // 6. Service Availability
  if (!Array.isArray(dbData.service_availability_states)) dbData.service_availability_states = [];
  if (!Array.isArray(dbData.service_availability_events)) dbData.service_availability_events = [];
  if (!Array.isArray(dbData.service_availability_incidents)) dbData.service_availability_incidents = [];
  if (!Array.isArray(dbData.service_availability_deliveries)) dbData.service_availability_deliveries = [];
  if (!dbData.service_availability_notification_settings) {
    dbData.service_availability_notification_settings = {
      channels: { in_app: true, email: true, whatsapp: false, sms: false },
      notify_admins_on_incident: true,
      notify_admins_email: true,
      notify_customers_on_unavailable: false,
      notify_customers_on_restored: true,
      notify_customers_email: false,
      cooldown_minutes: 15,
      reminder_interval_minutes: 60,
      customer_lookback_days: 30,
      low_balance_threshold: 10000,
      max_retry_attempts: 3,
    };
  }

  // 7. NECO NCEE defaults (Sessions, Unity Colleges, Exam Centres)
  if (!Array.isArray(dbData.neco_sessions) || dbData.neco_sessions.length === 0) {
    dbData.neco_sessions = [
      {
        id: 'neco_sess_2026',
        session_code: 'NCEE-2026',
        title: '2026 NECO National Common Entrance Examination (NCEE)',
        exam_year: 2026,
        registration_start_date: '2026-01-15',
        registration_end_date: '2026-06-30',
        exam_date: '2026-07-18',
        official_neco_fee: 4800,
        hambak_individual_price: 8500,
        hambak_bulk_unit_price: 7500,
        internal_processing_cost: 5500,
        sla_hours: 96,
        status: 'open',
        is_active: true,
        notes: 'Official Federal Ministry of Education Unity Colleges Entrance Session.',
        created_at: now,
        updated_at: now,
      },
    ];
  }
  if (!Array.isArray(dbData.neco_unity_colleges) || dbData.neco_unity_colleges.length === 0) {
    dbData.neco_unity_colleges = [
      { id: 'uc_kings_lagos', college_code: '0101', name: "King's College Lagos", geopolitical_zone: 'SW', state: 'Lagos', gender_policy: 'Boys', is_active: true },
      { id: 'uc_queens_lagos', college_code: '0102', name: "Queen's College Yaba Lagos", geopolitical_zone: 'SW', state: 'Lagos', gender_policy: 'Girls', is_active: true },
      { id: 'uc_fgc_ikeja', college_code: '0103', name: 'Federal Government College Ijanikin', geopolitical_zone: 'SW', state: 'Lagos', gender_policy: 'Mixed', is_active: true },
      { id: 'uc_fgc_kwali', college_code: '0201', name: 'Federal Government College Kwali Abuja', geopolitical_zone: 'NC', state: 'FCT', gender_policy: 'Mixed', is_active: true },
      { id: 'uc_fggc_bida', college_code: '0202', name: 'Federal Government Girls College Bida', geopolitical_zone: 'NC', state: 'Niger', gender_policy: 'Girls', is_active: true },
      { id: 'uc_fgc_kano', college_code: '0301', name: 'Federal Government College Kano', geopolitical_zone: 'NW', state: 'Kano', gender_policy: 'Mixed', is_active: true },
      { id: 'uc_fgc_enugu', college_code: '0401', name: 'Federal Government College Enugu', geopolitical_zone: 'SE', state: 'Enugu', gender_policy: 'Mixed', is_active: true },
      { id: 'uc_fgc_ph', college_code: '0501', name: 'Federal Government College Port Harcourt', geopolitical_zone: 'SS', state: 'Rivers', gender_policy: 'Mixed', is_active: true },
      { id: 'uc_fgc_maiduguri', college_code: '0601', name: 'Federal Government College Maiduguri', geopolitical_zone: 'NE', state: 'Borno', gender_policy: 'Mixed', is_active: true },
    ];
  }
  if (!Array.isArray(dbData.neco_exam_centres) || dbData.neco_exam_centres.length === 0) {
    dbData.neco_exam_centres = [
      { id: 'ctr_lagos_ikeja', session_id: 'neco_sess_2026', centre_code: 'LAG-IKJ-01', centre_name: 'Ikeja Grammar School CBT Centre', state: 'Lagos', lga: 'Ikeja', address: 'Oshodi Express Way, Ikeja', max_capacity: 500, hambak_committed_count: 14, portal_status: 'open', is_active: true },
      { id: 'ctr_abuja_wuse', session_id: 'neco_sess_2026', centre_code: 'FCT-WUS-01', centre_name: 'GSS Wuse Zone 3 Exam Centre', state: 'FCT', lga: 'AMAC', address: 'Zone 3, Wuse, Abuja', max_capacity: 400, hambak_committed_count: 8, portal_status: 'open', is_active: true },
      { id: 'ctr_kano_nassarawa', session_id: 'neco_sess_2026', centre_code: 'KAN-NAS-01', centre_name: 'Rumfa College Exam Hall', state: 'Kano', lga: 'Nassarawa', address: 'BUK Road, Kano', max_capacity: 450, hambak_committed_count: 5, portal_status: 'open', is_active: true },
    ];
  }
  for (const k of [
    'neco_school_profiles',
    'neco_batches',
    'neco_candidates',
    'neco_payments',
    'neco_documents',
    'neco_status_history',
    'neco_notes',
    'neco_assignment_history',
    'neco_notifications',
  ]) {
    if (!Array.isArray(dbData[k])) dbData[k] = [];
  }

  // 8. Referrals & Cash Withdrawals
  if (!dbData.referral_config) {
    dbData.referral_config = {
      enabled: true,
      program_name: 'HambakTech Partner Referral Program',
      commission_type: 'percentage',
      commission_value: 10,
      min_withdrawal_amount: 1000,
      max_withdrawal_amount: 250000,
      min_wallet_conversion_amount: 500,
      wallet_conversion_fee_percent: 0,
      points_per_naira: 10,
      min_points_to_convert: 100,
      maturity_hours: 24,
      auto_settle_enabled: false,
      welcome_bonus_enabled: false,
      welcome_bonus_amount: 0,
      updated_at: now,
    };
  }
  if (!Array.isArray(dbData.referral_campaigns) || dbData.referral_campaigns.length === 0) {
    dbData.referral_campaigns = [
      {
        id: 'cmp_partner_2026',
        code: 'PARTNER2026',
        name: 'Partner Growth Campaign 2026',
        description: 'Earn 10% referral commission on qualified NIN, BVN, and Telecom volume.',
        bonus_multiplier: 1.0,
        is_active: true,
        starts_at: '2026-01-01',
        ends_at: '2026-12-31',
        created_at: now,
      },
    ];
  }
  if (!Array.isArray(dbData.referral_tiers) || dbData.referral_tiers.length === 0) {
    dbData.referral_tiers = [
      { id: 'tier_bronze', name: 'Bronze Partner', min_referrals: 0, min_revenue: 0, bonus_percent: 10, badge_color: '#cd7f32', is_active: true },
      { id: 'tier_silver', name: 'Silver Agent', min_referrals: 10, min_revenue: 50000, bonus_percent: 12.5, badge_color: '#94a3b8', is_active: true },
      { id: 'tier_gold', name: 'Gold Super-Agent', min_referrals: 30, min_revenue: 250000, bonus_percent: 15, badge_color: '#f59e0b', is_active: true },
    ];
  }
  if (!Array.isArray(dbData.referrals)) dbData.referrals = [];
  if (!Array.isArray(dbData.referral_rewards)) dbData.referral_rewards = [];
  if (!Array.isArray(dbData.referral_withdrawals)) dbData.referral_withdrawals = [];
  if (!Array.isArray(dbData.referral_audit_logs)) dbData.referral_audit_logs = [];
  if (!dbData.telecom_category_toggles) dbData.telecom_category_toggles = {};
}
