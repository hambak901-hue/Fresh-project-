import React, { useState, useEffect } from 'react';
import {
  Bell,
  BellRing,
  Megaphone,
  Send,
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
  Clock,
  Trash2,
  Plus,
  RefreshCw,
  Check,
  X,
  Ban,
  Calendar,
} from 'lucide-react';
import { api } from '../../lib/api';
import { AdminPushStats } from '../../types';
import { ServiceAvailabilityNotificationsTab } from './ServiceAvailabilityNotificationsTab';

interface AdminAnnouncementItem {
  id: number | string;
  title: string;
  message: string;
  type: string;
  category?: string;
  target_audience?: string;
  target_user_id?: string | null;
  service_category?: string | null;
  scheduled_at?: string | null;
  expires_at?: string | null;
  status?: string;
  is_active: boolean | number;
  start_date?: string;
  end_date?: string;
  created_at: string;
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

interface NotificationManagementProps {
  onUnreadCountChange?: (count: number) => void;
}

export const NotificationManagement: React.FC<NotificationManagementProps> = ({
  onUnreadCountChange,
}) => {
  const [activeTab, setActiveTab] = useState<'incidents' | 'announcements' | 'broadcast' | 'logs'>('incidents');
  const [loading, setLoading] = useState(true);
  const [announcements, setAnnouncements] = useState<AdminAnnouncementItem[]>([]);
  const [broadcasts, setBroadcasts] = useState<any[]>([]);
  const [incidentUnreadCount, setIncidentUnreadCount] = useState<number>(0);
  const [pushStats, setPushStats] = useState<AdminPushStats | null>(null);
  const [metrics, setMetrics] = useState({
    total_in_app: 0,
    unread_in_app: 0,
    total_broadcasts: 0,
    active_announcements: 0,
    email_logs_count: 0,
    sms_logs_count: 0,
    active_push_subscriptions: 0,
    push_sent: 0,
    push_failed: 0,
    push_pending: 0,
  });

  // Announcement modal / editor state
  const [editingAnnouncement, setEditingAnnouncement] = useState<AdminAnnouncementItem | null>(null);
  const [isNewAnnouncementOpen, setIsNewAnnouncementOpen] = useState(false);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementMessage, setAnnouncementMessage] = useState('');
  const [announcementCategory, setAnnouncementCategory] = useState('general');
  const [announcementAudience, setAnnouncementAudience] = useState('all_customers');
  const [announcementServiceCategory, setAnnouncementServiceCategory] = useState('');
  const [announcementScheduledAt, setAnnouncementScheduledAt] = useState('');
  const [announcementExpiresAt, setAnnouncementExpiresAt] = useState('');
  const [announcementActive, setAnnouncementActive] = useState(true);
  const [savingAnnouncement, setSavingAnnouncement] = useState(false);
  const [retryingAnnouncementId, setRetryingAnnouncementId] = useState<string | number | null>(null);
  const [retryingPushId, setRetryingPushId] = useState<string | null>(null);

