-- ============================================================================
-- AssetX — Saved report templates for the field inventory form
-- Migration ID: 018_report_template_resources
-- The designer can save an "inventory-form" template; the original CHECK list
-- from 010_report_templates predates that resource and rejected inserts.
-- Keep the allow-list aligned with the export catalog.
-- ============================================================================

ALTER TABLE report_templates DROP CONSTRAINT IF EXISTS report_templates_resource_check;

ALTER TABLE report_templates ADD CONSTRAINT report_templates_resource_check
  CHECK (resource IN (
    'assets',
    'movements',
    'inventory',
    'audit',
    'dashboard',
    'inventory-form',
    'asset-locations',
    'asset-types',
    'duplicates',
    'dq-duplicate-ids',
    'dq-missing-fields',
    'dq-naming',
    'dq-anomalies',
    'dq-stale',
    'dq-movements'
  ));

-- ============================================================================
-- End of migration 018_report_template_resources
-- ============================================================================
