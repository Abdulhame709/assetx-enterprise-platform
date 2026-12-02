-- Read-only preconditions for backup-restore-smoke.sh. Never repairs a target.
SET TRANSACTION READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL row_security = off;
SELECT
  set_config('assetx_smoke.runtime_role', :'runtime_role', true) AS configured_runtime_role,
  set_config('assetx_smoke.check_kind', :'check_kind', true) AS configured_check_kind,
  set_config('assetx_smoke.require_empty', :'require_empty', true) AS configured_require_empty,
  set_config('assetx_smoke.source_database_hex', :'source_database_hex', true) AS configured_source,
  set_config('assetx_smoke.target_database_hex', :'target_database_hex', true) AS configured_target
\gset

DO $preflight$
DECLARE
  login_role pg_roles%ROWTYPE;
  runtime_role pg_roles%ROWTYPE;
  database_record pg_database%ROWTYPE;
  kind text := current_setting('assetx_smoke.check_kind');
  database_hex text := encode(convert_to(current_database(), 'UTF8'), 'hex');
BEGIN
  SELECT * INTO STRICT login_role FROM pg_roles WHERE rolname = current_user;
  SELECT * INTO runtime_role FROM pg_roles WHERE rolname = current_setting('assetx_smoke.runtime_role');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The actual application runtime login must exist';
  END IF;
  IF NOT runtime_role.rolcanlogin OR runtime_role.rolsuper OR runtime_role.rolbypassrls
     OR runtime_role.rolcreatedb OR runtime_role.rolcreaterole OR runtime_role.rolreplication THEN
    RAISE EXCEPTION 'Specify an unprivileged application runtime login, not a group or administrator';
  END IF;
  IF current_user <> session_user OR login_role.oid = runtime_role.oid
     OR pg_has_role(runtime_role.oid, login_role.oid, 'MEMBER') THEN
    RAISE EXCEPTION 'Backup/restore credentials must be separate from and inaccessible to runtime';
  END IF;
  -- Ownership alone does not bypass FORCE ROW LEVEL SECURITY. Require an explicit
  -- full-data backup/verification role and let row_security=off fail closed too.
  IF NOT (login_role.rolsuper OR login_role.rolbypassrls) THEN
    RAISE EXCEPTION 'Backup/restore verification login requires SUPERUSER or BYPASSRLS';
  END IF;

  IF kind = 'backup' THEN
    IF database_hex <> current_setting('assetx_smoke.source_database_hex') THEN
      RAISE EXCEPTION 'Backup connection is not the verified source database';
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind = 'f'
    ) THEN
      RAISE EXCEPTION 'Foreign-table data is not covered by this rehearsal';
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_namespace n
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
        AND NOT has_schema_privilege(login_role.oid, n.oid, 'USAGE')
    ) OR EXISTS (
      -- CASE keeps the privilege function from being evaluated on TOAST or
      -- other relation kinds when the planner reorders the predicates.
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
        AND c.relkind IN ('r', 'p', 'm')
        AND NOT (CASE WHEN c.relkind IN ('r', 'p', 'm')
          THEN has_table_privilege(login_role.oid, c.oid, 'SELECT') ELSE true END)
    ) OR EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
        AND c.relkind = 'S'
        AND NOT (CASE WHEN c.relkind = 'S'
          THEN has_sequence_privilege(login_role.oid, c.oid, 'SELECT') ELSE true END)
    ) THEN
      RAISE EXCEPTION 'Backup login cannot read every source table/sequence/schema';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_largeobject_metadata) AND (
      NOT has_table_privilege(login_role.oid, 'pg_catalog.pg_largeobject', 'SELECT') OR EXISTS (
        SELECT 1 FROM pg_largeobject_metadata l
        WHERE NOT has_largeobject_privilege(login_role.oid, l.oid, 'SELECT')
      )
    ) THEN
      RAISE EXCEPTION 'Backup login cannot read all large-object data';
    END IF;
  ELSIF kind = 'target' THEN
    SELECT * INTO STRICT database_record FROM pg_database WHERE datname = current_database();
    IF current_database() !~ '^assetx_restore_smoke_[a-z0-9_]+$' OR database_record.datistemplate
       OR database_hex = current_setting('assetx_smoke.source_database_hex')
       OR database_hex <> current_setting('assetx_smoke.target_database_hex') THEN
      RAISE EXCEPTION 'Target must be a distinct explicitly named disposable scratch database';
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_stat_activity WHERE datid = database_record.oid AND pid <> pg_backend_pid()
    ) THEN
      RAISE EXCEPTION 'Scratch has another session; no sessions will be evicted';
    END IF;
    IF EXISTS (
      SELECT 1 FROM aclexplode(COALESCE(database_record.datacl, acldefault('d', database_record.datdba))) a
      WHERE a.grantee = 0 AND a.privilege_type = 'CONNECT'
    ) OR has_database_privilege(runtime_role.oid, database_record.oid, 'CONNECT')
      OR pg_has_role(runtime_role.oid, database_record.datdba, 'MEMBER') THEN
      RAISE EXCEPTION 'Scratch must already deny CONNECT to PUBLIC and runtime, including inherited privileges';
    END IF;

    IF current_setting('assetx_smoke.require_empty')::boolean THEN
      IF EXISTS (
        SELECT 1 FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('public', 'information_schema')
      ) OR EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_collation c JOIN pg_namespace n ON n.oid = c.collnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_conversion c JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_operator o JOIN pg_namespace n ON n.oid = o.oprnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_opclass o JOIN pg_namespace n ON n.oid = o.opcnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_opfamily o JOIN pg_namespace n ON n.oid = o.opfnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_ts_config t JOIN pg_namespace n ON n.oid = t.cfgnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_ts_dict t JOIN pg_namespace n ON n.oid = t.dictnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_ts_parser t JOIN pg_namespace n ON n.oid = t.prsnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (
        SELECT 1 FROM pg_ts_template t JOIN pg_namespace n ON n.oid = t.tmplnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) OR EXISTS (SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql')
        OR EXISTS (SELECT 1 FROM pg_largeobject_metadata)
        OR EXISTS (SELECT 1 FROM pg_default_acl)
        OR EXISTS (SELECT 1 FROM pg_event_trigger)
        OR EXISTS (SELECT 1 FROM pg_foreign_data_wrapper)
        OR EXISTS (SELECT 1 FROM pg_foreign_server)
        OR EXISTS (SELECT 1 FROM pg_publication)
        OR EXISTS (SELECT oid FROM pg_subscription)
        OR EXISTS (SELECT 1 FROM pg_language WHERE lanname NOT IN ('internal', 'c', 'sql', 'plpgsql')) THEN
        RAISE EXCEPTION 'Scratch is not empty; nothing will be removed to make it pass';
      END IF;
    END IF;
  ELSE
    RAISE EXCEPTION 'Unknown preflight operation';
  END IF;
END
$preflight$;
SELECT 'ok';
