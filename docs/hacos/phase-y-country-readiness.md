# HACOS Phase Y — Multi-Country & Multi-Currency Readiness

**Document Status:** Staging-Verified (`2026-12-13`)

---

## 1. DB-Driven Country Configuration (`hacos_countries`)

Country behavior replaces static assumptions with database-backed rows:

- **Core Fields:** ISO `country_code` (2–3 letters), `country_name`, 3-letter `currency_code`, `currency_precision` (`0–4`), validated IANA `timezone` (`DateTimeZone` verification; invalid zones return `422 INVALID_TIMEZONE`), `date_format`, `time_format`, `locale`.
- **Service & Provider Scopes:** JSON `tax_config_json`, `available_services_json`, `payment_providers_json`, and `legal_compliance_json`.
- **Regulatory Approval Separation:** Configuration readiness never implies legal permission to operate. Only an active CEO (`is_ceo === true`) may set `regulatory_approved = true`; non-CEO updates force `regulatory_approved = false` and persist an explicit compliance disclaimer in `legal_compliance_json`.

Default seeded baseline: `NG` (Nigeria, `NGN`, precision `2`, `Africa/Lagos`, `d/m/Y`, `H:i`, `en_NG`).

---

## 2. Versioned Multi-Currency Pricing (`hacos_tenant_country_pricing`)

All commercial pricing entries enforce two strict financial invariants:

1. **Upstream Cost vs Customer Tariff Separation:** Upstream provider costs (`upstream_provider_cost`, `upstream_cost_currency`) are stored separately from customer pricing (`customer_price`, `currency_code`) on immutable incrementing `pricing_version` records (`1, 2, ...`).
2. **Zero Silent Currency Conversion (`422 SILENT_CURRENCY_CONVERSION_FORBIDDEN`):** Whenever `upstream_cost_currency !== currency_code`, writes without both a non-empty `exchange_rate_ref` and a positive `exchange_rate_value` are rejected with HTTP `422`.

---

## 3. Extensible Service & Integration Contracts (`hacos_integration_contracts`)

Reusable integration contracts decouple business units (`digital_services`, `identity_services`, `financial_agency`, `academy`) and service categories (`telecom`, `identity`, `ai_media`, `payments`) from tenant routing via `adapter_class`, `provider_key`, `rate_limit_rpm`, and JSON config objects, keeping tenant isolation enforced on every update.
