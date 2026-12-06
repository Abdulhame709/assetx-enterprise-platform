/**
 * ExportPipelineService — unified export pipeline (Task T8).
 * Drives every export through the same stages:
 *   Prepare → Transform → Format → Write → Stream.
 * It is format-agnostic: the format-specific work is delegated to an
 * ExportStrategy (Strategy Pattern). It also:
 *   - streams the output through a byte-counting PassThrough (no full buffering
 *     at this layer; CSV streams natively, buffered formats stream out),
 *   - publishes lifecycle events (EXPORT_PROGRESS / EXPORT_COMPLETED / EXPORT_FAILED),
 *   - finalizes export metrics (duration, rows, output size, success/failure).
 * Extension points prepared (NOT implemented): cancellation (options.signal),
 * retry policies, paged fetching — see Technical Debt / Decision Log.
 * Reference: Task T8 — Enterprise Export Framework.
 */
import { Inject, Injectable } from '@nestjs/common';
import { PassThrough, Transform } from 'stream';
import { EventBus } from '../../core/events/event-bus';
import { DOMAIN_EVENTS } from '../../core/events/event-types';
import { EVENT_BUS } from '../../core/ports/tokens';
import { ExportProvider } from '../../core/ports/export-provider.port';
import { ExportStrategy, ExportStrategyState } from '../../core/ports/export-strategy.port';
import { ExportMetadata, ExportOptions } from '../../core/entities/export.entity';
import { ExportProfile } from '../../core/entities/export-profile.entity';
import { ExportDataAdapter, ExportRow } from './adapters/export-data.adapter';
import { ExportMetricsService } from './export-metrics.service';
import { ReportBuilderService } from '../report-builder.service';
import { ReportDefinition } from '../../core/entities/report.entity';
import { insertFlatBands, insertLocationBands, isBlankRow, isEmptyGroupRow, isGroupRow, LOCATION_SEPARATOR, sortByFlatKey, sortByLocation } from '../../core/constants/report-groups';
import { ADDITIVE_KEYS } from '../../core/constants/export-labels';

/** Row key holding the location's full path ("Main / Sub"). */
const LOCATION_KEY = 'location_name';

/** Byte threshold between incremental EXPORT_PROGRESS emissions. */
const PROGRESS_INTERVAL_BYTES = 64 * 1024; // 64 KB

export interface ExportPipelineContext {
  tenant: string;
  user: string;
  resource: string;
  provider: ExportProvider;
  strategy: ExportStrategy;
  profile?: ExportProfile;
  options: ExportOptions;
  /** metric correlation id returned by ExportMetricsService.start() */
  metricId: string;
  mode: 'SYNC' | 'ASYNC';
}

export interface ExportPipelineResult {
  /** byte-counting pass-through stream the caller can consume/pipe */
  stream: PassThrough;
  rows: number;
  /** live output size in bytes (updates as the stream is consumed) */
  bytes: () => number;
  strategy: ExportStrategy;
  metadata: ExportMetadata;
}

