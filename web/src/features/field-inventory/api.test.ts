import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchFieldInventoryPlanPdf, getFieldInventoryPlanPreview } from './api';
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
});
