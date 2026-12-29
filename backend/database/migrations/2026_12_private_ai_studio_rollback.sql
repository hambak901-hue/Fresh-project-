-- =============================================================================
-- HAMBAK Private AI & LLM Development Studio — Rollback Migration
-- Drops only the 10 additive Private AI Studio tables in reverse FK order.
-- Never touches any existing HAMBAK production table.
-- =============================================================================

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS `ai_knowledge_sources`;
DROP TABLE IF EXISTS `ai_audit_logs`;
DROP TABLE IF EXISTS `ai_upload_sessions`;
DROP TABLE IF EXISTS `ai_tool_runs`;
DROP TABLE IF EXISTS `ai_messages`;
DROP TABLE IF EXISTS `ai_conversations`;
DROP TABLE IF EXISTS `ai_runtime_profiles`;
DROP TABLE IF EXISTS `ai_runtime_nodes`;
DROP TABLE IF EXISTS `ai_model_files`;
DROP TABLE IF EXISTS `ai_models`;
SET FOREIGN_KEY_CHECKS = 1;
