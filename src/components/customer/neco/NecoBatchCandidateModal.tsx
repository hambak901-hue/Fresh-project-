/**
 * @file NecoBatchCandidateModal.tsx
 * Phase 3 — Add or Inline-Edit an independent candidate inside a School Bulk draft batch.
 * Validates full NECO NCEE fields: Biodata, DOB, optional 11-digit NIN, State/LGA,
 * Primary School, Exam Centre, and 6 distinct geopolitical-zone Unity College choices.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../../lib/api';
import {
  NECO_GEOPOLITICAL_ZONES,
  NIGERIA_STATES,
  getLgasForState,
  normalizeNigeriaState,
} from '../../../data/nigeriaGeoData';
import type {
  NecoBatchCandidateItem,
  NecoBatchKpi,
  NecoBatchSummary,
  NecoExamCentreItem,
  NecoGeopoliticalZone,
  NecoSchoolChoiceInput,
  NecoSchoolProfile,
  NecoUnityCollegeItem,
} from '../../../types';
import { AlertCircle, CheckCircle2, Loader2, Save, X } from 'lucide-react';

interface NecoBatchCandidateModalProps {
  open: boolean;
  batchId: string;
  sessionId: string;
  schoolProfile: NecoSchoolProfile | null;
  examCentres: NecoExamCentreItem[];
  unityColleges: NecoUnityCollegeItem[];
  editingCandidate: NecoBatchCandidateItem | null;
  onClose: () => void;
  onSaved: (payload: { batch?: NecoBatchSummary; kpi?: NecoBatchKpi; message: string }) => void;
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

function buildInitialChoices(
  cand: NecoBatchCandidateItem | null,
  unityColleges: NecoUnityCollegeItem[]
): NecoSchoolChoiceInput[] {
  const collegeById = new Map(unityColleges.map((c) => [c.id, c]));
  const zoneColMap: Record<NecoGeopoliticalZone, string | null | undefined> = {
    NC: cand?.choice_nc_college_id,
    NE: cand?.choice_ne_college_id,
    NW: cand?.choice_nw_college_id,
    SE: cand?.choice_se_college_id,
    SS: cand?.choice_ss_college_id,
    SW: cand?.choice_sw_college_id,
  };
  return NECO_GEOPOLITICAL_ZONES.map((z) => {
    const cid = zoneColMap[z.code] || '';
    const found = cid ? collegeById.get(cid) : undefined;
    return {
      geopolitical_zone: z.code,
      state: found?.state || '',
      college_id: cid,
    };
  });
}

export function NecoBatchCandidateModal({
  open,
  batchId,
  sessionId,
  schoolProfile,
  examCentres,
  unityColleges,
  editingCandidate,
  onClose,
  onSaved,
}: NecoBatchCandidateModalProps) {
  const [serialNo, setSerialNo] = useState('');
  const [surname, setSurname] = useState('');
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [gender, setGender] = useState<'' | 'M' | 'F'>('M');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [nin, setNin] = useState('');
  const [disabilityStatus, setDisabilityStatus] = useState('None');

  const [stateOfOrigin, setStateOfOrigin] = useState('');
  const [lgaOfOrigin, setLgaOfOrigin] = useState('');
  const [residenceState, setResidenceState] = useState('');
  const [residenceLga, setResidenceLga] = useState('');
  const [primarySchoolName, setPrimarySchoolName] = useState('');
  const [contactAddress, setContactAddress] = useState('');

  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');

  const [examCountry, setExamCountry] = useState('Nigeria');
  const [examState, setExamState] = useState('');
  const [examLga, setExamLga] = useState('');
  const [examNeighbourhood, setExamNeighbourhood] = useState('');
  const [examCentreId, setExamCentreId] = useState('');
  const [passportFilename, setPassportFilename] = useState('');
  const [schoolChoices, setSchoolChoices] = useState<NecoSchoolChoiceInput[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setFieldErrors({});
    if (editingCandidate) {
      setSerialNo(editingCandidate.serial_no || '');
      setSurname(editingCandidate.surname || '');
      setFirstName(editingCandidate.first_name || '');
      setMiddleName(editingCandidate.middle_name || '');
      setGender((editingCandidate.gender as 'M' | 'F') || 'M');
      setDateOfBirth(editingCandidate.date_of_birth || '');
      setNin('');
      setDisabilityStatus(editingCandidate.disability_status || 'None');
      setStateOfOrigin(normalizeNigeriaState(editingCandidate.state_of_origin || '') || editingCandidate.state_of_origin || '');
      setLgaOfOrigin(editingCandidate.lga_of_origin || '');
      setResidenceState(normalizeNigeriaState(editingCandidate.residence_state || '') || editingCandidate.residence_state || '');
      setResidenceLga(editingCandidate.residence_lga || '');
      setPrimarySchoolName(editingCandidate.primary_school_name || schoolProfile?.school_name || '');
      setContactAddress(editingCandidate.contact_address || schoolProfile?.address || '');
      setGuardianName(editingCandidate.guardian_name || '');
      setGuardianPhone(editingCandidate.guardian_phone || '');
      setGuardianEmail(editingCandidate.guardian_email || '');
      setExamCountry(editingCandidate.exam_country || 'Nigeria');
      setExamState(normalizeNigeriaState(editingCandidate.exam_state || '') || editingCandidate.exam_state || '');
      setExamLga(editingCandidate.exam_lga || '');
      setExamNeighbourhood(editingCandidate.exam_neighbourhood || '');
      setExamCentreId(editingCandidate.exam_centre_id || '');
      setPassportFilename(editingCandidate.passport_filename || '');
      setSchoolChoices(buildInitialChoices(editingCandidate, unityColleges));

      if (Array.isArray(editingCandidate.validation_errors)) {
        const mapped: Record<string, string> = {};
        editingCandidate.validation_errors.forEach((item) => {
          if (typeof item === 'object' && item?.field && item?.message) {
            mapped[item.field] = item.message;
          }
        });
        setFieldErrors(mapped);
      }
    } else {
      const defState = normalizeNigeriaState(schoolProfile?.state || '') || schoolProfile?.state || '';
      const defLga = schoolProfile?.lga || '';
      setSerialNo('');
      setSurname('');
      setFirstName('');
      setMiddleName('');
      setGender('M');
      setDateOfBirth('');
      setNin('');
      setDisabilityStatus('None');
      setStateOfOrigin(defState);
      setLgaOfOrigin(defLga);
      setResidenceState(defState);
      setResidenceLga(defLga);
      setPrimarySchoolName(schoolProfile?.school_name || '');
      setContactAddress(schoolProfile?.address || '');
      setGuardianName('');
      setGuardianPhone('');
      setGuardianEmail('');
      setExamCountry(schoolProfile?.country || 'Nigeria');
      setExamState(defState);
      setExamLga(defLga);
      setExamNeighbourhood('');
      setExamCentreId('');
      setPassportFilename('');
      setSchoolChoices(buildInitialChoices(null, unityColleges));
    }
  }, [open, editingCandidate, schoolProfile, unityColleges]);

  const originLgas = useMemo(() => getLgasForState(stateOfOrigin), [stateOfOrigin]);
  const resLgas = useMemo(() => getLgasForState(residenceState), [residenceState]);
  const examLgas = useMemo(() => getLgasForState(examState), [examState]);

  const sessionCentres = useMemo(() => {
    return examCentres.filter((c) => {
      if (c.session_id && sessionId && c.session_id !== sessionId) return false;
      if (!c.is_active || c.portal_status === 'full_locked' || c.portal_status === 'inactive') return false;
      if (examState && normalizeNigeriaState(c.state) !== normalizeNigeriaState(examState)) return false;
      return true;
    });
  }, [examCentres, sessionId, examState]);

  if (!open) return null;

  const updateZoneChoice = (zone: NecoGeopoliticalZone, collegeId: string) => {
    const found = unityColleges.find((c) => c.id === collegeId);
    setSchoolChoices((prev) =>
      prev.map((ch) =>
        ch.geopolitical_zone === zone
          ? {
              geopolitical_zone: zone,
              state: found?.state || '',
              college_id: collegeId,
            }
          : ch
      )
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFieldErrors({});
    setSubmitting(true);

    const payload: Record<string, any> = {
      serial_no: serialNo.trim() || undefined,
      surname: surname.trim(),
      first_name: firstName.trim(),
      middle_name: middleName.trim(),
      gender,
      date_of_birth: dateOfBirth.trim(),
      disability_status: disabilityStatus.trim() || 'None',
      state_of_origin: stateOfOrigin.trim(),
      lga_of_origin: lgaOfOrigin.trim(),
      residence_state: residenceState.trim() || stateOfOrigin.trim(),
      residence_lga: residenceLga.trim() || lgaOfOrigin.trim(),
      primary_school_name: primarySchoolName.trim(),
      contact_address: contactAddress.trim(),
      guardian_name: guardianName.trim(),
      guardian_phone: guardianPhone.trim(),
      guardian_email: guardianEmail.trim(),
      exam_country: examCountry.trim() || 'Nigeria',
      exam_state: examState.trim(),
      exam_lga: examLga.trim(),
      exam_neighbourhood: examNeighbourhood.trim(),
      exam_centre_id: examCentreId.trim(),
      passport_filename: passportFilename.trim() || undefined,
      school_choices: schoolChoices.filter((c) => c.college_id),
    };
    if (nin.trim() !== '') {
      payload.nin = nin.trim();
    }

    try {
      if (editingCandidate) {
        const res = await api.updateNecoBatchCandidate(batchId, editingCandidate.id, {
          ...payload,
          reject_on_error: true,
        });
        onSaved({
          batch: res.batch,
          kpi: res.kpi,
          message: res.message || 'Candidate updated and re-validated.',
        });
        onClose();
      } else {
        const res = await api.addNecoBatchCandidates(batchId, {
          strict_validation: true,
          candidates: [payload],
        });
        onSaved({
          batch: res.batch,
          kpi: res.kpi,
          message: res.message || 'Candidate added to draft batch.',
        });
        onClose();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to save candidate record.');
      const errs = err?.payload?.errors;
      if (errs && typeof errs === 'object' && !Array.isArray(errs)) {
        setFieldErrors(errs);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const renderErr = (key: string) =>
    fieldErrors[key] ? (
      <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">{fieldErrors[key]}</p>
    ) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl my-auto max-h-[92vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {editingCandidate
                ? `Edit Candidate · ${editingCandidate.application_reference}`
                : 'Add Candidate to School Bulk Draft'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All changes are validated against active session age cutoffs, centres, and 6-zone Unity College choices.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close candidate modal"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {editingCandidate &&
            Array.isArray(editingCandidate.validation_errors) &&
            editingCandidate.validation_errors.length > 0 && (
              <div className="rounded-lg border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <div className="font-semibold">Current Validation Issues to Resolve:</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {editingCandidate.validation_errors.map((ve, idx) => (
                    <li key={idx}>
                      {typeof ve === 'string' ? ve : `${ve.field}: ${ve.message}`}
                    </li>
                  ))}
                </ul>
              </div>
            )}

          {/* Section 1: Biodata & NIN */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800 pb-1.5">
              1. Candidate Biodata &amp; Identification
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  School Serial No (Optional)
                </label>
                <input
                  type="text"
                  value={serialNo}
                  onChange={(e) => setSerialNo(e.target.value)}
                  placeholder="e.g. 001"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Surname <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={surname}
                  onChange={(e) => setSurname(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                {renderErr('surname')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  First Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                {renderErr('first_name')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Middle Name
                </label>
                <input
                  type="text"
                  value={middleName}
                  onChange={(e) => setMiddleName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Gender <span className="text-rose-500">*</span>
                </label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as 'M' | 'F')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="M">Male (M)</option>
                  <option value="F">Female (F)</option>
                </select>
                {renderErr('gender')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Date of Birth <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
                {renderErr('date_of_birth')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  NIN (11 Digits, Encrypted)
                </label>
                <input
                  type="text"
                  maxLength={11}
                  inputMode="numeric"
                  value={nin}
                  onChange={(e) => setNin(e.target.value.replace(/\D/g, '').slice(0, 11))}
                  placeholder={editingCandidate?.nin_masked ? `Saved: ${editingCandidate.nin_masked}` : 'Optional 11-digit NIN'}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
                {renderErr('nin')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Disability / Special Needs
                </label>
                <select
                  value={disabilityStatus}
                  onChange={(e) => setDisabilityStatus(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {DISABILITY_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  State of Origin <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={stateOfOrigin}
                  onChange={(e) => {
                    setStateOfOrigin(e.target.value);
                    setLgaOfOrigin('');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select state</option>
                  {NIGERIA_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                {renderErr('state_of_origin')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  LGA of Origin <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={lgaOfOrigin}
                  onChange={(e) => setLgaOfOrigin(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select LGA</option>
                  {originLgas.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
                {renderErr('lga_of_origin')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Residence State
                </label>
                <select
                  value={residenceState}
                  onChange={(e) => {
                    setResidenceState(e.target.value);
                    setResidenceLga('');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select state</option>
                  {NIGERIA_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Residence LGA
                </label>
                <select
                  value={residenceLga}
                  onChange={(e) => setResidenceLga(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select LGA</option>
                  {resLgas.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Primary School Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={primarySchoolName}
                  onChange={(e) => setPrimarySchoolName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                {renderErr('primary_school_name')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Passport Match Filename (Optional)
                </label>
                <input
                  type="text"
                  value={passportFilename}
                  onChange={(e) => setPassportFilename(e.target.value)}
                  placeholder="e.g. 001_adebayo.jpg"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Contact Address
                </label>
                <input
                  type="text"
                  value={contactAddress}
                  onChange={(e) => setContactAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Parent / Guardian & Exam Centre */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800 pb-1.5">
              2. Parent / Guardian &amp; Examination Centre
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Guardian Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={guardianName}
                  onChange={(e) => setGuardianName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                {renderErr('guardian_name')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Guardian Phone <span className="text-rose-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  value={guardianPhone}
                  onChange={(e) => setGuardianPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
                {renderErr('guardian_phone')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Guardian Email
                </label>
                <input
                  type="email"
                  value={guardianEmail}
                  onChange={(e) => setGuardianEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                {renderErr('guardian_email')}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Exam State <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={examState}
                  onChange={(e) => {
                    setExamState(e.target.value);
                    setExamLga('');
                    setExamCentreId('');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select state</option>
                  {NIGERIA_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                {renderErr('exam_state')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Exam LGA
                </label>
                <select
                  value={examLga}
                  onChange={(e) => setExamLga(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select LGA</option>
                  {examLgas.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Exam Centre <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={examCentreId}
                  onChange={(e) => setExamCentreId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Select centre</option>
                  {sessionCentres.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.centre_code} · {c.centre_name}
                    </option>
                  ))}
                </select>
                {renderErr('exam_centre_id')}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Neighbourhood
                </label>
                <input
                  type="text"
                  value={examNeighbourhood}
                  onChange={(e) => setExamNeighbourhood(e.target.value)}
                  placeholder="Optional neighbourhood"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Section 3: 6 Unity College Choices (1 per zone) */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800 pb-1.5">
              3. Six Federal Unity College Choices (1 Per Geopolitical Zone)
            </h3>
            {renderErr('school_choices')}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {NECO_GEOPOLITICAL_ZONES.map((zone) => {
                const current = schoolChoices.find((c) => c.geopolitical_zone === zone.code);
                const zoneColleges = unityColleges.filter(
                  (col) => col.geopolitical_zone === zone.code && col.is_active
                );
                return (
                  <div
                    key={zone.code}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5 space-y-1.5"
                  >
                    <label className="block text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      {zone.shortLabel} <span className="text-rose-500">*</span>
                    </label>
                    <select
                      required
                      value={current?.college_id || ''}
                      onChange={(e) => updateZoneChoice(zone.code, e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="">Select {zone.code} College</option>
                      {zoneColleges.map((col) => (
                        <option key={col.id} value={col.id}>
                          {col.college_code ? `${col.college_code} · ` : ''}
                          {col.name} ({col.state})
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : editingCandidate ? (
                <Save className="w-3.5 h-3.5" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>{editingCandidate ? 'Save & Re-Validate' : 'Add Candidate to Draft'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
