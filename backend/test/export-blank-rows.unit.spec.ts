/**
 * Unit tests — field inventory plan writing lines in the export pipeline.
 *
 * Blank rows are added after every selected location, numbering restarts per
 * location, and a selected location with no assets still prints its lines.
 */
import 'reflect-metadata';
import { ExportPipelineService } from '../src/application/export/export-pipeline.service';
import { ExportDataAdapter } from '../src/application/export/adapters/export-data.adapter';
import { ExportOptions } from '../src/core/entities/export.entity';
import { isGroupRow } from '../src/core/constants/report-groups';

type Row = Record<string, unknown>;

function pipeline(rows: Row[]) {
  const provider = {
    resource: 'inventory-form',
    getData: async () => ({ rows, total: rows.length }),
  };
  const service = new ExportPipelineService(
    { publish: () => undefined } as never,
    {} as never,
    new ExportDataAdapter(),
    {} as never,
  );
  const options: ExportOptions = {
    includeHeaders: true,
    filters: { group_by: 'location' },
    columns: [
      { key: 'row_no', order: 0 },
      { key: 'name', order: 1 },
      { key: 'location_name', order: 2 },
    ],
    renumberByLocation: true,
  };
  return {
    options,
    async build() {
      const result = await service.buildRows({
        tenant: 't1',
        resource: 'inventory-form',
        format: 'csv',
        provider,
        options,
      });
      return result;
    },
  };
}

const details = (rows: Row[]) => rows.filter((row) => !isGroupRow(row));

describe('export pipeline — per-location writing lines', () => {
  it('adds the blank lines after a location and restarts numbering for the next one', async () => {
    const { options, build } = pipeline([
      { name: 'a1', location_name: 'A' },
      { name: 'b1', location_name: 'B' },
      { name: 'b2', location_name: 'B' },
    ]);
    options.blankRowsByLocation = { A: 2 };

    const { rows } = await build();
    const lines = details(rows);
    expect(lines.map((row) => [row.location_name, row.row_no, row.name])).toEqual([
      ['A', 1, 'a1'],
      ['A', 2, ''],
      ['A', 3, ''],
      ['B', 1, 'b1'],
      ['B', 2, 'b2'],
    ]);
    expect(lines.filter((row) => row.__blank === true)).toHaveLength(2);
  });

  it('keeps the band counts to real assets only', async () => {
    const { options, build } = pipeline([{ name: 'a1', location_name: 'A' }]);
    options.blankRowsByLocation = { A: 3 };

    const { rows } = await build();
    const bands = rows.filter(isGroupRow) as Row[];
    expect(bands).toEqual([{ __group: 'A', __level: 0, __count: 1 }]);
  });

  it('still prints the band and lines for a selected location with no assets', async () => {
    const { options, build } = pipeline([{ name: 'a1', location_name: 'A' }]);
    options.blankRowsByLocation = { A: 0, B: 2 };

    const { rows } = await build();
    const bands = rows.filter(isGroupRow) as Row[];
    expect(bands).toEqual([
      { __group: 'A', __level: 0, __count: 1 },
      { __group: 'B', __level: 0, __count: 0 },
    ]);
    const bLines = details(rows).filter((row) => row.location_name === 'B');
    expect(bLines.map((row) => row.row_no)).toEqual([1, 2]);
    expect(bLines.every((row) => row.__blank === true)).toBe(true);
  });

  it('prints the bands of an entirely empty plan', async () => {
    const { options, build } = pipeline([]);
    options.blankRowsByLocation = { A: 1, 'A / Sub': 3 };

    const { rows } = await build();
    expect(rows.filter(isGroupRow).map((row) => (row as Row).__count)).toEqual([0, 0]);
    expect(details(rows)).toHaveLength(4);
  });

  it('does not duplicate the lines when the location has assets', async () => {
    const { options, build } = pipeline([{ name: 'a1', location_name: 'A' }]);
    options.blankRowsByLocation = { A: 2 };

    const { rows } = await build();
    expect(details(rows)).toHaveLength(3);
    expect(details(rows).filter((row) => row.__blank === true)).toHaveLength(2);
  });
});
