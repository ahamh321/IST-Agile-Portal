/**
 * A small .xlsx (Excel) writer, enough for the data export: sheets of rows with a bold, frozen
 * header row, a filter on every column, widths that fit the content, and real numbers and dates,
 * so Excel can sort, filter and pivot them. No library: an .xlsx file is a zip of XML files
 * (Office Open XML), here stored without compression, which every spreadsheet app reads.
 */

/** What a cell holds. A Date is written as an Excel date, in local time. */
export type CellValue = string | number | Date | null;

/**
 * How a column shows its values: 'decimal' with two decimals, 'date' as 2026-11-09, 'dateTime'
 * as 2026-11-09 14:30 and 'time' as 14:30 (a fraction of a day, see timeOfDay()).
 */
export type ColumnFormat = 'text' | 'number' | 'decimal' | 'date' | 'dateTime' | 'time';

export interface SheetColumn {
  header: string;
  format?: ColumnFormat;
  /** In characters. By default the column fits its content, up to MAX_WIDTH. */
  width?: number;
}

export interface Sheet {
  /** Up to 31 characters; characters Excel doesn't allow in sheet names are replaced. */
  name: string;
  columns: readonly SheetColumn[];
  rows: readonly (readonly CellValue[])[];
}

export interface WorkbookOptions {
  /** Arabic: every sheet runs right to left. */
  rightToLeft?: boolean;
  /** The file's Title and Author properties. */
  title?: string;
  author?: string;
  /** When it was made: the file's Created property. */
  created?: Date;
}

export const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Excel's limit for the text in one cell. */
const MAX_CELL_TEXT = 32_767;
const MIN_WIDTH = 6;
const MAX_WIDTH = 60;

/** Cell styles: indexes into cellXfs in STYLES_XML. */
const HEADER_STYLE = 1;
const COLUMN_STYLES: Record<ColumnFormat, number> = {
  text: 0,
  number: 0,
  decimal: 2,
  date: 3,
  dateTime: 4,
  time: 5,
};

/** The workbook's bytes, ready to save as an .xlsx file. */
export function buildXlsx(
  sheets: readonly Sheet[],
  options: WorkbookOptions = {},
): Uint8Array<ArrayBuffer> {
  if (sheets.length === 0) throw new Error('A workbook needs at least one sheet.');
  const created = options.created ?? new Date();
  const names = sheetNames(sheets);
  const files: [path: string, xml: string][] = [
    ['[Content_Types].xml', contentTypes(sheets.length)],
    ['_rels/.rels', ROOT_RELS],
    ['docProps/core.xml', coreProperties(options, created)],
    ['xl/workbook.xml', workbook(sheets, names)],
    ['xl/_rels/workbook.xml.rels', workbookRels(sheets.length)],
    ['xl/styles.xml', STYLES_XML],
    ...sheets.map((sheet, index): [string, string] => [
      `xl/worksheets/sheet${index + 1}.xml`,
      worksheet(sheet, index === 0, options.rightToLeft ?? false),
    ]),
  ];
  const encoder = new TextEncoder();
  return zip(
    files.map(([path, xml]) => ({ path, data: encoder.encode(xml) })),
    created,
  );
}

/** A date and time as Excel stores it: days since 1899-12-30, in local time. */
export function excelDate(date: Date): number {
  const local = Date.UTC(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
  );
  return local / 86_400_000 + 25_569;
}

/** A time of day ('HH:mm') as Excel stores it: a fraction of a day. */
export function timeOfDay(value: string): number {
  const [hours = 0, minutes = 0] = value.split(':').map(Number);
  return (hours * 60 + minutes) / 1440;
}

/** 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

// The XML parts.

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const DOC_RELS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

const ROOT_RELS =
  XML_DECLARATION +
  `<Relationships xmlns="${PACKAGE_RELS_NS}">` +
  `<Relationship Id="rId1" Type="${DOC_RELS_NS}/officeDocument" Target="xl/workbook.xml"/>` +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
  '</Relationships>';

/**
 * 0: plain. 1: the header row (bold, shaded). 2: two decimals. 3: date. 4: date and time.
 * 5: time. Dates are written year first, so they read the same in every language.
 */
const STYLES_XML =
  XML_DECLARATION +
  `<styleSheet xmlns="${MAIN_NS}">` +
  '<numFmts count="3">' +
  '<numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>' +
  '<numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm"/>' +
  '<numFmt numFmtId="166" formatCode="hh:mm"/>' +
  '</numFmts>' +
  '<fonts count="2">' +
  '<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  '</fonts>' +
  '<fills count="3">' +
  '<fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill>' +
  '</fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="6">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

