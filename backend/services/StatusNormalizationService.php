<?php
/**
 * @file StatusNormalizationService.php
 * Canonical HAMBAK normalized status vocabulary, provider status mapping,
 * terminal-state protections, and customer/admin status DTO helpers.
 */

declare(strict_types=1);

namespace HambakTech\Services;

class StatusNormalizationService
{
    public const STATUS_PENDING = 'pending';
    public const STATUS_PROCESSING = 'processing';
    public const STATUS_UNDER_REVIEW = 'under_review';
    public const STATUS_ASSIGNED = 'assigned';
    public const STATUS_QUERY_REQUIRED = 'query_required';
    public const STATUS_COMPLETED = 'completed';
    public const STATUS_FAILED = 'failed';
    public const STATUS_REJECTED = 'rejected';
    public const STATUS_CANCELLED = 'cancelled';
    public const STATUS_REFUNDED = 'refunded';

    public const CANONICAL_STATUSES = [
        self::STATUS_PENDING,
        self::STATUS_PROCESSING,
        self::STATUS_UNDER_REVIEW,
        self::STATUS_ASSIGNED,
        self::STATUS_QUERY_REQUIRED,
        self::STATUS_COMPLETED,
        self::STATUS_FAILED,
        self::STATUS_REJECTED,
        self::STATUS_CANCELLED,
        self::STATUS_REFUNDED,
    ];

    public const TERMINAL_STATUSES = [
        self::STATUS_COMPLETED,
        self::STATUS_REFUNDED,
        self::STATUS_CANCELLED,
    ];

    public const STATUS_LABELS = [
        self::STATUS_PENDING => 'Pending',
        self::STATUS_PROCESSING => 'Processing',
        self::STATUS_UNDER_REVIEW => 'Under Review',
        self::STATUS_ASSIGNED => 'Assigned',
        self::STATUS_QUERY_REQUIRED => 'Query / Info Required',
        self::STATUS_COMPLETED => 'Completed',
        self::STATUS_FAILED => 'Failed',
        self::STATUS_REJECTED => 'Rejected',
        self::STATUS_CANCELLED => 'Cancelled',
        self::STATUS_REFUNDED => 'Refunded',
    ];

    public static function isTerminalStatus(?string $status): bool
    {
        $norm = strtolower(trim((string)$status));
        return in_array($norm, self::TERMINAL_STATUSES, true);
    }

    public static function getLabel(string $normalizedStatus): string
    {
        $key = strtolower(trim($normalizedStatus));
        return self::STATUS_LABELS[$key] ?? ucwords(str_replace('_', ' ', $key ?: 'pending'));
    }

    /**
     * Guard state transitions uniformly across admin & automated handlers.
     * Terminal states (completed, refunded, cancelled) may never transition to another state.
     * Failed/rejected may only transition to refunded when issuing a confirmed refund.
     */
    public static function canTransition(?string $currentStatus, string $targetStatus, bool $allowFailedToRefunded = true): bool
    {
        $curr = self::normalizeRawStatus($currentStatus);
        $next = self::normalizeRawStatus($targetStatus);

        if ($curr === $next) {
            return true;
        }
        if (in_array($curr, self::TERMINAL_STATUSES, true)) {
            return false;
        }
        if (in_array($curr, [self::STATUS_FAILED, self::STATUS_REJECTED], true)) {
            return $allowFailedToRefunded && $next === self::STATUS_REFUNDED;
        }
        return true;
    }

    /**
     * Map any raw domain/database status string into canonical HAMBAK vocabulary.
     */
    public static function normalizeStatus(
        string $domain,
        ?string $rawStatus,
        ?string $providerStatus = null,
        bool $isManual = false
    ): string {
        $dom = strtolower(trim($domain));
        $st = strtolower(trim((string)$rawStatus));

        if ($st === '' && $providerStatus !== null && trim($providerStatus) !== '') {
            return self::normalizeFromProvider($providerStatus, ['is_manual' => $isManual]);
        }

        if ($dom === 'printing') {
            return match ($st) {
                'completed' => self::STATUS_COMPLETED,
                'under review', 'under_review' => self::STATUS_UNDER_REVIEW,
                'processing', 'payment confirmed', 'on hold', 'ready for collection', 'ready for dispatch', 'out for delivery' => self::STATUS_PROCESSING,
                'rejected' => self::STATUS_REJECTED,
                'cancelled', 'canceled' => self::STATUS_CANCELLED,
                'refunded' => self::STATUS_REFUNDED,
                default => self::STATUS_PENDING,
            };
        }

        if ($dom === 'telecom') {
            return match ($st) {
                'successful', 'success', 'completed', 'delivered' => self::STATUS_COMPLETED,
                'processing', 'in_progress' => self::STATUS_PROCESSING,
                'failed', 'fail', 'error' => self::STATUS_FAILED,
                'rejected', 'declined' => self::STATUS_REJECTED,
                'cancelled', 'canceled' => self::STATUS_CANCELLED,
                'refunded', 'reversed' => self::STATUS_REFUNDED,
                default => self::STATUS_PENDING,
            };
        }

        return self::normalizeRawStatus($st);
    }

