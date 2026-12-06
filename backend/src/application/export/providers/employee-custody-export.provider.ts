/**
 * EmployeeCustodyExportProvider — the employee custody report ("كشف عهدة الموظفين").
 * One row per asset currently held by an employee, plus the date the asset was
 * handed over (the latest approved `assignment` movement). Only employees who
 * actually hold assets appear in the report; employees with no custody and
 * assets without a custodian are left out.
 */
import { Inject, Injectable } from '@nestjs/common';
import { AssetSummary } from '../../../core/entities/asset.entity';
import { Employee } from '../../../core/entities/employee.entity';
import { ExportOptions } from '../../../core/entities/export.entity';
import { ExportProvider } from '../../../core/ports/export-provider.port';
import { DatabasePort } from '../../../core/ports/database.port';
import { EmployeePort } from '../../../core/ports/employee.port';
import { DATABASE_PORT, EMPLOYEE_PORT } from '../../../core/ports/tokens';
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
    const { rows } = await this.assets.getData(tenantId, {
      ...options,
      filters: { ...filters, sort_by: 'employee' },
    });
    const assets = (rows as AssetSummary[]).map((asset) => ({ ...asset, custody_date: '' }) as Record<string, unknown>);
    // The report is about custody only: an asset with no custodian is not printed.
    const list = assets.filter((asset) => String(asset.employee_id ?? '') !== '');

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

    return { rows: list, total: list.length };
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
}
