/**
 * Unit tests — employee custody bands in the export pipeline.
 *
 * The custody report groups by employee (flat bands), keeps an employee with no
 * assets as a zero-count band, totals quantity and purchase value on the band,
 * and prints assets without a custodian last under their own label.
 */
import 'reflect-metadata';
import { ExportPipelineService } from '../src/application/export/export-pipeline.service';
import { ExportDataAdapter } from '../src/application/export/adapters/export-data.adapter';
import { ExportOptions } from '../src/core/entities/export.entity';
import { EMPTY_GROUP_KEY, GroupRow, isGroupRow } from '../src/core/constants/report-groups';

type Row = Record<string, unknown>;

function build(rows: Row[]) {
  const provider = { resource: 'employee-custody', getData: async () => ({ rows, total: rows.length }) };
  const service = new ExportPipelineService(
    { publish: () => undefined } as never,
    {} as never,
    new ExportDataAdapter(),
    {} as never,
  );
  const options: ExportOptions = {
    includeHeaders: true,
    filters: { group_by: 'employee' },
    emptyGroupLabel: 'أصول بدون عهدة',
    columns: [
      { key: 'name', order: 0 },
      { key: 'employee_name', order: 1 },
      { key: 'quantity', order: 2 },
      { key: 'purchase_price', order: 3 },
    ],
  };
  return {
    options,
    run: () => service.buildRows({ tenant: 't1', resource: 'employee-custody', format: 'csv', provider, options }),
  };
}

const emptyEmployee = (name: string): Row => ({
  name: '', employee_name: name, quantity: '', purchase_price: '', [EMPTY_GROUP_KEY]: true,
});

describe('export pipeline — employee custody report', () => {
  it('draws one flat band per employee with quantity and value totals', async () => {
    const { options, run } = build([
      { name: 'laptop', employee_name: 'Ali', quantity: 1, purchase_price: 1000 },
      { name: 'phone', employee_name: 'Sara', quantity: 1, purchase_price: 500 },
      { name: 'monitor', employee_name: 'Ali', quantity: 2, purchase_price: 250 },
    ]);
    const { rows } = await run();
    const shape = rows.map((row) => (isGroupRow(row)
      ? `[${row.__group}](${row.__count})`
      : String(row.name)));
    expect(shape).toEqual([
      '[Ali](2)', 'laptop', 'monitor',
      '[Sara](1)', 'phone',
    ]);
    const ali = rows.find((row) => isGroupRow(row) && row.__group === 'Ali') as GroupRow | undefined;
    expect(ali?.__sums).toEqual({ quantity: 3, purchase_price: 1250 });
    // The band carries the employee's name, so the column is dropped from the table.
    expect(options.columns?.some((column) => column.key === 'employee_name')).toBe(false);
  });

  it('keeps an employee with no assets as a zero-count band without a phantom line', async () => {
    const { run } = build([
      { name: 'laptop', employee_name: 'Ali', quantity: 1, purchase_price: 1000 },
      emptyEmployee('Nora'),
    ]);
    const { rows } = await run();
    expect(rows.filter((row) => !isGroupRow(row)).map((row) => row.name)).toEqual(['laptop']);
    expect(rows.filter(isGroupRow).map((band) => [band.__group, band.__count])).toEqual([['Ali', 1], ['Nora', 0]]);
  });

  it('prints assets without a custodian last under the configured label', async () => {
    const { run } = build([
      { name: 'stray', employee_name: '', quantity: 1, purchase_price: 10 },
      { name: 'laptop', employee_name: 'Ali', quantity: 1, purchase_price: 1000 },
    ]);
    const { rows } = await run();
    expect(rows.filter(isGroupRow).map((band) => band.__group)).toEqual(['Ali', 'أصول بدون عهدة']);
    expect(rows[rows.length - 2]).toMatchObject({ __group: 'أصول بدون عهدة', __count: 1 });
  });

  it('handles a tenant with no data', async () => {
    const { rows } = await build([]).run();
    expect(rows).toEqual([]);
  });
});
