<?php
/**
 * @file AdminOpsDailyReportService.php
 * Automated Daily 10:00 PM Africa/Lagos Admin NIN & BVN Operations Accounting Email Service.
 *
 * - Uses existing platform MailService (zero duplicated SMTP transport).
 * - Enforces duplicate-report protection per Africa/Lagos calendar date (`uk_ops_daily_report_key`).
 * - Includes provider costs, admin wallet deductions, company markup, realized profit,
 *   service breakdown, administrator breakdown, failed transactions, and refunds.
 * - Strictly Super Admin configurable & viewable.
 */

declare(strict_types=1);

namespace HambakTech\Services;

use DateTimeImmutable;
use DateTimeZone;
use RuntimeException;
use Throwable;
use HambakTech\Core\Database;
use HambakTech\Core\Security;

class AdminOpsDailyReportService
{
    private Database $db;
    private const TZ = 'Africa/Lagos';

    public function __construct(?Database $db = null)
    {
        $this->db = $db ?? Database::getInstance();
    }

    public function lagosNow(): DateTimeImmutable
    {
        return new DateTimeImmutable('now', new DateTimeZone(self::TZ));
    }

    public function getSettings(): array
    {
        $row = null;
        try {
            $row = $this->db->fetchOne('SELECT * FROM admin_ops_markup_settings WHERE id = "default" LIMIT 1');
        } catch (Throwable) {
            $row = null;
        }
        return [
            'daily_report_enabled' => !empty($row['daily_report_enabled']),
            'daily_report_email' => (string)($row['daily_report_email'] ?? 'admin@hambaktech.com.ng'),
            'daily_report_timezone' => (string)($row['daily_report_timezone'] ?? self::TZ),
            'daily_report_time' => (string)($row['daily_report_time'] ?? '22:00'),
            'has_cron_token' => !empty($row['cron_secret_token']),
            'updated_at' => $row['updated_at'] ?? null,
        ];
    }

    public function getCronSecretToken(): string
    {
        $row = $this->db->fetchOne('SELECT cron_secret_token FROM admin_ops_markup_settings WHERE id = "default" LIMIT 1');
        return (string)($row['cron_secret_token'] ?? '');
    }

    public function saveSettings(array $actor, bool $enabled, string $email): array
    {
        $cleanEmail = strtolower(trim($email));
        if ($cleanEmail === '' || !filter_var($cleanEmail, FILTER_VALIDATE_EMAIL)) {
            throw new RuntimeException('Please provide a valid recipient email address for the daily operations report.', 422);
        }

        $existing = $this->db->fetchOne('SELECT id, cron_secret_token FROM admin_ops_markup_settings WHERE id = "default" LIMIT 1');
        $cronToken = !empty($existing['cron_secret_token']) ? (string)$existing['cron_secret_token'] : bin2hex(random_bytes(24));

        if ($existing) {
            $this->db->execute(
                'UPDATE admin_ops_markup_settings
                 SET daily_report_enabled = :en, daily_report_email = :em, daily_report_timezone = "Africa/Lagos", daily_report_time = "22:00", cron_secret_token = :tok, updated_by = :by, updated_at = NOW()
                 WHERE id = "default"',
                ['en' => $enabled ? 1 : 0, 'em' => $cleanEmail, 'tok' => $cronToken, 'by' => (string)($actor['id'] ?? '')]
            );
        } else {
            $this->db->execute(
                'INSERT INTO admin_ops_markup_settings (id, enabled, markup_type, fixed_amount, percentage_rate, daily_report_enabled, daily_report_email, daily_report_timezone, daily_report_time, cron_secret_token, updated_by)
                 VALUES ("default", 0, "none", 0.00, 0.0000, :en, :em, "Africa/Lagos", "22:00", :tok, :by)',
                ['en' => $enabled ? 1 : 0, 'em' => $cleanEmail, 'tok' => $cronToken, 'by' => (string)($actor['id'] ?? '')]
            );
        }

        return $this->getSettings();
    }

