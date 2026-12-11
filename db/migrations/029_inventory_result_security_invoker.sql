-- AssetX Enterprise Platform — inventory result view RLS hardening
-- Migration ID: 029_inventory_result_security_invoker
--
-- The computed inventory-result view was created without the `security_invoker`
-- option. PostgreSQL therefore evaluated the view with the *owner's* privileges,
-- and the owner bypasses row-level security. The view is granted to the
-- non-owner `authenticated` role, so any SELECT through it could read
-- inventory records belonging to other tenants (ADR-004 tenant isolation).
--
-- Recreate the view so it runs with the invoker's privileges and the RLS
-- policies on `inventory_records` (tenant_isolation) are enforced.
--
-- Requires PostgreSQL 15+ (the `security_invoker` view option was added in 15;
-- local PGlite, staging PostgreSQL 16/17 and Supabase 17 all satisfy this).

ALTER VIEW v_inventory_result SET (security_invoker = true);