    public static function normalizeRawStatus(?string $raw): string
    {
        $st = strtolower(trim((string)$raw));
        return match ($st) {
            'completed', 'complete', 'approved', 'success', 'successful', 'done', 'delivered' => self::STATUS_COMPLETED,
            'processing', 'in_progress', 'in-progress', 'reviewing' => self::STATUS_PROCESSING,
            'under_review', 'under review', 'awaiting_completion_review' => self::STATUS_UNDER_REVIEW,
            'assigned' => self::STATUS_ASSIGNED,
            'query', 'query_required', 'info_required', 'action_required', 'clarification', 'awaiting_customer_info' => self::STATUS_QUERY_REQUIRED,
            'failed', 'fail', 'error', 'not_found', 'no_record' => self::STATUS_FAILED,
            'rejected', 'declined' => self::STATUS_REJECTED,
            'cancelled', 'canceled' => self::STATUS_CANCELLED,
            'refunded', 'reversed' => self::STATUS_REFUNDED,
            default => self::STATUS_PENDING,
        };
    }

    /**
     * Normalize an external upstream provider status without ever flipping
     * async pending/queued/initiated payloads to completed or failed prematurely.
     */
    public static function normalizeFromProvider(?string $rawProviderStatus, array $context = []): string
    {
        $raw = strtolower(trim((string)$rawProviderStatus));
        $isPendingFlag = !empty($context['pending']);
        $requireSubstantive = !empty($context['require_substantive_data']);
        $hasSubstantive = !array_key_exists('has_substantive_data', $context) || !empty($context['has_substantive_data']);

        if (in_array($raw, ['pending', 'queued', 'submitted', 'initiated', 'awaiting', 'accepted'], true)) {
            return self::STATUS_PENDING;
        }
        if (in_array($raw, ['processing', 'in_progress', 'in-progress', 'reviewing', 'under_review'], true)) {
            return self::STATUS_PROCESSING;
        }
        if (in_array($raw, ['query', 'query_required', 'info_required', 'action_required', 'clarification'], true)) {
            return self::STATUS_QUERY_REQUIRED;
        }

        if ($isPendingFlag) {
            return $raw === 'processing' ? self::STATUS_PROCESSING : self::STATUS_PENDING;
        }

        if (in_array($raw, ['completed', 'complete', 'approved', 'success', 'successful', 'done', 'delivered'], true)) {
            if ($requireSubstantive && !$hasSubstantive) {
                return self::STATUS_PENDING;
            }
            return self::STATUS_COMPLETED;
        }

        if ($raw === 'refunded' || $raw === 'reversed') {
            return self::STATUS_REFUNDED;
        }
        if (in_array($raw, ['rejected', 'declined'], true)) {
            return self::STATUS_REJECTED;
        }
        if (in_array($raw, ['cancelled', 'canceled'], true)) {
            return self::STATUS_CANCELLED;
        }
        if (in_array($raw, ['failed', 'fail', 'error', 'not_found', 'no_record'], true)) {
            return self::STATUS_FAILED;
        }

        return self::STATUS_PENDING;
    }

    /**
     * Enrich an API row with normalized_status & status_label while preserving
     * legacy status and keeping raw provider_status admin-only.
     */
    public static function attachStatusFields(array $item, string $domain, array $sourceRow, bool $isAdmin = false): array
    {
        $isManual = strtolower((string)($sourceRow['fulfilment_mode'] ?? ($item['fulfilment_mode'] ?? ''))) === 'internal_manual';
        $dbStoredNorm = isset($sourceRow['normalized_status']) && trim((string)$sourceRow['normalized_status']) !== ''
            ? strtolower(trim((string)$sourceRow['normalized_status']))
            : null;
        $computedNorm = self::normalizeStatus(
            $domain,
            (string)($sourceRow['status'] ?? ($item['status'] ?? 'pending')),
            $sourceRow['provider_status'] ?? null,
            $isManual
        );
        $normalized = ($dbStoredNorm !== null && in_array($dbStoredNorm, self::CANONICAL_STATUSES, true))
            ? $dbStoredNorm
            : $computedNorm;

        // Ensure computed terminal or failed/rejected status wins if DB status has moved past a stale active normalized_status
        $activeStates = [
            self::STATUS_PENDING,
            self::STATUS_PROCESSING,
            self::STATUS_UNDER_REVIEW,
            self::STATUS_ASSIGNED,
            self::STATUS_QUERY_REQUIRED,
        ];
        if (
            $computedNorm !== $normalized
            && (
                self::isTerminalStatus($computedNorm)
                || (in_array($computedNorm, [self::STATUS_FAILED, self::STATUS_REJECTED], true) && in_array($normalized, $activeStates, true))
            )
        ) {
            $normalized = $computedNorm;
        }

        $item['normalized_status'] = $normalized;
        $item['status_label'] = self::getLabel($normalized);

        if (!$isAdmin) {
            unset($item['provider_status']);
        }
        return $item;
    }
}
