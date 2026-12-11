/**
 * Integration tests — organization settings (name, logo, report defaults) and their
 * effect on the report header. Real PostgreSQL (PGlite).
 */
import { createHarness, Harness } from './support/db.harness';
import { SettingsService, MAX_LOGO_BYTES, decodeLogo } from '../src/application/settings.service';
import { ReportMetaService } from '../src/application/export/report-meta.service';

// 1x1 transparent PNG
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PNG_URI = `data:image/png;base64,${PNG_B64}`;

describe('Settings — integration', () => {
  let h: Harness;
  let settings: SettingsService;
  let meta: ReportMetaService;

  beforeAll(async () => {
    h = await createHarness();
    settings = new SettingsService(h.db);
    meta = new ReportMetaService(settings, h.db);
  });

  it('falls back to the tenant name, no logo, signatures on by default, auto orientation', async () => {
    const s = await settings.get(h.tenantA);
    expect(s.organization_name.length).toBeGreaterThan(0);
    expect(s.logo).toBeNull();
    expect(s.report_signatures).toBe(true);
    expect(s.report_orientation).toBe('auto');
  });

  it('updates the official name and report options', async () => {
    const s = await settings.update(h.tenantA, {
      organization_name: '  شركة المثال القابضة ', report_signatures: false, report_orientation: 'landscape',
    });
    expect(s.organization_name).toBe('شركة المثال القابضة');
    expect(s.report_signatures).toBe(false);
    expect(s.report_orientation).toBe('landscape');
  });

  it('rejects invalid names and option values', async () => {
    await expect(settings.update(h.tenantA, { organization_name: ' ' })).rejects.toThrow('ORGANIZATION_NAME_INVALID');
    await expect(settings.update(h.tenantA, { organization_name: 'x'.repeat(121) })).rejects.toThrow('ORGANIZATION_NAME_INVALID');
    await expect(settings.update(h.tenantA, { report_orientation: 'sideways' })).rejects.toThrow('SETTING_VALUE_INVALID');
    await expect(settings.update(h.tenantA, { report_signatures: 'yes' as never })).rejects.toThrow('SETTING_VALUE_INVALID');
  });

  it('stores a PNG logo, feeds it to the report header, and clears it', async () => {
    const saved = await settings.setLogo(h.tenantA, PNG_URI);
    expect(saved.logo).toBe(PNG_URI);

    const built = await meta.build({
      tenantId: h.tenantA, userName: 'مدير', resource: 'assets', lang: 'ar',
    } as never);
    expect(built.organizationName).toBe('شركة المثال القابضة');
    expect(Buffer.isBuffer(built.logo)).toBe(true);
    expect(built.orientation).toBe('landscape');
    expect(built.signatures).toBeUndefined();

    const cleared = await settings.clearLogo(h.tenantA);
    expect(cleared.logo).toBeNull();
    const again = await meta.build({ tenantId: h.tenantA, userName: 'x', resource: 'assets', lang: 'en' } as never);
    expect(again.logo).toBeUndefined();
  });

  it('rejects logos that are not PNG/JPEG or are too large', async () => {
    await expect(settings.setLogo(h.tenantA, 'data:image/png;base64,bm90IGFuIGltYWdl')).rejects.toThrow('LOGO_INVALID');
    await expect(settings.setLogo(h.tenantA, 42)).rejects.toThrow('LOGO_INVALID');
    const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(MAX_LOGO_BYTES)]).toString('base64');
    await expect(settings.setLogo(h.tenantA, `data:image/png;base64,${big}`)).rejects.toThrow('LOGO_INVALID');
    expect(decodeLogo(PNG_URI)?.mime).toBe('image/png');
  });

  it('keeps settings separate per tenant', async () => {
    const b = await settings.get(h.tenantB);
    expect(b.organization_name).not.toBe('شركة المثال القابضة');
    expect(b.report_signatures).toBe(true);
  });

  it('saves row height and font size per report and passes them to the report meta', async () => {
    const view = await settings.updateDesigner(h.tenantA, {
      row_heights: { assets: 'tall', 'inventory-form': 'compact', dashboard: 'normal' },
      font_sizes: { assets: 12, 'inventory-form': 7, dashboard: 10 },
    });
    expect(view.row_heights).toEqual({ assets: 'tall', 'inventory-form': 'compact', dashboard: 'normal' });
    expect(view.font_sizes).toEqual({ assets: 12, 'inventory-form': 7, dashboard: 10 });
    // The dashboard summary is a three-column table in the export engine.
    expect(view.catalog.dashboard?.columns).toEqual(['section', 'metric', 'value']);

    const built = await meta.build({ tenantId: h.tenantA, userName: 'x', resource: 'assets', lang: 'en' } as never);
    expect(built.rowHeight).toBe(34);
    expect(built.fontSize).toBe(12);

    const form = await meta.build({ tenantId: h.tenantA, userName: 'x', resource: 'inventory-form', lang: 'en' } as never);
    expect(form.rowHeight).toBe(22);
    expect(form.fontSize).toBe(7);

    const dashboard = await meta.build({ tenantId: h.tenantA, userName: 'x', resource: 'dashboard', lang: 'en' } as never);
    expect(dashboard.rowHeight).toBe(26);
    expect(dashboard.fontSize).toBe(10);
  });

  it('clears a report row height and font size with null', async () => {
    const cleared = await settings.updateDesigner(h.tenantA, {
      row_heights: { assets: null },
      font_sizes: { assets: null },
    });
    expect(cleared.row_heights.assets).toBeUndefined();
    expect(cleared.font_sizes.assets).toBeUndefined();
    expect(cleared.row_heights['inventory-form']).toBe('compact');
    expect(cleared.font_sizes['inventory-form']).toBe(7);
  });

  it('rejects unknown row heights and out-of-range font sizes', async () => {
    await expect(settings.updateDesigner(h.tenantA, { row_heights: { assets: 'huge' } })).rejects.toThrow('SETTING_VALUE_INVALID');
    await expect(settings.updateDesigner(h.tenantA, { row_heights: { nope: 'tall' } })).rejects.toThrow('SETTING_VALUE_INVALID');
    await expect(settings.updateDesigner(h.tenantA, { font_sizes: { assets: 30 } })).rejects.toThrow('SETTING_VALUE_INVALID');
    await expect(settings.updateDesigner(h.tenantA, { font_sizes: { assets: 9.5 } })).rejects.toThrow('SETTING_VALUE_INVALID');
  });

  it('accepts an explicit row height in points and passes the exact value to the report', async () => {
    const view = await settings.updateDesigner(h.tenantA, {
      row_heights: { movements: 40, audit: 'tall' },
    });
    expect(view.row_heights.movements).toBe(40);
    expect(view.row_heights.audit).toBe('tall');

    const movements = await meta.build({ tenantId: h.tenantA, userName: 'x', resource: 'movements', lang: 'en' } as never);
    expect(movements.rowHeight).toBe(40);
    const audit = await meta.build({ tenantId: h.tenantA, userName: 'x', resource: 'audit', lang: 'en' } as never);
    expect(audit.rowHeight).toBe(34);

    await expect(settings.updateDesigner(h.tenantA, { row_heights: { movements: 10 } })).rejects.toThrow('SETTING_VALUE_INVALID');
    await expect(settings.updateDesigner(h.tenantA, { row_heights: { movements: 80 } })).rejects.toThrow('SETTING_VALUE_INVALID');
  });
});