    public function listLogs(int $limit = 30): array
    {
        $safeLimit = max(1, min(100, $limit));
        try {
            $rows = $this->db->fetchAll(
                "SELECT id, report_date, report_key, trigger_source, recipient_email, status, subject, snapshot_json, error_message, sent_at, created_at
                 FROM admin_ops_daily_report_logs
                 ORDER BY created_at DESC
                 LIMIT {$safeLimit}"
            );
            foreach ($rows as &$r) {
                $r['snapshot'] = !empty($r['snapshot_json']) ? json_decode((string)$r['snapshot_json'], true) : null;
                unset($r['snapshot_json']);
            }
            return $rows;
        } catch (Throwable) {
            return [];
        }
    }

    /**
     * Builds the full daily report payload for the given Africa/Lagos calendar date (YYYY-MM-DD).
     * Converts WAT window [00:00:00, 23:59:59] to UTC timestamps to match MySQL server storage.
     */
    public function buildDailyReport(?string $lagosDate = null): array
    {
        $tz = new DateTimeZone(self::TZ);
        $utc = new DateTimeZone('UTC');
        $dateStr = ($lagosDate !== null && preg_match('/^\d{4}-\d{2}-\d{2}$/', $lagosDate))
            ? $lagosDate
            : $this->lagosNow()->format('Y-m-d');

        $startLagos = new DateTimeImmutable($dateStr . ' 00:00:00', $tz);
        $endLagos = new DateTimeImmutable($dateStr . ' 23:59:59', $tz);
        $startUtc = $startLagos->setTimezone($utc)->format('Y-m-d H:i:s');
        $endUtc = $endLagos->setTimezone($utc)->format('Y-m-d H:i:s');

        $totals = $this->db->fetchOne(
            "SELECT
                COUNT(*) AS total_tx,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_tx,
                SUM(CASE WHEN status IN ('pending','processing') THEN 1 ELSE 0 END) AS pending_tx,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_tx,
                SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) AS refunded_tx,
                COALESCE(SUM(provider_cost), 0) AS gross_provider_cost,
                COALESCE(SUM(markup_amount), 0) AS gross_company_markup,
                COALESCE(SUM(wallet_debited), 0) AS total_wallet_deductions,
                COALESCE(SUM(refund_amount), 0) AS total_refunds,
                COALESCE(SUM(provider_cost_refunded), 0) AS total_provider_cost_refunded,
                COALESCE(SUM(markup_refunded), 0) AS total_markup_refunded,
                COALESCE(SUM(company_profit_realized), 0) AS realized_profit,
                COALESCE(SUM(CASE WHEN status NOT IN ('failed','refunded') THEN COALESCE(actual_provider_cost, provider_cost) ELSE 0 END), 0) AS net_provider_cost
             FROM admin_ops_transactions
             WHERE created_at >= :sd AND created_at <= :ed",
            ['sd' => $startUtc, 'ed' => $endUtc]
        ) ?: [];

