/**
 * AssetIntegrityService — read-only report over two kinds of "broken" assets:
 *
 *  1. Deactivated rows (is_active = false). The reason is derived from the
 *     audit trail: an explicit ASSET_DELETED event ("deleted"), or no event at
 *     all ("disabled_without_audit") — legacy rows deactivated by a migration.
 *  2. Active rows whose core register fields are missing (purchase price,
 *     purchase date, serial number, barcode). These are the fields the field
 *     inventory team needs, so they are reported as one row per asset with the
 *     exact missing fields.
 *
 * Tenant-scoped and paginated. No writes.
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../core/ports/database.port';
import { DATABASE_PORT } from '../core/ports/tokens';

export type MissingField = 'purchase_price' | 'purchase_date' | 'serial_number' | 'barcode';

export interface IntegrityItem {
  id: string;
  name: string;
  base_asset_code: string | null;
  full_asset_code: string | null;
  quantity: number | null;
  purchase_price: string | null;
  purchase_date: string | null;
  serial_number: string | null;
  barcode: string | null;
  category_name: string | null;
  location_name: string | null;
  status_name: string | null;
  updated_at: string | null;
  missing_fields: MissingField[];
  /** inactive rows only */
  reason?: 'deleted' | 'disabled_without_audit';
  last_action?: string | null;
  last_action_at?: string | null;
}

export interface IntegrityCounts {
  inactive_total: number;
  deleted_total: number;
  disabled_without_audit: number;
  missing_price: number;
  missing_date: number;
  missing_serial: number;
  missing_barcode: number;
  missing_any: number;
}

export interface IntegrityReport {
  counts: IntegrityCounts;
  inactive: { total: number; page: number; limit: number; items: IntegrityItem[] };
  missing: { total: number; page: number; limit: number; items: IntegrityItem[]; field: MissingField | null };
}

type Row = {
  id: string;
  name: string;
  base_asset_code: string | null;
  full_asset_code: string | null;
  quantity: string | number | null;
  purchase_price: string | null;
  purchase_date: string | Date | null;
  serial_number: string | null;
  barcode: string | null;
  category_name: string | null;
  location_name: string | null;
  status_name: string | null;
  updated_at: string | Date | null;
  last_action?: string | null;
  last_action_at?: string | Date | null;
  was_deleted?: boolean;
};

const MISSING_EXPR: Record<MissingField, string> = {
  purchase_price: "(a.purchase_price IS NULL OR a.purchase_price = 0)",
  purchase_date: '(a.purchase_date IS NULL)',
  serial_number: "(a.serial_number IS NULL OR btrim(a.serial_number) = '')",
  barcode: "(a.barcode IS NULL OR btrim(a.barcode) = '')",
};

const MISSING_ANY = `(${Object.values(MISSING_EXPR).map((expr) => expr).join(' OR ')})`;

