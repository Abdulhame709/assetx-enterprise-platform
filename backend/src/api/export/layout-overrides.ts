/**
 * Live print-layout overrides from the Reports workspace.
 *
 * The layout sliders (font size, row height, column widths) change what the
 * user sees immediately. Printing or downloading must use the same values even
 * when the layout has not been saved to the tenant settings yet, so the client
 * sends them with the export request. Values outside the designer limits are
 * ignored: this is presentation only and must never fail an export.
 */
import {
  MAX_COLUMN_WIDTH,
  MAX_FONT_SIZE,
  MAX_ROW_HEIGHT_POINTS,
  MIN_COLUMN_WIDTH,
  MIN_FONT_SIZE,
  MIN_ROW_HEIGHT_POINTS,
} from '../../application/settings.service';

export interface LayoutOverrides {
  /** table font size in points (7–16) */
  fontSize?: number;
  /** printed row height in points (16–64) */
  rowHeight?: number;
  /** column key → share of the table width in percent (3–60) */
  columnWidths?: Record<string, number>;
}

/** The same safe-field rule the export endpoints use for column keys. */
const SAFE_FIELD = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const MAX_WIDTHS_JSON = 4000;

export function parseLayoutOverrides(input: {
  font_size?: unknown;
  row_height?: unknown;
  widths?: unknown;
}): LayoutOverrides {
  const out: LayoutOverrides = {};

  const font = Number(input.font_size);
  if (Number.isInteger(font) && font >= MIN_FONT_SIZE && font <= MAX_FONT_SIZE) {
    out.fontSize = font;
  }

  const row = Number(input.row_height);
  if (Number.isFinite(row) && row >= MIN_ROW_HEIGHT_POINTS && row <= MAX_ROW_HEIGHT_POINTS) {
    out.rowHeight = Math.round(row);
  }

  const raw = typeof input.widths === 'string' ? input.widths : '';
  if (!raw || raw.length > MAX_WIDTHS_JSON) return out;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;

  const widths: Record<string, number> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!SAFE_FIELD.test(key)) continue;
    const share = Number(value);
    if (Number.isFinite(share) && share >= MIN_COLUMN_WIDTH && share <= MAX_COLUMN_WIDTH) {
      widths[key] = share;
    }
  }
  if (Object.keys(widths).length > 0) out.columnWidths = widths;
  return out;
}
