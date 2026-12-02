#!/usr/bin/env bash
# Rehearsal only: the operator must provision (and later dispose of) the scratch DB.
# Never use an application login as BACKUP_DATABASE_URL or as the restore login.
set +x
set -Eeuo pipefail
umask 077

fail() { printf 'Restore smoke test refused/failed: %s\n' "$1" >&2; exit 1; }

for name in DATABASE_URL BACKUP_DATABASE_URL RESTORE_DATABASE_URL APP_RUNTIME_ROLE; do
  [[ -n "${!name:-}" ]] || fail "$name is required"
done
[[ "${RESTORE_DISPOSABLE_CONFIRM:-}" == 'empty-isolated-scratch' ]] ||
  fail 'set RESTORE_DISPOSABLE_CONFIRM=empty-isolated-scratch only for a pre-provisioned disposable database'

for executable in psql pg_dump pg_restore mktemp od ln; do
  command -v "$executable" >/dev/null || fail "required executable is unavailable: $executable"
done

# Always dump into our private directory. A caller path is only published after
# verification, using an atomic, non-replacing hard link on the same filesystem.
# In particular, neither pg_dump nor the EXIT trap ever receives BACKUP_FILE.
if [[ "${BACKUP_FILE+x}" ]]; then
  [[ -n "$BACKUP_FILE" ]] || fail 'BACKUP_FILE must be a new output path, not an empty value'
  [[ ! -e "$BACKUP_FILE" && ! -L "$BACKUP_FILE" ]] || fail 'BACKUP_FILE already exists or is a symlink'
  work_parent="$(dirname -- "$BACKUP_FILE")"
else
  work_parent="${TMPDIR:-/tmp}"
fi
work_dir="$(mktemp -d "$work_parent/assetx-restore-smoke.XXXXXXXX")" || fail 'cannot create a private temporary directory'
dump_file="$work_dir/backup.dump"
error_file="$work_dir/postgres.log"

cleanup() {
  local status=$?
  trap - EXIT
  # No recursive deletion, caller paths, or database/session/grant changes.
  if ! rm -f -- "$dump_file" "$error_file" || ! rmdir -- "$work_dir"; then
    printf 'Restore smoke test: could not remove an internally owned temporary file\n' >&2
    status=1
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

script_dir="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(CDPATH='' cd -- "$script_dir/../.." && pwd)"
export LC_ALL=C
# The allowlist follows the checked-out migration runner, not a stale minimum.
expected_migrations=''
for migration in "$repo_root"/db/migrations/[0-9]*_*.sql; do
  migration="${migration##*/}"
  [[ "$migration" =~ ^[0-9]+_[a-z0-9_]+\.sql$ ]] || fail 'unexpected repository migration filename'
  expected_migrations+="${expected_migrations:+,}$migration"
done
[[ -n "$expected_migrations" ]] || fail 'the repository migration set is unavailable'

summary_salt="$(od -An -v -N32 -tx1 /dev/urandom)" || fail 'cannot generate a private summary salt'
summary_salt="${summary_salt//[[:space:]]/}"
[[ "$summary_salt" =~ ^[0-9a-f]{64}$ ]] || fail 'cannot generate a private summary salt'
psql_args=(--no-psqlrc --no-password --quiet --tuples-only --no-align
  --set=ON_ERROR_STOP=1 --set=VERBOSITY=terse
  --set="runtime_role=$APP_RUNTIME_ROLE" --set="expected_migrations=$expected_migrations"
  --set="summary_salt=$summary_salt")

# Use live identities, never URL string/hostname/user comparisons. The database
# name is hex encoded to keep unusual names from changing the output protocol.
# OID + actual server endpoint + postmaster start time also bind the explicit
# backup connection to the source connection (without privileged control APIs).
identity_sql="
/* assetx-smoke:identity */
SET TIME ZONE 'UTC';
SELECT pg_catalog.encode(pg_catalog.convert_to(pg_catalog.current_database(), 'UTF8'), 'hex') || '|' ||
  pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.json_build_array(
    (SELECT oid::text FROM pg_catalog.pg_database WHERE datname = pg_catalog.current_database()),
    pg_catalog.inet_server_addr()::text, pg_catalog.inet_server_port(),
    pg_catalog.pg_postmaster_start_time())::text, 'UTF8')), 'hex');"
