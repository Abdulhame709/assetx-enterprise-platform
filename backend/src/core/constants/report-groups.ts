/**
 * Grouping for printed reports.
 * "Group by location" turns a flat list of assets into a tree: the main location
 * as a band, its sub-locations as nested bands, and the assets under the location
 * they belong to. "Group by employee" (custody report) is a flat list of bands.
 * A band travels through the export pipeline as a marker row (see GroupRow) so the
 * CSV, XLSX and PDF generators can draw it their own way.
 */
import { COLUMN_LABELS, MONEY_KEYS, ReportLang } from './export-labels';

/** Separator used by locations.full_path ("Main / Sub / Room"). */
export const LOCATION_SEPARATOR = ' / ';

/** Row key that identifies a band; detail rows never carry it. */
export const GROUP_KEY = '__group';

/** Row marker for an employee who has no assets: it opens the band, then is dropped. */
export const EMPTY_GROUP_KEY = '__emptyGroup';

export interface GroupRow {
  /** name of this level only (not the whole path); '' means "no location" */
  __group: string;
  /** 0 for a main location, 1 for its sub-locations, … */
  __level: number;
  /** assets under this band, sub-locations included */
  __count: number;
  /** additive totals for the group (quantity, value…) when the report asks for them */
  __sums?: Record<string, number>;
}

/** Options for band insertion: additive columns to total per group. */
export interface BandOptions {
  sums?: string[];
}

export function isGroupRow(row: unknown): row is GroupRow {
  return !!row && typeof row === 'object' && GROUP_KEY in (row as Record<string, unknown>);
}

/** A blank writing line added after a location's assets (field inventory plans). */
export function isBlankRow(row: unknown): boolean {
  return !!row && typeof row === 'object' && (row as Record<string, unknown>).__blank === true;
}

/** A stand-in row that only opens a band (an employee with no assets); never printed. */
export function isEmptyGroupRow(row: unknown): boolean {
  return !!row && typeof row === 'object' && (row as Record<string, unknown>)[EMPTY_GROUP_KEY] === true;
}

