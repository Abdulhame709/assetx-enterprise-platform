#!/usr/bin/env bash
# Disposable Linux/Docker rehearsal ONLY. Never consumes an operator database URL.
set +x
set -Eeuo pipefail
umask 077

fail() { printf 'ISOLATED_REHEARSAL_FAILED: %s\n' "$1" >&2; exit 1; }
[[ "${ALLOW_ISOLATED_REHEARSAL:-}" == 'true' ]] || fail 'explicit ALLOW_ISOLATED_REHEARSAL=true is required'
[[ "$(uname -s)" == 'Linux' ]] || fail 'use a disposable Linux checkout with a local Docker engine'
for executable in docker node openssl git mktemp; do
  command -v "$executable" >/dev/null || fail "required executable is unavailable: $executable"
done
script_dir="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(CDPATH='' cd -- "$script_dir/../../.." && pwd)"
checkout_status="$(git -C "$repo_root" status --porcelain --untracked-files=all --ignored=matching 2>/dev/null)" ||
  fail 'cannot verify the disposable checkout status'
[[ -z "$checkout_status" ]] ||
  fail 'use a clean disposable checkout without changes, ignored files or local build artifacts'
release="$(git -C "$repo_root" rev-parse HEAD 2>/dev/null)" || fail 'cannot identify the reviewed Git commit'
[[ "$release" =~ ^[0-9a-f]{40}$ ]] || fail 'a full reviewed Git commit is required'
docker compose version >/dev/null 2>&1 || fail 'Docker Compose v2 is required'
# DOCKER_CONTEXT takes precedence over DOCKER_HOST in the Docker CLI. Inspect
# the effective endpoint locally before making any engine request.
if [[ -n "${DOCKER_CONTEXT:-}" ]]; then
  endpoint="$(docker context inspect "$DOCKER_CONTEXT" --format '{{.Endpoints.docker.Host}}' 2>/dev/null)"
elif [[ -n "${DOCKER_HOST:-}" ]]; then
  endpoint="$DOCKER_HOST"
else
  endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null)"
