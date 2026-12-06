/**
 * ReportMetaService — gathers the presentation context printed on a report:
 * organization name/logo (settings table, falling back to the tenant name),
 * who produced it, when, in which language, a one-line description of the
 * filters/sorting/grouping applied, and the Report Designer options (rows per
 * page, totals, row numbers). Read-only; no business logic.
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_DESIGNER, ReportDesignerSettings, ReportOrientation, SettingsService, decodeLogo, rowHeightPoints,
} from '../settings.service';
import { ExportColumn, ExportMeta, ExportResource } from '../../core/entities/export.entity';
import { ReportGroup, ReportSort } from '../../core/entities/report.entity';
import {
  AGGREGATE_NAMES, PROFILE_NAMES, RESOURCE_TITLES, ReportLang, columnLabel,
} from '../../core/constants/export-labels';
import { defaultColumnsFor } from '../../core/constants/report-catalog';
import { DatabasePort } from '../../core/ports/database.port';
import { DATABASE_PORT } from '../../core/ports/tokens';
import { loadNameMaps, nameOf, statusName } from './export-lookups';

/** Filters the report center can apply (the same names the export endpoints accept). */
export interface ReportFilterInput {
  location_id?: string;
  /** Explicit set of locations (field inventory plans). */
  location_ids?: string[];
  /** With location_ids: include every descendant of each selected location. */
  include_sub_locations?: boolean;
  /** Inclusive printed range: from/to location ids (tree order; descendants only with include_sub_locations). */
  location_from_id?: string;
  location_to_id?: string;
  location_scope?: 'main' | 'sub';
  category_id?: string;
  status_id?: string;
  employee_id?: string;
  no_employee?: boolean;
  q?: string;
  blank_rows?: number;
  group_by?: 'location' | 'employee';
  sort_by?: string;
  sort_dir?: 'asc' | 'desc';
  /** data-quality reports: days not seen (stale) or look-back window (movements) */
  days?: number;
}

export interface ReportMetaInput {
  tenantId: string;
  userName: string;
  resource: ExportResource;
  lang?: string;
  profile?: string;
  columns?: ExportColumn[];
  sorting?: ReportSort[];
  grouping?: ReportGroup[];
  filters?: ReportFilterInput;
  /** optional narrative (e.g. the AI summary) printed above the table */
  summary?: string;
  /** per-request page orientation; overrides the tenant setting when provided */
  orientation?: ReportOrientation;
}

const TEXT = {
  ar: {
    profile: 'النمط', grouped: 'التجميع', sorted: 'الترتيب', asc: 'تصاعدي', desc: 'تنازلي',
    location: 'الموقع', category: 'نوع الأصل', status: 'الحالة', employee: 'الموظف', noEmployee: 'الأصول غير المرتبطة بموظف',
    search: 'بحث', scope: 'نطاق المواقع', main: 'الرئيسية فقط', sub: 'الفرعية فقط', blank: 'صفوف فارغة إضافية', lines: 'سطر',
    locationFrom: 'من موقع', locationTo: 'إلى موقع',
    locationsSelected: 'مواقع مختارة', includingSub: 'شاملة الفروع',
    days: 'المدة (بالأيام)',
    sort: 'الترتيب حسب', groupByLocation: 'التجميع: حسب الموقع (رئيسي ← فرعي ← أصول)',
    groupByEmployee: 'التجميع: حسب الموظف (عهدته ثم الإجمالي)',
    sortKeys: {
      location: 'الموقع', category: 'نوع الأصل', name: 'اسم الأصل', status: 'الحالة', employee: 'الموظف', code: 'الرمز', price: 'السعر',
    } as Record<string, string>,
  },
  en: {
    profile: 'Profile', grouped: 'Grouped by', sorted: 'Sorted by', asc: 'asc', desc: 'desc',
    location: 'Location', category: 'Asset type', status: 'Status', employee: 'Custodian', noEmployee: 'Assets without a custodian',
    search: 'Search', scope: 'Locations', main: 'Main only', sub: 'Sub-locations only', blank: 'Extra blank rows', lines: 'lines',
    locationFrom: 'From location', locationTo: 'To location',
    locationsSelected: 'Selected locations', includingSub: 'including sub-locations',
    days: 'Period (days)',
    sort: 'Sort by', groupByLocation: 'Grouped by location (main → sub → assets)',
    groupByEmployee: 'Grouped by employee (custody then total)',
    sortKeys: {
      location: 'Location', category: 'Asset type', name: 'Asset name', status: 'Status', employee: 'Custodian', code: 'Code', price: 'Price',
    } as Record<string, string>,
  },
};

const TITLE_TEXT = {
  ar: { by: 'حسب', and: ' و', category: 'النوع', status: 'الحالة', employee: 'الموظف', location: 'الموقع', none: 'غير مرتبطة بموظف' },
  en: { by: 'by', and: ' & ', category: 'asset type', status: 'status', employee: 'custodian', location: 'location', none: 'no custodian' },
};

type Names = Awaited<ReturnType<typeof loadNameMaps>>;

@Injectable()
export class ReportMetaService {
  constructor(
    private readonly settings: SettingsService,
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
  ) {}

