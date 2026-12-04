
'use client';

import { intlLocale } from '@/lib/format';
import { Activity, Archive, ArrowDown, ArrowLeftRight, ArrowUp, BrainCircuit, Check, CircleCheckBig, ClipboardCheck, ClipboardList, Columns3, Copy, Download, Eye, FileQuestion, FileSearch, FolderOpen, Hourglass, LayoutDashboard, Layers3, ListFilter, MapPin, PackageCheck, PanelLeftClose, PanelLeftOpen, Plus, Printer, RefreshCw, RotateCcw, Save, ShieldCheck, Table2, Tags, Trash2, TriangleAlert, Users, Wrench, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { AsyncBoundary } from '@/components/ui/AsyncBoundary';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { KpiCard } from '@/components/ui/KpiCard';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { TabItem, Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/cn';
import { useAnalytics } from '@/features/assets/use-assets';
import { AnyReportResource, AssetSortKey, DATA_QUALITY_RESOURCES, DataQualityResource, DataQualitySummary, downloadReportExport, generateReportAiSummary, getDataQualitySummary, getReportPreview, isDataQualityResource, isBandRow, printReportExport, ReportAggregation, ReportAiSummary, ReportCenterResource, ReportColumn, ReportDefinition, ReportFilters, ReportFormat, ReportGroup, ReportOrientation, ReportPreview, ReportProfileId, ReportSort } from '@/features/reports/api';
import {
  getReportDesigner, MAX_ROW_HEIGHT_POINTS, MAX_FONT_SIZE, MIN_FONT_SIZE, MIN_ROW_HEIGHT_POINTS,
  ReportDesigner, rowHeightPoints, updateReportDesigner,
} from '@/features/settings/api';
import { getCategories, getLocationsTree } from '@/features/assets/components/reference-selects';
import { getEmployees, getStatuses } from '@/features/reference/api';
import { SearchableSelect, SelectOption } from '@/components/ui/SearchableSelect';
import { createReportTemplate, deleteReportTemplate, listReportTemplates, ReportTemplateRecord } from '@/features/reports/templates-api';
import { Field, Input, Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/Switch';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { PERMISSIONS, PermissionKey } from '@/lib/auth/permissions';
import { useCan, useSession } from '@/lib/auth/session-context';
import type { AnalyticsBucket, LifecycleDistributionBucket } from '@/features/assets/types';
import { humanError } from '@/lib/api/errors';
import { useI18n } from '@/lib/i18n';

const REPORT_RESOURCES: Array<{ resource: AnyReportResource; permission: PermissionKey; labelKey: string; descriptionKey: string }> = [
  { resource: 'assets', permission: PERMISSIONS.EXPORT_ASSETS, labelKey: 'module.reportsResourceAssets', descriptionKey: 'module.reportsResourceAssetsDesc' },
  { resource: 'movements', permission: PERMISSIONS.EXPORT_MOVEMENTS, labelKey: 'module.reportsResourceMovements', descriptionKey: 'module.reportsResourceMovementsDesc' },
  { resource: 'inventory', permission: PERMISSIONS.EXPORT_INVENTORY, labelKey: 'module.reportsResourceInventory', descriptionKey: 'module.reportsResourceInventoryDesc' },
  { resource: 'audit', permission: PERMISSIONS.EXPORT_AUDIT, labelKey: 'module.reportsResourceAudit', descriptionKey: 'module.reportsResourceAuditDesc' },
  { resource: 'dashboard', permission: PERMISSIONS.EXPORT_DASHBOARD, labelKey: 'module.reportsResourceDashboard', descriptionKey: 'module.reportsResourceDashboardDesc' },
  { resource: 'asset-locations', permission: PERMISSIONS.EXPORT_ASSETS, labelKey: 'rc.type.asset-locations', descriptionKey: 'rc.type.asset-locationsDesc' },
  { resource: 'asset-types', permission: PERMISSIONS.EXPORT_ASSETS, labelKey: 'rc.type.asset-types', descriptionKey: 'rc.type.asset-typesDesc' },
  { resource: 'duplicates', permission: PERMISSIONS.EXPORT_ASSETS, labelKey: 'rc.type.duplicates', descriptionKey: 'rc.type.duplicatesDesc' },
  { resource: 'inventory-form', permission: PERMISSIONS.EXPORT_ASSETS, labelKey: 'rc.type.inventory-form', descriptionKey: 'rc.type.inventory-formDesc' },
  ...DATA_QUALITY_RESOURCES.map((resource) => ({
    resource,
    permission: PERMISSIONS.EXPORT_ASSETS,
    labelKey: `rc.type.${resource}`,
    descriptionKey: `rc.type.${resource}Desc`,
  })),
];

/** Reports with their own column list, profiles, sorting, grouping and saved templates. */
const DESIGNER_RESOURCES: AnyReportResource[] = ['assets', 'movements', 'inventory', 'audit', 'dashboard', 'inventory-form'];

/** Reports that can be viewed on screen before printing (the server previews these). */
const PREVIEW_RESOURCES: ReportCenterResource[] = ['assets', 'asset-locations', 'asset-types', 'duplicates', 'inventory-form', ...DATA_QUALITY_RESOURCES];

/** The five working modes of the report workspace. */
type WorkspaceTab = 'overview' | 'filters' | 'preview' | 'layout' | 'export';

/** Icon shown next to each report in the workspace list. */
const REPORT_ICONS: Record<AnyReportResource, LucideIcon> = {
  assets: Table2,
  movements: ArrowLeftRight,
  inventory: ClipboardCheck,
  audit: ShieldCheck,
  dashboard: LayoutDashboard,
  'asset-locations': MapPin,
  'asset-types': Tags,
  duplicates: Copy,
  'inventory-form': ClipboardList,
  'dq-duplicate-ids': Copy,
  'dq-missing-fields': FileQuestion,
  'dq-naming': Tags,
  'dq-anomalies': TriangleAlert,
  'dq-stale': Hourglass,
  'dq-movements': ArrowLeftRight,
};

/** Sidebar groups; a report appears only once, in its first matching group. */
const REPORT_GROUPS: Array<{ key: string; labelKey: string; resources: AnyReportResource[] }> = [
  { key: 'ops', labelKey: 'module.reportsGroupOps', resources: ['assets', 'movements', 'inventory', 'audit', 'dashboard'] },
  { key: 'assets', labelKey: 'module.reportsGroupAssets', resources: ['asset-locations', 'asset-types', 'duplicates', 'inventory-form'] },
  { key: 'quality', labelKey: 'module.reportsGroupQuality', resources: [...DATA_QUALITY_RESOURCES] },
];

type FilterKey = 'location' | 'range' | 'scope' | 'category' | 'status' | 'employee' | 'search' | 'sort' | 'blank' | 'group' | 'days';

/** Which filters each report understands (mirrors the server's allow-list). */
const RESOURCE_FILTERS: Partial<Record<AnyReportResource, FilterKey[]>> = {
  assets: ['location', 'range', 'category', 'status', 'employee', 'search', 'blank', 'group'],
  'inventory-form': ['location', 'range', 'category', 'status', 'employee', 'search', 'sort', 'blank', 'group'],
  'asset-locations': ['location', 'scope'],
  'asset-types': ['location', 'status'],
  duplicates: ['category'],
  'dq-stale': ['days'],
  'dq-movements': ['days'],
};
const NO_FILTERS: FilterKey[] = [];
/** Default look-back periods of the two period-based checks (mirrors the server). */
const DEFAULT_DAYS: Partial<Record<DataQualityResource, number>> = { 'dq-stale': 365, 'dq-movements': 90 };
const MAX_DAYS = 3650;
const NO_COLUMNS: ReportColumnOption[] = [];
const SORT_KEYS: AssetSortKey[] = ['location', 'category', 'name', 'status', 'employee', 'code', 'price'];
const NO_EMPLOYEE = 'none';
const MAX_BLANK_ROWS = 500;

/** What the filter lists hold; an empty value always means "All". */
interface FilterForm {
  location_id: string;
  location_from_id: string;
  location_to_id: string;
  location_scope: '' | 'main' | 'sub';
  category_id: string;
  status_id: string;
  employee_id: string;
  q: string;
  sort_by: '' | AssetSortKey;
  sort_dir: 'asc' | 'desc';
  blank_rows: string;
  days: string;
  group: boolean;
}

const EMPTY_FILTERS: FilterForm = {
  location_id: '', location_from_id: '', location_to_id: '', location_scope: '', category_id: '', status_id: '', employee_id: '',
  q: '', sort_by: '', sort_dir: 'asc', blank_rows: '0', days: '', group: false,
};

type PreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: ReportPreview }
  | { status: 'error'; message: string };

const REPORT_FORMATS: ReportFormat[] = ['csv', 'xlsx', 'pdf'];
const REPORT_ORIENTATIONS: ReportOrientation[] = ['auto', 'portrait', 'landscape'];
const REPORT_AGGREGATIONS: ReportAggregation[] = ['count', 'sum', 'avg', 'min', 'max'];

const REPORT_PROFILES: Array<{ value: ReportProfileId; labelKey: string; descriptionKey: string; preferredFormat: ReportFormat }> = [
  { value: 'executive', labelKey: 'module.reportsProfileExecutive', descriptionKey: 'module.reportsProfileExecutiveDesc', preferredFormat: 'pdf' },
  { value: 'finance', labelKey: 'module.reportsProfileFinance', descriptionKey: 'module.reportsProfileFinanceDesc', preferredFormat: 'xlsx' },
  { value: 'auditor', labelKey: 'module.reportsProfileAuditor', descriptionKey: 'module.reportsProfileAuditorDesc', preferredFormat: 'xlsx' },
  { value: 'inventory', labelKey: 'module.reportsProfileInventory', descriptionKey: 'module.reportsProfileInventoryDesc', preferredFormat: 'csv' },
  { value: 'compliance', labelKey: 'module.reportsProfileCompliance', descriptionKey: 'module.reportsProfileComplianceDesc', preferredFormat: 'pdf' },
];

type ReportColumnOption = ReportColumn & { labelKey: string };

const REPORT_COLUMN_CATALOG: Partial<Record<AnyReportResource, ReportColumnOption[]>> = {
  assets: [
    { key: 'name', label: '', labelKey: 'module.reportsColumnName', order: 1 },
    { key: 'base_asset_code', label: '', labelKey: 'module.reportsColumnCode', order: 2 },
    { key: 'category_name', label: '', labelKey: 'module.reportsColumnCategory', order: 3 },
    { key: 'quantity', label: '', labelKey: 'module.reportsColumnQuantity', order: 4 },
    { key: 'purchase_price', label: '', labelKey: 'module.reportsColumnPurchasePrice', order: 5 },
    { key: 'status_name', label: '', labelKey: 'module.reportsColumnStatus', order: 6 },
    { key: 'location_name', label: '', labelKey: 'module.reportsColumnLocation', order: 7 },
    { key: 'employee_name', label: '', labelKey: 'module.reportsColumnEmployee', order: 8 },
    { key: 'serial_number', label: '', labelKey: 'module.reportsColumnSerial', order: 9 },
    { key: 'barcode', label: '', labelKey: 'module.reportsColumnBarcode', order: 10 },
    { key: 'reference_number', label: '', labelKey: 'module.reportsColumnReference', order: 11 },
    { key: 'purchase_date', label: '', labelKey: 'module.reportsColumnPurchaseDate', order: 12 },
    { key: 'depreciation_rate', label: '', labelKey: 'module.reportsColumnDepreciationRate', order: 13 },
    { key: 'useful_life', label: '', labelKey: 'module.reportsColumnUsefulLife', order: 14 },
    { key: 'is_active', label: '', labelKey: 'module.reportsColumnActive', order: 15 },
    { key: 'notes', label: '', labelKey: 'module.reportsColumnNotes', order: 16 },
    { key: 'legacy_code', label: '', labelKey: 'module.reportsColumnLegacyCode', order: 17 },
  ],
  movements: [
    { key: 'asset_name', label: '', labelKey: 'module.reportsColumnAssetName', order: 1 },
    { key: 'asset_code', label: '', labelKey: 'module.reportsColumnCode', order: 2 },
    { key: 'movement_type', label: '', labelKey: 'module.reportsColumnMovementType', order: 3 },
    { key: 'status', label: '', labelKey: 'module.reportsColumnStatus', order: 4 },
    { key: 'from_location_name', label: '', labelKey: 'module.reportsColumnFromLocation', order: 5 },
    { key: 'to_location_name', label: '', labelKey: 'module.reportsColumnToLocation', order: 6 },
    { key: 'from_employee_name', label: '', labelKey: 'module.reportsColumnFromEmployee', order: 7 },
    { key: 'to_employee_name', label: '', labelKey: 'module.reportsColumnToEmployee', order: 8 },
    { key: 'performed_by_name', label: '', labelKey: 'module.reportsColumnPerformedBy', order: 9 },
    { key: 'created_at', label: '', labelKey: 'module.reportsColumnCreatedAt', order: 10 },
    { key: 'reason', label: '', labelKey: 'module.reportsColumnReason', order: 11 },
  ],
  inventory: [
    { key: 'record_id', label: '', labelKey: 'module.reportsColumnRecordId', order: 1 },
    { key: 'cycle_id', label: '', labelKey: 'module.reportsColumnCycleId', order: 2 },
    { key: 'asset_name', label: '', labelKey: 'module.reportsColumnName', order: 3 },
    { key: 'asset_code', label: '', labelKey: 'module.reportsColumnCode', order: 4 },
    { key: 'expected_quantity', label: '', labelKey: 'module.reportsColumnExpectedQuantity', order: 5 },
    { key: 'actual_quantity', label: '', labelKey: 'module.reportsColumnActualQuantity', order: 6 },
    { key: 'expected_location_path', label: '', labelKey: 'module.reportsColumnExpectedLocationPath', order: 7 },
    { key: 'actual_location_path', label: '', labelKey: 'module.reportsColumnActualLocationPath', order: 8 },
    { key: 'expected_employee_name', label: '', labelKey: 'module.reportsColumnExpectedEmployee', order: 9 },
    { key: 'actual_employee_name', label: '', labelKey: 'module.reportsColumnActualEmployee', order: 10 },
    { key: 'expected_status_name', label: '', labelKey: 'module.reportsColumnExpectedStatus', order: 11 },
    { key: 'actual_status_name', label: '', labelKey: 'module.reportsColumnActualStatus', order: 12 },
    { key: 'result', label: '', labelKey: 'module.reportsColumnInventoryResult', order: 13 },
    { key: 'inventory_date', label: '', labelKey: 'module.reportsColumnInventoryDate', order: 14 },
    { key: 'notes', label: '', labelKey: 'module.reportsColumnNotes', order: 15 },
  ],
  audit: [
    { key: 'id', label: '', labelKey: 'module.reportsColumnId', order: 1 },
    { key: 'action_type', label: '', labelKey: 'module.reportsColumnAction', order: 2 },
    { key: 'entity', label: '', labelKey: 'module.reportsColumnEntity', order: 3 },
    { key: 'entity_id', label: '', labelKey: 'module.reportsColumnEntityId', order: 4 },
    { key: 'user_name', label: '', labelKey: 'module.reportsColumnUserName', order: 5 },
    { key: 'created_at', label: '', labelKey: 'module.reportsColumnCreatedAt', order: 6 },
    { key: 'metadata', label: '', labelKey: 'module.reportsColumnMetadata', order: 7 },
    { key: 'ip_address', label: '', labelKey: 'module.reportsColumnIpAddress', order: 8 },
  ],
  dashboard: [
    { key: 'section', label: '', labelKey: 'module.reportsColumnSection', order: 1 },
    { key: 'metric', label: '', labelKey: 'module.reportsColumnMetric', order: 2 },
    { key: 'value', label: '', labelKey: 'module.reportsColumnValue', order: 3 },
  ],
  'inventory-form': [
    { key: 'row_no', label: '', labelKey: 'module.reportsColumnRowNo', order: 1 },
    { key: 'base_asset_code', label: '', labelKey: 'module.reportsColumnCode', order: 2 },
    { key: 'name', label: '', labelKey: 'module.reportsColumnName', order: 3 },
    { key: 'category_name', label: '', labelKey: 'module.reportsColumnCategory', order: 4 },
    { key: 'location_name', label: '', labelKey: 'module.reportsColumnLocation', order: 5 },
    { key: 'expected_location_name', label: '', labelKey: 'module.reportsColumnExpectedLocationPath', order: 6 },
    { key: 'expected_employee_name', label: '', labelKey: 'module.reportsColumnExpectedEmployee', order: 7 },
    { key: 'expected_status_name', label: '', labelKey: 'module.reportsColumnExpectedStatus', order: 8 },
    { key: 'expected_quantity', label: '', labelKey: 'module.reportsColumnExpectedQuantity', order: 9 },
    { key: 'actual_location_name', label: '', labelKey: 'module.reportsColumnActualLocationPath', order: 10 },
    { key: 'actual_employee_name', label: '', labelKey: 'module.reportsColumnActualEmployee', order: 11 },
    { key: 'actual_status_name', label: '', labelKey: 'module.reportsColumnActualStatus', order: 12 },
    { key: 'actual_quantity', label: '', labelKey: 'module.reportsColumnActualQuantity', order: 13 },
    { key: 'checked', label: '', labelKey: 'module.reportsColumnChecked', order: 14 },
    { key: 'notes', label: '', labelKey: 'module.reportsColumnNotes', order: 15 },
  ],
};

/** Reports whose useful default layout is more than the first columns of the catalog. Mirrors the backend catalog. */
const REPORT_DEFAULT_COLUMN_KEYS: Partial<Record<AnyReportResource, string[]>> = {
  'inventory-form': [
    'row_no', 'base_asset_code', 'name', 'expected_location_name', 'expected_status_name', 'expected_quantity',
    'actual_location_name', 'actual_status_name', 'actual_quantity', 'checked', 'notes',
  ],
};

const REPORT_LAYOUT_STORAGE_KEY = 'assetx.report.layout.v1';

/** Live print layout of one report: column widths (%), row height and font size in points. */
interface ReportLayout {
  widths: Record<string, number>;
  rowHeight: number;
  fontSize: number;
}

const DEFAULT_LAYOUT: ReportLayout = { widths: {}, rowHeight: 26, fontSize: 9 };
const MIN_COLUMN_WIDTH = 3;
const MAX_COLUMN_WIDTH = 60;

/** Saved designer values (if any) for one report, with sensible built-in defaults. */
function layoutFor(designer: ReportDesigner | null, resource: string): ReportLayout {
  if (!designer) return DEFAULT_LAYOUT;
  return {
    widths: { ...(designer.widths[resource] ?? {}) },
    rowHeight: rowHeightPoints(designer.row_heights[resource]),
    fontSize: designer.font_sizes[resource] ?? DEFAULT_LAYOUT.fontSize,
  };
}

/** Each column's share of the table as a percentage, filling automatic columns with the remainder. */
function computeLayoutPercents(keys: string[], widths: Record<string, number>): number[] {
  if (keys.length === 0) return [];
  const explicitSum = keys.reduce((sum, key) => sum + (widths[key] ?? 0), 0);
  const autoCount = keys.filter((key) => widths[key] === undefined).length;
  const auto = autoCount > 0 ? Math.max((100 - explicitSum) / autoCount, MIN_COLUMN_WIDTH) : 0;
  const weights = keys.map((key) => widths[key] ?? auto);
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  return weights.map((weight) => (weight / total) * 100);
}

const PROFILE_COLUMN_KEYS: Record<ReportProfileId, string[]> = {
  executive: ['name', 'base_asset_code', 'quantity', 'purchase_price', 'is_active'],
  finance: ['name', 'base_asset_code', 'purchase_price', 'purchase_date'],
  auditor: ['base_asset_code', 'name', 'status_name', 'location_name', 'employee_name', 'serial_number', 'barcode'],
  inventory: ['asset_code', 'asset_name', 'expected_quantity', 'actual_quantity', 'expected_location_path', 'actual_location_path', 'expected_employee_name', 'actual_employee_name', 'expected_status_name', 'actual_status_name', 'result', 'notes'],
  compliance: ['base_asset_code', 'name', 'barcode', 'status_name', 'employee_name', 'location_name'],
};

/** Reports saved before names replaced raw ids still carry the old keys. */
const LEGACY_COLUMN_KEYS: Record<string, string> = {
  status_id: 'status_name',
  location_id: 'location_name',
  employee_id: 'employee_name',
  category_id: 'category_name',
  from_location_id: 'from_location_name',
  to_location_id: 'to_location_name',
  asset_id: 'asset_name',
  user_id: 'user_name',
};

function migrateKey(key: string): string {
  return LEGACY_COLUMN_KEYS[key] ?? key;
}

function humanize(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Translated label for a lifecycle code; unknown codes fall back to readable English. */
function stateLabel(state: string, label: (code?: string | null) => string): string {
  const translated = label(state);
  return translated === state ? humanize(state) : translated;
}

interface DistributionPanelProps {
  title: string;
  subtitle: string;
  buckets: AnalyticsBucket[];
  icon: LucideIcon;
  emptyLabel: string;
}

function DistributionPanel({ title, subtitle, buckets, icon: Icon, emptyLabel }: DistributionPanelProps) {
  const { t, locale } = useI18n();
  const max = Math.max(...buckets.map((bucket) => bucket.count), 0);
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0);

  return (
    <Card className="min-w-0">
      <CardHeader title={title} subtitle={subtitle} actions={<Icon className="h-4 w-4 text-brand" aria-hidden="true" />} />
      <CardBody>
        {buckets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-surface-muted/40 px-4 py-8 text-center text-sm text-ink-muted">
            {emptyLabel}
          </div>
        ) : (
          <div className="space-y-4">
            {buckets.slice(0, 6).map((bucket) => {
              const percentage = total > 0 ? Math.round((bucket.count / total) * 100) : 0;
              const width = max > 0 ? Math.max((bucket.count / max) * 100, 5) : 0;
              return (
                <div key={bucket.name} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-medium text-ink" title={bucket.name}>{bucket.name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-ink-muted">{bucket.count.toLocaleString(intlLocale(locale))} · {percentage}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100} aria-label={`${bucket.name}: ${percentage}%`}>
                    <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${width}%` }} />
                  </div>
                </div>
              );
            })}
            {buckets.length > 6 && <p className="pt-1 text-xs text-ink-faint">+{buckets.length - 6} {t('module.reportsMoreGroups')}</p>}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

interface LifecyclePanelProps {
  title: string;
  subtitle: string;
  buckets: LifecycleDistributionBucket[];
  emptyLabel: string;
}

function LifecyclePanel({ title, subtitle, buckets, emptyLabel }: LifecyclePanelProps) {
  const { t, label, locale } = useI18n();
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  return (
    <Card className="min-w-0">
      <CardHeader title={title} subtitle={subtitle} actions={<Activity className="h-4 w-4 text-brand" aria-hidden="true" />} />
      <CardBody>
        {buckets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-surface-muted/40 px-4 py-8 text-center text-sm text-ink-muted">
            {emptyLabel}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {buckets.map((bucket) => {
              const percentage = total > 0 ? Math.round((bucket.count / total) * 100) : 0;
              return (
                <div key={bucket.state} className="rounded-xl border border-border bg-surface-muted/30 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium text-ink">{stateLabel(bucket.state, label)}</span>
                    <span className="text-lg font-semibold tabular-nums text-ink">{bucket.count.toLocaleString(intlLocale(locale))}</span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">{percentage}% {t('module.reportsPercentOfAssets')}</p>
                </div>
              );
            })}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** On-screen view of a report: the same columns, filters and location bands as the printed file. */
function ReportPreviewCard({ state, orientation, onRetry, layout }: { state: PreviewState; orientation: ReportOrientation; onRetry: () => void; layout: ReportLayout }) {
  const { t } = useI18n();
  return (
    <Card aria-live="polite">
      <CardHeader title={state.status === 'ready' ? state.data.title : t('rc.previewTitle')} subtitle={state.status === 'ready' ? state.data.filtersText || undefined : undefined} actions={<FileSearch className="h-4 w-4 text-brand" aria-hidden="true" />} />
      <CardBody className="space-y-2">
        {state.status === 'loading' && <p className="rounded-lg bg-surface-muted/50 px-3 py-4 text-sm text-ink-muted">{t('common.loading')}</p>}
        {state.status === 'error' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/30 bg-danger/5 px-3 py-3 text-sm">
            <div>
              <p className="font-semibold text-danger">{t('rc.loadFailed')}</p>
              <p className="text-ink-muted">{state.message}</p>
            </div>
            <Button variant="secondary" size="sm" onClick={onRetry}><RefreshCw className="h-4 w-4" /> {t('common.refresh')}</Button>
          </div>
        )}
        {state.status === 'ready' && <PreviewTable data={state.data} orientation={orientation} layout={layout} />}
      </CardBody>
    </Card>
  );
}

function PreviewTable({ data, orientation, layout }: { data: ReportPreview; orientation: ReportOrientation; layout: ReportLayout }) {
  const { t } = useI18n();
  const detail = data.rows.filter((row) => !isBandRow(row)).length;
  const numericColumns = useMemo(() => numericColumnKeys(data), [data]);
  const effectiveOrientation = data.orientation && data.orientation !== 'auto' ? data.orientation : orientation;
  const paperClass = effectiveOrientation === 'portrait'
    ? 'max-w-3xl'
    : effectiveOrientation === 'landscape'
      ? 'max-w-6xl'
      : 'max-w-full';
  const rowHeightPx = Math.max(16, Math.round(layout.rowHeight * 4 / 3));
  const fontSize = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, layout.fontSize));
  if (data.rows.length === 0) return <p className="rounded-lg bg-surface-muted/50 px-3 py-4 text-sm text-ink-muted">{t('rc.empty')}</p>;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-faint">
        <span>{detail} {t('rc.of')} {data.total} {t('rc.rows')}</span>
        <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5">
          {t('module.reportsOrientation')}: <bdi className="font-medium text-ink">{t(`module.reportsOrientation.${effectiveOrientation}`)}</bdi>
        </span>
      </div>
      <div className={`mx-auto w-full ${paperClass} max-h-[32rem] overflow-auto rounded-lg border border-line bg-surface`}>
        <table className="w-full table-fixed border-collapse [&_td]:border [&_td]:border-line [&_th]:border [&_th]:border-line" style={{ fontSize: `${fontSize}pt` }}>
          <caption className="sr-only">{data.title}</caption>
          <colgroup>
            {data.columns.map((column) => (
              <col key={column.key} style={layout.widths[column.key] ? { width: `${layout.widths[column.key]}%` } : undefined} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-10 bg-surface-muted text-ink-muted shadow-[inset_0_-1px_0_rgb(0_0_0/0.1)]">
            <tr>{data.columns.map((column) => <th key={column.key} scope="col" className={`whitespace-normal break-words px-3 py-2 font-semibold ${numericColumns.has(column.key) ? 'text-end' : 'text-start'}`}>{column.label}</th>)}</tr>
          </thead>
          <tbody>
            {data.rows.map((row, index) => isBandRow(row) ? (
              <tr key={index} className={row.__level === 0 ? 'bg-brand/10' : 'bg-surface-muted/60'}>
                <td colSpan={Math.max(data.columns.length, 1)} className="py-1.5 pe-3 font-semibold text-ink" style={{ height: rowHeightPx, paddingInlineStart: `${0.75 + row.__level * 1.25}rem` }}>
                  {row.__group === '' ? '-' : row.__group} <span className="font-normal text-ink-muted">({row.__count})</span>
                </td>
              </tr>
            ) : (
              <tr key={index} className="transition-colors hover:bg-surface-muted/50" style={{ height: rowHeightPx }}>
                {data.columns.map((column) => <PreviewCell key={column.key} value={row[column.key]} numeric={numericColumns.has(column.key)} rowHeight={rowHeightPx} />)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.signatures && <PreviewSignatures data={data} />}
      {data.truncated && <p className="text-xs text-warning">{t('rc.truncated')}</p>}
    </>
  );
}

/** Empty values show "-" so a blank never looks like a missing cell. */
function isEmptyCell(value: unknown): boolean {
  return value === null || value === undefined || value === '';
}

function isNumericValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && /^-?\d[\d,]*(\.\d+)?$/.test(value.trim());
}

/** A column is numeric when every non-empty detail value is a number (codes such as 2026-1537 are not). */
function numericColumnKeys(data: ReportPreview): Set<string> {
  const keys = new Set<string>();
  for (const column of data.columns) {
    let seen = 0;
    let allNumeric = true;
    for (const row of data.rows) {
      if (isBandRow(row)) continue;
      const value = row[column.key];
      if (isEmptyCell(value)) continue;
      seen += 1;
      if (!isNumericValue(value)) { allNumeric = false; break; }
    }
    if (allNumeric && seen > 0) keys.add(column.key);
  }
  return keys;
}

/** Numbers align to the column end with equal-width digits; mixed Arabic/Latin text (codes, names) isolates its own direction. */
function PreviewCell({ value, numeric, rowHeight }: { value: unknown; numeric: boolean; rowHeight: number }) {
  if (isEmptyCell(value)) return <td className="whitespace-normal break-words px-3 py-1.5 text-ink-faint" style={{ height: rowHeight }}>-</td>;
  if (numeric) return <td className="whitespace-normal break-words px-3 py-1.5 text-end tabular-nums text-ink" style={{ height: rowHeight }}>{String(value)}</td>;
  return <td className="whitespace-normal break-words px-3 py-1.5 text-ink" style={{ height: rowHeight }}><bdi dir="auto">{String(value)}</bdi></td>;
}

/** On-screen copy of the printed signature strip and footer. */
function PreviewSignatures({ data }: { data: ReportPreview }) {
  const { t, locale } = useI18n();
  const slots = [1, 2, 3, 4].map((n) => `${t('module.reportsSignatureMember')} ${n}`).concat(t('module.reportsSignatureChair'));
  const when = data.generatedAt ? new Date(data.generatedAt).toLocaleString(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short' }) : '';
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <div className="grid grid-cols-5 gap-2 text-center text-[11px]">
        {slots.map((label) => (
          <div key={label} className="space-y-2">
            <p className="font-semibold text-ink">{label}</p>
            <div className="border-b border-ink-faint/60 pb-1" />
            <p className="text-ink-muted">{t('module.reportsSignature')}</p>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-line pt-2 text-[11px] text-ink-muted">
        <span>{t('module.reportsGeneratedBy')}: {data.userName || '-'}</span>
        {when && <span>{t('module.reportsPrintGeneratedAt')}: {when}</span>}
        <span>{t('module.reportsPage')} 1 {t('module.reportsPageOf')} 1</span>
      </div>
    </div>
  );
}

interface ReportRailProps {
  items: Array<{ resource: AnyReportResource; permission: PermissionKey; labelKey: string; descriptionKey: string }>;
  selected: AnyReportResource;
  counts: Partial<Record<AnyReportResource, number>>;
  onSelect: (resource: AnyReportResource) => void;
}

/** The report list sits immediately beside the app sidebar, before the five workspace tabs. */
function ReportRail({ items, selected, counts, onSelect }: ReportRailProps) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const groups = REPORT_GROUPS
    .map((group) => ({
      ...group,
      items: group.resources.flatMap((resource) => {
        const item = items.find((entry) => entry.resource === resource);
        if (!item) return [];
        const matches = !needle
          || t(item.labelKey).toLowerCase().includes(needle)
          || t(item.descriptionKey).toLowerCase().includes(needle);
        return matches ? [item] : [];
      }),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <aside className="print-hide min-w-0 lg:sticky lg:top-36" aria-label={t('module.reportsRailTitle')}>
      <div className="rounded-2xl border border-line bg-surface p-3 shadow-card">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">{t('module.reportsRailTitle')}</h2>
          <span className="text-[10px] font-medium text-ink-faint">{t('module.reportsCount').replace('{count}', String(items.length))}</span>
        </div>
        <label className="mt-2 block">
          <span className="sr-only">{t('module.reportsRailSearch')}</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('module.reportsRailSearch')}
            className="h-9 w-full rounded-lg border border-line bg-surface-muted/50 px-3 text-xs text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
          />
        </label>
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1 lg:block lg:space-y-4 lg:overflow-visible lg:pb-0">
          {groups.length === 0 && <p className="px-1 py-3 text-xs text-ink-muted">{t('module.reportsRailEmpty')}</p>}
          {groups.map((group) => (
            <div key={group.key} className="min-w-0 shrink-0 lg:shrink">
              <p className="mb-1 hidden px-1 text-[10px] font-semibold uppercase tracking-wide text-ink-faint lg:block">{t(group.labelKey)}</p>
              <div className="flex gap-1.5 lg:block lg:space-y-1">
                {group.items.map((item) => {
                  const Icon = REPORT_ICONS[item.resource];
                  const count = counts[item.resource];
                  const active = item.resource === selected;
                  return (
                    <button
                      key={item.resource}
                      type="button"
                      onClick={() => onSelect(item.resource)}
                      aria-pressed={active}
                      className={cn(
                        'flex shrink-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-start transition-colors lg:w-full',
                        active ? 'border-brand/40 bg-brand-soft/50 text-brand' : 'border-transparent text-ink hover:bg-surface-muted',
                      )}
                    >
                      <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg', active ? 'bg-surface text-brand' : 'bg-surface-muted text-ink-muted')}>
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 lg:flex-1">
                        <span className="block whitespace-nowrap text-xs font-semibold lg:truncate">{t(item.labelKey)}</span>
                        <span className="hidden truncate text-[10px] font-normal text-ink-faint lg:block">{t(item.descriptionKey)}</span>
                      </span>
                      {count !== undefined && count > 0 && (
                        <span className="rounded-full bg-warning/10 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-warning">
                          {count.toLocaleString(intlLocale(locale))}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}

export default function ReportsPage() {
  const state = useAnalytics();
  const toast = useToast();
  const { confirm } = useConfirm();
  const { t, locale, label } = useI18n();
  const can = useCan();
  const { session } = useSession();
  const [resource, setResource] = useState<AnyReportResource>('assets');
  const [format, setFormat] = useState<ReportFormat>('csv');
  const [orientation, setOrientation] = useState<ReportOrientation>('auto');
  const [limit, setLimit] = useState('10000');
  const [profile, setProfile] = useState<ReportProfileId | ''>('');
  const [selectedColumns, setSelectedColumns] = useState<ReportColumn[]>([]);
  const lastDesignerResourceRef = useRef<string>('');
  const [sorting, setSorting] = useState<ReportSort[]>([]);
  const [grouping, setGrouping] = useState<ReportGroup[]>([]);
  const [templates, setTemplates] = useState<ReportTemplateRecord[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateDescription, setTemplateDescription] = useState('');
  const [templateShared, setTemplateShared] = useState(false);
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateDeleting, setTemplateDeleting] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [aiSummary, setAiSummary] = useState<ReportAiSummary | null>(null);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [filterForm, setFilterForm] = useState<FilterForm>(EMPTY_FILTERS);
  const [preview, setPreview] = useState<PreviewState>({ status: 'idle' });
  /** Saved Report Designer values (column widths, row height, font size) for every report. */
  const [designer, setDesigner] = useState<ReportDesigner | null>(null);
  /** The live layout being edited inside this screen, before it is saved. */
  const [layout, setLayout] = useState<ReportLayout>(DEFAULT_LAYOUT);
  const [layoutSaving, setLayoutSaving] = useState(false);
  const [draggingDivider, setDraggingDivider] = useState<number | null>(null);
  const widthBarRef = useRef<HTMLDivElement>(null);
  const widthDragRef = useRef<{ index: number; startX: number; left: number; right: number } | null>(null);
  const [locations, setLocations] = useState<SelectOption[]>([]);
  const [categories, setCategories] = useState<SelectOption[]>([]);
  const [statuses, setStatuses] = useState<SelectOption[]>([]);
  const [employees, setEmployees] = useState<SelectOption[]>([]);
  const [dqCounts, setDqCounts] = useState<DataQualitySummary | null>(null);
  const [dqOpenCount, setDqOpenCount] = useState(0);
  const availableResources = useMemo(() => REPORT_RESOURCES.filter((item) => can(item.permission)), [can]);
  const selectedResource = availableResources.find((item) => item.resource === resource) ?? availableResources[0] ?? null;
  const designerResource = DESIGNER_RESOURCES.includes(resource) ? resource : null;
  const columnCatalog = designerResource ? (REPORT_COLUMN_CATALOG[designerResource] ?? NO_COLUMNS) : NO_COLUMNS;
  const filterKeys = RESOURCE_FILTERS[resource] ?? NO_FILTERS;
  const has = (key: FilterKey) => filterKeys.includes(key);
  const canPreview = (PREVIEW_RESOURCES as string[]).includes(resource);
  const canViewDesigner = can(PERMISSIONS.SETTINGS_VIEW);
  const canEditDesigner = can(PERMISSIONS.SETTINGS_UPDATE);
  const setFilter = <K extends keyof FilterForm>(key: K, value: FilterForm[K]) => setFilterForm((current) => ({ ...current, [key]: value }));
  const selectedProfile = REPORT_PROFILES.find((item) => item.value === profile) ?? null;
  const canCreateTemplates = can(PERMISSIONS.REPORT_CREATE);
  const canDeleteTemplates = can(PERMISSIONS.REPORT_DELETE);
  const canUseAi = can(PERMISSIONS.REPORT_VIEW) && can(PERMISSIONS.AI_USE);
  const aiResourceSupported = resource === 'assets' || resource === 'dashboard';
  const printGeneratedAt = new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());

  useEffect(() => {
    if (selectedResource && selectedResource.resource !== resource) setResource(selectedResource.resource);
  }, [resource, selectedResource]);

  useEffect(() => {
    setAiSummary(null);
    setPreview({ status: 'idle' });
  }, [resource]);

  // Deep-link the active report and tab (#report=assets&tab=layout) without a router round-trip.
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const report = params.get('report');
    if (report && availableResources.some((item) => item.resource === report)) setResource(report as AnyReportResource);
    const tab = params.get('tab');
    if (tab === 'overview' || tab === 'filters' || tab === 'preview' || tab === 'layout' || tab === 'export') setActiveTab(tab);
    // Read the deep link once; later changes are written by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    params.set('report', resource);
    params.set('tab', activeTab);
    window.history.replaceState(null, '', `#${params.toString()}`);
  }, [activeTab, resource]);

  // The filter lists are loaded once, the first time a report that uses them is opened.
  const needsReferences = filterKeys.some((key) => key !== 'days') && can(PERMISSIONS.EXPORT_ASSETS);
  const canSeeDataQuality = can(PERMISSIONS.EXPORT_ASSETS);

  // Counts of the data-quality checks (a light server call), shown as badges in the report list.
  useEffect(() => {
    if (!canSeeDataQuality) return undefined;
    let active = true;
    getDataQualitySummary()
      .then((counts) => { if (active) setDqCounts(counts); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [canSeeDataQuality]);
  useEffect(() => {
    if (!needsReferences) return;
    getLocationsTree().then(setLocations).catch(() => undefined);
    getCategories().then(setCategories).catch(() => undefined);
    getStatuses().then((list) => setStatuses(list.filter((item) => item.is_active).map((item) => ({ value: item.id, label: item.name })))).catch(() => undefined);
    getEmployees().then((list) => setEmployees(list.map((item) => ({ value: item.id, label: item.name })))).catch(() => undefined);
  }, [needsReferences]);

  useEffect(() => {
    let active = true;
    if (!designerResource) {
      setTemplates([]);
      return undefined;
    }
    setTemplatesLoading(true);
    void listReportTemplates(designerResource)
      .then((items) => { if (active) setTemplates(items); })
      .catch(() => { if (active) setTemplates([]); })
      .finally(() => { if (active) setTemplatesLoading(false); });
    return () => { active = false; };
  }, [designerResource]);

  useEffect(() => {
    const resourceChanged = lastDesignerResourceRef.current !== resource;
    lastDesignerResourceRef.current = resource;
    const preferredKeys = REPORT_DEFAULT_COLUMN_KEYS[resource];
    const defaults = preferredKeys
      ? preferredKeys.flatMap((key, index) => {
        const option = columnCatalog.find((column) => column.key === key);
        return option ? [{ key, label: t(option.labelKey), order: index + 1 }] : [];
      })
      : columnCatalog.slice(0, Math.min(columnCatalog.length, 8)).map((column) => ({ key: column.key, label: t(column.labelKey), order: column.order }));
    setSelectedColumns((current) => {
      // Columns belong to one report: switching source starts from that report's own layout.
      if (resourceChanged) return defaults;
      const allowed = new Set(columnCatalog.map((column) => column.key));
      const retained = current.filter((column) => allowed.has(column.key));
      return retained.length > 0
        ? retained.map((column, index) => ({ ...column, label: t(columnCatalog.find((option) => option.key === column.key)?.labelKey ?? '', column.label), order: index + 1 }))
        : defaults;
    });
    setProfile('');
  }, [columnCatalog, resource, t]);

  // Load the saved print layout once; the Reports page edits it in place.
  useEffect(() => {
    if (!canViewDesigner) return undefined;
    let active = true;
    getReportDesigner()
      .then((data) => { if (active) setDesigner(data); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [canViewDesigner]);

  // Switching report switches to that report's saved layout.
  useEffect(() => {
    setLayout(layoutFor(designer, resource));
  }, [designer, resource]);

  const toggleColumn = (option: ReportColumnOption) => {
    setProfile('');
    setSelectedColumns((current) => {
      const existing = current.findIndex((column) => column.key === option.key);
      if (existing >= 0) return current.filter((column) => column.key !== option.key).map((column, index) => ({ ...column, order: index + 1 }));
      return [...current, { key: option.key, label: t(option.labelKey), order: current.length + 1 }];
    });
  };

  const moveColumn = (index: number, direction: -1 | 1) => {
    setProfile('');
    setSelectedColumns((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((column, order) => ({ ...column, order: order + 1 }));
    });
  };

  /** Columns shown by the live layout editor: the loaded preview's columns, else the selected ones. */
  const layoutColumns = useMemo(
    () => (preview.status === 'ready'
      ? preview.data.columns
      : selectedColumns.map((column) => ({ key: column.key, label: column.label }))),
    [preview, selectedColumns],
  );
  const layoutPercents = useMemo(
    () => computeLayoutPercents(layoutColumns.map((column) => column.key), layout.widths),
    [layoutColumns, layout.widths],
  );

  const setColumnWidth = (key: string, text: string) => {
    const digits = text.replace(/[^0-9]/g, '').slice(0, 2);
    setLayout((current) => {
      const widths = { ...current.widths };
      if (digits === '') delete widths[key];
      else widths[key] = Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Number(digits)));
      return { ...current, widths };
    });
  };

  const startWidthDrag = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!canEditDesigner || index < 0 || index >= layoutColumns.length - 1) return;
    const bar = widthBarRef.current;
    if (!bar) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    widthDragRef.current = {
      index, startX: event.clientX, left: layoutPercents[index] ?? 0, right: layoutPercents[index + 1] ?? 0,
    };
    setDraggingDivider(index);
  };

  /** Dragging a divider widens one column and narrows its neighbour, keeping their total. */
  const moveWidthDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = widthDragRef.current;
    const bar = widthBarRef.current;
    if (!drag || !bar) return;
    const box = bar.getBoundingClientRect();
    if (box.width <= 0) return;
    const direction = locale === 'ar' ? -1 : 1;
    const delta = ((event.clientX - drag.startX) / box.width) * 100 * direction;
    const total = drag.left + drag.right;
    const keys = layoutColumns.map((column) => column.key);
    const leftKey = keys[drag.index];
    const rightKey = keys[drag.index + 1];
    if (!leftKey || !rightKey) return;
    let left = Math.min(Math.max(drag.left + delta, MIN_COLUMN_WIDTH), total - MIN_COLUMN_WIDTH);
    if (left > MAX_COLUMN_WIDTH) left = MAX_COLUMN_WIDTH;
    if (total - left > MAX_COLUMN_WIDTH) left = total - MAX_COLUMN_WIDTH;
    const widthLeft = Math.round(left * 10) / 10;
    const widthRight = Math.round((total - widthLeft) * 10) / 10;
    setLayout((current) => ({ ...current, widths: { ...current.widths, [leftKey]: widthLeft, [rightKey]: widthRight } }));
  };

  const endWidthDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    widthDragRef.current = null;
    setDraggingDivider(null);
  };

  /** Persist the live layout for everyone in this tenant (not just this browser). */
  const saveServerLayout = async () => {
    if (!designerResource || !canEditDesigner || !designer) return;
    setLayoutSaving(true);
    try {
      const allowed = new Set(designer.catalog[designerResource]?.columns ?? []);
      const columns = selectedColumns.map((column) => column.key).filter((key) => allowed.has(key));
      const widths = Object.fromEntries(
        Object.entries(layout.widths).filter(([key, value]) => allowed.has(key) && Number.isFinite(value)),
      );
      const next = await updateReportDesigner({
        ...(columns.length > 0 ? { columns: { [designerResource]: columns } } : {}),
        widths: { [designerResource]: widths },
        row_heights: { [designerResource]: layout.rowHeight },
        font_sizes: { [designerResource]: layout.fontSize },
      });
      setDesigner(next);
      setLayout(layoutFor(next, resource));
      toast.success(t('module.reportsLiveSaved'), t('module.reportsLiveSavedMessage'));
    } catch (error) {
      toast.error(t('module.reportsLiveSaveFailed'), humanError(error));
    } finally {
      setLayoutSaving(false);
    }
  };

  const saveLayout = () => {
    try {
      localStorage.setItem(`${REPORT_LAYOUT_STORAGE_KEY}.${resource}`, JSON.stringify({ profile, columns: selectedColumns, format, limit, sorting, grouping }));
      toast.success(t('module.reportsLayoutSaved'), t('module.reportsLayoutSavedMessage'));
    } catch (error) {
      toast.error(t('module.reportsLayoutFailed'), humanError(error));
    }
  };

  const restoreLayout = () => {
    try {
      const raw = localStorage.getItem(`${REPORT_LAYOUT_STORAGE_KEY}.${resource}`);
      if (!raw) {
        toast.error(t('module.reportsLayoutFailed'), t('module.reportsNoSavedLayout'));
        return;
      }
      const parsed = JSON.parse(raw) as { profile?: ReportProfileId; columns?: ReportColumn[]; format?: ReportFormat; limit?: string; sorting?: ReportSort[]; grouping?: ReportGroup[] };
      const allowed = new Set(columnCatalog.map((column) => column.key));
      const restored = Array.isArray(parsed.columns)
        ? parsed.columns
          .filter((column) => column && allowed.has(migrateKey(column.key)))
          .map((column, index) => {
            const key = migrateKey(column.key);
            return { key, label: t(columnCatalog.find((item) => item.key === key)?.labelKey ?? '', column.label), order: index + 1 };
          })
          .filter((column, index, all) => all.findIndex((other) => other.key === column.key) === index)
          .map((column, index) => ({ ...column, order: index + 1 }))
        : [];
      if (restored.length > 0) setSelectedColumns(restored);
      setProfile(parsed.profile && REPORT_PROFILES.some((item) => item.value === parsed.profile) ? parsed.profile : '');
      if (parsed.format && REPORT_FORMATS.includes(parsed.format)) setFormat(parsed.format);
      if (parsed.limit) setLimit(parsed.limit);
      if (Array.isArray(parsed.sorting)) setSorting(parsed.sorting.filter((item) => item && typeof item.field === 'string' && (item.dir === 'asc' || item.dir === 'desc')).map((item) => ({ ...item, field: migrateKey(item.field) })));
      if (Array.isArray(parsed.grouping)) setGrouping(parsed.grouping.filter((item) => item && typeof item.field === 'string' && REPORT_AGGREGATIONS.includes(item.aggregate ?? 'count')).map((item) => ({ ...item, field: migrateKey(item.field), ...(item.valueField ? { valueField: migrateKey(item.valueField) } : {}) })));
      toast.success(t('module.reportsLayoutLoaded'), t('module.reportsLayoutLoadedMessage'));
    } catch (error) {
      toast.error(t('module.reportsLayoutFailed'), humanError(error));
    }
  };

  const applyProfile = (nextProfile: ReportProfileId | '') => {
    setProfile(nextProfile);
    if (!nextProfile) return;
    const keys = new Set(PROFILE_COLUMN_KEYS[nextProfile]);
    const selected = columnCatalog.filter((column) => keys.has(column.key)).map((column, index) => ({ key: column.key, label: t(column.labelKey), order: index + 1 }));
    setSelectedColumns(selected.length > 0 ? selected : columnCatalog.slice(0, 6).map((column, index) => ({ key: column.key, label: t(column.labelKey), order: index + 1 })));
    const preference = REPORT_PROFILES.find((item) => item.value === nextProfile);
    if (preference) setFormat(preference.preferredFormat);
  };

  const addSorting = () => {
    const field = selectedColumns[0]?.key ?? columnCatalog[0]?.key;
    if (!field) return;
    setSorting((current) => [...current, { field, dir: 'asc' }]);
  };

  const updateSorting = (index: number, patch: Partial<ReportSort>) => {
    setSorting((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };

  const addGrouping = () => {
    const field = selectedColumns[0]?.key ?? columnCatalog[0]?.key;
    if (!field) return;
    setGrouping((current) => [...current, { field, aggregate: 'count' }]);
  };

  const updateGrouping = (index: number, patch: Partial<ReportGroup>) => {
    setGrouping((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };

  const currentDefinition = (name: string, source: AnyReportResource): ReportDefinition => ({
    id: `designer-${source}-${Date.now()}`,
    name,
    resource: source,
    format,
    columns: selectedColumns.map((column) => ({ field: column.key, label: column.label })),
    sorting,
    grouping,
  });

  const loadTemplate = (template: ReportTemplateRecord) => {
    const definition = template.definition;
    const catalog = REPORT_COLUMN_CATALOG[definition.resource] ?? NO_COLUMNS;
    const restoredColumns = definition.columns
      .map((column) => ({ ...column, field: migrateKey(column.field) }))
      .filter((column, index, all) => catalog.some((option) => option.key === column.field) && all.findIndex((other) => other.field === column.field) === index)
      .map((column, index) => ({ key: column.field, label: t(catalog.find((option) => option.key === column.field)?.labelKey ?? '', column.label ?? column.field), order: index + 1 }));
    setResource(definition.resource);
    setFormat(definition.format);
    setProfile('');
    setSelectedColumns(restoredColumns.length > 0 ? restoredColumns : catalog.slice(0, 8).map((column, index) => ({ key: column.key, label: t(column.labelKey), order: index + 1 })));
    setSorting((definition.sorting ?? []).map((item) => ({ ...item, field: migrateKey(item.field) })));
    setGrouping((definition.grouping ?? []).map((item) => ({ ...item, field: migrateKey(item.field), ...(item.valueField ? { valueField: migrateKey(item.valueField) } : {}) })));
    toast.success(t('module.reportsTemplateLoaded'), t('module.reportsTemplateLoadedMessage'));
  };

  const saveTemplate = async () => {
    const name = templateName.trim();
    if (!canCreateTemplates || !designerResource) return;
    if (!name) {
      toast.error(t('module.reportsTemplateSaveFailed'), t('module.reportsTemplateNameInvalid'));
      return;
    }
    setTemplateSaving(true);
    try {
      const created = await createReportTemplate({
        name,
        description: templateDescription.trim() || undefined,
        resource: designerResource,
        format,
        definition: currentDefinition(name, designerResource),
        is_shared: templateShared,
      });
      setTemplates((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setTemplateName('');
      setTemplateDescription('');
      setTemplateShared(false);
      toast.success(t('module.reportsTemplateSaved'), t('module.reportsTemplateSavedMessage'));
    } catch (error) {
      toast.error(t('module.reportsTemplateSaveFailed'), humanError(error));
    } finally {
      setTemplateSaving(false);
    }
  };

  const removeTemplate = async (template: ReportTemplateRecord) => {
    if (!canDeleteTemplates || template.created_by !== session?.user.id) return;
    const ok = await confirm({
      title: t('module.reportsDeleteTemplate'),
      message: template.name,
      tone: 'danger',
      confirmLabel: t('common.delete'),
    });
    if (!ok) return;
    setTemplateDeleting(template.id);
    try {
      await deleteReportTemplate(template.id);
      setTemplates((current) => current.filter((item) => item.id !== template.id));
      toast.success(t('module.reportsTemplateDeleted'));
    } catch (error) {
      toast.error(t('module.reportsTemplateDeleteFailed'), humanError(error));
    } finally {
      setTemplateDeleting(null);
    }
  };

  const generateAiSummary = async () => {
    if (!canUseAi || !aiResourceSupported) return;
    setAiGenerating(true);
    try {
      const result = await generateReportAiSummary(resource as 'assets' | 'dashboard');
      setAiSummary(result);
      toast.success(t('module.reportsAiTitle'), result.source === 'llm' ? t('module.reportsAiLlm') : t('module.reportsAiDeterministic'));
    } catch (error) {
      toast.error(t('module.reportsAiFailed'), humanError(error));
    } finally {
      setAiGenerating(false);
    }
  };

  /** The filters this report understands; nothing chosen = all (nothing is sent). */
  const buildFilters = (): ReportFilters => {
    const out: ReportFilters = {};
    const from = filterForm.location_from_id;
    const to = filterForm.location_to_id;
    if (has('range') && (from || to)) {
      // One endpoint chosen means "that location only"; both mean the inclusive range.
      out.location_from_id = from || to;
      out.location_to_id = to || from;
    } else if (has('location') && filterForm.location_id) {
      out.location_id = filterForm.location_id;
    }
    if (has('scope') && filterForm.location_scope) out.location_scope = filterForm.location_scope;
    if (has('category') && filterForm.category_id) out.category_id = filterForm.category_id;
    if (has('status') && filterForm.status_id) out.status_id = filterForm.status_id;
    if (has('employee') && filterForm.employee_id) out.employee_id = filterForm.employee_id;
    if (has('search') && filterForm.q.trim()) out.q = filterForm.q.trim();
    if (has('sort') && filterForm.sort_by) { out.sort_by = filterForm.sort_by; out.sort_dir = filterForm.sort_dir; }
    const blank = Math.min(Math.max(parseInt(filterForm.blank_rows, 10) || 0, 0), MAX_BLANK_ROWS);
    if (has('blank') && blank > 0) out.blank_rows = blank;
    const days = Math.min(Math.max(parseInt(filterForm.days, 10) || 0, 0), MAX_DAYS);
    if (has('days') && days > 0) out.days = days;
    if (has('group') && groupByLocation) out.group_by = 'location';
    return out;
  };

  /** Totals (grouping rules) and the location tree cannot be combined, so the totals win. */
  const groupByLocation = filterForm.group && grouping.length === 0;

  /** The designer's columns, sorting and grouping; reports without a designer use their fixed layout. */
  const buildDefinition = () => {
    if (!designerResource) return {};
    const columns = groupByLocation && !selectedColumns.some((column) => column.key === 'location_name') && columnCatalog.some((column) => column.key === 'location_name')
      ? [...selectedColumns, { key: 'location_name', label: t('module.reportsColumnLocation'), order: selectedColumns.length + 1 }]
      : selectedColumns;
    return { profile: profile || undefined, columns, sorting, grouping };
  };

  const resetFilters = () => {
    setFilterForm(EMPTY_FILTERS);
    setPreview({ status: 'idle' });
  };

  const viewReport = async () => {
    if (!canPreview) return;
    setActiveTab('preview');
    setPreview({ status: 'loading' });
    try {
      const data = await getReportPreview(resource as ReportCenterResource, { filters: buildFilters(), ...buildDefinition(), orientation });
      setPreview({ status: 'ready', data });
    } catch (error) {
      setPreview({ status: 'error', message: humanError(error, undefined, locale) });
    }
  };

  // Runs after the new report is selected (and the earlier reset effect), so the right report is opened.
  useEffect(() => {
    if (dqOpenCount === 0 || !isDataQualityResource(resource)) return;
    void viewReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dqOpenCount]);

  /** Selecting another report keeps the current tab when it still makes sense. */
  const selectReport = (next: AnyReportResource) => {
    if (next === resource) return;
    setResource(next);
    setPreview({ status: 'idle' });
    setAiSummary(null);
    if (isDataQualityResource(next)) {
      // Data-quality reports are meant to be read immediately: open them on screen.
      setFilterForm(EMPTY_FILTERS);
      setActiveTab('preview');
      setDqOpenCount((n) => n + 1);
    } else if (activeTab === 'preview' && !(PREVIEW_RESOURCES as string[]).includes(next)) {
      setActiveTab('overview');
    }
  };

  const printServerPdf = async () => {
    if (!selectedResource) return;
    const parsedLimit = Number(limit);
    const safeLimit = Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 100000 ? parsedLimit : 10000;
    try {
      toast.info(t('rc.printing'));
      await printReportExport(selectedResource.resource, safeLimit, { filters: buildFilters(), ...buildDefinition(), orientation, summary: aiSummary ? aiSummary.summary.slice(0, 2000) : undefined });
    } catch (error) {
      toast.error(t('module.reportsExportFailed'), humanError(error));
    }
  };

  const download = async () => {
    if (!selectedResource) return;
    const parsedLimit = Number(limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100000) {
      toast.error(t('module.reportsExportFailed'), t('module.reportsLimitInvalid'));
      return;
    }
    setExporting(true);
    try {
      await downloadReportExport({ resource: selectedResource.resource, format, limit: parsedLimit, filters: buildFilters(), ...buildDefinition(), orientation, summary: format === 'pdf' && aiSummary ? aiSummary.summary.slice(0, 2000) : undefined });
      toast.success(t('module.reportsExportReady'), t('module.reportsExportMessage'));
    } catch (error) {
      toast.error(t('module.reportsExportFailed'), humanError(error));
    } finally {
      setExporting(false);
    }
  };

  const resourceLabel = (value: string, options: SelectOption[]) => {
    const match = options.find((option) => option.value === value);
    return match ? match.label : value;
  };

  /** Readable chips for the filters that will actually be sent to the backend. */
  const filterChips = (() => {
    const chips: string[] = [];
    if (has('range')) {
      if (filterForm.location_from_id) chips.push(`${t('rc.f.locationFrom')}: ${resourceLabel(filterForm.location_from_id, locations)}`);
      if (filterForm.location_to_id) chips.push(`${t('rc.f.locationTo')}: ${resourceLabel(filterForm.location_to_id, locations)}`);
    } else if (has('location') && filterForm.location_id) {
      chips.push(`${t('rc.f.location')}: ${resourceLabel(filterForm.location_id, locations)}`);
    }
    if (has('scope') && filterForm.location_scope) chips.push(`${t('rc.f.scope')}: ${t(`rc.scope.${filterForm.location_scope}`)}`);
    if (has('category') && filterForm.category_id) chips.push(`${t('rc.f.category')}: ${resourceLabel(filterForm.category_id, categories)}`);
    if (has('status') && filterForm.status_id) chips.push(`${t('rc.f.status')}: ${label(resourceLabel(filterForm.status_id, statuses))}`);
    if (has('employee') && filterForm.employee_id) {
      chips.push(`${t('rc.f.employee')}: ${filterForm.employee_id === NO_EMPLOYEE ? t('rc.employee.none') : resourceLabel(filterForm.employee_id, employees)}`);
    }
    if (has('search') && filterForm.q.trim()) chips.push(`${t('rc.f.search')}: ${filterForm.q.trim()}`);
    if (has('sort') && filterForm.sort_by) chips.push(`${t('rc.f.sortBy')}: ${t(`rc.sort.${filterForm.sort_by}`)} · ${t(`rc.dir.${filterForm.sort_dir}`)}`);
    if (has('days')) {
      const days = parseInt(filterForm.days, 10);
      if (days > 0) chips.push(`${t('rc.f.days')}: ${days}`);
    }
    if (has('blank')) {
      const blank = parseInt(filterForm.blank_rows, 10);
      if (blank > 0) chips.push(`${t('rc.f.blankRows')}: ${blank}`);
    }
    if (has('group') && groupByLocation) chips.push(t('rc.f.groupByLocation'));
    return chips;
  })();
  const activeFilterCount = filterChips.length;

  const workspaceTabs: TabItem<WorkspaceTab>[] = [
    {
      id: 'overview',
      label: <span className="inline-flex items-center gap-2"><LayoutDashboard className="h-4 w-4" aria-hidden="true" />{t('module.reportsTabOverview')}</span>,
    },
    {
      id: 'filters',
      label: (
        <span className="inline-flex items-center gap-2">
          <ListFilter className="h-4 w-4" aria-hidden="true" />
          {t('module.reportsTabFilters')}
          {activeFilterCount > 0 && <span className="rounded-full bg-brand-soft px-1.5 text-[10px] font-semibold tabular-nums text-brand">{activeFilterCount}</span>}
        </span>
      ),
    },
    {
      id: 'preview',
      label: (
        <span className="inline-flex items-center gap-2">
          <FileSearch className="h-4 w-4" aria-hidden="true" />
          {t('module.reportsTabPreview')}
          {preview.status === 'loading' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand" aria-hidden="true" />}
        </span>
      ),
    },
    {
      id: 'layout',
      label: <span className="inline-flex items-center gap-2"><Columns3 className="h-4 w-4" aria-hidden="true" />{t('module.reportsTabLayout')}</span>,
    },
    {
      id: 'export',
      label: <span className="inline-flex items-center gap-2"><Download className="h-4 w-4" aria-hidden="true" />{t('module.reportsTabExport')}</span>,
    },
  ];

  const reportCounts: Partial<Record<AnyReportResource, number>> = {};
  if (state.status === 'success' && state.data) reportCounts.assets = state.data.total_assets;
  if (dqCounts) {
    for (const key of DATA_QUALITY_RESOURCES) reportCounts[key] = dqCounts[key];
  }

  const exportFileName = `${resource}-report-${new Date().toISOString().slice(0, 10)}.${format}`;

  return (
    <div className="reports-page">
      {!selectedResource ? (
        <Card>
          <CardBody className="py-16 text-center">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-surface-muted text-ink-muted">
              <FileQuestion className="h-7 w-7" aria-hidden="true" />
            </span>
            <h1 className="mt-4 text-lg font-semibold text-ink">{t('module.reportsNoReports')}</h1>
            <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{t('module.reportsNoReportsDesc')}</p>
          </CardBody>
        </Card>
      ) : (
        <>
          <header className="print-hide sticky top-0 z-30 -mx-4 -mt-4 mb-4 border-b border-line bg-surface-raised/95 px-4 py-3 backdrop-blur md:-mx-5 md:-mt-5 md:px-5 lg:-mx-6 lg:-mt-6 lg:px-6 xl:-mx-8 xl:-mt-8 xl:px-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-faint">{t('module.reportsWorkspace')}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-xl font-semibold tracking-tight text-ink md:text-2xl">{t(selectedResource.labelKey)}</h1>
                  <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold', canPreview ? 'border-success/30 bg-success/10 text-success' : 'border-line bg-surface-muted text-ink-muted')}>
                    <span className={cn('h-1.5 w-1.5 rounded-full', canPreview ? 'bg-success' : 'bg-ink-faint')} aria-hidden="true" />
                    {canPreview ? t('module.reportsHeaderReady') : t('module.reportsHeaderExportOnly')}
                  </span>
                </div>
                <p className="mt-1 max-w-3xl text-xs text-ink-muted">{t(selectedResource.descriptionKey)}</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {filterChips.slice(0, 3).map((chip) => (
                    <span key={chip} className="max-w-[18rem] truncate rounded-full border border-line bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-muted" title={chip}>{chip}</span>
                  ))}
                  {filterChips.length > 3 && (
                    <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-muted">+{filterChips.length - 3}</span>
                  )}
                  {filterChips.length === 0 && (
                    <span className="rounded-full border border-dashed border-line bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-faint">{t('module.reportsHeaderAllData')}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={state.reload} loading={state.status === 'loading'} title={t('module.reportsHeaderRefresh')} aria-label={t('module.reportsHeaderRefresh')}>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="hidden lg:inline-flex"
                  onClick={() => setRailCollapsed((value) => !value)}
                  title={railCollapsed ? t('module.reportsHeaderShowRail') : t('module.reportsHeaderHideRail')}
                  aria-label={railCollapsed ? t('module.reportsHeaderShowRail') : t('module.reportsHeaderHideRail')}
                >
                  {railCollapsed ? <PanelLeftOpen className="h-4 w-4" aria-hidden="true" /> : <PanelLeftClose className="h-4 w-4" aria-hidden="true" />}
                </Button>
              </div>
            </div>
          </header>

          <section className="report-print-only rounded-xl border border-brand/30 bg-surface p-5" aria-hidden="true">
            <div className="border-b-2 border-brand pb-3 text-center">
              <p className="text-sm font-semibold text-brand">AssetX Enterprise Platform</p>
              <h1 className="mt-1 text-2xl font-bold text-ink">{t('module.reportsPrintTitle')}</h1>
              <p className="mt-1 text-sm text-ink-muted">{t('module.reportsPrintSubtitle')}</p>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
              <div><span className="font-semibold text-ink">{t('module.reportsPrintSource')}:</span> {t(selectedResource.labelKey)}</div>
              <div><span className="font-semibold text-ink">{t('module.reportsPrintFormat')}:</span> {t(`module.reportsFormat.${format}`)}</div>
              <div><span className="font-semibold text-ink">{t('module.reportsOrientation')}:</span> {t(`module.reportsOrientation.${orientation}`)}</div>
              <div><span className="font-semibold text-ink">{t('module.reportsPrintLimit')}:</span> {Number(limit || 0).toLocaleString(intlLocale(locale))}</div>
              <div><span className="font-semibold text-ink">{t('module.reportsPrintGeneratedAt')}:</span> {printGeneratedAt}</div>
            </div>
            <div className="mt-3 border-t border-line pt-3 text-sm">
              <span className="font-semibold text-ink">{t('module.reportsProfile')}:</span> {selectedProfile ? t(selectedProfile.labelKey) : t('module.reportsNoProfile')}
              <span className="mx-2 text-ink-faint">·</span>
              <span className="font-semibold text-ink">{t('module.reportsSelectedColumns')}:</span> {selectedColumns.map((column) => column.label).join(' · ')}
            </div>
          </section>

          <div className={cn('print-hide mt-4 grid items-start gap-4', railCollapsed ? 'lg:grid-cols-1' : 'lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[16rem_minmax(0,1fr)]')}>
            {!railCollapsed && <ReportRail items={availableResources} selected={resource} counts={reportCounts} onSelect={selectReport} />}

            <div className="min-w-0">
              <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                <div className="px-2 pt-1">
                  <Tabs items={workspaceTabs} value={activeTab} onChange={setActiveTab} />
                </div>
                <div id={`panel-${activeTab}`} role="tabpanel" aria-labelledby={`tab-${activeTab}`} className="p-3 md:p-4 xl:p-5">
                  {activeTab === 'overview' && (
                    <AsyncBoundary state={state}>
                      {(data) => {
                        const activeRate = data.total_assets > 0 ? Math.round((data.active_assets / data.total_assets) * 100) : 0;
                        const assignedRate = data.total_assets > 0 ? Math.round((data.assigned_assets / data.total_assets) * 100) : 0;
                        return (
                          <div className="space-y-4">
                            <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
                              <KpiCard label={t('module.reportsTotal')} value={data.total_assets.toLocaleString(intlLocale(locale))} icon={Layers3} tone="info" />
                              <KpiCard label={t('module.reportsActive')} value={data.active_assets.toLocaleString(intlLocale(locale))} icon={CircleCheckBig} tone="success" />
                              <KpiCard label={t('assetDashboard.assigned')} value={data.assigned_assets.toLocaleString(intlLocale(locale))} icon={Users} tone="brand" />
                              <KpiCard label={t('assetDashboard.maintenance')} value={data.maintenance_assets.toLocaleString(intlLocale(locale))} icon={Wrench} tone="warning" />
                              <KpiCard label={t('assetDashboard.disposed')} value={data.disposed_assets.toLocaleString(intlLocale(locale))} icon={PackageCheck} tone="danger" />
                              <KpiCard label={t('assetDashboard.archived')} value={data.archived_assets.toLocaleString(intlLocale(locale))} icon={Archive} tone="neutral" />
                            </div>

                            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(18rem,0.75fr)]">
                              <div className="space-y-4">
                                <Card className="border-info/20 bg-gradient-to-br from-info/5 via-surface to-surface" aria-live="polite">
                                  <CardBody className="space-y-3">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                      <div className="flex items-start gap-3">
                                        <span className="rounded-xl bg-info/10 p-2.5 text-info"><BrainCircuit className="h-5 w-5" aria-hidden="true" /></span>
                                        <div>
                                          <p className="font-semibold text-ink">{t('module.reportsAiTitle')}</p>
                                          <p className="mt-1 text-xs text-ink-muted">{t('module.reportsAiDescription')}</p>
                                        </div>
                                      </div>
                                      <Button variant="secondary" size="sm" onClick={() => void generateAiSummary()} loading={aiGenerating} disabled={!canUseAi || !aiResourceSupported} title={!canUseAi ? t('module.reportsAiDisabled') : undefined}>
                                        <BrainCircuit className="h-4 w-4" aria-hidden="true" />
                                        {aiGenerating ? t('module.reportsAiGenerating') : t('module.reportsAiGenerate')}
                                      </Button>
                                    </div>
                                    {!canUseAi ? (
                                      <p className="rounded-lg border border-dashed border-line px-3 py-3 text-sm text-ink-muted">{t('module.reportsAiDisabled')}</p>
                                    ) : !aiResourceSupported ? (
                                      <p className="rounded-lg border border-dashed border-line px-3 py-3 text-sm text-ink-muted">{t('module.reportsAiUnavailable')}</p>
                                    ) : aiSummary ? (
                                      <div className="space-y-3">
                                        <div className="rounded-xl border border-info/20 bg-info/5 p-3">
                                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                            <span className="text-xs font-semibold text-info">{aiSummary.source === 'llm' ? t('module.reportsAiLlm') : t('module.reportsAiDeterministic')}</span>
                                            <span className="text-xs text-ink-muted">{t('module.reportsAiConfidence')}: {Math.round(aiSummary.confidence * 100).toLocaleString(intlLocale(locale))}%</span>
                                          </div>
                                          <p className="text-sm leading-7 text-ink">{aiSummary.summary}</p>
                                        </div>
                                        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                                          <div><p className="mb-1 text-xs font-semibold text-ink">{t('module.reportsAiFindings')}</p><ul className="space-y-1 text-xs text-ink-muted">{aiSummary.key_findings.map((item, index) => <li key={`finding-${index}`} className="rounded-lg bg-surface-muted/50 px-2 py-1.5">{item}</li>)}</ul></div>
                                          <div><p className="mb-1 text-xs font-semibold text-ink">{t('module.reportsAiWarnings')}</p><ul className="space-y-1 text-xs text-ink-muted">{aiSummary.warnings.length > 0 ? aiSummary.warnings.map((item, index) => <li key={`warning-${index}`} className="rounded-lg bg-warning/10 px-2 py-1.5">{item}</li>) : <li className="rounded-lg bg-surface-muted/50 px-2 py-1.5">—</li>}</ul></div>
                                          <div><p className="mb-1 text-xs font-semibold text-ink">{t('module.reportsAiEvidence')}</p><ul className="space-y-1 text-xs text-ink-muted">{aiSummary.evidence.map((item, index) => <li key={`evidence-${index}`} className="rounded-lg bg-surface-muted/50 px-2 py-1.5 font-mono">{item}</li>)}</ul></div>
                                        </div>
                                      </div>
                                    ) : (
                                      <p className="rounded-lg border border-dashed border-line px-3 py-3 text-sm text-ink-muted">{t('module.reportsAiUnavailable')}</p>
                                    )}
                                  </CardBody>
                                </Card>

                                <div className="grid gap-4 sm:grid-cols-2">
                                  <DistributionPanel
                                    title={t('assetDashboard.byCategory')}
                                    subtitle={t('assetDashboard.currentStateMix')}
                                    buckets={data.by_category}
                                    icon={Layers3}
                                    emptyLabel={t('states.emptyDescription')}
                                  />
                                  <DistributionPanel
                                    title={t('assetDashboard.byLocation')}
                                    subtitle={t('assetDashboard.currentStateMix')}
                                    buckets={data.by_location}
                                    icon={MapPin}
                                    emptyLabel={t('states.emptyDescription')}
                                  />
                                </div>
                              </div>

                              <div className="space-y-4">
                                <LifecyclePanel
                                  title={t('assetDashboard.lifecycleDistribution')}
                                  subtitle={t('assetDashboard.distribution')}
                                  buckets={data.lifecycle_distribution}
                                  emptyLabel={t('states.emptyDescription')}
                                />

                                <Card>
                                  <CardHeader title={t('module.reportsExportSummary')} />
                                  <CardBody className="space-y-3">
                                    <dl className="space-y-2 text-xs">
                                      <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsResource')}</dt><dd className="truncate font-medium text-ink">{t(selectedResource.labelKey)}</dd></div>
                                      <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsFormat')}</dt><dd className="font-medium text-ink">{t(`module.reportsFormat.${format}`)}</dd></div>
                                      <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsOrientation')}</dt><dd className="font-medium text-ink">{t(`module.reportsOrientation.${orientation}`)}</dd></div>
                                      <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsExportFilters')}</dt><dd className="font-medium text-ink">{activeFilterCount}</dd></div>
                                      <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsSelectedColumns')}</dt><dd className="font-medium text-ink">{designerResource ? selectedColumns.length : '—'}</dd></div>
                                      <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsLimit')}</dt><dd className="font-medium text-ink">{Number(limit || 0).toLocaleString(intlLocale(locale))}</dd></div>
                                    </dl>
                                    <p className="text-[11px] text-ink-faint">{activeRate}% {t('module.reportsActive').toLowerCase()} · {assignedRate}% {t('assetDashboard.assigned').toLowerCase()}</p>
                                    <div className="flex flex-wrap gap-2">
                                      <Button size="sm" variant="secondary" onClick={() => setActiveTab('filters')}><ListFilter className="h-4 w-4" aria-hidden="true" />{t('module.reportsTabFilters')}</Button>
                                      <Button size="sm" variant="primary" onClick={() => void viewReport()} loading={preview.status === 'loading'} disabled={!canPreview}><FileSearch className="h-4 w-4" aria-hidden="true" />{t('module.reportsTabPreview')}</Button>
                                    </div>
                                  </CardBody>
                                </Card>
                              </div>
                            </div>
                          </div>
                        );
                      }}
                    </AsyncBoundary>
                  )}

                  {activeTab === 'filters' && (
                    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem] xl:items-start">
                      <Card>
                        <CardHeader
                          title={t('module.reportsFiltersTitle')}
                          subtitle={t('module.reportsFiltersDesc')}
                          actions={<span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-semibold tabular-nums text-ink-muted">{activeFilterCount}</span>}
                        />
                        <CardBody className="space-y-4">
                          {filterKeys.length === 0 ? (
                            <p className="rounded-xl border border-dashed border-line bg-surface-muted/40 px-4 py-8 text-center text-sm text-ink-muted">{t('module.reportsNoFilters')}</p>
                          ) : (
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                              {has('location') && (
                                <Field label={t('rc.f.location')} hint={t('rc.f.locationHint')}>
                                  <SearchableSelect options={locations} value={filterForm.location_id || null} placeholder={t('rc.all')} onChange={(value) => setFilterForm((current) => ({ ...current, location_id: value ?? '', location_from_id: '', location_to_id: '', group: value && !current.location_id ? true : current.group }))} />
                                </Field>
                              )}
                              {has('range') && (
                                <>
                                  <Field label={t('rc.f.locationFrom')} hint={t('rc.f.locationRangeHint')}>
                                    <SearchableSelect options={locations} value={filterForm.location_from_id || null} placeholder={t('rc.all')} onChange={(value) => setFilterForm((current) => ({ ...current, location_from_id: value ?? '', location_id: '', group: value && !current.location_from_id && !current.location_to_id && !current.location_id ? true : current.group }))} />
                                  </Field>
                                  <Field label={t('rc.f.locationTo')}>
                                    <SearchableSelect options={locations} value={filterForm.location_to_id || null} placeholder={t('rc.all')} onChange={(value) => setFilterForm((current) => ({ ...current, location_to_id: value ?? '', location_id: '', group: value && !current.location_from_id && !current.location_to_id && !current.location_id ? true : current.group }))} />
                                  </Field>
                                </>
                              )}
                              {has('scope') && (
                                <Field label={t('rc.f.scope')}>
                                  <Select value={filterForm.location_scope} onChange={(event) => setFilter('location_scope', event.target.value as FilterForm['location_scope'])}>
                                    <option value="">{t('rc.scope.all')}</option>
                                    <option value="main">{t('rc.scope.main')}</option>
                                    <option value="sub">{t('rc.scope.sub')}</option>
                                  </Select>
                                </Field>
                              )}
                              {has('category') && (
                                <Field label={t('rc.f.category')}>
                                  <SearchableSelect options={categories} value={filterForm.category_id || null} placeholder={t('rc.all')} onChange={(value) => setFilter('category_id', value ?? '')} />
                                </Field>
                              )}
                              {has('status') && (
                                <Field label={t('rc.f.status')}>
                                  <SearchableSelect options={statuses.map((option) => ({ ...option, label: label(option.label) }))} value={filterForm.status_id || null} placeholder={t('rc.all')} onChange={(value) => setFilter('status_id', value ?? '')} />
                                </Field>
                              )}
                              {has('employee') && (
                                <Field label={t('rc.f.employee')}>
                                  <SearchableSelect options={[{ value: NO_EMPLOYEE, label: t('rc.employee.none') }, ...employees]} value={filterForm.employee_id || null} placeholder={t('rc.all')} onChange={(value) => setFilter('employee_id', value ?? '')} />
                                </Field>
                              )}
                              {has('search') && (
                                <Field label={t('rc.f.search')}>
                                  <Input value={filterForm.q} maxLength={100} onChange={(event) => setFilter('q', event.target.value)} aria-label={t('rc.f.search')} />
                                </Field>
                              )}
                              {has('sort') && (
                                <>
                                  <Field label={t('rc.f.sortBy')}>
                                    <Select value={filterForm.sort_by} onChange={(event) => setFilter('sort_by', event.target.value as FilterForm['sort_by'])}>
                                      <option value="">{t('rc.sort.none')}</option>
                                      {SORT_KEYS.map((key) => <option key={key} value={key}>{t(`rc.sort.${key}`)}</option>)}
                                    </Select>
                                  </Field>
                                  <Field label={t('rc.f.sortDir')}>
                                    <Select value={filterForm.sort_dir} disabled={!filterForm.sort_by} onChange={(event) => setFilter('sort_dir', event.target.value as 'asc' | 'desc')}>
                                      <option value="asc">{t('rc.dir.asc')}</option>
                                      <option value="desc">{t('rc.dir.desc')}</option>
                                    </Select>
                                  </Field>
                                </>
                              )}
                              {has('days') && isDataQualityResource(resource) && (
                                <Field label={t('rc.f.days')} hint={t(`rc.f.days.${resource}Hint`)}>
                                  <Input
                                    inputMode="numeric"
                                    dir="ltr"
                                    value={filterForm.days}
                                    placeholder={String(DEFAULT_DAYS[resource] ?? '')}
                                    onChange={(event) => setFilter('days', event.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                                    aria-label={t('rc.f.days')}
                                  />
                                </Field>
                              )}
                              {has('blank') && (
                                <Field label={t('rc.f.blankRows')} hint={t('rc.f.blankRowsHint')}>
                                  <Input inputMode="numeric" value={filterForm.blank_rows} onChange={(event) => setFilter('blank_rows', event.target.value.replace(/[^0-9]/g, '').slice(0, 3))} aria-label={t('rc.f.blankRows')} />
                                </Field>
                              )}
                            </div>
                          )}
                          {has('group') && (
                            <Switch
                              checked={groupByLocation}
                              disabled={grouping.length > 0}
                              onChange={(next) => setFilter('group', next)}
                              label={t('rc.f.groupByLocation')}
                              description={grouping.length > 0 ? t('rc.f.groupDisabled') : t('rc.f.groupByLocationHint')}
                            />
                          )}
                          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
                            {canPreview && (
                              <Button variant="primary" loading={preview.status === 'loading'} onClick={() => void viewReport()}>
                                <FileSearch className="h-4 w-4" aria-hidden="true" /> {t('module.reportsApplyView')}
                              </Button>
                            )}
                            <Button variant="secondary" onClick={resetFilters} disabled={filterKeys.length === 0}>
                              <RotateCcw className="h-4 w-4" aria-hidden="true" /> {t('rc.reset')}
                            </Button>
                            {!canPreview && <p className="text-xs text-ink-faint">{t('module.reportsNoPreview')}</p>}
                          </div>
                        </CardBody>
                      </Card>

                      <Card>
                        <CardHeader title={t('module.reportsActiveFiltersTitle')} />
                        <CardBody className="space-y-3">
                          {filterChips.length === 0 ? (
                            <p className="rounded-xl border border-dashed border-line bg-surface-muted/40 px-3 py-4 text-center text-xs text-ink-muted">{t('module.reportsNoActiveFilters')}</p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {filterChips.map((chip) => <span key={chip} className="rounded-full border border-line bg-surface-muted/50 px-2 py-1 text-[10px] font-medium text-ink-muted">{chip}</span>)}
                            </div>
                          )}
                          <div className="space-y-1.5 rounded-xl bg-surface-muted/50 p-3 text-xs text-ink-muted">
                            <p>{t('module.reportsSelectedColumns')}: {designerResource ? selectedColumns.length : '—'}</p>
                            <p>{t('module.reportsFormat')}: {t(`module.reportsFormat.${format}`)}</p>
                            <p>{t('module.reportsOrientation')}: {t(`module.reportsOrientation.${orientation}`)}</p>
                          </div>
                        </CardBody>
                      </Card>
                    </div>
                  )}

                  {activeTab === 'preview' && (
                    !canPreview ? (
                      <Card>
                        <CardBody className="py-12 text-center">
                          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-surface-muted text-ink-muted"><FileSearch className="h-6 w-6" aria-hidden="true" /></span>
                          <p className="mx-auto mt-3 max-w-md text-sm text-ink-muted">{t('module.reportsNoPreview')}</p>
                          <Button className="mt-4" variant="secondary" onClick={() => setActiveTab('export')}><Download className="h-4 w-4" aria-hidden="true" />{t('module.reportsTabExport')}</Button>
                        </CardBody>
                      </Card>
                    ) : preview.status === 'idle' ? (
                      <Card>
                        <CardBody className="py-12 text-center">
                          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-brand-soft text-brand"><FileSearch className="h-6 w-6" aria-hidden="true" /></span>
                          <h2 className="mt-3 text-base font-semibold text-ink">{t('module.reportsPreviewEmptyTitle')}</h2>
                          <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{t('module.reportsPreviewEmptyDesc')}</p>
                          <div className="mt-4 flex flex-wrap justify-center gap-2">
                            <Button variant="primary" onClick={() => void viewReport()}><Eye className="h-4 w-4" aria-hidden="true" />{t('rc.view')}</Button>
                            <Button variant="secondary" onClick={() => setActiveTab('filters')}><ListFilter className="h-4 w-4" aria-hidden="true" />{t('module.reportsTabFilters')}</Button>
                          </div>
                          <div className="mx-auto mt-4 flex max-w-2xl flex-wrap justify-center gap-1.5">
                            {filterChips.length === 0 ? <span className="text-[11px] text-ink-faint">{t('module.reportsHeaderAllData')}</span> : filterChips.map((chip) => <span key={chip} className="rounded-full border border-line bg-surface-muted/50 px-2 py-0.5 text-[10px] text-ink-muted">{chip}</span>)}
                          </div>
                        </CardBody>
                      </Card>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-1.5">
                            {filterChips.length === 0 ? <span className="text-[11px] text-ink-faint">{t('module.reportsHeaderAllData')}</span> : filterChips.map((chip) => <span key={chip} className="rounded-full border border-line bg-surface-muted/50 px-2 py-0.5 text-[10px] text-ink-muted">{chip}</span>)}
                          </div>
                          <Button variant="ghost" size="sm" onClick={() => void viewReport()} loading={preview.status === 'loading'}>
                            <RefreshCw className="h-4 w-4" aria-hidden="true" /> {t('module.reportsPreviewRefresh')}
                          </Button>
                        </div>
                        <ReportPreviewCard state={preview} orientation={preview.status === 'ready' ? preview.data.orientation ?? orientation : orientation} onRetry={() => void viewReport()} layout={layout} />
                      </div>
                    )
                  )}

                  {activeTab === 'layout' && (
                    !designerResource ? (
                      <Card>
                        <CardBody className="py-12 text-center">
                          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-surface-muted text-ink-muted"><Columns3 className="h-6 w-6" aria-hidden="true" /></span>
                          <p className="mx-auto mt-3 max-w-md text-sm text-ink-muted">{t('module.reportsFixedLayout')}</p>
                          <Button className="mt-4" variant="secondary" onClick={() => setActiveTab('export')}><Download className="h-4 w-4" aria-hidden="true" />{t('module.reportsTabExport')}</Button>
                        </CardBody>
                      </Card>
                    ) : (
                      <div className="space-y-4">
                        <Card>
                          <CardHeader title={t('module.reportsDesignerTitle')} subtitle={t('module.reportsDesignerDesc')} actions={<Columns3 className="h-4 w-4 text-brand" aria-hidden="true" />} />
                          <CardBody className="space-y-4">
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                              {designerResource === 'assets' && (
                                <Field label={t('module.reportsProfile')} hint={selectedProfile ? t(selectedProfile.descriptionKey) : t('module.reportsProfileHint')}>
                                  <Select value={profile} onChange={(event) => applyProfile(event.target.value as ReportProfileId | '')} aria-label={t('module.reportsProfile')}>
                                    <option value="">{t('module.reportsNoProfile')}</option>
                                    {REPORT_PROFILES.map((item) => <option key={item.value} value={item.value}>{t(item.labelKey)}</option>)}
                                  </Select>
                                </Field>
                              )}
                              <div className="rounded-lg border border-line bg-surface-muted/30 px-3 py-2 text-sm text-ink-muted">
                                <p className="font-medium text-ink">{t('module.reportsSelectedColumns')}: {selectedColumns.length}</p>
                                <p className="mt-1 text-xs">{t('module.reportsColumnsHint')}</p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 md:col-span-2">
                                <Button variant="secondary" size="sm" onClick={saveLayout} title={t('module.reportsSaveLayout')} aria-label={t('module.reportsSaveLayout')}><Save className="h-4 w-4" aria-hidden="true" />{t('module.reportsSaveLayout')}</Button>
                                <Button variant="ghost" size="sm" onClick={restoreLayout} title={t('module.reportsLoadLayout')} aria-label={t('module.reportsLoadLayout')}><FolderOpen className="h-4 w-4" aria-hidden="true" />{t('module.reportsLoadLayout')}</Button>
                              </div>
                            </div>

                            {canViewDesigner && designer && (
                              <div className="space-y-3 rounded-xl border border-brand/25 bg-brand-soft/20 p-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div>
                                    <p className="text-sm font-semibold text-ink">{t('module.reportsLiveTitle')}</p>
                                    <p className="mt-1 text-xs text-ink-muted">{t('module.reportsLiveDesc')}</p>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    {preview.status !== 'ready' && (
                                      <Button variant="secondary" size="sm" onClick={() => void viewReport()} disabled={!canPreview}>
                                        <Eye className="h-4 w-4" aria-hidden="true" /> {t('module.reportsLivePreview')}
                                      </Button>
                                    )}
                                    {canEditDesigner ? (
                                      <Button variant="primary" size="sm" loading={layoutSaving} onClick={() => void saveServerLayout()}>
                                        <Save className="h-4 w-4" aria-hidden="true" /> {t('module.reportsLiveSave')}
                                      </Button>
                                    ) : (
                                      <span className="text-xs text-ink-muted">{t('module.reportsLiveReadOnly')}</span>
                                    )}
                                  </div>
                                </div>

                                {preview.status !== 'ready' && (
                                  <p className="rounded-lg border border-dashed border-line bg-surface px-3 py-2 text-xs text-ink-muted">{t('module.reportsLiveHint')}</p>
                                )}

                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                  <Field
                                    label={t('module.reportsLiveRowHeight')}
                                    hint={t('module.reportsLiveRowHeightHint').replace('{min}', String(MIN_ROW_HEIGHT_POINTS)).replace('{max}', String(MAX_ROW_HEIGHT_POINTS))}
                                  >
                                    <Input
                                      type="number"
                                      min={MIN_ROW_HEIGHT_POINTS}
                                      max={MAX_ROW_HEIGHT_POINTS}
                                      value={layout.rowHeight}
                                      disabled={!canEditDesigner}
                                      onChange={(event) => {
                                        const value = Number(event.target.value);
                                        if (!Number.isFinite(value)) return;
                                        setLayout((current) => ({ ...current, rowHeight: Math.min(MAX_ROW_HEIGHT_POINTS, Math.max(MIN_ROW_HEIGHT_POINTS, Math.round(value))) }));
                                      }}
                                    />
                                  </Field>
                                  <Field
                                    label={t('module.reportsLiveFontSize')}
                                    hint={t('module.reportsLiveFontSizeHint').replace('{min}', String(MIN_FONT_SIZE)).replace('{max}', String(MAX_FONT_SIZE))}
                                  >
                                    <Input
                                      type="number"
                                      min={MIN_FONT_SIZE}
                                      max={MAX_FONT_SIZE}
                                      value={layout.fontSize}
                                      disabled={!canEditDesigner}
                                      onChange={(event) => {
                                        const value = Number(event.target.value);
                                        if (!Number.isFinite(value)) return;
                                        setLayout((current) => ({ ...current, fontSize: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(value))) }));
                                      }}
                                    />
                                  </Field>
                                </div>

                                <div>
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-ink">{t('module.reportsLiveWidths')}</p>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-[11px] text-ink-muted">{t('module.reportsLiveWidthsHint')}</span>
                                      {canEditDesigner && (
                                        <>
                                          <Button variant="ghost" size="sm" onClick={() => setLayout((current) => ({ ...current, widths: {} }))}>{t('module.reportsLiveWidthReset')}</Button>
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            disabled={layoutColumns.length === 0}
                                            onClick={() => setLayout((current) => ({
                                              ...current,
                                              widths: Object.fromEntries(layoutColumns.map((column) => [column.key, Math.round((100 / layoutColumns.length) * 10) / 10])),
                                            }))}
                                          >
                                            {t('module.reportsLiveWidthEqual')}
                                          </Button>
                                          <Button variant="ghost" size="sm" onClick={() => setLayout(DEFAULT_LAYOUT)}>{t('module.reportsLiveResetAll')}</Button>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                  {layoutColumns.length === 0 ? (
                                    <p className="mt-2 rounded-lg border border-dashed border-line bg-surface px-3 py-3 text-center text-xs text-ink-muted">{t('module.reportsNoColumns')}</p>
                                  ) : (
                                    <>
                                      <div ref={widthBarRef} className="mt-2 flex h-10 w-full select-none overflow-hidden rounded-lg border border-line bg-surface">
                                        {layoutColumns.map((column, index) => (
                                          <div key={column.key} className="relative flex min-w-0 items-center justify-center border-e border-line last:border-e-0" style={{ width: `${layoutPercents[index] ?? 0}%` }}>
                                            <span className="truncate px-1 text-[10px] font-medium text-ink-muted" title={column.label}>{column.label}</span>
                                            {index < layoutColumns.length - 1 && canEditDesigner && (
                                              <button
                                                type="button"
                                                role="separator"
                                                aria-orientation="vertical"
                                                aria-label={`${column.label} — ${t('module.reportsLiveWidths')}`}
                                                className={`absolute top-0 z-10 h-full w-3 cursor-col-resize transition-colors hover:bg-brand/30 ${draggingDivider === index ? 'bg-brand/40' : ''}`}
                                                style={{ insetInlineEnd: -6, touchAction: 'none' }}
                                                onPointerDown={(event) => startWidthDrag(index, event)}
                                                onPointerMove={moveWidthDrag}
                                                onPointerUp={endWidthDrag}
                                                onPointerCancel={endWidthDrag}
                                              />
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                                        {layoutColumns.map((column) => (
                                          <label key={column.key} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2 py-1 text-xs">
                                            <span className="min-w-0 flex-1 truncate text-ink" title={column.label}>{column.label}</span>
                                            <Input
                                              inputMode="numeric"
                                              className="w-16 text-center"
                                              value={layout.widths[column.key] === undefined ? '' : String(layout.widths[column.key])}
                                              placeholder={t('module.reportsLiveWidthAuto')}
                                              disabled={!canEditDesigner}
                                              onChange={(event) => setColumnWidth(column.key, event.target.value)}
                                              aria-label={column.label}
                                            />
                                            <span className="text-ink-muted">%</span>
                                          </label>
                                        ))}
                                      </div>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}
                          </CardBody>
                        </Card>

                        <details open className="rounded-2xl border border-line bg-surface shadow-card">
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                            <span className="flex items-center gap-2 text-sm font-semibold text-ink"><Columns3 className="h-4 w-4 text-brand" aria-hidden="true" />{t('module.reportsSectionColumns')}</span>
                            <span className="text-xs font-medium text-ink-muted">{selectedColumns.length}</span>
                          </summary>
                          <div className="grid gap-4 border-t border-line p-4 xl:grid-cols-2">
                            <div className="rounded-xl border border-line bg-surface-muted/20 p-3">
                              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-ink">{t('module.reportsAvailableColumns')}</p>
                                <div className="flex items-center gap-1">
                                  <Button variant="ghost" size="sm" onClick={() => { setProfile(''); setSelectedColumns(columnCatalog.map((option, index) => ({ key: option.key, label: t(option.labelKey), order: index + 1 }))); }}>{t('module.reportsSelectAllColumns')}</Button>
                                  <Button variant="ghost" size="sm" onClick={() => { setProfile(''); setSelectedColumns([]); }}>{t('module.reportsClearColumns')}</Button>
                                  <span className="text-xs text-ink-muted">{columnCatalog.length}</span>
                                </div>
                              </div>
                              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                                {columnCatalog.map((option) => {
                                  const isSelected = selectedColumns.some((column) => column.key === option.key);
                                  return (
                                    <button
                                      key={option.key}
                                      type="button"
                                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-start text-sm transition-colors ${isSelected ? 'border-brand/40 bg-brand/10 text-brand' : 'border-line bg-surface hover:bg-surface-muted'}`}
                                      onClick={() => toggleColumn(option)}
                                      aria-pressed={isSelected}
                                    >
                                      {isSelected ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Columns3 className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />}
                                      <span className="truncate">{t(option.labelKey)}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="rounded-xl border border-line bg-surface-muted/20 p-3">
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-ink">{t('module.reportsColumnOrder')}</p>
                                <span className="text-xs text-ink-muted">{t('module.reportsColumnOrderHint')}</span>
                              </div>
                              {selectedColumns.length === 0 ? (
                                <p className="rounded-lg border border-dashed border-line px-3 py-5 text-center text-sm text-ink-muted">{t('module.reportsNoColumns')}</p>
                              ) : (
                                <div className="space-y-1">
                                  {selectedColumns.map((column, index) => (
                                    <div key={column.key} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2 py-1.5">
                                      <span className="w-6 text-center text-xs font-semibold text-ink-muted">{index + 1}</span>
                                      <span className="min-w-0 flex-1 truncate text-sm text-ink">{column.label}</span>
                                      <Button variant="ghost" size="sm" disabled={index === 0} title={t('module.reportsMoveColumnUp')} aria-label={t('module.reportsMoveColumnUp')} onClick={() => moveColumn(index, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                                      <Button variant="ghost" size="sm" disabled={index === selectedColumns.length - 1} title={t('module.reportsMoveColumnDown')} aria-label={t('module.reportsMoveColumnDown')} onClick={() => moveColumn(index, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                                      <Button variant="ghost" size="sm" title={t('module.reportsRemoveColumn')} aria-label={t('module.reportsRemoveColumn')} onClick={() => toggleColumn({ ...column, labelKey: '' })}><X className="h-3.5 w-3.5 text-danger" /></Button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </details>

                        <details className="rounded-2xl border border-line bg-surface shadow-card">
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                            <span className="flex items-center gap-2 text-sm font-semibold text-ink"><ListFilter className="h-4 w-4 text-brand" aria-hidden="true" />{t('module.reportsSectionRules')}</span>
                            <span className="text-xs font-medium text-ink-muted">{sorting.length + grouping.length}</span>
                          </summary>
                          <div className="grid gap-4 border-t border-line p-4 xl:grid-cols-2">
                            <div className="rounded-xl border border-line bg-surface-muted/20 p-3">
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-ink">{t('module.reportsSorting')}</p>
                                <Button variant="ghost" size="sm" onClick={addSorting} title={t('module.reportsAddSorting')} aria-label={t('module.reportsAddSorting')}><Plus className="h-4 w-4" /></Button>
                              </div>
                              {sorting.length === 0 ? <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-ink-muted">{t('module.reportsNoSorting')}</p> : (
                                <div className="space-y-2">
                                  {sorting.map((rule, index) => (
                                    <div key={`${rule.field}-${index}`} className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
                                      <Select value={rule.field} onChange={(event) => updateSorting(index, { field: event.target.value })} aria-label={t('module.reportsSortField')}>
                                        {columnCatalog.map((option) => <option key={option.key} value={option.key}>{t(option.labelKey)}</option>)}
                                      </Select>
                                      <Select value={rule.dir} onChange={(event) => updateSorting(index, { dir: event.target.value as ReportSort['dir'] })} aria-label={t('module.reportsDirection')}>
                                        <option value="asc">{t('module.reportsAscending')}</option>
                                        <option value="desc">{t('module.reportsDescending')}</option>
                                      </Select>
                                      <Button variant="ghost" size="sm" onClick={() => setSorting((current) => current.filter((_, itemIndex) => itemIndex !== index))} title={t('module.reportsRemoveColumn')} aria-label={t('module.reportsRemoveColumn')}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="rounded-xl border border-line bg-surface-muted/20 p-3">
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-ink">{t('module.reportsGrouping')}</p>
                                <Button variant="ghost" size="sm" onClick={addGrouping} title={t('module.reportsAddGrouping')} aria-label={t('module.reportsAddGrouping')}><Plus className="h-4 w-4" /></Button>
                              </div>
                              {grouping.length === 0 ? <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-ink-muted">{t('module.reportsNoGrouping')}</p> : (
                                <div className="space-y-2">
                                  {grouping.map((rule, index) => (
                                    <div key={`${rule.field}-${index}`} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                                      <Select value={rule.field} onChange={(event) => updateGrouping(index, { field: event.target.value })} aria-label={t('module.reportsGroupField')}>
                                        {columnCatalog.map((option) => <option key={option.key} value={option.key}>{t(option.labelKey)}</option>)}
                                      </Select>
                                      <Select value={rule.aggregate ?? 'count'} onChange={(event) => { const aggregate = event.target.value as ReportAggregation; updateGrouping(index, { aggregate, valueField: aggregate === 'count' ? undefined : rule.valueField }); }} aria-label={t('module.reportsAggregate')}>
                                        {REPORT_AGGREGATIONS.map((aggregate) => <option key={aggregate} value={aggregate}>{t(`module.reportsAggregation.${aggregate}`)}</option>)}
                                      </Select>
                                      <Select value={rule.valueField ?? ''} disabled={(rule.aggregate ?? 'count') === 'count'} onChange={(event) => updateGrouping(index, { valueField: event.target.value || undefined })} aria-label={t('module.reportsValueField')}>
                                        <option value="">{t('module.reportsValueField')}</option>
                                        {columnCatalog.map((option) => <option key={option.key} value={option.key}>{t(option.labelKey)}</option>)}
                                      </Select>
                                      <Button variant="ghost" size="sm" onClick={() => setGrouping((current) => current.filter((_, itemIndex) => itemIndex !== index))} title={t('module.reportsRemoveColumn')} aria-label={t('module.reportsRemoveColumn')}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </details>

                        <details className="rounded-2xl border border-line bg-surface shadow-card">
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                            <span className="flex items-center gap-2 text-sm font-semibold text-ink"><Save className="h-4 w-4 text-brand" aria-hidden="true" />{t('module.reportsSectionTemplates')}</span>
                            <span className="text-xs font-medium text-ink-muted">{templates.length}</span>
                          </summary>
                          <div className="border-t border-line p-4">
                            <div className="rounded-xl border border-brand/20 bg-brand-soft/20 p-3">
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                  <p className="text-sm font-semibold text-ink">{t('module.reportsTemplates')}</p>
                                  <p className="mt-1 text-xs text-ink-muted">{t('module.reportsTemplateSharedHint')}</p>
                                </div>
                                {templates.length > 0 && <span className="text-xs text-ink-muted">{templates.length}</span>}
                              </div>
                              {canCreateTemplates && (
                                <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-4">
                                  <Field label={t('module.reportsTemplateName')}>
                                    <Input value={templateName} onChange={(event) => setTemplateName(event.target.value)} aria-label={t('module.reportsTemplateName')} />
                                  </Field>
                                  <Field label={t('module.reportsTemplateDescription')}>
                                    <Input value={templateDescription} onChange={(event) => setTemplateDescription(event.target.value)} aria-label={t('module.reportsTemplateDescription')} />
                                  </Field>
                                  <div className="self-end rounded-lg border border-line bg-surface px-3 py-2">
                                    <Switch checked={templateShared} onChange={setTemplateShared} label={t('module.reportsTemplateShared')} />
                                  </div>
                                  <Button variant="primary" size="sm" className="self-end" loading={templateSaving} onClick={() => void saveTemplate()}><Save className="h-4 w-4" aria-hidden="true" />{t('module.reportsSaveTemplate')}</Button>
                                </div>
                              )}
                              <div className="mt-3 space-y-2">
                                {templatesLoading ? <p className="text-xs text-ink-muted">{t('common.loading')}</p> : templates.length === 0 ? <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-ink-muted">{t('module.reportsNoTemplates')}</p> : templates.map((template) => (
                                  <div key={template.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-sm font-medium text-ink">{template.name}{template.is_shared ? <span className="ms-2 text-xs font-normal text-brand">· {t('module.reportsTemplateShared')}</span> : null}</p>
                                      {template.description && <p className="truncate text-xs text-ink-muted">{template.description}</p>}
                                    </div>
                                    <Button variant="secondary" size="sm" onClick={() => loadTemplate(template)} title={t('module.reportsLoadTemplate')} aria-label={t('module.reportsLoadTemplate')}><FolderOpen className="h-4 w-4" aria-hidden="true" />{t('module.reportsLoadTemplate')}</Button>
                                    {canDeleteTemplates && template.created_by === session?.user.id && <Button variant="ghost" size="sm" loading={templateDeleting === template.id} onClick={() => void removeTemplate(template)} title={t('module.reportsDeleteTemplate')} aria-label={t('module.reportsDeleteTemplate')}><Trash2 className="h-4 w-4 text-danger" /></Button>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </details>
                      </div>
                    )
                  )}

                  {activeTab === 'export' && (
                    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
                      <Card>
                        <CardHeader title={t('module.reportsExportSettings')} subtitle={t('module.reportsExportDesc')} actions={<Download className="h-4 w-4 text-brand" aria-hidden="true" />} />
                        <CardBody className="space-y-4">
                          <div className="grid gap-4 md:grid-cols-2">
                            <div>
                              <p className="mb-2 text-xs font-semibold text-ink">{t('module.reportsFormat')}</p>
                              <SegmentedControl
                                ariaLabel={t('module.reportsFormat')}
                                value={format}
                                onChange={setFormat}
                                options={REPORT_FORMATS.map((item) => ({ value: item, label: t(`module.reportsFormat.${item}`) }))}
                              />
                            </div>
                            <div>
                              <p className="mb-2 text-xs font-semibold text-ink">{t('module.reportsOrientation')}</p>
                              <SegmentedControl
                                ariaLabel={t('module.reportsOrientation')}
                                value={orientation}
                                onChange={setOrientation}
                                options={REPORT_ORIENTATIONS.map((item) => ({ value: item, label: t(`module.reportsOrientation.${item}`) }))}
                              />
                            </div>
                          </div>
                          <Field label={t('module.reportsLimit')} hint={t('module.reportsLimitHint')}>
                            <Input type="number" min={1} max={100000} step={1} value={limit} onChange={(event) => setLimit(event.target.value)} aria-label={t('module.reportsLimit')} />
                          </Field>

                          <div className="rounded-xl border border-line bg-surface-muted/20 p-3">
                            <p className="text-xs font-semibold text-ink">{t('module.reportsExportFilters')}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {filterChips.length === 0 ? <span className="text-[11px] text-ink-faint">{t('module.reportsHeaderAllData')}</span> : filterChips.map((chip) => <span key={chip} className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10px] text-ink-muted">{chip}</span>)}
                            </div>
                          </div>

                          <div className="rounded-xl border border-line bg-surface-muted/20 p-3">
                            <p className="text-xs font-semibold text-ink">{t('module.reportsExportLayout')}</p>
                            <p className="mt-1 text-xs text-ink-muted">
                              {designerResource
                                ? `${selectedColumns.length} ${t('module.reportsSelectedColumns')} · ${selectedProfile ? t(selectedProfile.labelKey) : t('module.reportsNoProfile')} · ${layout.fontSize} pt · ${layout.rowHeight} pt`
                                : t('module.reportsFixedLayout')}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
                            <Button variant="primary" loading={exporting} onClick={() => void download()} disabled={!selectedResource}>
                              <Download className="h-4 w-4" aria-hidden="true" /> {t('module.reportsExportRun')}
                            </Button>
                            <Button variant="secondary" onClick={() => void printServerPdf()} disabled={!selectedResource}>
                              <Printer className="h-4 w-4" aria-hidden="true" /> {t('module.reportsExportPrint')}
                            </Button>
                            {canPreview && (
                              <Button variant="ghost" onClick={() => setActiveTab('preview')}>
                                <Eye className="h-4 w-4" aria-hidden="true" /> {t('module.reportsTabPreview')}
                              </Button>
                            )}
                          </div>
                        </CardBody>
                      </Card>

                      <Card>
                        <CardHeader title={t('module.reportsExportSummary')} />
                        <CardBody className="space-y-3">
                          <dl className="space-y-2 text-xs">
                            <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsResource')}</dt><dd className="truncate font-medium text-ink">{t(selectedResource.labelKey)}</dd></div>
                            <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsExportRows')}</dt><dd className="font-medium text-ink">{Number(limit || 0).toLocaleString(intlLocale(locale))}</dd></div>
                            <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsFormat')}</dt><dd className="font-medium text-ink">{t(`module.reportsFormat.${format}`)}</dd></div>
                            <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsOrientation')}</dt><dd className="font-medium text-ink">{t(`module.reportsOrientation.${orientation}`)}</dd></div>
                            <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsExportFilters')}</dt><dd className="font-medium text-ink">{activeFilterCount}</dd></div>
                            <div className="flex items-center justify-between gap-3"><dt className="text-ink-muted">{t('module.reportsSelectedColumns')}</dt><dd className="font-medium text-ink">{designerResource ? selectedColumns.length : '—'}</dd></div>
                          </dl>
                          <div className="rounded-lg bg-surface-muted/60 px-3 py-2 text-[10px] text-ink-muted">
                            <p className="font-semibold text-ink">{t('module.reportsExportFileName')}</p>
                            <p className="mt-1 break-all font-mono" dir="ltr">{exportFileName}</p>
                          </div>
                          {format === 'pdf' && aiSummary && <p className="rounded-lg bg-info/10 px-3 py-2 text-[10px] text-info">{t('module.reportsExportAiIncluded')}</p>}
                          <p className="text-[10px] leading-5 text-ink-faint">{t('module.reportsLimitHint')}</p>
                        </CardBody>
                      </Card>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <footer className="report-print-footer mt-6 text-xs text-ink-muted" aria-hidden="true">
            {t('module.reportsPrintFooter')} · {printGeneratedAt}
          </footer>
        </>
      )}
    </div>
  );
}