read_identity() {
  psql "${psql_args[@]}" --dbname="$1" --command="$identity_sql" 2>"$error_file"
}
source_identity="$(read_identity "$DATABASE_URL")" || fail 'cannot read the live source identity'
backup_identity="$(read_identity "$BACKUP_DATABASE_URL")" || fail 'cannot read the live backup identity'
target_identity="$(read_identity "$RESTORE_DATABASE_URL")" || fail 'cannot read the live scratch identity'
for identity in "$source_identity" "$backup_identity" "$target_identity"; do
  [[ "$identity" =~ ^[0-9a-f]+\|[0-9a-f]{64}$ ]] || fail 'invalid live database identity response'
done
[[ "$source_identity" == "$backup_identity" ]] || fail 'BACKUP_DATABASE_URL does not identify the live source database'
source_database_hex="${source_identity%%|*}"
target_database_hex="${target_identity%%|*}"
[[ "$source_database_hex" != "$target_database_hex" ]] || fail 'source and scratch have the same live database name (including connection aliases)'
psql_args+=(--set="source_database_hex=$source_database_hex" --set="target_database_hex=$target_database_hex")

preflight() {
  local result
  result="$(psql "${psql_args[@]}" --dbname="$1" --single-transaction \
    --set="check_kind=$2" --set="require_empty=$3" \
    --file="$script_dir/backup-restore-preflight.sql" 2>"$error_file")" || return 1
  [[ "$result" == 'ok' ]]
}
check_target() {
  local current_identity
  current_identity="$(read_identity "$RESTORE_DATABASE_URL")" || return 1
  [[ "$current_identity" == "$target_identity" ]] || return 1
  preflight "$RESTORE_DATABASE_URL" target "$1"
}
preflight "$BACKUP_DATABASE_URL" backup false || fail 'backup login must be separate from runtime, bypass RLS, and read all source data'
check_target true || fail 'scratch must be empty, named assetx_restore_smoke_*, have no other sessions, and deny CONNECT to PUBLIC and APP_RUNTIME_ROLE'

read_summary() {
  psql "${psql_args[@]}" --dbname="$1" \
    --command='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;' \
    --file="$script_dir/backup-restore-verify.sql" --command='COMMIT;' 2>"$error_file"
}
# Require a maintenance/quiescent-source window. pg_dump has its own snapshot;
# independent before/after summaries detect changes but do not establish a common
# snapshot or prove that no writes occurred. Never report mismatching data as OK.
source_summary="$(read_summary "$BACKUP_DATABASE_URL")" || fail 'source migrations, index/function definitions, or data verification failed'
[[ "$source_summary" =~ ^[0-9a-f]{64}$ ]] || fail 'invalid private source data summary'
pg_dump --no-password --format=custom --no-owner \
  --file="$dump_file" --dbname="$BACKUP_DATABASE_URL" > /dev/null 2>"$error_file" || fail 'pg_dump failed; scratch was not restored'
[[ -s "$dump_file" && ! -L "$dump_file" ]] || fail 'pg_dump did not create a nonempty internal archive'
backup_identity_after="$(read_identity "$BACKUP_DATABASE_URL")" || fail 'cannot recheck the live source identity'
[[ "$backup_identity_after" == "$source_identity" ]] || fail 'live source identity changed during backup'
source_summary_after="$(read_summary "$BACKUP_DATABASE_URL")" || fail 'post-backup source verification failed'
[[ "$source_summary_after" == "$source_summary" ]] || fail 'source changed during backup; use a quiescent-source maintenance window'

# Recheck after the dump. Never evict sessions, alter grants, or clear a target to
# make this check pass. No --create: the archive must not restore database ACLs.
check_target true || fail 'scratch safety/isolation changed before restore'
pg_restore --no-password --no-owner --exit-on-error --single-transaction \
  --dbname="$RESTORE_DATABASE_URL" "$dump_file" > /dev/null 2>"$error_file" || fail 'transactional pg_restore failed'
check_target false || fail 'scratch identity/session/CONNECT isolation changed after restore'
restored_summary="$(read_summary "$RESTORE_DATABASE_URL")" || fail 'restored migrations, index/function definitions, or data verification failed'
[[ "$restored_summary" =~ ^[0-9a-f]{64}$ && "$restored_summary" == "$source_summary" ]] ||
  fail 'private source/restore data summaries do not match'

if [[ "${BACKUP_FILE+x}" ]]; then
  # -T also refuses a directory/symlink introduced after the initial check.
  ln -T -- "$dump_file" "$BACKUP_FILE" 2>"$error_file" || fail 'BACKUP_FILE could not be published without replacing an existing path'
fi
printf 'AssetX backup/restore smoke test passed (migrations, definitions and private data summaries verified)\n'
