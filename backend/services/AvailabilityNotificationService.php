<?php
/**
 * @file AvailabilityNotificationService.php
 * HAMBAK — Automatic Service Availability Notification Engine.
 *
 * Integrates directly with:
 *   - ServiceAvailabilityService (availability transitions & provider health)
 *   - notifications & customer_messages (existing in-app & message center tables)
 *   - CustomerNotificationDispatcher (existing customer lifecycle dispatcher)
 *   - MailService (existing RFC-5321 transactional SMTP mailer)
 *   - system_settings (configurable channels, cooldowns, reminders, lookback)
 *
 * Design guarantees:
 *   - Transition-driven incident grouping (zero spam on repeated failures)
 *   - Stable dedup_key uniqueness in service_notification_deliveries
 *   - Relevant-customer-only targeting (never notifies unrelated customers)
 *   - Never triggers wallet debits, provider purchases, or transaction retries
 *   - Never exposes API keys, tokens, passwords, or raw provider secrets
 *   - Provider recovery notifies admins only; customers are notified only after explicit admin activation
 *   - Fault-isolated: delivery errors are recorded, retried safely, and never abort live transactions
 */

declare(strict_types=1);

namespace HambakTech\Services;

use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\SchemaSync;
use HambakTech\Core\Security;

class AvailabilityNotificationService
{
    private Database $db;
    private ?array $settingsCache = null;

