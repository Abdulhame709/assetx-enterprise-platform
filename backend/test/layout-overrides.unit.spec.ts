import { parseLayoutOverrides } from '../src/api/export/layout-overrides';

describe('parseLayoutOverrides', () => {
  it('reads a valid live layout', () => {
    expect(parseLayoutOverrides({
      font_size: '7',
      row_height: '30',
      widths: JSON.stringify({ name: 24, base_asset_code: 12.5 }),
    })).toEqual({
      fontSize: 7,
      rowHeight: 30,
      columnWidths: { name: 24, base_asset_code: 12.5 },
    });
  });

  it('ignores values outside the designer limits', () => {
    expect(parseLayoutOverrides({ font_size: '99', row_height: '5', widths: '{"name":999}' })).toEqual({});
    expect(parseLayoutOverrides({ font_size: '6', row_height: '65' })).toEqual({});
  });

  it('ignores malformed widths without failing the export', () => {
    expect(parseLayoutOverrides({ widths: 'not json' })).toEqual({});
    expect(parseLayoutOverrides({ widths: '[1,2]' })).toEqual({});
    expect(parseLayoutOverrides({ widths: '{"bad key":20,"ok":20}' })).toEqual({ columnWidths: { ok: 20 } });
  });

  it('keeps an empty request empty', () => {
    expect(parseLayoutOverrides({})).toEqual({});
  });
});