fi
[[ "$endpoint" == unix://* ]] || fail 'remote Docker engines are not supported by this bind-mounted fixture'
# Keep creation and cleanup on that same engine even if the default context changes.
export DOCKER_HOST="$endpoint"
unset DOCKER_CONTEXT
docker info >/dev/null 2>&1 || fail 'the local Docker engine is unavailable'

# A private env-file must win over inherited operator/CI configuration. Do not
# inspect values, load .env, or pass an inherited database/secret/TLS override on.
while IFS= read -r key; do
  case "$key" in
    PG*|ASSETX_*|JWT_*|SMOKE_*|PUBLIC_ORIGIN|DATABASE_URL|BACKUP_DATABASE_URL|RESTORE_DATABASE_URL|MIGRATOR_DATABASE_URL|DB_MIGRATOR_ROLE|DB_POOL_MAX|POSTGRES_CA_FILE|REHEARSAL_PRIVATE_DIR|COMPOSE_PROFILES|COMPOSE_ENV_FILES|NODE_TLS_REJECT_UNAUTHORIZED|NODE_EXTRA_CA_CERTS|NODE_OPTIONS|INITIAL_ADMIN_*) unset "$key" ;;
  esac
done < <(compgen -e)
export COMPOSE_DISABLE_ENV_FILE=true
project="assetx-rehearsal-$(openssl rand -hex 8)"
[[ "$project" =~ ^assetx-rehearsal-[a-f0-9]{16}$ ]] || fail 'cannot create a unique fixture project'
# The repository names, not only Compose resources, belong to this one run.
backend_image="$project-backend:$release"
web_image="$project-web:$release"
for image in "$backend_image" "$web_image"; do
  if docker image inspect "$image" >/dev/null 2>&1; then
    fail 'a fixture image tag already exists; refusing to overwrite it'
  fi
done
for resource in container network volume; do
  existing="$(docker "$resource" ls -q --filter "label=com.docker.compose.project=$project")"
  [[ -z "$existing" ]] || fail 'the generated fixture project already has resources'
done
private="$(mktemp -d "${TMPDIR:-/tmp}/assetx-rehearsal.XXXXXXXX")"
project_owned=false
backend_built_id=''
web_built_id=''
compose() {
  docker compose --project-name "$project" --env-file "$private/runtime.env" \
    -f "$repo_root/docker-compose.production.yml" -f "$script_dir/compose.yml" "$@"
}
check_compose() {
  compose config --format json | node "$script_dir/check-compose.js" "$project" "$release"
}
cleanup() {
  local status=$? cleanup_ok=true current_id image built_id
  trap - EXIT
  if [[ "$project_owned" == true ]]; then
    compose down --volumes --remove-orphans >"$private/cleanup.log" 2>&1 || cleanup_ok=false
  fi
  # Remove only tags built by this run and still pointing at the same image.
  for image in "$backend_image" "$web_image"; do
    if [[ "$image" == "$backend_image" ]]; then built_id="$backend_built_id"; else built_id="$web_built_id"; fi
    if [[ -n "$built_id" ]]; then
      current_id="$(docker image inspect --format '{{.Id}}' "$image" 2>/dev/null || true)"
      if [[ "$current_id" == "$built_id" ]]; then docker image rm "$image" >/dev/null 2>&1 || cleanup_ok=false; fi
    fi
  done
  if [[ "$cleanup_ok" == true ]]; then
    # This path was created by this process, outside the checkout; no caller path.
    rm -rf -- "$private" || status=1
  else
    printf 'ISOLATED_REHEARSAL_CLEANUP_FAILED: project %s; private fixture retained at %s\n' "$project" "$private" >&2
    status=1
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
quiet() {
  local description="$1"
  shift
  "$@" >"$private/last-command.log" 2>&1 || fail "$description (private command output was not printed)"
}
secret() { openssl rand -hex 32; }
admin_db_password="$(secret)"
migrator_password="$(secret)"
runtime_password="$(secret)"
backup_password="$(secret)"
admin_password="Ci-9!$(openssl rand -hex 20)"
access_secret="$(secret)"
refresh_secret="$(secret)"
[[ "$access_secret" != "$refresh_secret" ]] || fail 'independent fixture JWT secrets are required'
mkdir "$private/tls"
chmod 755 "$private/tls"
printf '%s' "$admin_db_password" >"$private/database-admin-password"
printf '%s' "$admin_password" >"$private/admin-password"
printf '%s' "$admin_password" >"$private/admin-password.container"
quiet 'cannot generate the disposable database CA' openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
  -subj /CN=AssetX-disposable-CA -addext basicConstraints=critical,CA:TRUE \
  -keyout "$private/ca.key" -out "$private/tls/ca.crt"
quiet 'cannot generate the disposable database certificate request' openssl req -newkey rsa:2048 -nodes \
  -subj /CN=database -keyout "$private/tls/server.key" -out "$private/server.csr"
printf 'subjectAltName=DNS:database\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' >"$private/server.ext"
quiet 'cannot sign the disposable database certificate' openssl x509 -req -days 1 \
  -in "$private/server.csr" -CA "$private/tls/ca.crt" -CAkey "$private/ca.key" -CAcreateserial \
  -extfile "$private/server.ext" -out "$private/tls/server.crt"
chmod 644 "$private/tls/ca.crt" "$private/tls/server.crt"
runtime_url="postgresql://assetx_app:$runtime_password@database:5432/assetx_fixture?sslmode=verify-full&sslrootcert=/run/secrets/postgres-ca.pem"
migrator_url="postgresql://assetx_migrator:$migrator_password@database:5432/assetx_fixture?sslmode=verify-full&sslrootcert=/run/secrets/postgres-ca.pem"
backup_url="postgresql://assetx_backup:$backup_password@database:5432/assetx_fixture?sslmode=verify-full&sslrootcert=/run/secrets/postgres-ca.pem"
restore_url="postgresql://postgres:$admin_db_password@database:5432/assetx_restore_smoke_ci?sslmode=verify-full&sslrootcert=/run/secrets/postgres-ca.pem"
http_port=0
https_port=0
public_origin='https://assetx.test'
cat_runtime_env() {
  printf '%s\n' "ASSETX_RELEASE=$release" 'ASSETX_DOMAIN=assetx.test' 'ACME_EMAIL=fixture@example.invalid' \
    "ASSETX_PUBLIC_ORIGIN=$public_origin" 'ASSETX_BIND_IP=127.0.0.1' "ASSETX_HTTP_PORT=$http_port" "ASSETX_HTTPS_PORT=$https_port" \
    "DATABASE_URL=$runtime_url" "POSTGRES_CA_FILE=$private/tls/ca.crt" \
    'DB_MIGRATOR_ROLE=assetx_migrator' 'DB_POOL_MAX=5' \
    "JWT_ACCESS_SECRET=$access_secret" "JWT_REFRESH_SECRET=$refresh_secret" "REHEARSAL_PRIVATE_DIR=$private"
}
cat_runtime_env >"$private/runtime.env"
{
  printf '%s\n' 'PGHOST=database' 'PGPORT=5432' 'PGUSER=postgres' 'PGDATABASE=assetx_fixture' \
    "PGPASSWORD=$admin_db_password" 'PGSSLMODE=verify-full' 'PGSSLROOTCERT=/run/secrets/postgres-ca.pem' \
    "MIGRATOR_PASSWORD=$migrator_password" "RUNTIME_PASSWORD=$runtime_password" "BACKUP_PASSWORD=$backup_password" \
    "DATABASE_URL=$runtime_url" "BACKUP_DATABASE_URL=$backup_url" "RESTORE_DATABASE_URL=$restore_url" \
    'APP_RUNTIME_ROLE=assetx_app' 'RESTORE_DISPOSABLE_CONFIRM=empty-isolated-scratch'
} >"$private/tools.env"
project_owned=true
quiet 'rendered Compose failed its isolated production safety checks' check_compose
quiet 'cannot pull the pinned gateway and PostgreSQL tools' compose --profile maintenance pull gateway database tools
# One root, network-less helper can adjust ONLY the disposable mounted files.
quiet 'cannot set fixture-only secret permissions' docker run --rm --network none --read-only \
  --cap-drop ALL --cap-add CHOWN --cap-add FOWNER --cap-add DAC_OVERRIDE --security-opt no-new-privileges:true \
  --user 0:0 --mount "type=bind,src=$private,dst=/fixture" --entrypoint bash postgres:18-bookworm -ceu \
  'chown 999:999 /fixture/tls/server.key /fixture/database-admin-password; chmod 600 /fixture/tls/server.key /fixture/database-admin-password; chown 1000:1000 /fixture/admin-password.container; chmod 400 /fixture/admin-password.container'
quiet 'backend image build failed' compose build backend
backend_built_id="$(docker image inspect --format '{{.Id}}' "$backend_image")"
quiet 'web image build failed' compose build web
web_built_id="$(docker image inspect --format '{{.Id}}' "$web_image")"
printf 'Production images built from the clean release checkout\n'
quiet 'backend runtime image contents/user check failed' docker run --rm --network none --read-only --entrypoint node "$backend_image" -e \
  'const fs=require("node:fs");if(process.getuid()!==1000)process.exit(1);for(const p of ["/app/db/migrations/001_init.sql","/app/db/migrations/017_production_indexes.sql","/app/backend/dist/bootstrap/migrate.js","/app/backend/dist/bootstrap/provision-admin.js","/app/backend/dist/bootstrap/deployment-check.js"])if(!fs.existsSync(p))process.exit(1);if(!fs.readdirSync("/app/backend/assets/fonts",{recursive:true}).some(p=>p.endsWith(".ttf")))process.exit(1);for(const p of ["/app/.env","/app/backend/.env","/app/backend/.env.production"])if(fs.existsSync(p))process.exit(1)'
quiet 'web runtime image contents/user check failed' docker run --rm --network none --read-only --entrypoint node "$web_image" -e \
  'const fs=require("node:fs");if(process.getuid()!==1000)process.exit(1);for(const p of ["/app/server.js","/app/.next/static"])if(!fs.existsSync(p))process.exit(1);for(const p of ["/app/.env","/app/.env.production","/app/web/.env"])if(fs.existsSync(p))process.exit(1)'
quiet 'TLS fixture database did not become healthy' compose up -d --wait --wait-timeout 120 database
run_tools() { compose run --rm --no-deps -T tools "$@"; }
quiet 'cannot initialize disposable roles/databases' run_tools -ceu 'psql -X -w -v ON_ERROR_STOP=1 -f ops/production/rehearsal/init.sql'
run_migrator() {
  (export DATABASE_URL="$migrator_url"; compose run --rm --no-deps -T -e DATABASE_URL backend node backend/dist/bootstrap/migrate.js)
}
quiet 'official migration job failed' run_migrator
quiet 'repeated official migration job failed' run_migrator
quiet 'cannot grant the runtime read-only migration ledger access' run_tools -ceu \
  'psql -X -w -v ON_ERROR_STOP=1 -c "GRANT SELECT ON public.schema_migrations TO assetx_app"'
for tenant in ci_primary ci_other; do
  (
    export DATABASE_URL="$migrator_url" TENANT_CODE="$tenant"
    quiet 'cannot seed an isolated fixture tenant' compose run --rm --no-deps -T \
      -e DATABASE_URL -e TENANT_CODE tools -ceu 'bash ops/database/seed-tenant.sh'
  )
done
# UUIDs and catalog counts are fixture metadata, never credential-bearing rows.
CI_TENANT_ID="$(run_tools -ceu "psql -X -w -At -c \"SELECT id FROM tenants WHERE tenant_code='ci_primary'\"" 2>"$private/last-command.log")"
CI_OTHER_TENANT_ID="$(run_tools -ceu "psql -X -w -At -c \"SELECT id FROM tenants WHERE tenant_code='ci_other'\"" 2>"$private/last-command.log")"
[[ "$CI_TENANT_ID" =~ ^[a-f0-9-]{36}$ && "$CI_OTHER_TENANT_ID" =~ ^[a-f0-9-]{36}$ ]] || fail 'fixture tenant identities are invalid'
(
  export CI_TENANT_ID CI_OTHER_TENANT_ID PGUSER=assetx_app PGPASSWORD="$runtime_password"
  quiet 'actual runtime login failed RLS/DDL verification' compose run --rm --no-deps -T \
    -e CI_TENANT_ID -e CI_OTHER_TENANT_ID -e PGUSER -e PGPASSWORD tools -ceu \
    'psql -X -w -v ON_ERROR_STOP=1 -f ops/production/rehearsal/verify-runtime.sql'
)
quiet 'runtime deployment preflight failed' compose run --rm --no-deps -T backend node backend/dist/bootstrap/deployment-check.js
(
  export DATABASE_URL="$migrator_url" TENANT_CODE=ci_primary INITIAL_ADMIN_USERNAME=ci_administrator \
    PROVISION_ADMIN_CONFIRM=CREATE_FIRST_ADMIN INITIAL_ADMIN_PASSWORD_FILE=/run/secrets/initial-admin-password
  quiet 'first administrator provisioning failed' compose run --rm --no-deps -T \
    -e DATABASE_URL -e TENANT_CODE -e INITIAL_ADMIN_USERNAME -e PROVISION_ADMIN_CONFIRM -e INITIAL_ADMIN_PASSWORD_FILE \
    -v "$private/admin-password.container:/run/secrets/initial-admin-password:ro" \
    backend node backend/dist/bootstrap/provision-admin.js
)
quiet 'production Caddyfile cannot be adapted' compose run --rm --no-deps -T gateway \
  caddy adapt --config /etc/caddy/Production.Caddyfile --adapter caddyfile