function formatSum(key: string, value: number): string {
  const decimals = MONEY_KEYS.has(key) ? 2 : 0;
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** The text a band prints: indented name and the number of assets under it ("-" when it has none). */
export function bandText(band: GroupRow, lang: ReportLang = 'ar'): string {
  const name = band.__group === '' ? '-' : band.__group;
  const base = `${'  '.repeat(band.__level)}${name} (${band.__count})`;
  const sums = band.__sums;
  if (!sums) return base;
  const parts = Object.entries(sums)
    .filter(([, value]) => Number.isFinite(value) && value !== 0)
    .map(([key, value]) => `${COLUMN_LABELS[key]?.[lang] ?? key}: ${formatSum(key, value)}`);
  return parts.length > 0 ? `${base}  —  ${parts.join('   ')}` : base;
}

/** Rows without the bands. */
export function detailRows<T>(rows: T[]): T[] {
  return rows.filter((row) => !isGroupRow(row));
}

function pathOf(row: Record<string, unknown>, key: string): string[] {
  const raw = row[key];
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  return raw.split(LOCATION_SEPARATOR).map((part) => part.trim()).filter(Boolean);
}

/**
 * Orders rows so that each location is contiguous and a parent comes right before
 * its children. Assets with no location go last. Rows of one location keep their
 * incoming order (stable), so a name or price sort still applies inside it.
 */
export function sortByLocation<T extends Record<string, unknown>>(rows: T[], key = 'location_name'): T[] {
  const decorated = rows.map((row, index) => ({ row, index, path: pathOf(row, key) }));
  decorated.sort((a, b) => {
    if (a.path.length === 0 || b.path.length === 0) {
      if (a.path.length === b.path.length) return a.index - b.index;
      return a.path.length === 0 ? 1 : -1;
    }
    const shared = Math.min(a.path.length, b.path.length);
    for (let i = 0; i < shared; i += 1) {
      const cmp = a.path[i].localeCompare(b.path[i], undefined, { numeric: true, sensitivity: 'base' });
      if (cmp !== 0) return cmp;
    }
    return a.path.length - b.path.length || a.index - b.index;
  });
  return decorated.map((d) => d.row);
}

/**
 * Inserts a band before the first row of every location level. `rows` must already
 * be ordered with sortByLocation. The location column itself is not touched here.
 */
export function insertLocationBands(
  rows: Array<Record<string, unknown>>,
  key = 'location_name',
  options: BandOptions = {},
): Array<Record<string, unknown>> {
  const paths = rows.map((row) => pathOf(row, key));
  const counts = new Map<string, number>();
  const sums = new Map<string, Record<string, number>>();
  const id = (path: string[], depth: number) => path.slice(0, depth).join(LOCATION_SEPARATOR);
  for (const [index, path] of paths.entries()) {
    // Blank writing lines belong to the location but are not assets: never count them in the band.
    if (isBlankRow(rows[index]) || isEmptyGroupRow(rows[index])) continue;
    if (path.length === 0) counts.set('', (counts.get('') ?? 0) + 1);
    for (let depth = 1; depth <= path.length; depth += 1) {
      const group = id(path, depth);
      counts.set(group, (counts.get(group) ?? 0) + 1);
      if (!options.sums || options.sums.length === 0) continue;
      const totals = sums.get(group) ?? {};
      for (const column of options.sums) {
        const value = Number(rows[index][column]);
        if (Number.isFinite(value)) totals[column] = (totals[column] ?? 0) + value;
      }
      sums.set(group, totals);
    }
  }

  const out: Array<Record<string, unknown>> = [];
  let open: string[] = [];
  let openedEmpty = false;
  rows.forEach((row, index) => {
    const path = paths[index];
    if (path.length === 0) {
      if (!openedEmpty) {
        out.push({ __group: '', __level: 0, __count: counts.get('') ?? 0, ...bandSums(sums, '') } satisfies GroupRow);
        openedEmpty = true;
      }
      out.push(row);
      return;
    }
    let common = 0;
    while (common < open.length && common < path.length && open[common] === path[common]) common += 1;
    for (let depth = common; depth < path.length; depth += 1) {
      out.push({
        __group: path[depth],
        __level: depth,
        __count: counts.get(id(path, depth + 1)) ?? 0,
        ...bandSums(sums, id(path, depth + 1)),
      } satisfies GroupRow);
    }
    open = path;
    out.push(row);
  });
  return out;
}

function bandSums(sums: Map<string, Record<string, number>>, group: string): { __sums?: Record<string, number> } {
  const totals = sums.get(group);
  return totals && Object.keys(totals).length > 0 ? { __sums: totals } : {};
}

function valueOf(row: Record<string, unknown>, key: string): string {
  const raw = row[key];
  return typeof raw === 'string' ? raw.trim() : raw === null || raw === undefined ? '' : String(raw).trim();
}

/**
 * Orders rows by one flat key (an employee's name), empty values last. Rows of
 * the same value keep their incoming order, so a secondary sort still applies.
 */
export function sortByFlatKey<T extends Record<string, unknown>>(rows: T[], key: string): T[] {
  const decorated = rows.map((row, index) => ({ row, index, value: valueOf(row, key) }));
  decorated.sort((a, b) => {
    if (a.value === '' || b.value === '') {
      if (a.value === b.value) return a.index - b.index;
      return a.value === '' ? 1 : -1;
    }
    return a.value.localeCompare(b.value, 'ar', { numeric: true, sensitivity: 'base' }) || a.index - b.index;
  });
  return decorated.map((entry) => entry.row);
}

/**
 * Flat grouping by one key (the custody report groups by employee): the band
 * opens before the first row of each value. Unlike locations, a value that
 * contains " / " is never split into levels. `rows` must already be sorted.
 */
export function insertFlatBands(
  rows: Array<Record<string, unknown>>,
  key: string,
  options: BandOptions = {},
): Array<Record<string, unknown>> {
  const counts = new Map<string, number>();
  const sums = new Map<string, Record<string, number>>();
  for (const row of rows) {
    if (isBlankRow(row) || isEmptyGroupRow(row)) continue;
    const value = valueOf(row, key);
    counts.set(value, (counts.get(value) ?? 0) + 1);
    if (!options.sums || options.sums.length === 0) continue;
    const totals = sums.get(value) ?? {};
    for (const column of options.sums) {
      const amount = Number(row[column]);
      if (Number.isFinite(amount)) totals[column] = (totals[column] ?? 0) + amount;
    }
    sums.set(value, totals);
  }

  const out: Array<Record<string, unknown>> = [];
  let open: string | null = null;
  for (const row of rows) {
    const value = valueOf(row, key);
    if (value !== open) {
      out.push({ __group: value, __level: 0, __count: counts.get(value) ?? 0, ...bandSums(sums, value) } satisfies GroupRow);
      open = value;
    }
    out.push(row);
  }
  return out;
}
