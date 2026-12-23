/**
 * @file AdminLmsFacultyTab.tsx
 * Admin LMS Faculty & Instructors Registry tab.
 * Supports creating/editing instructor profiles and linking/promoting portal user accounts to 'instructor'.
 */

import React, { useState } from 'react';
import { Edit3, Plus, Trash2, UserCheck, MessageCircle } from 'lucide-react';
import { api } from '../../../lib/api';
import { AcademyInstructor } from '../../../types';

interface PortalUserLite {
  id: string;
  full_name: string;
  email: string;
  phone_number?: string;
  role: string;
  assigned_dashboard?: string;
  status: string;
}

interface AdminLmsFacultyTabProps {
  instructors: AcademyInstructor[];
  portalUsers: PortalUserLite[];
  onRefresh: () => Promise<void>;
  onFeedback: (fb: { type: 'success' | 'error'; message: string }) => void;
}

export const AdminLmsFacultyTab: React.FC<AdminLmsFacultyTabProps> = ({
  instructors,
  portalUsers,
  onRefresh,
  onFeedback,
}) => {
  const [form, setForm] = useState({
    id: '',
    user_id: '',
    full_name: '',
    email: '',
    phone: '',
    whatsapp_number: '',
    specialization: '',
    qualifications: '',
    bio: '',
    status: 'active' as 'active' | 'inactive',
  });
  const [saving, setSaving] = useState(false);

  const resetForm = () =>
    setForm({
      id: '',
      user_id: '',
      full_name: '',
      email: '',
      phone: '',
      whatsapp_number: '',
      specialization: '',
      qualifications: '',
      bio: '',
      status: 'active',
    });

  const handleLinkUserChange = (uid: string) => {
    const matched = portalUsers.find((u) => u.id === uid);
    if (matched) {
      setForm((prev) => ({
        ...prev,
        user_id: uid,
        full_name: prev.full_name || matched.full_name,
        email: prev.email || matched.email,
        phone: prev.phone || matched.phone_number || '',
        whatsapp_number: prev.whatsapp_number || matched.phone_number || '',
      }));
    } else {
      setForm((prev) => ({ ...prev, user_id: uid }));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.full_name.trim() || !form.email.trim()) return;
    setSaving(true);
    try {
      const res = await api.saveAdminLmsInstructor(
        {
          user_id: form.user_id || null,
          full_name: form.full_name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          whatsapp_number: form.whatsapp_number.trim(),
          specialization: form.specialization.trim(),
          qualifications: form.qualifications.trim(),
          bio: form.bio.trim(),
          status: form.status,
        },
        form.id || undefined
      );
      onFeedback({ type: 'success', message: res.message || 'Instructor saved and synced.' });
      resetForm();
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to save instructor profile.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (inst: AcademyInstructor) => {
    try {
      const res = await api.deleteAdminLmsInstructor(inst.id);
      onFeedback({ type: 'success', message: res.message || `Removed ${inst.full_name}.` });
      await onRefresh();
    } catch (err: any) {
      onFeedback({ type: 'error', message: err?.message || 'Unable to remove instructor.' });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
      <form
        onSubmit={handleSave}
        className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <UserCheck className="w-4 h-4 text-blue-600" />
            <span>{form.id ? 'Edit Faculty Member' : 'Add Instructor / Link Account'}</span>
          </h3>
          {form.id && (
            <button type="button" onClick={resetForm} className="text-slate-500 hover:text-slate-800">
              Clear
            </button>
          )}
        </div>

        <div>
          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Link Portal User Account (Optional — auto-promotes to Instructor)
          </label>
          <select
            value={form.user_id}
            onChange={(e) => handleLinkUserChange(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <option value="">-- Standalone / No Login Linked --</option>
            {portalUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name} ({u.email}) — {u.role}
              </option>
            ))}
          </select>
        </div>

        <input
          type="text"
          required
          value={form.full_name}
          onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          placeholder="Instructor Full Name *"
          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        />

        <input
          type="email"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          placeholder="Official Email *"
          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
        />

        <div className="grid grid-cols-2 gap-2.5">
          <input
            type="text"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder="Phone"
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
          />
          <input
            type="text"
            value={form.whatsapp_number}
            onChange={(e) => setForm({ ...form, whatsapp_number: e.target.value })}
            placeholder="WhatsApp"
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono"
          />
        </div>

        <input
          type="text"
          value={form.specialization}
          onChange={(e) => setForm({ ...form, specialization: e.target.value })}
          placeholder="Specialization (e.g. Web Dev & Hardware)"
          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        />

        <input
          type="text"
          value={form.qualifications}
          onChange={(e) => setForm({ ...form, qualifications: e.target.value })}
          placeholder="Qualifications"
          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        />

        <textarea
          rows={2}
          value={form.bio}
          onChange={(e) => setForm({ ...form, bio: e.target.value })}
          placeholder="Short faculty bio..."
          className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        />

        <select
          value={form.status}
          onChange={(e) => setForm({ ...form, status: e.target.value as any })}
          className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
        >
          <option value="active">Active Faculty</option>
          <option value="inactive">Inactive</option>
        </select>

        <button
          type="submit"
          disabled={saving}
          className="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>{saving ? 'Saving...' : form.id ? 'Update Instructor' : 'Save Instructor'}</span>
        </button>
      </form>

      <div className="lg:col-span-2 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Academy Instructors Registry ({instructors.length})
          </h3>
        </div>
        {instructors.length === 0 ? (
          <p className="text-slate-500">
            No instructors registered yet. Add your first faculty member or link a portal user account.
          </p>
        ) : (
          <div className="space-y-3">
            {instructors.map((inst) => (
              <div
                key={inst.id}
                className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-blue-700 dark:text-amber-400">
                      {inst.instructor_code}
                    </span>
                    <span className="font-bold text-sm text-slate-900 dark:text-white">{inst.full_name}</span>
                    <span className="text-[11px] uppercase font-bold text-emerald-700 dark:text-emerald-400">
                      {inst.status}
                    </span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {inst.email} {inst.phone ? `· ${inst.phone}` : ''}
                    {inst.specialization ? ` · ${inst.specialization}` : ''}
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    Cohorts: {inst.cohorts_count ?? 0} &middot; Students: {inst.students_count ?? 0}
                    {inst.user_id ? ' · Portal Login Active' : ' · Unlinked Profile'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {inst.whatsapp_number && (
                    <a
                      href={`https://wa.me/${inst.whatsapp_number.replace(/\D/g, '').replace(/^0/, '234')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400"
                      title="WhatsApp"
                    >
                      <MessageCircle className="w-4 h-4" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        id: inst.id,
                        user_id: inst.user_id || '',
                        full_name: inst.full_name,
                        email: inst.email,
                        phone: inst.phone || '',
                        whatsapp_number: inst.whatsapp_number || '',
                        specialization: inst.specialization || '',
                        qualifications: inst.qualifications || '',
                        bio: inst.bio || '',
                        status: inst.status,
                      })
                    }
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    title="Edit"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(inst)}
                    className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    title="Delete"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
