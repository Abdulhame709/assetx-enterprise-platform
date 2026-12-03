#!/usr/bin/env node
/**
 * End-to-end UAT for the field-inventory plan, including the Phase 3 layout
 * and the Inventory Team permissions (D7 / migration 024).
 *
 * Local run (backend on :3001):
 *   node ops/uat/field-inventory-uat.js
 *
 * Production run (creates one temporary plan and deletes it):
 *   API_URL=https://assetx-api-five.vercel.app \
 *   ADMIN_PASSWORD_FILE=C:/Users/.../initial-admin-password.txt \
 *   node ops/uat/field-inventory-uat.js
 *
 * Optional role-user check (needs admin.role):
 *   UAT_INVENTORY_USER=uat.inventory UAT_INVENTORY_PASSWORD=... node ops/uat/field-inventory-uat.js
 *
 * The script never changes assets or locations. It prints PASS/FAIL per step and
 * exits non-zero on the first failed assertion.
 */
const fs = require('node:fs');

const API = (process.env.API_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD
  || (process.env.ADMIN_PASSWORD_FILE ? fs.readFileSync(process.env.ADMIN_PASSWORD_FILE, 'utf8').trim() : '');
const INVENTORY_USER = process.env.UAT_INVENTORY_USER || '';
const INVENTORY_PASSWORD = process.env.UAT_INVENTORY_PASSWORD || '';

if (!ADMIN_PASSWORD) {
  console.error('ADMIN_PASSWORD or ADMIN_PASSWORD_FILE is required.');
  process.exit(2);
}

const results = [];
function pass(name, detail = '') {
  results.push({ name, ok: true, detail });
  console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function request(path, { token, method = 'GET', body, raw = false } = {}) {
  const response = await fetch(API + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (raw) return response;
  const text = await response.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: response.status, ok: response.ok, body: parsed, headers: response.headers };
}
async function login(username, password) {
  const result = await request('/auth/login', {
    method: 'POST',
    body: { username, password },
  });
  assert(result.ok, `login ${username} failed: ${result.status} ${JSON.stringify(result.body).slice(0, 160)}`);
  return result.body;
}
function mediaBox(bytes) {
  const text = Buffer.from(bytes).toString('latin1');
  const match = text.match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
  assert(match, 'PDF has no MediaBox');
  const width = Number(match[3]) - Number(match[1]);
  const height = Number(match[4]) - Number(match[2]);
  return { width: Math.round(width), height: Math.round(height), orientation: width > height ? 'landscape' : 'portrait' };
}

(async () => {
  // 1. Admin session -------------------------------------------------------
  let admin = await login(ADMIN_USER, ADMIN_PASSWORD);
  pass('admin login', ADMIN_USER);

  // 2. Inventory Team role really carries the two field permissions ---------
  const roles = await request('/users/admin/roles', { token: admin.accessToken });
  assert(roles.ok, `roles list failed: ${roles.status}`);
  const inventoryRole = (roles.body || []).find((role) => role.name === 'Inventory Team');
  assert(inventoryRole, 'Inventory Team role not found');
  pass('Inventory Team role exists', inventoryRole.id.slice(0, 8));

  let fieldToken = null;
  let uatUserId = null;
  if (INVENTORY_USER && INVENTORY_PASSWORD) {
    const users = await request('/users/admin/users', { token: admin.accessToken });
    assert(users.ok, `users list failed: ${users.status}`);
    const existing = (users.body || []).find((user) => user.username === INVENTORY_USER);
    if (existing) {
      uatUserId = existing.id;
      if (existing.is_active === false) {
        // A previous run deactivated its temporary user; reactivate for this run.
        const reactivated = await request(`/users/admin/users/${existing.id}/status`, {
          token: admin.accessToken,
          method: 'PATCH',
          body: { is_active: true },
        });
        assert(reactivated.ok, `reactivate inventory user failed: ${reactivated.status}`);
      }
      try {
        const field = await login(INVENTORY_USER, INVENTORY_PASSWORD);
        fieldToken = field.accessToken;
        pass('inventory user login (existing)', INVENTORY_USER);
      } catch {
        console.log(`SKIP  inventory user exists with another password; role/user checks only`);
      }
    } else {
      const created = await request('/users/admin/users', {
        token: admin.accessToken,
        method: 'POST',
        body: {
          username: INVENTORY_USER,
          password: INVENTORY_PASSWORD,
          full_name: 'Field inventory UAT',
          role_ids: [inventoryRole.id],
        },
      });
      assert(created.ok, `create inventory user failed: ${created.status} ${JSON.stringify(created.body).slice(0, 160)}`);
      uatUserId = created.body.id;
      const field = await login(INVENTORY_USER, INVENTORY_PASSWORD);
      fieldToken = field.accessToken;
      // Assigning roles bumps permission_version, so the admin token from step 1
      // is now stale. Refresh it for the cleanup at the end of the run.
      admin = await login(ADMIN_USER, ADMIN_PASSWORD);
      pass('inventory user created and logged in', INVENTORY_USER);
    }

    if (fieldToken) {
      const permissions = decodePermissions(fieldToken);
      for (const key of ['inventory.view', 'inventory.create', 'export.inventory']) {
        assert(permissions.includes(key), `inventory user lacks ${key}`);
      }
      pass('inventory team token carries view/create/export permissions');
    }
  }

  const token = fieldToken || admin.accessToken;
  const actor = fieldToken ? 'inventory team' : 'admin';

  // 3. Location picker (view permission) -----------------------------------
  const locations = await request('/field-inventory-plans/locations', { token });
  assert(locations.ok && Array.isArray(locations.body) && locations.body.length > 0, 'no locations');
  const location = locations.body[0];
  pass('location picker', `${locations.body.length} locations, first="${location.full_path}"`);

  // 4. Create a plan with a Phase 3 layout ---------------------------------
  const title = `UAT ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
  const created = await request('/field-inventory-plans', {
    token,
    method: 'POST',
    body: {
      title,
      planned_date: new Date().toISOString().slice(0, 10),
      include_sub_locations: false,
      location_ids: [location.id],
      presentation: {
        version: 1,
        columns: [
          { key: 'name', visible: true },
          { key: 'base_asset_code', visible: true },
          { key: 'notes', visible: false },
          { key: 'not_a_column', visible: true },
        ],
        row_height: 'tall',
        orientation: 'landscape',
        rows_per_page: 10,
        show_totals: false,
      },
    },
  });
  assert(created.ok, `create plan failed: ${created.status} ${JSON.stringify(created.body).slice(0, 200)}`);
  const plan = created.body;
  pass('plan created', plan.id.slice(0, 8));
  assert(plan.presentation.row_height === 'tall', 'row height not saved');
  assert(plan.presentation.orientation === 'landscape', 'orientation not saved');
  assert(plan.presentation.rows_per_page === 10, 'rows per page not saved');
  assert(plan.presentation.columns.map((column) => column.key).join(',') === 'name,base_asset_code,notes', 'column order not saved');
  assert(plan.hidden_columns.includes('notes'), 'hidden_columns not synced');
  pass('Phase 3 layout round-trip', 'order, hidden, row height, rows/page, orientation');

  try {
    // 5. Summary/preview use the saved layout ------------------------------
    const summary = await request(`/field-inventory-plans/${plan.id}/summary`, { token });
    assert(summary.ok, `summary failed: ${summary.status}`);
    pass('summary', `${summary.body.counts.total_assets} assets`);

    const preview = await request(`/field-inventory-plans/${plan.id}/preview?lang=ar`, { token });
    assert(preview.ok, `preview failed: ${preview.status}`);
    assert(preview.body.orientation === 'landscape', 'preview did not use the saved orientation');
    const keys = (preview.body.columns || []).map((column) => column.key);
    assert(keys[0] === 'name' && keys[1] === 'base_asset_code', `preview column order: ${keys.join(',')}`);
    assert(!keys.includes('notes'), 'hidden column printed in the preview');
    pass('preview uses saved layout', keys.slice(0, 3).join(','));

    // 6. Per-request orientation still wins --------------------------------
    const portrait = await request(`/field-inventory-plans/${plan.id}/preview?lang=ar&orientation=portrait`, { token });
    assert(portrait.ok && portrait.body.orientation === 'portrait', 'per-request orientation not applied');
    pass('per-request orientation override', 'portrait');

    // 7. Real PDF, both orientations --------------------------------------
    for (const orientation of ['portrait', 'landscape']) {
      const response = await request(
        `/field-inventory-plans/${plan.id}/export?format=pdf&lang=ar&orientation=${orientation}`,
        { token, raw: true },
      );
      assert(response.status === 200, `pdf ${orientation} failed: ${response.status}`);
      const box = mediaBox(await response.arrayBuffer());
      assert(box.orientation === orientation, `pdf ${orientation} box was ${JSON.stringify(box)}`);
      pass(`PDF ${orientation}`, `${box.width}×${box.height}`);
    }

    // 8. XLSX and CSV still stream -----------------------------------------
    for (const format of ['xlsx', 'csv']) {
      const response = await request(
        `/field-inventory-plans/${plan.id}/export?format=${format}&lang=ar`,
        { token, raw: true },
      );
      assert(response.status === 200, `${format} failed: ${response.status}`);
      const bytes = await response.arrayBuffer();
      assert(bytes.byteLength > 0, `${format} was empty`);
      pass(`${format} export`, `${bytes.byteLength} bytes`);
    }

    // 9. Unauthenticated access is refused ---------------------------------
    const anonymous = await request(`/field-inventory-plans/${plan.id}/export?format=pdf`);
    assert(anonymous.status === 401, `anonymous export returned ${anonymous.status}`);
    pass('anonymous export refused', '401');
  } finally {
    // 10. Clean up (never touches assets/locations) ------------------------
    const removed = await request(`/field-inventory-plans/${plan.id}`, { token, method: 'DELETE' });
    assert(removed.ok, `cleanup failed: ${removed.status}`);
    pass('plan deleted');
    if (uatUserId && process.env.UAT_KEEP_USER !== '1') {
      const deactivated = await request(`/users/admin/users/${uatUserId}/status`, {
        token: admin.accessToken,
        method: 'PATCH',
        body: { is_active: false },
      });
      assert(deactivated.ok, `deactivate UAT user failed: ${deactivated.status}`);
      pass('UAT inventory user deactivated', uatUserId.slice(0, 8));
    }
  }

  console.log(`\nUAT PASS (${results.length} checks) — actor: ${actor}`);
})().catch((error) => {
  console.error('\nUAT FAILED: ' + error.message);
  process.exitCode = 1;
});

function decodePermissions(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return Array.isArray(payload.permissions) ? payload.permissions : [];
  } catch {
    return [];
  }
}
