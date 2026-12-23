/**
 * @file AdminLmsReportsTab.tsx
 * Admin LMS Reports, Analytics CSV/Print Export & Academy Announcements Broadcast tab.
 */

import React, { useState } from 'react';
import { BarChart3, Download, Megaphone, Printer, Trash2 } from 'lucide-react';
import { api } from '../../../lib/api';
import { AcademyAnnouncement, AcademyCohort, AcademyCourse, AcademyReportSummary } from '../../../types';

interface AdminLmsReportsTabProps {
  reports: AcademyReportSummary | null;
  courses: AcademyCourse[];
  cohorts: AcademyCohort[];
  announcements: AcademyAnnouncement[];
  onRefresh: () => Promise<void>;
  onFeedback: (fb: { type: 'success' | 'error'; message: string }) => void;
}

function formatNaira(n: number | null | undefined): string {
  return `₦${Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const AdminLmsReportsTab: React.FC<AdminLmsReportsTabProps> = ({
  reports,
  courses,
  cohorts,
  announcements,
  onRefresh,
  onFeedback,
}) => {
  const [annForm, setAnnForm] = useState({
    course_id: '',
    cohort_id: '',
    target_role: 'all' as 'all' | 'student' | 'instructor',
    title: '',
    message: '',
    priority: 'normal' as 'normal' | 'important' | 'urgent',
    send_email: true,
  });
  const [posting, setPosting] = useState(false);

  const exportCsvReport = () => {
    if (!reports) return;
    const rows: string[] = [
      'Section,Metric,Value',
      `Tuition,Total Billed,${reports.tuition_summary.total_billed}`,
      `Tuition,Total Collected,${reports.tuition_summary.total_collected}`,
      `Tuition,Outstanding Balance,${reports.tuition_summary.total_outstanding}`,
      `Tuition,Pending Verifications,${reports.tuition_summary.pending_verifications}`,
      `Academics,Average Attendance %,${reports.attendance_average_percent}`,
      `Academics,Average Lesson Progress %,${reports.progress_average_percent}`,
      `Academics,Certificates Issued,${reports.certificates_issued}`,
      `Academics,Certificates Revoked,${reports.certificates_revoked}`,
      `Practicals,Bookings Completed,${reports.practical_bookings_completed}`,
      '',
      'Course Title,Total Enrolled,Active,Graduated',
    ];
    reports.enrollment_by_course.forEach((row) => {
      rows.push(`"${row.title.replace(/"/g, '""')}",${row.enrolled_count},${row.active_count},${row.graduated_count}`);
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `htda-academy-lms-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annForm.title.trim() || !annForm.message.trim()) return;
    setPosting(true);
    try {
      const res = await api.postAdminLmsAnnouncement({
        course_id: annForm.course_id || null,
        cohort_id: annForm.cohort_id || null,
        target_role: annForm.target_role,
        title: annForm.title.trim(),
        message: annForm.message.trim(),
        priority: annForm.priority,
        send_email: annForm.send_email,
      });
      onFeedback({ type: 'success', message: res.message || 'Announcement dispatched.' });
      setAnnForm({
        course_id: '',
        cohort_id: '',
        target_role: 'all',
        title: '',
        message: '',
        priority: 'normal',
        send_email: true,
      });
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to post announcement.' });
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {reports && (
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4 text-blue-600" />
                <span>Live Academy Analytics &amp; Financial Report</span>
              </h3>
              <p className="text-slate-500">Real-time aggregate metrics across admissions, tuition ledgers, attendance, practicals &amp; certificates.</p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={exportCsvReport}
                className="px-3.5 py-2 rounded-xl bg-blue-700 text-white font-bold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Summary</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Tuition Collected / Billed</div>
              <div className="text-lg font-extrabold text-emerald-700 dark:text-emerald-400 mt-1">
                {formatNaira(reports.tuition_summary.total_collected)}
              </div>
              <div className="text-[11px] text-slate-500">Billed: {formatNaira(reports.tuition_summary.total_billed)}</div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Outstanding Tuition</div>
              <div className="text-lg font-extrabold text-amber-600 dark:text-amber-400 mt-1">
                {formatNaira(reports.tuition_summary.total_outstanding)}
              </div>
              <div className="text-[11px] text-slate-500">
                {reports.tuition_summary.pending_verifications} pending transfer verifications
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Attendance &amp; Progress Avg</div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-1">
                {reports.attendance_average_percent.toFixed(1)}% &middot; {reports.progress_average_percent.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500">Practical completions: {reports.practical_bookings_completed}</div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Certificates Issued</div>
              <div className="text-lg font-extrabold text-blue-700 dark:text-blue-400 mt-1">
                {reports.certificates_issued}
              </div>
              <div className="text-[11px] text-slate-500">{reports.certificates_revoked} revoked</div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="py-2 pr-3">Programme</th>
                  <th className="py-2 pr-3 text-right">Enrolled</th>
                  <th className="py-2 pr-3 text-right">Active</th>
                  <th className="py-2 text-right">Graduated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {reports.enrollment_by_course.map((row) => (
                  <tr key={row.course_id}>
                    <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">{row.title}</td>
                    <td className="py-2 pr-3 text-right font-mono">{row.enrolled_count}</td>
                    <td className="py-2 pr-3 text-right font-mono">{row.active_count}</td>
                    <td className="py-2 text-right font-mono">{row.graduated_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ANNOUNCEMENTS COMPOSER */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handlePostAnnouncement}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Megaphone className="w-4 h-4 text-amber-600" />
            <span>Broadcast Academy Announcement</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              value={annForm.target_role}
              onChange={(e) => setAnnForm({ ...annForm, target_role: e.target.value as any })}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="all">Students &amp; Instructors</option>
              <option value="student">Students Only</option>
              <option value="instructor">Instructors Only</option>
            </select>
            <select
              value={annForm.course_id}
              onChange={(e) => setAnnForm({ ...annForm, course_id: e.target.value })}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="">All Courses</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
            <select
              value={annForm.cohort_id}
              onChange={(e) => setAnnForm({ ...annForm, cohort_id: e.target.value })}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="">All Cohorts</option>
              {cohorts.map((coh) => (
                <option key={coh.id} value={coh.id}>
                  {coh.title}
                </option>
              ))}
            </select>
          </div>

          <input
            type="text"
            required
            value={annForm.title}
            onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
            placeholder="Announcement Headline *"
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />

          <textarea
            rows={3}
            required
            value={annForm.message}
            onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })}
            placeholder="Announcement content..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={annForm.send_email}
                onChange={(e) => setAnnForm({ ...annForm, send_email: e.target.checked })}
              />
              <span>Dispatch SMTP Email Notifications</span>
            </label>
            <button
              type="submit"
              disabled={posting}
              className="px-5 py-2 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold"
            >
              {posting ? 'Sending...' : 'Publish Notice'}
            </button>
          </div>
        </form>

        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Published Announcements ({announcements.length})
          </h3>
          <div className="space-y-2.5 max-h-80 overflow-y-auto">
            {announcements.map((a) => (
              <div
                key={a.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2"
              >
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">{a.title}</div>
                  <p className="text-slate-600 dark:text-slate-300 mt-1">{a.message}</p>
                  <div className="text-[10px] text-slate-400 mt-1 font-mono uppercase">
                    {a.target_role} &middot; {a.created_at?.slice(0, 16).replace('T', ' ')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteAdminLmsAnnouncement(a.id);
                    onFeedback({ type: 'success', message: 'Announcement removed.' });
                    await onRefresh();
                  }}
                  className="text-rose-600 p-1 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
