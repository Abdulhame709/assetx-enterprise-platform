const { readFileSync } = require('node:fs');

function checkProductionCompose(config) {
  const requireValue = (condition) => {
    if (!condition) throw new Error('PRODUCTION_COMPOSE_INVALID');
  };
  const services = config.services ?? {};
  const { backend, web, gateway } = services;
  requireValue(backend && web && gateway);
  requireValue(config.networks?.application?.internal === true);
  for (const [name, service] of Object.entries(services)) {
    requireValue(name === 'gateway' || !service.ports?.length);
    requireValue(!service.privileged && service.network_mode !== 'host');
  }
  requireValue(gateway.ports?.length === 2);
  requireValue(gateway.ports.some((port) => port.target === 80));
  requireValue(gateway.ports.some((port) => port.target === 443));
  requireValue(/^caddy:\d+\.\d+\.\d+-alpine@sha256:[a-f0-9]{64}$/.test(gateway.image));

  const release = backend.image?.match(/^assetx-backend:([a-f0-9]{40})$/)?.[1];
  requireValue(release && web.image === `assetx-web:${release}`);
  for (const service of [backend, web]) {
    requireValue(service.restart === 'unless-stopped' && service.init === true);
    requireValue(service.read_only === true && service.cap_drop?.includes('ALL'));
    requireValue(service.security_opt?.includes('no-new-privileges:true'));
    requireValue(service.environment?.NODE_ENV === 'production');
    requireValue(service.logging?.options?.['max-size'] && service.logging?.options?.['max-file']);
  }
  const environment = backend.environment ?? {};
  requireValue(environment.RUN_MIGRATIONS === 'false');
  requireValue(environment.TRUST_PROXY_HOPS === '1');
  const publicOrigin = gateway.environment?.ASSETX_PUBLIC_ORIGIN;
  const origin = new URL(publicOrigin);
  requireValue(origin.protocol === 'https:' && origin.origin === publicOrigin);
  requireValue(!origin.username && !origin.password && origin.pathname === '/' && !origin.search && !origin.hash);
  requireValue(origin.hostname === gateway.environment?.ASSETX_DOMAIN);
  requireValue(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(origin.hostname));
  requireValue(environment.CORS_ORIGIN === publicOrigin);
  const publishedPort = (target) => {
    const value = String(gateway.ports.find((port) => port.target === target)?.published ?? '');
    requireValue(/^[1-9]\d{0,4}$/.test(value) && Number(value) <= 65535);
    return Number(value);
  };
  publishedPort(80);
  requireValue(publishedPort(443) === Number(origin.port || 443));
  requireValue(environment.DB_MIGRATOR_ROLE && !Object.keys(environment).some((key) => /MIGRATOR.*(URL|PASSWORD|SECRET)/i.test(key)));
  const connection = new URL(environment.DATABASE_URL);
  requireValue(['postgres:', 'postgresql:'].includes(connection.protocol));
  requireValue(connection.username && decodeURIComponent(connection.username) !== environment.DB_MIGRATOR_ROLE);
  requireValue(connection.searchParams.getAll('sslmode').length === 1 && connection.searchParams.get('sslmode') === 'verify-full');
  requireValue(!connection.searchParams.has('ssl'));
  requireValue(connection.searchParams.get('sslrootcert') === '/run/secrets/postgres-ca.pem');
  requireValue(backend.volumes?.some((mount) => mount.target === '/run/secrets/postgres-ca.pem' && mount.read_only === true));
  requireValue(web.environment?.HOSTNAME === '0.0.0.0');
  requireValue(web.environment?.API_PROXY_TARGET === 'http://backend:3001');
  requireValue(Object.keys(web.networks ?? {}).length === 1 && 'application' in web.networks);
  return true;
}

if (require.main === module) {
  try {
    checkProductionCompose(JSON.parse(readFileSync(0, 'utf8')));
    process.stdout.write('Production Compose safety checks passed\n');
  } catch {
    // Rendered Compose includes secrets. Do not print input, parser errors or causes.
    process.stderr.write('PRODUCTION_COMPOSE_INVALID: check the private configuration against the production runbook\n');
    process.exitCode = 1;
  }
}

module.exports = { checkProductionCompose };