function toIso(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

@Injectable()
export class AssetIntegrityService {
  constructor(@Inject(DATABASE_PORT) private readonly db: DatabasePort) {}

  private missingOf(row: Row): MissingField[] {
    const result: MissingField[] = [];
    if (row.purchase_price == null || Number(row.purchase_price) === 0) result.push('purchase_price');
    if (row.purchase_date == null) result.push('purchase_date');
    if (row.serial_number == null || String(row.serial_number).trim() === '') result.push('serial_number');
    if (row.barcode == null || String(row.barcode).trim() === '') result.push('barcode');
    return result;
  }

  private mapRow(row: Row): IntegrityItem {
    return {
      id: row.id,
      name: row.name,
      base_asset_code: row.base_asset_code,
      full_asset_code: row.full_asset_code,
      quantity: row.quantity != null ? Number(row.quantity) : null,
      purchase_price: row.purchase_price,
      purchase_date: toIso(row.purchase_date),
      serial_number: row.serial_number,
      barcode: row.barcode,
      category_name: row.category_name,
      location_name: row.location_name,
      status_name: row.status_name,
      updated_at: toIso(row.updated_at),
      missing_fields: this.missingOf(row),
    };
  }

  async report(
    tenantId: string,
    options: { inactivePage?: number; missingPage?: number; limit?: number; field?: MissingField | null },
  ): Promise<IntegrityReport> {
    const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 200);
    const inactivePage = Math.max(Number(options.inactivePage) || 1, 1);
    const missingPage = Math.max(Number(options.missingPage) || 1, 1);
    const field: MissingField | null = options.field && options.field in MISSING_EXPR ? options.field : null;
    await this.db.setTenant(tenantId);

    const countSql = `
      SELECT
        count(*) FILTER (WHERE a.is_active = false) AS inactive_total,
        count(*) FILTER (WHERE a.is_active = false AND EXISTS (
          SELECT 1 FROM audit_events ae
          WHERE ae.tenant_id = a.tenant_id AND ae.table_name = 'asset'
            AND ae.record_id = a.id::text AND ae.action_type = 'ASSET_DELETED'
        )) AS deleted_total,
        count(*) FILTER (WHERE a.is_active = true AND ${MISSING_EXPR.purchase_price}) AS missing_price,
        count(*) FILTER (WHERE a.is_active = true AND ${MISSING_EXPR.purchase_date}) AS missing_date,
        count(*) FILTER (WHERE a.is_active = true AND ${MISSING_EXPR.serial_number}) AS missing_serial,
        count(*) FILTER (WHERE a.is_active = true AND ${MISSING_EXPR.barcode}) AS missing_barcode,
        count(*) FILTER (WHERE a.is_active = true AND ${MISSING_ANY}) AS missing_any
      FROM assets a
      WHERE a.tenant_id = $1
    `;

    const baseSelect = `
      SELECT a.id, a.name, a.base_asset_code, a.full_asset_code, a.quantity,
             a.purchase_price, a.purchase_date, a.serial_number, a.barcode,
             a.updated_at,
             c.name AS category_name,
             l.name AS location_name,
             s.name AS status_name
      FROM assets a
      LEFT JOIN asset_categories c ON c.id = a.category_id
      LEFT JOIN locations l ON l.id = a.location_id
      LEFT JOIN statuses s ON s.id = a.status_id
    `;

    const missingWhere = field ? `AND ${MISSING_EXPR[field]}` : `AND ${MISSING_ANY}`;

    const [countsRes, inactiveRes, inactiveTotalRes, missingRes, missingTotalRes] = await Promise.all([
      this.db.query<Record<string, string>>(countSql, [tenantId]),
      this.db.query<Row>(`
        SELECT a.id, a.name, a.base_asset_code, a.full_asset_code, a.quantity,
               a.purchase_price, a.purchase_date, a.serial_number, a.barcode,
               a.updated_at,
               c.name AS category_name,
               l.name AS location_name,
               s.name AS status_name,
               last.action_type AS last_action,
               last.created_at AS last_action_at,
               (del.action_type IS NOT NULL) AS was_deleted
        FROM assets a
        LEFT JOIN asset_categories c ON c.id = a.category_id
        LEFT JOIN locations l ON l.id = a.location_id
        LEFT JOIN statuses s ON s.id = a.status_id
        LEFT JOIN LATERAL (
          SELECT ae.action_type, ae.created_at
          FROM audit_events ae
          WHERE ae.tenant_id = a.tenant_id AND ae.table_name = 'asset'
            AND ae.record_id = a.id::text
          ORDER BY ae.created_at DESC
          LIMIT 1
        ) last ON true
        LEFT JOIN LATERAL (
          SELECT ae.action_type
          FROM audit_events ae
          WHERE ae.tenant_id = a.tenant_id AND ae.table_name = 'asset'
            AND ae.record_id = a.id::text AND ae.action_type = 'ASSET_DELETED'
          ORDER BY ae.created_at DESC
          LIMIT 1
        ) del ON true
        WHERE a.tenant_id = $1 AND a.is_active = false
        ORDER BY a.updated_at DESC NULLS LAST
        LIMIT $2 OFFSET $3
      `, [tenantId, limit, (inactivePage - 1) * limit]),
      this.db.query<{ total: string }>(
        `SELECT count(*)::text AS total FROM assets a WHERE a.tenant_id = $1 AND a.is_active = false`,
        [tenantId],
      ),
      this.db.query<Row>(`
        ${baseSelect}
        WHERE a.tenant_id = $1 AND a.is_active = true ${missingWhere}
        ORDER BY a.updated_at DESC NULLS LAST
        LIMIT $2 OFFSET $3
      `, [tenantId, limit, (missingPage - 1) * limit]),
      this.db.query<{ total: string }>(
        `SELECT count(*)::text AS total FROM assets a WHERE a.tenant_id = $1 AND a.is_active = true ${missingWhere}`,
        [tenantId],
      ),
    ]);

    const counts = countsRes.rows[0] ?? {};
    const inactiveItems = inactiveRes.rows.map((row) => {
      const item = this.mapRow(row);
      return {
        ...item,
        reason: row.was_deleted ? 'deleted' as const : 'disabled_without_audit' as const,
        last_action: row.last_action ?? null,
        last_action_at: toIso(row.last_action_at),
      };
    });

    const inactiveTotal = Number(inactiveTotalRes.rows[0]?.total ?? 0);
    const deletedTotal = Number(counts.deleted_total ?? 0);

    return {
      counts: {
        inactive_total: Number(counts.inactive_total ?? 0),
        deleted_total: deletedTotal,
        disabled_without_audit: Math.max(0, Number(counts.inactive_total ?? 0) - deletedTotal),
        missing_price: Number(counts.missing_price ?? 0),
        missing_date: Number(counts.missing_date ?? 0),
        missing_serial: Number(counts.missing_serial ?? 0),
        missing_barcode: Number(counts.missing_barcode ?? 0),
        missing_any: Number(counts.missing_any ?? 0),
      },
      inactive: {
        total: inactiveTotal,
        page: inactivePage,
        limit,
        items: inactiveItems,
      },
      missing: {
        total: Number(missingTotalRes.rows[0]?.total ?? 0),
        page: missingPage,
        limit,
        items: missingRes.rows.map((row) => this.mapRow(row)),
        field,
      },
    };
  }
}