function contentTypes(sheetCount: number): string {
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const sheets = Array.from(
    { length: sheetCount },
    (_, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="${type}.worksheet+xml"/>`,
  );
  return (
    XML_DECLARATION +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>` +
    sheets.join('') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '</Types>'
  );
}

function coreProperties(options: WorkbookOptions, created: Date): string {
  // W3CDTF, without the milliseconds.
  const when = created.toISOString().replace(/\.\d+Z$/, 'Z');
  return (
    XML_DECLARATION +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    (options.title ? `<dc:title>${escapeXml(options.title)}</dc:title>` : '') +
    (options.author ? `<dc:creator>${escapeXml(options.author)}</dc:creator>` : '') +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${when}</dcterms:created>` +
    '</cp:coreProperties>'
  );
}

function workbook(sheets: readonly Sheet[], names: readonly string[]): string {
  const entries = names.map(
    (name, index) =>
      `<sheet name="${escapeXml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
  );
  // Excel keeps each sheet's filter range under this hidden name.
  const filters = sheets.map((sheet, index) => {
    const end = lastCell(sheet);
    const range = `'${names[index].replace(/'/g, "''")}'!$A$1:$${end.column}$${end.row}`;
    return `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${escapeXml(range)}</definedName>`;
  });
  return (
    XML_DECLARATION +
    `<workbook xmlns="${MAIN_NS}" xmlns:r="${DOC_RELS_NS}">` +
    '<bookViews><workbookView/></bookViews>' +
    `<sheets>${entries.join('')}</sheets>` +
    `<definedNames>${filters.join('')}</definedNames>` +
    '</workbook>'
  );
}

function workbookRels(sheetCount: number): string {
  const sheets = Array.from(
    { length: sheetCount },
    (_, index) =>
      `<Relationship Id="rId${index + 1}" Type="${DOC_RELS_NS}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  );
  return (
    XML_DECLARATION +
    `<Relationships xmlns="${PACKAGE_RELS_NS}">` +
    sheets.join('') +
    `<Relationship Id="rId${sheetCount + 1}" Type="${DOC_RELS_NS}/styles" Target="styles.xml"/>` +
    '</Relationships>'
  );
}

/**
 * One sheet: the header row (frozen, with filters), then the rows. Excel needs the elements in
 * the schema's order.
 */
function worksheet(sheet: Sheet, first: boolean, rightToLeft: boolean): string {
  const end = lastCell(sheet);
  const range = `A1:${end.column}${end.row}`;
  const view =
    `<sheetView workbookViewId="0"${first ? ' tabSelected="1"' : ''}${rightToLeft ? ' rightToLeft="1"' : ''}>` +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
    '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' +
    '</sheetView>';
  const widths = sheet.columns.map((column, index) => {
    const width = column.width ?? fitWidth(column, index, sheet.rows);
    return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`;
  });
  const header = row(
    1,
    sheet.columns.map((column) => column.header),
    () => HEADER_STYLE,
  );
  const body = sheet.rows.map((cells, index) =>
    row(index + 2, cells, (column) => COLUMN_STYLES[sheet.columns[column]?.format ?? 'text']),
  );
  return (
    XML_DECLARATION +
    `<worksheet xmlns="${MAIN_NS}" xmlns:r="${DOC_RELS_NS}">` +
    `<dimension ref="${range}"/>` +
    `<sheetViews>${view}</sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    (widths.length > 0 ? `<cols>${widths.join('')}</cols>` : '') +
    `<sheetData>${header}${body.join('')}</sheetData>` +
    `<autoFilter ref="${range}"/>` +
    '</worksheet>'
  );
}

/** The bottom-right cell of the header and the rows: where the sheet's filter ends. */
function lastCell(sheet: Sheet): { column: string; row: number } {
  return { column: columnName(Math.max(1, sheet.columns.length) - 1), row: sheet.rows.length + 1 };
}

function row(number: number, cells: readonly CellValue[], style: (column: number) => number) {
  const xml = cells.map((value, column) =>
    cell(`${columnName(column)}${number}`, value, style(column)),
  );
  return `<row r="${number}">${xml.join('')}</row>`;
}

/** Empty cells are left out. Text goes inline, so no shared strings table is needed. */
function cell(ref: string, value: CellValue, style: number): string {
  const styled = style > 0 ? ` s="${style}"` : '';
  if (value === null || value === '') return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? ''
      : `<c r="${ref}"${styled}><v>${excelDate(value)}</v></c>`;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? `<c r="${ref}"${styled}><v>${value}</v></c>` : '';
  }
  return `<c r="${ref}"${styled} t="inlineStr"><is><t xml:space="preserve">${cellText(value)}</t></is></c>`;
}

/**
 * Fits the longest value, and the header with room for its filter button. Widths count digits,
 * and letters are often wider, so there's a little to spare.
 */
function fitWidth(column: SheetColumn, index: number, rows: Sheet['rows']): number {
  let widest = column.header.length + 3;
  for (const cells of rows) widest = Math.max(widest, shownLength(cells[index] ?? null, column));
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, widest + 2));
}

function shownLength(value: CellValue, column: SheetColumn): number {
  if (value === null) return 0;
  switch (column.format) {
    case 'date':
      return 10;
    case 'dateTime':
      return 16;
    case 'time':
      return 5;
    case 'decimal':
      return typeof value === 'number' ? value.toFixed(2).length : String(value).length;
    default:
      return value instanceof Date ? 16 : String(value).length;
  }
}

/**
 * Excel's rules for sheet names: up to 31 characters, none of : \ / ? * [ ], no ' at either
 * end, unique ignoring case, and not "History" (it's reserved).
 */
function sheetNames(sheets: readonly Sheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((sheet, index) => {
    let base = sheet.name
      .replace(/[:\\/?*[\]]/g, ' ')
      .replace(/^'+|'+$/g, '')
      .trim()
      .slice(0, 31);
    if (!base || base.toLowerCase() === 'history') base = `${base || 'Sheet'} ${index + 1}`;
    let name = base;
    for (let copy = 2; used.has(name.toLowerCase()); copy++) {
      const suffix = ` (${copy})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

/** Characters XML 1.0 doesn't allow (control characters other than tab and line breaks). */
const INVALID_XML_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

function escapeXml(text: string): string {
  return text
    .replace(INVALID_XML_CHARACTERS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Excel reads _xHHHH_ in cell text as an escaped character, so a literal one is escaped too. */
function cellText(text: string): string {
  return escapeXml(text.slice(0, MAX_CELL_TEXT)).replace(/_(x[0-9a-fA-F]{4}_)/g, '_x005F_$1');
}

// The zip container: each file stored as is, with its CRC-32.

interface ZipFile {
  path: string;
  data: Uint8Array;
}

function zip(files: readonly ZipFile[], modified: Date): Uint8Array<ArrayBuffer> {
  const time =
    (modified.getHours() << 11) | (modified.getMinutes() << 5) | (modified.getSeconds() >> 1);
  const date =
    ((Math.max(1980, modified.getFullYear()) - 1980) << 9) |
    ((modified.getMonth() + 1) << 5) |
    modified.getDate();
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.path);
    const size = file.data.length;
    // Version 2.0, no flags, stored (no compression), the time, the CRC, the sizes, no extra field.
    const fields: Field[] = [
      [2, 20],
      [2, 0],
      [2, 0],
      [2, time],
      [2, date],
      [4, crc32(file.data)],
      [4, size],
      [4, size],
      [2, name.length],
      [2, 0],
    ];
    const header = record([[4, 0x04034b50], ...fields], name);
    // The central directory repeats it, with where the file starts.
    directory.push(
      record(
        [[4, 0x02014b50], [2, 20], ...fields, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]],
        name,
      ),
    );
    parts.push(header, file.data);
    offset += header.length + size;
  }
  const directorySize = directory.reduce((sum, entry) => sum + entry.length, 0);
  const end = record([
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, files.length],
    [2, files.length],
    [4, directorySize],
    [4, offset],
    [2, 0],
  ]);
  return concat([...parts, ...directory, end]);
}

/** A little-endian field of 2 or 4 bytes. */
type Field = readonly [size: 2 | 4, value: number];

function record(fields: readonly Field[], tail: Uint8Array = new Uint8Array(0)): Uint8Array {
  const size = fields.reduce((sum, [bytes]) => sum + bytes, 0);
  const out = new Uint8Array(size + tail.length);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [bytes, value] of fields) {
    if (bytes === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += bytes;
  }
  out.set(tail, at);
  return out;
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

let crcTable: Uint32Array | undefined;

/** The CRC-32 checksum zip files use. */
export function crc32(data: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
