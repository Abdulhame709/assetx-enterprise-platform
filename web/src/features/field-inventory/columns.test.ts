import { describe, expect, it } from 'vitest';
import {
  INVENTORY_FORM_COLUMNS, INVENTORY_FORM_DEFAULT_HIDDEN, visibleColumns,
} from './columns';

describe('field inventory printed columns', () => {
  it('prints the same eleven columns as the current inventory form by default', () => {
    const keys = visibleColumns([...INVENTORY_FORM_DEFAULT_HIDDEN]).map((column) => column.key);
    expect(keys).toEqual([
      'row_no', 'base_asset_code', 'name', 'expected_location_name', 'expected_status_name',
      'expected_quantity', 'actual_location_name', 'actual_status_name', 'actual_quantity',
      'checked', 'notes',
    ]);
  });

  it('keeps catalog order and renumbers when a column is toggled back on', () => {
    const keys = INVENTORY_FORM_COLUMNS.map((column) => column.key);
    const visible = visibleColumns(['notes']);
    expect(visible.map((column) => column.key)).toEqual(keys.filter((key) => key !== 'notes'));
    expect(visible.map((column) => column.order)).toEqual(Array.from({ length: keys.length - 1 }, (_, index) => index));
  });
});
