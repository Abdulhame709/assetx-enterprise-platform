/**
 * InventoryFormExportProvider — the printable field-inventory form: one numbered
 * line per asset (code, name, location, custodian, expected quantity/status)
 * followed by empty writing cells (actual quantity/status/location, checked, notes).
 * Blank lines requested with `blank_rows` are appended after the real assets by
 * the export pipeline, so one form lists the site's assets and leaves extra lines
 * for unregistered items.
 * Takes the same filters as the assets report.
 */
import { Injectable } from '@nestjs/common';
import { ExportOptions } from '../../../core/entities/export.entity';
import { ExportProvider } from '../../../core/ports/export-provider.port';
import { AssetsExportProvider } from './assets-export.provider';
import { isAssetSortKey } from '../export-sort';

/** Upper bound for blank lines so a typo cannot generate a huge file. */
export const MAX_BLANK_ROWS = 500;

@Injectable()
export class InventoryFormExportProvider implements ExportProvider {
  readonly resource = 'inventory-form';

  constructor(private readonly assets: AssetsExportProvider) {}

  async getData(tenantId: string, options?: ExportOptions): Promise<{ rows: unknown[]; total: number }> {
    const filters = (options?.filters ?? {}) as Record<string, unknown>;
    // Field walks go room by room, so default to location order.
    const sortBy = isAssetSortKey(filters.sort_by) ? filters.sort_by : 'location';
    const { rows } = await this.assets.getData(tenantId, { ...options, filters: { ...filters, sort_by: sortBy } });
    const form = (rows as Array<Record<string, unknown>>).map((a, i) => ({
      row_no: i + 1,
      base_asset_code: a.base_asset_code ?? '',
      name: a.name ?? '',
      category_name: a.category_name ?? '',
      location_name: a.location_name ?? '',
      employee_name: a.employee_name ?? '',
      expected_location_name: a.location_name ?? '',
      expected_employee_name: a.employee_name ?? '',
      expected_quantity: a.quantity ?? '',
      expected_status_name: a.status_name ?? '',
      actual_quantity: '',
      actual_location_name: '',
      actual_employee_name: '',
      actual_status_name: '',
      actual_status: '',
      checked: '',
      notes: '',
    }));
    return { rows: form, total: form.length };
  }
}
