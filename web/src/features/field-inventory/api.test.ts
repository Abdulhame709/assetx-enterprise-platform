import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approveFieldInventoryPlan, fetchFieldInventoryPlanPdf, findFieldInventoryLocationConflicts,
  getFieldInventoryPlanPreview, listFieldInventoryPlansByCycle,
} from './api';
import { http } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({
  API_BASE_URL: '/api',
  http: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn() },
}));

vi.mock('@/lib/api/report-lang', () => ({
  currentReportLang: () => 'ar',
}));

vi.mock('@/lib/auth/token-store', () => ({
  tokenStore: { getAccess: () => 'test-token' },
}));

describe('field inventory plan API', () => {
  beforeEach(() => {
    vi.mocked(http.get).mockReset();
    vi.mocked(http.get).mockResolvedValue({
      resource: 'inventory-form',
      title: 'خطة',
      organizationName: '',
      filtersText: '',
      orientation: 'portrait',
      columns: [],
      rows: [],
      total: 0,
    });
  });

  it('asks the server for the chosen print orientation in the preview', async () => {
    const preview = await getFieldInventoryPlanPreview('plan-1', 'landscape');

    expect(http.get).toHaveBeenCalledWith('/field-inventory-plans/plan-1/preview?lang=ar&orientation=landscape');
    expect(preview.orientation).toBe('portrait');
  });

  it('keeps the tenant setting when no orientation is chosen', async () => {
    await getFieldInventoryPlanPreview('plan-1');

    expect(http.get).toHaveBeenCalledWith('/field-inventory-plans/plan-1/preview?lang=ar');
  });

  it('reads the saved print layout with the preview', async () => {
    vi.mocked(http.get).mockResolvedValue({
      resource: 'inventory-form', title: '', organizationName: '', filtersText: '',
      columns: [], rows: [], total: 0,
      fontSize: 11, rowHeight: 30, columnWidths: { name: 40 },
    });

    const preview = await getFieldInventoryPlanPreview('plan-1');

    expect(preview.layout).toEqual({ fontSize: 11, rowHeight: 30, columnWidths: { name: 40 } });
  });

  it('checks duplicate locations against other saved plans', async () => {
    const conflicts = [{ plan_id: 'p2', location_id: 'l1' }];
    vi.mocked(http.post).mockResolvedValue(conflicts);

    const result = await findFieldInventoryLocationConflicts(['l1'], 'p1');

    expect(http.post).toHaveBeenCalledWith('/field-inventory-plans/location-conflicts', {
      location_ids: ['l1'],
      exclude_plan_id: 'p1',
    });
    expect(result).toEqual(conflicts);
  });

  it('downloads the real PDF for the inline preview with the chosen orientation', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => '' },
      blob: async () => new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const blob = await fetchFieldInventoryPlanPdf('plan-1', 'landscape');
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/field-inventory-plans/plan-1/export?format=pdf&lang=ar&orientation=landscape',
        { headers: { Authorization: 'Bearer test-token' } },
      );
      expect(await blob.text()).toBe('%PDF-1.7');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('approves a plan through the dedicated endpoint', async () => {
    vi.mocked(http.post).mockResolvedValue({
      plan: { id: 'plan-1', status: 'approved' },
      cycle: { id: 'cycle-1', year: 2026, status: 'new' },
      added_assets: 4,
      already_approved: false,
    });

    const result = await approveFieldInventoryPlan('plan-1');

    expect(http.post).toHaveBeenCalledWith('/field-inventory-plans/plan-1/approve', {});
    expect(result.cycle.year).toBe(2026);
    expect(result.added_assets).toBe(4);
  });

  it('lists the plans merged into one cycle', async () => {
    vi.mocked(http.get).mockResolvedValue([{ id: 'plan-1', title: 'North visit' }]);

    const plans = await listFieldInventoryPlansByCycle('cycle-1');

    expect(http.get).toHaveBeenCalledWith('/field-inventory-plans/by-cycle/cycle-1');
    expect(plans.map((plan) => plan.id)).toEqual(['plan-1']);
  });
});