    public const DEFAULT_ADMIN_LINK = '/admin?tab=services&subtab=availability';
    public const DEFAULT_CUSTOMER_LINK = '/dashboard/telecom';

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        try {
            SchemaSync::syncAvailabilityNotificationSchema($this->db);
        } catch (Throwable) {
        }
    }

    // -------------------------------------------------------------------------
    // 1. Settings & Channel Configuration
    // -------------------------------------------------------------------------

    public function getSettings(bool $fresh = false): array
    {
        if ($this->settingsCache !== null && !$fresh) {
            return $this->settingsCache;
        }

        $defaults = [
            'channels' => [
                'in_app' => true,
                'email' => true,
                'whatsapp' => false,
                'sms' => false,
            ],
            'channel_capabilities' => [
                'in_app' => ['configured' => true, 'label' => 'In-App Notifications', 'note' => 'Active via HAMBAK notification bell & message center'],
                'email' => ['configured' => $this->isEmailConfigured(), 'label' => 'Email (SMTP)', 'note' => 'Uses existing HAMBAK MailService SMTP transport'],
                'whatsapp' => ['configured' => false, 'label' => 'WhatsApp Business', 'note' => 'No authorized WhatsApp API integration configured'],
                'sms' => ['configured' => false, 'label' => 'SMS Gateway', 'note' => 'No authorized transactional SMS gateway configured'],
            ],
            'notify_admins_on_incident' => true,
            'notify_admins_email' => true,
            'notify_customers_on_unavailable' => true,
            'notify_customers_on_restored' => true,
            'notify_customers_email' => false,
            'cooldown_minutes' => 30,
            'reminder_interval_minutes' => 180,
            'customer_lookback_days' => 60,
            'low_balance_threshold' => 10000.0,
            'max_retry_attempts' => 3,
        ];

        try {
            $rows = $this->db->fetchAll(
                "SELECT setting_key, setting_value FROM system_settings
                 WHERE setting_key IN (
                    'avail_notif_channels_json',
                    'avail_notif_cooldown_minutes',
                    'avail_notif_reminder_minutes',
                    'avail_notif_customer_lookback_days',
                    'avail_notif_low_balance_threshold',
                    'avail_notif_email_admins',
                    'avail_notif_email_customers',
                    'avail_notif_notify_customers_unavailable',
                    'avail_notif_notify_customers_restored'
                 )"
            );
            foreach ($rows as $r) {
                $k = (string)($r['setting_key'] ?? '');
                $v = (string)($r['setting_value'] ?? '');
                if ($k === 'avail_notif_channels_json' && $v !== '') {
                    $dec = json_decode($v, true);
                    if (is_array($dec)) {
                        $defaults['channels']['in_app'] = array_key_exists('in_app', $dec) ? (bool)$dec['in_app'] : true;
                        $defaults['channels']['email'] = array_key_exists('email', $dec) ? (bool)$dec['email'] : true;
                        // Never enable unconfigured WhatsApp/SMS gateways
                        $defaults['channels']['whatsapp'] = false;
                        $defaults['channels']['sms'] = false;
                    }
                } elseif ($k === 'avail_notif_cooldown_minutes' && is_numeric($v)) {
                    $defaults['cooldown_minutes'] = max(5, min(1440, (int)$v));
                } elseif ($k === 'avail_notif_reminder_minutes' && is_numeric($v)) {
                    $defaults['reminder_interval_minutes'] = max(15, min(4320, (int)$v));
                } elseif ($k === 'avail_notif_customer_lookback_days' && is_numeric($v)) {
                    $defaults['customer_lookback_days'] = max(1, min(365, (int)$v));
                } elseif ($k === 'avail_notif_low_balance_threshold' && is_numeric($v)) {
                    $defaults['low_balance_threshold'] = max(0.0, (float)$v);
                } elseif ($k === 'avail_notif_email_admins') {
                    $defaults['notify_admins_email'] = in_array(strtolower($v), ['1', 'true', 'yes'], true);
                } elseif ($k === 'avail_notif_email_customers') {
                    $defaults['notify_customers_email'] = in_array(strtolower($v), ['1', 'true', 'yes'], true);
                } elseif ($k === 'avail_notif_notify_customers_unavailable') {
                    $defaults['notify_customers_on_unavailable'] = in_array(strtolower($v), ['1', 'true', 'yes'], true);
                } elseif ($k === 'avail_notif_notify_customers_restored') {
                    $defaults['notify_customers_on_restored'] = in_array(strtolower($v), ['1', 'true', 'yes'], true);
                }
            }
        } catch (Throwable) {
        }

        $this->settingsCache = $defaults;
        return $defaults;
    }

    public function updateSettings(array $input, ?array $admin = null): array
    {
        $current = $this->getSettings(true);
        $channels = $current['channels'];
        if (isset($input['channels']) && is_array($input['channels'])) {
            if (array_key_exists('in_app', $input['channels'])) {
                $channels['in_app'] = (bool)$input['channels']['in_app'];
            }
            if (array_key_exists('email', $input['channels'])) {
                $channels['email'] = (bool)$input['channels']['email'];
            }
            // WhatsApp & SMS remain false until an authorized integration exists
            $channels['whatsapp'] = false;
            $channels['sms'] = false;
        }

        $updates = [
            'avail_notif_channels_json' => json_encode($channels),
        ];
        if (isset($input['cooldown_minutes']) && is_numeric($input['cooldown_minutes'])) {
            $updates['avail_notif_cooldown_minutes'] = (string)max(5, min(1440, (int)$input['cooldown_minutes']));
        }
        if (isset($input['reminder_interval_minutes']) && is_numeric($input['reminder_interval_minutes'])) {
            $updates['avail_notif_reminder_minutes'] = (string)max(15, min(4320, (int)$input['reminder_interval_minutes']));
        }
        if (isset($input['customer_lookback_days']) && is_numeric($input['customer_lookback_days'])) {
            $updates['avail_notif_customer_lookback_days'] = (string)max(1, min(365, (int)$input['customer_lookback_days']));
        }
        if (isset($input['low_balance_threshold']) && is_numeric($input['low_balance_threshold'])) {
            $updates['avail_notif_low_balance_threshold'] = (string)max(0, round((float)$input['low_balance_threshold'], 2));
        }
        if (array_key_exists('notify_admins_email', $input)) {
            $updates['avail_notif_email_admins'] = !empty($input['notify_admins_email']) ? '1' : '0';
        }
        if (array_key_exists('notify_customers_email', $input)) {
            $updates['avail_notif_email_customers'] = !empty($input['notify_customers_email']) ? '1' : '0';
        }
        if (array_key_exists('notify_customers_on_unavailable', $input)) {
            $updates['avail_notif_notify_customers_unavailable'] = !empty($input['notify_customers_on_unavailable']) ? '1' : '0';
        }
        if (array_key_exists('notify_customers_on_restored', $input)) {
            $updates['avail_notif_notify_customers_restored'] = !empty($input['notify_customers_on_restored']) ? '1' : '0';
        }

        foreach ($updates as $key => $val) {
            $this->upsertSetting($key, $val);
        }

        $this->settingsCache = null;
        return $this->getSettings(true);
    }

    private function upsertSetting(string $key, string $val): void
    {
        $exists = $this->db->fetchOne("SELECT setting_key FROM system_settings WHERE setting_key = ? LIMIT 1", [$key]);
        if ($exists) {
            $this->db->execute("UPDATE system_settings SET setting_value = ?, updated_at = NOW() WHERE setting_key = ?", [$val, $key]);
        } else {
            $this->db->execute(
                "INSERT INTO system_settings (id, setting_key, setting_value, category, description, updated_at) VALUES (?, ?, ?, 'availability', 'Availability notification setting', NOW())",
                [Security::generateUuid(), $key, $val]
            );
        }
    }

    private function isEmailConfigured(): bool
    {
        try {
            $row = $this->db->fetchOne(
                "SELECT setting_value FROM system_settings WHERE setting_key IN ('smtp_host','mail_host') AND TRIM(COALESCE(setting_value,'')) != '' LIMIT 1"
            );
            if ($row) {
                return true;
            }
        } catch (Throwable) {
        }
        return class_exists(MailService::class);
    }

    // -------------------------------------------------------------------------
    // 2. Automatic Incident Transition Handlers
    // -------------------------------------------------------------------------

    /**
     * Called automatically from ServiceAvailabilityService::recordProviderFailure().
     * Groups repeated failures into a single incident and emits notifications ONLY
     * on meaningful state transitions (no spam on repeated failures).
     */
    public function handleProviderFailure(array $ctx): array
    {
        try {
            $domain = strtolower(trim((string)($ctx['service_domain'] ?? 'telecom_plan')));
            $key = trim((string)($ctx['service_key'] ?? ''));
            $serviceName = trim((string)($ctx['service_name'] ?? $key));
            $providerId = trim((string)($ctx['provider_id'] ?? 'unknown'));
            $failureCode = strtoupper(trim((string)($ctx['failure_code'] ?? 'PROVIDER_ERROR')));
            $prevEff = strtoupper(trim((string)($ctx['previous_status'] ?? 'ACTIVE')));
            $newEff = strtoupper(trim((string)($ctx['new_status'] ?? 'DEGRADED')));
            $newProv = strtoupper(trim((string)($ctx['provider_status'] ?? 'DEGRADED')));
            $consec = max(1, (int)($ctx['consecutive_failures'] ?? 1));
            $threshold = max(1, (int)($ctx['failure_threshold'] ?? 3));
            $autoSuspended = !empty($ctx['auto_suspended']);
            $rawReason = (string)($ctx['reason'] ?? 'Upstream provider request failed.');
            $safeSummary = self::sanitizeMessage($rawReason);
            $sendExternalEmail = array_key_exists('allow_email', $ctx) ? (bool)$ctx['allow_email'] : true;

            if ($key === '') {
                return ['skipped' => true, 'reason' => 'empty_service_key'];
            }

            $meta = $this->resolveServiceMetadata($domain, $key, $serviceName);
            $networkOrCat = $meta['network_or_category'];
            $nowUtc = gmdate('Y-m-d H:i:s');

            // Classify event type
            $isAuthErr = str_contains($failureCode, 'AUTH') || in_array($failureCode, ['HTTP_401', 'HTTP_403', 'UNAUTHORIZED'], true);
            $isUnsupported = ($newProv === 'UNSUPPORTED' || str_contains($failureCode, 'UNSUPPORTED'));
            $isDiscontinued = ($newProv === 'DISCONTINUED' || str_contains($failureCode, 'DISCONTINUED'));
            $isLowBal = ($newProv === 'INSUFFICIENT_BALANCE' || str_contains($failureCode, 'BALANCE'));

            $eventType = 'SERVICE_FAILING';
            $severity = 'warning';
            if ($isAuthErr) {
                $eventType = 'PROVIDER_AUTH_ERROR';
                $severity = 'critical';
            } elseif ($isLowBal) {
                $eventType = 'INSUFFICIENT_BALANCE';
                $severity = 'critical';
            } elseif ($isDiscontinued) {
                $eventType = 'SERVICE_DISCONTINUED';
                $severity = 'warning';
            } elseif ($isUnsupported) {
                $eventType = 'SERVICE_UNSUPPORTED';
                $severity = 'warning';
            } elseif ($autoSuspended) {
                $eventType = 'AUTO_SUSPENDED';
                $severity = 'critical';
            } elseif ($consec >= 2) {
                $eventType = 'REPEATED_FAILURES';
                $severity = 'warning';
            }

            // Transient first timeout that has NOT auto-suspended and is NOT critical:
            // Do NOT spam admins or customers!
            if (!$autoSuspended && !$isAuthErr && !$isLowBal && !$isUnsupported && !$isDiscontinued && $consec < 2) {
                return [
                    'skipped' => true,
                    'reason' => 'transient_single_failure_suppressed',
                    'consecutive_failures' => $consec,
                    'threshold' => $threshold,
                ];
            }

            $recommendedAction = $this->buildRecommendedAction($eventType, $providerId, $serviceName);

            // Group into existing OPEN incident if one exists for (service_domain, service_key)
            $openIncident = $this->findActiveIncident($domain, $key);
            $isNewIncident = false;
            $transitionedToSuspended = false;

            if (!$openIncident) {
                $isNewIncident = true;
                $incidentId = self::uuid();
                $incidentCode = $this->generateIncidentCode();
                $this->db->execute(
                    "INSERT INTO service_availability_incidents
                        (id, incident_code, service_domain, service_key, service_name, network_or_category,
                         provider_id, event_type, severity, incident_status, current_availability_status,
                         affected_attempts, failure_code, failure_summary, recommended_action,
                         admin_dashboard_link, is_read, opened_at, last_event_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?, 0, ?, ?)",
                    [
                        $incidentId,
                        $incidentCode,
                        $domain,
                        $key,
                        substr($serviceName, 0, 190),
                        substr($networkOrCat, 0, 80),
                        substr($providerId, 0, 64),
                        $eventType,
                        $severity,
                        $newEff,
                        $consec,
                        substr($failureCode, 0, 64),
                        substr($safeSummary, 0, 490),
                        substr($recommendedAction, 0, 490),
                        self::DEFAULT_ADMIN_LINK,
                        $nowUtc,
                        $nowUtc,
                    ]
                );
                $openIncident = $this->db->fetchOne("SELECT * FROM service_availability_incidents WHERE id = ? LIMIT 1", [$incidentId]);
            } else {
                $prevIncStatus = (string)($openIncident['current_availability_status'] ?? '');
                $prevIncEvent = (string)($openIncident['event_type'] ?? '');
                $transitionedToSuspended = ($autoSuspended && $prevIncEvent !== 'AUTO_SUSPENDED');
                $newAttempts = max($consec, (int)($openIncident['affected_attempts'] ?? 1) + 1);
                $this->db->execute(
                    "UPDATE service_availability_incidents
                     SET event_type = ?,
                         severity = ?,
                         incident_status = 'OPEN',
                         current_availability_status = ?,
                         affected_attempts = ?,
                         failure_code = ?,
                         failure_summary = ?,
                         recommended_action = ?,
                         last_event_at = ?,
                         is_read = CASE WHEN ? = 1 THEN 0 ELSE is_read END
                     WHERE id = ?",
                    [
                        $transitionedToSuspended || $severity === 'critical' ? $eventType : $prevIncEvent,
                        $severity === 'critical' ? 'critical' : (string)$openIncident['severity'],
                        $newEff,
                        $newAttempts,
                        substr($failureCode, 0, 64),
                        substr($safeSummary, 0, 490),
                        substr($recommendedAction, 0, 490),
                        $nowUtc,
                        $transitionedToSuspended ? 1 : 0,
                        $openIncident['id'],
                    ]
                );
                $openIncident['affected_attempts'] = $newAttempts;
                $openIncident['current_availability_status'] = $newEff;
                $openIncident['failure_summary'] = $safeSummary;
                $openIncident['event_type'] = $transitionedToSuspended || $severity === 'critical' ? $eventType : $prevIncEvent;
            }

            // Transition-only rule: notify ONLY on new incident creation or escalation to AUTO_SUSPENDED
            $shouldNotifyAdmins = $isNewIncident || $transitionedToSuspended;
            $shouldNotifyCustomers = ($autoSuspended || ($isNewIncident && in_array($newEff, ['UNAVAILABLE', 'PROVIDER_ERROR', 'SUSPENDED', 'MAINTENANCE', 'DISCONTINUED', 'UNSUPPORTED', 'INSUFFICIENT_BALANCE'], true)));

            $adminStats = ['in_app' => 0, 'email' => 0, 'failed' => 0, 'skipped_dedup' => 0];
            $customerStats = ['targeted' => 0, 'sent' => 0, 'failed' => 0, 'skipped_dedup' => 0];

            $incidentId = (string)$openIncident['id'];
            $incidentCode = (string)$openIncident['incident_code'];

            if ($shouldNotifyAdmins) {
                $title = match ($eventType) {
                    'PROVIDER_AUTH_ERROR' => "Provider Auth Error: {$serviceName}",
                    'INSUFFICIENT_BALANCE' => "Provider Low Balance Alert: {$providerId}",
                    'SERVICE_DISCONTINUED' => "Service Discontinued: {$serviceName}",
                    'SERVICE_UNSUPPORTED' => "Unsupported Service: {$serviceName}",
                    'AUTO_SUSPENDED' => "Service Auto-Suspended: {$serviceName}",
                    default => "Repeated Failures: {$serviceName}",
                };
                $body = $this->formatAdminIncidentBody([
                    'incident_code' => $incidentCode,
                    'service_name' => $serviceName,
                    'network_or_category' => $networkOrCat,
                    'provider_id' => $providerId,
                    'service_key' => $key,
                    'current_status' => $newEff,
                    'incident_time' => $nowUtc . ' UTC',
                    'failure_summary' => $safeSummary,
                    'affected_attempts' => (int)$openIncident['affected_attempts'],
                    'recommended_action' => $recommendedAction,
                    'admin_link' => self::DEFAULT_ADMIN_LINK,
                ]);
                $transitionTag = $transitionedToSuspended ? 'escalated_suspended' : 'opened';
                $adminStats = $this->notifyAdmins(
                    $incidentId,
                    "inc:{$incidentId}:{$transitionTag}",
                    $eventType,
                    $domain,
                    $key,
                    $title,
                    $body,
                    $severity === 'critical' ? 'alert' : 'warning',
                    self::DEFAULT_ADMIN_LINK,
                    $sendExternalEmail
                );
                $this->db->execute("UPDATE service_availability_incidents SET last_notified_at = ? WHERE id = ?", [$nowUtc, $incidentId]);
            }

            $settings = $this->getSettings();
            if ($shouldNotifyCustomers && !empty($settings['notify_customers_on_unavailable'])) {
                $custTitle = "{$serviceName} Temporarily Unavailable";
                $custMsg = "{$serviceName} is currently temporarily unavailable. Please do not attempt another purchase for this service until we notify you that it has been restored. Your wallet balance remains safe.";
                $customerStats = $this->notifyRelevantCustomers(
                    $incidentId,
                    "cust_unavail:{$incidentId}",
                    'SERVICE_UNAVAILABLE',
                    $domain,
                    $key,
                    $serviceName,
                    $networkOrCat,
                    $custTitle,
                    $custMsg,
                    'warning',
                    $sendExternalEmail && !empty($settings['notify_customers_email'])
                );
            }

            return [
                'incident_id' => $incidentId,
                'incident_code' => $incidentCode,
                'is_new_incident' => $isNewIncident,
                'transitioned_to_suspended' => $transitionedToSuspended,
                'notified_admins' => $shouldNotifyAdmins,
                'notified_customers' => $shouldNotifyCustomers,
                'admin_delivery' => $adminStats,
                'customer_delivery' => $customerStats,
            ];
        } catch (Throwable $e) {
            error_log('[AvailabilityNotificationService::handleProviderFailure] ' . $e->getMessage());
            return ['error' => 'notification_dispatch_failed'];
        }
    }

    /**
     * Called automatically when provider recovery is confirmed (ServiceAvailabilityService::markProviderRecovered).
     * Moves incident to PENDING_ACTIVATION and notifies ONLY authorized administrators.
     * Does NOT restore customer visibility or notify customers until an admin explicitly activates the service!
     */
    public function handleProviderRecovered(array $ctx): array
    {
        try {
            $domain = strtolower(trim((string)($ctx['service_domain'] ?? 'telecom_plan')));
            $key = trim((string)($ctx['service_key'] ?? ''));
            $serviceName = trim((string)($ctx['service_name'] ?? $key));
            $providerId = trim((string)($ctx['provider_id'] ?? 'unknown'));
            $note = self::sanitizeMessage((string)($ctx['note'] ?? 'Provider confirmed route recovery; awaiting administrator activation.'));
            $sendExternalEmail = array_key_exists('allow_email', $ctx) ? (bool)$ctx['allow_email'] : true;
            $nowUtc = gmdate('Y-m-d H:i:s');

            $meta = $this->resolveServiceMetadata($domain, $key, $serviceName);
            $networkOrCat = $meta['network_or_category'];
            $recommendedAction = "Review {$serviceName} in Admin → Service Management → Service Availability, verify pricing/margin, and click Activate to restore customer visibility.";

            $inc = $this->findActiveIncident($domain, $key);
            if (!$inc) {
                $incidentId = self::uuid();
                $incidentCode = $this->generateIncidentCode();
                $this->db->execute(
                    "INSERT INTO service_availability_incidents
                        (id, incident_code, service_domain, service_key, service_name, network_or_category,
                         provider_id, event_type, severity, incident_status, current_availability_status,
                         affected_attempts, failure_summary, recommended_action, admin_dashboard_link,
                         is_read, opened_at, last_event_at, recovered_at, last_notified_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_ACTIVATION', 'info', 'PENDING_ACTIVATION', 'PENDING_ACTIVATION', 0, ?, ?, ?, 0, ?, ?, ?, ?)",
                    [
                        $incidentId,
                        $incidentCode,
                        $domain,
                        $key,
                        substr($serviceName, 0, 190),
                        substr($networkOrCat, 0, 80),
                        substr($providerId, 0, 64),
                        substr($note, 0, 490),
                        substr($recommendedAction, 0, 490),
                        self::DEFAULT_ADMIN_LINK,
                        $nowUtc,
                        $nowUtc,
                        $nowUtc,
                        $nowUtc,
                    ]
                );
            } else {
                $incidentId = (string)$inc['id'];
                $incidentCode = (string)$inc['incident_code'];
                $this->db->execute(
                    "UPDATE service_availability_incidents
                     SET event_type = 'PENDING_ACTIVATION',
                         severity = 'info',
                         incident_status = 'PENDING_ACTIVATION',
                         current_availability_status = 'PENDING_ACTIVATION',
                         failure_summary = ?,
                         recommended_action = ?,
                         is_read = 0,
                         recovered_at = ?,
                         last_event_at = ?,
                         last_notified_at = ?
                     WHERE id = ?",
                    [substr($note, 0, 490), substr($recommendedAction, 0, 490), $nowUtc, $nowUtc, $nowUtc, $incidentId]
                );
            }

            $title = "Service Recovered — Awaiting Activation: {$serviceName}";
            $body = $this->formatAdminIncidentBody([
                'incident_code' => $incidentCode,
                'service_name' => $serviceName,
                'network_or_category' => $networkOrCat,
                'provider_id' => $providerId,
                'service_key' => $key,
                'current_status' => 'PENDING_ACTIVATION',
                'incident_time' => $nowUtc . ' UTC',
                'failure_summary' => $note,
                'affected_attempts' => (int)($inc['affected_attempts'] ?? 0),
                'recommended_action' => $recommendedAction,
                'admin_link' => self::DEFAULT_ADMIN_LINK,
            ]);

            $adminStats = $this->notifyAdmins(
                $incidentId,
                "inc:{$incidentId}:pending_activation",
                'PENDING_ACTIVATION',
                $domain,
                $key,
                $title,
                $body,
                'info',
                self::DEFAULT_ADMIN_LINK,
                $sendExternalEmail
            );

            return [
                'incident_id' => $incidentId,
                'incident_code' => $incidentCode,
                'status' => 'PENDING_ACTIVATION',
                'admin_delivery' => $adminStats,
                'customers_notified' => false,
            ];
        } catch (Throwable $e) {
            error_log('[AvailabilityNotificationService::handleProviderRecovered] ' . $e->getMessage());
            return ['error' => 'recovery_notification_failed'];
        }
    }

    /**
     * Called automatically from ServiceAvailabilityService::adminUpdateStatus().
     * - When transitioning TO ACTIVE: resolves open/pending incident, notifies admins,
     *   AND notifies relevant customers that the service has been restored!
     * - When transitioning FROM ACTIVE to UNAVAILABLE / SUSPENDED / MAINTENANCE / DISCONTINUED:
     *   opens incident, notifies admins, and notifies relevant customers.
     */
    public function handleAdminStatusChange(array $ctx): array
    {
        try {
            $domain = strtolower(trim((string)($ctx['service_domain'] ?? 'telecom_plan')));
            $key = trim((string)($ctx['service_key'] ?? ''));
            $serviceName = trim((string)($ctx['service_name'] ?? $key));
            $providerId = trim((string)($ctx['provider_id'] ?? 'system'));
            $prevEff = strtoupper(trim((string)($ctx['previous_status'] ?? 'ACTIVE')));
            $newEff = strtoupper(trim((string)($ctx['new_status'] ?? 'ACTIVE')));
            $newAdmin = strtoupper(trim((string)($ctx['new_admin_status'] ?? $newEff)));
            $reason = self::sanitizeMessage((string)($ctx['reason'] ?? "Administrator changed status to {$newAdmin}."));
            $actorId = (string)($ctx['actor_id'] ?? '');
            $actorName = trim((string)($ctx['actor_name'] ?? 'Administrator'));
            $sendExternalEmail = array_key_exists('allow_email', $ctx) ? (bool)$ctx['allow_email'] : true;
            $nowUtc = gmdate('Y-m-d H:i:s');

            if ($prevEff === $newEff) {
                return ['skipped' => true, 'reason' => 'no_effective_transition'];
            }

            $meta = $this->resolveServiceMetadata($domain, $key, $serviceName);
            $networkOrCat = $meta['network_or_category'];
            $settings = $this->getSettings();

            // Case 1: Service Restored / Activated -> ACTIVE
            if ($newEff === 'ACTIVE' && $prevEff !== 'ACTIVE') {
                $inc = $this->findActiveIncident($domain, $key);
                $incidentId = null;
                $incidentCode = null;
                if ($inc) {
                    $incidentId = (string)$inc['id'];
                    $incidentCode = (string)$inc['incident_code'];
                    $this->db->execute(
                        "UPDATE service_availability_incidents
                         SET event_type = 'SERVICE_RESTORED',
                             severity = 'info',
                             incident_status = 'RESOLVED',
                             current_availability_status = 'ACTIVE',
                             resolved_at = ?,
                             resolved_by = ?,
                             resolved_by_name = ?,
                             last_event_at = ?,
                             last_notified_at = ?
                         WHERE id = ?",
                        [$nowUtc, $actorId !== '' ? $actorId : null, substr($actorName, 0, 150), $nowUtc, $nowUtc, $incidentId]
                    );
                } else {
                    $incidentId = self::uuid();
                    $incidentCode = $this->generateIncidentCode();
                    $this->db->execute(
                        "INSERT INTO service_availability_incidents
                            (id, incident_code, service_domain, service_key, service_name, network_or_category,
                             provider_id, event_type, severity, incident_status, current_availability_status,
                             affected_attempts, failure_summary, recommended_action, admin_dashboard_link,
                             is_read, opened_at, last_event_at, resolved_at, resolved_by, resolved_by_name, last_notified_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, 'ADMIN_ACTIVATED', 'info', 'RESOLVED', 'ACTIVE', 0, ?, 'No further action required.', ?, 1, ?, ?, ?, ?, ?, ?)",
                        [
                            $incidentId,
                            $incidentCode,
                            $domain,
                            $key,
                            substr($serviceName, 0, 190),
                            substr($networkOrCat, 0, 80),
                            substr($providerId, 0, 64),
                            substr("Activated by {$actorName}: {$reason}", 0, 490),
                            self::DEFAULT_ADMIN_LINK,
                            $nowUtc,
                            $nowUtc,
                            $nowUtc,
                            $actorId !== '' ? $actorId : null,
                            substr($actorName, 0, 150),
                            $nowUtc,
                        ]
                    );
                }

                $adminTitle = "Service Restored & Active: {$serviceName}";
                $adminBody = $this->formatAdminIncidentBody([
                    'incident_code' => $incidentCode,
                    'service_name' => $serviceName,
                    'network_or_category' => $networkOrCat,
                    'provider_id' => $providerId,
                    'service_key' => $key,
                    'current_status' => 'ACTIVE',
                    'incident_time' => $nowUtc . ' UTC',
                    'failure_summary' => "Activated by {$actorName}. Note: {$reason}",
                    'affected_attempts' => (int)($inc['affected_attempts'] ?? 0),
                    'recommended_action' => 'Customer catalogue refreshed automatically. Monitor initial live transactions.',
                    'admin_link' => self::DEFAULT_ADMIN_LINK,
                ]);
                $adminStats = $this->notifyAdmins(
                    $incidentId,
                    "inc:{$incidentId}:restored:{$prevEff}",
                    'SERVICE_RESTORED',
                    $domain,
                    $key,
                    $adminTitle,
                    $adminBody,
                    'success',
                    self::DEFAULT_ADMIN_LINK,
                    $sendExternalEmail
                );

                $custStats = ['targeted' => 0, 'sent' => 0, 'failed' => 0, 'skipped_dedup' => 0];
                if (!empty($settings['notify_customers_on_restored'])) {
                    $custTitle = "{$serviceName} Is Available Again";
                    $custMsg = "Good news! {$serviceName} has been restored and is now available for purchase on your HAMBAK dashboard.";
                    $custStats = $this->notifyRelevantCustomers(
                        $incidentId,
                        "cust_restored:{$incidentId}",
                        'SERVICE_RESTORED',
                        $domain,
                        $key,
                        $serviceName,
                        $networkOrCat,
                        $custTitle,
                        $custMsg,
                        'success',
                        $sendExternalEmail && !empty($settings['notify_customers_email'])
                    );
                }

                return [
                    'transition' => 'RESTORED',
                    'incident_id' => $incidentId,
                    'admin_delivery' => $adminStats,
                    'customer_delivery' => $custStats,
                ];
            }

            // Case 2: Service Deactivated / Suspended / Maintenance / Discontinued by Admin
            if ($prevEff === 'ACTIVE' && $newEff !== 'ACTIVE') {
                $inc = $this->findActiveIncident($domain, $key);
                $eventType = match ($newAdmin) {
                    'SUSPENDED' => 'ADMIN_SUSPENDED',
                    'MAINTENANCE' => 'SERVICE_MAINTENANCE',
                    'DISCONTINUED' => 'SERVICE_DISCONTINUED',
                    default => 'ADMIN_DEACTIVATED',
                };
                if (!$inc) {
                    $incidentId = self::uuid();
                    $incidentCode = $this->generateIncidentCode();
                    $this->db->execute(
                        "INSERT INTO service_availability_incidents
                            (id, incident_code, service_domain, service_key, service_name, network_or_category,
                             provider_id, event_type, severity, incident_status, current_availability_status,
                             affected_attempts, failure_summary, recommended_action, admin_dashboard_link,
                             is_read, opened_at, last_event_at, last_notified_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'warning', 'OPEN', ?, 0, ?, ?, ?, 0, ?, ?, ?)",
                        [
                            $incidentId,
                            $incidentCode,
                            $domain,
                            $key,
                            substr($serviceName, 0, 190),
                            substr($networkOrCat, 0, 80),
                            substr($providerId, 0, 64),
                            $eventType,
                            $newEff,
                            substr("Updated by {$actorName}: {$reason}", 0, 490),
                            'Re-activate from Service Availability once ready for customer fulfilment.',
                            self::DEFAULT_ADMIN_LINK,
                            $nowUtc,
                            $nowUtc,
                            $nowUtc,
                        ]
                    );
                } else {
                    $incidentId = (string)$inc['id'];
                    $incidentCode = (string)$inc['incident_code'];
                    $this->db->execute(
                        "UPDATE service_availability_incidents
                         SET event_type = ?, current_availability_status = ?, failure_summary = ?, last_event_at = ?, last_notified_at = ?
                         WHERE id = ?",
                        [$eventType, $newEff, substr("Updated by {$actorName}: {$reason}", 0, 490), $nowUtc, $nowUtc, $incidentId]
                    );
                }

                $adminTitle = "Service {$newAdmin}: {$serviceName}";
                $adminBody = $this->formatAdminIncidentBody([
                    'incident_code' => $incidentCode,
                    'service_name' => $serviceName,
                    'network_or_category' => $networkOrCat,
                    'provider_id' => $providerId,
                    'service_key' => $key,
                    'current_status' => $newEff,
                    'incident_time' => $nowUtc . ' UTC',
                    'failure_summary' => "Changed by {$actorName}: {$reason}",
                    'affected_attempts' => 0,
                    'recommended_action' => 'Service is now hidden from customers. Re-activate when ready.',
                    'admin_link' => self::DEFAULT_ADMIN_LINK,
                ]);
                $adminStats = $this->notifyAdmins(
                    $incidentId,
                    "inc:{$incidentId}:admin_{$newAdmin}",
                    $eventType,
                    $domain,
                    $key,
                    $adminTitle,
                    $adminBody,
                    'warning',
                    self::DEFAULT_ADMIN_LINK,
                    $sendExternalEmail
                );

                $custStats = ['targeted' => 0, 'sent' => 0, 'failed' => 0, 'skipped_dedup' => 0];
                if (!empty($settings['notify_customers_on_unavailable'])) {
                    $custTitle = $newAdmin === 'MAINTENANCE'
                        ? "{$serviceName} Under Maintenance"
                        : "{$serviceName} Temporarily Unavailable";
                    $custMsg = $newAdmin === 'MAINTENANCE'
                        ? "{$serviceName} is currently undergoing scheduled maintenance. Please wait until we confirm it is back online before placing an order."
                        : "{$serviceName} is temporarily unavailable. Please do not attempt another purchase until it is restored.";
                    $custStats = $this->notifyRelevantCustomers(
                        $incidentId,
                        "cust_unavail:{$incidentId}",
                        'SERVICE_UNAVAILABLE',
                        $domain,
                        $key,
                        $serviceName,
                        $networkOrCat,
                        $custTitle,
                        $custMsg,
                        'warning',
                        $sendExternalEmail && !empty($settings['notify_customers_email'])
                    );
                }

                return [
                    'transition' => 'DEACTIVATED',
                    'incident_id' => $incidentId,
                    'admin_delivery' => $adminStats,
                    'customer_delivery' => $custStats,
                ];
            }

            return ['skipped' => true, 'reason' => 'non_customer_transition'];
        } catch (Throwable $e) {
            error_log('[AvailabilityNotificationService::handleAdminStatusChange] ' . $e->getMessage());
            return ['error' => 'admin_status_notification_failed'];
        }
    }

    /**
     * Called automatically from ServiceAvailabilityService::runProviderHealthCheck().
     * Alerts admins on provider outage, auth failure, or low wallet float (with cooldown dedup).
     */
    public function handleHealthCheckResult(string $providerId, array $probe, bool $allowEmail = true): array
    {
        try {
            $settings = $this->getSettings();
            $cooldownMin = (int)$settings['cooldown_minutes'];
            $lowBalThreshold = (float)$settings['low_balance_threshold'];
            $online = !empty($probe['online']);
            $httpCode = (int)($probe['http_status'] ?? 0);
            $walletBal = isset($probe['wallet_balance']) && is_numeric($probe['wallet_balance'])
                ? (float)$probe['wallet_balance']
                : null;
            $nowUtc = gmdate('Y-m-d H:i:s');
            $bucketSlot = (string)floor(time() / max(300, $cooldownMin * 60));

            if (!$online) {
                $isAuth = in_array($httpCode, [401, 403], true);
                $evType = $isAuth ? 'PROVIDER_AUTH_ERROR' : 'PROVIDER_OUTAGE';
                $errText = self::sanitizeMessage((string)($probe['error'] ?? ($probe['reason'] ?? "HTTP {$httpCode}")));
                $inc = $this->findActiveIncident('provider', 'provider:' . $providerId);
                if (!$inc) {
                    $incId = self::uuid();
                    $incCode = $this->generateIncidentCode();
                    $this->db->execute(
                        "INSERT INTO service_availability_incidents
                            (id, incident_code, service_domain, service_key, service_name, network_or_category,
                             provider_id, event_type, severity, incident_status, current_availability_status,
                             affected_attempts, failure_code, failure_summary, recommended_action,
                             admin_dashboard_link, is_read, opened_at, last_event_at, last_notified_at)
                         VALUES (?, ?, 'provider', ?, ?, 'Provider Gateway', ?, ?, 'critical', 'OPEN', 'PROVIDER_ERROR', 1, ?, ?, ?, ?, 0, ?, ?, ?)",
                        [
                            $incId,
                            $incCode,
                            'provider:' . $providerId,
                            strtoupper($providerId) . ' Gateway',
                            $providerId,
                            $evType,
                            $isAuth ? "HTTP_{$httpCode}" : 'OUTAGE',
                            substr($errText, 0, 490),
                            $this->buildRecommendedAction($evType, $providerId, strtoupper($providerId) . ' Gateway'),
                            self::DEFAULT_ADMIN_LINK,
                            $nowUtc,
                            $nowUtc,
                            $nowUtc,
                        ]
                    );
                    $title = $isAuth
                        ? "Provider Auth Failure: " . strtoupper($providerId)
                        : "Provider Outage Detected: " . strtoupper($providerId);
                    $body = $this->formatAdminIncidentBody([
                        'incident_code' => $incCode,
                        'service_name' => strtoupper($providerId) . ' Gateway',
                        'network_or_category' => 'Provider Gateway',
                        'provider_id' => $providerId,
                        'service_key' => 'provider:' . $providerId,
                        'current_status' => 'PROVIDER_ERROR',
                        'incident_time' => $nowUtc . ' UTC',
                        'failure_summary' => $errText,
                        'affected_attempts' => 1,
                        'recommended_action' => $this->buildRecommendedAction($evType, $providerId, strtoupper($providerId) . ' Gateway'),
                        'admin_link' => self::DEFAULT_ADMIN_LINK,
                    ]);
                    $this->notifyAdmins($incId, "prov:{$providerId}:{$evType}:{$incId}", $evType, 'provider', 'provider:' . $providerId, $title, $body, 'alert', self::DEFAULT_ADMIN_LINK, $allowEmail);
                } else {
                    $this->db->execute(
                        "UPDATE service_availability_incidents SET affected_attempts = affected_attempts + 1, last_event_at = ?, failure_summary = ? WHERE id = ?",
                        [$nowUtc, substr($errText, 0, 490), $inc['id']]
                    );
                }
                return ['alert' => $evType];
            }

            // Provider is online — if an open outage incident existed, mark it PENDING_ACTIVATION / recovered
            $prevOutage = $this->findActiveIncident('provider', 'provider:' . $providerId);
            if ($prevOutage && ($prevOutage['event_type'] ?? '') !== 'PROVIDER_LOW_BALANCE') {
                $this->db->execute(
                    "UPDATE service_availability_incidents
                     SET incident_status = 'RESOLVED', event_type = 'RECOVERY_DETECTED', current_availability_status = 'ACTIVE',
                         recovered_at = ?, resolved_at = ?, last_event_at = ?, is_read = 0
                     WHERE id = ?",
                    [$nowUtc, $nowUtc, $nowUtc, $prevOutage['id']]
                );
                $this->notifyAdmins(
                    (string)$prevOutage['id'],
                    "prov:{$providerId}:recovered:{$prevOutage['id']}",
                    'RECOVERY_DETECTED',
                    'provider',
                    'provider:' . $providerId,
                    "Provider Online Again: " . strtoupper($providerId),
                    "Read-only health probe confirmed " . strtoupper($providerId) . " is reachable (HTTP 200). Review any suspended plans in Service Availability before activating.",
                    'success',
                    self::DEFAULT_ADMIN_LINK,
                    $allowEmail
                );
            }

            // Low provider wallet balance warning (cooldown-gated)
            if ($walletBal !== null && $lowBalThreshold > 0 && $walletBal < $lowBalThreshold) {
                $fmtBal = '₦' . number_format($walletBal, 2);
                $fmtThr = '₦' . number_format($lowBalThreshold, 2);
                $inc = $this->findActiveIncident('provider_balance', 'balance:' . $providerId);
                if (!$inc) {
                    $incId = self::uuid();
                    $incCode = $this->generateIncidentCode();
                    $this->db->execute(
                        "INSERT INTO service_availability_incidents
                            (id, incident_code, service_domain, service_key, service_name, network_or_category,
                             provider_id, event_type, severity, incident_status, current_availability_status,
                             affected_attempts, failure_code, failure_summary, recommended_action,
                             admin_dashboard_link, is_read, opened_at, last_event_at, last_notified_at)
                         VALUES (?, ?, 'provider_balance', ?, ?, 'Provider Float', ?, 'PROVIDER_LOW_BALANCE', 'warning', 'OPEN', 'LOW_BALANCE', 1, 'LOW_FLOAT', ?, ?, ?, 0, ?, ?, ?)",
                        [
                            $incId,
                            $incCode,
                            'balance:' . $providerId,
                            strtoupper($providerId) . ' Wallet Float',
                            $providerId,
                            "Current balance {$fmtBal} is below configured alert threshold ({$fmtThr}).",
                            "Fund the " . strtoupper($providerId) . " wallet float to prevent automatic service suspension on insufficient balance.",
                            self::DEFAULT_ADMIN_LINK,
                            $nowUtc,
                            $nowUtc,
                            $nowUtc,
                        ]
                    );
                } else {
                    $incId = (string)$inc['id'];
                    $incCode = (string)$inc['incident_code'];
                    $this->db->execute(
                        "UPDATE service_availability_incidents SET failure_summary = ?, last_event_at = ? WHERE id = ?",
                        ["Current balance {$fmtBal} is below configured alert threshold ({$fmtThr}).", $nowUtc, $incId]
                    );
                }
                $this->notifyAdmins(
                    $incId,
                    "prov_lowbal:{$providerId}:{$bucketSlot}",
                    'PROVIDER_LOW_BALANCE',
                    'provider_balance',
                    'balance:' . $providerId,
                    "Low Provider Balance: " . strtoupper($providerId) . " ({$fmtBal})",
                    $this->formatAdminIncidentBody([
                        'incident_code' => $incCode,
                        'service_name' => strtoupper($providerId) . ' Wallet Float',
                        'network_or_category' => 'Provider Float',
                        'provider_id' => $providerId,
                        'service_key' => 'balance:' . $providerId,
                        'current_status' => 'LOW_BALANCE',
                        'incident_time' => $nowUtc . ' UTC',
                        'failure_summary' => "Provider wallet float is {$fmtBal} (threshold: {$fmtThr}).",
                        'affected_attempts' => 1,
                        'recommended_action' => "Top up " . strtoupper($providerId) . " wallet soon to avoid failed orders.",
                        'admin_link' => self::DEFAULT_ADMIN_LINK,
                    ]),
                    'warning',
                    self::DEFAULT_ADMIN_LINK,
                    false // Keep routine low-balance reminders in-app unless newly critical
                );
                return ['alert' => 'PROVIDER_LOW_BALANCE', 'balance' => $walletBal];
            }

            // Resolve low-balance incident automatically once funded above threshold
            if ($walletBal !== null && $walletBal >= $lowBalThreshold) {
                $openBal = $this->findActiveIncident('provider_balance', 'balance:' . $providerId);
                if ($openBal) {
                    $this->db->execute(
                        "UPDATE service_availability_incidents SET incident_status = 'RESOLVED', current_availability_status = 'ACTIVE', resolved_at = ?, last_event_at = ? WHERE id = ?",
                        [$nowUtc, $nowUtc, $openBal['id']]
                    );
                }
            }

            return ['alert' => null];
        } catch (Throwable $e) {
            error_log('[AvailabilityNotificationService::handleHealthCheckResult] ' . $e->getMessage());
            return ['error' => 'health_check_alert_failed'];
        }
    }

    // -------------------------------------------------------------------------
    // 3. Verified Customer Transaction Notifications (Section 3 & Section 9)
    // -------------------------------------------------------------------------

    /**
     * Dispatches accurate, verified customer notifications for telecom transactions
     * using existing CustomerNotificationDispatcher (never claims success or refund
     * unless verified in financial/provider state).
     */
    public function notifyTelecomTransaction(array $tx): array
    {
        try {
            $userId = trim((string)($tx['user_id'] ?? ''));
            $orderId = trim((string)($tx['order_id'] ?? ''));
            $reference = trim((string)($tx['reference'] ?? ''));
            $serviceType = strtolower(trim((string)($tx['service_type'] ?? 'telecom')));
            $serviceName = trim((string)($tx['service_name'] ?? 'Telecom Service'));
            $recipient = trim((string)($tx['recipient'] ?? ''));
            $amount = (float)($tx['amount'] ?? 0);
            $fmtAmt = '₦' . number_format($amount, 2);
            $outcome = strtolower(trim((string)($tx['outcome'] ?? 'pending'))); // successful | pending | failed
            $refundConfirmed = !empty($tx['refund_confirmed']);
            $refundRef = trim((string)($tx['refund_reference'] ?? ''));
            $sendEmail = array_key_exists('send_email', $tx) ? (bool)$tx['send_email'] : true;

            if ($userId === '' || $reference === '') {
                return ['dispatched' => false, 'reason' => 'missing_user_or_reference'];
            }

            $settings = $this->getSettings();
            $allowInApp = !empty($settings['channels']['in_app']);
            $allowEmail = $sendEmail && !empty($settings['channels']['email']);

            if ($outcome === 'successful') {
                $event = 'telecom_purchase_receipt';
                $title = "Purchase Confirmed: {$serviceName}";
                $message = "Your {$serviceName} purchase ({$fmtAmt}) for {$recipient} succeeded. Reference: {$reference}.";
                $notifType = 'success';
                $statusLabel = 'Completed';
                $metaRows = [
                    'Service' => $serviceName,
                    'Recipient' => $recipient !== '' ? $recipient : 'N/A',
                    'Amount Charged' => $fmtAmt,
                    'Reference' => $reference,
                    'Status' => 'Completed & Verified',
                ];
            } elseif ($outcome === 'failed' && $refundConfirmed) {
                $event = 'telecom_refund_confirmed';
                $title = "Transaction Failed & Refunded: {$serviceName}";
                $refNote = $refundRef !== '' ? " Refund Ref: {$refundRef}." : '';
                $message = "Your {$serviceName} order for {$recipient} could not be completed. Your wallet has been refunded {$fmtAmt}.{$refNote} Order Ref: {$reference}.";
                $notifType = 'warning';
                $statusLabel = 'Failed — Wallet Refunded';
                $metaRows = [
                    'Service' => $serviceName,
                    'Recipient' => $recipient !== '' ? $recipient : 'N/A',
                    'Refund Amount' => $fmtAmt,
                    'Order Reference' => $reference,
                    'Refund Reference' => $refundRef !== '' ? $refundRef : 'Verified in Wallet Ledger',
                    'Status' => 'Refunded to Wallet',
                ];
            } elseif ($outcome === 'failed') {
                $event = 'telecom_purchase_failed';
                $title = "Transaction Failed — Under Review: {$serviceName}";
                $message = "Your {$serviceName} order ({$fmtAmt}) for {$recipient} could not be completed and is currently being investigated by our team. Please do not retry until your status is updated. Reference: {$reference}.";
                $notifType = 'alert';
                $statusLabel = 'Failed — Under Investigation';
                $metaRows = [
                    'Service' => $serviceName,
                    'Recipient' => $recipient !== '' ? $recipient : 'N/A',
                    'Amount' => $fmtAmt,
                    'Reference' => $reference,
                    'Status' => 'Under Investigation (Refund Pending Verification)',
                ];
            } else {
                $event = 'telecom_purchase_pending';
                $title = "Order Processing: {$serviceName}";
                $message = "Your {$serviceName} order ({$fmtAmt}) for {$recipient} is currently processing. We will update your receipt as soon as fulfilment is confirmed. Reference: {$reference}.";
                $notifType = 'info';
                $statusLabel = 'Processing';
                $metaRows = [
                    'Service' => $serviceName,
                    'Recipient' => $recipient !== '' ? $recipient : 'N/A',
                    'Amount' => $fmtAmt,
                    'Reference' => $reference,
                    'Status' => 'Processing',
                ];
            }

            $extraMeta = is_array($tx['extra_meta'] ?? null) ? $tx['extra_meta'] : [];
            if (!empty($extraMeta)) {
                $statusVal = $metaRows['Status'] ?? null;
                unset($metaRows['Status']);
                foreach ($extraMeta as $mk => $mv) {
                    $mkStr = trim((string)$mk);
                    $mvStr = is_scalar($mv) ? trim((string)$mv) : '';
                    if ($mkStr !== '' && $mvStr !== '') {
                        $metaRows[$mkStr] = $mvStr;
                    }
                }
                if ($statusVal !== null) {
                    $metaRows['Status'] = $statusVal;
                }
            }

            $scopeId = $orderId !== '' ? $orderId : $reference;
            $eventKey = "{$event}:{$serviceType}:{$scopeId}";
            $res = CustomerNotificationDispatcher::dispatch($this->db, [
                'user_id' => $userId,
                'event' => $event,
                'event_key' => $eventKey,
                'domain' => 'telecom_' . $serviceType,
                'record_id' => $orderId !== '' ? $orderId : $reference,
                'reference' => $reference,
                'title' => $title,
                'message' => $message,
                'notif_type' => $notifType,
                'category' => 'service',
                'action_link' => self::DEFAULT_CUSTOMER_LINK,
                'action_label' => 'View Order History',
                'service_name' => $serviceName,
                'status_label' => $statusLabel,
                'email_subject' => $title . ' — HAMBAK TECH',
                'email_heading' => $title,
                'email_meta_rows' => $metaRows,
                'send_in_app' => $allowInApp,
                'send_message' => $allowInApp,
                'send_email' => $allowEmail,
                'audit_action' => strtoupper($event),
            ]);

            // Record delivery log in service_notification_deliveries for unified admin traceability
            $userRow = $this->db->fetchOne("SELECT full_name, email FROM users WHERE id = ? LIMIT 1", [$userId]);
            if ($allowInApp) {
                $inAppSt = ($res['channels']['notifications'] ?? 'skipped') === 'sent' ? 'sent' : 'skipped';
                $this->recordDelivery(null, "tx:{$eventKey}:in_app:{$userId}", 'customer', $userId, (string)($userRow['full_name'] ?? 'Customer'), (string)($userRow['email'] ?? ''), 'in_app', strtoupper($event), 'telecom_' . $serviceType, $reference, $title, $message, $inAppSt, null);
            }
            if ($allowEmail && (($res['channels']['email'] ?? 'skipped') === 'sent' || ($res['channels']['email'] ?? 'skipped') === 'failed')) {
                $emailSt = ($res['channels']['email'] ?? '') === 'sent' ? 'sent' : 'failed';
                $emailErr = $res['email_error'] ?? null;
                $this->recordDelivery(null, "tx:{$eventKey}:email:{$userId}", 'customer', $userId, (string)($userRow['full_name'] ?? 'Customer'), (string)($userRow['email'] ?? ''), 'email', strtoupper($event), 'telecom_' . $serviceType, $reference, $title, $message, $emailSt, $emailErr);
                if ($emailSt === 'failed') {
                    $this->notifyAdminDeliveryFailure("tx:{$reference}", $title, (string)$emailErr);
                }
            }

            return $res;
        } catch (Throwable $e) {
            error_log('[AvailabilityNotificationService::notifyTelecomTransaction] ' . $e->getMessage());
            return ['dispatched' => false, 'error' => 'tx_notification_failed'];
        }
    }

    // -------------------------------------------------------------------------
    // 4. Relevant Customer Targeting & Admin Recipient Discovery
    // -------------------------------------------------------------------------

    /**
     * Returns ONLY authorized active administrators.
     */
    public function getAuthorizedAdmins(): array
    {
        try {
            return $this->db->fetchAll(
                "SELECT id, full_name, email, role
                 FROM users
                 WHERE role IN ('superadmin', 'admin', 'manager', 'staff', 'support')
                   AND (status IS NULL OR LOWER(status) IN ('active', 'verified', '1'))
                   AND (is_active IS NULL OR is_active = 1)
                 ORDER BY FIELD(role, 'superadmin', 'admin', 'manager', 'staff', 'support')"
            );
        } catch (Throwable) {
            try {
                return $this->db->fetchAll(
                    "SELECT id, full_name, email, role
                     FROM users
                     WHERE role IN ('superadmin', 'admin', 'manager')
                     LIMIT 25"
                );
            } catch (Throwable) {
                return [];
            }
        }
    }

    /**
     * Returns ONLY customers relevant to the affected service/network/category
     * based on actual order/transaction history within `customer_lookback_days`.
     */
    public function getRelevantCustomers(string $domain, string $key, string $networkOrCat = ''): array
    {
        $settings = $this->getSettings();
        $days = (int)$settings['customer_lookback_days'];
        $domain = strtolower(trim($domain));
        $key = trim($key);
        $net = strtoupper(trim($networkOrCat));

        try {
            if ($domain === 'telecom_plan') {
                // Determine exact network of this plan if not passed
                if (!in_array($net, ['MTN', 'AIRTEL', 'GLO', '9MOBILE'], true)) {
                    $p = $this->db->fetchOne("SELECT network FROM telecom_plans WHERE id = ? LIMIT 1", [$key]);
                    $net = strtoupper(trim((string)($p['network'] ?? '')));
                }
                if ($net !== '') {
                    return $this->db->fetchAll(
                        "SELECT DISTINCT u.id, u.full_name, u.email
                         FROM telecom_orders o
                         INNER JOIN users u ON u.id = o.user_id
                         WHERE u.role = 'customer'
                           AND LOWER(COALESCE(o.service_type, '')) = 'data'
                           AND UPPER(COALESCE(o.network, '')) = ?
                           AND o.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                         LIMIT 500",
                        [$net, $days]
                    );
                }
                return [];
            }

            if ($domain === 'airtime') {
                $targetNet = strtoupper(str_replace('airtime:', '', $key));
                if ($targetNet === '') {
                    $targetNet = $net;
                }
                if ($targetNet !== '') {
                    return $this->db->fetchAll(
                        "SELECT DISTINCT u.id, u.full_name, u.email
                         FROM telecom_orders o
                         INNER JOIN users u ON u.id = o.user_id
                         WHERE u.role = 'customer'
                           AND LOWER(COALESCE(o.service_type, '')) = 'airtime'
                           AND UPPER(COALESCE(o.network, '')) = ?
                           AND o.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                         LIMIT 500",
                        [$targetNet, $days]
                    );
                }
                return [];
            }

            if ($domain === 'telecom_category') {
                $cat = strtolower(str_replace('category:', '', $key));
                return $this->db->fetchAll(
                    "SELECT DISTINCT u.id, u.full_name, u.email
                     FROM telecom_orders o
                     INNER JOIN users u ON u.id = o.user_id
                     WHERE u.role = 'customer'
                       AND LOWER(COALESCE(o.service_type, '')) = ?
                       AND o.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                     LIMIT 500",
                    [$cat, $days]
                );
            }

            if ($domain === 'service_catalogue' || $domain === 'verification') {
                return $this->db->fetchAll(
                    "SELECT DISTINCT u.id, u.full_name, u.email
                     FROM transactions t
                     INNER JOIN users u ON u.id = t.user_id
                     WHERE u.role = 'customer'
                       AND (LOWER(COALESCE(t.service_type, '')) = ? OR LOWER(COALESCE(t.description, '')) LIKE ?)
                       AND t.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                     LIMIT 500",
                    [strtolower($key), '%' . strtolower($key) . '%', $days]
                );
            }
        } catch (Throwable $e) {
            error_log('[AvailabilityNotificationService::getRelevantCustomers] ' . $e->getMessage());
        }

        return [];
    }

    // -------------------------------------------------------------------------
    // 5. Channel Dispatchers (In-App + SMTP Email) & Retry Queue
    // -------------------------------------------------------------------------

    public function notifyAdmins(
        ?string $incidentId,
        string $baseDedupKey,
        string $eventType,
        string $domain,
        string $key,
        string $title,
        string $body,
        string $notifType = 'warning',
        string $actionLink = self::DEFAULT_ADMIN_LINK,
        bool $allowEmail = true
    ): array {
        $settings = $this->getSettings();
        $admins = $this->getAuthorizedAdmins();
        $stats = ['targeted' => count($admins), 'in_app' => 0, 'email' => 0, 'failed' => 0, 'skipped_dedup' => 0];
        $useInApp = !empty($settings['channels']['in_app']);
        $useEmail = $allowEmail && !empty($settings['channels']['email']) && !empty($settings['notify_admins_email']);

        foreach ($admins as $adm) {
            $uid = (string)($adm['id'] ?? '');
            $name = trim((string)($adm['full_name'] ?? 'Administrator'));
            $email = trim((string)($adm['email'] ?? ''));
            if ($uid === '') {
                continue;
            }

            if ($useInApp) {
                $dk = self::clipKey("{$baseDedupKey}:adm:in_app:{$uid}");
                if ($this->hasDelivery($dk)) {
                    $stats['skipped_dedup']++;
                } else {
                    $inserted = $this->insertInAppNotification($uid, $title, $body, $notifType, $actionLink, $dk);
                    $this->recordDelivery($incidentId, $dk, 'admin', $uid, $name, $email, 'in_app', $eventType, $domain, $key, $title, $body, $inserted ? 'sent' : 'skipped', null);
                    if ($inserted) {
                        $stats['in_app']++;
                    }
                }
            }

            if ($useEmail && $email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
                $dk = self::clipKey("{$baseDedupKey}:adm:email:{$uid}");
                if ($this->hasDelivery($dk)) {
                    $stats['skipped_dedup']++;
                } else {
                    $send = $this->sendPlainEmail($email, $name, "[HAMBAK Alert] {$title}", $title, $body, $actionLink, 'Open Availability Centre');
                    $st = !empty($send['success']) ? 'sent' : 'failed';
                    $err = !empty($send['success']) ? null : (string)($send['error'] ?? 'SMTP send failed');
                    $this->recordDelivery($incidentId, $dk, 'admin', $uid, $name, $email, 'email', $eventType, $domain, $key, $title, $body, $st, $err);
                    if ($st === 'sent') {
                        $stats['email']++;
                    } else {
                        $stats['failed']++;
                        $this->notifyAdminDeliveryFailure($incidentId ?? $key, $title, (string)$err);
                    }
                }
            }
        }

        return $stats;
    }

    public function notifyRelevantCustomers(
        ?string $incidentId,
        string $baseDedupKey,
        string $eventType,
        string $domain,
        string $key,
        string $serviceName,
        string $networkOrCat,
        string $title,
        string $body,
        string $notifType = 'warning',
        bool $allowEmail = false
    ): array {
        $customers = $this->getRelevantCustomers($domain, $key, $networkOrCat);
        $settings = $this->getSettings();
        $useInApp = !empty($settings['channels']['in_app']);
        $useEmail = $allowEmail && !empty($settings['channels']['email']);
        $stats = ['targeted' => count($customers), 'sent' => 0, 'email_sent' => 0, 'failed' => 0, 'skipped_dedup' => 0];

        foreach ($customers as $c) {
            $uid = (string)($c['id'] ?? '');
            $name = trim((string)($c['full_name'] ?? 'Customer'));
            $email = trim((string)($c['email'] ?? ''));
            if ($uid === '') {
                continue;
            }

            if ($useInApp) {
                $dk = self::clipKey("{$baseDedupKey}:cust:in_app:{$uid}");
                if ($this->hasDelivery($dk)) {
                    $stats['skipped_dedup']++;
                } else {
                    $ok = $this->insertInAppNotification($uid, $title, $body, $notifType, self::DEFAULT_CUSTOMER_LINK, $dk);
                    $this->recordDelivery($incidentId, $dk, 'customer', $uid, $name, $email, 'in_app', $eventType, $domain, $key, $title, $body, $ok ? 'sent' : 'skipped', null);
                    if ($ok) {
                        $stats['sent']++;
                    }
                }
            }

            if ($useEmail && $email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
                $dk = self::clipKey("{$baseDedupKey}:cust:email:{$uid}");
                if ($this->hasDelivery($dk)) {
                    $stats['skipped_dedup']++;
                } else {
                    $send = $this->sendPlainEmail($email, $name, "{$title} — HAMBAK TECH", $title, $body, self::DEFAULT_CUSTOMER_LINK, 'Open Customer Dashboard');
                    $st = !empty($send['success']) ? 'sent' : 'failed';
                    $err = !empty($send['success']) ? null : (string)($send['error'] ?? 'SMTP send failed');
                    $this->recordDelivery($incidentId, $dk, 'customer', $uid, $name, $email, 'email', $eventType, $domain, $key, $title, $body, $st, $err);
                    if ($st === 'sent') {
                        $stats['email_sent']++;
                    } else {
                        $stats['failed']++;
                        $this->notifyAdminDeliveryFailure($incidentId ?? $key, $title, (string)$err);
                    }
                }
            }
        }

        return $stats;
    }

    /**
     * Emits an in-app-only admin alert when an external email delivery fails (Requirement #2.12).
     * Never recurses into email.
     */
    private function notifyAdminDeliveryFailure(string $refKey, string $failedTitle, string $errorMsg): void
    {
        try {
            $slot = (string)floor(time() / 900); // dedup per 15-min window
            $safeErr = self::sanitizeMessage($errorMsg);
            $admins = $this->getAuthorizedAdmins();
            foreach ($admins as $adm) {
                $uid = (string)($adm['id'] ?? '');
                if ($uid === '') {
                    continue;
                }
                $ek = self::clipKey("delivery_fail:{$refKey}:{$slot}:{$uid}");
                $this->insertInAppNotification(
                    $uid,
                    "Notification Delivery Failed",
                    "Failed to deliver email alert \"{$failedTitle}\". Reason: {$safeErr}. Open Notification Management → Service Incidents & Alerts to retry safely.",
                    'alert',
                    '/admin?tab=notifications',
                    $ek
                );
            }
        } catch (Throwable) {
        }
    }

    /**
     * Safely retries a single failed notification delivery (never triggers debits/purchases).
     */
    public function retryDelivery(string $deliveryId, ?array $admin = null): array
    {
        $row = $this->db->fetchOne("SELECT * FROM service_notification_deliveries WHERE id = ? LIMIT 1", [$deliveryId]);
        if (!$row) {
            throw new \RuntimeException('Delivery record not found.', 404);
        }
        if ((string)$row['status'] === 'sent') {
            return ['retried' => false, 'status' => 'sent', 'message' => 'Delivery already succeeded.'];
        }
        $attempts = (int)($row['attempts'] ?? 1);
        $maxAttempts = max(1, (int)($row['max_attempts'] ?? 3));
        $channel = (string)$row['channel'];

        if (in_array($channel, ['whatsapp', 'sms'], true)) {
            $this->db->execute(
                "UPDATE service_notification_deliveries SET status = 'skipped', error_message = 'Channel gateway not configured.', next_retry_at = NULL WHERE id = ?",
                [$deliveryId]
            );
            return ['retried' => false, 'status' => 'skipped', 'message' => strtoupper($channel) . ' gateway is not configured.'];
        }

        $newAttempts = $attempts + 1;
        if ($channel === 'in_app') {
            $uid = (string)($row['user_id'] ?? '');
            $ok = $uid !== '' && $this->insertInAppNotification(
                $uid,
                (string)$row['title'],
                (string)$row['message'],
                'warning',
                $row['audience'] === 'admin' ? self::DEFAULT_ADMIN_LINK : self::DEFAULT_CUSTOMER_LINK,
                self::clipKey((string)$row['dedup_key'] . ":r{$newAttempts}")
            );
            $st = $ok ? 'sent' : 'failed';
            $this->db->execute(
                "UPDATE service_notification_deliveries SET status = ?, attempts = ?, sent_at = CASE WHEN ?='sent' THEN NOW() ELSE sent_at END, next_retry_at = NULL, error_message = NULL WHERE id = ?",
                [$st, $newAttempts, $st, $deliveryId]
            );
            return ['retried' => true, 'status' => $st, 'attempts' => $newAttempts];
        }

        // Email retry
        $toEmail = trim((string)($row['recipient_contact'] ?? ''));
        $toName = trim((string)($row['recipient_name'] ?? 'User'));
        if ($toEmail === '' || !filter_var($toEmail, FILTER_VALIDATE_EMAIL)) {
            $this->db->execute(
                "UPDATE service_notification_deliveries SET status = 'failed', attempts = ?, error_message = 'Invalid recipient email address', next_retry_at = NULL WHERE id = ?",
                [$newAttempts, $deliveryId]
            );
            return ['retried' => true, 'status' => 'failed', 'attempts' => $newAttempts, 'error' => 'Invalid recipient email address'];
        }

        $link = $row['audience'] === 'admin' ? self::DEFAULT_ADMIN_LINK : self::DEFAULT_CUSTOMER_LINK;
        $cta = $row['audience'] === 'admin' ? 'Open Availability Centre' : 'Open Customer Dashboard';
        $res = $this->sendPlainEmail($toEmail, $toName, (string)$row['title'], (string)$row['title'], (string)$row['message'], $link, $cta);
        if (!empty($res['success'])) {
            $this->db->execute(
                "UPDATE service_notification_deliveries SET status = 'sent', attempts = ?, sent_at = NOW(), error_message = NULL, next_retry_at = NULL WHERE id = ?",
                [$newAttempts, $deliveryId]
            );
            return ['retried' => true, 'status' => 'sent', 'attempts' => $newAttempts];
        }

        $err = self::sanitizeMessage((string)($res['error'] ?? 'SMTP retry failed'));
        $backoffMin = $newAttempts * 15;
        $nextRetry = $newAttempts < $maxAttempts ? gmdate('Y-m-d H:i:s', time() + ($backoffMin * 60)) : null;
        $this->db->execute(
            "UPDATE service_notification_deliveries SET status = 'failed', attempts = ?, error_message = ?, next_retry_at = ? WHERE id = ?",
            [$newAttempts, substr($err, 0, 490), $nextRetry, $deliveryId]
        );
        return ['retried' => true, 'status' => 'failed', 'attempts' => $newAttempts, 'error' => $err];
    }

    /**
     * Runs periodic unresolved incident reminders & retries due failed deliveries.
     * Safe to trigger manually from Admin UI or via cPanel cron.
     */
    public function processRemindersAndRetries(?array $admin = null, bool $allowEmail = true): array
    {
        $settings = $this->getSettings();
        $remMin = (int)$settings['reminder_interval_minutes'];
        $nowUtc = gmdate('Y-m-d H:i:s');

        $remindersSent = 0;
        $dueIncidents = $this->db->fetchAll(
            "SELECT * FROM service_availability_incidents
             WHERE incident_status IN ('OPEN', 'PENDING_ACTIVATION')
               AND COALESCE(last_reminder_at, last_notified_at, opened_at) <= DATE_SUB(?, INTERVAL ? MINUTE)
             ORDER BY opened_at ASC
             LIMIT 20",
            [$nowUtc, $remMin]
        );
        foreach ($dueIncidents as $inc) {
            $nextCount = (int)($inc['reminder_count'] ?? 0) + 1;
            $statusLbl = (string)$inc['incident_status'];
            $title = $statusLbl === 'PENDING_ACTIVATION'
                ? "Reminder #{$nextCount}: Awaiting Activation — {$inc['service_name']}"
                : "Reminder #{$nextCount}: Unresolved Incident — {$inc['service_name']}";
            $body = $this->formatAdminIncidentBody([
                'incident_code' => (string)$inc['incident_code'],
                'service_name' => (string)$inc['service_name'],
                'network_or_category' => (string)($inc['network_or_category'] ?? 'Service'),
                'provider_id' => (string)($inc['provider_id'] ?? 'unknown'),
                'service_key' => (string)$inc['service_key'],
                'current_status' => (string)$inc['current_availability_status'],
                'incident_time' => (string)$inc['opened_at'] . ' UTC',
                'failure_summary' => (string)($inc['failure_summary'] ?? 'Incident still unresolved.'),
                'affected_attempts' => (int)($inc['affected_attempts'] ?? 0),
                'recommended_action' => (string)($inc['recommended_action'] ?? 'Review service in Service Availability panel.'),
                'admin_link' => self::DEFAULT_ADMIN_LINK,
            ]);
            $this->notifyAdmins(
                (string)$inc['id'],
                "inc:{$inc['id']}:rem:{$nextCount}",
                'INCIDENT_REMINDER',
                (string)$inc['service_domain'],
                (string)$inc['service_key'],
                $title,
                $body,
                $statusLbl === 'PENDING_ACTIVATION' ? 'info' : 'warning',
                self::DEFAULT_ADMIN_LINK,
                $allowEmail
            );
            $this->db->execute(
                "UPDATE service_availability_incidents SET reminder_count = ?, last_reminder_at = ? WHERE id = ?",
                [$nextCount, $nowUtc, $inc['id']]
            );
            $remindersSent++;
        }

        $retriesAttempted = 0;
        $retriesSucceeded = 0;
        $dueRetries = $this->db->fetchAll(
            "SELECT id FROM service_notification_deliveries
             WHERE status = 'failed'
               AND attempts < max_attempts
               AND next_retry_at IS NOT NULL
               AND next_retry_at <= ?
             ORDER BY next_retry_at ASC
             LIMIT 25",
            [$nowUtc]
        );
        foreach ($dueRetries as $dr) {
            try {
                $r = $this->retryDelivery((string)$dr['id'], $admin);
                if (!empty($r['retried'])) {
                    $retriesAttempted++;
                    if (($r['status'] ?? '') === 'sent') {
                        $retriesSucceeded++;
                    }
                }
            } catch (Throwable) {
            }
        }

        return [
            'checked_at' => $nowUtc . ' UTC',
            'reminders_sent' => $remindersSent,
            'retries_attempted' => $retriesAttempted,
            'retries_succeeded' => $retriesSucceeded,
        ];
    }

    // -------------------------------------------------------------------------
    // 6. Admin Notification Centre Overview & Read Actions (Section 5)
    // -------------------------------------------------------------------------

    /**
     * Ensures currently known live PROVIDER_ERROR services (like Airtel plan_ud_247)
     * appear as tracked OPEN incidents on first dashboard load (non-spammy, idempotent).
     */
    public function syncExistingProviderErrorIncidents(): void
    {
        try {
            $errRows = $this->db->fetchAll(
                "SELECT * FROM service_availability_states
                 WHERE effective_status IN ('PROVIDER_ERROR', 'INSUFFICIENT_BALANCE')
                 LIMIT 25"
            );
            $nowUtc = gmdate('Y-m-d H:i:s');
            foreach ($errRows as $r) {
                $dom = (string)$r['service_domain'];
                $key = (string)$r['service_key'];
                if ($this->findActiveIncident($dom, $key)) {
                    continue;
                }
                $name = (string)($r['service_name'] ?: $key);
                $meta = $this->resolveServiceMetadata($dom, $key, $name);
                $incId = self::uuid();
                $incCode = $this->generateIncidentCode();
                $reason = self::sanitizeMessage((string)($r['last_failure_reason'] ?? 'Repeated upstream provider errors detected.'));
                $this->db->execute(
                    "INSERT INTO service_availability_incidents
                        (id, incident_code, service_domain, service_key, service_name, network_or_category,
                         provider_id, event_type, severity, incident_status, current_availability_status,
                         affected_attempts, failure_code, failure_summary, recommended_action,
                         admin_dashboard_link, is_read, opened_at, last_event_at, last_notified_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, 'REPEATED_FAILURES', 'critical', 'OPEN', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)",
                    [
                        $incId,
                        $incCode,
                        $dom,
                        $key,
                        substr($name, 0, 190),
                        substr($meta['network_or_category'], 0, 80),
                        (string)($r['provider_id'] ?? 'ulamadata'),
                        (string)$r['effective_status'],
                        max(1, (int)($r['consecutive_failures'] ?? 1)),
                        (string)($r['last_failure_code'] ?? 'PROVIDER_ERROR'),
                        substr($reason, 0, 490),
                        $this->buildRecommendedAction('REPEATED_FAILURES', (string)($r['provider_id'] ?? 'provider'), $name),
                        self::DEFAULT_ADMIN_LINK,
                        (string)($r['last_failure_at'] ?? $nowUtc),
                        $nowUtc,
                        $nowUtc,
                    ]
                );
            }
        } catch (Throwable) {
        }
    }

    public function getAdminOverview(array $filters = []): array
    {
        $this->syncExistingProviderErrorIncidents();

        $view = strtolower(trim((string)($filters['view'] ?? 'all')));
        $search = trim((string)($filters['search'] ?? ''));

        $countsRow = $this->db->fetchOne(
            "SELECT
                SUM(CASE WHEN incident_status = 'OPEN' THEN 1 ELSE 0 END) AS active_incidents,
                SUM(CASE WHEN incident_status = 'OPEN' AND opened_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR) THEN 1 ELSE 0 END) AS newly_unavailable,
                SUM(CASE WHEN incident_status = 'RESOLVED' AND resolved_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) AS recovered,
                SUM(CASE WHEN incident_status = 'PENDING_ACTIVATION' THEN 1 ELSE 0 END) AS pending_activation,
                SUM(CASE WHEN event_type = 'PROVIDER_AUTH_ERROR' AND incident_status != 'RESOLVED' THEN 1 ELSE 0 END) AS auth_failures,
                SUM(CASE WHEN event_type IN ('REPEATED_FAILURES','AUTO_SUSPENDED') AND incident_status != 'RESOLVED' THEN 1 ELSE 0 END) AS repeated_errors,
                SUM(CASE WHEN is_read = 0 AND incident_status != 'RESOLVED' THEN 1 ELSE 0 END) AS unread_count,
                COUNT(*) AS total_incidents
             FROM service_availability_incidents"
        ) ?: [];

        $delCounts = $this->db->fetchOne(
            "SELECT
                COUNT(*) AS total_deliveries,
                SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent_count,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count
             FROM service_notification_deliveries"
        ) ?: [];

        $where = ['1=1'];
        $params = [];
        if ($view === 'active') {
            $where[] = "incident_status = 'OPEN'";
        } elseif ($view === 'newly_unavailable') {
            $where[] = "incident_status = 'OPEN' AND opened_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)";
        } elseif ($view === 'pending_activation') {
            $where[] = "incident_status = 'PENDING_ACTIVATION'";
        } elseif ($view === 'recovered') {
            $where[] = "incident_status = 'RESOLVED'";
        } elseif ($view === 'auth_failures') {
            $where[] = "event_type = 'PROVIDER_AUTH_ERROR'";
        } elseif ($view === 'repeated_errors') {
            $where[] = "event_type IN ('REPEATED_FAILURES', 'AUTO_SUSPENDED')";
        } elseif ($view === 'unread') {
            $where[] = "is_read = 0";
        }

        if ($search !== '') {
            $where[] = "(service_name LIKE ? OR service_key LIKE ? OR incident_code LIKE ? OR COALESCE(provider_id,'') LIKE ? OR COALESCE(failure_summary,'') LIKE ?)";
            $like = '%' . $search . '%';
            array_push($params, $like, $like, $like, $like, $like);
        }

        $incidents = $this->db->fetchAll(
            "SELECT * FROM service_availability_incidents WHERE " . implode(' AND ', $where) . " ORDER BY FIELD(incident_status, 'PENDING_ACTIVATION', 'OPEN', 'RESOLVED'), last_event_at DESC LIMIT 100",
            $params
        );

        $deliveries = $this->db->fetchAll(
            "SELECT id, incident_id, audience, recipient_name, recipient_contact, channel, event_type,
                    service_domain, service_key, title, status, attempts, max_attempts, error_message,
                    next_retry_at, sent_at, created_at
             FROM service_notification_deliveries
             ORDER BY created_at DESC
             LIMIT 100"
        );

        return [
            'counts' => [
                'active_incidents' => (int)($countsRow['active_incidents'] ?? 0),
                'newly_unavailable' => (int)($countsRow['newly_unavailable'] ?? 0),
                'recovered' => (int)($countsRow['recovered'] ?? 0),
                'pending_activation' => (int)($countsRow['pending_activation'] ?? 0),
                'auth_failures' => (int)($countsRow['auth_failures'] ?? 0),
                'repeated_errors' => (int)($countsRow['repeated_errors'] ?? 0),
                'unread_count' => (int)($countsRow['unread_count'] ?? 0),
                'total_incidents' => (int)($countsRow['total_incidents'] ?? 0),
                'total_deliveries' => (int)($delCounts['total_deliveries'] ?? 0),
                'sent_deliveries' => (int)($delCounts['sent_count'] ?? 0),
                'failed_deliveries' => (int)($delCounts['failed_count'] ?? 0),
            ],
            'incidents' => $incidents,
            'deliveries' => $deliveries,
            'settings' => $this->getSettings(),
        ];
    }

    public function markIncidentRead(string $incidentId, ?array $admin = null): void
    {
        $actorId = $admin ? (string)($admin['id'] ?? '') : null;
        $this->db->execute(
            "UPDATE service_availability_incidents SET is_read = 1, read_at = NOW(), read_by = ? WHERE id = ?",
            [$actorId !== '' ? $actorId : null, $incidentId]
        );
    }

    public function markAllIncidentsRead(?array $admin = null): void
    {
        $actorId = $admin ? (string)($admin['id'] ?? '') : null;
        $this->db->execute(
            "UPDATE service_availability_incidents SET is_read = 1, read_at = NOW(), read_by = ? WHERE is_read = 0",
            [$actorId !== '' ? $actorId : null]
        );
    }

    // -------------------------------------------------------------------------
    // 7. Internal Helpers (Never Leak Credentials)
    // -------------------------------------------------------------------------

    private function findActiveIncident(string $domain, string $key): ?array
    {
        $row = $this->db->fetchOne(
            "SELECT * FROM service_availability_incidents
             WHERE service_domain = ? AND service_key = ? AND incident_status IN ('OPEN', 'PENDING_ACTIVATION')
             ORDER BY opened_at DESC LIMIT 1",
            [$domain, $key]
        );
        return $row ?: null;
    }

    private function hasDelivery(string $dedupKey): bool
    {
        $row = $this->db->fetchOne(
            "SELECT id FROM service_notification_deliveries WHERE dedup_key = ? LIMIT 1",
            [$dedupKey]
        );
        return (bool)$row;
    }

    public function recordDelivery(
        ?string $incidentId,
        string $dedupKey,
        string $audience,
        ?string $userId,
        string $recipientName,
        string $recipientContact,
        string $channel,
        string $eventType,
        string $domain,
        string $key,
        string $title,
        string $message,
        string $status,
        ?string $errorMessage = null
    ): string {
        $id = self::uuid();
        $safeErr = $errorMessage !== null ? substr(self::sanitizeMessage($errorMessage), 0, 490) : null;
        $nextRetry = ($status === 'failed') ? gmdate('Y-m-d H:i:s', time() + 900) : null;
        $sentAt = ($status === 'sent') ? gmdate('Y-m-d H:i:s') : null;
        try {
            $this->db->execute(
                "INSERT IGNORE INTO service_notification_deliveries
                    (id, incident_id, dedup_key, audience, user_id, recipient_name, recipient_contact,
                     channel, event_type, service_domain, service_key, title, message, status,
                     attempts, max_attempts, error_message, next_retry_at, sent_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 3, ?, ?, ?)",
                [
                    $id,
                    $incidentId,
                    self::clipKey($dedupKey),
                    $audience,
                    $userId,
                    substr($recipientName, 0, 145),
                    substr($recipientContact, 0, 190),
                    $channel,
                    substr($eventType, 0, 48),
                    substr($domain, 0, 40),
                    substr($key, 0, 120),
                    substr($title, 0, 190),
                    $message,
                    $status,
                    $safeErr,
                    $nextRetry,
                    $sentAt,
                ]
            );
        } catch (Throwable $e) {
            error_log('[AvailabilityNotificationService::recordDelivery] ' . $e->getMessage());
        }
        return $id;
    }

    private function insertInAppNotification(
        string $userId,
        string $title,
        string $message,
        string $type,
        string $actionLink,
        string $eventKey
    ): bool {
        $allowed = ['info', 'success', 'warning', 'alert', 'security'];
        $safeType = in_array($type, $allowed, true) ? $type : 'info';
        $ek = substr($eventKey, 0, 158);
        try {
            $exists = $this->db->fetchOne(
                "SELECT id FROM notifications WHERE user_id = ? AND event_key = ? LIMIT 1",
                [$userId, $ek]
            );
            if ($exists) {
                return false;
            }
            $category = 'service_availability';
            $lk = strtolower($eventKey . ' ' . $title);
            if (str_contains($lk, 'refund')) $category = 'refund';
            elseif (str_contains($lk, 'airtime')) $category = 'airtime';
            elseif (str_contains($lk, 'data')) $category = 'data';
            elseif (str_contains($lk, 'wallet')) $category = 'wallet';
            elseif (str_contains($lk, 'auth') || str_contains($lk, 'security')) $category = 'security';
            elseif (str_contains($lk, 'receipt') || str_contains($lk, 'purchase')) $category = 'transaction';

            try {
                $this->db->execute(
                    "INSERT INTO notifications (id, user_id, title, message, type, category, is_read, action_link, event_key)
                     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)",
                    [self::uuid(), $userId, substr($title, 0, 190), $message, $safeType, $category, substr($actionLink, 0, 250), $ek]
                );
            } catch (Throwable) {
                $this->db->execute(
                    "INSERT INTO notifications (id, user_id, title, message, type, is_read, action_link, event_key)
                     VALUES (?, ?, ?, ?, ?, 0, ?, ?)",
                    [self::uuid(), $userId, substr($title, 0, 190), $message, $safeType, substr($actionLink, 0, 250), $ek]
                );
            }
            // Also dispatch background Web Push to subscribed devices (non-blocking fault-isolated)
            try {
                (new WebPushService($this->db))->sendToUser($userId, [
                    'title' => substr($title, 0, 120),
                    'body' => substr($message, 0, 240),
                    'category' => $category,
                    'url' => $actionLink !== '' ? $actionLink : '/dashboard/notifications',
                    'event_key' => $ek,
                ]);
            } catch (Throwable) {
            }
            return true;
        } catch (Throwable) {
            return false;
        }
    }

    private function sendPlainEmail(
        string $toEmail,
        string $toName,
        string $subject,
        string $heading,
        string $bodyText,
        string $actionLink,
        string $ctaLabel
    ): array {
        try {
            $safeName = htmlspecialchars($toName !== '' ? $toName : 'User', ENT_QUOTES, 'UTF-8');
            $safeHeading = htmlspecialchars($heading, ENT_QUOTES, 'UTF-8');
            $safeBody = nl2br(htmlspecialchars($bodyText, ENT_QUOTES, 'UTF-8'));
            $url = 'https://hambaktech.com.ng/' . ltrim($actionLink, '/');
            $safeUrl = htmlspecialchars($url, ENT_QUOTES, 'UTF-8');
            $safeCta = htmlspecialchars($ctaLabel, ENT_QUOTES, 'UTF-8');

            $html = "<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;\">"
                . "<div style=\"background:#0f172a;color:#ffffff;padding:18px 22px;border-radius:12px 12px 0 0;font-weight:800;font-size:16px;\">HAMBAK TECH &amp; SERVICES</div>"
                . "<div style=\"background:#ffffff;padding:22px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;\">"
                . "<p style=\"margin:0 0 10px;color:#0f172a;font-size:14px;\">Hello <strong>{$safeName}</strong>,</p>"
                . "<h2 style=\"margin:0 0 12px;color:#0f172a;font-size:17px;\">{$safeHeading}</h2>"
                . "<div style=\"margin:0 0 18px;color:#334155;font-size:13px;line-height:1.6;\">{$safeBody}</div>"
                . "<a href=\"{$safeUrl}\" style=\"display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:8px;font-size:13px;font-weight:700;\">{$safeCta}</a>"
                . "</div></div>";

            $mailer = new MailService();
            $opts = MailService::NOTIFICATION_OPTIONS + [
                'text_body' => "{$heading}\n\nHello {$toName},\n\n{$bodyText}\n\nDashboard: {$url}",
                'audit_action' => 'SERVICE_AVAILABILITY_NOTIFICATION',
            ];
            $res = $mailer->send($toEmail, $toName !== '' ? $toName : 'User', $subject, $html, null, $opts);
            if (!empty($res['sent']) || !empty($res['smtp_delivered']) || !empty($res['success'])) {
                return ['success' => true, 'error' => null];
            }
            $errMsg = trim((string)($res['error'] ?? ($res['message'] ?? 'SMTP send failed')));
            return ['success' => false, 'error' => $errMsg !== '' ? $errMsg : 'SMTP send failed'];
        } catch (Throwable $e) {
            return ['success' => false, 'error' => $e->getMessage()];
        }
    }

    private function resolveServiceMetadata(string $domain, string $key, string $fallbackName): array
    {
        if ($domain === 'telecom_plan') {
            try {
                $r = $this->db->fetchOne("SELECT network, type FROM telecom_plans WHERE id = ? LIMIT 1", [$key]);
                if ($r) {
                    $net = strtoupper(trim((string)($r['network'] ?? 'Data')));
                    return ['network_or_category' => $net];
                }
            } catch (Throwable) {
            }
            foreach (['MTN', 'AIRTEL', 'GLO', '9MOBILE'] as $n) {
                if (stripos($fallbackName, $n) !== false) {
                    return ['network_or_category' => $n];
                }
            }
            return ['network_or_category' => 'Data Bundles'];
        }
        if ($domain === 'airtime') {
            return ['network_or_category' => strtoupper(str_replace('airtime:', '', $key)) ?: 'Airtime'];
        }
        if ($domain === 'telecom_category') {
            return ['network_or_category' => ucwords(str_replace(['category:', '_'], ['', ' '], $key))];
        }
        if ($domain === 'provider') {
            return ['network_or_category' => 'Provider Gateway'];
        }
        return ['network_or_category' => ucwords(str_replace('_', ' ', $domain))];
    }

    private function formatAdminIncidentBody(array $d): string
    {
        $lines = [
            "Incident: {$d['incident_code']}",
            "Service: {$d['service_name']} ({$d['service_key']})",
            "Network / Category: {$d['network_or_category']}",
            "Provider: {$d['provider_id']}",
            "Current Status: {$d['current_status']}",
            "Time: {$d['incident_time']}",
            "Affected Attempts: {$d['affected_attempts']}",
            "Summary: {$d['failure_summary']}",
            "Recommended Action: {$d['recommended_action']}",
            "Dashboard: https://hambaktech.com.ng{$d['admin_link']}",
        ];
        return implode("\n", $lines);
    }

    private function buildRecommendedAction(string $eventType, string $providerId, string $serviceName): string
    {
        $prov = strtoupper($providerId);
        return match ($eventType) {
            'PROVIDER_AUTH_ERROR' => "Verify {$prov} API credentials and IP whitelist in Admin → Providers & Gateways (do not share keys). Run a health check before re-activating.",
            'INSUFFICIENT_BALANCE', 'PROVIDER_LOW_BALANCE' => "Top up the {$prov} wallet float, run a Provider Health Check, then mark affected services recovered and activate.",
            'SERVICE_DISCONTINUED' => "Confirm with {$prov} whether {$serviceName} has a replacement plan ID. Keep this record discontinued and archived.",
            'SERVICE_UNSUPPORTED' => "Leave {$serviceName} hidden from customers until {$prov} officially enables this endpoint or an alternate provider is configured.",
            'PROVIDER_OUTAGE' => "Check {$prov} upstream status page and wait for recovery. Affected routes remain hidden until confirmed healthy and activated by an admin.",
            default => "Inspect {$serviceName} upstream response logs with {$prov}. Once provider confirms recovery, click Mark Recovered and then Activate.",
        };
    }

    public static function sanitizeMessage(string $raw): string
    {
        $clean = trim($raw);
        if ($clean === '') {
            return 'No additional details recorded.';
        }
        // Strip bearer/token headers, api keys, passwords, secrets
        $patterns = [
            '/(Authorization\s*:\s*(?:Bearer|Token|Basic)\s+)[^\s,"\']+/i' => '$1[REDACTED]',
            '/\b((?:api[_-]?key|secret[_-]?key|password|token|passwd|pwd)\s*[=:]\s*)[^\s,&"\']+/i' => '$1[REDACTED]',
            '/\b(sk_(?:live|test)_[A-Za-z0-9]+)\b/' => '[REDACTED_KEY]',
            '/\b(pk_(?:live|test)_[A-Za-z0-9]+)\b/' => '[REDACTED_KEY]',
        ];
        foreach ($patterns as $rx => $rep) {
            $clean = preg_replace($rx, $rep, $clean) ?? $clean;
        }
        return substr($clean, 0, 480);
    }

    private static function clipKey(string $k): string
    {
        $norm = preg_replace('/[^A-Za-z0-9:._\-]/', '_', $k) ?? $k;
        return strlen($norm) > 175 ? substr(hash('sha256', $norm), 0, 40) . ':' . substr($norm, -120) : $norm;
    }

    private function generateIncidentCode(): string
    {
        return 'INC-' . gmdate('Ymd') . '-' . strtoupper(substr(bin2hex(random_bytes(3)), 0, 6));
    }

    private static function uuid(): string
    {
        $data = random_bytes(16);
        $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
        $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
    }
}
