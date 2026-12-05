/**
 * @file NecoNceeIndividualSection.tsx
 * Phase 2 — NECO National Common Entrance Examination (NCEE) Individual Customer Registration.
 *
 * Implements Sections A–E registration workflow:
 *   A. Examination Session, Country, State, Neighbourhood & Configured Centre
 *   B. Candidate Biodata, Age >= 10 Check, Optional Encrypted NIN & Protected Passport Upload (< 1MB)
 *   C. Parent / Guardian Details
 *   D. 6 Federal Unity College Choices (strictly 1 per geopolitical zone: NC, NE, NW, SE, SS, SW)
 *   E. Review, Declaration, Configurable Fee & 24-Hour Manual Processing Disclosure
 *
 * Does NOT deduct wallet or initiate payment in Phase 2 (saved unpaid awaiting checkout).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import {
  buildOperationSignature,
  isTerminalRejectionError,
  isUncertainNetworkOutcome,
  useIdempotentOperation,
} from '../../../lib/idempotency';
import {
  NECO_GEOPOLITICAL_ZONES,
  NIGERIA_STATES,
  getLgasForState,
  getStatesForZone,
  normalizeNigeriaState,
} from '../../../data/nigeriaGeoData';
import type {
  NecoCandidateApplication,
  NecoConfigResponse,
  NecoExamCentreItem,
  NecoExamSessionItem,
  NecoGeopoliticalZone,
  NecoPassportUploadResult,
  NecoSchoolChoiceInput,
  NecoStatusHistoryItem,
  NecoUnityCollegeItem,
} from '../../../types';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FileCheck,
  GraduationCap,
  Info,
  Loader2,
  PenLine,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Upload,
  Wallet,
} from 'lucide-react';
import { NecoPaymentCheckoutModal } from './NecoPaymentCheckoutModal';

type SectionKey = 'A' | 'B' | 'C' | 'D' | 'E';

interface IndividualFormState {
  session_id: string;
  exam_country: string;
  exam_state: string;
  exam_lga: string;
  exam_neighbourhood: string;
  exam_centre_id: string;
  surname: string;
  first_name: string;
  middle_name: string;
  date_of_birth: string;
  gender: '' | 'M' | 'F';
  disability_status: string;
  disability_custom: string;
  state_of_origin: string;
  lga_of_origin: string;
  residence_state: string;
  residence_lga: string;
  primary_school_name: string;
  contact_address: string;
  nin: string;
  passport_document_ref: string;
  guardian_name: string;
  guardian_phone: string;
  guardian_email: string;
  school_choices: NecoSchoolChoiceInput[];
  declaration_accepted: boolean;
}

const DISABILITY_OPTIONS = [
  'None',
  'Visual Impairment',
  'Hearing Impairment',
  'Physical / Mobility Impairment',
  'Speech Impairment',
  'Albinism',
  'Other',
];

const MAX_PASSPORT_BYTES = 1024000;
const MIN_PASSPORT_DIM = 150;
const MAX_PASSPORT_DIM = 2500;

const SECTION_TABS: Array<{ key: SectionKey; label: string; shortLabel: string }> = [
  { key: 'A', label: 'Section A · Exam & Centre', shortLabel: 'A. Exam' },
  { key: 'B', label: 'Section B · Candidate & Photo', shortLabel: 'B. Biodata' },
  { key: 'C', label: 'Section C · Parent / Guardian', shortLabel: 'C. Guardian' },
  { key: 'D', label: 'Section D · School Choices (6)', shortLabel: 'D. Schools' },
  { key: 'E', label: 'Section E · Review & Confirm', shortLabel: 'E. Confirm' },
];

function createInitialFormState(defaultSessionId = ''): IndividualFormState {
  return {
    session_id: defaultSessionId,
    exam_country: 'Nigeria',
    exam_state: '',
    exam_lga: '',
    exam_neighbourhood: '',
    exam_centre_id: '',
    surname: '',
    first_name: '',
    middle_name: '',
    date_of_birth: '',
    gender: '',
    disability_status: 'None',
    disability_custom: '',
    state_of_origin: '',
    lga_of_origin: '',
    residence_state: '',
    residence_lga: '',
    primary_school_name: '',
    contact_address: '',
    nin: '',
    passport_document_ref: '',
    guardian_name: '',
    guardian_phone: '',
    guardian_email: '',
    school_choices: NECO_GEOPOLITICAL_ZONES.map((z) => ({
      geopolitical_zone: z.code,
      state: '',
      college_id: '',
    })),
    declaration_accepted: false,
  };
}

function formatNaira(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '₦0.00';
  return `₦${num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function isValidIsoPastDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  if (d.toISOString().slice(0, 10) !== iso) return false;
  return d <= new Date();
}

function computeAgeOnDate(dobIso: string, refIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dobIso) || !/^\d{4}-\d{2}-\d{2}$/.test(refIso)) return null;
  const [dy, dm, dd] = dobIso.split('-').map(Number);
  const [ry, rm, rd] = refIso.split('-').map(Number);
  if (dy > ry || (dy === ry && (dm > rm || (dm === rm && dd > rd)))) return -1;
  let age = ry - dy;
  if (rm < dm || (rm === dm && rd < dd)) {
    age -= 1;
  }
  return age;
}

function formatApplicationStatus(status: string): string {
  const map: Record<string, string> = {
    draft: 'Draft (Saved)',
    pending: 'Confirmed · Awaiting Payment',
    assigned: 'Assigned to Staff',
    processing: 'Processing on NECO Portal',
    under_review: 'Under Verification',
    query_required: 'Action Required',
    completed: 'Completed',
    rejected: 'Rejected',
    cancelled: 'Cancelled',
  };
  return map[status] || status.replace(/_/g, ' ');
}

function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(objectUrl);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Selected file could not be decoded as a valid image.'));
    };
    img.src = objectUrl;
  });
}

export function NecoNceeIndividualSection() {
  const [viewMode, setViewMode] = useState<'form' | 'applications'>('form');
  const [activeSection, setActiveSection] = useState<SectionKey>('A');
  const [config, setConfig] = useState<NecoConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState<boolean>(true);
  const [configError, setConfigError] = useState<string | null>(null);

  const [form, setForm] = useState<IndividualFormState>(() => createInitialFormState());
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftRef, setDraftRef] = useState<string | null>(null);
  const [existingNinMasked, setExistingNinMasked] = useState<string | null>(null);
  const [passportMeta, setPassportMeta] = useState<NecoPassportUploadResult | null>(null);
  const [passportPreviewUrl, setPassportPreviewUrl] = useState<string | null>(null);
  const [uploadingPassport, setUploadingPassport] = useState<boolean>(false);
  const [passportError, setPassportError] = useState<string | null>(null);

  const passportInputRef = useRef<HTMLInputElement | null>(null);
  const passportBlobRef = useRef<string | null>(null);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [confirmedApp, setConfirmedApp] = useState<NecoCandidateApplication | null>(null);

  // Applications List & Detail state
  const [applications, setApplications] = useState<NecoCandidateApplication[]>([]);
  const [loadingApps, setLoadingApps] = useState<boolean>(false);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'submitted'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedDetailApp, setSelectedDetailApp] = useState<NecoCandidateApplication | null>(null);
  const [detailHistory, setDetailHistory] = useState<NecoStatusHistoryItem[]>([]);
  const [detailPassportUrl, setDetailPassportUrl] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const detailBlobRef = useRef<string | null>(null);

  // Phase 4 Wallet Checkout, Receipt & Self-Cancellation state
  const [checkoutState, setCheckoutState] = useState<{
    open: boolean;
    mode: 'individual' | 'receipt';
    targetId?: string;
    targetLabel?: string;
    paymentReference?: string;
  }>({ open: false, mode: 'individual' });
  const [confirmCancelAppId, setConfirmCancelAppId] = useState<string | null>(null);
  const [cancellingAppId, setCancellingAppId] = useState<string | null>(null);

  const submitIdemp = useIdempotentOperation('NCEEIND');

  const handleCancelPaidApplication = async (app: NecoCandidateApplication) => {
    setCancellingAppId(app.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await api.cancelNecoIndividualApplication(app.id, 'Customer requested self-cancellation prior to claim.');
      setBannerSuccess(
        `Application ${app.application_reference} cancelled and ${formatNaira(res.cancellation.refund_amount)} refunded to your wallet (Ref: ${res.cancellation.refund_reference}).`
      );
      setConfirmCancelAppId(null);
      await loadApplications();
    } catch (err: any) {
      setBannerError(err?.message || 'Unable to cancel this application.');
    } finally {
      setCancellingAppId(null);
    }
  };

  const clearPassportPreview = useCallback(() => {
    if (passportBlobRef.current) {
      URL.revokeObjectURL(passportBlobRef.current);
      passportBlobRef.current = null;
    }
    setPassportPreviewUrl(null);
  }, []);

  const clearDetailPreview = useCallback(() => {
    if (detailBlobRef.current) {
      URL.revokeObjectURL(detailBlobRef.current);
      detailBlobRef.current = null;
    }
    setDetailPassportUrl(null);
  }, []);

  useEffect(() => {
    return () => {
      if (passportBlobRef.current) URL.revokeObjectURL(passportBlobRef.current);
      if (detailBlobRef.current) URL.revokeObjectURL(detailBlobRef.current);
    };
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      setLoadingConfig(true);
      setConfigError(null);
      const data = await api.getNecoConfig();
      setConfig(data);
      const openSess = (data.sessions || []).filter(
        (s) => !['closed', 'archived'].includes(String(s.status || '').toLowerCase())
      );
      if (openSess.length > 0) {
        setForm((prev) => (prev.session_id ? prev : { ...prev, session_id: openSess[0].id }));
      }
    } catch (err: any) {
      setConfigError(err?.message || 'Unable to load NECO NCEE configuration.');
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  const loadApplications = useCallback(async () => {
    try {
      setLoadingApps(true);
      setAppsError(null);
      const data = await api.listIndividualNecoApplications();
      setApplications(data.applications || []);
    } catch (err: any) {
      setAppsError(err?.message || 'Failed to load your NECO NCEE applications.');
    } finally {
      setLoadingApps(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
    loadApplications();
  }, [loadConfig, loadApplications]);

  const activeSessions: NecoExamSessionItem[] = useMemo(() => {
    return (config?.sessions || []).filter(
      (s) => !['closed', 'archived'].includes(String(s.status || '').toLowerCase())
    );
  }, [config]);

  const selectedSession = useMemo(() => {
    return (config?.sessions || []).find((s) => s.id === form.session_id) || null;
  }, [config, form.session_id]);

  const displayedPrice = useMemo(() => {
    if (
      selectedSession &&
      selectedSession.individual_selling_price !== null &&
      selectedSession.individual_selling_price !== undefined &&
      Number(selectedSession.individual_selling_price) > 0
    ) {
      return Number(selectedSession.individual_selling_price);
    }
    return Number(config?.pricing?.individual_price ?? 0);
  }, [config, selectedSession]);

  const examCountries = useMemo(() => {
    const set = new Set<string>(['Nigeria']);
    (config?.exam_centres || []).forEach((c) => {
      if (c.country) set.add(c.country);
    });
    return Array.from(set);
  }, [config]);

  const examStates = useMemo(() => {
    const matching = (config?.exam_centres || []).filter(
      (c) =>
        (!form.session_id || c.session_id === form.session_id) &&
        (!form.exam_country || c.country.toLowerCase() === form.exam_country.toLowerCase())
    );
    const configuredStates = Array.from(new Set(matching.map((c) => c.state).filter(Boolean))).sort();
    if (form.exam_country.toLowerCase() === 'nigeria') {
      return Array.from(new Set([...NIGERIA_STATES, ...configuredStates])).sort();
    }
    return configuredStates;
  }, [config, form.session_id, form.exam_country]);

  const filteredCentres: NecoExamCentreItem[] = useMemo(() => {
    return (config?.exam_centres || []).filter((c) => {
      if (!c.is_active) return false;
      if (form.session_id && c.session_id !== form.session_id) return false;
      if (form.exam_country && c.country.toLowerCase() !== form.exam_country.toLowerCase()) return false;
      if (form.exam_state && c.state.toLowerCase() !== form.exam_state.toLowerCase()) return false;
      return true;
    });
  }, [config, form.session_id, form.exam_country, form.exam_state]);

  const selectedCentre = useMemo(() => {
    return (config?.exam_centres || []).find((c) => c.id === form.exam_centre_id) || null;
  }, [config, form.exam_centre_id]);

  const originLgas = useMemo(() => getLgasForState(form.state_of_origin), [form.state_of_origin]);
  const residenceLgas = useMemo(() => getLgasForState(form.residence_state), [form.residence_state]);

  const ageCheckInfo = useMemo(() => {
    if (!form.date_of_birth || !isValidIsoPastDate(form.date_of_birth)) return null;
    if (!selectedSession?.age_cutoff_date) return null;
    const age = computeAgeOnDate(form.date_of_birth, selectedSession.age_cutoff_date);
    return {
      age,
      refDate: selectedSession.age_cutoff_date,
      underage: age !== null && age < 10,
    };
  }, [form.date_of_birth, selectedSession]);

  const collegesById = useMemo(() => {
    const map = new Map<string, NecoUnityCollegeItem>();
    (config?.unity_colleges || []).forEach((col) => map.set(col.id, col));
    return map;
  }, [config]);

  const clearFieldError = (key: string) => {
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const updateField = <K extends keyof IndividualFormState>(key: K, value: IndividualFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    clearFieldError(String(key));
    setBannerError(null);
  };

  const loadProtectedPassportPreview = useCallback(
    async (docRefOrUrl: string) => {
      clearPassportPreview();
      if (!docRefOrUrl) return;
      try {
        const { blobUrl } = await api.fetchNecoPassportBlobUrl(docRefOrUrl);
        passportBlobRef.current = blobUrl;
        setPassportPreviewUrl(blobUrl);
      } catch {
        setPassportPreviewUrl(null);
      }
    },
    [clearPassportPreview]
  );

  const handlePassportFileSelect = async (file: File | null) => {
    if (!file) return;
    setPassportError(null);
    clearFieldError('passport_document_ref');

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['jpg', 'jpeg', 'png'].includes(ext) || !['image/jpeg', 'image/png', 'image/jpg'].includes(file.type.toLowerCase())) {
      setPassportError('Invalid file format. Upload a JPG, JPEG, or PNG image.');
      return;
    }
    if (file.size > MAX_PASSPORT_BYTES) {
      setPassportError('Passport photograph must be under 1 MB (max 1,024,000 bytes).');
      return;
    }
    if (file.size < 2048) {
      setPassportError('Passport image appears too small or corrupted. Please choose a clear portrait photograph.');
      return;
    }

    try {
      const dims = await readImageDimensions(file);
      if (
        dims.width < MIN_PASSPORT_DIM ||
        dims.height < MIN_PASSPORT_DIM ||
        dims.width > MAX_PASSPORT_DIM ||
        dims.height > MAX_PASSPORT_DIM
      ) {
        setPassportError(
          `Image dimensions must be between ${MIN_PASSPORT_DIM}×${MIN_PASSPORT_DIM}px and ${MAX_PASSPORT_DIM}×${MAX_PASSPORT_DIM}px (received ${dims.width}×${dims.height}px).`
        );
        return;
      }

      setUploadingPassport(true);
      const res = await api.uploadNecoPassport(file);
      setPassportMeta(res.passport);
      updateField('passport_document_ref', res.passport.id);
      await loadProtectedPassportPreview(res.passport.file_url || res.passport.id);
    } catch (err: any) {
      setPassportError(err?.message || 'Failed to upload passport photograph.');
    } finally {
      setUploadingPassport(false);
      if (passportInputRef.current) {
        passportInputRef.current.value = '';
      }
    }
  };

  const updateSchoolChoice = (index: number, patch: Partial<NecoSchoolChoiceInput>) => {
    setForm((prev) => {
      const updated = prev.school_choices.map((row, idx) => {
        if (idx !== index) return row;
        const nextRow: NecoSchoolChoiceInput = { ...row, ...patch };
        if (patch.geopolitical_zone && patch.geopolitical_zone !== row.geopolitical_zone) {
          nextRow.state = '';
          nextRow.college_id = '';
        }
        if (patch.state !== undefined && patch.state !== row.state) {
          nextRow.college_id = '';
        }
        return nextRow;
      });
      return { ...prev, school_choices: updated };
    });

    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.school_choices;
      delete next[`school_choices.${index}.geopolitical_zone`];
      delete next[`school_choices.${index}.state`];
      delete next[`school_choices.${index}.college_id`];
      return next;
    });
    setBannerError(null);
  };

  const resolvedDisability =
    form.disability_status === 'Other'
      ? form.disability_custom.trim() || 'Other'
      : form.disability_status || 'None';

  const validateSection = (section: SectionKey): Record<string, string> => {
    const errs: Record<string, string> = {};

    if (section === 'A') {
      if (!form.session_id.trim()) errs.session_id = 'Please select an active examination year/session.';
      if (!form.exam_country.trim()) errs.exam_country = 'Please select the examination country.';
      if (!form.exam_state.trim()) errs.exam_state = 'Please select the examination state.';
      if (!form.exam_neighbourhood.trim()) errs.exam_neighbourhood = 'Examination neighbourhood is required.';
      if (!form.exam_centre_id.trim()) {
        errs.exam_centre_id =
          filteredCentres.length > 0
            ? 'Please select an examination centre.'
            : 'No configured active exam centre is available for the selected session/state.';
      } else if (
        selectedCentre &&
        ['full_locked', 'inactive'].includes(String(selectedCentre.portal_status || '').toLowerCase())
      ) {
        errs.exam_centre_id = 'This examination centre is currently closed or full.';
      }
    }

    if (section === 'B') {
      if (!form.surname.trim()) errs.surname = 'Surname is required.';
      if (!form.first_name.trim()) errs.first_name = 'First name is required.';
      if (!form.date_of_birth.trim() || !isValidIsoPastDate(form.date_of_birth.trim())) {
        errs.date_of_birth = 'Please enter a valid past date of birth (YYYY-MM-DD).';
      } else if (ageCheckInfo?.underage) {
        errs.date_of_birth = `Candidate must be at least 10 years old by ${ageCheckInfo.refDate}.`;
      }
      if (!form.gender) errs.gender = 'Please select candidate gender (Male or Female).';
      if (!form.state_of_origin.trim()) errs.state_of_origin = 'State of origin is required.';
      if (!form.lga_of_origin.trim()) errs.lga_of_origin = 'LGA of origin is required.';
      if (!form.residence_state.trim()) errs.residence_state = 'State of residence is required.';
      if (!form.residence_lga.trim()) errs.residence_lga = 'LGA of residence is required.';
      if (form.nin.trim() && !/^\d{11}$/.test(form.nin.trim())) {
        errs.nin = 'NIN must be exactly 11 numeric digits.';
      }
      if (!form.passport_document_ref.trim()) {
        errs.passport_document_ref = 'Candidate passport photograph (JPG/PNG under 1MB) is required.';
      }
    }

    if (section === 'C') {
      if (!form.guardian_name.trim() || form.guardian_name.trim().length < 2) {
        errs.guardian_name = 'Parent / Guardian full name is required.';
      }
      const phoneDigits = form.guardian_phone.replace(/\D+/g, '');
      if (!form.guardian_phone.trim() || phoneDigits.length < 10) {
        errs.guardian_phone = 'Enter a valid Parent / Guardian phone number (10+ digits).';
      }
      if (!form.guardian_email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.guardian_email.trim())) {
        errs.guardian_email = 'Enter a valid Parent / Guardian email address.';
      }
    }

    if (section === 'D') {
      const seenZones = new Set<string>();
      const seenColleges = new Set<string>();
      form.school_choices.forEach((ch, idx) => {
        if (!ch.geopolitical_zone) {
          errs[`school_choices.${idx}.geopolitical_zone`] = 'Geopolitical zone is required.';
        } else if (seenZones.has(ch.geopolitical_zone)) {
          errs[`school_choices.${idx}.geopolitical_zone`] = `Duplicate zone (${ch.geopolitical_zone}). Choose 1 school per zone.`;
        } else {
          seenZones.add(ch.geopolitical_zone);
        }
        if (!ch.state.trim()) {
          errs[`school_choices.${idx}.state`] = 'Select a state in this geopolitical zone.';
        }
        if (!ch.college_id.trim()) {
          errs[`school_choices.${idx}.college_id`] = 'Select a Unity College.';
        } else if (seenColleges.has(ch.college_id)) {
          errs[`school_choices.${idx}.college_id`] = 'Each school preference must be unique.';
        } else {
          seenColleges.add(ch.college_id);
        }
      });
      if (seenZones.size !== 6 && !errs.school_choices) {
        errs.school_choices = 'All 6 geopolitical zones (NC, NE, NW, SE, SS, SW) must be covered with 1 school each.';
      }
    }

    if (section === 'E') {
      if (!form.declaration_accepted) {
        errs.declaration_accepted = 'Please confirm the declaration before submitting.';
      }
    }

    return errs;
  };

  const buildApiPayload = (mode: 'partial_draft' | 'submit') => {
    return {
      mode,
      session_id: form.session_id.trim(),
      exam_country: form.exam_country.trim() || 'Nigeria',
      exam_state: form.exam_state.trim(),
      exam_lga: form.exam_lga.trim(),
      exam_neighbourhood: form.exam_neighbourhood.trim(),
      exam_centre_id: form.exam_centre_id.trim(),
      surname: form.surname.trim(),
      first_name: form.first_name.trim(),
      middle_name: form.middle_name.trim(),
      date_of_birth: form.date_of_birth.trim(),
      gender: form.gender,
      disability_status: resolvedDisability,
      state_of_origin: form.state_of_origin.trim(),
      lga_of_origin: form.lga_of_origin.trim(),
      residence_state: form.residence_state.trim(),
      residence_lga: form.residence_lga.trim(),
      primary_school_name: form.primary_school_name.trim(),
      contact_address: form.contact_address.trim(),
      ...(form.nin.trim() ? { nin: form.nin.trim() } : {}),
      passport_document_ref: form.passport_document_ref.trim(),
      guardian_name: form.guardian_name.trim(),
      guardian_phone: form.guardian_phone.trim(),
      guardian_email: form.guardian_email.trim(),
      school_choices: form.school_choices.map((ch) => ({
        geopolitical_zone: ch.geopolitical_zone,
        state: ch.state.trim(),
        college_id: ch.college_id.trim(),
      })),
      declaration_accepted: form.declaration_accepted,
    };
  };

  const handleNextSection = () => {
    const errs = validateSection(activeSection);
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setBannerError('Please resolve the highlighted fields in this section before continuing.');
      return;
    }
    setFieldErrors({});
    setBannerError(null);
    const order: SectionKey[] = ['A', 'B', 'C', 'D', 'E'];
    const idx = order.indexOf(activeSection);
    if (idx < order.length - 1) {
      setActiveSection(order[idx + 1]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSaveDraft = async () => {
    setBannerError(null);
    setBannerSuccess(null);

    if (!form.session_id.trim()) {
      setFieldErrors({ session_id: 'Please select an examination session before saving a draft.' });
      setBannerError('Select an examination session in Section A before saving a draft.');
      setActiveSection('A');
      return;
    }
    if (form.nin.trim() && !/^\d{11}$/.test(form.nin.trim())) {
      setFieldErrors({ nin: 'NIN must be exactly 11 numeric digits or left blank.' });
      setBannerError('Please enter a valid 11-digit NIN or leave blank before saving.');
      setActiveSection('B');
      return;
    }

    try {
      setSavingDraft(true);
      const payload = buildApiPayload('partial_draft');
      const app = draftId
        ? (await api.updateIndividualNecoApplication(draftId, payload)).application
        : (await api.createIndividualNecoApplication(payload)).application;

      setDraftId(app.id);
      setDraftRef(app.application_reference);
      if (app.nin_masked) setExistingNinMasked(app.nin_masked);
      setBannerSuccess(`Draft saved (${app.application_reference}). You can resume and edit anytime before confirmation.`);
      loadApplications();
    } catch (err: any) {
      const apiErrs = err?.payload?.errors;
      if (apiErrs && typeof apiErrs === 'object') setFieldErrors(apiErrs);
      setBannerError(err?.message || 'Unable to save draft right now.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleConfirmSubmit = async () => {
    if (!submitIdemp.tryEnterFlight()) return;
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const sections: SectionKey[] = ['A', 'B', 'C', 'D', 'E'];
      for (const sec of sections) {
        const errs = validateSection(sec);
        if (Object.keys(errs).length > 0) {
          setFieldErrors(errs);
          setActiveSection(sec);
          setBannerError(`Please complete required fields in Section ${sec} before confirming.`);
          return;
        }
      }

      setSubmitting(true);
      const payload = buildApiPayload('submit');
      const sig = buildOperationSignature([
        'neco_individual_submit',
        draftId || 'new',
        payload.session_id,
        payload.exam_centre_id,
        payload.surname,
        payload.first_name,
        payload.date_of_birth,
        payload.passport_document_ref,
        payload.school_choices,
      ]);
      const idempKey = submitIdemp.acquireKey(sig, 'NCEEIND');

      const res = draftId
        ? await api.submitIndividualNecoApplication(draftId, payload, idempKey)
        : await api.createIndividualNecoApplication(payload, idempKey);

      submitIdemp.retireKey(sig);
      setConfirmedApp(res.application);
      setDraftId(null);
      setDraftRef(null);
      loadApplications();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      const apiErrs = err?.payload?.errors;
      if (apiErrs && typeof apiErrs === 'object') setFieldErrors(apiErrs);
      if (isTerminalRejectionError(err)) {
        submitIdemp.retireKey();
      } else {
        isUncertainNetworkOutcome(err);
      }
      setBannerError(err?.message || 'Failed to confirm NECO NCEE registration.');
    } finally {
      setSubmitting(false);
      submitIdemp.leaveFlight();
    }
  };

  const handleStartNewApplication = () => {
    const defaultSess = activeSessions[0]?.id || '';
    setForm(createInitialFormState(defaultSess));
    setDraftId(null);
    setDraftRef(null);
    setExistingNinMasked(null);
    setPassportMeta(null);
    clearPassportPreview();
    setPassportError(null);
    setFieldErrors({});
    setBannerError(null);
    setBannerSuccess(null);
    setConfirmedApp(null);
    setActiveSection('A');
    setViewMode('form');
  };

  const handleResumeDraft = async (row: NecoCandidateApplication) => {
    setBannerError(null);
    setBannerSuccess(null);
    setConfirmedApp(null);
    setFieldErrors({});

    let full = row;
    try {
      const res = await api.getIndividualNecoApplication(row.id);
      if (res?.application) full = res.application;
    } catch {
      // Fallback to list row
    }

    const choices: NecoSchoolChoiceInput[] = NECO_GEOPOLITICAL_ZONES.map((z) => {
      const colKey = `choice_${z.code.toLowerCase()}_college_id` as keyof NecoCandidateApplication;
      const cid = String(full[colKey] || '');
      const colMeta = full.choice_details?.[z.code] || (cid ? collegesById.get(cid) : undefined);
      return {
        geopolitical_zone: z.code,
        state: colMeta?.state ? normalizeNigeriaState(colMeta.state) : '',
        college_id: cid,
      };
    });

    const isKnownDisability = DISABILITY_OPTIONS.includes(full.disability_status || 'None');
    setForm({
      session_id: full.session_id || activeSessions[0]?.id || '',
      exam_country: full.exam_country || 'Nigeria',
      exam_state: full.exam_state || '',
      exam_lga: full.exam_lga || '',
      exam_neighbourhood: full.exam_neighbourhood || '',
      exam_centre_id: full.exam_centre_id || '',
      surname: full.surname || '',
      first_name: full.first_name || '',
      middle_name: full.middle_name || '',
      date_of_birth: full.date_of_birth || '',
      gender: full.gender === 'M' || full.gender === 'F' ? full.gender : '',
      disability_status: isKnownDisability ? full.disability_status || 'None' : 'Other',
      disability_custom: isKnownDisability ? '' : full.disability_status || '',
      state_of_origin: full.state_of_origin || '',
      lga_of_origin: full.lga_of_origin || '',
      residence_state: full.residence_state || '',
      residence_lga: full.residence_lga || '',
      primary_school_name: full.primary_school_name || '',
      contact_address: full.contact_address || '',
      nin: '',
      passport_document_ref: full.passport_document_ref || '',
      guardian_name: full.guardian_name || '',
      guardian_phone: full.guardian_phone || '',
      guardian_email: full.guardian_email || '',
      school_choices: choices,
      declaration_accepted: Boolean(full.declaration_accepted),
    });

    setDraftId(full.id);
    setDraftRef(full.application_reference);
    setExistingNinMasked(full.nin_masked || null);
    setPassportMeta(null);

    if (full.passport_document_ref) {
      await loadProtectedPassportPreview(full.passport_url || full.passport_document_ref);
    } else {
      clearPassportPreview();
    }

    setBannerSuccess(`Resumed saved draft ${full.application_reference}.`);
    setActiveSection('A');
    setViewMode('form');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenDetails = async (row: NecoCandidateApplication) => {
    setLoadingDetail(true);
    setSelectedDetailApp(row);
    setDetailHistory([]);
    clearDetailPreview();
    try {
      const res = await api.getIndividualNecoApplication(row.id);
      if (res?.application) {
        setSelectedDetailApp(res.application);
        setDetailHistory(res.status_history || []);
        if (res.application.passport_document_ref) {
          try {
            const { blobUrl } = await api.fetchNecoPassportBlobUrl(
              res.application.passport_url || res.application.passport_document_ref
            );
            detailBlobRef.current = blobUrl;
            setDetailPassportUrl(blobUrl);
          } catch {
            // Keep clean placeholder state
          }
        }
      }
    } catch {
      // Retain list row details
    } finally {
      setLoadingDetail(false);
    }
  };

  const filteredApplications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return applications.filter((row) => {
      if (statusFilter === 'draft' && row.application_status !== 'draft') return false;
      if (statusFilter === 'submitted' && row.application_status === 'draft') return false;
      if (!q) return true;
      const fullName = `${row.surname} ${row.first_name} ${row.middle_name || ''}`.toLowerCase();
      return (
        row.application_reference.toLowerCase().includes(q) ||
        fullName.includes(q) ||
        (row.session_title || '').toLowerCase().includes(q)
      );
    });
  }, [applications, statusFilter, searchQuery]);

  const completedZonesCount = useMemo(
    () => form.school_choices.filter((c) => Boolean(c.geopolitical_zone && c.state && c.college_id)).length,
    [form.school_choices]
  );

  if (loadingConfig) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-4">
        <div className="h-6 w-64 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
        <div className="h-4 w-96 max-w-full bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <div className="h-24 bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse" />
          <div className="h-24 bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse" />
          <div className="h-24 bg-slate-100 dark:bg-slate-800 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header & Navigation Tabs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
              <span>Individual Registration</span>
              <span aria-hidden="true">·</span>
              <span>Manual Official NECO Portal Processing</span>
              <span aria-hidden="true">·</span>
              <span>24h Target Turnaround</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              NECO NCEE Individual Registration
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
              Complete all candidate biodata, passport upload, guardian details, and 6 Federal Unity College choices (one per geopolitical zone). Saved applications await checkout confirmation without immediate wallet deduction.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode('form')}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'form'
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {draftRef ? `Resume (${draftRef})` : 'Registration Form'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('applications');
                  loadApplications();
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  viewMode === 'applications'
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                My Applications ({applications.length})
              </button>
            </div>

            {(confirmedApp || draftId) && viewMode === 'form' && (
              <button
                type="button"
                onClick={handleStartNewApplication}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Candidate</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {configError && (
        <div
          role="alert"
          className="p-4 rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{configError}</span>
          </div>
          <button
            type="button"
            onClick={loadConfig}
            className="px-3 py-1.5 rounded-lg bg-rose-700 text-white font-semibold whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* VIEW: MY APPLICATIONS */}
      {viewMode === 'applications' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl w-fit">
                {[
                  { id: 'all', label: 'All Records' },
                  { id: 'draft', label: 'Saved Drafts' },
                  { id: 'submitted', label: 'Confirmed Submissions' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id as 'all' | 'draft' | 'submitted')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === tab.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search reference or student name..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={loadApplications}
                  aria-label="Refresh applications list"
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingApps ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {appsError && (
              <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
                {appsError}
              </div>
            )}

            {loadingApps && applications.length === 0 ? (
              <div className="space-y-2 py-4">
                {[1, 2, 3].map((k) => (
                  <div key={k} className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ))}
              </div>
            ) : filteredApplications.length === 0 ? (
              <div className="py-10 text-center space-y-3">
                <GraduationCap className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    No NECO NCEE Individual Applications Found
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                    Start a new individual candidate registration or clear your search filter to view saved drafts and confirmed applications.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleStartNewApplication}
                  className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Start Individual Registration</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                      <th className="py-2.5 px-3">Reference</th>
                      <th className="py-2.5 px-3">Candidate</th>
                      <th className="py-2.5 px-3">Session / Centre</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Fee</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredApplications.map((row) => {
                      const isDraft = row.application_status === 'draft';
                      return (
                        <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="py-3 px-3 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {row.application_reference}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {[row.surname, row.first_name, row.middle_name].filter(Boolean).join(' ') || 'Unnamed Draft'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {row.gender === 'F' ? 'Female' : 'Male'} · DOB {row.date_of_birth || 'N/A'}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-slate-800 dark:text-slate-200 font-medium">
                              {row.session_title || row.session_code || 'Configured Session'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                              {row.centre_name || row.exam_state || 'Centre pending'}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div
                              className={`font-semibold ${
                                isDraft
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : row.application_status === 'completed'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-blue-700 dark:text-blue-400'
                              }`}
                            >
                              {formatApplicationStatus(row.application_status)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                              Payment: {row.payment_status}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                            {formatNaira(row.unit_price)}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                              {isDraft && (
                                <button
                                  type="button"
                                  onClick={() => handleResumeDraft(row)}
                                  className="px-2.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white font-semibold text-xs inline-flex items-center gap-1 transition-colors"
                                >
                                  <PenLine className="w-3 h-3" />
                                  <span>Resume Draft</span>
                                </button>
                              )}
                              {row.payment_status === 'unpaid' &&
                                (row.application_status === 'draft' || row.application_status === 'pending') &&
                                row.validation_status === 'valid' &&
                                Boolean(row.passport_document_ref) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCheckoutState({
                                        open: true,
                                        mode: 'individual',
                                        targetId: row.id,
                                        targetLabel: `${row.surname} ${row.first_name} (${row.application_reference})`,
                                      })
                                    }
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center gap-1 transition-colors"
                                  >
                                    <Wallet className="w-3 h-3" />
                                    <span>Pay Now</span>
                                  </button>
                                )}
                              {row.payment_reference && row.payment_status !== 'unpaid' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCheckoutState({
                                      open: true,
                                      mode: 'receipt',
                                      paymentReference: row.payment_reference || undefined,
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-semibold text-xs inline-flex items-center gap-1 transition-colors"
                                >
                                  <Receipt className="w-3 h-3" />
                                  <span>Receipt</span>
                                </button>
                              )}
                              {row.payment_status === 'paid' && row.application_status === 'pending' && (
                                confirmCancelAppId === row.id ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={cancellingAppId === row.id}
                                      onClick={() => handleCancelPaidApplication(row)}
                                      className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs disabled:opacity-50"
                                    >
                                      {cancellingAppId === row.id ? 'Refunding…' : 'Confirm Refund'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmCancelAppId(null)}
                                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs"
                                    >
                                      Keep
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelAppId(row.id)}
                                    className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-700/60 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold text-xs inline-flex items-center gap-1 transition-colors"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Cancel</span>
                                  </button>
                                )
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenDetails(row)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1 transition-colors"
                              >
                                <Eye className="w-3 h-3" />
                                <span>Details</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Detail Inspector */}
          {selectedDetailApp && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Application Reference ·{' '}
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {selectedDetailApp.application_reference}
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                    {[selectedDetailApp.surname, selectedDetailApp.first_name, selectedDetailApp.middle_name]
                      .filter(Boolean)
                      .join(' ') || 'Candidate Record'}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  {selectedDetailApp.application_status === 'draft' && (
                    <button
                      type="button"
                      onClick={() => handleResumeDraft(selectedDetailApp)}
                      className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                    >
                      Resume & Edit Draft
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDetailApp(null);
                      clearDetailPreview();
                    }}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    Close Details
                  </button>
                </div>
              </div>

              {loadingDetail ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading complete application record...</span>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <h4 className="font-bold text-slate-900 dark:text-white">Passport Photograph</h4>
                      {detailPassportUrl ? (
                        <img
                          src={detailPassportUrl}
                          alt="Candidate passport"
                          referrerPolicy="no-referrer"
                          className="w-32 h-36 object-cover rounded-xl border border-slate-200 dark:border-slate-700 bg-white"
                        />
                      ) : (
                        <div className="w-32 h-36 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center text-slate-400 text-center p-2">
                          <Camera className="w-5 h-5 mb-1" />
                          <span>{selectedDetailApp.passport_document_ref ? 'Protected Image' : 'No Passport Uploaded'}</span>
                        </div>
                      )}
                    </div>
                    <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <h4 className="font-bold text-slate-900 dark:text-white">Exam & Fee Status</h4>
                      <p className="text-slate-600 dark:text-slate-400">
                        Status:{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {formatApplicationStatus(selectedDetailApp.application_status)}
                        </strong>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Payment:{' '}
                        <strong className="uppercase text-slate-900 dark:text-white">
                          {selectedDetailApp.payment_status}
                        </strong>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400 tabular-nums">
                        Configured Fee:{' '}
                        <strong className="font-mono text-slate-900 dark:text-white">
                          {formatNaira(selectedDetailApp.unit_price)}
                        </strong>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Fulfilment Route:{' '}
                        <span className="font-semibold text-slate-900 dark:text-white">HAMBAK Manual Portal Desk</span>
                      </p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <h4 className="font-bold text-slate-900 dark:text-white">Candidate & Guardian</h4>
                      <p className="text-slate-600 dark:text-slate-400">
                        DOB: <span className="text-slate-900 dark:text-white font-mono">{selectedDetailApp.date_of_birth}</span> · Gender:{' '}
                        <span className="text-slate-900 dark:text-white">{selectedDetailApp.gender}</span>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Disability: <span className="text-slate-900 dark:text-white">{selectedDetailApp.disability_status}</span>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Origin:{' '}
                        <span className="text-slate-900 dark:text-white">
                          {selectedDetailApp.lga_of_origin}, {selectedDetailApp.state_of_origin}
                        </span>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Residence:{' '}
                        <span className="text-slate-900 dark:text-white">
                          {[selectedDetailApp.residence_lga, selectedDetailApp.residence_state].filter(Boolean).join(', ') ||
                            'Not specified'}
                        </span>
                      </p>
                      {selectedDetailApp.nin_masked && (
                        <p className="text-slate-600 dark:text-slate-400">
                          Candidate NIN:{' '}
                          <span className="font-mono text-slate-900 dark:text-white">{selectedDetailApp.nin_masked}</span>
                        </p>
                      )}
                      <p className="text-slate-600 dark:text-slate-400 pt-1">
                        Guardian: <span className="text-slate-900 dark:text-white">{selectedDetailApp.guardian_name || 'N/A'}</span>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Phone:{' '}
                        <span className="font-mono text-slate-900 dark:text-white">
                          {selectedDetailApp.guardian_phone || 'N/A'}
                        </span>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Email: <span className="text-slate-900 dark:text-white">{selectedDetailApp.guardian_email || 'N/A'}</span>
                      </p>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <h4 className="font-bold text-slate-900 dark:text-white">Examination Centre</h4>
                      <p className="text-slate-600 dark:text-slate-400">
                        Session:{' '}
                        <span className="text-slate-900 dark:text-white">
                          {selectedDetailApp.session_title || selectedDetailApp.session_code}
                        </span>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Location:{' '}
                        <span className="text-slate-900 dark:text-white">
                          {[selectedDetailApp.exam_neighbourhood, selectedDetailApp.exam_state, selectedDetailApp.exam_country]
                            .filter(Boolean)
                            .join(', ')}
                        </span>
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        Centre:{' '}
                        <span className="text-slate-900 dark:text-white">
                          {selectedDetailApp.centre_name || 'Pending selection'}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <h4 className="font-bold text-slate-900 dark:text-white">6 School Choices (1 Per Zone)</h4>
                      {NECO_GEOPOLITICAL_ZONES.map((z) => {
                        const col = selectedDetailApp.choice_details?.[z.code];
                        return (
                          <div
                            key={z.code}
                            className="py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0"
                          >
                            <span className="font-semibold text-slate-700 dark:text-slate-300">{z.name}: </span>
                            <span className="text-slate-900 dark:text-white">
                              {col ? `${col.name} (${col.state})` : 'Not selected'}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {detailHistory.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <h4 className="font-bold text-slate-900 dark:text-white">Timeline</h4>
                        {detailHistory.map((h) => (
                          <div key={h.id} className="text-[11px] text-slate-600 dark:text-slate-400">
                            <span className="font-semibold text-slate-800 dark:text-slate-200 capitalize">
                              {h.new_status}
                            </span>{' '}
                            · {h.remarks}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* VIEW: CONFIRMED SUBMISSION SUMMARY */}
      {viewMode === 'form' && confirmedApp && (
        <div className="bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/30 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Individual Application Confirmed · Awaiting Payment
                </p>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                  {confirmedApp.surname} {confirmedApp.first_name} {confirmedApp.middle_name || ''}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Your NECO NCEE registration details have been verified and recorded with reference{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">{confirmedApp.application_reference}</strong>.
                </p>
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Configured Service Fee</div>
              <div className="text-2xl font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                {formatNaira(confirmedApp.unit_price)}
              </div>
              <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                Status: {String(confirmedApp.payment_status).toUpperCase()} (No Wallet Debit Yet)
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Application Reference</span>
              <div className="font-mono font-bold text-sm text-slate-900 dark:text-white">
                {confirmedApp.application_reference}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Processing Channel</span>
              <div className="font-semibold text-slate-900 dark:text-white">HAMBAK Manual NECO Desk</div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Processing Turnaround</span>
              <div className="font-semibold text-slate-900 dark:text-white">Target within 24 hours post-payment</div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-500/30 text-xs text-blue-900 dark:text-blue-200 space-y-1.5 leading-relaxed">
            <p className="font-bold">Next Step & Processing Notice</p>
            <p>
              {config?.disclosures?.manual_notice ||
                'HAMBAK TECH & SERVICES processes all NECO NCEE candidate registrations manually through the official NECO registration portal.'}{' '}
              {config?.disclosures?.timeline_notice ||
                'Target processing time is within 24 hours after verification and payment confirmation, depending on candidate/passport verification and official NECO portal availability.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            {confirmedApp.payment_status === 'unpaid' && (
              <button
                type="button"
                onClick={() =>
                  setCheckoutState({
                    open: true,
                    mode: 'individual',
                    targetId: confirmedApp.id,
                    targetLabel: `${confirmedApp.surname} ${confirmedApp.first_name} (${confirmedApp.application_reference})`,
                  })
                }
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <Wallet className="w-4 h-4" />
                <span>Pay {formatNaira(confirmedApp.unit_price)} from Wallet</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setViewMode('applications');
                loadApplications();
              }}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors"
            >
              View My Applications
            </button>
            <button
              type="button"
              onClick={handleStartNewApplication}
              className="px-4 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Register Another Candidate</span>
            </button>
          </div>
        </div>
      )}

      {/* VIEW: SECTIONS A–E WIZARD FORM */}
      {viewMode === 'form' && !confirmedApp && (
        <div className="space-y-5">
          {activeSessions.length === 0 && !configError && (
            <div className="p-4 rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-3">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">No Active NECO NCEE Session Open Yet</p>
                <p className="mt-0.5 opacity-90">
                  An administrator needs to configure and open an examination session, centres, and Federal Unity Colleges before individual applications can be submitted.
                </p>
              </div>
            </div>
          )}

          {/* Section Stepper */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {SECTION_TABS.map((sec) => {
              const isCurrent = activeSection === sec.key;
              return (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => {
                    setActiveSection(sec.key);
                    setBannerError(null);
                  }}
                  className={`px-3 py-2.5 rounded-xl border text-left text-xs font-semibold transition-colors ${
                    isCurrent
                      ? 'bg-blue-700 text-white border-blue-700 shadow-sm'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="hidden xl:inline">{sec.label}</span>
                  <span className="xl:hidden">{sec.shortLabel}</span>
                </button>
              );
            })}
          </div>

          {bannerError && (
            <div
              role="alert"
              className="p-4 rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 flex items-start gap-2.5 text-xs"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{bannerError}</span>
            </div>
          )}

          {bannerSuccess && (
            <div className="p-4 rounded-2xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 flex items-start gap-2.5 text-xs">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{bannerSuccess}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Main Section Card */}
            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-6">
              {/* SECTION A: EXAM & CENTRE */}
              {activeSection === 'A' && (
                <div className="space-y-5">
                  <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Section A: Examination &amp; Centre Details
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Select the active examination year, country, state, neighbourhood, and a configured examination centre.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="sm:col-span-2 space-y-1.5">
                      <label htmlFor="neco-session" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Examination Year / Session <span className="text-rose-600">*</span>
                      </label>
                      <select
                        id="neco-session"
                        value={form.session_id}
                        onChange={(e) => {
                          updateField('session_id', e.target.value);
                          updateField('exam_centre_id', '');
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        <option value="">Select active NECO NCEE session...</option>
                        {activeSessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.title} ({s.exam_year}) — {s.status === 'late_open' ? 'Late Registration' : 'Open'}
                          </option>
                        ))}
                      </select>
                      {fieldErrors.session_id && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.session_id}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-exam-country" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Examination Country <span className="text-rose-600">*</span>
                      </label>
                      <select
                        id="neco-exam-country"
                        value={form.exam_country}
                        onChange={(e) => {
                          updateField('exam_country', e.target.value);
                          updateField('exam_state', '');
                          updateField('exam_centre_id', '');
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        {examCountries.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      {fieldErrors.exam_country && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.exam_country}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-exam-state" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Examination State <span className="text-rose-600">*</span>
                      </label>
                      {examStates.length > 0 ? (
                        <select
                          id="neco-exam-state"
                          value={form.exam_state}
                          onChange={(e) => {
                            updateField('exam_state', e.target.value);
                            updateField('exam_centre_id', '');
                          }}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        >
                          <option value="">Select examination state...</option>
                          {examStates.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="neco-exam-state"
                          type="text"
                          value={form.exam_state}
                          onChange={(e) => updateField('exam_state', e.target.value)}
                          placeholder="Enter state or region"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        />
                      )}
                      {fieldErrors.exam_state && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.exam_state}</p>
                      )}
                    </div>

                    <div className="sm:col-span-2 space-y-1.5">
                      <label htmlFor="neco-exam-neighbourhood" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Examination Neighbourhood / Town <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="neco-exam-neighbourhood"
                        type="text"
                        value={form.exam_neighbourhood}
                        onChange={(e) => updateField('exam_neighbourhood', e.target.value)}
                        placeholder="e.g., Garki Area 2, Ikeja GRA, Sabon Gari"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                      {fieldErrors.exam_neighbourhood && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.exam_neighbourhood}</p>
                      )}
                    </div>

                    <div className="sm:col-span-2 space-y-1.5">
                      <label htmlFor="neco-exam-centre" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Examination Centre <span className="text-rose-600">*</span>
                      </label>
                      <select
                        id="neco-exam-centre"
                        value={form.exam_centre_id}
                        onChange={(e) => {
                          const cid = e.target.value;
                          updateField('exam_centre_id', cid);
                          const match = (config?.exam_centres || []).find((c) => c.id === cid);
                          if (match) {
                            if (!form.exam_state) updateField('exam_state', match.state);
                            updateField('exam_lga', match.lga);
                          }
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        <option value="">
                          {filteredCentres.length > 0
                            ? 'Select configured examination centre...'
                            : form.exam_state
                            ? `No configured centres found in ${form.exam_state}`
                            : 'Select a state first or choose a centre...'}
                        </option>
                        {filteredCentres.map((c) => {
                          const isLocked = ['full_locked', 'inactive'].includes(
                            String(c.portal_status || '').toLowerCase()
                          );
                          const remaining =
                            c.max_capacity && c.max_capacity > 0
                              ? Math.max(0, c.max_capacity - Number(c.hambak_committed_count || 0))
                              : null;
                          return (
                            <option key={c.id} value={c.id} disabled={isLocked}>
                              {c.centre_name} ({c.centre_code} · {c.lga}, {c.state})
                              {isLocked ? ' [Closed/Full]' : remaining === null ? '' : ` — ${remaining} slots left`}
                            </option>
                          );
                        })}
                      </select>
                      {fieldErrors.exam_centre_id && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.exam_centre_id}</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION B: CANDIDATE BIODATA & PASSPORT */}
              {activeSection === 'B' && (
                <div className="space-y-5">
                  <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Section B: Candidate Information &amp; Passport Photograph
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Enter the pupil&apos;s legal names, birth date, origin, residence, and upload a recent passport photograph under 1MB.
                    </p>
                  </div>

                  {/* Passport Upload Box */}
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center gap-4">
                    <div className="w-28 h-32 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden shrink-0">
                      {passportPreviewUrl ? (
                        <img
                          src={passportPreviewUrl}
                          alt="Uploaded candidate passport"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="text-center p-2 text-slate-400 text-[11px]">
                          <Camera className="w-6 h-6 mx-auto mb-1" />
                          <span>No Photo</span>
                        </div>
                      )}
                    </div>

                    <div className="flex-1 space-y-2 text-xs">
                      <div className="font-bold text-slate-900 dark:text-white">
                        Candidate Passport Photograph <span className="text-rose-600">*</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                        JPG, JPEG, or PNG under 1 MB (min 150×150px). Plain white background recommended, face centered with both ears visible. Stored in isolated private storage.
                      </p>
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <input
                          ref={passportInputRef}
                          id="neco-passport-input"
                          type="file"
                          accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                          onChange={(e) => handlePassportFileSelect(e.target.files?.[0] || null)}
                          className="sr-only"
                        />
                        <label
                          htmlFor="neco-passport-input"
                          className="cursor-pointer px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors"
                        >
                          {uploadingPassport ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <>
                              <Upload className="w-3.5 h-3.5" />
                              <span>{form.passport_document_ref ? 'Replace Passport Photo' : 'Upload Passport Photo'}</span>
                            </>
                          )}
                        </label>
                        {passportMeta && (
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
                            {passportMeta.original_name} ({passportMeta.width}×{passportMeta.height}px ·{' '}
                            {Math.round(passportMeta.file_size / 1024)} KB)
                          </span>
                        )}
                        {!passportMeta && form.passport_document_ref && (
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                            Passport photo attached cleanly
                          </span>
                        )}
                      </div>
                      {(passportError || fieldErrors.passport_document_ref) && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                          {passportError || fieldErrors.passport_document_ref}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Names */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label htmlFor="neco-surname" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Surname <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="neco-surname"
                        type="text"
                        value={form.surname}
                        onChange={(e) => updateField('surname', e.target.value)}
                        placeholder="e.g., Adeyemi"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                      {fieldErrors.surname && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.surname}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-firstname" className="block font-semibold text-slate-800 dark:text-slate-200">
                        First Name <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="neco-firstname"
                        type="text"
                        value={form.first_name}
                        onChange={(e) => updateField('first_name', e.target.value)}
                        placeholder="e.g., Chinedu"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                      {fieldErrors.first_name && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.first_name}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-middlename" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Other / Middle Name
                      </label>
                      <input
                        id="neco-middlename"
                        type="text"
                        value={form.middle_name}
                        onChange={(e) => updateField('middle_name', e.target.value)}
                        placeholder="Optional"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                    </div>
                  </div>

                  {/* DOB, Gender, Disability */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label htmlFor="neco-dob" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Date of Birth <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="neco-dob"
                        type="date"
                        value={form.date_of_birth}
                        onChange={(e) => updateField('date_of_birth', e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                      {ageCheckInfo && ageCheckInfo.age !== null && ageCheckInfo.age >= 0 && (
                        <p
                          className={`text-[11px] tabular-nums ${
                            ageCheckInfo.underage
                              ? 'text-rose-600 dark:text-rose-400 font-medium'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          Age by {ageCheckInfo.refDate}: {ageCheckInfo.age} yrs{' '}
                          {ageCheckInfo.underage ? '(Min 10 yrs required)' : '(Eligible)'}
                        </p>
                      )}
                      {fieldErrors.date_of_birth && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.date_of_birth}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-gender" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Gender <span className="text-rose-600">*</span>
                      </label>
                      <select
                        id="neco-gender"
                        value={form.gender}
                        onChange={(e) => updateField('gender', e.target.value as '' | 'M' | 'F')}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        <option value="">Select gender...</option>
                        <option value="M">Male</option>
                        <option value="F">Female</option>
                      </select>
                      {fieldErrors.gender && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.gender}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-disability" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Disability / Special Needs
                      </label>
                      <select
                        id="neco-disability"
                        value={form.disability_status}
                        onChange={(e) => updateField('disability_status', e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        {DISABILITY_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {form.disability_status === 'Other' && (
                    <div className="space-y-1.5 text-xs">
                      <label htmlFor="neco-disability-custom" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Specify Special Need / Disability
                      </label>
                      <input
                        id="neco-disability-custom"
                        type="text"
                        value={form.disability_custom}
                        onChange={(e) => updateField('disability_custom', e.target.value)}
                        placeholder="Describe required exam accommodation"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                    </div>
                  )}

                  {/* Origin & Residence */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label htmlFor="neco-origin-state" className="block font-semibold text-slate-800 dark:text-slate-200">
                        State of Origin <span className="text-rose-600">*</span>
                      </label>
                      <select
                        id="neco-origin-state"
                        value={form.state_of_origin}
                        onChange={(e) => {
                          updateField('state_of_origin', e.target.value);
                          updateField('lga_of_origin', '');
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        <option value="">Select state of origin...</option>
                        {NIGERIA_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      {fieldErrors.state_of_origin && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.state_of_origin}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-origin-lga" className="block font-semibold text-slate-800 dark:text-slate-200">
                        LGA of Origin <span className="text-rose-600">*</span>
                      </label>
                      {originLgas.length > 0 ? (
                        <select
                          id="neco-origin-lga"
                          value={form.lga_of_origin}
                          onChange={(e) => updateField('lga_of_origin', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        >
                          <option value="">Select LGA of origin...</option>
                          {originLgas.map((lga) => (
                            <option key={lga} value={lga}>
                              {lga}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="neco-origin-lga"
                          type="text"
                          value={form.lga_of_origin}
                          onChange={(e) => updateField('lga_of_origin', e.target.value)}
                          placeholder="Select state first or type LGA"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        />
                      )}
                      {fieldErrors.lga_of_origin && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.lga_of_origin}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-res-state" className="block font-semibold text-slate-800 dark:text-slate-200">
                        State of Residence <span className="text-rose-600">*</span>
                      </label>
                      <select
                        id="neco-res-state"
                        value={form.residence_state}
                        onChange={(e) => {
                          updateField('residence_state', e.target.value);
                          updateField('residence_lga', '');
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        <option value="">Select state of residence...</option>
                        {NIGERIA_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      {fieldErrors.residence_state && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.residence_state}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-res-lga" className="block font-semibold text-slate-800 dark:text-slate-200">
                        LGA of Residence <span className="text-rose-600">*</span>
                      </label>
                      {residenceLgas.length > 0 ? (
                        <select
                          id="neco-res-lga"
                          value={form.residence_lga}
                          onChange={(e) => updateField('residence_lga', e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        >
                          <option value="">Select LGA of residence...</option>
                          {residenceLgas.map((lga) => (
                            <option key={lga} value={lga}>
                              {lga}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="neco-res-lga"
                          type="text"
                          value={form.residence_lga}
                          onChange={(e) => updateField('residence_lga', e.target.value)}
                          placeholder="Select state first or type LGA"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                        />
                      )}
                      {fieldErrors.residence_lga && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.residence_lga}</p>
                      )}
                    </div>
                  </div>

                  {/* Optional NIN, Primary School & Address */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <label htmlFor="neco-nin" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Candidate NIN (Optional 11 Digits)
                      </label>
                      <input
                        id="neco-nin"
                        type="text"
                        inputMode="numeric"
                        maxLength={11}
                        value={form.nin}
                        onChange={(e) => updateField('nin', e.target.value.replace(/\D/g, '').slice(0, 11))}
                        placeholder={existingNinMasked ? `Saved: ${existingNinMasked} (enter to replace)` : '11-digit NIN if available'}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                      {fieldErrors.nin && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.nin}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-primary-school" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Current Primary School (Optional)
                      </label>
                      <input
                        id="neco-primary-school"
                        type="text"
                        value={form.primary_school_name}
                        onChange={(e) => updateField('primary_school_name', e.target.value)}
                        placeholder="Primary 6 school name"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION C: PARENT / GUARDIAN */}
              {activeSection === 'C' && (
                <div className="space-y-5">
                  <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Section C: Parent / Guardian Details
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Provide the parent or guardian contact details used for official NECO correspondence and admission notifications.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="sm:col-span-2 space-y-1.5">
                      <label htmlFor="neco-guardian-name" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Parent / Guardian Full Name <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="neco-guardian-name"
                        type="text"
                        value={form.guardian_name}
                        onChange={(e) => updateField('guardian_name', e.target.value)}
                        placeholder="Full legal name of parent or guardian"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                      {fieldErrors.guardian_name && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.guardian_name}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-guardian-phone" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Guardian Phone Number <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="neco-guardian-phone"
                        type="tel"
                        value={form.guardian_phone}
                        onChange={(e) => updateField('guardian_phone', e.target.value)}
                        placeholder="e.g., 08031234567"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                      {fieldErrors.guardian_phone && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.guardian_phone}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="neco-guardian-email" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Guardian Email Address <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="neco-guardian-email"
                        type="email"
                        value={form.guardian_email}
                        onChange={(e) => updateField('guardian_email', e.target.value)}
                        placeholder="guardian@example.com"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                      {fieldErrors.guardian_email && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.guardian_email}</p>
                      )}
                    </div>

                    <div className="sm:col-span-2 space-y-1.5">
                      <label htmlFor="neco-contact-address" className="block font-semibold text-slate-800 dark:text-slate-200">
                        Residential / Contact Address (Optional)
                      </label>
                      <input
                        id="neco-contact-address"
                        type="text"
                        value={form.contact_address}
                        onChange={(e) => updateField('contact_address', e.target.value)}
                        placeholder="Street address, area, town"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION D: 6 SCHOOL PREFERENCES (1 PER GEOPOLITICAL ZONE) */}
              {activeSection === 'D' && (
                <div className="space-y-5">
                  <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Section D: 6 Federal Unity College Choices
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Select exactly 6 school preferences — strictly 1 Unity College from each of Nigeria&apos;s 6 geopolitical zones.
                    </p>
                  </div>

                  {fieldErrors.school_choices && (
                    <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
                      {fieldErrors.school_choices}
                    </div>
                  )}

                  <div className="space-y-4">
                    {form.school_choices.map((ch, idx) => {
                      const zoneMeta = NECO_GEOPOLITICAL_ZONES.find((z) => z.code === ch.geopolitical_zone);
                      const collegesInZone = (config?.unity_colleges || []).filter(
                        (c) => c.geopolitical_zone === ch.geopolitical_zone && Boolean(c.is_active)
                      );
                      const statesWithColleges = Array.from(
                        new Set(collegesInZone.map((c) => normalizeNigeriaState(c.state)).filter(Boolean))
                      ).sort();
                      const zoneStates =
                        statesWithColleges.length > 0 ? statesWithColleges : getStatesForZone(ch.geopolitical_zone);
                      const collegesInSelectedState = collegesInZone.filter(
                        (c) => !ch.state || normalizeNigeriaState(c.state).toLowerCase() === ch.state.toLowerCase()
                      );

                      return (
                        <div
                          key={`${ch.geopolitical_zone}-${idx}`}
                          className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                              Choice {idx + 1} · {zoneMeta?.shortLabel || ch.geopolitical_zone}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              1 School per Zone
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1">
                              <label
                                htmlFor={`neco-zone-${idx}`}
                                className="block font-medium text-slate-700 dark:text-slate-300"
                              >
                                Geopolitical Zone
                              </label>
                              <select
                                id={`neco-zone-${idx}`}
                                value={ch.geopolitical_zone}
                                onChange={(e) =>
                                  updateSchoolChoice(idx, {
                                    geopolitical_zone: e.target.value as NecoGeopoliticalZone,
                                  })
                                }
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                              >
                                {NECO_GEOPOLITICAL_ZONES.map((z) => (
                                  <option key={z.code} value={z.code}>
                                    {z.shortLabel}
                                  </option>
                                ))}
                              </select>
                              {fieldErrors[`school_choices.${idx}.geopolitical_zone`] && (
                                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                                  {fieldErrors[`school_choices.${idx}.geopolitical_zone`]}
                                </p>
                              )}
                            </div>

                            <div className="space-y-1">
                              <label
                                htmlFor={`neco-choice-state-${idx}`}
                                className="block font-medium text-slate-700 dark:text-slate-300"
                              >
                                State <span className="text-rose-600">*</span>
                              </label>
                              <select
                                id={`neco-choice-state-${idx}`}
                                value={ch.state}
                                onChange={(e) => updateSchoolChoice(idx, { state: e.target.value })}
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                              >
                                <option value="">Select state...</option>
                                {zoneStates.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                              {fieldErrors[`school_choices.${idx}.state`] && (
                                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                                  {fieldErrors[`school_choices.${idx}.state`]}
                                </p>
                              )}
                            </div>

                            <div className="space-y-1">
                              <label
                                htmlFor={`neco-choice-college-${idx}`}
                                className="block font-medium text-slate-700 dark:text-slate-300"
                              >
                                Federal Unity College <span className="text-rose-600">*</span>
                              </label>
                              <select
                                id={`neco-choice-college-${idx}`}
                                value={ch.college_id}
                                onChange={(e) => {
                                  const cid = e.target.value;
                                  const match = collegesById.get(cid);
                                  updateSchoolChoice(idx, {
                                    college_id: cid,
                                    ...(match && !ch.state ? { state: normalizeNigeriaState(match.state) } : {}),
                                  });
                                }}
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                              >
                                <option value="">
                                  {collegesInSelectedState.length > 0
                                    ? 'Select Unity College...'
                                    : ch.state
                                    ? `No schools in ${ch.state}`
                                    : 'Select state first...'}
                                </option>
                                {collegesInSelectedState.map((col) => (
                                  <option key={col.id} value={col.id}>
                                    {col.name} ({col.college_code})
                                  </option>
                                ))}
                              </select>
                              {fieldErrors[`school_choices.${idx}.college_id`] && (
                                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                                  {fieldErrors[`school_choices.${idx}.college_id`]}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* SECTION E: REVIEW, DISCLOSURES & DECLARATION */}
              {activeSection === 'E' && (
                <div className="space-y-5">
                  <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Section E: Review &amp; Confirm Registration
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Review all entered candidate information carefully, confirm accuracy, and save your unpaid application.
                    </p>
                  </div>

                  {/* Section A Review */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">Section A · Exam &amp; Centre</span>
                      <button
                        type="button"
                        onClick={() => setActiveSection('A')}
                        className="text-blue-700 dark:text-blue-400 font-semibold hover:underline"
                      >
                        Edit Section A
                      </button>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      Session:{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {selectedSession?.title || 'Not selected'}
                      </strong>{' '}
                      · Location:{' '}
                      <span className="text-slate-900 dark:text-white">
                        {[form.exam_neighbourhood, form.exam_state, form.exam_country].filter(Boolean).join(', ')}
                      </span>
                    </p>
                    <p className="text-slate-600 dark:text-slate-400">
                      Centre:{' '}
                      <span className="text-slate-900 dark:text-white">
                        {selectedCentre ? `${selectedCentre.centre_name} (${selectedCentre.centre_code})` : 'Not selected'}
                      </span>
                    </p>
                  </div>

                  {/* Section B Review */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">Section B · Candidate &amp; Passport</span>
                      <button
                        type="button"
                        onClick={() => setActiveSection('B')}
                        className="text-blue-700 dark:text-blue-400 font-semibold hover:underline"
                      >
                        Edit Section B
                      </button>
                    </div>
                    <div className="flex items-center gap-4">
                      {passportPreviewUrl && (
                        <img
                          src={passportPreviewUrl}
                          alt="Candidate passport preview"
                          referrerPolicy="no-referrer"
                          className="w-16 h-20 object-cover rounded-lg border border-slate-200 dark:border-slate-700 bg-white shrink-0"
                        />
                      )}
                      <div className="space-y-1 text-slate-600 dark:text-slate-400">
                        <p>
                          Name:{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {[form.surname, form.first_name, form.middle_name].filter(Boolean).join(' ') || 'Not entered'}
                          </strong>
                        </p>
                        <p>
                          DOB: <span className="font-mono text-slate-900 dark:text-white">{form.date_of_birth || 'N/A'}</span> · Gender:{' '}
                          <span className="text-slate-900 dark:text-white">{form.gender || 'N/A'}</span> · Special Need:{' '}
                          <span className="text-slate-900 dark:text-white">{resolvedDisability}</span>
                        </p>
                        <p>
                          Origin:{' '}
                          <span className="text-slate-900 dark:text-white">
                            {form.lga_of_origin}, {form.state_of_origin}
                          </span>{' '}
                          · Residence:{' '}
                          <span className="text-slate-900 dark:text-white">
                            {form.residence_lga}, {form.residence_state}
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Section C Review */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">Section C · Parent / Guardian</span>
                      <button
                        type="button"
                        onClick={() => setActiveSection('C')}
                        className="text-blue-700 dark:text-blue-400 font-semibold hover:underline"
                      >
                        Edit Section C
                      </button>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      {form.guardian_name || 'Not entered'} ·{' '}
                      <span className="font-mono text-slate-900 dark:text-white">{form.guardian_phone || 'No phone'}</span> ·{' '}
                      <span className="text-slate-900 dark:text-white">{form.guardian_email || 'No email'}</span>
                    </p>
                  </div>

                  {/* Section D Review */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">Section D · 6 School Preferences</span>
                      <button
                        type="button"
                        onClick={() => setActiveSection('D')}
                        className="text-blue-700 dark:text-blue-400 font-semibold hover:underline"
                      >
                        Edit Section D
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {form.school_choices.map((ch, idx) => {
                        const col = ch.college_id ? collegesById.get(ch.college_id) : null;
                        return (
                          <div key={`${ch.geopolitical_zone}-${idx}`} className="text-slate-600 dark:text-slate-400">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {idx + 1}. {ch.geopolitical_zone}:
                            </span>{' '}
                            {col ? (
                              `${col.name} (${ch.state})`
                            ) : (
                              <span className="text-rose-600">Unselected</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Configurable Fee & Manual Processing Notice */}
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white block">
                          Configured Individual Registration Price
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          No wallet deduction occurs now — confirmed records remain unpaid until checkout.
                        </span>
                      </div>
                      <span className="text-lg font-extrabold font-mono text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                        {formatNaira(displayedPrice)}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      <strong>Manual Fulfilment Notice:</strong>{' '}
                      {config?.disclosures?.manual_notice ||
                        'HAMBAK TECH & SERVICES processes all NECO NCEE candidate registrations manually through the official NECO registration portal.'}
                    </p>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      <strong>24-Hour Processing Target Disclaimer:</strong>{' '}
                      {config?.disclosures?.timeline_notice ||
                        'Target processing time is within 24 hours after verification and payment confirmation, depending on candidate/passport verification and official NECO portal availability.'}
                    </p>
                  </div>

                  {/* Declaration Checkbox */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="neco-declaration"
                      className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors text-xs"
                    >
                      <input
                        id="neco-declaration"
                        type="checkbox"
                        checked={form.declaration_accepted}
                        onChange={(e) => updateField('declaration_accepted', e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                      />
                      <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        I confirm that all candidate biodata, passport photograph, parent/guardian contact details, and 6 Federal Unity College choices above are accurate, and I understand HAMBAK TECH &amp; SERVICES processes registrations manually via the official NECO portal.
                      </span>
                    </label>
                    {fieldErrors.declaration_accepted && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.declaration_accepted}</p>
                    )}
                  </div>
                </div>
              )}

              {/* Footer Controls */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {activeSection !== 'A' && (
                    <button
                      type="button"
                      onClick={() => {
                        const order: SectionKey[] = ['A', 'B', 'C', 'D', 'E'];
                        const idx = order.indexOf(activeSection);
                        if (idx > 0) setActiveSection(order[idx - 1]);
                      }}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Previous</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={savingDraft || submitting}
                    onClick={handleSaveDraft}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors"
                  >
                    {savingDraft ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Save Draft &amp; Continue Later</span>
                  </button>
                </div>

                <div>
                  {activeSection === 'E' ? (
                    <button
                      type="button"
                      disabled={submitting || savingDraft || activeSessions.length === 0}
                      onClick={handleConfirmSubmit}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Confirming...</span>
                        </>
                      ) : (
                        <>
                          <FileCheck className="w-4 h-4" />
                          <span>Confirm &amp; Save Application</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleNextSection}
                      className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <span>Continue</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right Summary Sidebar */}
            <aside className="lg:col-span-4 space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
                <div className="pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="font-bold text-slate-900 dark:text-white">Registration Summary</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {draftRef || 'Unsaved Draft'}
                  </span>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Service Price</span>
                    <span className="text-lg font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                      {formatNaira(displayedPrice)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Payment Mode</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Saved Unpaid (Checkout Later)
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Processing Target</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Within 24 Hours Target</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">School Preferences</span>
                    <span className="font-semibold font-mono text-slate-900 dark:text-white tabular-nums">
                      {completedZonesCount} / 6 Zones
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
                    <span>
                      Processed manually by HAMBAK staff directly on the official NECO portal. Passport images are kept in encrypted private storage.
                    </span>
                  </div>
                  <div className="flex items-start gap-2">
                    <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      24-hour target turnaround starts after verification and payment confirmation, subject to official NECO portal uptime.
                    </span>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}
      <NecoPaymentCheckoutModal
        isOpen={checkoutState.open}
        onClose={() => setCheckoutState({ open: false, mode: 'individual' })}
        mode={checkoutState.mode}
        targetId={checkoutState.targetId}
        targetLabel={checkoutState.targetLabel}
        paymentReference={checkoutState.paymentReference}
        onPaymentSuccess={(receipt) => {
          setBannerSuccess(`Payment ${receipt.payment_reference} confirmed! Application queued for HAMBAK manual processing.`);
          if (confirmedApp && confirmedApp.id === checkoutState.targetId) {
            setConfirmedApp({
              ...confirmedApp,
              payment_status: 'paid',
              payment_reference: receipt.payment_reference,
              application_status: 'pending',
            });
          }
          loadApplications();
        }}
      />
    </div>
  );
}
