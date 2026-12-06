/**
 * Shared shape of the on-screen report preview. The Reports page and the field
 * inventory plan both show the same table the PDF/Excel file prints, so the
 * rows, location bands and column labels are built in one place.
 */
import { ExportColumn, ExportResource } from '../../core/entities/export.entity';
import { isGroupRow } from '../../core/constants/report-groups';
import { RESOURCE_TITLES, ReportLang, columnLabel } from '../../core/constants/export-labels';

export const PREVIEW_ROWS = 200;

export interface PreviewResponseInput {
  resource: ExportResource;
  lang: ReportLang;
  title?: string;
  organizationName?: string;
  filtersText?: string;
  orientation?: string;
  signatures?: boolean;
  userName?: string;
  generatedAt?: string;
  /** saved print layout of a field inventory plan */
  fontSize?: number;
  rowHeight?: number;
  columnWidths?: Record<string, number>;
  /** label of each signature slot (organization settings, per report) */
  signatureLabels?: string[];
  rows: Record<string, unknown>[];
  total: number;
  columns?: ExportColumn[];
}

export function previewResponse(input: PreviewResponseInput) {
  const { resource, lang, rows, total, columns } = input;
  const firstDetail = rows.find((row) => !isGroupRow(row));
  const shown: ExportColumn[] = columns && columns.length > 0
    ? [...columns].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    : Object.keys(firstDetail ?? {}).map((key) => ({ key }));
  const keys = shown.map((column) => column.key);
  const detailShown = rows.filter((row) => !isGroupRow(row)).length;
  // The preview mirrors the printed sheet, so resolve "auto" the same way PDF/Excel do.
  const orientation = input.orientation === 'landscape' || input.orientation === 'portrait'
    ? input.orientation
    : shown.length > 7 ? 'landscape' : 'portrait';
  return {
    resource,
    title: input.title ?? RESOURCE_TITLES[resource]?.[lang] ?? resource,
    organizationName: input.organizationName ?? '',
    filtersText: input.filtersText ?? '',
    orientation,
    signatures: input.signatures === true,
    userName: input.userName ?? '',
    generatedAt: input.generatedAt ?? '',
    ...(input.fontSize ? { fontSize: input.fontSize } : {}),
    ...(input.rowHeight ? { rowHeight: input.rowHeight } : {}),
    ...(input.columnWidths && Object.keys(input.columnWidths).length > 0 ? { columnWidths: input.columnWidths } : {}),
    ...(input.signatureLabels && input.signatureLabels.length > 0 ? { signatureLabels: input.signatureLabels } : {}),
    columns: shown.map((column) => ({ key: column.key, label: columnLabel(column.key, column.label, lang) })),
    // Location bands travel as { __group, __level, __count } so the screen can draw them like the file does.
    rows: rows.map((row) => (isGroupRow(row)
      ? {
        __group: row.__group,
        __level: row.__level,
        __count: row.__count,
        ...(row.__sums ? { __sums: row.__sums } : {}),
      }
      : {
        ...Object.fromEntries(keys.map((key) => [key, row[key] ?? ''])),
        ...((row as Record<string, unknown>).__blank === true ? { __blank: true } : {}),
      })),
    total,
    truncated: total > detailShown,
  };
}
