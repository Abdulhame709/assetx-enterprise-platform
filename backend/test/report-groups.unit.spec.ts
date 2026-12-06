/**
 * Unit tests — location grouping for printed reports (main → sub → assets).
 */
import { bandText, detailRows, insertFlatBands, insertLocationBands, isBlankRow, isEmptyGroupRow, isGroupRow, sortByFlatKey, sortByLocation, EMPTY_GROUP_KEY } from '../src/core/constants/report-groups';

type Row = Record<string, unknown>;
const asset = (name: string, location_name: string): Row => ({ name, location_name });

describe('report location groups', () => {
  const rows: Row[] = [
    asset('d', 'B Main'),
    asset('c', ''),
    asset('b', 'A Main / Sub 2'),
    asset('a', 'A Main'),
    asset('e', 'A Main / Sub 10'),
    asset('f', 'A Main / Sub 2'),
  ];

  it('puts a parent before its children and assets without a location last', () => {
    expect(sortByLocation(rows).map((r) => r.name)).toEqual(['a', 'b', 'f', 'e', 'd', 'c']);
  });

  it('keeps the incoming order inside one location (stable)', () => {
    const sorted = sortByLocation([asset('z', 'X'), asset('a', 'X'), asset('m', 'X')]);
    expect(sorted.map((r) => r.name)).toEqual(['z', 'a', 'm']);
  });

  it('inserts a band per location level with the asset count under it', () => {
    const out = insertLocationBands(sortByLocation(rows));
    const shape = out.map((r) => (isGroupRow(r) ? `[${r.__level}:${r.__group}:${r.__count}]` : String(r.name)));
    expect(shape).toEqual([
      '[0:A Main:4]', 'a', '[1:Sub 2:2]', 'b', 'f', '[1:Sub 10:1]', 'e',
      '[0:B Main:1]', 'd',
      '[0::1]', 'c',
    ]);
  });

  it('detailRows drops the bands', () => {
    expect(detailRows(insertLocationBands(sortByLocation(rows)))).toHaveLength(rows.length);
  });

  it('bandText indents by level and shows a dash for no location', () => {
    expect(bandText({ __group: 'Main', __level: 0, __count: 3 })).toBe('Main (3)');
    expect(bandText({ __group: 'Sub', __level: 1, __count: 2 })).toBe('  Sub (2)');
    expect(bandText({ __group: '', __level: 0, __count: 1 })).toBe('- (1)');
  });

  it('does not count blank writing lines as assets in a band', () => {
    const withBlank: Row[] = [
      { name: 'a', location_name: 'A Main' },
      { name: '', location_name: 'A Main', __blank: true },
    ];
    expect(isBlankRow(withBlank[1])).toBe(true);
    const out = insertLocationBands(sortByLocation(withBlank));
    expect(out.find(isGroupRow)).toMatchObject({ __group: 'A Main', __count: 1 });
  });

  it('handles an empty list', () => {
    expect(insertLocationBands([])).toEqual([]);
    expect(sortByLocation([])).toEqual([]);
  });
});

describe('report employee groups (custody)', () => {
  const asset = (name: string, employee_name: string, quantity = 1, purchase_price = 100): Row =>
    ({ name, employee_name, quantity, purchase_price });

  it('orders employees by name and puts assets without a custodian last', () => {
    const rows = [asset('d', ''), asset('c', 'Sara'), asset('a', 'Ali'), asset('b', '')];
    expect(sortByFlatKey(rows, 'employee_name').map((r) => r.name)).toEqual(['a', 'c', 'd', 'b']);
  });

  it('does not split an employee name on the location separator', () => {
    const out = insertFlatBands(sortByFlatKey([asset('a', 'Ali / Sales'), asset('b', 'Ali / Sales')], 'employee_name'), 'employee_name');
    const bands = out.filter(isGroupRow);
    expect(bands).toHaveLength(1);
    expect(bands[0]).toMatchObject({ __group: 'Ali / Sales', __level: 0, __count: 2 });
  });

  it('opens a band with count 0 for an employee who has no assets', () => {
    const empty: Row = { name: '', employee_name: 'Nora', quantity: '', purchase_price: '' };
    Object.defineProperty(empty, EMPTY_GROUP_KEY, { value: true, enumerable: false });
    const out = insertFlatBands([asset('a', 'Ali'), empty], 'employee_name');
    expect(isEmptyGroupRow(empty)).toBe(true);
    expect(out.filter(isGroupRow).map((band) => [band.__group, band.__count])).toEqual([['Ali', 1], ['Nora', 0]]);
  });

  it('totals the additive columns on the employee band', () => {
    const out = insertFlatBands([asset('a', 'Ali', 2, 10), asset('b', 'Ali', 3, 20.5)], 'employee_name', { sums: ['quantity', 'purchase_price'] });
    expect(out.find(isGroupRow)?.__sums).toEqual({ quantity: 5, purchase_price: 30.5 });
  });

  it('prints the totals in the band text', () => {
    expect(bandText({ __group: 'Ali', __level: 0, __count: 2, __sums: { quantity: 5, purchase_price: 30.5 } }, 'en'))
      .toBe('Ali (2)  —  Qty: 5   Purchase Price: 30.50');
  });

  it('handles an empty list', () => {
    expect(insertFlatBands([], 'employee_name')).toEqual([]);
    expect(sortByFlatKey([], 'employee_name')).toEqual([]);
  });
});