quiet 'application/gateway did not become healthy' compose up -d --wait --wait-timeout 240 backend web gateway
https_address="$(compose port gateway 443)"
http_address="$(compose port gateway 80)"
[[ "$https_address" =~ ^127\.0\.0\.1:([0-9]+)$ ]] || fail 'HTTPS must be published on an ephemeral loopback port'
https_port="${BASH_REMATCH[1]}"
[[ "$http_address" =~ ^127\.0\.0\.1:([0-9]+)$ ]] || fail 'HTTP must be published on an ephemeral loopback port'
http_port="${BASH_REMATCH[1]}"
# Discover free loopback ports first, then pin them while applying the complete
# public origin to both CORS and the explicit HTTP redirect. A conflict fails closed.
public_origin="https://assetx.test:$https_port"
cat_runtime_env >"$private/runtime.env"
quiet 'final mapped Compose failed its production safety checks' check_compose
quiet 'cannot apply the mapped fixture HTTPS origin' compose up -d --no-deps --force-recreate --wait --wait-timeout 180 backend gateway
[[ "$(compose port gateway 443)" == "$https_address" && "$(compose port gateway 80)" == "$http_address" ]] ||
  fail 'fixture public ports changed while applying its HTTPS origin'
quiet 'cannot retrieve the fixture public CA certificate' compose cp gateway:/data/caddy/pki/authorities/local/root.crt "$private/gateway-root.crt"
export PUBLIC_ORIGIN="$public_origin" SMOKE_CONNECT_IP=127.0.0.1 SMOKE_CA_FILE="$private/gateway-root.crt" SMOKE_HTTP_PORT="$http_port"
SMOKE_ADMIN_USERNAME=ci_administrator SMOKE_ADMIN_PASSWORD_FILE="$private/admin-password" SMOKE_ASSERT_PROXY_LIMIT=true \
  node "$repo_root/ops/production/release-smoke.js"
