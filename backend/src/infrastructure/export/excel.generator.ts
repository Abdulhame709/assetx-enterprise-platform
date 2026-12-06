/**
 * ExcelGenerator — xlsx generation via exceljs (only library allowed).
 * Writes to a buffer internally then exposes a Readable stream.
 *
 * With report meta the sheet gets an organization/title block, a styled and
 * frozen header row, auto filter, auto column widths, real numbers and dates
 * (with number formats), a SUM totals row and print setup. Arabic reports use a
 * right-to-left sheet. Without meta the output stays a plain table.
 * Reference: Phase 11.3
 */
import { Injectable } from '@nestjs/common';
import { Readable } from 'stream';
import * as ExcelJS from 'exceljs';
import { ExportFormat, ExportOptions } from '../../core/entities/export.entity';
import { ADDITIVE_KEYS, MONEY_KEYS, NUMERIC_KEYS, REPORT_TEXT, defaultSignatureLabels } from '../../core/constants/export-labels';
import { FileGenerator } from './file-generator.interface';
import { resolveColumnPlan } from './column-plan';
import { cellText, numericValue } from './cell-format';
import { bandText, isGroupRow } from '../../core/constants/report-groups';

const NAVY = 'FF1F3A5F';
const BORDER = { style: 'thin' as const, color: { argb: 'FF8FA0B5' } };
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/;

interface Prepared { value: ExcelJS.CellValue; numFmt?: string; numeric: boolean }

function columnLetter(index: number): string {
  let n = index;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Real numbers and dates instead of text so the sheet can be summed/filtered. */
function prepare(key: string, raw: unknown): Prepared {
  if (raw instanceof Date) return { value: raw, numFmt: 'yyyy-mm-dd hh:mm', numeric: false };
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { value: raw, numFmt: MONEY_KEYS.has(key) ? '#,##0.00' : (Number.isInteger(raw) ? '#,##0' : '#,##0.##'), numeric: true };
  }
  if (typeof raw === 'string') {
    if (NUMERIC_KEYS.has(key)) {
      const n = numericValue(raw);
      if (n !== null) return { value: n, numFmt: MONEY_KEYS.has(key) ? '#,##0.00' : (Number.isInteger(n) ? '#,##0' : '#,##0.##'), numeric: true };
    }
    let m = DATE_ONLY.exec(raw);
    if (m) return { value: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])), numFmt: 'yyyy-mm-dd', numeric: false };
    m = DATE_TIME.exec(raw);
    if (m) return { value: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0))), numFmt: 'yyyy-mm-dd hh:mm', numeric: false };
  }
  return { value: cellText(raw), numeric: false };
}

function safeSheetName(name: string): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, ' ').trim();
  return (cleaned || 'Export').slice(0, 31);
}

@Injectable()
export class ExcelGenerator implements FileGenerator {
  readonly format: ExportFormat = 'xlsx';

  getMimeType(): string { return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; }
  getFileExtension(): string { return 'xlsx'; }

  generate(data: unknown[], options?: ExportOptions): Readable {
    const meta = options?.meta;
    const lang = meta?.lang === 'en' ? 'en' : 'ar';
    const ui = REPORT_TEXT[lang];
    const rtl = (meta?.dir ?? 'ltr') === 'rtl';
    const includeHeaders = options?.includeHeaders ?? true;
    const plan = resolveColumnPlan(data, options);
    const keys = plan.keys;
    const labels = plan.labels;
    const columnCount = keys.length;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = meta?.organizationName ?? 'AssetX';
    if (meta?.title) workbook.title = meta.title;
    workbook.created = new Date();
    const sheet = workbook.addWorksheet(safeSheetName(meta ? (meta.title ?? ui.sheet) : 'Export'), {
      views: [{ rightToLeft: rtl, showGridLines: !meta }],
    });
    const textAlign = rtl ? 'right' : 'left';
    const numberAlign = rtl ? 'left' : 'right';
    // Report Designer font size for the table, scaled from the 9pt baseline.
    const fontSize = meta?.fontSize && meta.fontSize > 0 ? meta.fontSize : 0;
    // Title-block text grows/shrinks with the table, capped so a large size cannot break the sheet.
    const scaled = (size: number, max: number) => (fontSize
      ? Math.round(Math.min(max, (size * fontSize) / 9) * 10) / 10
      : size);

    // ---- title block (only for reports that carry meta) -------------------
    if (meta && columnCount > 0) {
      const lines: { text: string; font: Partial<ExcelJS.Font> }[] = [];
      if (meta.organizationName) lines.push({ text: meta.organizationName, font: { bold: true, size: scaled(14, 20), color: { argb: NAVY } } });
      lines.push({ text: meta.title ?? ui.sheet, font: { bold: true, size: scaled(12, 18) } });
      if (meta.filtersText) lines.push({ text: meta.filtersText, font: { size: scaled(9, 12), color: { argb: 'FF64748B' } } });
      const stamp = meta.generatedAt ? new Date(meta.generatedAt) : new Date();
      const p = (n: number) => String(n).padStart(2, '0');
      const when = `${stamp.getFullYear()}-${p(stamp.getMonth() + 1)}-${p(stamp.getDate())} ${p(stamp.getHours())}:${p(stamp.getMinutes())}`;
      lines.push({
        text: `${ui.generatedAt}: ${when}${meta.userName ? `   |   ${ui.generatedBy}: ${meta.userName}` : ''}`,
        font: { size: scaled(9, 12), color: { argb: 'FF64748B' } },
      });
      for (const line of lines) {
        const row = sheet.addRow([line.text]);
        if (columnCount > 1) sheet.mergeCells(row.number, 1, row.number, columnCount);
        const cell = row.getCell(1);
        cell.font = line.font;
        cell.alignment = { horizontal: textAlign, vertical: 'middle' };
        const size = line.font.size ?? 11;
        row.height = Math.max(16, Math.ceil(size * 1.6));
      }
      sheet.addRow([]);
    }

    // ---- header row ---------------------------------------------------------
    let headerRowNumber = 0;
    if (includeHeaders && columnCount > 0) {
      const row = sheet.addRow(labels);
      headerRowNumber = row.number;
      row.height = fontSize ? Math.max(24, Math.round(fontSize * 2.3)) : 24;
      row.eachCell((cell) => {
        if (meta) {
          cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, ...(fontSize ? { size: fontSize } : {}) };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
          cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
          cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
        } else {
          cell.font = { bold: true };
        }
      });
    }

