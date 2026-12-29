-- =============================================================================
-- HAMBAK Private AI Studio — Zero-Cloud-Compute Browser Runtime Upgrade
-- Date: 2026-12-28
-- Strictly additive: extends ai_runtime_nodes.runtime_type ENUM to include
-- 'browser_webllm' without altering any existing rows or tables.
-- =============================================================================

ALTER TABLE `ai_runtime_nodes`
    MODIFY COLUMN `runtime_type` ENUM('llama_cpp', 'ollama', 'vllm', 'mock_test', 'browser_webllm')
    NOT NULL DEFAULT 'llama_cpp';
