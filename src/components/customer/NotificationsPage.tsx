import React, { useState, useEffect } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  CheckCircle2,
  AlertTriangle,
  Info,
  AlertCircle,
  Megaphone,
  RefreshCw,
  Volume2,
  VolumeX,
  SlidersHorizontal,
  Send,
  Smartphone,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { AnnouncementItem, CustomerPushDevice, NotificationItem } from '../../types';
import {
  formatRelativeTime,
  getNotificationCategoryMeta,
  isAppleMobile,
  isNotificationSoundMuted,
  isStandalonePwa,
  isWebPushSupported,
  playNotificationChime,
  setNotificationSoundMuted,
  urlBase64ToUint8Array,
} from '../../lib/notificationAlerts';
import {
  hasNativePermissionBridge,
  requestAndroidNativePermission,
} from '../../lib/hacos/mediaPermissions';

const CATEGORY_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Categories' },
  { id: 'wallet', label: 'Wallet' },
  { id: 'airtime', label: 'Airtime' },
  { id: 'data', label: 'Data' },
  { id: 'transaction', label: 'Transactions' },
  { id: 'refund', label: 'Refunds' },
  { id: 'service_availability', label: 'Service Status' },
  { id: 'announcement', label: 'Announcements' },
  { id: 'security', label: 'Security' },
  { id: 'account', label: 'Account' },
  { id: 'academy', label: 'Academy' },
];

