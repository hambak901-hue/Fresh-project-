/**
 * @file InstructorDashboard.tsx
 * Faculty & Instructor LMS Portal for HAMBAK TECH & SERVICES Digital Training Academy (HTDA LMS).
 * Supports cohort oversight, module/lesson & PDF material authoring, timetable scheduling,
 * batch attendance marking, practical lab verification, timed MCQ & assignment builder,
 * submission grading with feedback, WhatsApp/email announcements, and faculty profile management.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  GraduationCap,
  Laptop,
  Megaphone,
  MessageCircle,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  AcademyAnnouncement,
  AcademyAssessment,
  AcademyAssessmentQuestion,
  AcademyAttendanceRecord,
  AcademyCohort,
  AcademyCourse,
  AcademyInstructor,
  AcademyLesson,
  AcademyModule,
  AcademyPracticalBooking,
  AcademyStudent,
  AcademySubmission,
  AcademyTimetableSession,
} from '../../types';

export type InstructorSectionKey =
  | 'instructor_overview'
  | 'instructor_courses'
  | 'instructor_classes'
  | 'instructor_attendance'
  | 'instructor_practicals'
  | 'instructor_assessments'
  | 'instructor_announcements';

interface InstructorDashboardProps {
  activeSection?: InstructorSectionKey;
  onSelectSection?: (sec: InstructorSectionKey) => void;
}

type LessonItem = AcademyLesson & {
  has_resource?: boolean;
  resource_download_url?: string | null;
};

type AssessmentItem = AcademyAssessment & {
  questions?: AcademyAssessmentQuestion[];
};

type SubmissionItem = AcademySubmission & {
  assessment_title?: string;
  assessment_type?: string;
  attachment_download_url?: string | null;
  answers?: Record<string, string>;
};

const DAYS_OF_WEEK: Array<AcademyTimetableSession['day_of_week']> = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

function buildWaLink(phone?: string | null, text?: string): string | null {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  const normalized = digits.startsWith('0') && digits.length === 11 ? `234${digits.slice(1)}` : digits;
  const q = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${normalized}${q}`;
}

export const InstructorDashboard: React.FC<InstructorDashboardProps> = ({
  activeSection = 'instructor_overview',
  onSelectSection,
}) => {
  const [section, setSection] = useState<InstructorSectionKey>(activeSection);
  useEffect(() => {
    setSection(activeSection);
  }, [activeSection]);

  const switchSection = (next: InstructorSectionKey) => {
    setSection(next);
    if (onSelectSection) onSelectSection(next);
  };

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [instructor, setInstructor] = useState<AcademyInstructor | null>(null);
  const [isAdminActor, setIsAdminActor] = useState(false);
  const [courses, setCourses] = useState<AcademyCourse[]>([]);
  const [cohorts, setCohorts] = useState<AcademyCohort[]>([]);
  const [students, setStudents] = useState<AcademyStudent[]>([]);
  const [modules, setModules] = useState<AcademyModule[]>([]);
  const [lessons, setLessons] = useState<LessonItem[]>([]);
  const [timetable, setTimetable] = useState<AcademyTimetableSession[]>([]);
  const [attendance, setAttendance] = useState<AcademyAttendanceRecord[]>([]);
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionItem[]>([]);
  const [bookings, setBookings] = useState<AcademyPracticalBooking[]>([]);
  const [announcements, setAnnouncements] = useState<AcademyAnnouncement[]>([]);

  // Module / Lesson Builder State
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [moduleForm, setModuleForm] = useState({ id: '', title: '', subject_area: '', description: '', sort_order: 1, is_published: true });
  const [lessonForm, setLessonForm] = useState<{
    id: string;
    module_id: string;
    title: string;
    content_type: AcademyLesson['content_type'];
    body_content: string;
    video_url: string;
    resource_file_path: string;
    resource_file_name: string;
    duration_mins: number;
    sort_order: number;
    is_published: boolean;
  }>({
    id: '',
    module_id: '',
    title: '',
    content_type: 'mixed',
    body_content: '',
    video_url: '',
    resource_file_path: '',
    resource_file_name: '',
    duration_mins: 30,
    sort_order: 1,
    is_published: true,
  });
  const [uploadingLessonFile, setUploadingLessonFile] = useState(false);

  // Cohort / Timetable State
  const [editingCohort, setEditingCohort] = useState<AcademyCohort | null>(null);
  const [timetableForm, setTimetableForm] = useState<{
    id: string;
    cohort_id: string;
    day_of_week: AcademyTimetableSession['day_of_week'];
    start_time: string;
    end_time: string;
    topic: string;
    delivery_mode: AcademyTimetableSession['delivery_mode'];
    venue_or_link: string;
  }>({
    id: '',
    cohort_id: '',
    day_of_week: 'Monday',
    start_time: '09:00',
    end_time: '11:00',
    topic: '',
    delivery_mode: 'hybrid',
    venue_or_link: '',
  });

  // Attendance State
  const [attCohortId, setAttCohortId] = useState('');
  const [attDate, setAttDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attTopic, setAttTopic] = useState('');
  const [attStatuses, setAttStatuses] = useState<Record<string, { status: 'present' | 'absent' | 'late' | 'excused'; notes: string }>>({});
  const [savingAttendance, setSavingAttendance] = useState(false);

  // Assessments & Grading State
  const [assessForm, setAssessForm] = useState<{
    id: string;
    course_id: string;
    cohort_id: string;
    assessment_type: AcademyAssessment['assessment_type'];
    title: string;
    instructions: string;
    max_score: number;
    passing_score: number;
    weight_percent: number;
    duration_mins: string;
    due_at: string;
    is_published: boolean;
    allow_resubmit: boolean;
    questions: AcademyAssessmentQuestion[];
  }>({
    id: '',
    course_id: '',
    cohort_id: '',
    assessment_type: 'assignment',
    title: '',
    instructions: '',
    max_score: 100,
    passing_score: 60,
    weight_percent: 20,
    duration_mins: '',
    due_at: '',
    is_published: true,
    allow_resubmit: true,
    questions: [],
  });

  const [gradingSubmission, setGradingSubmission] = useState<SubmissionItem | null>(null);
  const [gradeScore, setGradeScore] = useState('');
  const [gradeStatus, setGradeStatus] = useState<'graded' | 'returned'>('graded');
  const [gradeFeedback, setGradeFeedback] = useState('');

  // Announcements & Faculty Profile State
  const [annForm, setAnnForm] = useState({
    course_id: '',
    cohort_id: '',
    title: '',
    message: '',
    priority: 'normal' as 'normal' | 'important' | 'urgent',
    send_email: true,
  });
  const [profileForm, setProfileForm] = useState({
    full_name: '',
    phone: '',
    whatsapp_number: '',
    specialization: '',
    qualifications: '',
    bio: '',
  });

  const [busyAction, setBusyAction] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const res = await api.getInstructorLmsOverview();
      setInstructor(res.instructor || null);
      setIsAdminActor(Boolean(res.is_admin));
      setCourses(res.courses || []);
      setCohorts(res.cohorts || []);
      setStudents(res.students || []);
      setModules(res.modules || []);
      setLessons(res.lessons || []);
      setTimetable(res.timetable || []);
      setAttendance(res.attendance || []);
      setAssessments(res.assessments || []);
      setSubmissions(res.submissions || []);
      setBookings(res.practical_bookings || []);
      setAnnouncements(res.announcements || []);

      if (res.instructor) {
        setProfileForm({
          full_name: res.instructor.full_name || '',
          phone: res.instructor.phone || '',
          whatsapp_number: res.instructor.whatsapp_number || '',
          specialization: res.instructor.specialization || '',
          qualifications: res.instructor.qualifications || '',
          bio: res.instructor.bio || '',
        });
      }
      if (res.courses?.length && !selectedCourseId) {
        setSelectedCourseId(res.courses[0].id);
        setAssessForm((prev) => ({ ...prev, course_id: prev.course_id || res.courses[0].id }));
      }
      if (res.cohorts?.length) {
        setAttCohortId((prev) => prev || res.cohorts[0].id);
        setTimetableForm((prev) => ({ ...prev, cohort_id: prev.cohort_id || res.cohorts[0].id }));
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load Instructor LMS workspace.');
    } finally {
      setLoading(false);
    }
  }, [selectedCourseId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const courseModules = useMemo(
    () => modules.filter((m) => !selectedCourseId || m.course_id === selectedCourseId),
    [modules, selectedCourseId]
  );

  useEffect(() => {
    if (courseModules.length > 0 && !courseModules.some((m) => m.id === lessonForm.module_id)) {
      setLessonForm((prev) => ({ ...prev, module_id: courseModules[0].id }));
    }
  }, [courseModules, lessonForm.module_id]);

  const attCohortStudents = useMemo(
    () => students.filter((s) => !attCohortId || s.cohort_id === attCohortId),
    [students, attCohortId]
  );

  useEffect(() => {
    const next: Record<string, { status: 'present' | 'absent' | 'late' | 'excused'; notes: string }> = {};
    attCohortStudents.forEach((st) => {
      const existing = attendance.find(
        (a) => a.student_id === st.id && a.class_date === attDate && (!attCohortId || a.cohort_id === attCohortId)
      );
      next[st.id] = {
        status: (existing?.status as any) || 'present',
        notes: existing?.notes || '',
      };
    });
    setAttStatuses(next);
  }, [attCohortStudents, attDate, attCohortId, attendance]);

  const pendingSubmissions = useMemo(
    () => submissions.filter((s) => s.status === 'submitted' || s.status === 'draft'),
    [submissions]
  );

  const handleSaveModule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !moduleForm.title.trim()) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.saveLmsModule(
        {
          course_id: selectedCourseId,
          title: moduleForm.title.trim(),
          subject_area: moduleForm.subject_area.trim(),
          description: moduleForm.description.trim(),
          sort_order: Number(moduleForm.sort_order) || 1,
          is_published: moduleForm.is_published,
        },
        moduleForm.id || undefined
      );
      setFeedback({ type: 'success', message: res.message || 'Module saved.' });
      setModuleForm({ id: '', title: '', subject_area: '', description: '', sort_order: modules.length + 1, is_published: true });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to save module.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteModule = async (id: string) => {
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.deleteLmsModule(id);
      setFeedback({ type: 'success', message: res.message || 'Module deleted.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to delete module.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleUploadLessonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLessonFile(true);
    setFeedback(null);
    try {
      const up = await api.uploadLmsLessonMaterial(file);
      setLessonForm((prev) => ({
        ...prev,
        resource_file_path: up.stored_name,
        resource_file_name: up.original_name,
      }));
      setFeedback({ type: 'success', message: `Resource "${up.original_name}" uploaded securely.` });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to upload lesson resource.' });
    } finally {
      setUploadingLessonFile(false);
      e.target.value = '';
    }
  };

  const handleSaveLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lessonForm.module_id || !lessonForm.title.trim()) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.saveLmsLesson(
        {
          module_id: lessonForm.module_id,
          course_id: selectedCourseId,
          title: lessonForm.title.trim(),
          content_type: lessonForm.content_type,
          body_content: lessonForm.body_content,
          video_url: lessonForm.video_url.trim() || null,
          resource_file_path: lessonForm.resource_file_path || null,
          resource_file_name: lessonForm.resource_file_name || null,
          duration_mins: Number(lessonForm.duration_mins) || 20,
          sort_order: Number(lessonForm.sort_order) || 1,
          is_published: lessonForm.is_published,
        },
        lessonForm.id || undefined
      );
      setFeedback({ type: 'success', message: res.message || 'Lesson saved.' });
      setLessonForm((prev) => ({
        id: '',
        module_id: prev.module_id,
        title: '',
        content_type: 'mixed',
        body_content: '',
        video_url: '',
        resource_file_path: '',
        resource_file_name: '',
        duration_mins: 30,
        sort_order: lessons.length + 1,
        is_published: true,
      }));
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to save lesson.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteLesson = async (id: string) => {
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.deleteLmsLesson(id);
      setFeedback({ type: 'success', message: res.message || 'Lesson deleted.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to delete lesson.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleUpdateCohort = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCohort) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.updateInstructorCohort(editingCohort.id, {
        delivery_mode: editingCohort.delivery_mode,
        campus_venue: editingCohort.campus_venue,
        online_meeting_link: editingCohort.online_meeting_link,
        schedule_summary: editingCohort.schedule_summary,
      });
      setFeedback({ type: 'success', message: res.message || 'Cohort classroom details updated.' });
      setEditingCohort(null);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to update cohort.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveTimetable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!timetableForm.cohort_id || !timetableForm.topic.trim()) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.saveLmsTimetableSession(
        {
          cohort_id: timetableForm.cohort_id,
          day_of_week: timetableForm.day_of_week,
          start_time: timetableForm.start_time,
          end_time: timetableForm.end_time,
          topic: timetableForm.topic.trim(),
          delivery_mode: timetableForm.delivery_mode,
          venue_or_link: timetableForm.venue_or_link.trim(),
        },
        timetableForm.id || undefined
      );
      setFeedback({ type: 'success', message: res.message || 'Timetable session saved.' });
      setTimetableForm((prev) => ({
        id: '',
        cohort_id: prev.cohort_id,
        day_of_week: 'Monday',
        start_time: '09:00',
        end_time: '11:00',
        topic: '',
        delivery_mode: 'hybrid',
        venue_or_link: '',
      }));
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to save timetable session.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteTimetable = async (id: string) => {
    setBusyAction(true);
    try {
      await api.deleteLmsTimetableSession(id);
      setFeedback({ type: 'success', message: 'Timetable session removed.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to remove session.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attCohortId || attCohortStudents.length === 0) return;
    setSavingAttendance(true);
    setFeedback(null);
    try {
      const records = attCohortStudents.map((st) => ({
        student_id: st.id,
        status: attStatuses[st.id]?.status || 'present',
        notes: attStatuses[st.id]?.notes || '',
      }));
      const res = await api.markLmsAttendance({
        cohort_id: attCohortId,
        class_date: attDate,
        session_topic: attTopic.trim(),
        records,
      });
      setFeedback({ type: 'success', message: res.message || 'Attendance register saved.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to save attendance.' });
    } finally {
      setSavingAttendance(false);
    }
  };

  const handleVerifyPractical = async (
    bookingId: string,
    status: 'checked_in' | 'completed' | 'no_show'
  ) => {
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.verifyLmsPracticalBooking(bookingId, {
        status,
        completion_notes: status === 'completed' ? 'Verified by Instructor' : undefined,
      });
      setFeedback({ type: 'success', message: res.message || 'Practical session updated.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to update practical session.' });
    } finally {
      setBusyAction(false);
    }
  };

  const addQuestionToAssessment = (type: 'mcq' | 'short_text') => {
    const qId = `q_${Date.now()}_${assessForm.questions.length + 1}`;
    const newQ: AcademyAssessmentQuestion =
      type === 'mcq'
        ? { id: qId, question: '', type: 'mcq', options: ['Option A', 'Option B', 'Option C', 'Option D'], correct_option: 'Option A', points: 10 }
        : { id: qId, question: '', type: 'short_text', points: 10 };
    setAssessForm((prev) => ({ ...prev, questions: [...prev.questions, newQ] }));
  };

  const handleSaveAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assessForm.course_id || !assessForm.title.trim()) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.saveLmsAssessment(
        {
          course_id: assessForm.course_id,
          cohort_id: assessForm.cohort_id || null,
          assessment_type: assessForm.assessment_type,
          title: assessForm.title.trim(),
          instructions: assessForm.instructions,
          max_score: Number(assessForm.max_score) || 100,
          passing_score: Number(assessForm.passing_score) || 60,
          weight_percent: Number(assessForm.weight_percent) || 20,
          duration_mins: assessForm.duration_mins ? Number(assessForm.duration_mins) : null,
          due_at: assessForm.due_at || null,
          is_published: assessForm.is_published,
          allow_resubmit: assessForm.allow_resubmit,
          questions: assessForm.questions,
        },
        assessForm.id || undefined
      );
      setFeedback({ type: 'success', message: res.message || 'Assessment saved.' });
      setAssessForm((prev) => ({
        id: '',
        course_id: prev.course_id,
        cohort_id: '',
        assessment_type: 'assignment',
        title: '',
        instructions: '',
        max_score: 100,
        passing_score: 60,
        weight_percent: 20,
        duration_mins: '',
        due_at: '',
        is_published: true,
        allow_resubmit: true,
        questions: [],
      }));
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to save assessment.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteAssessment = async (id: string) => {
    setBusyAction(true);
    try {
      await api.deleteLmsAssessment(id);
      setFeedback({ type: 'success', message: 'Assessment deleted.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to delete assessment.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleGradeSubmission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gradingSubmission) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.gradeLmsSubmission(gradingSubmission.id, {
        score: Number(gradeScore),
        status: gradeStatus,
        feedback: gradeFeedback.trim(),
      });
      setFeedback({ type: 'success', message: res.message || 'Submission graded.' });
      setGradingSubmission(null);
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to submit grade.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annForm.title.trim() || !annForm.message.trim()) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.postInstructorAnnouncement({
        course_id: annForm.course_id || null,
        cohort_id: annForm.cohort_id || null,
        target_role: 'student',
        title: annForm.title.trim(),
        message: annForm.message.trim(),
        priority: annForm.priority,
        send_email: annForm.send_email,
      });
      setFeedback({ type: 'success', message: res.message || 'Announcement published.' });
      setAnnForm({ course_id: '', cohort_id: '', title: '', message: '', priority: 'normal', send_email: true });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to publish announcement.' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setFeedback(null);
    try {
      const res = await api.updateInstructorLmsProfile(profileForm);
      setFeedback({ type: 'success', message: res.message || 'Faculty profile updated.' });
      await loadOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to update faculty profile.' });
    } finally {
      setBusyAction(false);
    }
  };

  const navButtons: Array<{ id: InstructorSectionKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'instructor_overview', label: 'Faculty Overview', icon: GraduationCap },
    { id: 'instructor_courses', label: 'Courses & Lessons', icon: BookOpen },
    { id: 'instructor_classes', label: 'Classes & Timetable', icon: Calendar },
    { id: 'instructor_attendance', label: 'Attendance Register', icon: ClipboardCheck },
    { id: 'instructor_practicals', label: 'Practical Labs', icon: Laptop },
    { id: 'instructor_assessments', label: 'Assessments & Grading', icon: FileText },
    { id: 'instructor_announcements', label: 'Announcements & Profile', icon: Megaphone },
  ];

  if (loading && courses.length === 0 && cohorts.length === 0) {
    return (
      <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
        Loading Academy Faculty Workspace...
      </div>
    );
  }

  return (
    <div className="space-y-6 text-xs">
      {/* Top Faculty Identity Banner */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
            HAMBAK TECH ACADEMY &middot; FACULTY PORTAL
            {instructor?.instructor_code ? ` · ${instructor.instructor_code}` : ''}
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {instructor?.full_name || (isAdminActor ? 'Academy Faculty Oversight' : 'Instructor Workspace')}
          </h1>
          <p className="text-slate-500 dark:text-slate-400">
            {instructor?.specialization || 'Assigned cohorts, curriculum authoring, attendance register, practical verification & grading'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadOverview()}
          className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start lg:self-center"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Sync Faculty Data</span>
        </button>
      </div>

      {/* Horizontal Sub-Navigation for Fast Switching */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {navButtons.map((b) => {
          const Icon = b.icon;
          const active = section === b.id;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => switchSection(b.id)}
              className={`px-3.5 py-2.5 rounded-xl font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                active
                  ? 'bg-blue-700 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{b.label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-700/50 text-rose-700 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-700/50 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-700/50 text-rose-700 dark:text-rose-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. OVERVIEW */}
      {section === 'instructor_overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 tabular-nums">
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Assigned Cohorts</div>
              <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{cohorts.length}</div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Enrolled Students</div>
              <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{students.length}</div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Published Lessons</div>
              <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">{lessons.length}</div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Grading Queue</div>
              <div className="text-2xl font-extrabold text-amber-600 dark:text-amber-400 mt-1">
                {pendingSubmissions.length}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500 dark:text-slate-400">Pending Practicals</div>
              <div className="text-2xl font-extrabold text-blue-700 dark:text-blue-400 mt-1">
                {bookings.filter((b) => b.status === 'booked' || b.status === 'checked_in').length}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">My Assigned Cohorts</h3>
              {cohorts.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">
                  No active cohorts assigned to your faculty profile yet. Contact Academy Administration to link cohorts.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {cohorts.map((coh) => (
                    <div
                      key={coh.id}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">
                          {coh.title} &middot; <span className="font-mono text-blue-700 dark:text-blue-400">{coh.cohort_code}</span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                          {coh.course_title} &middot; {coh.delivery_mode} &middot; {coh.status}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => switchSection('instructor_attendance')}
                        className="px-3 py-1.5 rounded-lg bg-blue-700 text-white font-bold whitespace-nowrap shrink-0"
                      >
                        Mark Attendance
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Submissions Awaiting Review</h3>
              {pendingSubmissions.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">All student submissions have been graded.</p>
              ) : (
                <div className="space-y-2.5">
                  {pendingSubmissions.slice(0, 6).map((sub) => (
                    <div
                      key={sub.id}
                      className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">{sub.assessment_title}</div>
                        <div className="text-slate-500">
                          {sub.student_name} ({sub.student_code})
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setGradingSubmission(sub);
                          setGradeScore(String(sub.final_score ?? sub.auto_score ?? ''));
                          setGradeFeedback(sub.feedback || '');
                          setGradeStatus('graded');
                          switchSection('instructor_assessments');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold whitespace-nowrap shrink-0"
                      >
                        Grade Now
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. COURSES & LESSON AUTHORING */}
      {section === 'instructor_courses' && (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Select Assigned Course</h3>
              <p className="text-slate-500 dark:text-slate-400">Manage structured modules, study notes, video links, and downloadable PDF materials.</p>
            </div>
            <select
              value={selectedCourseId}
              onChange={(e) => setSelectedCourseId(e.target.value)}
              className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-semibold text-slate-900 dark:text-white min-w-[240px]"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Module Form */}
            <form
              onSubmit={handleSaveModule}
              className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {moduleForm.id ? 'Edit Curriculum Module' : 'Create Curriculum Module'}
                </h3>
                {moduleForm.id && (
                  <button
                    type="button"
                    onClick={() => setModuleForm({ id: '', title: '', subject_area: '', description: '', sort_order: 1, is_published: true })}
                    className="text-slate-500 hover:text-slate-800"
                  >
                    Clear Edit
                  </button>
                )}
              </div>
              <input
                type="text"
                required
                value={moduleForm.title}
                onChange={(e) => setModuleForm({ ...moduleForm, title: e.target.value })}
                placeholder="Module Title (e.g. Week 1: Networking Basics)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={moduleForm.subject_area}
                  onChange={(e) => setModuleForm({ ...moduleForm, subject_area: e.target.value })}
                  placeholder="Subject Area (Optional)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
                <input
                  type="number"
                  min={1}
                  value={moduleForm.sort_order}
                  onChange={(e) => setModuleForm({ ...moduleForm, sort_order: Number(e.target.value) })}
                  placeholder="Order"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <textarea
                rows={2}
                value={moduleForm.description}
                onChange={(e) => setModuleForm({ ...moduleForm, description: e.target.value })}
                placeholder="Module learning outcomes..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={moduleForm.is_published}
                  onChange={(e) => setModuleForm({ ...moduleForm, is_published: e.target.checked })}
                />
                <span>Published to Students</span>
              </label>
              <button
                type="submit"
                disabled={busyAction || !selectedCourseId}
                className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{moduleForm.id ? 'Update Module' : 'Add Module'}</span>
              </button>
            </form>

            {/* Lesson Form */}
            <form
              onSubmit={handleSaveLesson}
              className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {lessonForm.id ? 'Edit Lesson' : 'Add Lesson & Study Material'}
                </h3>
                {lessonForm.id && (
                  <button
                    type="button"
                    onClick={() =>
                      setLessonForm((prev) => ({
                        id: '',
                        module_id: prev.module_id,
                        title: '',
                        content_type: 'mixed',
                        body_content: '',
                        video_url: '',
                        resource_file_path: '',
                        resource_file_name: '',
                        duration_mins: 30,
                        sort_order: 1,
                        is_published: true,
                      }))
                    }
                    className="text-slate-500 hover:text-slate-800"
                  >
                    Clear Edit
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  required
                  value={lessonForm.module_id}
                  onChange={(e) => setLessonForm({ ...lessonForm, module_id: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                >
                  {courseModules.length === 0 ? (
                    <option value="">Create a module first</option>
                  ) : (
                    courseModules.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))
                  )}
                </select>
                <select
                  value={lessonForm.content_type}
                  onChange={(e) => setLessonForm({ ...lessonForm, content_type: e.target.value as any })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="mixed">Mixed (Notes + Resource)</option>
                  <option value="text">Reading Notes</option>
                  <option value="video">Video Lecture</option>
                  <option value="pdf">PDF Handout</option>
                  <option value="practical">Practical Guide</option>
                </select>
              </div>

              <input
                type="text"
                required
                value={lessonForm.title}
                onChange={(e) => setLessonForm({ ...lessonForm, title: e.target.value })}
                placeholder="Lesson Title *"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />

              <textarea
                rows={3}
                value={lessonForm.body_content}
                onChange={(e) => setLessonForm({ ...lessonForm, body_content: e.target.value })}
                placeholder="Lesson study notes, key commands, and practical instructions..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="url"
                  value={lessonForm.video_url}
                  onChange={(e) => setLessonForm({ ...lessonForm, video_url: e.target.value })}
                  placeholder="Video URL (Optional)"
                  className="sm:col-span-2 w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
                <input
                  type="number"
                  min={1}
                  value={lessonForm.duration_mins}
                  onChange={(e) => setLessonForm({ ...lessonForm, duration_mins: Number(e.target.value) })}
                  placeholder="Mins"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>
                    {uploadingLessonFile
                      ? 'Uploading Material...'
                      : lessonForm.resource_file_name
                      ? `Resource: ${lessonForm.resource_file_name}`
                      : 'Attach PDF / Resource'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.docx,.zip,.png,.jpg,.jpeg,.webp,.txt"
                    onChange={handleUploadLessonFile}
                    disabled={uploadingLessonFile}
                    className="hidden"
                  />
                </label>

                <button
                  type="submit"
                  disabled={busyAction || !lessonForm.module_id}
                  className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold"
                >
                  {lessonForm.id ? 'Update Lesson' : 'Publish Lesson'}
                </button>
              </div>
            </form>
          </div>

          {/* Curriculum Tree */}
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Published Modules &amp; Lessons</h3>
            {courseModules.length === 0 ? (
              <p className="text-slate-500">No modules created for this course yet.</p>
            ) : (
              <div className="space-y-4">
                {courseModules.map((mod) => {
                  const modLessons = lessons.filter((l) => l.module_id === mod.id);
                  return (
                    <div
                      key={mod.id}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-slate-900 dark:text-white">{mod.title}</div>
                          {mod.description && <div className="text-slate-500">{mod.description}</div>}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setModuleForm({
                                id: mod.id,
                                title: mod.title,
                                subject_area: mod.subject_area || '',
                                description: mod.description || '',
                                sort_order: mod.sort_order,
                                is_published: mod.is_published,
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteModule(mod.id)}
                            className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-700/50 text-rose-700 dark:text-rose-300 font-semibold inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>

                      {modLessons.length > 0 && (
                        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                          {modLessons.map((les) => (
                            <div
                              key={les.id}
                              className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div>
                                <div className="font-semibold text-slate-900 dark:text-white">{les.title}</div>
                                <div className="text-[11px] text-slate-500 capitalize">
                                  {les.content_type} &middot; {les.duration_mins} mins
                                  {les.resource_file_name ? ` · ${les.resource_file_name}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-2">
                                {les.has_resource && les.resource_download_url && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      api.downloadProtectedFile(
                                        les.resource_download_url!,
                                        les.resource_file_name || 'resource.pdf'
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold inline-flex items-center gap-1"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>Material</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLessonForm({
                                      id: les.id,
                                      module_id: les.module_id,
                                      title: les.title,
                                      content_type: les.content_type,
                                      body_content: les.body_content || '',
                                      video_url: les.video_url || '',
                                      resource_file_path: '',
                                      resource_file_name: les.resource_file_name || '',
                                      duration_mins: les.duration_mins,
                                      sort_order: les.sort_order,
                                      is_published: les.is_published,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLesson(les.id)}
                                  className="px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. CLASSES, TIMETABLE & ROSTER */}
      {section === 'instructor_classes' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Assigned Cohorts List & Classroom Editor */}
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Assigned Cohorts &amp; Meeting Links</h3>
              {cohorts.map((coh) => (
                <div
                  key={coh.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-slate-900 dark:text-white">
                      {coh.title} (<span className="font-mono">{coh.cohort_code}</span>)
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingCohort(coh)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                    >
                      Edit Venue / Link
                    </button>
                  </div>
                  <div className="text-slate-500 capitalize">
                    {coh.delivery_mode} &middot; {coh.campus_venue || 'Main Lab'} &middot;{' '}
                    {coh.schedule_summary || 'Scheduled'}
                  </div>
                  {coh.online_meeting_link && (
                    <a
                      href={coh.online_meeting_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-semibold hover:underline"
                    >
                      <span>{coh.online_meeting_link}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              ))}

              {editingCohort && (
                <form onSubmit={handleUpdateCohort} className="p-4 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 space-y-3">
                  <div className="font-bold text-slate-900 dark:text-white">Update {editingCohort.title}</div>
                  <select
                    value={editingCohort.delivery_mode}
                    onChange={(e) => setEditingCohort({ ...editingCohort, delivery_mode: e.target.value as any })}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="physical">Physical</option>
                    <option value="online">Online</option>
                    <option value="hybrid">Hybrid</option>
                  </select>
                  <input
                    type="text"
                    value={editingCohort.campus_venue || ''}
                    onChange={(e) => setEditingCohort({ ...editingCohort, campus_venue: e.target.value })}
                    placeholder="Campus Venue"
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                  <input
                    type="url"
                    value={editingCohort.online_meeting_link || ''}
                    onChange={(e) => setEditingCohort({ ...editingCohort, online_meeting_link: e.target.value })}
                    placeholder="Online Classroom URL (Zoom / Google Meet)"
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                  <input
                    type="text"
                    value={editingCohort.schedule_summary || ''}
                    onChange={(e) => setEditingCohort({ ...editingCohort, schedule_summary: e.target.value })}
                    placeholder="Schedule Summary (e.g. Mon / Wed / Fri 10am)"
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                  <div className="flex gap-2">
                    <button type="submit" disabled={busyAction} className="px-4 py-2 rounded-lg bg-blue-700 text-white font-bold">
                      Save Cohort
                    </button>
                    <button type="button" onClick={() => setEditingCohort(null)} className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700">
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Timetable Session Builder */}
            <form
              onSubmit={handleSaveTimetable}
              className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {timetableForm.id ? 'Edit Timetable Session' : 'Add Weekly Timetable Session'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  required
                  value={timetableForm.cohort_id}
                  onChange={(e) => setTimetableForm({ ...timetableForm, cohort_id: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  {cohorts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
                <select
                  value={timetableForm.day_of_week}
                  onChange={(e) => setTimetableForm({ ...timetableForm, day_of_week: e.target.value as any })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  {DAYS_OF_WEEK.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <input
                  type="time"
                  required
                  value={timetableForm.start_time}
                  onChange={(e) => setTimetableForm({ ...timetableForm, start_time: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
                <input
                  type="time"
                  required
                  value={timetableForm.end_time}
                  onChange={(e) => setTimetableForm({ ...timetableForm, end_time: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
                <select
                  value={timetableForm.delivery_mode}
                  onChange={(e) => setTimetableForm({ ...timetableForm, delivery_mode: e.target.value as any })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  <option value="hybrid">Hybrid</option>
                  <option value="physical">Physical</option>
                  <option value="online">Online</option>
                </select>
              </div>
              <input
                type="text"
                required
                value={timetableForm.topic}
                onChange={(e) => setTimetableForm({ ...timetableForm, topic: e.target.value })}
                placeholder="Session Topic *"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <input
                type="text"
                value={timetableForm.venue_or_link}
                onChange={(e) => setTimetableForm({ ...timetableForm, venue_or_link: e.target.value })}
                placeholder="Lab Room or Live Meeting Link"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <button
                type="submit"
                disabled={busyAction || !timetableForm.cohort_id}
                className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold"
              >
                {timetableForm.id ? 'Update Session' : 'Add Timetable Session'}
              </button>
            </form>
          </div>

          {/* Timetable Sessions & Enrolled Cohort Roster */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Scheduled Sessions ({timetable.length})</h3>
              {timetable.map((ts) => (
                <div
                  key={ts.id}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{ts.topic}</div>
                    <div className="text-slate-500 font-mono tabular-nums">
                      {ts.day_of_week} {ts.start_time}-{ts.end_time} &middot; {ts.cohort_title}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteTimetable(ts.id)}
                    className="px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Cohort Student Roster ({students.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-2 pr-2">Student</th>
                      <th className="py-2 pr-2">Progress</th>
                      <th className="py-2 pr-2">Attendance</th>
                      <th className="py-2">Contact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {students.map((st) => {
                      const wa = buildWaLink(st.phone, `Hello ${st.full_name} (${st.student_id}), this is your HAMBAK Tech Academy Instructor.`);
                      return (
                        <tr key={st.id}>
                          <td className="py-2.5 pr-2">
                            <div className="font-bold text-slate-900 dark:text-white">{st.full_name}</div>
                            <div className="font-mono text-[11px] text-blue-700 dark:text-blue-400">{st.student_id}</div>
                          </td>
                          <td className="py-2.5 pr-2 font-mono">{Number(st.overall_progress_percent || 0).toFixed(0)}%</td>
                          <td className="py-2.5 pr-2 font-mono">{Number(st.attendance_percent || 0).toFixed(0)}%</td>
                          <td className="py-2.5">
                            {wa && (
                              <a
                                href={wa}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>WhatsApp</span>
                              </a>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. ATTENDANCE REGISTER */}
      {section === 'instructor_attendance' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveAttendance}
            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Cohort</label>
                <select
                  value={attCohortId}
                  onChange={(e) => setAttCohortId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  {cohorts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.cohort_code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Class Date</label>
                <input
                  type="date"
                  required
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Session Topic</label>
                <input
                  type="text"
                  value={attTopic}
                  onChange={(e) => setAttTopic(e.target.value)}
                  placeholder="e.g. Module 2 Practical Review"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
            </div>

            {attCohortStudents.length === 0 ? (
              <div className="p-6 text-center text-slate-500">
                No students assigned to this cohort yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700 dark:text-slate-300">
                    Students ({attCohortStudents.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const all: typeof attStatuses = {};
                      attCohortStudents.forEach((st) => {
                        all[st.id] = { status: 'present', notes: attStatuses[st.id]?.notes || '' };
                      });
                      setAttStatuses(all);
                    }}
                    className="text-blue-700 dark:text-blue-400 font-semibold hover:underline"
                  >
                    Mark All Present
                  </button>
                </div>

                {attCohortStudents.map((st) => {
                  const row = attStatuses[st.id] || { status: 'present', notes: '' };
                  return (
                    <div
                      key={st.id}
                      className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">{st.full_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{st.student_id}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {(['present', 'late', 'absent', 'excused'] as const).map((statusKey) => (
                          <button
                            key={statusKey}
                            type="button"
                            onClick={() =>
                              setAttStatuses((prev) => ({
                                ...prev,
                                [st.id]: { ...row, status: statusKey },
                              }))
                            }
                            className={`px-3 py-1.5 rounded-lg font-bold capitalize ${
                              row.status === statusKey
                                ? statusKey === 'present'
                                  ? 'bg-emerald-600 text-white'
                                  : statusKey === 'late'
                                  ? 'bg-amber-600 text-white'
                                  : statusKey === 'absent'
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-blue-700 text-white'
                                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {statusKey}
                          </button>
                        ))}
                        <input
                          type="text"
                          value={row.notes}
                          onChange={(e) =>
                            setAttStatuses((prev) => ({
                              ...prev,
                              [st.id]: { ...row, notes: e.target.value },
                            }))
                          }
                          placeholder="Remark..."
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                        />
                      </div>
                    </div>
                  );
                })}

                <button
                  type="submit"
                  disabled={savingAttendance}
                  className="px-6 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold"
                >
                  {savingAttendance ? 'Saving Attendance...' : 'Submit Attendance Register'}
                </button>
              </div>
            )}
          </form>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recent Attendance Logs</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Topic</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {attendance.slice(0, 30).map((a) => (
                    <tr key={a.id}>
                      <td className="py-2 pr-3 font-mono">{a.class_date}</td>
                      <td className="py-2 pr-3">
                        {a.student_name} (<span className="font-mono">{a.student_code}</span>)
                      </td>
                      <td className="py-2 pr-3 text-slate-500">{a.session_topic || '-'}</td>
                      <td className="py-2 font-bold capitalize">{a.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 5. PRACTICAL LAB SESSIONS */}
      {section === 'instructor_practicals' && (
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Student Practical Lab Bookings ({bookings.length})
          </h3>
          {bookings.length === 0 ? (
            <p className="text-slate-500">No practical lab bookings found for your cohorts.</p>
          ) : (
            <div className="space-y-3">
              {bookings.map((bk) => (
                <div
                  key={bk.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {bk.student_name} (<span className="font-mono">{bk.student_code}</span>)
                    </div>
                    <div className="text-slate-500 font-mono tabular-nums mt-0.5">
                      {bk.lab_name} &middot; {bk.workstation_label || bk.asset_tag} &middot; {bk.booking_date} ({bk.slot_label})
                    </div>
                    {bk.purpose && <div className="text-slate-600 dark:text-slate-300 mt-1">{bk.purpose}</div>}
                    <div className="text-[11px] font-bold uppercase mt-1 text-blue-700 dark:text-blue-400">
                      Status: {bk.status.replace('_', ' ')}
                    </div>
                  </div>
                  {(bk.status === 'booked' || bk.status === 'checked_in') && (
                    <div className="flex flex-wrap gap-2">
                      {bk.status === 'booked' && (
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleVerifyPractical(bk.id, 'checked_in')}
                          className="px-3 py-1.5 rounded-lg bg-blue-700 text-white font-bold"
                        >
                          Check In
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleVerifyPractical(bk.id, 'completed')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        Verify Completed
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => handleVerifyPractical(bk.id, 'no_show')}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-700/50 text-rose-700 dark:text-rose-300 font-semibold"
                      >
                        No Show
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. ASSESSMENTS & GRADING */}
      {section === 'instructor_assessments' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Assessment Builder */}
            <form
              onSubmit={handleSaveAssessment}
              className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {assessForm.id ? 'Edit Assessment' : 'Create Assignment / Quiz / Exam'}
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  required
                  value={assessForm.course_id}
                  onChange={(e) => setAssessForm({ ...assessForm, course_id: e.target.value })}
                  className="sm:col-span-2 w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
                <select
                  value={assessForm.assessment_type}
                  onChange={(e) => setAssessForm({ ...assessForm, assessment_type: e.target.value as any })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  <option value="assignment">Assignment</option>
                  <option value="quiz">Timed MCQ Quiz</option>
                  <option value="exam">Final Exam</option>
                </select>
              </div>

              <input
                type="text"
                required
                value={assessForm.title}
                onChange={(e) => setAssessForm({ ...assessForm, title: e.target.value })}
                placeholder="Assessment Title *"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />

              <textarea
                rows={2}
                value={assessForm.instructions}
                onChange={(e) => setAssessForm({ ...assessForm, instructions: e.target.value })}
                placeholder="Instructions & rubric..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Max Score</label>
                  <input
                    type="number"
                    min={1}
                    value={assessForm.max_score}
                    onChange={(e) => setAssessForm({ ...assessForm, max_score: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Pass Score</label>
                  <input
                    type="number"
                    min={0}
                    value={assessForm.passing_score}
                    onChange={(e) => setAssessForm({ ...assessForm, passing_score: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Weight %</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={assessForm.weight_percent}
                    onChange={(e) => setAssessForm({ ...assessForm, weight_percent: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Timer (Mins)</label>
                  <input
                    type="number"
                    min={1}
                    value={assessForm.duration_mins}
                    onChange={(e) => setAssessForm({ ...assessForm, duration_mins: e.target.value })}
                    placeholder="None"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  />
                </div>
              </div>

              {/* Optional Questions Builder */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    Questions ({assessForm.questions.length})
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => addQuestionToAssessment('mcq')}
                      className="px-2.5 py-1 rounded-lg bg-blue-700 text-white font-semibold"
                    >
                      + MCQ Question
                    </button>
                    <button
                      type="button"
                      onClick={() => addQuestionToAssessment('short_text')}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      + Short Text
                    </button>
                  </div>
                </div>

                {assessForm.questions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">Q{idx + 1} ({q.type.toUpperCase()})</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAssessForm((prev) => ({
                            ...prev,
                            questions: prev.questions.filter((_, i) => i !== idx),
                          }))
                        }
                        className="text-rose-600"
                      >
                        Remove
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      value={q.question}
                      onChange={(e) => {
                        const updated = [...assessForm.questions];
                        updated[idx] = { ...q, question: e.target.value };
                        setAssessForm({ ...assessForm, questions: updated });
                      }}
                      placeholder="Question prompt..."
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                    {q.type === 'mcq' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={(q.options || []).join(' | ')}
                          onChange={(e) => {
                            const updated = [...assessForm.questions];
                            const opts = e.target.value.split('|').map((s) => s.trim());
                            updated[idx] = { ...q, options: opts };
                            setAssessForm({ ...assessForm, questions: updated });
                          }}
                          placeholder="Options separated by |"
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                        />
                        <input
                          type="text"
                          value={q.correct_option || ''}
                          onChange={(e) => {
                            const updated = [...assessForm.questions];
                            updated[idx] = { ...q, correct_option: e.target.value };
                            setAssessForm({ ...assessForm, questions: updated });
                          }}
                          placeholder="Exact Correct Option"
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={busyAction || !assessForm.course_id}
                className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold"
              >
                {assessForm.id ? 'Update Assessment' : 'Publish Assessment'}
              </button>
            </form>

            {/* Published Assessments & Submissions List */}
            <div className="space-y-6">
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Published Assessments ({assessments.length})
                </h3>
                {assessments.map((as) => (
                  <div
                    key={as.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">{as.title}</div>
                      <div className="text-[11px] text-slate-500 uppercase">
                        {as.assessment_type} &middot; Max {as.max_score} pts &middot; Weight {as.weight_percent}%
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteAssessment(as.id)}
                      className="px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Student Submissions ({submissions.length})
                </h3>
                {submissions.length === 0 ? (
                  <p className="text-slate-500">No submissions received yet.</p>
                ) : (
                  <div className="space-y-2.5 max-h-96 overflow-y-auto">
                    {submissions.map((sub) => (
                      <div
                        key={sub.id}
                        className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white">
                            {sub.student_name} (<span className="font-mono">{sub.student_code}</span>)
                          </div>
                          <div className="text-slate-500">
                            {sub.assessment_title} &middot;{' '}
                            <strong className="capitalize">{sub.status}</strong>
                            {sub.final_score !== null && sub.final_score !== undefined
                              ? ` · Score ${sub.final_score}/${sub.max_score}`
                              : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setGradingSubmission(sub);
                            setGradeScore(String(sub.final_score ?? sub.auto_score ?? ''));
                            setGradeFeedback(sub.feedback || '');
                            setGradeStatus('graded');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-blue-700 text-white font-bold"
                        >
                          Review &amp; Grade
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. ANNOUNCEMENTS & FACULTY PROFILE */}
      {section === 'instructor_announcements' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-6">
            <form
              onSubmit={handlePostAnnouncement}
              className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Post Cohort Announcement</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={annForm.cohort_id}
                  onChange={(e) => setAnnForm({ ...annForm, cohort_id: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  <option value="">All My Cohorts</option>
                  {cohorts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
                <select
                  value={annForm.priority}
                  onChange={(e) => setAnnForm({ ...annForm, priority: e.target.value as any })}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  <option value="normal">Normal Priority</option>
                  <option value="important">Important</option>
                  <option value="urgent">Urgent Notice</option>
                </select>
              </div>
              <input
                type="text"
                required
                value={annForm.title}
                onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
                placeholder="Announcement Title *"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <textarea
                rows={4}
                required
                value={annForm.message}
                onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })}
                placeholder="Message to students..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={annForm.send_email}
                  onChange={(e) => setAnnForm({ ...annForm, send_email: e.target.checked })}
                />
                <span>Also send SMTP email alert to cohort students</span>
              </label>
              <button
                type="submit"
                disabled={busyAction}
                className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold"
              >
                Publish Announcement
              </button>
            </form>

            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recent Announcements</h3>
              {announcements.slice(0, 6).map((a) => (
                <div key={a.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="font-bold text-slate-900 dark:text-white">{a.title}</div>
                  <p className="text-slate-600 dark:text-slate-300 mt-1">{a.message}</p>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleSaveProfile}
            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
              <UserCheck className="w-4 h-4 text-blue-600" />
              <span>Faculty Profile &amp; Student WhatsApp Contact</span>
            </div>
            {!instructor ? (
              <p className="text-slate-500">
                Administrator account active without a linked instructor record. Manage instructors in Admin Academy LMS.
              </p>
            ) : (
              <>
                <input
                  type="text"
                  required
                  value={profileForm.full_name}
                  onChange={(e) => setProfileForm({ ...profileForm, full_name: e.target.value })}
                  placeholder="Full Name"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={profileForm.phone}
                    onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                    placeholder="Phone Number"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
                  />
                  <input
                    type="text"
                    value={profileForm.whatsapp_number}
                    onChange={(e) => setProfileForm({ ...profileForm, whatsapp_number: e.target.value })}
                    placeholder="WhatsApp Number (e.g. 080...)"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
                  />
                </div>
                <input
                  type="text"
                  value={profileForm.specialization}
                  onChange={(e) => setProfileForm({ ...profileForm, specialization: e.target.value })}
                  placeholder="Specialization (e.g. Full-Stack Web & Cybersecurity)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
                <input
                  type="text"
                  value={profileForm.qualifications}
                  onChange={(e) => setProfileForm({ ...profileForm, qualifications: e.target.value })}
                  placeholder="Qualifications / Certifications"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
                <textarea
                  rows={3}
                  value={profileForm.bio}
                  onChange={(e) => setProfileForm({ ...profileForm, bio: e.target.value })}
                  placeholder="Instructor Bio..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
                >
                  Save Faculty Profile
                </button>
              </>
            )}
          </form>
        </div>
      )}

      {/* GRADING MODAL */}
      {gradingSubmission && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="text-[11px] font-bold uppercase text-blue-700 dark:text-blue-400">
                  {gradingSubmission.assessment_title}
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {gradingSubmission.student_name} ({gradingSubmission.student_code})
                </h3>
              </div>
              <button type="button" onClick={() => setGradingSubmission(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            {gradingSubmission.text_response && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 max-h-40 overflow-y-auto whitespace-pre-line">
                {gradingSubmission.text_response}
              </div>
            )}

            {gradingSubmission.answers && Object.keys(gradingSubmission.answers).length > 0 && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 max-h-40 overflow-y-auto">
                <div className="font-bold text-slate-700 dark:text-slate-300">Question Answers</div>
                {Object.entries(gradingSubmission.answers).map(([k, v]) => (
                  <div key={k} className="text-[11px]">
                    <span className="font-mono text-slate-500">{k}:</span> {String(v)}
                  </div>
                ))}
              </div>
            )}

            {gradingSubmission.attachment_download_url && (
              <button
                type="button"
                onClick={() =>
                  api.downloadProtectedFile(
                    gradingSubmission.attachment_download_url!,
                    gradingSubmission.attachment_name || 'student-submission'
                  )
                }
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Download Attachment ({gradingSubmission.attachment_name})</span>
              </button>
            )}

            <form onSubmit={handleGradeSubmission} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">
                    Score (Max {gradingSubmission.max_score})
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    max={gradingSubmission.max_score}
                    required
                    value={gradeScore}
                    onChange={(e) => setGradeScore(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Outcome Status</label>
                  <select
                    value={gradeStatus}
                    onChange={(e) => setGradeStatus(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="graded">Graded (Final)</option>
                    <option value="returned">Return for Resubmission</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Instructor Feedback</label>
                <textarea
                  rows={3}
                  value={gradeFeedback}
                  onChange={(e) => setGradeFeedback(e.target.value)}
                  placeholder="Constructive evaluation notes for the student..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setGradingSubmission(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold"
                >
                  Save Grade
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
export default InstructorDashboard;
