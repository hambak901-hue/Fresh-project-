<?php
/**
 * @file SmsService.php
 * Transactional & OTP SMS Delivery Service (Termii Integration)
 * Dispatches SMS alerts and redacted-log OTP messages without fabricating delivery.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use HambakTech\Core\Database;
use HambakTech\Core\Security;
use Throwable;

class SmsService
{
    private Database $db;
    private array $config;
    private array $smsSettings;

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
        $this->config = $this->loadGatewayConfig();
        $this->smsSettings = $this->loadSmsSettings();
    }

    private function loadGatewayConfig(): array
    {
        $defaults = [
            'provider' => 'termii',
            'api_key' => trim((string)(getenv('TERMII_API_KEY') ?: '')),
            'sender_id' => trim((string)(getenv('TERMII_SENDER_ID') ?: 'HAMBAKTECH')),
            'route' => 'generic',
            'enabled' => false,
            'balance_units' => 0,
            'templates' => [],
        ];

        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "sms_config" LIMIT 1');
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded)) {
                    $merged = array_merge($defaults, $decoded);
                    if (trim((string)($merged['api_key'] ?? '')) === '' && $defaults['api_key'] !== '') {
                        $merged['api_key'] = $defaults['api_key'];
                    }
                    if (trim((string)($merged['sender_id'] ?? '')) === '') {
                        $merged['sender_id'] = 'HAMBAKTECH';
                    }
                    return $merged;
                }
            }
        } catch (Throwable) {
        }

        return $defaults;
    }

    private function loadSmsSettings(): array
    {
        $defaults = [
            'sms_sender_id' => 'HAMBAKTECH',
            'enable_transaction_sms' => false,
            'enable_otp_sms' => false,
            'sms_rate_per_unit' => 4.5,
        ];

        try {
            $row = $this->db->fetchOne('SELECT setting_value FROM system_settings WHERE setting_key = "sms_settings" LIMIT 1');
            if ($row && !empty($row['setting_value'])) {
                $decoded = json_decode((string)$row['setting_value'], true);
                if (is_array($decoded)) {
                    return array_merge($defaults, $decoded);
                }
            }
        } catch (Throwable) {
        }

        return $defaults;
    }

    public function getConfig(): array
    {
        return $this->config;
    }

    public function getDiagnosticsSummary(): array
    {
        $apiKey = trim((string)($this->config['api_key'] ?? ''));
        return [
            'provider' => (string)($this->config['provider'] ?? 'termii'),
            'configured' => $apiKey !== '',
            'has_api_key' => $apiKey !== '',
            'gateway_enabled' => !empty($this->config['enabled']),
            'otp_sms_enabled' => $this->isOtpEnabled(),
            'sender_id' => (string)($this->config['sender_id'] ?? 'HAMBAKTECH'),
            'route' => (string)($this->config['route'] ?? 'generic'),
        ];
    }

    public function isConfigured(): bool
    {
        return trim((string)($this->config['api_key'] ?? '')) !== '';
    }

    public function isOtpEnabled(): bool
    {
        if (!$this->isConfigured()) {
            return false;
        }
        return !empty($this->config['enabled']) || !empty($this->smsSettings['enable_otp_sms']);
    }

    public static function normalizePhone(string $phone): string
    {
        $clean = preg_replace('/[^0-9]/', '', trim($phone)) ?? '';
        if ($clean === '') {
            return '';
        }
        if (strlen($clean) === 11 && str_starts_with($clean, '0')) {
            return '234' . substr($clean, 1);
        }
        if (strlen($clean) === 10 && in_array($clean[0], ['7', '8', '9'], true)) {
            return '234' . $clean;
        }
        return $clean;
    }

    /**
     * Dispatches SMS via Termii API. Never fakes success when credentials are missing.
     *
     * @param array{
     *   channel?: string,
     *   is_otp?: bool,
     *   log_message?: string
     * } $options
     */
    public function send(string $recipient, string $message, array $options = []): array
    {
        $rawRecipient = trim($recipient);
        $normalizedPhone = self::normalizePhone($rawRecipient);
        $apiKey = trim((string)($this->config['api_key'] ?? ''));
        $senderId = trim((string)($this->config['sender_id'] ?? ($this->smsSettings['sms_sender_id'] ?? 'HAMBAKTECH')));
        if ($senderId === '') {
            $senderId = 'HAMBAKTECH';
        }
        $configuredRoute = strtolower(trim((string)($this->config['route'] ?? 'generic')));
        $channel = strtolower(trim((string)($options['channel'] ?? $configuredRoute)));
        if (!in_array($channel, ['generic', 'dnd', 'whatsapp'], true)) {
            $channel = 'generic';
        }
        $isOtp = !empty($options['is_otp']);
        $units = max(1, (int)ceil(strlen($message) / 160));
        $logMessage = $isOtp
            ? (string)($options['log_message'] ?? 'One-time security verification code dispatched via SMS [OTP REDACTED]')
            : $message;

        if ($normalizedPhone === '' || strlen($normalizedPhone) < 10) {
            return [
                'sent' => false,
                'delivered' => false,
                'channel' => 'sms',
                'recipient' => $rawRecipient,
                'units' => $units,
                'error' => 'Invalid recipient phone number.',
                'log_id' => null,
            ];
        }

        if ($apiKey === '') {
            return [
                'sent' => false,
                'delivered' => false,
                'channel' => 'sms',
                'recipient' => $rawRecipient,
                'units' => $units,
                'error' => 'SMS Gateway API key is not configured.',
                'log_id' => null,
            ];
        }

        $ch = curl_init('https://api.ng.termii.com/api/sms/send');
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode([
                'to' => $normalizedPhone,
                'from' => $senderId,
                'sms' => $message,
                'type' => 'plain',
                'channel' => $channel,
                'api_key' => $apiKey,
            ]),
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json'],
            CURLOPT_TIMEOUT => 15,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $raw = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErr = curl_error($ch);
        curl_close($ch);

        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        $ok = ($raw !== false && $code >= 200 && $code < 300 && (isset($decoded['message_id']) || ($decoded['code'] ?? '') === 'ok'));
        $providerRef = (string)($decoded['message_id'] ?? $decoded['message_id_str'] ?? '');
        $errMsg = $ok ? null : (string)($decoded['message'] ?? $curlErr ?: "Termii HTTP {$code}");
        $logId = Security::generateUuid();

        try {
            $this->db->execute(
                'INSERT INTO sms_logs (id, recipient, message, units, status, provider, provider_reference, error, created_at)
                 VALUES (:id, :rec, :msg, :units, :st, :prov, :ref, :err, NOW())',
                [
                    'id' => $logId,
                    'rec' => $rawRecipient,
                    'msg' => $logMessage,
                    'units' => $units,
                    'st' => $ok ? 'delivered' : 'failed',
                    'prov' => (string)($this->config['provider'] ?? 'termii'),
                    'ref' => $providerRef ?: null,
                    'err' => $errMsg,
                ]
            );
        } catch (Throwable) {
        }

        return [
            'sent' => $ok,
            'delivered' => $ok,
            'channel' => 'sms',
            'recipient' => $rawRecipient,
            'normalized_recipient' => $normalizedPhone,
            'units' => $units,
            'provider_reference' => $providerRef,
            'error' => $errMsg,
            'log_id' => $logId,
        ];
    }

    /**
     * Send Password Reset OTP SMS using active OTP template (never logs plaintext OTP).
     */
    public function sendPasswordResetOtp(string $recipientPhone, string $otpCode, int $expiryMinutes = 15): array
    {
        $templateText = "Your HambakTech password reset code is {{otp_code}}. Valid for {$expiryMinutes} minutes. NEVER disclose this code to anyone.";
        foreach ((array)($this->config['templates'] ?? []) as $tpl) {
            if (($tpl['key'] ?? '') === 'otp' && !empty($tpl['is_active']) && !empty($tpl['content'])) {
                $templateText = (string)$tpl['content'];
                break;
            }
        }
        $body = str_replace(
            ['{{otp_code}}', '{{expiry}}'],
            [$otpCode, "{$expiryMinutes} minutes"],
            $templateText
        );

        return $this->send($recipientPhone, $body, [
            'is_otp' => true,
            'log_message' => "Password reset OTP SMS dispatched (code redacted; valid {$expiryMinutes}m)",
        ]);
    }
}