  async build(input: ReportMetaInput): Promise<ExportMeta> {
    const lang: ReportLang = input.lang === 'en' ? 'en' : 'ar';
    const { organizationName, logo, signatures, orientation } = await this.loadOrganization(input.tenantId);
    const signatureLabels = await this.loadSignatureLabels(input.tenantId, input.resource);
    const requestedOrientation = input.orientation ?? orientation;
    const designer = await this.loadDesigner(input.tenantId);
    const names = await this.namesFor(input);
    const filtersText = await this.describe(input, lang, names);
    const isForm = input.resource === 'inventory-form';
    return {
      resource: input.resource,
      title: this.titleFor(input, lang, names),
      ...(organizationName ? { organizationName } : {}),
      ...(logo ? { logo } : {}),
      userName: input.userName,
      ...(filtersText ? { filtersText } : {}),
      generatedAt: new Date().toISOString(),
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      orientation: requestedOrientation,
      ...(input.summary ? { summary: input.summary } : {}),
      ...(signatures ? { signatures: true } : {}),
      ...(signatureLabels ? { signatureLabels } : {}),
      ...(designer.rows_per_page > 0 ? { rowsPerPage: designer.rows_per_page } : {}),
      showTotals: isForm ? false : designer.show_totals,
      ...(designer.row_numbers ? { rowNumbers: true } : {}),
      ...(isForm ? { formMode: true } : {}),
      ...(designer.widths[input.resource] ? { columnWidths: designer.widths[input.resource] } : {}),
      ...(designer.row_heights[input.resource]
        ? { rowHeight: rowHeightPoints(designer.row_heights[input.resource]!) }
        : {}),
      ...(designer.font_sizes[input.resource] ? { fontSize: designer.font_sizes[input.resource] } : {}),
    };
  }

  /** The columns a report prints when the caller names none: the designer's choice, else the catalog defaults. */
  async defaultColumns(tenantId: string, resource: ExportResource): Promise<ExportColumn[] | undefined> {
    const designer = await this.loadDesigner(tenantId);
    const keys = defaultColumnsFor(resource, designer.columns[resource]);
    return keys?.map((key, order) => ({ key, order }));
  }

  private async loadDesigner(tenantId: string): Promise<ReportDesignerSettings> {
    try {
      return await this.settings.getDesigner(tenantId);
    } catch {
      return DEFAULT_DESIGNER;
    }
  }

  /** The organization's own signature labels for this report, if it saved any. */
  private async loadSignatureLabels(tenantId: string, resource: ExportResource): Promise<string[] | undefined> {
    try {
      const labels = await this.settings.getSignatureLabels(tenantId);
      const saved = labels[resource];
      return saved && saved.length > 0 ? saved : undefined;
    } catch {
      return undefined;
    }
  }

  private async loadOrganization(tenantId: string): Promise<{
    organizationName?: string; logo?: Buffer; signatures: boolean; orientation: ReportOrientation;
  }> {
    try {
      const settings = await this.settings.get(tenantId);
      const logo = settings.logo ? decodeLogo(settings.logo)?.bytes : undefined;
      return {
        organizationName: settings.organization_name || undefined,
        logo,
        signatures: settings.report_signatures,
        orientation: settings.report_orientation,
      };
    } catch {
      // The report header is cosmetic: never fail an export because of it.
      return { signatures: false, orientation: 'auto' };
    }
  }

  /** Id → name maps, loaded only when a filter needs a name to be printed. */
  private async namesFor(input: ReportMetaInput): Promise<Names | undefined> {
    const f = input.filters;
    if (!f || !(f.location_id || f.location_ids || f.location_from_id || f.location_to_id || f.category_id || f.status_id || f.employee_id)) return undefined;
    try {
      return await loadNameMaps(this.db, input.tenantId);
    } catch {
      return undefined;
    }
  }

  /**
   * The report title. The asset register is retitled after the filter chosen
   * ("by asset type: Laptop", "by custodian: ...") so each report reads as its own report.
   */
  private titleFor(input: ReportMetaInput, lang: ReportLang, names?: Names): string {
    const base = RESOURCE_TITLES[input.resource]?.[lang] ?? input.resource;
    const f = input.filters;
    if (!f) return base;
    if (input.resource === 'employee-custody') {
      if (f.no_employee) return `${base} — ${lang === 'en' ? 'Assets without custody' : 'أصول بدون عهدة'}`;
      if (f.employee_id) {
        const name = names && nameOf(names.employees, f.employee_id);
        if (name) return `${base} — ${name}`;
      }
      return base;
    }
    if (input.resource !== 'assets') return base;
    const tx = TITLE_TEXT[lang];
    const dims: Array<{ label: string; name?: string }> = [];
    if (f.category_id) dims.push({ label: tx.category, name: names && nameOf(names.categories, f.category_id) });
    if (f.status_id) dims.push({ label: tx.status, name: names && statusName(names.statuses, f.status_id, lang) });
    if (f.no_employee) dims.push({ label: tx.employee, name: tx.none });
    else if (f.employee_id) dims.push({ label: tx.employee, name: names && nameOf(names.employees, f.employee_id) });
    if (f.location_id && !(f.location_from_id || f.location_to_id)) dims.push({ label: tx.location, name: names && nameOf(names.locations, f.location_id) });
    if (f.location_from_id || f.location_to_id) {
      const fromId = f.location_from_id ?? f.location_to_id;
      const toId = f.location_to_id ?? f.location_from_id;
      const from = fromId ? (names && nameOf(names.locations, fromId)) : undefined;
      const to = toId ? (names && nameOf(names.locations, toId)) : undefined;
      // A single endpoint means that location itself, not a one-stop range.
      dims.push({ label: tx.location, name: fromId === toId ? (from ?? to) : `${from ?? '—'} ← ${to ?? '—'}` });
    }
    if (dims.length === 0) return base;
    if (dims.length === 1) {
      const [d] = dims;
      return `${base} ${tx.by} ${d.label}${d.name ? `: ${d.name}` : ''}`;
    }
    return `${base} ${tx.by} ${dims.map((d) => d.label).join(tx.and)}`;
  }

