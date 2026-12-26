/**
 * @file StudentLmsWorkspace.tsx
 * Complete Student Learning Management System (HTDA LMS) workspace for enrolled Academy students.
 * Handles multi-course selection, curriculum & lesson progress, protected material downloads,
 * timetable & attendance, double-booking-safe practical lab reservations, timed MCQ quizzes & assignment uploads,
 * 3-rail tuition payments (Wallet PIN, Paystack, Bank Transfer proof) with PDF receipts,
 * graduation eligibility tracking, certificates PDF download, and Academy announcements.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Laptop,
  Lock,
  Megaphone,
  MessageCircle,
  Play,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Timer,
  Upload,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../../../lib/api';
import { navHistory } from '../../../lib/navigationHistory';
import { useAuth } from '../../../context/AuthContext';
import {
  AcademyAnnouncement,
  AcademyAssessment,
  AcademyAssessmentQuestion,
  AcademyAttendanceRecord,
  AcademyCertificate,
  AcademyCohort,
  AcademyEligibilityStatus,
  AcademyInstructor,
  AcademyLab,
  AcademyLesson,
  AcademyModule,
  AcademyPayment,
  AcademyPracticalBooking,
  AcademyStudent,
  AcademySubmission,
  AcademyTimetableSession,
  AcademyTuitionInvoice,
  AcademyWorkstation,
} from '../../../types';

interface StudentLmsWorkspaceProps {
  onOpenIdCard: (student: AcademyStudent) => void;
  onRefreshWallet?: () => Promise<void> | void;
  initialStudentId?: string;
}

type LmsTab = 'overview' | 'lessons' | 'schedule' | 'labs' | 'assessments' | 'tuition' | 'certificates';

interface AssessmentWithSub extends AcademyAssessment {
  questions?: AcademyAssessmentQuestion[];
  submission?: (AcademySubmission & {
    attachment_download_url?: string | null;
    answers?: Record<string, string>;
  }) | null;
}

interface LessonWithUrl extends AcademyLesson {
  has_resource?: boolean;
  resource_download_url?: string | null;
}

interface PaymentWithUrls extends AcademyPayment {
  has_proof?: boolean;
  receipt_download_url?: string | null;
  proof_download_url?: string | null;
}

interface CertWithUrl extends AcademyCertificate {
  pdf_download_url?: string;
}

const LAB_SLOTS = ['09:00 - 11:00', '11:30 - 13:30', '14:00 - 16:00'];

function formatNaira(amount: number | null | undefined): string {
  return `₦${Number(amount || 0).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function getStatusTextTone(status: string): string {
  const s = String(status || '').toLowerCase();
  if (['completed', 'confirmed', 'paid', 'graded', 'present', 'active'].includes(s)) {
    return 'text-emerald-700 dark:text-emerald-400';
  }
  if (['partially_paid', 'in_progress', 'late', 'checked_in', 'submitted', 'pending'].includes(s)) {
    return 'text-amber-700 dark:text-amber-400';
  }
  if (['rejected', 'revoked', 'absent', 'no_show', 'cancelled', 'unpaid'].includes(s)) {
    return 'text-rose-700 dark:text-rose-400';
  }
  return 'text-blue-700 dark:text-blue-400';
}

export const StudentLmsWorkspace: React.FC<StudentLmsWorkspaceProps> = ({
  onOpenIdCard,
  onRefreshWallet,
  initialStudentId,
}) => {
  const { pinPolicy } = useAuth();
  const pinLength = pinPolicy?.pin_length || 4;
  const [selectedStudentRecordId, setSelectedStudentRecordId] = useState<string>(initialStudentId || '');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [activeTab, setActiveTab] = useState<LmsTab>('overview');

  // Workspace data
  const [students, setStudents] = useState<AcademyStudent[]>([]);
  const [activeStudent, setActiveStudent] = useState<
    | (AcademyStudent & {
        cohort?: AcademyCohort | null;
        instructor?: AcademyInstructor | null;
        instructor_whatsapp_url?: string | null;
        lesson_completion_percent?: number;
        lessons_completed?: number;
        lessons_total?: number;
      })
    | null
  >(null);
  const [eligibility, setEligibility] = useState<AcademyEligibilityStatus | null>(null);
  const [modules, setModules] = useState<AcademyModule[]>([]);
  const [lessons, setLessons] = useState<LessonWithUrl[]>([]);
  const [timetable, setTimetable] = useState<AcademyTimetableSession[]>([]);
  const [attendance, setAttendance] = useState<AcademyAttendanceRecord[]>([]);
  const [labs, setLabs] = useState<AcademyLab[]>([]);
  const [workstations, setWorkstations] = useState<AcademyWorkstation[]>([]);
  const [bookings, setBookings] = useState<AcademyPracticalBooking[]>([]);
  const [assessments, setAssessments] = useState<AssessmentWithSub[]>([]);
  const [invoice, setInvoice] = useState<AcademyTuitionInvoice | null>(null);
  const [payments, setPayments] = useState<PaymentWithUrls[]>([]);
  const [certificates, setCertificates] = useState<CertWithUrl[]>([]);
  const [announcements, setAnnouncements] = useState<AcademyAnnouncement[]>([]);
  const [academyWhatsappUrl, setAcademyWhatsappUrl] = useState<string | null>(null);
  const [bankDetails, setBankDetails] = useState<{ bank_name?: string; account_name?: string; account_number?: string }>({});

  // Curriculum interaction
  const [expandedModuleId, setExpandedModuleId] = useState<string | null>(null);
  const [selectedLesson, setSelectedLesson] = useState<LessonWithUrl | null>(null);
  const [updatingLessonId, setUpdatingLessonId] = useState<string | null>(null);

  // Practical booking state
  const [bookingLabId, setBookingLabId] = useState('');
  const [bookingWorkstationId, setBookingWorkstationId] = useState('');
  const [bookingDate, setBookingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bookingSlot, setBookingSlot] = useState(LAB_SLOTS[0]);
  const [bookingPurpose, setBookingPurpose] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);

  // Assessment runner state
  const [activeAssessment, setActiveAssessment] = useState<AssessmentWithSub | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [textResponse, setTextResponse] = useState('');
  const [uploadAttachment, setUploadAttachment] = useState<{ stored_name: string; original_name: string } | null>(null);
  const [uploadingAssignFile, setUploadingAssignFile] = useState(false);
  const [submittingAssessment, setSubmittingAssessment] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  // Tuition payment state
  const [paymentRail, setPaymentRail] = useState<'wallet' | 'paystack' | 'bank_transfer'>('wallet');
  const [payAmount, setPayAmount] = useState('');
  const [walletPin, setWalletPin] = useState('');
  const [payerName, setPayerName] = useState('');
  const [bankReference, setBankReference] = useState('');
  const [bankNotes, setBankNotes] = useState('');
  const [proofFile, setProofFile] = useState<{ stored_name: string; original_name: string } | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [payingBusy, setPayingBusy] = useState(false);
  const [paystackVerifyRef, setPaystackVerifyRef] = useState('');

  const loadWorkspace = useCallback(
    async (overrideStudentId?: string) => {
      try {
        setLoading(true);
        setErrorMsg(null);
        const targetId = overrideStudentId !== undefined ? overrideStudentId : selectedStudentRecordId;
        const res = await api.getStudentLmsWorkspace(targetId || undefined);
        if (!res.enrolled || !res.active_student) {
          setStudents([]);
          setActiveStudent(null);
          return;
        }
        setStudents(res.students || []);
        setActiveStudent(res.active_student);
        if (!selectedStudentRecordId && res.active_student?.id) {
          setSelectedStudentRecordId(res.active_student.id);
        }
        setEligibility(res.eligibility || null);
        setModules(res.modules || []);
        setLessons(res.lessons || []);
        setTimetable(res.timetable || []);
        setAttendance(res.attendance || []);
        setLabs(res.labs || []);
        setWorkstations(res.workstations || []);
        setBookings(res.practical_bookings || []);
        setAssessments(res.assessments || []);
        setInvoice(res.invoice || null);
        setPayments(res.payments || []);
        setCertificates(res.certificates || []);
        setAnnouncements(res.announcements || []);
        setAcademyWhatsappUrl(res.academy_settings?.whatsapp_url || null);
        setBankDetails(res.bank_transfer_details || {});

        if (res.modules && res.modules.length > 0 && !expandedModuleId) {
          setExpandedModuleId(res.modules[0].id);
        }
        if (res.labs && res.labs.length > 0 && !bookingLabId) {
          setBookingLabId(res.labs[0].id);
        }
        if (res.invoice && !payAmount) {
          const due = Number(res.invoice.balance_due || 0);
          const minInit = Number(res.invoice.min_initial_amount || 0);
          const suggested = Number(res.invoice.paid_amount || 0) <= 0 && minInit > 0 ? Math.min(due, minInit) : due;
          if (suggested > 0) setPayAmount(String(suggested));
        }
        if (res.active_student?.full_name && !payerName) {
          setPayerName(res.active_student.full_name);
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Unable to load Student LMS workspace.');
      } finally {
        setLoading(false);
      }
    },
    [selectedStudentRecordId]
  );

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Handle Paystack callback reference when returning from checkout
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('reference') || params.get('trxref');
    if (ref && ref.startsWith('HTDA-PSK-')) {
      setActiveTab('tuition');
      setPaystackVerifyRef(ref);
      api
        .verifyStudentTuitionPaystack(ref)
        .then((res) => {
          setFeedback({ type: 'success', message: res.message || 'Paystack tuition payment confirmed.' });
          const cleanUrl = window.location.pathname + window.location.hash;
          navHistory.replaceRoute({}, cleanUrl);
          loadWorkspace();
        })
        .catch((err: any) => {
          setFeedback({ type: 'error', message: err?.message || 'Paystack verification could not complete yet.' });
        });
    }
  }, [loadWorkspace]);

  const filteredWorkstations = useMemo(() => {
    if (!bookingLabId) return workstations;
    return workstations.filter((w) => w.lab_id === bookingLabId);
  }, [workstations, bookingLabId]);

  useEffect(() => {
    if (filteredWorkstations.length > 0 && !filteredWorkstations.some((w) => w.id === bookingWorkstationId)) {
      setBookingWorkstationId(filteredWorkstations[0].id);
    } else if (filteredWorkstations.length === 0) {
      setBookingWorkstationId('');
    }
  }, [filteredWorkstations, bookingWorkstationId]);

  const lessonsByModule = useMemo(() => {
    const map: Record<string, LessonWithUrl[]> = {};
    for (const l of lessons) {
      if (!map[l.module_id]) map[l.module_id] = [];
      map[l.module_id].push(l);
    }
    return map;
  }, [lessons]);

  const handleToggleLesson = async (lesson: LessonWithUrl, nextStatus: 'in_progress' | 'completed') => {
    if (!activeStudent) return;
    setUpdatingLessonId(lesson.id);
    setFeedback(null);
    try {
      const res = await api.toggleStudentLessonProgress(lesson.id, {
        student_id: activeStudent.id,
        status: nextStatus,
        progress_percent: nextStatus === 'completed' ? 100 : 50,
        time_spent_mins: nextStatus === 'completed' ? 15 : 5,
      });
      setFeedback({ type: 'success', message: res.message || `Lesson marked ${nextStatus.replace('_', ' ')}.` });
      await loadWorkspace();
      if (selectedLesson?.id === lesson.id) {
        setSelectedLesson({ ...lesson, progress_status: nextStatus });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Could not update lesson progress.' });
    } finally {
      setUpdatingLessonId(null);
    }
  };

  const handleBookLabSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudent || !bookingLabId || !bookingWorkstationId) return;
    setBookingBusy(true);
    setFeedback(null);
    try {
      const res = await api.bookStudentPracticalSlot({
        student_id: activeStudent.id,
        lab_id: bookingLabId,
        workstation_id: bookingWorkstationId,
        booking_date: bookingDate,
        slot_label: bookingSlot,
        purpose: bookingPurpose,
      });
      setFeedback({ type: 'success', message: res.message || 'Practical workstation slot reserved.' });
      setBookingPurpose('');
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to book workstation slot.' });
    } finally {
      setBookingBusy(false);
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    setFeedback(null);
    try {
      const res = await api.cancelStudentPracticalBooking(bookingId);
      setFeedback({ type: 'success', message: res.message || 'Booking cancelled.' });
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Could not cancel booking.' });
    }
  };

  const openAssessmentRunner = (assess: AssessmentWithSub) => {
    setActiveAssessment(assess);
    setQuizAnswers(assess.submission?.answers || {});
    setTextResponse(assess.submission?.text_response || '');
    setUploadAttachment(
      assess.submission?.attachment_name && assess.submission?.attachment_path
        ? { stored_name: assess.submission.attachment_path, original_name: assess.submission.attachment_name }
        : null
    );
    if (assess.duration_mins && assess.duration_mins > 0 && (!assess.submission || assess.allow_resubmit)) {
      setSecondsLeft(assess.duration_mins * 60);
    } else {
      setSecondsLeft(null);
    }
  };

  const handleSubmitAssessment = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!activeStudent || !activeAssessment || submittingAssessment) return;
      setSubmittingAssessment(true);
      setFeedback(null);
      try {
        const res = await api.submitStudentAssessment(activeAssessment.id, {
          student_id: activeStudent.id,
          answers: quizAnswers,
          text_response: textResponse,
          attachment_path: uploadAttachment?.stored_name,
          attachment_name: uploadAttachment?.original_name,
        });
        setFeedback({ type: 'success', message: res.message || 'Assessment submitted successfully.' });
        setActiveAssessment(null);
        setSecondsLeft(null);
        await loadWorkspace();
      } catch (err: any) {
        setFeedback({ type: 'error', message: err?.message || 'Failed to submit assessment.' });
      } finally {
        setSubmittingAssessment(false);
      }
    },
    [activeStudent, activeAssessment, submittingAssessment, quizAnswers, textResponse, uploadAttachment, loadWorkspace]
  );

  // Quiz countdown timer
  useEffect(() => {
    if (secondsLeft === null || !activeAssessment) return;
    if (secondsLeft <= 0) {
      handleSubmitAssessment();
      return;
    }
    const timer = window.setTimeout(() => setSecondsLeft((s) => (s !== null ? s - 1 : null)), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft, activeAssessment, handleSubmitAssessment]);

  const handleUploadAssessmentAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeStudent) return;
    setUploadingAssignFile(true);
    setFeedback(null);
    try {
      const up = await api.uploadStudentAssessmentFile(file, activeStudent.id);
      setUploadAttachment({ stored_name: up.stored_name, original_name: up.original_name });
      setFeedback({ type: 'success', message: `Attached "${up.original_name}" securely.` });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Attachment upload failed.' });
    } finally {
      setUploadingAssignFile(false);
      e.target.value = '';
    }
  };

  const handleWalletTuitionPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudent) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ type: 'error', message: 'Enter a valid tuition payment amount.' });
      return;
    }
    if (!new RegExp(`^\\d{${pinLength}}$`).test(walletPin)) {
      setFeedback({ type: 'error', message: `Enter your ${pinLength}-digit HAMBAK Wallet transaction PIN.` });
      return;
    }
    setPayingBusy(true);
    setFeedback(null);
    try {
      const res = await api.payStudentTuitionWithWallet({
        student_id: activeStudent.id,
        amount: amt,
        pin: walletPin,
      });
      setFeedback({ type: 'success', message: res.message || 'Tuition payment confirmed!' });
      setWalletPin('');
      await loadWorkspace();
      if (onRefreshWallet) await onRefreshWallet();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Wallet tuition payment failed.' });
    } finally {
      setPayingBusy(false);
    }
  };

  const handleInitPaystack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudent) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ type: 'error', message: 'Enter a valid payment amount.' });
      return;
    }
    setPayingBusy(true);
    setFeedback(null);
    try {
      const res = await api.initStudentTuitionPaystack({
        student_id: activeStudent.id,
        amount: amt,
        callback_url: `${window.location.origin}/#portal`,
      });
      setPaystackVerifyRef(res.reference);
      setFeedback({
        type: 'success',
        message: `Paystack checkout reference ${res.reference} initialized. Opening Paystack payment window...`,
      });
      if (res.authorization_url) {
        window.location.href = res.authorization_url;
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to start Paystack checkout.' });
    } finally {
      setPayingBusy(false);
    }
  };

  const handleVerifyPaystackManual = async () => {
    if (!paystackVerifyRef.trim()) return;
    setPayingBusy(true);
    setFeedback(null);
    try {
      const res = await api.verifyStudentTuitionPaystack(paystackVerifyRef.trim());
      setFeedback({ type: 'success', message: res.message || 'Paystack payment verified and applied.' });
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Paystack transaction not yet completed.' });
    } finally {
      setPayingBusy(false);
    }
  };

  const handleUploadProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeStudent) return;
    setUploadingProof(true);
    setFeedback(null);
    try {
      const up = await api.uploadStudentTuitionProof(file, activeStudent.id);
      setProofFile({ stored_name: up.stored_name, original_name: up.original_name });
      setFeedback({ type: 'success', message: `Receipt "${up.original_name}" uploaded.` });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Proof upload failed.' });
    } finally {
      setUploadingProof(false);
      e.target.value = '';
    }
  };

  const handleSubmitBankTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudent) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback({ type: 'error', message: 'Enter a valid transfer amount.' });
      return;
    }
    if (!payerName.trim()) {
      setFeedback({ type: 'error', message: 'Enter the payer account name.' });
      return;
    }
    setPayingBusy(true);
    setFeedback(null);
    try {
      const res = await api.submitStudentTuitionBankTransfer({
        student_id: activeStudent.id,
        amount: amt,
        payer_name: payerName.trim(),
        gateway_reference: bankReference.trim(),
        proof_file_path: proofFile?.stored_name,
        notes: bankNotes.trim(),
      });
      setFeedback({ type: 'success', message: res.message || 'Bank transfer submitted for finance verification.' });
      setBankReference('');
      setBankNotes('');
      setProofFile(null);
      await loadWorkspace();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to submit transfer record.' });
    } finally {
      setPayingBusy(false);
    }
  };

  const handleProtectedDownload = async (url: string | null | undefined, fallbackName: string) => {
    if (!url) return;
    try {
      await api.downloadProtectedFile(url, fallbackName);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to download protected file.' });
    }
  };

  if (loading && !activeStudent) {
    return (
      <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
        Loading your Student Learning Management System workspace...
      </div>
    );
  }

  if (errorMsg && !activeStudent) {
    return (
      <div className="p-6 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-700/50 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-4">
        <span>{errorMsg}</span>
        <button
          type="button"
          onClick={() => loadWorkspace()}
          className="px-3.5 py-2 rounded-xl bg-rose-600 text-white font-bold whitespace-nowrap shrink-0"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!activeStudent) return null;

  const tabs: Array<{ id: LmsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: GraduationCap },
    { id: 'lessons', label: `Curriculum (${lessons.length})`, icon: BookOpen },
    { id: 'schedule', label: 'Timetable & Attendance', icon: Calendar },
    { id: 'labs', label: 'Practical Labs', icon: Laptop },
    { id: 'assessments', label: `Assessments (${assessments.length})`, icon: FileText },
    { id: 'tuition', label: 'Tuition & Receipts', icon: CreditCard },
    { id: 'certificates', label: `Certificates (${certificates.length})`, icon: Award },
  ];

  const attendancePresentCount = attendance.filter((a) => a.status === 'present' || a.status === 'late').length;

  return (
    <div className="space-y-6">
      {/* Multi-Enrollment Selector & Student Identity Bar */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono font-bold text-blue-700 dark:text-amber-400">{activeStudent.student_id}</span>
              <span aria-hidden="true">&middot;</span>
              <span className="capitalize font-semibold">{activeStudent.academic_status}</span>
              {activeStudent.cohort && (
                <>
                  <span aria-hidden="true">&middot;</span>
                  <span>
                    Cohort: <strong className="text-slate-800 dark:text-slate-200">{activeStudent.cohort.title}</strong> ({activeStudent.cohort.delivery_mode})
                  </span>
                </>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              {activeStudent.course_title || activeStudent.course_id}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enrolled {activeStudent.enrollment_date}
              {activeStudent.instructor ? ` · Instructor: ${activeStudent.instructor.full_name}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {students.length > 1 && (
              <select
                value={activeStudent.id}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedStudentRecordId(id);
                  loadWorkspace(id);
                }}
                aria-label="Select enrolled programme"
                className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-white"
              >
                {students.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.student_id} — {st.course_title || st.course_id}
                  </option>
                ))}
              </select>
            )}

            {(activeStudent.instructor_whatsapp_url || academyWhatsappUrl) && (
              <a
                href={activeStudent.instructor_whatsapp_url || academyWhatsappUrl || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
              >
                <MessageCircle className="w-4 h-4" />
                <span>{activeStudent.instructor ? 'WhatsApp Instructor' : 'WhatsApp Academy'}</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => onOpenIdCard(activeStudent)}
              className="px-4 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
            >
              <QrCode className="w-4 h-4" />
              <span>QR Student ID Card</span>
            </button>
          </div>
        </div>

        {/* Metrics & Eligibility Summary Row */}
        {eligibility && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs tabular-nums">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Lesson Progress</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                {eligibility.lesson_completion_percent.toFixed(0)}%
                <span className="text-[11px] font-normal text-slate-500 ml-1">
                  / {eligibility.required_lesson_completion_percent}% req.
                </span>
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 rounded-full"
                  style={{ width: `${Math.min(100, eligibility.lesson_completion_percent)}%` }}
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Attendance Rate</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                {eligibility.attendance_percent.toFixed(0)}%
                <span className="text-[11px] font-normal text-slate-500 ml-1">
                  / {eligibility.required_attendance_percent}% req.
                </span>
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full"
                  style={{ width: `${Math.min(100, eligibility.attendance_percent)}%` }}
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Assessment Average</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                {eligibility.assessment_average_percent.toFixed(1)}%
                <span className="text-[11px] font-normal text-slate-500 ml-1">
                  / {eligibility.required_passing_score_percent}% pass
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Projected Grade: {eligibility.grade_label}</div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Tuition &amp; Graduation</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  eligibility.tuition_cleared ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {eligibility.tuition_cleared ? 'Tuition Cleared' : `${formatNaira(invoice?.balance_due || 0)} Balance Due`}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                {eligibility.eligible ? 'Certificate Criteria Met' : `${eligibility.unmet_reasons.length} requirement(s) open`}
              </div>
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-700/50 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-700/50 text-rose-700 dark:text-rose-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-current opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Workspace Sub-Navigation */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                isActive
                  ? 'bg-blue-700 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => loadWorkspace()}
          className="ml-auto px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Sync</span>
        </button>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
          <div className="lg:col-span-2 space-y-6">
            {/* Eligibility Checklist */}
            {eligibility && (
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Certificate &amp; Graduation Readiness
                  </h3>
                  <span
                    className={`font-bold ${
                      eligibility.eligible ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {eligibility.eligible ? 'Eligible for Issuance' : 'In Progress'}
                  </span>
                </div>
                {eligibility.eligible ? (
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    You have satisfied all curriculum, attendance, assessment, and tuition thresholds for{' '}
                    <strong>{activeStudent.course_title}</strong>. Once finalized by Academic Registry, your official Certificate PDF will appear under Certificates.
                  </p>
                ) : (
                  <ul className="space-y-1.5 text-slate-600 dark:text-slate-300 list-disc list-inside">
                    {eligibility.unmet_reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Cohort & Classroom Details */}
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Assigned Class Cohort</h3>
              {activeStudent.cohort ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Cohort Title &amp; Code</div>
                    <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                      {activeStudent.cohort.title} &middot;{' '}
                      <span className="font-mono text-blue-700 dark:text-blue-400">{activeStudent.cohort.cohort_code}</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Delivery Mode &amp; Schedule</div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-0.5 capitalize">
                      {activeStudent.cohort.delivery_mode} &middot; {activeStudent.cohort.schedule_summary || 'Scheduled Sessions'}
                    </div>
                  </div>
                  {activeStudent.cohort.campus_venue && (
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Campus Venue</div>
                      <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {activeStudent.cohort.campus_venue}
                      </div>
                    </div>
                  )}
                  {activeStudent.cohort.online_meeting_link && (
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Virtual Classroom Link</div>
                      <a
                        href={activeStudent.cohort.online_meeting_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 font-bold text-blue-700 dark:text-blue-400 hover:underline"
                      >
                        <span>Join Live Class</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">
                  Your enrollment is active ({activeStudent.delivery_mode || 'Physical'}). Cohort timetable assignment will appear here once finalized by the Academy.
                </p>
              )}
            </div>
          </div>

          {/* Right Column: Instructor & Announcements */}
          <div className="space-y-6">
            {activeStudent.instructor && (
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                  <UserCheck className="w-4 h-4 text-blue-600" />
                  <span>Lead Instructor</span>
                </div>
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">{activeStudent.instructor.full_name}</div>
                  {activeStudent.instructor.specialization && (
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5">{activeStudent.instructor.specialization}</div>
                  )}
                </div>
                {activeStudent.instructor_whatsapp_url && (
                  <a
                    href={activeStudent.instructor_whatsapp_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center justify-center gap-1.5 transition"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Message on WhatsApp</span>
                  </a>
                )}
              </div>
            )}

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                <Megaphone className="w-4 h-4 text-amber-600" />
                <span>Latest Notices</span>
              </div>
              {announcements.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">No announcements posted yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {announcements.slice(0, 4).map((ann) => (
                    <div key={ann.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="font-bold text-slate-900 dark:text-white">{ann.title}</div>
                      <p className="text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">{ann.message}</p>
                      <div className="text-[10px] text-slate-400 mt-1.5 font-mono">
                        {ann.created_at ? ann.created_at.slice(0, 16).replace('T', ' ') : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CURRICULUM & LESSONS */}
      {activeTab === 'lessons' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
          <div className="lg:col-span-2 space-y-4">
            {modules.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-slate-500">
                Course curriculum modules will appear here as soon as your instructor publishes lessons.
              </div>
            ) : (
              modules.map((mod, idx) => {
                const modLessons = lessonsByModule[mod.id] || [];
                const completedCount = modLessons.filter((l) => l.progress_status === 'completed').length;
                const isOpen = expandedModuleId === mod.id;
                return (
                  <div
                    key={mod.id}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedModuleId(isOpen ? null : mod.id)}
                      className="w-full p-5 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition"
                    >
                      <div>
                        <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                          Module {idx + 1} {mod.subject_area ? `· ${mod.subject_area}` : ''}
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{mod.title}</div>
                        {mod.description && (
                          <div className="text-slate-500 dark:text-slate-400 mt-1">{mod.description}</div>
                        )}
                      </div>
                      <div className="text-right font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                        {completedCount}/{modLessons.length} done
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                        {modLessons.length === 0 ? (
                          <div className="p-4 text-slate-500">No published lessons in this module yet.</div>
                        ) : (
                          modLessons.map((les) => {
                            const isCompleted = les.progress_status === 'completed';
                            return (
                              <div
                                key={les.id}
                                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                              >
                                <div className="space-y-1">
                                  <div className="flex items-center gap-2">
                                    <CheckCircle2
                                      className={`w-4 h-4 shrink-0 ${
                                        isCompleted ? 'text-emerald-600' : 'text-slate-300 dark:text-slate-700'
                                      }`}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setSelectedLesson(les)}
                                      className="font-bold text-slate-900 dark:text-white hover:text-blue-700 dark:hover:text-blue-400 text-left"
                                    >
                                      {les.title}
                                    </button>
                                  </div>
                                  <div className="pl-6 text-[11px] text-slate-500 dark:text-slate-400 capitalize tabular-nums">
                                    {les.content_type} &middot; {les.duration_mins} mins
                                    {les.has_resource ? ' · Material attached' : ''}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 pl-6 sm:pl-0">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedLesson(les)}
                                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold whitespace-nowrap shrink-0"
                                  >
                                    Open Lesson
                                  </button>
                                  <button
                                    type="button"
                                    disabled={updatingLessonId === les.id}
                                    onClick={() =>
                                      handleToggleLesson(les, isCompleted ? 'in_progress' : 'completed')
                                    }
                                    className={`px-3 py-1.5 rounded-lg font-bold whitespace-nowrap shrink-0 ${
                                      isCompleted
                                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700/50'
                                        : 'bg-blue-700 hover:bg-blue-600 text-white'
                                    }`}
                                  >
                                    {updatingLessonId === les.id
                                      ? 'Saving...'
                                      : isCompleted
                                      ? 'Completed'
                                      : 'Mark Complete'}
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Lesson Reader Panel */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 h-fit space-y-4">
            {selectedLesson ? (
              <>
                <div>
                  <div className="text-[11px] font-semibold uppercase text-blue-700 dark:text-blue-400">
                    {selectedLesson.content_type} &middot; {selectedLesson.duration_mins} mins
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">{selectedLesson.title}</h3>
                </div>

                {selectedLesson.body_content && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed max-h-80 overflow-y-auto">
                    {selectedLesson.body_content}
                  </div>
                )}

                {selectedLesson.video_url && (
                  <a
                    href={selectedLesson.video_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-slate-800 text-white font-bold flex items-center justify-center gap-2 hover:bg-slate-800 transition"
                  >
                    <Play className="w-4 h-4" />
                    <span>Open Video Lesson</span>
                  </a>
                )}

                {selectedLesson.has_resource && selectedLesson.resource_download_url && (
                  <button
                    type="button"
                    onClick={() =>
                      handleProtectedDownload(
                        selectedLesson.resource_download_url,
                        selectedLesson.resource_file_name || 'lesson-resource.pdf'
                      )
                    }
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white font-bold flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download Material ({selectedLesson.resource_file_name || 'PDF'})</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={updatingLessonId === selectedLesson.id}
                  onClick={() =>
                    handleToggleLesson(
                      selectedLesson,
                      selectedLesson.progress_status === 'completed' ? 'in_progress' : 'completed'
                    )
                  }
                  className="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold"
                >
                  {selectedLesson.progress_status === 'completed'
                    ? 'Marked Completed (Reopen)'
                    : 'Mark Lesson Completed'}
                </button>
              </>
            ) : (
              <div className="text-center py-8 text-slate-500 dark:text-slate-400">
                Select any lesson to read study notes, watch videos, or download course materials.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: TIMETABLE & ATTENDANCE */}
      {activeTab === 'schedule' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Weekly Class Timetable</h3>
            {timetable.length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400">
                No timetable sessions scheduled yet for your cohort.
              </p>
            ) : (
              <div className="space-y-2.5">
                {timetable.map((ts) => (
                  <div
                    key={ts.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">{ts.topic}</div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                        {ts.day_of_week} &middot;{' '}
                        <span className="font-mono tabular-nums">
                          {ts.start_time} - {ts.end_time}
                        </span>{' '}
                        &middot; {ts.delivery_mode}
                      </div>
                      {ts.venue_or_link && (
                        <div className="text-[11px] text-blue-700 dark:text-blue-400 mt-1 break-all">
                          {ts.venue_or_link.startsWith('http') ? (
                            <a href={ts.venue_or_link} target="_blank" rel="noopener noreferrer" className="hover:underline">
                              {ts.venue_or_link}
                            </a>
                          ) : (
                            ts.venue_or_link
                          )}
                        </div>
                      )}
                    </div>
                    {ts.instructor_name && (
                      <div className="text-[11px] text-slate-500 shrink-0">{ts.instructor_name}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Attendance Register</h3>
              <span className="font-mono text-slate-500 tabular-nums">
                {attendancePresentCount}/{attendance.length} Present
              </span>
            </div>
            {attendance.length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400">No class attendance logs recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Date</th>
                      <th className="py-2 pr-3 font-semibold">Session Topic</th>
                      <th className="py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {attendance.map((att) => (
                      <tr key={att.id}>
                        <td className="py-2.5 pr-3 font-mono whitespace-nowrap">{att.class_date}</td>
                        <td className="py-2.5 pr-3 text-slate-800 dark:text-slate-200">
                          {att.session_topic || 'Cohort Session'}
                          {att.notes && <div className="text-[11px] text-slate-500">{att.notes}</div>}
                        </td>
                        <td className={`py-2.5 font-bold capitalize whitespace-nowrap ${getStatusTextTone(att.status)}`}>
                          {att.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: PRACTICAL LABS */}
      {activeTab === 'labs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
          <form
            onSubmit={handleBookLabSlot}
            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Book Practical Lab Workstation</h3>
            {labs.length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400">
                No practical training labs configured yet.
              </p>
            ) : (
              <>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Training Lab</label>
                  <select
                    value={bookingLabId}
                    onChange={(e) => setBookingLabId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    {labs.map((lb) => (
                      <option key={lb.id} value={lb.id}>
                        {lb.name} ({lb.room_code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Workstation</label>
                  <select
                    required
                    value={bookingWorkstationId}
                    onChange={(e) => setBookingWorkstationId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    {filteredWorkstations.length === 0 ? (
                      <option value="">No workstations available in this lab</option>
                    ) : (
                      filteredWorkstations.map((ws) => (
                        <option key={ws.id} value={ws.id}>
                          {ws.asset_tag} — {ws.label}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Date</label>
                    <input
                      type="date"
                      required
                      min={new Date().toISOString().slice(0, 10)}
                      value={bookingDate}
                      onChange={(e) => setBookingDate(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Time Slot</label>
                    <select
                      value={bookingSlot}
                      onChange={(e) => setBookingSlot(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                    >
                      {LAB_SLOTS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Practical Focus</label>
                  <input
                    type="text"
                    value={bookingPurpose}
                    onChange={(e) => setBookingPurpose(e.target.value)}
                    placeholder="e.g. Hardware troubleshooting lab exercise"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={bookingBusy || !bookingWorkstationId}
                  className="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold"
                >
                  {bookingBusy ? 'Reserving Slot...' : 'Reserve Workstation'}
                </button>
              </>
            )}
          </form>

          <div className="lg:col-span-2 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">My Practical Lab Reservations</h3>
            {bookings.length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400">You have no practical lab reservations yet.</p>
            ) : (
              <div className="space-y-2.5">
                {bookings.map((bk) => (
                  <div
                    key={bk.id}
                    className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {bk.lab_name} ({bk.room_code}) &middot; {bk.workstation_label || bk.asset_tag}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {bk.booking_date} &middot; {bk.slot_label} &middot;{' '}
                        <span className={`font-sans font-bold capitalize ${getStatusTextTone(bk.status)}`}>
                          {bk.status.replace('_', ' ')}
                        </span>
                      </div>
                      {bk.purpose && <div className="text-slate-600 dark:text-slate-300">{bk.purpose}</div>}
                      {bk.completion_notes && (
                        <div className="text-emerald-700 dark:text-emerald-400">
                          Supervisor Note: {bk.completion_notes}
                        </div>
                      )}
                    </div>

                    {bk.status === 'booked' && (
                      <button
                        type="button"
                        onClick={() => handleCancelBooking(bk.id)}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-700/50 text-rose-700 dark:text-rose-300 font-semibold whitespace-nowrap shrink-0 self-start sm:self-center"
                      >
                        Cancel Booking
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: ASSESSMENTS & QUIZZES */}
      {activeTab === 'assessments' && (
        <div className="space-y-4 text-xs">
          {assessments.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-slate-500">
              No assignments, quizzes, or exams published for this programme yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {assessments.map((as) => {
                const sub = as.submission;
                const canSubmit = !sub || as.allow_resubmit || sub.status === 'returned';
                return (
                  <div
                    key={as.id}
                    className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="uppercase font-bold text-blue-700 dark:text-blue-400">
                          {as.assessment_type}
                        </span>
                        <span className="font-mono tabular-nums">
                          Max {as.max_score} pts &middot; Pass {as.passing_score} &middot; Weight {as.weight_percent}%
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{as.title}</h3>
                      {as.instructions && (
                        <p className="text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">{as.instructions}</p>
                      )}
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {as.duration_mins ? `Timed: ${as.duration_mins} mins` : 'Untimed'}
                        {as.due_at ? ` · Due ${as.due_at.slice(0, 16).replace('T', ' ')}` : ''}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      {sub ? (
                        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 tabular-nums">
                          <div className="flex items-center justify-between">
                            <span className={`font-bold capitalize ${getStatusTextTone(sub.status)}`}>
                              Status: {sub.status}
                            </span>
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {sub.final_score !== null && sub.final_score !== undefined
                                ? `${sub.final_score} / ${sub.max_score}`
                                : 'Awaiting Grading'}
                            </span>
                          </div>
                          {sub.feedback && (
                            <div className="text-slate-600 dark:text-slate-300">
                              <strong>Instructor Feedback:</strong> {sub.feedback}
                            </div>
                          )}
                          {sub.attachment_download_url && (
                            <button
                              type="button"
                              onClick={() =>
                                handleProtectedDownload(sub.attachment_download_url, sub.attachment_name || 'submission')
                              }
                              className="text-blue-700 dark:text-blue-400 font-semibold hover:underline inline-flex items-center gap-1 pt-1"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download Uploaded File ({sub.attachment_name})</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="text-slate-500">Not submitted yet.</div>
                      )}

                      <button
                        type="button"
                        onClick={() => openAssessmentRunner(as)}
                        className="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold"
                      >
                        {canSubmit
                          ? sub
                            ? 'View / Resubmit Assessment'
                            : as.assessment_type === 'quiz' || as.assessment_type === 'exam'
                            ? 'Start Quiz / Exam'
                            : 'Submit Assignment'
                          : 'View Submission'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: TUITION & RECEIPTS */}
      {activeTab === 'tuition' && (
        <div className="space-y-6 text-xs">
          {invoice && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Invoice Summary & Payment Form */}
              <div className="lg:col-span-2 p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="font-mono text-slate-500">{invoice.invoice_no}</div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">Programme Tuition Invoice</h3>
                  </div>
                  <div className={`font-bold uppercase ${getStatusTextTone(invoice.status)}`}>
                    {invoice.status.replace('_', ' ')}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums">
                  <div>
                    <div className="text-[11px] text-slate-500">Total Tuition</div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {formatNaira(invoice.total_amount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Confirmed Paid</div>
                    <div className="text-sm font-extrabold text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {formatNaira(invoice.paid_amount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Balance Due</div>
                    <div className="text-sm font-extrabold text-blue-700 dark:text-blue-400 mt-0.5">
                      {formatNaira(invoice.balance_due)}
                    </div>
                  </div>
                </div>

                {Number(invoice.balance_due) > 0 && invoice.status !== 'waived' ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setPaymentRail('wallet')}
                        className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
                          paymentRail === 'wallet'
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        <span>HAMBAK Wallet (Instant)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentRail('paystack')}
                        className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
                          paymentRail === 'paystack'
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>Paystack Card / Bank</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentRail('bank_transfer')}
                        className={`px-3.5 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 ${
                          paymentRail === 'bank_transfer'
                            ? 'bg-blue-700 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Bank Transfer Proof</span>
                      </button>
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {invoice.installment_allowed
                        ? `Installments allowed · Minimum initial payment: ${formatNaira(invoice.min_initial_amount)}`
                        : `Full payment required (${formatNaira(invoice.balance_due)})`}
                    </div>

                    {paymentRail === 'wallet' && (
                      <form onSubmit={handleWalletTuitionPay} className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Amount (NGN)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="1"
                              max={invoice.balance_due}
                              required
                              value={payAmount}
                              onChange={(e) => setPayAmount(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                            />
                          </div>
                          <div>
                            <label htmlFor="academy-wallet-tx-pin" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              {pinLength}-Digit Wallet Transaction PIN
                            </label>
                            <input
                              id="academy-wallet-tx-pin"
                              name="hambak_academy_tx_pin"
                              type="password"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              data-lpignore="true"
                              data-1p-ignore="true"
                              data-bwignore="true"
                              data-form-type="other"
                              maxLength={pinLength}
                              required
                              value={walletPin}
                              onChange={(e) => setWalletPin(e.target.value.replace(/\D/g, '').slice(0, pinLength))}
                              placeholder={'•'.repeat(pinLength)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                            />
                          </div>
                        </div>
                        <button
                          type="submit"
                          disabled={payingBusy}
                          className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>{payingBusy ? 'Processing Wallet Debit...' : 'Pay Tuition from Wallet'}</span>
                        </button>
                      </form>
                    )}

                    {paymentRail === 'paystack' && (
                      <div className="space-y-4">
                        <form onSubmit={handleInitPaystack} className="flex flex-col sm:flex-row gap-3 items-end">
                          <div className="flex-1 w-full">
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Amount (NGN)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="1"
                              max={invoice.balance_due}
                              required
                              value={payAmount}
                              onChange={(e) => setPayAmount(e.target.value)}
                              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={payingBusy}
                            className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold whitespace-nowrap shrink-0"
                          >
                            {payingBusy ? 'Initializing...' : 'Proceed to Paystack'}
                          </button>
                        </form>

                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2.5 items-center">
                          <input
                            type="text"
                            value={paystackVerifyRef}
                            onChange={(e) => setPaystackVerifyRef(e.target.value)}
                            placeholder="Already completed checkout? Paste Paystack reference (HTDA-PSK-...)"
                            className="flex-1 w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            disabled={payingBusy || !paystackVerifyRef.trim()}
                            onClick={handleVerifyPaystackManual}
                            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white font-bold whitespace-nowrap shrink-0"
                          >
                            Verify Payment
                          </button>
                        </div>
                      </div>
                    )}

                    {paymentRail === 'bank_transfer' && (
                      <form onSubmit={handleSubmitBankTransfer} className="space-y-3">
                        {(bankDetails.bank_name || bankDetails.account_number) && (
                          <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 space-y-1 text-blue-900 dark:text-blue-200">
                            <div className="font-bold">Official Academy Transfer Account</div>
                            <div>
                              {bankDetails.bank_name} &middot;{' '}
                              <span className="font-mono font-bold">{bankDetails.account_number}</span> &middot;{' '}
                              {bankDetails.account_name}
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Transfer Amount (NGN)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="1"
                              max={invoice.balance_due}
                              required
                              value={payAmount}
                              onChange={(e) => setPayAmount(e.target.value)}
                              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Sender Account Name *
                            </label>
                            <input
                              type="text"
                              required
                              value={payerName}
                              onChange={(e) => setPayerName(e.target.value)}
                              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Bank / Session Reference
                            </label>
                            <input
                              type="text"
                              value={bankReference}
                              onChange={(e) => setBankReference(e.target.value)}
                              placeholder="NIP / Session ID"
                              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              Upload Receipt Proof (PDF / Image)
                            </label>
                            <label className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 font-semibold flex items-center gap-2 cursor-pointer">
                              <Upload className="w-4 h-4 shrink-0" />
                              <span className="truncate">
                                {uploadingProof
                                  ? 'Uploading...'
                                  : proofFile
                                  ? proofFile.original_name
                                  : 'Choose Transfer Receipt'}
                              </span>
                              <input
                                type="file"
                                accept=".pdf,.png,.jpg,.jpeg,.webp"
                                onChange={handleUploadProof}
                                disabled={uploadingProof}
                                className="hidden"
                              />
                            </label>
                          </div>
                        </div>

                        <input
                          type="text"
                          value={bankNotes}
                          onChange={(e) => setBankNotes(e.target.value)}
                          placeholder="Optional note for Finance Review..."
                          className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                        />

                        <button
                          type="submit"
                          disabled={payingBusy}
                          className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold"
                        >
                          {payingBusy ? 'Submitting...' : 'Submit Transfer for Verification'}
                        </button>
                      </form>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-700/50 text-emerald-800 dark:text-emerald-200 font-semibold">
                    Tuition invoice settled in full. You can download your official receipts from the payment ledger.
                  </div>
                )}
              </div>

              {/* Payment History */}
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Payment History &amp; Receipts</h3>
                {payments.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400">No tuition payments recorded yet.</p>
                ) : (
                  <div className="space-y-3">
                    {payments.map((pm) => (
                      <div
                        key={pm.id}
                        className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 tabular-nums"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {formatNaira(pm.amount)}
                          </span>
                          <span className={`font-bold capitalize ${getStatusTextTone(pm.status)}`}>{pm.status}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          <div className="font-mono">{pm.receipt_no}</div>
                          <div className="capitalize">
                            {pm.channel.replace('_', ' ')} &middot; {pm.created_at ? pm.created_at.slice(0, 10) : ''}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2 pt-1">
                          {pm.status === 'confirmed' && pm.receipt_download_url && (
                            <button
                              type="button"
                              onClick={() =>
                                handleProtectedDownload(pm.receipt_download_url, `${pm.receipt_no}.pdf`)
                              }
                              className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-600 text-white font-bold inline-flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>PDF Receipt</span>
                            </button>
                          )}
                          {pm.has_proof && pm.proof_download_url && (
                            <button
                              type="button"
                              onClick={() =>
                                handleProtectedDownload(pm.proof_download_url, `proof-${pm.payment_ref}`)
                              }
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                            >
                              View Proof
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: CERTIFICATES & ANNOUNCEMENTS */}
      {activeTab === 'certificates' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Issued Graduation Certificates</h3>
            {certificates.length === 0 ? (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 space-y-2">
                <p>No certificate issued yet for this enrollment.</p>
                {eligibility && !eligibility.eligible && (
                  <p>Complete all lesson, attendance, assessment, and tuition milestones to qualify for graduation.</p>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {certificates.map((cert) => (
                  <div
                    key={cert.id}
                    className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 tabular-nums"
                  >
                    {cert.status === 'revoked' && (
                      <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-700/50 text-rose-700 dark:text-rose-300 flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>Revoked {cert.revoke_reason ? `— ${cert.revoke_reason}` : ''}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-bold text-blue-700 dark:text-amber-400">
                          {cert.certificate_no}
                        </div>
                        <div className="font-bold text-sm text-slate-900 dark:text-white mt-0.5">
                          {cert.course_title_snapshot}
                        </div>
                      </div>
                      <span className={`font-bold uppercase ${getStatusTextTone(cert.status)}`}>{cert.status}</span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      Grade: <strong>{cert.grade_label}</strong> &middot; Final Score:{' '}
                      <strong>{Number(cert.final_score).toFixed(1)}%</strong> &middot; Attendance:{' '}
                      <strong>{Number(cert.attendance_rate).toFixed(1)}%</strong>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {cert.status === 'active' && cert.pdf_download_url && (
                        <button
                          type="button"
                          onClick={() =>
                            handleProtectedDownload(cert.pdf_download_url, `${cert.certificate_no}.pdf`)
                          }
                          className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold inline-flex items-center gap-1.5"
                        >
                          <Download className="w-4 h-4" />
                          <span>Download Certificate PDF</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          navHistory.pushRoute(
                            { phase: '02', publicPage: 'verify-student' },
                            `/#verify-student/${encodeURIComponent(cert.certificate_no)}`
                          )
                        }
                        className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Verify Publicly</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Academy &amp; Cohort Announcements</h3>
            {announcements.length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400">No announcements posted for your cohort yet.</p>
            ) : (
              <div className="space-y-3 max-h-[28rem] overflow-y-auto">
                {announcements.map((ann) => (
                  <div
                    key={ann.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{ann.title}</span>
                      <span className="text-[10px] uppercase font-bold text-amber-600 dark:text-amber-400">
                        {ann.priority}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{ann.message}</p>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {ann.created_by_name || 'Academy'} &middot; {ann.created_at?.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ASSESSMENT / TIMED QUIZ RUNNER MODAL */}
      {activeAssessment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-5 text-xs">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-[11px] uppercase font-bold text-blue-700 dark:text-blue-400">
                  {activeAssessment.assessment_type} &middot; Max {activeAssessment.max_score} pts
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                  {activeAssessment.title}
                </h3>
              </div>
              <div className="flex items-center gap-3">
                {secondsLeft !== null && (
                  <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700 text-amber-800 dark:text-amber-200 font-mono font-bold inline-flex items-center gap-1.5 tabular-nums">
                    <Timer className="w-3.5 h-3.5" />
                    <span>
                      {String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:
                      {String(secondsLeft % 60).padStart(2, '0')}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveAssessment(null);
                    setSecondsLeft(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {activeAssessment.instructions && (
              <p className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 leading-relaxed">
                {activeAssessment.instructions}
              </p>
            )}

            <form onSubmit={handleSubmitAssessment} className="space-y-4">
              {Array.isArray(activeAssessment.questions) && activeAssessment.questions.length > 0 && (
                <div className="space-y-4">
                  {activeAssessment.questions.map((q, idx) => (
                    <div
                      key={q.id || idx}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
                    >
                      <div className="font-bold text-slate-900 dark:text-white">
                        {idx + 1}. {q.question}{' '}
                        <span className="font-mono font-normal text-slate-500">({q.points || 1} pts)</span>
                      </div>

                      {q.type === 'mcq' && Array.isArray(q.options) ? (
                        <div className="space-y-1.5">
                          {q.options.map((opt) => (
                            <label
                              key={opt}
                              className="flex items-center gap-2.5 p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer"
                            >
                              <input
                                type="radio"
                                name={`q_${q.id || idx}`}
                                value={opt}
                                checked={quizAnswers[q.id || String(idx)] === opt}
                                onChange={() =>
                                  setQuizAnswers((prev) => ({ ...prev, [q.id || String(idx)]: opt }))
                                }
                              />
                              <span className="text-slate-800 dark:text-slate-200">{opt}</span>
                            </label>
                          ))}
                        </div>
                      ) : (
                        <textarea
                          rows={2}
                          value={quizAnswers[q.id || String(idx)] || ''}
                          onChange={(e) =>
                            setQuizAnswers((prev) => ({ ...prev, [q.id || String(idx)]: e.target.value }))
                          }
                          placeholder="Enter your answer..."
                          className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Written Submission / Notes
                </label>
                <textarea
                  rows={4}
                  value={textResponse}
                  onChange={(e) => setTextResponse(e.target.value)}
                  placeholder="Write your assignment answer, project links, or practical notes..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>
                    {uploadingAssignFile
                      ? 'Uploading...'
                      : uploadAttachment
                      ? `Attached: ${uploadAttachment.original_name}`
                      : 'Attach Assignment File (PDF/DOCX/ZIP/Image)'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.docx,.zip,.png,.jpg,.jpeg,.webp,.txt"
                    onChange={handleUploadAssessmentAttachment}
                    disabled={uploadingAssignFile}
                    className="hidden"
                  />
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveAssessment(null);
                      setSecondsLeft(null);
                    }}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      submittingAssessment ||
                      (Boolean(activeAssessment.submission) &&
                        !activeAssessment.allow_resubmit &&
                        activeAssessment.submission?.status !== 'returned')
                    }
                    className="px-5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold"
                  >
                    {submittingAssessment ? 'Submitting...' : 'Submit Work'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
