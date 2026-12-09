/**
 * @file AdminLmsCohortsLabsTab.tsx
 * Admin LMS Cohorts, Practical Training Labs, Workstations & Booking Verification tab.
 */

import React, { useState } from 'react';
import { Calendar, Edit3, Laptop, Plus, Trash2 } from 'lucide-react';
import { api } from '../../../lib/api';
import {
  AcademyCohort,
  AcademyCourse,
  AcademyInstructor,
  AcademyLab,
  AcademyPracticalBooking,
  AcademyWorkstation,
} from '../../../types';

interface AdminLmsCohortsLabsTabProps {
  courses: AcademyCourse[];
  instructors: AcademyInstructor[];
  cohorts: AcademyCohort[];
  labs: AcademyLab[];
  workstations: AcademyWorkstation[];
  bookings: AcademyPracticalBooking[];
  onRefresh: () => Promise<void>;
  onFeedback: (fb: { type: 'success' | 'error'; message: string }) => void;
}

export const AdminLmsCohortsLabsTab: React.FC<AdminLmsCohortsLabsTabProps> = ({
  courses,
  instructors,
  cohorts,
  labs,
  workstations,
  bookings,
  onRefresh,
  onFeedback,
}) => {
  const [cohortForm, setCohortForm] = useState({
    id: '',
    course_id: courses[0]?.id || '',
    instructor_id: '',
    cohort_code: '',
    title: '',
    delivery_mode: 'hybrid' as 'physical' | 'online' | 'hybrid',
    campus_venue: 'Lekki Training Lab',
    online_meeting_link: '',
    schedule_summary: '',
    start_date: '',
    end_date: '',
    capacity: 25,
    status: 'active' as AcademyCohort['status'],
  });

  const [labForm, setLabForm] = useState({
    id: '',
    name: '',
    room_code: '',
    location: 'HAMBAK TECH Lekki Centre',
    capacity: 15,
    equipment_summary: '',
    status: 'active' as AcademyLab['status'],
  });

  const [wsForm, setWsForm] = useState({
    id: '',
    lab_id: labs[0]?.id || '',
    asset_tag: '',
    label: '',
    specs: '',
    status: 'available' as AcademyWorkstation['status'],
  });

  const [busy, setBusy] = useState(false);

  const handleSaveCohort = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cohortForm.course_id || !cohortForm.title.trim()) return;
    setBusy(true);
    try {
      const res = await api.saveAdminLmsCohort(
        {
          course_id: cohortForm.course_id,
          instructor_id: cohortForm.instructor_id || null,
          cohort_code: cohortForm.cohort_code.trim() || undefined,
          title: cohortForm.title.trim(),
          delivery_mode: cohortForm.delivery_mode,
          campus_venue: cohortForm.campus_venue.trim(),
          online_meeting_link: cohortForm.online_meeting_link.trim(),
          schedule_summary: cohortForm.schedule_summary.trim(),
          start_date: cohortForm.start_date || null,
          end_date: cohortForm.end_date || null,
          capacity: Number(cohortForm.capacity) || 25,
          status: cohortForm.status,
        },
        cohortForm.id || undefined
      );
      onFeedback({ type: 'success', message: res.message || 'Cohort saved.' });
      setCohortForm((prev) => ({
        ...prev,
        id: '',
        cohort_code: '',
        title: '',
        online_meeting_link: '',
        schedule_summary: '',
      }));
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to save cohort.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLab = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!labForm.name.trim()) return;
    setBusy(true);
    try {
      const res = await api.saveAdminLmsLab(
        {
          name: labForm.name.trim(),
          room_code: labForm.room_code.trim(),
          location: labForm.location.trim(),
          capacity: Number(labForm.capacity) || 15,
          equipment_summary: labForm.equipment_summary.trim(),
          status: labForm.status,
        },
        labForm.id || undefined
      );
      onFeedback({ type: 'success', message: res.message || 'Practical lab saved.' });
      setLabForm({
        id: '',
        name: '',
        room_code: '',
        location: 'HAMBAK TECH Lekki Centre',
        capacity: 15,
        equipment_summary: '',
        status: 'active',
      });
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to save lab.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWorkstation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsForm.lab_id || !wsForm.label.trim()) return;
    setBusy(true);
    try {
      const res = await api.saveAdminLmsWorkstation(
        {
          lab_id: wsForm.lab_id,
          asset_tag: wsForm.asset_tag.trim(),
          label: wsForm.label.trim(),
          specs: wsForm.specs.trim(),
          status: wsForm.status,
        },
        wsForm.id || undefined
      );
      onFeedback({ type: 'success', message: res.message || 'Workstation saved.' });
      setWsForm((prev) => ({ ...prev, id: '', asset_tag: '', label: '', specs: '' }));
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to save workstation.' });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyBooking = async (bookingId: string, status: 'checked_in' | 'completed' | 'no_show') => {
    setBusy(true);
    try {
      const res = await api.verifyLmsPracticalBooking(bookingId, {
        status,
        completion_notes: status === 'completed' ? 'Verified by Academy Admin' : undefined,
      });
      onFeedback({ type: 'success', message: res.message || 'Lab booking updated.' });
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to update booking.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      {/* COHORTS SECTION */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form
          onSubmit={handleSaveCohort}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-blue-600" />
            <span>{cohortForm.id ? 'Edit Cohort' : 'Create Cohort / Class'}</span>
          </h3>

          <select
            required
            value={cohortForm.course_id || courses[0]?.id || ''}
            onChange={(e) => setCohortForm({ ...cohortForm, course_id: e.target.value })}
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>

          <select
            value={cohortForm.instructor_id}
            onChange={(e) => setCohortForm({ ...cohortForm, instructor_id: e.target.value })}
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">-- Assign Instructor Later --</option>
            {instructors.map((i) => (
              <option key={i.id} value={i.id}>
                {i.full_name} ({i.instructor_code})
              </option>
            ))}
          </select>

          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="text"
              required
              value={cohortForm.title}
              onChange={(e) => setCohortForm({ ...cohortForm, title: e.target.value })}
              placeholder="Cohort Title *"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
            <input
              type="text"
              value={cohortForm.cohort_code}
              onChange={(e) => setCohortForm({ ...cohortForm, cohort_code: e.target.value })}
              placeholder="Code (auto if blank)"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={cohortForm.delivery_mode}
              onChange={(e) => setCohortForm({ ...cohortForm, delivery_mode: e.target.value as any })}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="hybrid">Hybrid</option>
              <option value="physical">Physical</option>
              <option value="online">Online</option>
            </select>
            <select
              value={cohortForm.status}
              onChange={(e) => setCohortForm({ ...cohortForm, status: e.target.value as any })}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="active">Active</option>
              <option value="upcoming">Upcoming</option>
              <option value="completed">Completed</option>
              <option value="archived">Archived</option>
            </select>
          </div>

          <input
            type="text"
            value={cohortForm.campus_venue}
            onChange={(e) => setCohortForm({ ...cohortForm, campus_venue: e.target.value })}
            placeholder="Physical Venue"
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />

          <input
            type="url"
            value={cohortForm.online_meeting_link}
            onChange={(e) => setCohortForm({ ...cohortForm, online_meeting_link: e.target.value })}
            placeholder="Online Class Link (Zoom/Meet)"
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />

          <input
            type="text"
            value={cohortForm.schedule_summary}
            onChange={(e) => setCohortForm({ ...cohortForm, schedule_summary: e.target.value })}
            placeholder="Schedule (e.g. Mon/Wed/Fri 10am-1pm)"
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />

          <div className="grid grid-cols-3 gap-2">
            <input
              type="date"
              value={cohortForm.start_date}
              onChange={(e) => setCohortForm({ ...cohortForm, start_date: e.target.value })}
              className="w-full px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
            <input
              type="date"
              value={cohortForm.end_date}
              onChange={(e) => setCohortForm({ ...cohortForm, end_date: e.target.value })}
              className="w-full px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
            <input
              type="number"
              min={1}
              value={cohortForm.capacity}
              onChange={(e) => setCohortForm({ ...cohortForm, capacity: Number(e.target.value) })}
              placeholder="Seats"
              className="w-full px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-600 text-white font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{cohortForm.id ? 'Update Cohort' : 'Create Cohort'}</span>
          </button>
        </form>

        <div className="lg:col-span-2 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Active Cohorts ({cohorts.length})</h3>
          {cohorts.length === 0 ? (
            <p className="text-slate-500">No cohorts created yet.</p>
          ) : (
            <div className="space-y-2.5">
              {cohorts.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {c.title} &middot; <span className="font-mono text-blue-700 dark:text-blue-400">{c.cohort_code}</span>
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                      {c.course_title} &middot; {c.instructor_name || 'Unassigned Instructor'} &middot; {c.delivery_mode} &middot;{' '}
                      {c.enrolled_count ?? 0}/{c.capacity} enrolled
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCohortForm({
                          id: c.id,
                          course_id: c.course_id,
                          instructor_id: c.instructor_id || '',
                          cohort_code: c.cohort_code,
                          title: c.title,
                          delivery_mode: c.delivery_mode,
                          campus_venue: c.campus_venue || '',
                          online_meeting_link: c.online_meeting_link || '',
                          schedule_summary: c.schedule_summary || '',
                          start_date: c.start_date || '',
                          end_date: c.end_date || '',
                          capacity: c.capacity,
                          status: c.status,
                        })
                      }
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteAdminLmsCohort(c.id);
                        onFeedback({ type: 'success', message: `Deleted cohort ${c.title}.` });
                        await onRefresh();
                      }}
                      className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* PRACTICAL LABS & WORKSTATIONS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Laptop className="w-4 h-4 text-blue-600" />
            <span>Practical Training Labs ({labs.length})</span>
          </h3>
          <form onSubmit={handleSaveLab} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              required
              value={labForm.name}
              onChange={(e) => setLabForm({ ...labForm, name: e.target.value })}
              placeholder="Lab Name *"
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
            <input
              type="text"
              required
              value={labForm.room_code}
              onChange={(e) => setLabForm({ ...labForm, room_code: e.target.value })}
              placeholder="Room Code (e.g. LAB-A) *"
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
            />
            <input
              type="text"
              value={labForm.equipment_summary}
              onChange={(e) => setLabForm({ ...labForm, equipment_summary: e.target.value })}
              placeholder="Equipment Summary"
              className="sm:col-span-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
            <button type="submit" disabled={busy} className="sm:col-span-2 py-2 rounded-xl bg-blue-700 text-white font-bold">
              {labForm.id ? 'Update Lab' : 'Add Practical Lab'}
            </button>
          </form>

          <div className="space-y-2">
            {labs.map((lb) => (
              <div
                key={lb.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between"
              >
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    {lb.name} (<span className="font-mono">{lb.room_code}</span>)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {lb.workstations_count ?? 0} Workstations &middot; {lb.equipment_summary || lb.location}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteAdminLmsLab(lb.id);
                    onFeedback({ type: 'success', message: `Deleted lab ${lb.name}.` });
                    await onRefresh();
                  }}
                  className="text-rose-600 p-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Lab Workstations ({workstations.length})
          </h3>
          <form onSubmit={handleSaveWorkstation} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <select
              required
              value={wsForm.lab_id || labs[0]?.id || ''}
              onChange={(e) => setWsForm({ ...wsForm, lab_id: e.target.value })}
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              {labs.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.room_code})
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={wsForm.asset_tag}
              onChange={(e) => setWsForm({ ...wsForm, asset_tag: e.target.value })}
              placeholder="Asset Tag (e.g. PC-01) *"
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
            />
            <input
              type="text"
              required
              value={wsForm.label}
              onChange={(e) => setWsForm({ ...wsForm, label: e.target.value })}
              placeholder="Workstation Label *"
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
            <input
              type="text"
              value={wsForm.specs}
              onChange={(e) => setWsForm({ ...wsForm, specs: e.target.value })}
              placeholder="Specs (e.g. Core i7 / 16GB / Soldering)"
              className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
            <button type="submit" disabled={busy} className="sm:col-span-2 py-2 rounded-xl bg-blue-700 text-white font-bold">
              Add Workstation
            </button>
          </form>

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {workstations.map((ws) => (
              <div
                key={ws.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between"
              >
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    <span className="font-mono text-blue-700 dark:text-blue-400">{ws.asset_tag}</span> &middot; {ws.label}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {ws.lab_name} &middot; {ws.specs || ws.status}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteAdminLmsWorkstation(ws.id);
                    onFeedback({ type: 'success', message: `Removed workstation ${ws.asset_tag}.` });
                    await onRefresh();
                  }}
                  className="text-rose-600 p-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* PRACTICAL BOOKINGS QUEUE */}
      <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          Student Practical Bookings Oversight ({bookings.length})
        </h3>
        {bookings.length === 0 ? (
          <p className="text-slate-500">No practical lab bookings recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="py-2 pr-3">Student</th>
                  <th className="py-2 pr-3">Lab &amp; Station</th>
                  <th className="py-2 pr-3">Date / Slot</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Verify</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {bookings.map((bk) => (
                  <tr key={bk.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-bold text-slate-900 dark:text-white">{bk.student_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{bk.student_code}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {bk.lab_name} &middot; {bk.asset_tag}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">
                      {bk.booking_date} ({bk.slot_label})
                    </td>
                    <td className="py-2.5 pr-3 font-bold capitalize">{bk.status.replace('_', ' ')}</td>
                    <td className="py-2.5 text-right">
                      {(bk.status === 'booked' || bk.status === 'checked_in') && (
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleVerifyBooking(bk.id, 'completed')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                          >
                            Complete
                          </button>
                          <button
                            type="button"
                            onClick={() => handleVerifyBooking(bk.id, 'no_show')}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-semibold"
                          >
                            No Show
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
