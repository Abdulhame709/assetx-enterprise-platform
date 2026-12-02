#!/usr/bin/env node
/**
 * Rotate the JWT signing secrets stored as Vercel "sensitive" environment
 * variables, without ever writing a secret to disk, Git or the console.
 *
 *   VERCEL_TOKEN=... VERCEL_PROJECT_ID=prj_... node ops/production/rotate-jwt-secrets.js --apply
 *
 * Without --apply it prints the keys it would rotate (dry run). Applying the
 * rotation signs every existing session out; redeploy afterwards so the new
 * values are loaded. The old values remain in Vercel's deployment history and
 * can be restored through the dashboard if a rollback is needed.
 */
const crypto = require('node:crypto');

const TOKEN = process.env.VERCEL_TOKEN;
const PROJECT = process.env.VERCEL_PROJECT_ID;
const TEAM = process.env.VERCEL_TEAM_ID;
const KEYS = (process.env.ROTATE_KEYS || 'JWT_ACCESS_SECRET,JWT_REFRESH_SECRET')
  .split(',').map((key) => key.trim()).filter(Boolean);
const apply = process.argv.includes('--apply');

if (!TOKEN || !PROJECT) {
  console.error('VERCEL_TOKEN and VERCEL_PROJECT_ID are required.');
  process.exit(2);
}

function url(path) {
  const base = `https://api.vercel.com${path}`;
  return TEAM ? `${base}${path.includes('?') ? '&' : '?'}teamId=${TEAM}` : base;
}

async function api(path, options = {}) {
  const response = await fetch(url(path), {
    ...options,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    throw new Error(`${options.method || 'GET'} ${path} -> ${response.status} ${typeof body === 'string' ? body.slice(0, 200) : JSON.stringify(body).slice(0, 200)}`);
  }
  return body;
}

function secret() {
  return crypto.randomBytes(48).toString('base64url'); // 64 URL-safe characters
}

(async () => {
  const listing = await api(`/v9/projects/${PROJECT}/env`);
  const envs = Array.isArray(listing?.envs) ? listing.envs : [];
  const rotated = [];

  for (const key of KEYS) {
    const value = secret();
    if (value.length < 32) throw new Error('generated secret is too short');
    const existing = envs.find((env) => env.key === key);
    if (!apply) {
      rotated.push({ key, action: existing ? 'update' : 'create' });
      continue;
    }
    if (existing) {
      await api(`/v9/projects/${PROJECT}/env/${existing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ value }),
      });
      rotated.push({ key, action: 'updated' });
    } else {
      await api(`/v9/projects/${PROJECT}/env`, {
        method: 'POST',
        body: JSON.stringify({ key, value, type: 'sensitive', target: ['production'] }),
      });
      rotated.push({ key, action: 'created' });
    }
  }

  console.log(JSON.stringify({ applied: apply, project: PROJECT, rotated, next: 'Redeploy the API so the new secrets are loaded; existing sessions will be signed out.' }, null, 2));
})().catch((error) => {
  console.error('ROTATE_JWT_SECRETS_FAILED: ' + error.message);
  process.exitCode = 1;
});
