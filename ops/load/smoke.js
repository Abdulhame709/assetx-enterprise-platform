#!/usr/bin/env node
/**
 * Read-only load smoke for the deployed API.
 *
 *   API_URL=http://127.0.0.1:3001 \
 *   ADMIN_PASSWORD_FILE=C:/Users/.../initial-admin-password.txt \
 *   CONCURRENCY=20 REQUESTS=100 node ops/load/smoke.js
 *
 * It logs in once, then issues GET /assets?limit=500 concurrently. It records
 * status codes and latency percentiles and fails when the error rate exceeds
 * MAX_ERROR_RATE or p95 exceeds P95_MS. Optionally (RATE_LIMIT=1) it sends 12
 * bad logins and expects at least one 429, proving brute-force throttling.
 *
 * Never run this against the free Neon database at high concurrency without a
 * maintenance window: the goal is a repeatable smoke, not a stress test.
 */
const fs = require('node:fs');

const API = (process.env.API_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const USERNAME = process.env.ADMIN_USER || 'admin';
const PASSWORD = process.env.ADMIN_PASSWORD
  || (process.env.ADMIN_PASSWORD_FILE ? fs.readFileSync(process.env.ADMIN_PASSWORD_FILE, 'utf8').trim() : '');
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY || 10));
const REQUESTS = Math.max(1, Number(process.env.REQUESTS || 50));
const P95_MS = Number(process.env.P95_MS || 5000);
const MAX_ERROR_RATE = Number(process.env.MAX_ERROR_RATE || 0.02);

if (!PASSWORD) {
  console.error('ADMIN_PASSWORD or ADMIN_PASSWORD_FILE is required.');
  process.exit(2);
}

async function login(username, password) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`login failed: ${response.status}`);
  return body.accessToken;
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

(async () => {
  const token = await login(USERNAME, PASSWORD);
  console.log(`login=ok concurrency=${CONCURRENCY} requests=${REQUESTS}`);

  const durations = [];
  const statuses = new Map();
  let next = 0;

  async function worker() {
    while (next < REQUESTS) {
      next += 1;
      const started = Date.now();
      try {
        const response = await fetch(`${API}/assets?limit=500&page=1`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        await response.arrayBuffer();
        statuses.set(response.status, (statuses.get(response.status) || 0) + 1);
      } catch {
        statuses.set(0, (statuses.get(0) || 0) + 1);
      } finally {
        durations.push(Date.now() - started);
      }
    }
  }

  const startedAll = Date.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const wall = Date.now() - startedAll;

  const ok = statuses.get(200) || 0;
  const errors = REQUESTS - ok;
  const errorRate = errors / REQUESTS;
  const summary = {
    requests: REQUESTS,
    concurrency: CONCURRENCY,
    wall_ms: wall,
    throughput_rps: Number((REQUESTS / (wall / 1000)).toFixed(2)),
    statuses: Object.fromEntries([...statuses.entries()].sort((a, b) => a[0] - b[0])),
    p50_ms: percentile(durations, 50),
    p95_ms: percentile(durations, 95),
    max_ms: Math.max(...durations),
    error_rate: Number(errorRate.toFixed(4)),
    thresholds: { p95_ms: P95_MS, max_error_rate: MAX_ERROR_RATE },
  };
  console.log(JSON.stringify(summary, null, 2));

  let failed = false;
  if (summary.p95_ms > P95_MS) {
    console.error(`FAIL p95 ${summary.p95_ms}ms > ${P95_MS}ms`);
    failed = true;
  }
  if (errorRate > MAX_ERROR_RATE) {
    console.error(`FAIL error rate ${errorRate} > ${MAX_ERROR_RATE}`);
    failed = true;
  }

  if (process.env.RATE_LIMIT === '1') {
    let limited = 0;
    for (let i = 0; i < 12; i += 1) {
      const response = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: USERNAME, password: 'wrong-password-for-rate-limit' }),
      });
      if (response.status === 429) limited += 1;
    }
    console.log(`rate_limit_429=${limited}/12`);
    if (limited === 0) {
      console.error('FAIL brute-force throttling did not return 429');
      failed = true;
    }
  }

  if (failed) process.exitCode = 1;
  else console.log('LOAD_SMOKE_PASS');
})().catch((error) => {
  console.error('LOAD_SMOKE_FAILED: ' + error.message);
  process.exitCode = 1;
});