export function NotificationsPage() {
  const { user, refreshUser } = useAuth();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'all' | 'unread' | 'announcements'>('all');
  const [filterCategory, setFilterCategory] = useState<string>('all');

  // Sound & Push Controls
  const [soundMuted, setSoundMuted] = useState<boolean>(() => isNotificationSoundMuted());
  const [pushSupported] = useState<boolean>(() => isWebPushSupported());
  const [pushSubscribed, setPushSubscribed] = useState<boolean>(false);
  const [pushActiveCount, setPushActiveCount] = useState<number>(0);
  const [pushDevices, setPushDevices] = useState<CustomerPushDevice[]>([]);
  const [pushPublicKey, setPushPublicKey] = useState<string>('');
  const [pushBusy, setPushBusy] = useState<boolean>(false);
  const [testingPush, setTestingPush] = useState<boolean>(false);
  const [pushFeedback, setPushFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Preferences Panel
  const [showPrefs, setShowPrefs] = useState<boolean>(false);
  const [savingPrefs, setSavingPrefs] = useState<boolean>(false);
  const [prefs, setPrefs] = useState({
    email_notifications:
      user?.notification_preferences?.email_notifications ??
      user?.notification_preferences?.email_alerts ??
      true,
    email_alerts:
      user?.notification_preferences?.email_notifications ??
      user?.notification_preferences?.email_alerts ??
      true,
    transaction_receipts: user?.notification_preferences?.transaction_receipts ?? true,
    security_warnings: true,
    push_enabled: user?.notification_preferences?.push_enabled ?? true,
    sound_enabled: user?.notification_preferences?.sound_enabled ?? true,
    announcement_alerts: user?.notification_preferences?.announcement_alerts ?? true,
    promotional_alerts: user?.notification_preferences?.promotional_alerts ?? true,
    academy_alerts: user?.notification_preferences?.academy_alerts ?? true,
  });

  useEffect(() => {
    if (user?.notification_preferences) {
      const emailEnabled =
        user.notification_preferences.email_notifications ??
        user.notification_preferences.email_alerts ??
        true;
      setPrefs(prev => ({
        ...prev,
        ...user.notification_preferences,
        email_notifications: emailEnabled,
        email_alerts: emailEnabled,
        security_warnings: true,
      }));
    }
  }, [user?.notification_preferences]);

  const fetchPushStatus = async () => {
    if (!pushSupported) return;
    try {
      const res = await api.getCustomerPushStatus();
      if (res) {
        setPushSubscribed(Boolean(res.subscribed));
        setPushActiveCount(Number(res.active_count || 0));
        setPushDevices(Array.isArray(res.devices) ? res.devices : []);
        if (res.public_key) setPushPublicKey(res.public_key);
      }
    } catch {
      // Ignore push status read failure
    }
  };

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [notifRes, summaryRes] = await Promise.all([
        api.getCustomerNotifications(80),
        api.getCustomerSummary(),
      ]);
      if (notifRes?.notifications) {
        setNotifications(notifRes.notifications);
      }
      if (summaryRes?.announcements) {
        setAnnouncements(summaryRes.announcements);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAll();
    void fetchPushStatus();
  }, []);

  const handleMarkAsRead = async (id: string) => {
    try {
      await api.markNotificationRead(id);
      setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read: true } : n)));
      window.dispatchEvent(new CustomEvent('hambak:notifications-updated'));
    } catch (e) {
      console.error(e);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications(prev => prev.map(n => ({ ...n, read: true })));
      window.dispatchEvent(new CustomEvent('hambak:notifications-updated'));
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !soundMuted;
    setSoundMuted(nextMuted);
    setNotificationSoundMuted(nextMuted);
    if (!nextMuted) {
      playNotificationChime(true);
    }
  };

  const handleEnablePush = async () => {
    if (!pushSupported) return;
    setPushBusy(true);
    setPushFeedback(null);
    try {
      if (hasNativePermissionBridge()) {
        const statuses = await requestAndroidNativePermission('notifications');
        if (statuses && statuses.notifications && statuses.notifications !== 'granted') {
          setPushFeedback({
            type: 'error',
            text: 'Android notification permission was denied. Enable notifications in Android Settings → Apps → HAMBAKTECH → Permissions.',
          });
          return;
        }
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setPushFeedback({
          type: 'error',
          text: 'Browser notification permission was denied. Enable notifications in your browser site settings.',
        });
        return;
      }
      let pubKey = pushPublicKey;
      if (!pubKey) {
        const keyRes = await api.getPushVapidPublicKey();
        pubKey = keyRes?.public_key || '';
      }
      if (!pubKey) {
        throw new Error('Push VAPID public key is unavailable on the server.');
      }
      const reg = await navigator.serviceWorker.ready;
      const existingSub = await reg.pushManager.getSubscription();
      const sub =
        existingSub ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(pubKey),
        }));
      const subJson = sub.toJSON();
      const res = await api.subscribeCustomerPush({
        endpoint: subJson.endpoint || sub.endpoint,
        keys: {
          p256dh: subJson.keys?.p256dh || '',
          auth: subJson.keys?.auth || '',
        },
        contentEncoding: 'aes128gcm',
      });
      setPushSubscribed(true);
      setPushActiveCount(Number(res.active_count || 1));
      await fetchPushStatus();
      playNotificationChime(true);
      setPushFeedback({
        type: 'success',
        text: res.message || 'Browser push notifications are now active on this device.',
      });
    } catch (err: any) {
      setPushFeedback({
        type: 'error',
        text: err?.message || 'Unable to enable Web Push alerts right now.',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushFeedback(null);
    try {
      let endpoint: string | undefined;
      if (pushSupported) {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          endpoint = sub.endpoint;
          await sub.unsubscribe().catch(() => {});
        }
      }
      const res = await api.unsubscribeCustomerPush(endpoint);
      setPushActiveCount(Number(res.active_count || 0));
      setPushSubscribed(Number(res.active_count || 0) > 0);
      await fetchPushStatus();
      setPushFeedback({
        type: 'success',
        text: res.message || 'Push notifications disabled for this device.',
      });
    } catch (err: any) {
      setPushFeedback({
        type: 'error',
        text: err?.message || 'Failed to disable push alerts.',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    setTestingPush(true);
    setPushFeedback(null);
    try {
      const res = await api.sendCustomerTestPush();
      const sentCount = Number(res?.sent ?? res?.push_delivery?.sent ?? 0);
      playNotificationChime(true);
      await fetchAll();
      window.dispatchEvent(new CustomEvent('hambak:notifications-updated'));
      setPushFeedback({
        type: 'success',
        text:
          sentCount > 0
            ? `Test notification sent (${sentCount} push delivery${sentCount === 1 ? '' : 's'} dispatched).`
            : 'In-app test notification added. Enable Browser Push to receive background OS alerts too.',
      });
    } catch (err: any) {
      setPushFeedback({
        type: 'error',
        text: err?.message || 'Unable to dispatch test notification.',
      });
    } finally {
      setTestingPush(false);
    }
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    setPushFeedback(null);
    try {
      await api.updateCustomerPreferences({
        notification_preferences: {
          ...prefs,
          email_notifications: prefs.email_notifications,
          email_alerts: prefs.email_notifications,
          security_warnings: true,
        },
      });
      await refreshUser();
      setPushFeedback({
        type: 'success',
        text: 'Notification preferences saved.',
      });
    } catch (err: any) {
      setPushFeedback({
        type: 'error',
        text: err?.message || 'Failed to save preferences.',
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const unreadCount = notifications.filter(n => !n.read).length;
  const filteredNotifs = notifications.filter(n => {
    if (activeTab === 'unread' && n.read) return false;
    if (filterCategory !== 'all') {
      const cat = (n.category || 'general').toLowerCase();
      if (cat !== filterCategory) return false;
    }
    return true;
  });

  const getIcon = (type: string) => {
    switch (type) {
      case 'success':
        return <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />;
      case 'warning':
        return <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400" />;
      case 'alert':
      case 'security':
        return <AlertCircle className="w-5 h-5 text-red-700 dark:text-red-400" />;
      default:
        return <Info className="w-5 h-5 text-indigo-700 dark:text-indigo-400" />;
    }
  };

  const iosBrowserNeedsInstall = isAppleMobile() && !isStandalonePwa();

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-white dark:from-slate-900 via-slate-50 dark:via-slate-900 to-indigo-50/70 dark:to-indigo-950/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/20 text-indigo-700 dark:text-indigo-400 text-xs font-semibold rounded-full mb-3">
              <Bell className="w-3.5 h-3.5" />
              <span>Notification Dispatch Center</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Notifications &amp; Announcements
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Account updates, wallet transactions, telecom deliveries, service status alerts, and system broadcasts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleMute}
              className="px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition"
              title={soundMuted ? 'Unmute alert chime' : 'Mute alert chime'}
            >
              {soundMuted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4 text-emerald-600" />}
              <span>{soundMuted ? 'Sound Muted' : 'Sound On'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPrefs(prev => !prev)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                showPrefs
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>Preferences</span>
            </button>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <CheckCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>Mark All Read</span>
              </button>
            )}
            <button
              type="button"
              onClick={fetchAll}
              className="p-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-xl transition"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Device Web Push Status Strip */}
        <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 text-xs">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                pushSubscribed
                  ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              {pushSubscribed ? <BellRing className="w-4 h-4" /> : <Smartphone className="w-4 h-4" />}
            </div>
            <div>
              <p className="font-bold text-slate-900 dark:text-white">
                {!pushSupported
                  ? 'Browser Web Push Not Supported on This Browser'
                  : pushSubscribed
                    ? `Device Push Alerts Active (${pushActiveCount} device${pushActiveCount === 1 ? '' : 's'})`
                    : 'Enable Background Device Push Alerts'}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {iosBrowserNeedsInstall
                  ? 'On iPhone/iPad Safari, tap Share -> Add to Home Screen first to enable background Web Push alerts.'
                  : pushDevices.length > 0
                    ? `Active on: ${pushDevices.map(d => d.device_label).join(', ')}`
                    : 'Get instant alerts for deposits, transactions, refunds, and service availability updates.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
            <button
              type="button"
              disabled={testingPush}
              onClick={handleSendTestPush}
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold flex items-center gap-1.5 transition disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{testingPush ? 'Sending...' : 'Test Alert'}</span>
            </button>
            {pushSupported && (
              pushSubscribed ? (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleDisablePush}
                  className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 font-semibold flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <BellOff className="w-3.5 h-3.5" />
                  <span>{pushBusy ? 'Updating...' : 'Disable Push'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleEnablePush}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <BellRing className="w-3.5 h-3.5" />
                  <span>{pushBusy ? 'Enabling...' : 'Enable Push'}</span>
                </button>
              )
            )}
          </div>
        </div>

        {pushFeedback && (
          <div
            className={`mt-4 p-3 rounded-xl border text-xs flex items-center gap-2 ${
              pushFeedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
            }`}
          >
            {pushFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{pushFeedback.text}</span>
          </div>
        )}

        {/* Tab Selection */}
        <div className="flex flex-wrap gap-2 mt-5 pt-5 border-t border-slate-200 dark:border-slate-800 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`px-4 py-2 rounded-xl font-medium transition ${
              activeTab === 'all'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100/70 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            All Messages ({notifications.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('unread')}
            className={`px-4 py-2 rounded-xl font-medium transition flex items-center gap-1.5 ${
              activeTab === 'unread'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100/70 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <span>Unread</span>
            {unreadCount > 0 && (
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-500 text-white font-mono text-[10px] flex items-center justify-center font-bold">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('announcements')}
            className={`px-4 py-2 rounded-xl font-medium transition flex items-center gap-1.5 ${
              activeTab === 'announcements'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100/70 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Megaphone className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
            <span>Broadcasts ({announcements.length})</span>
          </button>
        </div>
      </div>

      {/* Expandable Notification Preferences */}
      {showPrefs && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Notification Channel Preferences</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Turn Email Notifications OFF to stop work submission and non-system emails only. On-website notifications and critical system/security emails (OTP, password reset, MFA, login alerts) always stay active.
              </p>
            </div>
            <button
              type="button"
              disabled={savingPrefs}
              onClick={handleSavePrefs}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition disabled:opacity-50 self-start"
            >
              {savingPrefs ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-start sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-slate-900 dark:text-white">Email Notifications</span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wide ${
                    prefs.email_notifications
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {prefs.email_notifications ? 'ON' : 'OFF'}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Controls emails sent to your inbox for work submissions and all non-system notifications. Does not turn off on-website notifications.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.email_notifications}
              aria-label="Toggle Email Notifications"
              onClick={() =>
                setPrefs(prev => ({
                  ...prev,
                  email_notifications: !prev.email_notifications,
                  email_alerts: !prev.email_notifications,
                }))
              }
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 dark:focus:ring-offset-slate-900 ${
                prefs.email_notifications ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  prefs.email_notifications ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {[
              { key: 'transaction_receipts', label: 'Transaction Receipts', locked: true },
              { key: 'security_warnings', label: 'Security Warnings', locked: true },
              { key: 'push_enabled', label: 'Device Push Notifications', locked: false },
              { key: 'sound_enabled', label: 'In-App Alert Chime', locked: false },
              { key: 'announcement_alerts', label: 'System Announcements', locked: false },
              { key: 'promotional_alerts', label: 'Promotions & Offers', locked: false },
              { key: 'academy_alerts', label: 'Academy Updates', locked: false },
            ].map(opt => {
              const checked = Boolean((prefs as Record<string, boolean>)[opt.key]);
              return (
                <label
                  key={opt.key}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                    opt.locked
                      ? 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 opacity-80'
                      : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 cursor-pointer'
                  }`}
                >
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-slate-200 block">{opt.label}</span>
                    {opt.locked && <span className="text-[10px] text-slate-500">Required</span>}
                  </div>
                  <input
                    type="checkbox"
                    disabled={opt.locked}
                    checked={checked}
                    onChange={e =>
                      setPrefs(prev => ({
                        ...prev,
                        [opt.key]: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {activeTab === 'announcements' ? (
        <div className="space-y-4">
          {announcements.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center text-slate-600 dark:text-slate-400 text-sm">
              <Megaphone className="w-8 h-8 mx-auto text-slate-500 mb-2" />
              <p className="font-semibold text-slate-700 dark:text-slate-300">No active system announcements</p>
              <p className="text-xs text-slate-600 dark:text-slate-500">Check back later for network status updates</p>
            </div>
          ) : (
            announcements.map(ann => (
              <div
                key={ann.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3 relative overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/20 text-[10px] font-semibold uppercase">
                      {ann.category || 'System Broadcast'}
                    </span>
                    {ann.service_category && (
                      <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold uppercase">
                        {ann.service_category}
                      </span>
                    )}
                    {ann.is_pinned && (
                      <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 text-[10px] font-medium">
                        PINNED
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-slate-600 dark:text-slate-400 font-mono">
                    {new Date(ann.created_at).toLocaleDateString('en-NG', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{ann.title}</h3>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {ann.content}
                </p>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Category Filter Row */}
          <div className="flex flex-wrap gap-2 text-xs">
            {CATEGORY_FILTERS.map(cat => {
              const active = filterCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setFilterCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-xl font-medium border transition ${
                    active
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="space-y-3">
            {filteredNotifs.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center text-slate-600 dark:text-slate-400 text-sm">
                <Bell className="w-8 h-8 mx-auto text-slate-400 dark:text-slate-600 mb-2" />
                <p className="font-semibold text-slate-700 dark:text-slate-300">No notifications match this filter</p>
                <p className="text-xs text-slate-600 dark:text-slate-500">You&apos;re all caught up!</p>
              </div>
            ) : (
              filteredNotifs.map(item => {
                const meta = getNotificationCategoryMeta(item.category);
                return (
                  <div
                    key={item.id}
                    className={`bg-white dark:bg-slate-900 border rounded-2xl p-4 sm:p-5 transition flex items-start gap-4 ${
                      item.read
                        ? 'border-slate-200 dark:border-slate-800/80 opacity-80'
                        : 'border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-slate-900/90 shadow-md shadow-indigo-500/10 dark:shadow-indigo-950/20'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-slate-100/80 dark:bg-slate-800/80 flex items-center justify-center shrink-0 mt-0.5">
                      {getIcon(item.type)}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-slate-900 dark:text-white text-sm">{item.title}</h3>
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${meta.badgeClass}`}>
                            {meta.label}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatRelativeTime(item.created_at)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                        {item.message}
                      </p>
                    </div>
                    {!item.read && (
                      <button
                        type="button"
                        onClick={() => handleMarkAsRead(item.id)}
                        className="p-1.5 text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 transition shrink-0"
                        title="Mark as read"
                      >
                        <CheckCheck className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