        $ledgerTotals = $this->db->fetchOne(
            "SELECT
                COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END), 0) AS funding_credits,
                COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE 0 END), 0) AS ledger_debits,
                COALESCE(SUM(CASE WHEN entry_type = 'REFUND' THEN amount ELSE 0 END), 0) AS ledger_refunds
             FROM admin_ops_wallet_ledger
             WHERE created_at >= :sd AND created_at <= :ed",
            ['sd' => $startUtc, 'ed' => $endUtc]
        ) ?: [];

        $serviceRows = $this->db->fetchAll(
            "SELECT
                service_key,
                COALESCE(MAX(service_name), service_key) AS service_name,
                provider_id,
                COUNT(*) AS tx_count,
                SUM(CASE WHEN status IN ('failed','refunded') THEN 1 ELSE 0 END) AS failed_or_refunded,
                COALESCE(SUM(provider_cost), 0) AS provider_costs,
                COALESCE(SUM(markup_amount), 0) AS markup_total,
                COALESCE(SUM(wallet_debited), 0) AS wallet_deducted,
                COALESCE(SUM(refund_amount), 0) AS refund_total,
                COALESCE(SUM(company_profit_realized), 0) AS realized_profit
             FROM admin_ops_transactions
             WHERE created_at >= :sd AND created_at <= :ed
             GROUP BY service_key, provider_id
             ORDER BY wallet_deducted DESC, tx_count DESC",
            ['sd' => $startUtc, 'ed' => $endUtc]
        );

        $adminRows = $this->db->fetchAll(
            "SELECT
                t.user_id,
                COALESCE(u.full_name, t.user_id) AS admin_name,
                COALESCE(u.email, '') AS admin_email,
                COUNT(*) AS tx_count,
                SUM(CASE WHEN t.status IN ('failed','refunded') THEN 1 ELSE 0 END) AS failed_or_refunded,
                COALESCE(SUM(t.provider_cost), 0) AS provider_costs,
                COALESCE(SUM(t.markup_amount), 0) AS markup_total,
                COALESCE(SUM(t.wallet_debited), 0) AS wallet_deducted,
                COALESCE(SUM(t.refund_amount), 0) AS refund_total,
                COALESCE(SUM(t.company_profit_realized), 0) AS realized_profit
             FROM admin_ops_transactions t
             LEFT JOIN users u ON u.id = t.user_id
             WHERE t.created_at >= :sd AND t.created_at <= :ed
             GROUP BY t.user_id, u.full_name, u.email
             ORDER BY wallet_deducted DESC, tx_count DESC",
            ['sd' => $startUtc, 'ed' => $endUtc]
        );

        $failedAndRefunded = $this->db->fetchAll(
            "SELECT t.reference, t.service_key, t.provider_id, t.status, t.provider_cost, t.markup_amount, t.wallet_debited, t.refund_amount, t.created_at,
                    COALESCE(u.full_name, t.user_id) AS admin_name
             FROM admin_ops_transactions t
             LEFT JOIN users u ON u.id = t.user_id
             WHERE t.created_at >= :sd AND t.created_at <= :ed AND t.status IN ('failed', 'refunded')
             ORDER BY t.created_at DESC
             LIMIT 100",
            ['sd' => $startUtc, 'ed' => $endUtc]
        );

        $recon = (new AdminOpsWalletService($this->db))->getAccountingReport([])['reconciliation'] ?? [];

        $fmt = static fn(float $v): string => '₦' . number_format($v, 2);

        $summary = [
            'report_date' => $dateStr,
            'window_lagos' => "{$dateStr} 00:00 – 23:59 WAT",
            'total_transactions' => (int)($totals['total_tx'] ?? 0),
            'completed_transactions' => (int)($totals['completed_tx'] ?? 0),
            'pending_transactions' => (int)($totals['pending_tx'] ?? 0),
            'failed_transactions' => (int)($totals['failed_tx'] ?? 0),
            'refunded_transactions' => (int)($totals['refunded_tx'] ?? 0),
            'gross_provider_cost' => round((float)($totals['gross_provider_cost'] ?? 0), 2),
            'net_provider_cost' => round((float)($totals['net_provider_cost'] ?? 0), 2),
            'wallet_deductions' => round((float)($totals['total_wallet_deductions'] ?? 0), 2),
            'gross_company_markup' => round((float)($totals['gross_company_markup'] ?? 0), 2),
            'markup_refunded' => round((float)($totals['total_markup_refunded'] ?? 0), 2),
            'provider_cost_refunded' => round((float)($totals['total_provider_cost_refunded'] ?? 0), 2),
            'total_refunds' => round((float)($totals['total_refunds'] ?? 0), 2),
            'realized_company_profit' => round((float)($totals['realized_profit'] ?? 0), 2),
            'funding_credits' => round((float)($ledgerTotals['funding_credits'] ?? 0), 2),
            'ledger_debits' => round((float)($ledgerTotals['ledger_debits'] ?? 0), 2),
            'ledger_refunds' => round((float)($ledgerTotals['ledger_refunds'] ?? 0), 2),
            'reconciliation' => $recon,
        ];

        $subject = "HAMBAKTECH Admin NIN/BVN Operations Daily Report — {$dateStr} (10:00 PM WAT)";

        $serviceHtml = '';
        if (empty($serviceRows)) {
            $serviceHtml = '<tr><td colspan="6" style="padding:10px;color:#64748b;text-align:center;">No service transactions recorded today.</td></tr>';
        } else {
            foreach ($serviceRows as $sr) {
                $serviceHtml .= '<tr>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;">' . htmlspecialchars((string)$sr['service_name']) . '<br><span style="font-size:11px;color:#64748b;">' . htmlspecialchars((string)$sr['service_key']) . ' • ' . htmlspecialchars((string)$sr['provider_id']) . '</span></td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . (int)$sr['tx_count'] . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . $fmt((float)$sr['provider_costs']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . $fmt((float)$sr['markup_total']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . $fmt((float)$sr['wallet_deducted']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;color:#059669;">' . $fmt((float)$sr['realized_profit']) . '</td>'
                    . '</tr>';
            }
        }

        $adminHtml = '';
        if (empty($adminRows)) {
            $adminHtml = '<tr><td colspan="6" style="padding:10px;color:#64748b;text-align:center;">No administrator activity recorded today.</td></tr>';
        } else {
            foreach ($adminRows as $ar) {
                $adminHtml .= '<tr>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;">' . htmlspecialchars((string)$ar['admin_name']) . '<br><span style="font-size:11px;color:#64748b;">' . htmlspecialchars((string)$ar['admin_email']) . '</span></td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . (int)$ar['tx_count'] . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . $fmt((float)$ar['provider_costs']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . $fmt((float)$ar['wallet_deducted']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . $fmt((float)$ar['refund_total']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;color:#059669;">' . $fmt((float)$ar['realized_profit']) . '</td>'
                    . '</tr>';
            }
        }

        $failHtml = '';
        if (empty($failedAndRefunded)) {
            $failHtml = '<tr><td colspan="5" style="padding:10px;color:#64748b;text-align:center;">Zero failed or refunded transactions today.</td></tr>';
        } else {
            foreach ($failedAndRefunded as $fr) {
                $failHtml .= '<tr>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:12px;">' . htmlspecialchars((string)$fr['reference']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;">' . htmlspecialchars((string)$fr['service_key']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;">' . htmlspecialchars((string)$fr['admin_name']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-transform:uppercase;font-size:11px;font-weight:600;">' . htmlspecialchars((string)$fr['status']) . '</td>'
                    . '<td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">' . $fmt((float)$fr['refund_amount']) . '</td>'
                    . '</tr>';
            }
        }

        $balLabel = !empty($recon['balanced']) ? 'BALANCED (Variance ₦0.00)' : 'VARIANCE DETECTED (' . $fmt((float)($recon['variance'] ?? 0)) . ')';
        $balColor = !empty($recon['balanced']) ? '#065f46' : '#991b1b';
        $balBg = !empty($recon['balanced']) ? '#ecfdf5' : '#fef2f2';

        $html = <<<HTML
<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
<div style="max-width:760px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
  <div style="background:#0f172a;color:#ffffff;padding:22px 28px;">
    <div style="font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:#94a3b8;">Super Admin Confidential • ADMIN_INTERNAL</div>
    <h1 style="margin:6px 0 4px;font-size:20px;">Admin NIN &amp; BVN Operations — Daily Accounting Report</h1>
    <div style="font-size:13px;color:#cbd5e1;">Date: {$dateStr} (00:00 – 23:59 Africa/Lagos / WAT)</div>
  </div>
  <div style="padding:24px 28px;">
    <div style="padding:12px 16px;border-radius:8px;background:{$balBg};color:{$balColor};font-size:13px;font-weight:700;margin-bottom:20px;">
      Global Ops Wallet Reconciliation: {$balLabel} &nbsp;|&nbsp; Total Wallet Balances: {$fmt((float)($recon['actual_balance'] ?? 0))}
    </div>
    <table style="width:100%;border-collapse:collapse;margin-bottom:24px;">
      <tr>
        <td style="padding:12px;border:1px solid #e2e8f0;width:25%;"><div style="font-size:11px;color:#64748b;">Provider Costs (Net)</div><div style="font-size:17px;font-weight:700;margin-top:4px;">{$fmt($summary['net_provider_cost'])}</div></td>
        <td style="padding:12px;border:1px solid #e2e8f0;width:25%;"><div style="font-size:11px;color:#64748b;">Wallet Deductions</div><div style="font-size:17px;font-weight:700;margin-top:4px;">{$fmt($summary['wallet_deductions'])}</div></td>
        <td style="padding:12px;border:1px solid #e2e8f0;width:25%;"><div style="font-size:11px;color:#64748b;">Company Markup (Gross)</div><div style="font-size:17px;font-weight:700;margin-top:4px;">{$fmt($summary['gross_company_markup'])}</div></td>
        <td style="padding:12px;border:1px solid #e2e8f0;width:25%;background:#ecfdf5;"><div style="font-size:11px;color:#065f46;">Realized Profit (Net)</div><div style="font-size:17px;font-weight:700;color:#047857;margin-top:4px;">{$fmt($summary['realized_company_profit'])}</div></td>
      </tr>
      <tr>
        <td style="padding:12px;border:1px solid #e2e8f0;"><div style="font-size:11px;color:#64748b;">Funding Credits</div><div style="font-size:15px;font-weight:700;margin-top:4px;">{$fmt($summary['funding_credits'])}</div></td>
        <td style="padding:12px;border:1px solid #e2e8f0;"><div style="font-size:11px;color:#64748b;">Total Refunds</div><div style="font-size:15px;font-weight:700;margin-top:4px;">{$fmt($summary['total_refunds'])} ({$summary['refunded_transactions']})</div></td>
        <td style="padding:12px;border:1px solid #e2e8f0;"><div style="font-size:11px;color:#64748b;">Completed / Pending</div><div style="font-size:15px;font-weight:700;margin-top:4px;">{$summary['completed_transactions']} / {$summary['pending_transactions']}</div></td>
        <td style="padding:12px;border:1px solid #e2e8f0;"><div style="font-size:11px;color:#64748b;">Failed Transactions</div><div style="font-size:15px;font-weight:700;margin-top:4px;">{$summary['failed_transactions']}</div></td>
      </tr>
    </table>

    <h3 style="font-size:14px;margin:20px 0 8px;">Service Breakdown</h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#f1f5f9;text-align:left;"><th style="padding:8px;">Service</th><th style="padding:8px;text-align:right;">Txns</th><th style="padding:8px;text-align:right;">Provider Cost</th><th style="padding:8px;text-align:right;">Markup</th><th style="padding:8px;text-align:right;">Debited</th><th style="padding:8px;text-align:right;">Profit</th></tr></thead>
      <tbody>{$serviceHtml}</tbody>
    </table>

    <h3 style="font-size:14px;margin:24px 0 8px;">Administrator Breakdown</h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#f1f5f9;text-align:left;"><th style="padding:8px;">Admin</th><th style="padding:8px;text-align:right;">Txns</th><th style="padding:8px;text-align:right;">Provider Cost</th><th style="padding:8px;text-align:right;">Debited</th><th style="padding:8px;text-align:right;">Refunded</th><th style="padding:8px;text-align:right;">Profit</th></tr></thead>
      <tbody>{$adminHtml}</tbody>
    </table>

    <h3 style="font-size:14px;margin:24px 0 8px;">Failed &amp; Refunded Transactions</h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#f1f5f9;text-align:left;"><th style="padding:8px;">Reference</th><th style="padding:8px;">Service</th><th style="padding:8px;">Admin</th><th style="padding:8px;">Status</th><th style="padding:8px;text-align:right;">Refunded</th></tr></thead>
      <tbody>{$failHtml}</tbody>
    </table>
  </div>
  <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 28px;font-size:11px;color:#64748b;">
    HAMBAK TECH &amp; SERVICES • Automated Super Admin Accounting Report • Confidential (Do not forward to standard admins or customers)
  </div>
</div>
</body></html>
HTML;

        $text = "HAMBAKTECH Admin NIN/BVN Operations Daily Report ({$dateStr} WAT)\n"
            . "Reconciliation: {$balLabel}\n"
            . "Provider Costs (Net): {$fmt($summary['net_provider_cost'])}\n"
            . "Wallet Deductions: {$fmt($summary['wallet_deductions'])}\n"
            . "Company Markup (Gross): {$fmt($summary['gross_company_markup'])}\n"
            . "Realized Profit (Net): {$fmt($summary['realized_company_profit'])}\n"
            . "Funding Credits: {$fmt($summary['funding_credits'])}\n"
            . "Total Refunds: {$fmt($summary['total_refunds'])} ({$summary['refunded_transactions']} txns)\n"
            . "Completed: {$summary['completed_transactions']} | Pending: {$summary['pending_transactions']} | Failed: {$summary['failed_transactions']}\n";

        return [
            'report_date' => $dateStr,
            'report_key' => 'ops_daily_' . $dateStr,
            'subject' => $subject,
            'html' => $html,
            'text' => $text,
            'summary' => $summary,
            'services' => $serviceRows,
            'admins' => $adminRows,
            'failed_and_refunded' => $failedAndRefunded,
        ];
    }

    /**
     * Dispatches the daily report via MailService with strict duplicate-report protection.
     */
    public function dispatchDailyReport(bool $force = false, string $triggerSource = 'cron', ?string $lagosDate = null, ?string $recipientOverride = null): array
    {
        $settings = $this->getSettings();
        $reportDate = ($lagosDate !== null && preg_match('/^\d{4}-\d{2}-\d{2}$/', $lagosDate))
            ? $lagosDate
            : $this->lagosNow()->format('Y-m-d');
        $reportKey = 'ops_daily_' . $reportDate;

        if ($triggerSource === 'cron' && !$settings['daily_report_enabled']) {
            return [
                'success' => true,
                'skipped' => true,
                'report_key' => $reportKey,
                'reason' => 'Daily Admin Ops accounting email is currently disabled by Super Admin.',
            ];
        }

        $recipient = strtolower(trim($recipientOverride ?: $settings['daily_report_email']));
        if ($recipient === '' || !filter_var($recipient, FILTER_VALIDATE_EMAIL)) {
            return [
                'success' => false,
                'skipped' => false,
                'report_key' => $reportKey,
                'error' => 'Invalid recipient email address configured.',
            ];
        }

        // Strict duplicate-report guard (cron never sends twice for the same Africa/Lagos date)
        if (!$force && $triggerSource === 'cron') {
            $existing = $this->db->fetchOne(
                'SELECT id, status, sent_at FROM admin_ops_daily_report_logs WHERE report_key = :rk AND status = "sent" LIMIT 1',
                ['rk' => $reportKey]
            );
            if ($existing) {
                return [
                    'success' => true,
                    'skipped' => true,
                    'report_key' => $reportKey,
                    'reason' => "Report for {$reportDate} was already delivered at {$existing['sent_at']}.",
                ];
            }
        }

        $report = $this->buildDailyReport($reportDate);
        $mail = new MailService();
        $sendRes = $mail->send($recipient, 'HAMBAKTECH Super Admin', $report['subject'], $report['html'], null, [
            'text_body' => $report['text'],
            'audit_action' => 'ADMIN_OPS_DAILY_ACCOUNTING_EMAIL',
        ]);

        $sent = !empty($sendRes['sent']);
        $errMsg = $sent ? null : (string)($sendRes['error'] ?? $sendRes['message'] ?? 'SMTP delivery failed');
        $logId = Security::generateUuid();
        $logKey = $triggerSource === 'cron' ? $reportKey : ($reportKey . '_' . $triggerSource . '_' . date('His') . '_' . substr(bin2hex(random_bytes(2)), 0, 4));
        $srcEnum = in_array($triggerSource, ['cron', 'manual', 'test'], true) ? $triggerSource : 'manual';

        try {
            $this->db->execute(
                'INSERT INTO admin_ops_daily_report_logs
                 (id, report_date, report_key, trigger_source, recipient_email, status, subject, snapshot_json, error_message, sent_at, created_at)
                 VALUES
                 (:id, :rd, :rk, :src, :em, :st, :sub, :snap, :err, :sent_at, NOW())
                 ON DUPLICATE KEY UPDATE
                 status = VALUES(status), recipient_email = VALUES(recipient_email), error_message = VALUES(error_message), sent_at = VALUES(sent_at), snapshot_json = VALUES(snapshot_json)',
                [
                    'id' => $logId,
                    'rd' => $reportDate,
                    'rk' => $logKey,
                    'src' => $srcEnum,
                    'em' => $recipient,
                    'st' => $sent ? 'sent' : 'failed',
                    'sub' => mb_substr($report['subject'], 0, 250),
                    'snap' => json_encode($report['summary'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                    'err' => $errMsg,
                    'sent_at' => $sent ? gmdate('Y-m-d H:i:s') : null,
                ]
            );
        } catch (Throwable) {
            // Preserve mail result even if log write fails
        }

        return [
            'success' => $sent,
            'skipped' => false,
            'report_key' => $logKey,
            'report_date' => $reportDate,
            'recipient' => $recipient,
            'subject' => $report['subject'],
            'error' => $errMsg,
            'summary' => $report['summary'],
        ];
    }
}
