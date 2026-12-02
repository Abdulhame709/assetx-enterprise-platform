const { readFileSync } = require('node:fs');
const { checkProductionCompose } = require('../check-compose');

function checkRehearsalCompose(config, project, release) {
  const requireValue = (condition) => {
    if (!condition) throw new Error('ISOLATED_COMPOSE_INVALID');
  };
  requireValue(/^assetx-rehearsal-[a-f0-9]{16}$/.test(project));
  requireValue(/^[a-f0-9]{40}$/.test(release));
  requireValue(config.name === project);
  const { backend, web, gateway } = config.services ?? {};
  requireValue(backend && web && gateway);
  requireValue(backend.image === `${project}-backend:${release}`);
  requireValue(web.image === `${project}-web:${release}`);
  requireValue(gateway.environment?.ASSETX_DOMAIN === 'assetx.test');
  requireValue(gateway.ports?.length === 2);
  const http = gateway.ports.find((port) => port.target === 80);
  const https = gateway.ports.find((port) => port.target === 443);
  requireValue(http && https);
  for (const port of gateway.ports) {
    requireValue(port.host_ip === '127.0.0.1' && (!port.protocol || port.protocol === 'tcp'));
    requireValue(/^(0|[1-9][0-9]{0,4})$/.test(String(port.published)) && Number(port.published) <= 65535);
  }
  const bootstrap = Number(http.published) === 0 && Number(https.published) === 0;
  requireValue(bootstrap || (Number(http.published) > 0 && Number(https.published) > 0));
  const expectedOrigin = bootstrap ? 'https://assetx.test' : new URL(`https://assetx.test:${https.published}`).origin;
  requireValue(gateway.environment.ASSETX_PUBLIC_ORIGIN === expectedOrigin);
  const connection = new URL(backend.environment?.DATABASE_URL);
  requireValue(connection.hostname === 'database' && connection.pathname === '/assetx_fixture' && connection.username === 'assetx_app');

  // Only this tightly isolated fixture can substitute its per-run repositories
  // and not-yet-allocated loopback ports. Production's checker remains strict.
  const production = structuredClone(config);
  production.services.backend.image = `assetx-backend:${release}`;
  production.services.web.image = `assetx-web:${release}`;
  if (bootstrap) {
    for (const port of production.services.gateway.ports) port.published = String(port.target);
  }
  return checkProductionCompose(production);
}

if (require.main === module) {
  try {
    if (process.argv.length !== 4) throw new Error('ISOLATED_COMPOSE_ARGUMENTS');
    checkRehearsalCompose(JSON.parse(readFileSync(0, 'utf8')), process.argv[2], process.argv[3]);
    process.stdout.write('Isolated Compose safety checks passed\n');
  } catch {
    // Neither rendered environments nor parser/connection errors may be printed.
    process.stderr.write('ISOLATED_COMPOSE_INVALID: use only the guarded disposable rehearsal configuration\n');
    process.exitCode = 1;
  }
}

module.exports = { checkRehearsalCompose };
