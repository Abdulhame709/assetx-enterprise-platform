import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFieldInventoryPlanPreview } from './api';
import { http } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({
  API_BASE_URL: '/api',
  http: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn() },
}));

vi.mock('@/lib/api/report-lang', () => ({
  currentReportLang: () => 'ar',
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
});
