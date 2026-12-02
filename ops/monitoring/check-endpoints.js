#!/usr/bin/env node
/**
 * Uptime check for the deployed AssetX API and web app.
 *
 * Usage:
 *   node ops/monitoring/check-endpoints.js
 *   API_URL=https://api.example.com WEB_URL=https://app.example.com \
 *     ALERT_WEBHOOK_URL=https://hooks.example/... node ops/monitoring/check-endpoints.js
 *
 * It exits non-zero on a failed check so a scheduled CI job (or any supervisor)
 * can alert. The optional webhook receives a short JSON message; the URL is a
 * secret and is never printed.
 */
const API_URL = (process.env.API_URL || 'https://assetx-api-five.vercel.app').replace(/\/+$/, '');
const WEB_URL = (process.env.WEB_URL || 'https://assetx-enterprise-platform.netlify.app').replace(/\/+$/, '');
const WEB_PATHS = (process.env.WEB_PATHS || '/,/field-inventory,/login').split(',').filter(Boolean);
const ATTEMPTS = Number(process.env.ATTEMPTS || 3);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 20000);

async function once(url) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    const body = await response.text();
    return { url, status: response.status, ms: Date.now() - started, body };
  } catch (error) {
    return { url, status: 0, ms: Date.now() - started, error: error.message };
  } finally {
    clearTimeout(timer);
  }
}

async function withRetry(url) {
  let last;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    last = await once(url);
    if (last.status >= 200 && last.status < 400) return last;
    if (attempt < ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
  }
  return last;
}

async function notify(message) {
  const webhook = process.env.ALERT_WEBHOOK_URL;
  if (!webhook) return;
  try {
    await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    // Alerting must never hide the original failure.
  }
}

(async () => {
  const checks = [];
  const health = await withRetry(`${API_URL}/health/ready`);
  let healthOk = health.status === 200;
  if (healthOk) {
    try {
      const parsed = JSON.parse(health.body);
      healthOk = parsed.status === 'ok' && parsed.database === 'ok';
    } catch {
      healthOk = false;
    }
  }
  checks.push({ name: 'api /health/ready', ok: healthOk, status: health.status, ms: health.ms });

  for (const path of WEB_PATHS) {
    const result = await withRetry(`${WEB_URL}${path}`);
    checks.push({
      name: `web ${path}`,
      ok: result.status >= 200 && result.status < 400,
      status: result.status,
      ms: result.ms,
    });
  }

  const failed = checks.filter((check) => !check.ok);
  console.log(JSON.stringify({ checked_at: new Date().toISOString(), api: API_URL, web: WEB_URL, checks, ok: failed.length === 0 }, null, 2));
  if (failed.length > 0) {
    await notify(`AssetX uptime check failed: ${failed.map((check) => `${check.name}=${check.status}`).join(', ')}`);
    process.exitCode = 1;
  }
})().catch(async (error) => {
  await notify(`AssetX uptime check crashed: ${error.message}`);
  console.error(error);
  process.exitCode = 1;
});
