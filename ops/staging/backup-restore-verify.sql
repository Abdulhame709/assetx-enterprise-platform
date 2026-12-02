-- Run in a read-only, repeatable-read transaction. Return ONE private digest;
-- never emit rows, tenant identifiers, credentials, counts, or per-table hashes.
SET LOCAL search_path = pg_catalog;
SET LOCAL row_security = off;
SET LOCAL timezone = 'UTC';
SET LOCAL datestyle = 'ISO, YMD';
SET LOCAL intervalstyle = 'postgres';
SET LOCAL bytea_output = 'hex';
SET LOCAL extra_float_digits = 3;
SELECT
  set_config('assetx_smoke.summary_salt', :'summary_salt', true) AS configured_salt,
  set_config('assetx_smoke.runtime_role', :'runtime_role', true) AS configured_runtime_role,
  set_config('assetx_smoke.expected_migrations', :'expected_migrations', true) AS configured_migrations
\gset

DO $verification$
DECLARE
  actual_versions text[];
  expected_versions text[] := string_to_array(current_setting('assetx_smoke.expected_migrations'), ',');
  expected_function record;
  actual_function record;
  relation_record record;
  sequence_record record;
  column_definition text;
  row_count numeric;
  hash_sum_1 numeric;
  hash_sum_2 numeric;
  hash_sum_3 numeric;
  hash_sum_4 numeric;
  sequence_value bigint;
  sequence_called boolean;
  largeobject_ids text;
  salt text := current_setting('assetx_smoke.summary_salt');
  manifest text := 'assetx-restore-summary-v1';
