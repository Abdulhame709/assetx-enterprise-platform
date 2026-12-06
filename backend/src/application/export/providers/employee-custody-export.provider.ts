/**
 * EmployeeCustodyExportProvider — the employee custody report ("كشف عهدة الموظفين").
 * One row per asset currently held by an employee, plus the date the asset was
 * handed over (the latest approved `assignment` movement). Employees with no
 * assets get a stand-in row so the report still opens their band with a zero
 * count; the export pipeline removes the stand-in after the band is placed.
 * Assets without a custodian stay at the end under their own band.
 */
import { Inject, Injectable } from '@nestjs/common';
import { AssetSummary } from '../../../core/entities/asset.entity';
import { Employee } from '../../../core/entities/employee.entity';
import { ExportOptions } from '../../../core/entities/export.entity';
import { ExportProvider } from '../../../core/ports/export-provider.port';
import { DatabasePort } from '../../../core/ports/database.port';
import { EmployeePort } from '../../../core/ports/employee.port';
import { DATABASE_PORT, EMPLOYEE_PORT } from '../../../core/ports/tokens';
import { EMPTY_GROUP_KEY } from '../../../core/constants/report-groups';
import { isoDate } from '../export-lookups';
import { AssetsExportProvider } from './assets-export.provider';

interface CustodyDateRow {
  asset_id: string;
  custody_date: string | Date | null;
}

@Injectable()
export class EmployeeCustodyExportProvider implements ExportProvider {
  readonly resource = 'employee-custody';

  constructor(
    private readonly assets: AssetsExportProvider,
    @Inject(EMPLOYEE_PORT) private readonly employees: EmployeePort,
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
  ) {}

  async getData(tenantId: string, options?: ExportOptions): Promise<{ rows: unknown[]; total: number }> {
    const filters = (options?.filters ?? {}) as Record<string, unknown>;
    // Custody is always read employee by employee (the pipeline draws the bands).
    const { rows, total } = await this.assets.getData(tenantId, {
      ...options,
      filters: { ...filters, sort_by: 'employee' },
    });
    const list = (rows as AssetSummary[]).map((asset) => ({ ...asset, custody_date: '' }) as Record<string, unknown>);

    const ids = list.map((asset) => String(asset.id ?? '')).filter(Boolean);
    const dates = await this.custodyDates(tenantId, ids);
    const employees = await this.employeeList(tenantId);
    const byId = new Map(employees.map((employee) => [employee.id, employee]));
    for (const asset of list) {
      asset.custody_date = dates.get(String(asset.id)) ?? '';
      // Assets only carry the custodian's id; the custody columns need their file data.
      const employee = byId.get(String(asset.employee_id ?? ''));
      asset.employee_code = employee?.employee_code ?? '';
      asset.department = employee?.department ?? '';
      asset.job_title = employee?.job_title ?? '';
    }

    const extra = this.emptyEmployeeRows(list, employees, options);
    return { rows: [...list, ...extra], total };
  }

  /** Every employee of the tenant; the report still works when the list cannot be read. */
  private async employeeList(tenantId: string): Promise<Employee[]> {
    try {
      return await this.employees.list(tenantId);
    } catch {
      return [];
    }
  }

  /** Latest approved hand-over date per asset. */
  private async custodyDates(tenantId: string, assetIds: string[]): Promise<Map<string, string>> {
    if (assetIds.length === 0) return new Map();
    try {
      const { rows } = await this.db.queryAsTenant<CustodyDateRow>(
        tenantId,
        `SELECT asset_id, MAX(created_at) AS custody_date
           FROM asset_movements
          WHERE tenant_id = $1
            AND movement_type = 'assignment'
            AND status = 'approved'
            AND asset_id = ANY($2::uuid[])
          GROUP BY asset_id`,
        [tenantId, assetIds],
      );
      return new Map(rows.map((row) => [row.asset_id, isoDate(row.custody_date)]));
    } catch {
      // The report is still useful without the hand-over date.
      return new Map();
    }
  }

  /**
   * A stand-in row for every active employee who has no asset in the result. It
   * carries the report's own columns (empty) so the table keeps one shape, and an
   * enumerable marker so the band counts it as zero and the pipeline drops it.
   */
  private emptyEmployeeRows(
    list: Array<Record<string, unknown>>,
    allEmployees: Employee[],
    options?: ExportOptions,
  ): Array<Record<string, unknown>> {
    const filters = (options?.filters ?? {}) as Record<string, unknown>;
    // "Assets without a custodian" is a section of its own: no employee bands.
    if (filters.no_employee === true || filters.no_employee === 'true') return [];

    const present = new Set(list.map((row) => String(row.employee_id ?? '')));
    const template = list.find((row) => !row[EMPTY_GROUP_KEY]);
    const keys = template
      ? Object.keys(template)
      : (options?.columns ?? []).map((column) => column.key);

    const single = typeof filters.employee_id === 'string' ? filters.employee_id : null;
    const employees = single
      ? allEmployees.filter((employee) => employee.id === single)
      : allEmployees.filter((employee) => employee.is_active !== false);

    return employees
      .filter((employee) => !present.has(employee.id))
      .map((employee) => {
        const row = Object.fromEntries(keys.map((key) => [key, ''])) as Record<string, unknown>;
        row.employee_id = employee.id;
        row.employee_name = employee.name;
        row.employee_code = employee.employee_code ?? '';
        row.department = employee.department ?? '';
        row.job_title = employee.job_title ?? '';
        row.row_no = '';
        row.custody_date = '';
        // Enumerable so the export data adapter's spread keeps the marker; the
        // pipeline drops the row right after the band is placed.
        row[EMPTY_GROUP_KEY] = true;
        return row;
      });
  }
}
