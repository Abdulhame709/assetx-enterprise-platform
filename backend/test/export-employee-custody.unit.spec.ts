/**
 * Unit tests — employee custody report.
 *
 * The custody report groups by employee (flat bands) and totals quantity and
 * purchase value on each band. Only employees who actually hold assets are
 * printed: employees with no custody and assets without a custodian are left out.
 */
import 'reflect-metadata';
import { EmployeeCustodyExportProvider } from '../src/application/export/providers/employee-custody-export.provider';
import { ExportPipelineService } from '../src/application/export/export-pipeline.service';
import { ExportDataAdapter } from '../src/application/export/adapters/export-data.adapter';
import { ExportOptions } from '../src/core/entities/export.entity';
import { GroupRow, isGroupRow } from '../src/core/constants/report-groups';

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

const employee = {
  id: 'e1', tenant_id: 't1', name: 'Ali', department: 'IT', job_title: 'Engineer',
  employee_code: 'E-001', phone: null, email: null, is_active: true,
  created_at: new Date(0), updated_at: new Date(0),
};

function buildProvider(rows: Row[]) {
  const assets = { getData: async () => ({ rows, total: rows.length }) };
  const employees = { list: async () => [employee] };
  const db = {
    queryAsTenant: async () => ({ rows: [{ asset_id: 'a1', custody_date: '2026-01-05T09:30:00.000Z' }] }),
  };
  return new EmployeeCustodyExportProvider(assets as never, employees as never, db as never);
}

describe('employee custody report — data', () => {
  it('keeps only assets that have a custodian and fills the employee columns', async () => {
    const provider = buildProvider([
      { id: 'a1', name: 'laptop', employee_id: 'e1', quantity: 1, purchase_price: 1000 },
      { id: 'a2', name: 'stray', employee_id: null, quantity: 2, purchase_price: 50 },
    ]);
    const { rows, total } = await provider.getData('t1');
    expect(rows.map((row) => (row as Row).name)).toEqual(['laptop']);
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({
      employee_code: 'E-001',
      department: 'IT',
      job_title: 'Engineer',
      custody_date: '2026-01-05',
    });
  });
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

  it('handles a tenant with no data', async () => {
    const { rows } = await build([]).run();
    expect(rows).toEqual([]);
  });
});