  // Broadcast composer state
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastChannel, setBroadcastChannel] = useState<'in_app' | 'email' | 'sms' | 'all'>('in_app');
  const [broadcastTargetRole, setBroadcastTargetRole] = useState<'customer' | 'admin' | 'all'>('all');
  const [broadcastUserId, setBroadcastUserId] = useState<string>('');
  const [broadcastType, setBroadcastType] = useState('info');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [overviewRes, announcementsRes, broadcastsRes, pushStatsRes] = await Promise.all([
        api.getAdminNotificationOverview().catch(() => null),
        api.getAdminAnnouncements().catch(() => null),
        api.getAdminBroadcasts().catch(() => null),
        api.getAdminPushStats().catch(() => null),
      ]);

      if (overviewRes && overviewRes.success) {
        setMetrics(prev => ({ ...prev, ...(overviewRes.metrics || {}) }));
        if (overviewRes.push_stats) {
          setPushStats(overviewRes.push_stats);
        }
      }
      if (pushStatsRes && pushStatsRes.success) {
        setPushStats(pushStatsRes);
      }
      if (announcementsRes && announcementsRes.success) {
        setAnnouncements(announcementsRes.announcements || []);
      }
      if (broadcastsRes && broadcastsRes.success) {
        setBroadcasts(broadcastsRes.broadcasts || []);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to load notifications' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleIncidentUnreadChange = (cnt: number) => {
    setIncidentUnreadCount(cnt);
    if (onUnreadCountChange) onUnreadCountChange(cnt);
  };

  const toDatetimeLocalValue = (val?: string | null) => {
    if (!val) return '';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announcementTitle.trim() || !announcementMessage.trim()) return;

    setSavingAnnouncement(true);
    setFeedback(null);
    try {
      const payload = {
        id: editingAnnouncement ? editingAnnouncement.id : undefined,
        title: announcementTitle.trim(),
        message: announcementMessage.trim(),
        category: announcementCategory,
        type: announcementCategory,
        target_audience: announcementAudience,
        service_category: announcementServiceCategory || undefined,
        scheduled_at: announcementScheduledAt ? new Date(announcementScheduledAt).toISOString() : null,
        expires_at: announcementExpiresAt ? new Date(announcementExpiresAt).toISOString() : null,
        is_active: announcementActive ? 1 : 0,
      };
      const res: any = await api.saveAdminAnnouncement(payload);
      if (res && res.success) {
        const failedCount = Number(res.email_delivery?.failed ?? 0);
        const sentCount = Number(res.email_delivery?.sent ?? 0);
        const firstErr =
          Array.isArray(res.email_delivery?.errors) && res.email_delivery.errors.length > 0
            ? ` (${res.email_delivery.errors[0]})`
            : '';
        setFeedback({
          type: sentCount === 0 && failedCount > 0 ? 'error' : 'success',
          message:
            (res.message || (editingAnnouncement ? 'Announcement updated successfully' : 'New announcement published')) +
            (failedCount > 0 ? firstErr : ''),
        });
        setIsNewAnnouncementOpen(false);
        setEditingAnnouncement(null);
        setAnnouncementTitle('');
        setAnnouncementMessage('');
        setAnnouncementCategory('general');
        setAnnouncementAudience('all_customers');
        setAnnouncementServiceCategory('');
        setAnnouncementScheduledAt('');
        setAnnouncementExpiresAt('');
        void loadData();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to save announcement' });
    } finally {
      setSavingAnnouncement(false);
    }
  };

  const handleCancelAnnouncement = async (id: number | string) => {
    try {
      const res = await api.cancelAdminAnnouncement(id);
      if (res && res.success) {
        setFeedback({ type: 'success', message: res.message || 'Announcement cancelled.' });
        void loadData();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to cancel announcement' });
    }
  };

  const handleRetryAnnouncementEmails = async (id: number | string) => {
    setRetryingAnnouncementId(id);
    setFeedback(null);
    try {
      const res: any = await api.retryAdminAnnouncementEmails(id);
      if (res && res.success) {
        const failedCount = Number(res.email_delivery?.failed ?? 0);
        const sentCount = Number(res.email_delivery?.sent ?? 0);
        const firstErr =
          Array.isArray(res.email_delivery?.errors) && res.email_delivery.errors.length > 0
            ? ` Error: ${res.email_delivery.errors[0]}`
            : '';
        setFeedback({
          type: sentCount === 0 && failedCount > 0 ? 'error' : 'success',
          message: (res.message || 'Email retry finished.') + (failedCount > 0 ? firstErr : ''),
        });
        void loadData();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to retry failed announcement emails' });
    } finally {
      setRetryingAnnouncementId(null);
    }
  };

  const handleDeleteAnnouncement = async (id: number | string) => {
    if (!confirm('Are you sure you want to delete this announcement?')) return;
    try {
      const res = await api.deleteAdminAnnouncement(id);
      if (res && res.success) {
        setFeedback({ type: 'success', message: 'Announcement deleted successfully' });
        void loadData();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to delete announcement' });
    }
  };

  const handleRetryPush = async (id: string) => {
    setRetryingPushId(id);
    try {
      const res = await api.retryAdminPushDelivery(id);
      setFeedback({
        type: res.status === 'sent' ? 'success' : 'error',
        message: res.message || `Push delivery status: ${res.status}`,
      });
      void loadData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to retry push delivery' });
    } finally {
      setRetryingPushId(null);
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastTitle.trim() || !broadcastMessage.trim()) return;

    setSendingBroadcast(true);
    setFeedback(null);
    try {
      const res: any = await api.sendAdminBroadcast({
        title: broadcastTitle.trim(),
        message: broadcastMessage.trim(),
        channel: broadcastChannel,
        target_role: broadcastTargetRole,
        user_id: broadcastUserId.trim() ? broadcastUserId.trim() : null,
        type: broadcastType,
      });

      if (res && res.success) {
        const failedCount = Number(res.email_delivery?.failed ?? 0);
        const sentCount = Number(res.email_delivery?.sent ?? 0);
        const firstErr =
          Array.isArray(res.email_delivery?.errors) && res.email_delivery.errors.length > 0
            ? ` Email error: ${res.email_delivery.errors[0]}`
            : '';
        setFeedback({
          type: sentCount === 0 && failedCount > 0 ? 'error' : 'success',
          message: `Broadcast transmitted successfully to ${res.recipient_count || 'all'} targeted recipients.${
            failedCount > 0 ? ` (${sentCount} emails sent, ${failedCount} failed${firstErr})` : ''
          }`,
        });
        setBroadcastTitle('');
        setBroadcastMessage('');
        setBroadcastUserId('');
        void loadData();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to transmit broadcast' });
    } finally {
      setSendingBroadcast(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-50 dark:bg-cyan-500/10 border border-cyan-200 dark:border-cyan-500/20 text-cyan-700 dark:text-cyan-400 text-xs font-semibold uppercase tracking-wider mb-2">
            <Bell className="w-3.5 h-3.5" />
            Notification Administration &bull; Stage 8
          </div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Notification System, Incidents &amp; Broadcasts
          </h2>
          <p className="text-slate-600 dark:text-slate-400 text-xs sm:text-sm mt-1">
            Monitor automatic service outage alerts, schedule announcements, transmit omni-channel broadcasts, and track Web Push deliveries.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium rounded-xl flex items-center gap-2 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingAnnouncement(null);
              setAnnouncementTitle('');
              setAnnouncementMessage('');
              setAnnouncementCategory('general');
              setAnnouncementAudience('all_customers');
              setAnnouncementServiceCategory('');
              setAnnouncementScheduledAt('');
              setAnnouncementExpiresAt('');
              setAnnouncementActive(true);
              setIsNewAnnouncementOpen(true);
            }}
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-xl flex items-center gap-2 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Announcement</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl flex items-center justify-between text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
              : 'bg-red-500/10 border border-red-500/30 text-red-400'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Metrics Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-xl">
          <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">In-App Alerts</p>
          <p className="text-xl font-bold text-slate-900 dark:text-white mt-1">{metrics.total_in_app}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-xl">
          <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Unread Alerts</p>
          <p className="text-xl font-bold text-amber-700 dark:text-amber-400 mt-1">{metrics.unread_in_app}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-xl">
          <p className="text-[11px] font-medium text-indigo-700 dark:text-indigo-400">Broadcasts Sent</p>
          <p className="text-xl font-bold text-indigo-700 dark:text-indigo-400 mt-1">{metrics.total_broadcasts}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-xl">
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">Active Banners</p>
          <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">{metrics.active_announcements}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-xl">
          <p className="text-[11px] font-medium text-cyan-700 dark:text-cyan-400">Email Dispatches</p>
          <p className="text-xl font-bold text-cyan-700 dark:text-cyan-400 mt-1">{metrics.email_logs_count}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-xl">
          <p className="text-[11px] font-medium text-purple-700 dark:text-purple-400">SMS Outbox</p>
          <p className="text-xl font-bold text-purple-700 dark:text-purple-400 mt-1">{metrics.sms_logs_count}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-xl">
          <p className="text-[11px] font-medium text-blue-700 dark:text-blue-400">Push Devices</p>
          <p className="text-xl font-bold text-blue-700 dark:text-blue-400 mt-1">
            {pushStats?.subscriptions?.active ?? metrics.active_push_subscriptions ?? 0}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-xl">
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">Push Sent / Fail</p>
          <p className="text-xl font-bold text-slate-900 dark:text-white mt-1 font-mono text-base">
            {pushStats?.deliveries?.sent ?? metrics.push_sent ?? 0}
            <span className="text-rose-500 text-xs">/{pushStats?.deliveries?.failed ?? metrics.push_failed ?? 0}</span>
          </p>
        </div>
      </div>

      {/* Tab Switcher */}
      <div className="flex flex-wrap border-b border-slate-200 dark:border-slate-800 gap-4 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab('incidents')}
          className={`pb-3 px-1 border-b-2 transition flex items-center gap-2 ${
            activeTab === 'incidents'
              ? 'border-indigo-500 text-slate-900 dark:text-white'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <ShieldAlert className="w-4 h-4 text-rose-500" />
          <span>Service Incidents &amp; Alerts</span>
          {incidentUnreadCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-mono">
              {incidentUnreadCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('announcements')}
          className={`pb-3 px-1 border-b-2 transition flex items-center gap-2 ${
            activeTab === 'announcements'
              ? 'border-indigo-500 text-slate-900 dark:text-white'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Megaphone className="w-4 h-4" />
          <span>Announcements &amp; Banners ({announcements.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('broadcast')}
          className={`pb-3 px-1 border-b-2 transition flex items-center gap-2 ${
            activeTab === 'broadcast'
              ? 'border-indigo-500 text-slate-900 dark:text-white'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Send className="w-4 h-4" />
          <span>Transmit Broadcast</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('logs')}
          className={`pb-3 px-1 border-b-2 transition flex items-center gap-2 ${
            activeTab === 'logs'
              ? 'border-indigo-500 text-slate-900 dark:text-white'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Delivery Logs &amp; Web Push ({broadcasts.length})</span>
        </button>
      </div>

      {/* Tab 0: Service Incidents & Alerts */}
      {activeTab === 'incidents' && (
        <ServiceAvailabilityNotificationsTab onUnreadChange={handleIncidentUnreadChange} />
      )}

      {/* Tab 1: Announcements */}
      {activeTab === 'announcements' && (
        <div className="space-y-4">
          {announcements.length === 0 ? (
            <div className="p-12 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-slate-600 dark:text-slate-400 space-y-2">
              <Megaphone className="w-8 h-8 mx-auto text-slate-600" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">No Public Announcements</p>
              <p className="text-xs">Create announcement banners to notify customers on landing pages and their dashboard.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {announcements.map(ann => {
                const statusVal = (ann.status || (ann.is_active ? 'published' : 'draft')).toLowerCase();
                return (
                  <div
                    key={ann.id}
                    className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col justify-between space-y-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25">
                          {ann.category || ann.type || 'general'}
                        </span>

                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            statusVal === 'published'
                              ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                              : statusVal === 'scheduled'
                                ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                : statusVal === 'cancelled'
                                  ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-500'
                          }`}
                        >
                          {statusVal}
                        </span>
                      </div>

                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">{ann.title}</h4>
                      <p className="text-xs text-slate-700 dark:text-slate-300 mt-1.5 leading-relaxed">{ann.message}</p>
                      <div className="flex flex-wrap items-center gap-2 mt-3 text-[10px] font-mono">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          Audience: {ann.target_audience || 'all_customers'}
                        </span>
                        {ann.service_category && (
                          <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300">
                            Service: {ann.service_category}
                          </span>
                        )}
                        {ann.scheduled_at && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3" />
                            {new Date(ann.scheduled_at).toLocaleString('en-NG')}
                          </span>
                        )}
                        {ann.email_stats && (
                          <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/20">
                            Emails Sent: {ann.email_stats.sent_count}
                            {ann.email_stats.failed_count > 0 ? ` • Failed: ${ann.email_stats.failed_count}` : ''}
                          </span>
                        )}
                        {ann.in_app_stats && ann.in_app_stats.delivered > 0 && (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                            Read: {ann.in_app_stats.read}/{ann.in_app_stats.delivered}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs">
                      <span className="text-[10px] text-slate-600 dark:text-slate-500">
                        {new Date(ann.created_at).toLocaleDateString()}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!!ann.email_stats?.failed_count && (
                          <button
                            type="button"
                            onClick={() => void handleRetryAnnouncementEmails(ann.id)}
                            disabled={retryingAnnouncementId === ann.id}
                            className="px-2.5 py-1 text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-lg text-xs transition flex items-center gap-1"
                          >
                            <RefreshCw className={`w-3 h-3 ${retryingAnnouncementId === ann.id ? 'animate-spin' : ''}`} />
                            <span>Retry Emails</span>
                          </button>
                        )}
                        {(statusVal === 'scheduled' || statusVal === 'published') && (
                          <button
                            type="button"
                            onClick={() => void handleCancelAnnouncement(ann.id)}
                            className="px-2 py-1 text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 rounded-lg text-xs flex items-center gap-1"
                            title="Cancel announcement"
                          >
                            <Ban className="w-3 h-3" />
                            <span>Cancel</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAnnouncement(ann);
                            setAnnouncementTitle(ann.title);
                            setAnnouncementMessage(ann.message);
                            setAnnouncementCategory(ann.category || ann.type || 'general');
                            setAnnouncementAudience(ann.target_audience || 'all_customers');
                            setAnnouncementServiceCategory(ann.service_category || '');
                            setAnnouncementScheduledAt(toDatetimeLocalValue(ann.scheduled_at));
                            setAnnouncementExpiresAt(toDatetimeLocalValue(ann.expires_at));
                            setAnnouncementActive(!!ann.is_active);
                            setIsNewAnnouncementOpen(true);
                          }}
                          className="px-2.5 py-1 text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg text-xs transition"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAnnouncement(ann.id)}
                          className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-red-400 bg-slate-100 dark:bg-slate-800 hover:bg-red-500/20 rounded-lg transition"
                          title="Delete Announcement"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Broadcast Composer */}
      {activeTab === 'broadcast' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-3xl space-y-5">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Transmit Mass Notification Broadcast</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Send high-priority notifications to all registered customers or specific user accounts across chosen transmission channels.
            </p>
          </div>

          <form onSubmit={handleSendBroadcast} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Transmission Channel
                </label>
                <select
                  value={broadcastChannel}
                  onChange={e => setBroadcastChannel(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="in_app">In-App &amp; Push</option>
                  <option value="email">Email Notification</option>
                  <option value="sms">SMS Gateway</option>
                  <option value="all">All Channels (Omni)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Target Audience
                </label>
                <select
                  value={broadcastTargetRole}
                  onChange={e => setBroadcastTargetRole(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="all">All Users (Customers &amp; Staff)</option>
                  <option value="customer">Customers Only</option>
                  <option value="admin">Admins &amp; Staff Only</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notification Priority
                </label>
                <select
                  value={broadcastType}
                  onChange={e => setBroadcastType(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="info">General Info (Blue)</option>
                  <option value="success">Success / Milestone (Green)</option>
                  <option value="warning">Warning / Maintenance (Amber)</option>
                  <option value="alert">Critical Security Alert (Red)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Target User ID{' '}
                <span className="text-slate-600 dark:text-slate-500 font-normal">
                  (Optional &bull; Leave empty to broadcast to entire group)
                </span>
              </label>
              <input
                type="text"
                placeholder="Optional User UUID (leave empty for group)"
                value={broadcastUserId}
                onChange={e => setBroadcastUserId(e.target.value)}
                className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-indigo-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Broadcast Title
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Scheduled Network Maintenance Notice"
                value={broadcastTitle}
                onChange={e => setBroadcastTitle(e.target.value)}
                className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-indigo-500 font-medium"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Broadcast Body Message
              </label>
              <textarea
                rows={4}
                required
                placeholder="Detail the announcement, instructions, or operational notice clearly..."
                value={broadcastMessage}
                onChange={e => setBroadcastMessage(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:border-indigo-500 resize-none leading-relaxed"
              />
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={sendingBroadcast}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-xl flex items-center gap-2 transition disabled:opacity-50"
              >
                {sendingBroadcast ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>Dispatch Broadcast Now</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Tab 3: Broadcast Logs & Web Push Delivery Monitoring */}
      {activeTab === 'logs' && (
        <div className="space-y-6">
          {/* Web Push Delivery Monitoring */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Web Push Subscriptions &amp; Delivery Queue
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span
                  className={`px-2 py-0.5 rounded font-bold ${
                    pushStats?.vapid_ready
                      ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  VAPID: {pushStats?.vapid_ready ? 'READY' : 'NOT CONFIGURED'}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  Android: {pushStats?.subscriptions?.android ?? 0}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  iOS: {pushStats?.subscriptions?.ios ?? 0}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                  Desktop: {pushStats?.subscriptions?.desktop ?? 0}
                </span>
              </div>
            </div>

            {!pushStats || pushStats.recent_errors.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No failed or expired Web Push deliveries recorded.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 text-[11px] uppercase border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4">Title / Category</th>
                      <th className="py-2.5 px-3">User ID</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Error</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {pushStats.recent_errors.map(err => (
                      <tr key={err.id}>
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-slate-900 dark:text-white">{err.title}</p>
                          <p className="text-[10px] font-mono text-slate-500">{err.category}</p>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">{err.user_id}</td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 font-bold">
                            {err.status} ({err.http_status})
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-rose-600 dark:text-rose-300 max-w-xs truncate">
                          {err.error_message || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {err.status === 'failed' && (
                            <button
                              type="button"
                              disabled={retryingPushId === err.id}
                              onClick={() => void handleRetryPush(err.id)}
                              className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] font-semibold"
                            >
                              {retryingPushId === err.id ? 'Retrying...' : 'Retry Push'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Broadcast History */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Broadcast Delivery History</h3>
              <span className="text-xs text-slate-600 dark:text-slate-400">
                Total Transmissions: {broadcasts.length}
              </span>
            </div>

            {broadcasts.length === 0 ? (
              <div className="p-12 text-center text-slate-600 dark:text-slate-400 text-xs">
                No previous broadcasts logged. Transmitted messages will appear here.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 text-[11px] font-semibold uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Title</th>
                      <th className="py-3 px-4">Channel</th>
                      <th className="py-3 px-4">Target</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Recipients</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                    {broadcasts.map((b, idx) => (
                      <tr key={b.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{b.title}</td>
                        <td className="py-3 px-4 uppercase text-[10px] font-mono text-indigo-700 dark:text-indigo-400">
                          {b.channel || 'IN-APP'}
                        </td>
                        <td className="py-3 px-4 capitalize text-slate-600 dark:text-slate-400">
                          {b.target_role || 'All'}
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {b.type || 'info'}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono">{b.recipient_count ?? 'All Active'}</td>
                        <td className="py-3 px-4">
                          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold">
                            <Check className="w-3 h-3" /> Delivered
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-500 font-mono text-[11px]">
                          {b.created_at ? new Date(b.created_at).toLocaleString() : 'Recent'}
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

      {/* New / Edit Announcement Modal */}
      {isNewAnnouncementOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl my-8">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingAnnouncement ? 'Edit Announcement' : 'Publish / Schedule Announcement'}
              </h3>
              <button
                type="button"
                onClick={() => setIsNewAnnouncementOpen(false)}
                className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAnnouncement} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Announcement Title
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. New Telecom Services Now Active"
                  value={announcementTitle}
                  onChange={e => setAnnouncementTitle(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Message Content
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="Enter notice details visible to customers..."
                  value={announcementMessage}
                  onChange={e => setAnnouncementMessage(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500 resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={announcementCategory}
                    onChange={e => setAnnouncementCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="general">General Announcement</option>
                    <option value="service_availability">Service Availability</option>
                    <option value="service_outage">Service Outage</option>
                    <option value="service_restoration">Service Restoration</option>
                    <option value="maintenance">Scheduled Maintenance</option>
                    <option value="update">Platform Update</option>
                    <option value="promotional">Promotional Offer</option>
                    <option value="security">Security Advisory</option>
                    <option value="emergency">Emergency Notice</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Target Audience
                  </label>
                  <select
                    value={announcementAudience}
                    onChange={e => setAnnouncementAudience(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="all_customers">All Active Customers</option>
                    <option value="tier_1">Tier 1 Customers Only</option>
                    <option value="tier_2">Tier 2 KYC Verified Only</option>
                    <option value="tier_3">Tier 3 Enterprise Only</option>
                    <option value="verified_kyc">All Verified KYC Customers</option>
                    <option value="pending_kyc">Pending KYC Customers</option>
                    <option value="all_users">All Users (Customers &amp; Staff)</option>
                    <option value="admins">Admins &amp; Staff Only</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Service Filter (Optional)
                  </label>
                  <select
                    value={announcementServiceCategory}
                    onChange={e => setAnnouncementServiceCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">All Services</option>
                    <option value="airtime">Airtime Customers</option>
                    <option value="data">Data Customers</option>
                    <option value="cable">Cable TV Customers</option>
                    <option value="electricity">Electricity Customers</option>
                    <option value="exam">Exam PIN Customers</option>
                    <option value="bulksms">Bulk SMS Customers</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Schedule At (Optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={announcementScheduledAt}
                    onChange={e => setAnnouncementScheduledAt(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Expires At (Optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={announcementExpiresAt}
                    onChange={e => setAnnouncementExpiresAt(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={announcementActive}
                    onChange={e => setAnnouncementActive(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-slate-50 dark:bg-slate-950"
                  />
                  <span>Publish active (delivers to Dashboards, Emails &amp; Push devices unless scheduled)</span>
                </label>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewAnnouncementOpen(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAnnouncement}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {savingAnnouncement && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {editingAnnouncement
                      ? 'Save Changes'
                      : announcementScheduledAt
                        ? 'Schedule Announcement'
                        : 'Publish Announcement'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
