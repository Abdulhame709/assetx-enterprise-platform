\set ON_ERROR_STOP on
\getenv tenant_id CI_TENANT_ID
\getenv other_tenant_id CI_OTHER_TENANT_ID
BEGIN READ ONLY;
SELECT set_config('app.tenant_id', :'tenant_id', true);
SELECT set_config('assetx.ci_other_tenant_id', :'other_tenant_id', true);
DO $$
BEGIN
  IF current_user <> 'assetx_app' THEN
    RAISE EXCEPTION 'CI must exercise the actual runtime login';
  END IF;
  IF (SELECT count(*) FROM public.roles) <> 7 THEN
    RAISE EXCEPTION 'Expected exactly the current tenant reference roles';
  END IF;
  IF EXISTS (SELECT 1 FROM public.roles WHERE tenant_id = current_setting('assetx.ci_other_tenant_id')::uuid) THEN
    RAISE EXCEPTION 'Cross-tenant reference data became visible';
  END IF;
  IF has_schema_privilege(current_user, 'public', 'CREATE')
     OR has_database_privilege(current_user, current_database(), 'CREATE')
     OR has_database_privilege(current_user, current_database(), 'TEMP') THEN
    RAISE EXCEPTION 'Runtime DDL privileges are forbidden';
  END IF;
END
$$;
ROLLBACK;
