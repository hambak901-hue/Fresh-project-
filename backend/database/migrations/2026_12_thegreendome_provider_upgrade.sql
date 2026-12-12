-- Upgrade Migration: Register TheGreenDome as an independent NIN, BVN & NIMC Additional Services provider
-- Additive & idempotent only: preserves all existing providers, selling prices, routes, balances, and historical orders.
-- Note: Populate providers.api_key securely via Admin UI or server environment (.env), never commit secrets into SQL.

INSERT INTO providers (id, name, provider_type, base_url, api_key, is_active, is_default, timeout_seconds, last_ping_status)
SELECT 'thegreendome', 'TheGreenDome Gateway', 'identity', 'https://thegreendome.com.ng/api', '', 1, 0, 30, 'untested'
WHERE NOT EXISTS (
    SELECT 1 FROM providers WHERE id = 'thegreendome'
);

-- Core Identity Verification Mappings
INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_bvn_v1', 'thegreendome', 'bvn_v1', '/bvn/', NULL, 55.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'bvn_v1'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_bvn_v2', 'thegreendome', 'bvn_v2', '/bvn/', NULL, 55.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'bvn_v2'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_bvn_v3', 'thegreendome', 'bvn_v3', '/bvn/', NULL, 55.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'bvn_v3'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_nin_v1', 'thegreendome', 'nin_v1', '/nin/', NULL, 90.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'nin_v1'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_nin_v2', 'thegreendome', 'nin_v2', '/nin/', NULL, 90.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'nin_v2'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_nin_v3', 'thegreendome', 'nin_v3', '/nin/', NULL, 90.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'nin_v3'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_vnin', 'thegreendome', 'vnin_verification', '/nin/', NULL, 90.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'vnin_verification'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_phone_v1', 'thegreendome', 'phone_v1', '/phone/', NULL, 80.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'phone_v1'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_phone_v2', 'thegreendome', 'phone_v2', '/phone/', NULL, 80.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'phone_v2'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_phone_v3', 'thegreendome', 'phone_v3', '/phone/', NULL, 80.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'phone_v3'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_demo_v1', 'thegreendome', 'demo_v1', '/demographic/', NULL, 90.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'demo_v1'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_demo_v2', 'thegreendome', 'demo_v2', '/demographic/', NULL, 90.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'demo_v2'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_demo_v3', 'thegreendome', 'demo_v3', '/demographic/', NULL, 90.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'demo_v3'
);

-- NIMC Additional Services Mappings
INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_ipe', 'thegreendome', 'ipe_clearance', '/ipe/', NULL, 295.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'ipe_clearance'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_validation', 'thegreendome', 'nin_validation', '/validation/', NULL, 350.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'nin_validation'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_personalization', 'thegreendome', 'nin_personalization', '/personalization/', NULL, 140.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'nin_personalization'
);

INSERT INTO provider_service_mappings (id, provider_id, service_key, provider_endpoint, provider_plan_code, wholesale_cost, is_active)
SELECT 'psm_tgd_personalization_2', 'thegreendome', 'nin_personalization_2', '/personalization/', NULL, 140.00, 1
WHERE NOT EXISTS (
    SELECT 1 FROM provider_service_mappings WHERE provider_id = 'thegreendome' AND service_key = 'nin_personalization_2'
);
