<?php
/**
 * @file HacosProviderStatusHelper.php
 * Harmless Phase 4 isolated demo helper mapping AI provider error codes to accurate
 * executive labels, UI tones, and retryability flags (no billing/wallet mutations).
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos;

final class HacosProviderStatusHelper
{
    /**
     * @return array{code: string, label: string, tone: string, retryable: bool, billing_action_required: bool, summary: string}
     */
    public static function describe(string $errorCode): array
    {
        $code = strtoupper(trim($errorCode));
        return match ($code) {
            '', 'HEALTHY', 'OK' => [
                'code' => 'HEALTHY',
                'label' => 'Healthy',
                'tone' => 'emerald',
                'retryable' => true,
                'billing_action_required' => false,
                'summary' => 'AI provider is healthy and accepting requests.',
            ],
            'AI_INSUFFICIENT_CREDITS' => [
                'code' => 'AI_INSUFFICIENT_CREDITS',
                'label' => 'Credits Exhausted',
                'tone' => 'red',
                'retryable' => false,
                'billing_action_required' => true,
                'summary' => 'Prepaid AI provider credits are exhausted. Add credits to resume execution.',
            ],
            'AI_SPENDING_LIMIT_REACHED' => [
                'code' => 'AI_SPENDING_LIMIT_REACHED',
                'label' => 'Spending Limit',
                'tone' => 'red',
                'retryable' => false,
                'billing_action_required' => true,
                'summary' => 'Configured monthly spending limit was reached.',
            ],
            'AI_RATE_LIMITED' => [
                'code' => 'AI_RATE_LIMITED',
                'label' => 'Rate Limited',
                'tone' => 'amber',
                'retryable' => true,
                'billing_action_required' => false,
                'summary' => 'Temporary provider rate limit reached; retry after backoff.',
            ],
            'AI_AUTH_ERROR' => [
                'code' => 'AI_AUTH_ERROR',
                'label' => 'Auth Error',
                'tone' => 'red',
                'retryable' => false,
                'billing_action_required' => false,
                'summary' => 'API key, project, or organization authorization failed.',
            ],
            'AI_CIRCUIT_OPEN', 'CIRCUIT_OPEN_OR_RATE_LIMITED' => [
                'code' => $code,
                'label' => 'Circuit Open',
                'tone' => 'amber',
                'retryable' => false,
                'billing_action_required' => false,
                'summary' => 'Circuit breaker is open pending half-open recovery probe.',
            ],
            default => [
                'code' => $code,
                'label' => 'Unavailable',
                'tone' => 'slate',
                'retryable' => true,
                'billing_action_required' => false,
                'summary' => 'AI provider is temporarily unavailable.',
            ],
        };
    }
}