  private async describe(input: ReportMetaInput, lang: ReportLang, names?: Names): Promise<string> {
    const tx = TEXT[lang];
    const parts: string[] = [];
    const label = (key: string) => columnLabel(key, input.columns?.find((c) => c.key === key)?.label, lang);
    if (input.profile && PROFILE_NAMES[input.profile]) {
      parts.push(`${tx.profile}: ${PROFILE_NAMES[input.profile][lang]}`);
    }
    parts.push(...this.describeFilters(input, lang, names));
    if (input.grouping && input.grouping.length > 0) {
      const groups = input.grouping.map((g) => {
        const aggregate = AGGREGATE_NAMES[g.aggregate ?? 'count']?.[lang] ?? g.aggregate ?? '';
        const value = g.valueField ? ` (${label(g.valueField)})` : '';
        return `${label(g.field)} — ${aggregate}${value}`;
      });
      parts.push(`${tx.grouped}: ${groups.join('، ')}`);
    }
    if (input.sorting && input.sorting.length > 0) {
      const sorts = input.sorting.map((s) => `${label(s.field)} ${s.dir === 'desc' ? tx.desc : tx.asc}`);
      parts.push(`${tx.sorted}: ${sorts.join('، ')}`);
    }
    return parts.join('   |   ');
  }

  /** One short phrase per applied filter, with names (not ids) so the printed page explains itself. */
  private describeFilters(input: ReportMetaInput, lang: ReportLang, names?: Names): string[] {
    const f = input.filters;
    if (!f) return [];
    const tx = TEXT[lang];
    const parts: string[] = [];
    if (f.blank_rows && f.blank_rows > 0) parts.push(`${tx.blank}: ${f.blank_rows} ${tx.lines}`);
    if (f.location_scope) parts.push(`${tx.scope}: ${f.location_scope === 'main' ? tx.main : tx.sub}`);
    // Never print a raw id: a filter whose name cannot be resolved is simply not described.
    const named = (title: string, name: string | undefined) => { if (name) parts.push(`${title}: ${name}`); };
    if (f.location_id && !(f.location_from_id || f.location_to_id)) named(tx.location, names && nameOf(names.locations, f.location_id));
    if (f.location_ids && f.location_ids.length > 0) {
      parts.push(`${tx.locationsSelected}: ${f.location_ids.length}${f.include_sub_locations ? ` (${tx.includingSub})` : ''}`);
    }
    if (f.location_from_id || f.location_to_id) {
      const fromId = f.location_from_id ?? f.location_to_id;
      const toId = f.location_to_id ?? f.location_from_id;
      const from = fromId ? names && nameOf(names.locations, fromId) : undefined;
      const to = toId ? names && nameOf(names.locations, toId) : undefined;
      const subSuffix = f.include_sub_locations ? ` (${tx.includingSub})` : '';
      if (fromId === toId) {
        if (from || to) parts.push(`${tx.location}: ${from ?? to}${subSuffix}`);
      } else if (from || to) {
        parts.push(`${tx.location}: ${tx.locationFrom} ${from ?? '—'} ${tx.locationTo} ${to ?? '—'}${subSuffix}`);
      }
    }
    if (f.category_id) named(tx.category, names && nameOf(names.categories, f.category_id));
    if (f.status_id) named(tx.status, names && statusName(names.statuses, f.status_id, lang));
    if (f.no_employee) parts.push(tx.noEmployee);
    else if (f.employee_id) named(tx.employee, names && nameOf(names.employees, f.employee_id));
    if (f.q) parts.push(`${tx.search}: ${f.q}`);
    if (f.days) parts.push(`${tx.days}: ${f.days}`);
    if (f.group_by === 'location') parts.push(tx.groupByLocation);
    if (f.group_by === 'employee') parts.push(tx.groupByEmployee);
    if (f.sort_by && tx.sortKeys[f.sort_by]) {
      parts.push(`${tx.sort}: ${tx.sortKeys[f.sort_by]} ${f.sort_dir === 'desc' ? tx.desc : tx.asc}`);
    }
    return parts;
  }
}