BEGIN
  IF salt !~ '^[0-9a-f]{64}$' OR NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) OR current_user = current_setting('assetx_smoke.runtime_role') OR current_user <> session_user THEN
    RAISE EXCEPTION 'Full-data verification requires a private salt and a non-runtime RLS-bypassing login';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind = 'f'
  ) THEN
    RAISE EXCEPTION 'Foreign-table data is not covered by this rehearsal';
  END IF;

  SELECT array_agg(version ORDER BY version COLLATE "C") INTO actual_versions FROM public.schema_migrations;
  IF actual_versions IS DISTINCT FROM expected_versions THEN
    RAISE EXCEPTION 'Migration versions do not exactly match the checked-out repository';
  END IF;

  -- A same-named invalid, partial, differently ordered or wrong-table index is
  -- NOT proof that migration 017 was applied. Compare full canonical definitions.
  IF EXISTS (
    WITH expected(index_name, definition) AS (VALUES
      ('idx_assets_tenant_name', 'CREATE INDEX idx_assets_tenant_name ON public.assets USING btree (tenant_id, name) WHERE is_active'),
      ('idx_assets_tenant_status', 'CREATE INDEX idx_assets_tenant_status ON public.assets USING btree (tenant_id, status_id) WHERE is_active'),
      ('idx_assets_tenant_location', 'CREATE INDEX idx_assets_tenant_location ON public.assets USING btree (tenant_id, location_id) WHERE is_active'),
      ('idx_assets_tenant_category', 'CREATE INDEX idx_assets_tenant_category ON public.assets USING btree (tenant_id, category_id) WHERE is_active'),
      ('idx_assets_tenant_employee', 'CREATE INDEX idx_assets_tenant_employee ON public.assets USING btree (tenant_id, employee_id) WHERE is_active'),
      ('idx_movements_tenant_created', 'CREATE INDEX idx_movements_tenant_created ON public.asset_movements USING btree (tenant_id, created_at DESC)'),
      ('idx_movements_asset_created', 'CREATE INDEX idx_movements_asset_created ON public.asset_movements USING btree (asset_id, created_at DESC)'),
      ('idx_audit_events_tenant_created', 'CREATE INDEX idx_audit_events_tenant_created ON public.audit_events USING btree (tenant_id, created_at DESC)'),
      ('idx_audit_events_tenant_entity', 'CREATE INDEX idx_audit_events_tenant_entity ON public.audit_events USING btree (tenant_id, table_name, record_id, created_at DESC)'),
      ('idx_notifications_tenant_user_created', 'CREATE INDEX idx_notifications_tenant_user_created ON public.notifications USING btree (tenant_id, user_id, created_at DESC)')
    )
    SELECT 1 FROM expected e
    LEFT JOIN pg_namespace n ON n.nspname = 'public'
    LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = e.index_name
    LEFT JOIN pg_index i ON i.indexrelid = c.oid
    WHERE c.relkind IS DISTINCT FROM 'i' OR i.indisvalid IS DISTINCT FROM true
      OR i.indisready IS DISTINCT FROM true OR i.indislive IS DISTINCT FROM true
      OR pg_get_indexdef(i.indexrelid) IS DISTINCT FROM e.definition
  ) THEN
    RAISE EXCEPTION 'Migration 017 index definitions/validity do not match';
  END IF;

  FOR expected_function IN
    SELECT * FROM (VALUES
      ('public.current_tenant_id()', 'uuid', 'sql', 's', false, false, ARRAY[]::text[],
        $body$SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;$body$),
      ('public.set_updated_at()', 'trigger', 'plpgsql', 'v', false, false, ARRAY[]::text[],
        $body$BEGIN NEW.updated_at := now(); RETURN NEW; END;$body$),
      ('public.authenticate_user(text)',
        'TABLE(id uuid, tenant_id uuid, employee_id uuid, username text, email text, password_hash text, last_login timestamp with time zone, is_active boolean, created_at timestamp with time zone, updated_at timestamp with time zone)',
        'sql', 'v', true, true, ARRAY['search_path=public']::text[],
        $body$SELECT u.id, u.tenant_id, u.employee_id, u.username, u.email, u.password_hash, u.last_login, u.is_active, u.created_at, u.updated_at FROM users AS u WHERE u.username = input_username LIMIT 1;$body$)
    ) AS expected(signature, result_type, language, volatility, security_definer, returns_set, configuration, body)
  LOOP
    SELECT p.*, l.lanname INTO actual_function
    FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
    WHERE p.oid = to_regprocedure(expected_function.signature);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Required application function signature is missing';
    END IF;
    IF actual_function.prokind <> 'f'
      OR pg_get_function_result(actual_function.oid) <> expected_function.result_type
      OR actual_function.lanname <> expected_function.language
      OR actual_function.provolatile::text <> expected_function.volatility
      OR actual_function.prosecdef <> expected_function.security_definer
      OR actual_function.proretset <> expected_function.returns_set
      OR actual_function.proisstrict OR actual_function.proleakproof OR actual_function.proparallel <> 'u'
      OR COALESCE(actual_function.proconfig, ARRAY[]::text[]) <> expected_function.configuration
      OR btrim(regexp_replace(actual_function.prosrc, '[[:space:]]+', ' ', 'g')) <> expected_function.body THEN
      RAISE EXCEPTION 'Application function definition/attributes do not match the current migrations';
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_proc p,
      LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.authenticate_user(text)'::regprocedure
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) OR NOT has_function_privilege(current_setting('assetx_smoke.runtime_role'), 'public.authenticate_user(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Authentication function EXECUTE privileges do not match the application contract';
  END IF;
  -- Harmless tenant-resolver behavior checks. The read-only backup role must
  -- not need EXECUTE on the restricted authentication function.
  PERFORM set_config('app.tenant_id', '', true);
  IF public.current_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Tenant resolver must return NULL without a tenant context';
  END IF;
  PERFORM set_config('app.tenant_id', '00000000-0000-0000-0000-000000000001', true);
  IF public.current_tenant_id() IS DISTINCT FROM '00000000-0000-0000-0000-000000000001'::uuid THEN
    RAISE EXCEPTION 'Tenant resolver did not honor the session tenant context';
  END IF;
  PERFORM set_config('app.tenant_id', '', true);

  -- Multiset summaries include every row/column, not sample IDs or just counts.
  -- Four sums of salted SHA-256 limbs are order-independent, retain duplicate
  -- multiplicity, and use bounded aggregate state rather than string_agg(rows).
  -- ONLY avoids double-counting inheritance/partition children. Column shapes
  -- and RLS flags are included even when a table is empty. Owners are excluded
  -- deliberately because pg_restore --no-owner assigns the restore login.
  FOR relation_record IN
    SELECT * FROM (
      SELECT c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r', 'p', 'm')
      UNION ALL
      SELECT c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.oid = 'pg_catalog.pg_largeobject'::regclass AND EXISTS (SELECT 1 FROM pg_largeobject_metadata)
    ) relations ORDER BY nspname COLLATE "C", relname COLLATE "C"
  LOOP
    SELECT COALESCE(string_agg(json_build_array(a.attname, format_type(a.atttypid, a.atttypmod),
      a.attnotnull, a.attidentity, a.attgenerated, pg_get_expr(d.adbin, d.adrelid))::text,
      ',' ORDER BY a.attnum), '') INTO column_definition
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = relation_record.oid AND a.attnum > 0 AND NOT a.attisdropped;
    EXECUTE format($summary$
      SELECT count(*)::numeric,
        COALESCE(sum(('x' || substr(row_hash, 1, 16))::bit(64)::bigint::numeric), 0),
        COALESCE(sum(('x' || substr(row_hash, 17, 16))::bit(64)::bigint::numeric), 0),
        COALESCE(sum(('x' || substr(row_hash, 33, 16))::bit(64)::bigint::numeric), 0),
        COALESCE(sum(('x' || substr(row_hash, 49, 16))::bit(64)::bigint::numeric), 0)
      FROM (
        SELECT encode(sha256(convert_to($1 || ':' || to_jsonb(t)::text, 'UTF8')), 'hex') AS row_hash
        FROM ONLY %I.%I AS t
      ) hashed
    $summary$, relation_record.nspname, relation_record.relname)
      INTO row_count, hash_sum_1, hash_sum_2, hash_sum_3, hash_sum_4
      USING salt || format('%I.%I', relation_record.nspname, relation_record.relname);
    manifest := manifest || json_build_array(relation_record.nspname, relation_record.relname,
      relation_record.relkind, relation_record.relrowsecurity, relation_record.relforcerowsecurity,
      column_definition, row_count, hash_sum_1, hash_sum_2, hash_sum_3, hash_sum_4)::text;
  END LOOP;

  FOR sequence_record IN
    SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind = 'S'
    ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
  LOOP
    EXECUTE format('SELECT last_value, is_called FROM %I.%I', sequence_record.nspname, sequence_record.relname)
      INTO sequence_value, sequence_called;
    manifest := manifest || json_build_array(sequence_record.nspname, sequence_record.relname, sequence_value, sequence_called)::text;
  END LOOP;
  -- Include empty large objects too; their OIDs survive a full pg_dump/restore.
  SELECT COALESCE(string_agg(oid::text, ',' ORDER BY oid), '') INTO largeobject_ids FROM pg_largeobject_metadata;
  manifest := manifest || ':largeobjects:' || largeobject_ids;
  PERFORM set_config('assetx_smoke.data_summary', encode(sha256(convert_to(salt || manifest, 'UTF8')), 'hex'), true);
END
$verification$;
SELECT current_setting('assetx_smoke.data_summary');