@Injectable()
export class ExportPipelineService {
  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly metrics: ExportMetricsService,
    private readonly adapter: ExportDataAdapter,
    private readonly reportBuilder: ReportBuilderService,
  ) {}

  /** Run the full pipeline for a resolved provider + strategy. */
  async run(ctx: ExportPipelineContext): Promise<ExportPipelineResult> {
    const started = Date.now();

    // 1 · PREPARE — strategy allocates per-run resources.
    const state: ExportStrategyState = await ctx.strategy.prepare(ctx.options);

    // 2 · TRANSFORM — fetch raw data and normalize into uniform rows.
    const { rows: reportRows } = await this.buildRows({
      tenant: ctx.tenant,
      resource: ctx.resource,
      format: ctx.strategy.format,
      provider: ctx.provider,
      options: ctx.options,
    });
    const transformed: ExportRow[] = ctx.strategy.transform(reportRows, ctx.options);
    const outputRows = transformed.length;
    this.publishProgress(ctx, { phase: 'transform', rows: outputRows, bytes: 0, percent: 0 });

    // 3 · FORMAT — strategy builds the format-specific structure.
    await ctx.strategy.formatOutput(state, transformed, ctx.options);

    // 4+5 · WRITE → STREAM — produce the output stream and measure it.
    const raw = ctx.strategy.write(state);
    let lastEmitted = 0;
    const { pass, bytes } = this.measured(raw, (total) => {
      if (total - lastEmitted >= PROGRESS_INTERVAL_BYTES) {
        lastEmitted = total;
        this.publishProgress(ctx, { phase: 'stream', rows: outputRows, bytes: total, percent: null });
      }
    });

    pass.on('end', () => {
      const metric = this.metrics.complete(ctx.metricId, outputRows, bytes());
      this.publishProgress(ctx, { phase: 'complete', rows: outputRows, bytes: bytes(), percent: 100 });
      this.bus.publish({
        event: DOMAIN_EVENTS.EXPORT_COMPLETED,
        tenant_id: ctx.tenant,
        userId: ctx.user,
        entityId: ctx.resource,
        payload: { resource: ctx.resource, format: ctx.strategy.format, rows: outputRows, bytes: bytes(), duration: Date.now() - started, metric },
      });
    });

    pass.on('error', (err) => {
      const metric = this.metrics.fail(ctx.metricId, (err as Error).message);
      this.bus.publish({
        event: DOMAIN_EVENTS.EXPORT_FAILED,
        tenant_id: ctx.tenant,
        userId: ctx.user,
        entityId: ctx.resource,
        payload: { resource: ctx.resource, format: ctx.strategy.format, reason: (err as Error).message, metric },
      });
    });

    const metadata: ExportMetadata = {
      resource: ctx.resource as ExportMetadata['resource'],
      format: ctx.strategy.format,
      rows: outputRows,
      size: bytes(),
      duration: Date.now() - started,
      user: ctx.user,
      tenant: ctx.tenant,
      mode: ctx.mode,
      generated_at: new Date().toISOString(),
    };

    return { stream: pass, rows: outputRows, bytes, strategy: ctx.strategy, metadata };
  }

  /**
   * The rows a report prints: provider data → report definition (columns, sorting,
   * aggregates) → location order → row numbers → location bands. The on-screen
   * preview calls this too, so it always shows what the file will contain.
   * `options.columns` is adjusted in place to match the rows.
   */
  async buildRows(args: {
    tenant: string;
    resource: string;
    format: ExportPipelineContext['strategy']['format'];
    provider: ExportProvider;
    options: ExportOptions;
  }): Promise<{ rows: ExportRow[]; total: number }> {
    const { options } = args;
    const { rows, total } = await args.provider.getData(args.tenant, options);
    const adapted: ExportRow[] = this.adapter.toRows(rows);
    let reportRows = this.applyReportDefinition(adapted, args.resource, args.format, options);
    const spec = this.groupSpec(options);
    // A selected location with no assets still prints its writing lines: add
    // them as blank rows before sorting so the band and the lines land in order.
    let blankOwners = options.blankRowsByLocation ?? {};
    let perLocationBlanks = 0;
    if (spec?.key === LOCATION_KEY) {
      const filled = this.fillEmptyLocations(reportRows, blankOwners, options);
      reportRows = filled.rows;
      blankOwners = filled.remaining;
      perLocationBlanks = filled.count;
    }
    const grouped = !!spec && reportRows.length > 0 && spec.key in reportRows[0];
    if (grouped && spec) {
      reportRows = spec.flat ? sortByFlatKey(reportRows, spec.key) : sortByLocation(reportRows, spec.key);
    }
    if (grouped && spec && options.renumberByLocation) reportRows = this.renumberByGroup(reportRows, spec.key);
    reportRows = this.addRowNumbers(reportRows, options);
    this.dropColumnsMissingFromRows(reportRows, options);
    if (grouped && spec?.key === LOCATION_KEY && Object.keys(blankOwners).length > 0) {
      const inserted = this.insertBlankRowsByLocation(reportRows, blankOwners);
      reportRows = inserted.rows;
      perLocationBlanks += inserted.count;
    }
    if (grouped && spec) reportRows = this.insertBands(reportRows, spec, options);
    // Extra empty numbered lines after the selected locations' assets (field counts).
    const blankRows = this.requestedBlankRows(options);
    if (blankRows > 0) reportRows = this.appendBlankRows(reportRows, blankRows, options);
    const details = reportRows.filter((row) => !isGroupRow(row)).length;
    const extraBlanks = blankRows + perLocationBlanks;
    return { rows: reportRows, total: Math.max(total, details - extraBlanks) + extraBlanks };
  }

  /**
   * Which key the printed bands group on. A report definition with its own
   * grouping rules never falls back to bands.
   */
  private groupSpec(options: ExportOptions): { key: string; sums: string[]; flat: boolean } | null {
    if (this.hasReportGrouping(options)) return null;
    const groupBy = options.filters?.group_by;
    if (groupBy === 'location') return { key: LOCATION_KEY, sums: [], flat: false };
    // Custody: one flat band per employee, with quantity/value totals on the band.
    if (groupBy === 'employee') return { key: 'employee_name', sums: this.additiveKeys(options), flat: true };
    return null;
  }

  /** Additive columns shown in the table, totalled in each band. */
  private additiveKeys(options: ExportOptions): string[] {
    return (options.columns ?? []).map((column) => column.key).filter((key) => ADDITIVE_KEYS.has(key));
  }

  /** Capped number of empty lines a report asked to append (0 = none). */
  private requestedBlankRows(options: ExportOptions): number {
    const raw = Number(options.filters?.blank_rows ?? 0);
    if (!Number.isInteger(raw) || raw <= 0) return 0;
    return Math.min(raw, 500);
  }

  /**
   * Append blank rows after the real detail rows. They carry the same columns as
   * the report (so CSV/Excel/PDF keep one table) and a non-enumerable `__blank`
   * marker so generators leave their cells empty and make them tall enough to write in.
   */
  private appendBlankRows(rows: ExportRow[], count: number, options: ExportOptions): ExportRow[] {
    const first = rows.find((row) => !isGroupRow(row));
    const keys = options.columns && options.columns.length > 0
      ? options.columns.map((column) => column.key)
      : first ? Object.keys(first) : [];
    if (keys.length === 0) return rows;
    let nextNo = rows.reduce((max, row) => {
      const value = !isGroupRow(row) ? Number((row as Record<string, unknown>).row_no) : NaN;
      return Number.isFinite(value) ? Math.max(max, value) : max;
    }, 0) + 1;
    const blanks = Array.from({ length: count }, () => {
      const row: ExportRow = Object.fromEntries(keys.map((key) => [key, ''])) as ExportRow;
      if (keys.includes('row_no')) { row.row_no = nextNo; nextNo += 1; }
      Object.defineProperty(row, '__blank', { value: true, enumerable: false });
      return row;
    });
    return [...rows, ...blanks];
  }

  /**
   * Re-number detail rows per printed location: every location starts at 1.
   * Runs before the location bands are inserted.
   */
  /**
   * Re-number detail rows per printed group: every location (or employee) starts at 1.
   * Runs before the bands are inserted.
   */
  private renumberByGroup(rows: ExportRow[], key: string): ExportRow[] {
    let current: string | null = null;
    let next = 0;
    return rows.map((row) => {
      const path = String((row as Record<string, unknown>)[key] ?? '');
      if (path !== current) {
        current = path;
        next = 0;
      }
      next += 1;
      const renumbered = { ...row, row_no: next };
      // The writing-line marker is non-enumerable; spreading would drop it.
      if (isBlankRow(row)) Object.defineProperty(renumbered, '__blank', { value: true, enumerable: false });
      return renumbered;
    });
  }

  /**
   * Selected locations that produced no detail rows (an empty location) get their
   * writing lines as blank rows. Returns the rows with the injected lines and the
   * map without the handled paths, so the lines are not added twice.
   */
  private fillEmptyLocations(
    rows: ExportRow[],
    byPath: Record<string, number>,
    options: ExportOptions,
  ): { rows: ExportRow[]; remaining: Record<string, number>; count: number } {
    const owners = Object.keys(byPath).filter((path) => byPath[path] > 0);
    if (owners.length === 0) return { rows, remaining: byPath, count: 0 };
    const paths = rows.map((row) => String((row as Record<string, unknown>).location_name ?? ''));
    const covered = (owner: string) =>
      paths.some((path) => path === owner || path.startsWith(owner + LOCATION_SEPARATOR));
    const empty = owners.filter((owner) => !covered(owner));
    if (empty.length === 0) return { rows, remaining: byPath, count: 0 };

    const template = rows.find((row) => !isGroupRow(row));
    const keys = template
      ? Object.keys(template)
      : (options.columns ?? []).map((column) => column.key);
    if (keys.length === 0) return { rows, remaining: byPath, count: 0 };

    const blanks: ExportRow[] = [];
    for (const owner of empty) {
      for (let number = 1; number <= byPath[owner]; number += 1) {
        const row = Object.fromEntries(keys.map((key) => [key, ''])) as ExportRow;
        row.location_name = owner;
        row.row_no = number;
        Object.defineProperty(row, '__blank', { value: true, enumerable: false });
        blanks.push(row);
      }
    }
    const remaining = { ...byPath };
    for (const owner of empty) delete remaining[owner];
    return { rows: [...rows, ...blanks], remaining, count: blanks.length };
  }

  /**
   * Insert the plan's blank numbered lines at the end of every selected location
   * group. The map is keyed by the selected location's full path; with
   * "include sub-locations" a descendant row belongs to the longest matching
   * selected path, so the lines still come after the whole group.
   */
  private insertBlankRowsByLocation(
    rows: ExportRow[],
    byPath: Record<string, number>,
  ): { rows: ExportRow[]; count: number } {
    const owners = Object.keys(byPath)
      .filter((path) => byPath[path] > 0)
      .sort((a, b) => b.length - a.length);
    if (owners.length === 0) return { rows, count: 0 };
    const first = rows.find((row) => !isGroupRow(row));
    const keys = first ? Object.keys(first) : [];
    if (keys.length === 0) return { rows, count: 0 };

    const ownerOf = (path: string): string | null =>
      owners.find((owner) => path === owner || path.startsWith(owner + LOCATION_SEPARATOR)) ?? null;
    const lastNumber = new Map<string, number>();
    const out: ExportRow[] = [];
    let currentOwner: string | null = null;
    let count = 0;

    const flush = () => {
      if (!currentOwner) return;
      const blanks = byPath[currentOwner] ?? 0;
      let number = lastNumber.get(currentOwner) ?? 0;
      for (let index = 0; index < blanks; index += 1) {
        number += 1;
        const row = Object.fromEntries(keys.map((key) => [key, key === 'location_name' ? currentOwner : ''])) as ExportRow;
        row.row_no = number;
        Object.defineProperty(row, '__blank', { value: true, enumerable: false });
        out.push(row);
        count += 1;
      }
      lastNumber.set(currentOwner, number);
    };

    for (const row of rows) {
      const path = String((row as Record<string, unknown>).location_name ?? '');
      const owner = ownerOf(path);
      if (owner !== currentOwner) {
        flush();
        currentOwner = owner;
      }
      out.push(row);
      if (owner) {
        const number = Number((row as Record<string, unknown>).row_no);
        if (Number.isFinite(number)) lastNumber.set(owner, Math.max(lastNumber.get(owner) ?? 0, number));
      }
    }
    flush();
    return { rows: out, count };
  }

  /** `group_by=location` only applies to detail rows that carry their location. */
  private wantsLocationGrouping(options: ExportOptions): boolean {
    return options.filters?.group_by === 'location';
  }

  /** A report definition with its own grouping never falls back to location bands. */
  private hasReportGrouping(options: ExportOptions): boolean {
    const report = options.filters?.__report as { grouping?: unknown[] } | undefined;
    return Array.isArray(report?.grouping) && report.grouping.length > 0;
  }

  /**
   * Adds the bands and takes the group column out of the table (the band says it).
   * Stand-in rows that only exist to open a band for an employee with no assets are
   * dropped here; the band stays with a count of 0.
   */
  private insertBands(
    rows: ExportRow[],
    spec: { key: string; sums: string[]; flat: boolean },
    options: ExportOptions,
  ): ExportRow[] {
    const grouped = (spec.flat
      ? insertFlatBands(rows, spec.key, { sums: spec.sums })
      : insertLocationBands(rows, spec.key, { sums: spec.sums })) as ExportRow[];
    const kept = grouped.filter((row) => !isEmptyGroupRow(row));
    if (options.emptyGroupLabel) {
      for (const row of kept) {
        if (isGroupRow(row) && row.__level === 0 && row.__group === '') row.__group = options.emptyGroupLabel;
      }
    }
    const first = kept.find((row) => !isGroupRow(row));
    const columns = options.columns && options.columns.length > 0
      ? options.columns
      : Object.keys(first ?? {}).map((key, order) => ({ key, order }));
    options.columns = columns.filter((column) => column.key !== spec.key);
    return kept;
  }

  /**
   * A profile is shared across resources (e.g. the finance profile lists asset
   * columns), so keep only the columns the rows actually carry. If none match,
   * fall back to the rows' natural columns instead of exporting empty ones.
   */
  private dropColumnsMissingFromRows(rows: ExportRow[], options: ExportOptions): void {
    if (!options.columns || options.columns.length === 0 || rows.length === 0) return;
    const first = rows.find((row) => !isGroupRow(row) && !isEmptyGroupRow(row));
    if (!first) return;
    const present = new Set(Object.keys(first));
    const kept = options.columns.filter((c) => present.has(c.key));
    if (kept.length === options.columns.length) return;
    if (kept.length === 0) delete options.columns;
    else options.columns = kept;
  }

  /**
   * Report designer "row numbers": prepend a running # column. Skipped for grouped
   * output (rows are aggregates) and when the rows already carry their own row_no.
   */
  private addRowNumbers(rows: ExportRow[], options: ExportOptions): ExportRow[] {
    if (!options.meta?.rowNumbers || rows.length === 0 || 'row_no' in rows[0]) return rows;
    const report = options.filters?.__report as { grouping?: unknown[] } | undefined;
    if (Array.isArray(report?.grouping) && report.grouping.length > 0) return rows;
    if (options.columns && options.columns.length > 0 && !options.columns.some((c) => c.key === 'row_no')) {
      options.columns = [{ key: 'row_no', order: -1 }, ...options.columns];
    }
    return rows.map((row, index) => ({ row_no: index + 1, ...row }));
  }

  private applyReportDefinition(
    rows: ExportRow[],
    resource: string,
    format: ExportPipelineContext['strategy']['format'],
    options: ExportOptions,
  ): ExportRow[] {
    const metadata = options.filters?.__report;
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return rows;
    const raw = metadata as Record<string, unknown>;
    const columns = Array.isArray(raw.columns)
      ? raw.columns
        .map((column) => {
          if (typeof column === 'string') return { field: column };
          if (column && typeof column === 'object' && !Array.isArray(column)) {
            const source = column as Record<string, unknown>;
            return { field: String(source.field ?? ''), ...(source.label ? { label: String(source.label) } : {}) };
          }
          return { field: '' };
        })
        .filter((column) => column.field.length > 0)
      : Object.keys(rows[0] ?? {}).map((field) => ({ field }));
    const report: ReportDefinition = {
      id: `export-${resource}`,
      name: `Export ${resource}`,
      resource: resource as ReportDefinition['resource'],
      format,
      columns,
      sorting: Array.isArray(raw.sorting) ? raw.sorting as ReportDefinition['sorting'] : [],
      grouping: Array.isArray(raw.grouping) ? raw.grouping as ReportDefinition['grouping'] : [],
    };
    this.reportBuilder.validate(report);
    const transformed = this.reportBuilder.transformRows(rows, report) as ExportRow[];
    if (report.grouping && report.grouping.length > 0 && transformed.length > 0) {
      const requested = report.columns.map((column) => column.field);
      const aliasesToSkip = new Set<string>(
        report.grouping.filter((group) => group.valueField).map((group) => group.aggregate ?? 'count'),
      );
      const present = Object.keys(transformed[0]);
      const outputKeys = [...requested.filter((key) => present.includes(key))];
      for (const key of present) {
        if (!outputKeys.includes(key) && !aliasesToSkip.has(key)) outputKeys.push(key);
      }
      options.columns = outputKeys.map((key, order) => {
        const source = report.columns.find((column) => column.field === key);
        return { key, order, ...(source?.label ? { label: source.label } : {}) };
      });
    }
    return transformed;
  }

  /**
   * Wrap a readable in a counting Transform that passes bytes through.
   * Counting happens on the WRITABLE side (transform callback) so nothing is
   * consumed from the readable side before the response consumer attaches.
   * The old PassThrough + 'data' listener approach silently ate the stream.
   */
  private measured(raw: NodeJS.ReadableStream, onProgress?: (total: number) => void): { pass: PassThrough; bytes: () => number } {
    let count = 0;
    const pass = new Transform({
      transform(chunk: Buffer, _enc: BufferEncoding, callback: (err?: Error | null, data?: Buffer) => void) {
        count += chunk.length;
        if (onProgress) onProgress(count);
        callback(null, chunk);
      },
    });
    raw.on('error', (e) => pass.destroy(e));
    raw.pipe(pass);
    return { pass: pass as unknown as PassThrough, bytes: () => count };
  }

  private publishProgress(ctx: ExportPipelineContext, p: { phase: string; rows: number; bytes: number; percent: number | null }): void {
    this.bus.publish({
      event: DOMAIN_EVENTS.EXPORT_PROGRESS,
      tenant_id: ctx.tenant,
      userId: ctx.user,
      entityId: ctx.resource,
      payload: {
        resource: ctx.resource,
        format: ctx.strategy.format,
        phase: p.phase,
        rows: p.rows,
        bytes: p.bytes,
        percent: p.percent,
      },
    });
  }
}