    // ---- data rows ------------------------------------------------------------
    const widths: number[] = labels.map((l) => Math.min(Math.max(String(l).length + 4, 10), 40));
    const firstData = sheet.rowCount + 1;
    const numericColumn: boolean[] = keys.map(() => false);
    let detailIndex = -1;
    data.forEach((raw) => {
      if (isGroupRow(raw)) {
        // Location band: one merged, bold, shaded line; deeper levels are indented.
        const band = sheet.addRow([bandText({ ...raw, __level: 0 }, meta?.lang)]);
        if (columnCount > 1) sheet.mergeCells(band.number, 1, band.number, columnCount);
        const cell = band.getCell(1);
        cell.font = { bold: true, color: { argb: NAVY }, ...(fontSize ? { size: fontSize } : {}) };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: raw.__level === 0 ? 'FFD9E3F0' : 'FFE9EFF7' } };
        cell.alignment = { horizontal: textAlign, vertical: 'middle', indent: raw.__level * 2 };
        cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
        band.height = 20;
        return;
      }
      detailIndex += 1;
      const rowIndex = detailIndex;
      const rec = (raw ?? {}) as Record<string, unknown>;
      const blank = (rec as { __blank?: boolean }).__blank === true;
      const prepared = keys.map((k) => {
        const c = prepare(k, rec[k]);
        // A blank text value prints as "-" (the field form and extra count lines keep empty cells to write in).
        if (meta && !meta.formMode && !blank && c.value === '' && !NUMERIC_KEYS.has(k)) return { ...c, value: '-' };
        return c;
      });
      const row = sheet.addRow(prepared.map((c) => c.value));
      if (meta?.rowHeight) row.height = meta.rowHeight;
      else if (meta?.formMode || blank) row.height = 26;
      // A larger font needs a taller row than the default, whatever the saved height says.
      if (fontSize && (!row.height || row.height < fontSize * 1.9)) row.height = Math.round(fontSize * 1.9);
      prepared.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        if (c.numFmt) cell.numFmt = c.numFmt;
        if (c.numeric) numericColumn[i] = true;
        const text = c.value instanceof Date ? 'yyyy-mm-dd hh:mm' : String(c.value ?? '');
        widths[i] = Math.min(Math.max(widths[i], Math.max(...text.split(/\r?\n/).map((s) => s.length)) + 3), 60);
        if (meta) {
          if (fontSize) cell.font = { size: fontSize };
          cell.alignment = { horizontal: c.numeric ? numberAlign : textAlign, vertical: 'middle', wrapText: !c.numeric && text.length > 40 };
          cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
          if (rowIndex % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF6F8FB' } };
        }
      });
    });
    const lastData = sheet.rowCount;

    // ---- totals row (SUM formulas) -----------------------------------------------
    if (meta && meta.showTotals !== false && data.length > 0) {
      const totalKeys = keys.map((k, i) => (ADDITIVE_KEYS.has(k) && numericColumn[i] ? i : -1));
      if (totalKeys.some((i) => i >= 0)) {
        const row = sheet.addRow(keys.map(() => null));
        row.eachCell({ includeEmpty: true }, (cell) => {
          cell.font = { bold: true, ...(fontSize ? { size: fontSize } : {}) };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6EDF5' } };
          cell.border = { top: { style: 'medium', color: { argb: NAVY } }, bottom: BORDER, left: BORDER, right: BORDER };
        });
        if (totalKeys[0] < 0) {
          row.getCell(1).value = ui.total;
          row.getCell(1).alignment = { horizontal: textAlign };
        }
        totalKeys.forEach((i) => {
          if (i < 0) return;
          const letter = columnLetter(i + 1);
          let sum = 0;
          for (const raw of data) sum += numericValue((raw as Record<string, unknown>)?.[keys[i]]) ?? 0;
          const cell = row.getCell(i + 1);
          cell.value = { formula: `SUM(${letter}${firstData}:${letter}${lastData})`, result: Math.round(sum * 100) / 100 };
          cell.numFmt = MONEY_KEYS.has(keys[i]) ? '#,##0.00' : '#,##0';
          cell.alignment = { horizontal: numberAlign };
        });
      }
    }

    // Report designer: signature strip at the end of the sheet (organization labels, else 4 members + chair).
    if (meta?.signatures && columnCount > 0) {
      sheet.addRow([]);
      const slots = meta?.signatureLabels && meta.signatureLabels.length > 0
        ? meta.signatureLabels
        : defaultSignatureLabels(meta?.resource, lang);
      // Each slot starts at its own group of table columns (one column each when narrow).
      const wide = columnCount >= slots.length;
      const groups = slots.map((_, i) => {
        const from = wide ? Math.floor((i * columnCount) / slots.length) + 1 : i + 1;
        const to = wide ? Math.max(from, Math.floor(((i + 1) * columnCount) / slots.length)) : i + 1;
        return { from, to };
      });
      const width = Math.max(columnCount, slots.length);
      const slotCells = (value: (i: number) => string | null): Array<string | null> => {
        const cells: Array<string | null> = new Array(width).fill(null);
        groups.forEach((group, i) => { cells[group.from - 1] = value(i); });
        return cells;
      };
      const labelsRow = sheet.addRow(slotCells((i) => slots[i]));
      labelsRow.height = 18;
      labelsRow.eachCell((cell) => {
        cell.font = { bold: true, size: 9 };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      });
      const lineRow = sheet.addRow(slotCells(() => null));
      lineRow.height = 24;
      lineRow.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = { bottom: { style: 'thin', color: { argb: 'FF64748B' } } };
      });
      const signRow = sheet.addRow(slotCells(() => ui.signature));
      signRow.eachCell((cell) => {
        cell.font = { size: 8, color: { argb: 'FF64748B' } };
        cell.alignment = { horizontal: 'center' };
      });
      // Spread the slots over the table width when it is wide enough.
      if (wide) {
        for (const group of groups) {
          if (group.to <= group.from) continue;
          for (const row of [labelsRow, lineRow, signRow]) sheet.mergeCells(row.number, group.from, row.number, group.to);
        }
      }
    }

    // Report designer: a column with a chosen share of the table keeps it (100% of the table = 160 characters).
    for (let i = 0; i < columnCount; i += 1) {
      const share = meta?.columnWidths?.[keys[i]];
      sheet.getColumn(i + 1).width = share && share > 0 ? Math.max(4, Math.round(share * 1.6)) : widths[i];
    }

    if (meta && columnCount > 0) {
      if (headerRowNumber > 0) {
        sheet.views = [{ rightToLeft: rtl, showGridLines: false, state: 'frozen', ySplit: headerRowNumber }];
        sheet.autoFilter = { from: { row: headerRowNumber, column: 1 }, to: { row: headerRowNumber, column: columnCount } };
      }
      const footStamp = meta.generatedAt ? new Date(meta.generatedAt) : new Date();
      const p2 = (n: number) => String(n).padStart(2, '0');
      const footWhen = `${footStamp.getFullYear()}-${p2(footStamp.getMonth() + 1)}-${p2(footStamp.getDate())} ${p2(footStamp.getHours())}:${p2(footStamp.getMinutes())}`;
      const esc = (value: string) => value.replace(/&/g, '&&');
      const footUser = meta.userName ? `${ui.generatedBy}: ${esc(meta.userName)}` : '';
      sheet.pageSetup = {
        paperSize: 9,
        orientation: meta?.orientation === 'landscape'
          ? 'landscape'
          : meta?.orientation === 'portrait'
            ? 'portrait'
            : (columnCount > 7 ? 'landscape' : 'portrait'),
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        horizontalCentered: true,
        margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
        ...(headerRowNumber > 0 ? { printTitlesRow: `${headerRowNumber}:${headerRowNumber}` } : {}),
      };
      sheet.headerFooter = {
        oddFooter: `&L${footUser}&C${ui.generatedAt}: ${footWhen}&R${ui.page} &P ${ui.of} &N`,
      };
    }

    const stream = new Readable();
    stream._read = () => {};
    workbook.xlsx.writeBuffer().then((buffer) => {
      stream.push(Buffer.from(buffer));
      stream.push(null);
    }).catch((err) => stream.destroy(err));
    return stream;
  }
}
