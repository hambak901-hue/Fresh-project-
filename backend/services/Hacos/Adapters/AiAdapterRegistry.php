<?php
/**
 * @file AiAdapterRegistry.php
 * Resolves reusable AI provider adapters by vendor_type so employee workflows stay vendor-agnostic.
 */

declare(strict_types=1);

namespace HambakTech\Services\Hacos\Adapters;

class AiAdapterRegistry
{
    public static function resolve(string $vendorType): AiProviderAdapterInterface
    {
        return match (strtolower(trim($vendorType))) {
            'runware' => new RunwareAiAdapter(),
            'google_gemini' => new GeminiAiAdapter(),
            'anthropic' => new AnthropicAiAdapter(),
            'mock_sandbox' => new MockAiAdapter(),
            default => new OpenAiCompatibleAdapter(),
        };
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listCapabilities(): array
    {
        return [
            (new RunwareAiAdapter())->getCapabilityMatrix(),
            (new GeminiAiAdapter())->getCapabilityMatrix(),
            (new OpenAiCompatibleAdapter())->getCapabilityMatrix(),
            (new AnthropicAiAdapter())->getCapabilityMatrix(),
            (new MockAiAdapter())->getCapabilityMatrix(),
        ];
    }
}