backend_id="$(compose ps -q backend)"
quiet 'backend did not stop within its grace period' compose stop backend
exit_code="$(docker inspect --format '{{.State.ExitCode}}' "$backend_id")"
[[ "$exit_code" == 0 || "$exit_code" == 143 ]] || fail 'backend shutdown was forced or abnormal'
quiet 'backend did not restart successfully' compose up -d --no-deps --wait --wait-timeout 120 backend
SMOKE_ADMIN_USERNAME='' SMOKE_ADMIN_PASSWORD_FILE='' SMOKE_ASSERT_PROXY_LIMIT=false \
  node "$repo_root/ops/production/release-smoke.js"
# Full-data comparisons require a quiescent source, not the running application.
quiet 'cannot quiesce the disposable source before backup' compose stop backend
if ! run_tools -ceu 'bash ops/staging/backup-restore-smoke.sh' >"$private/backup-restore.log" 2>&1; then
  # Only the smoke script's own refusal line is surfaced; raw SQL output stays private.
  grep -E '^(Restore smoke test refused/failed|Restore smoke test):' "$private/backup-restore.log" 2>/dev/null | tail -n 2 >&2 || true
  fail 'isolated backup/restore verification failed'
fi
printf 'Isolated release rehearsal passed: TLS PostgreSQL, migrations, runtime RLS, first admin, HTTPS, refresh, SSE, restart and recovery\n'
