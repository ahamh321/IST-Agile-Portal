import { Requirement, RequirementStatus } from '../models';
import { buildXlsx, Sheet } from './xlsx';

export interface ParsedWorkbook {
  sheetName: string;
  rows: string[][];
}

export interface ParsedRequirementRow {
  rowNumber: number;
  code: string;
  title: string;
  description: string;
  module: string;
  priority: string;
  status: RequirementStatus;
  include: boolean;
  duplicateInFile: boolean;
  duplicateExisting: boolean;
  missingTitle: boolean;
}

/**
 * Limits on an imported workbook, so a crafted file can't freeze or crash the page: the file's
 * size, what its parts may unzip to (a "zip bomb" is tiny and unzips to gigabytes), and the rows
 * and columns read. A requirements sheet needs a handful of columns.
 */
export const IMPORT_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  unzippedBytes: 50 * 1024 * 1024,
  rows: 5000,
  columns: 100,
} as const;

const VALID_STATUSES: ReadonlySet<RequirementStatus> = new Set([
  'draft',
  'approved',
  'in-progress',
  'completed',
]);

/**
 * Reads an `.xlsx` or `.xls` spreadsheet from a `File` or raw `ArrayBuffer` without third-party
 * dependencies. Supports OOXML `.xlsx` (stored and DEFLATE-compressed), SpreadsheetML 2003 XML
 * `.xls`, HTML-table `.xls`, and binary OLE2/BIFF8 `.xls` workbooks.
 */
export async function parseExcelFile(
  source: ArrayBuffer | Uint8Array | File,
  fileName?: string,
): Promise<ParsedWorkbook> {
  const name = (fileName ?? (source instanceof File ? source.name : 'workbook.xlsx')).toLowerCase();
  if (!name.endsWith('.xlsx') && !name.endsWith('.xls')) {
    throw new Error('INVALID_FILE_TYPE');
  }

  let bytes: Uint8Array;
  if (ArrayBuffer.isView(source)) {
    bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  } else if (typeof File !== 'undefined' && source instanceof File) {
    bytes = new Uint8Array(await readFileBytes(source));
  } else {
    bytes = new Uint8Array(source as ArrayBuffer);
  }

  if (bytes.length < 4) {
    throw new Error('EMPTY_WORKBOOK');
  }
  if (bytes.length > IMPORT_LIMITS.fileBytes) {
    throw new Error('FILE_TOO_LARGE');
  }
  const workbook = await parseWorkbookBytes(bytes);
  if (workbook.rows.length > IMPORT_LIMITS.rows) {
    throw new Error('TOO_MANY_ROWS');
  }
  return workbook;
}

/** The workbook in `bytes`, whichever format it is. */
async function parseWorkbookBytes(bytes: Uint8Array): Promise<ParsedWorkbook> {
  // PK\x03\x04 ZIP archive (.xlsx)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return parseXlsxBytes(bytes);
  }

  // OLE2 Compound Document (\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1) (.xls binary)
  if (
    bytes.length >= 512 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    return parseBiff8Xls(bytes);
  }

  // Text-based .xls exports (SpreadsheetML 2003 XML or HTML table)
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
  if (text.includes('<Workbook') || text.includes('<ss:Workbook')) {
    return parseSpreadsheetMl(text);
  }
  if (text.toLowerCase().includes('<table')) {
    return parseHtmlTable(text);
  }

  throw new Error('PARSE_ERROR');
}

function readFileBytes(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('PARSE_ERROR'));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Generates an `.xlsx` requirements import template using the portal's native OOXML writer.
 */
export function buildRequirementsTemplateXlsx(): Uint8Array<ArrayBuffer> {
  const sheet: Sheet = {
    name: 'Requirements',
    columns: [
      { header: 'Code', format: 'text', width: 14 },
      { header: 'Title', format: 'text', width: 34 },
      { header: 'Description', format: 'text', width: 48 },
      { header: 'Module', format: 'text', width: 20 },
      { header: 'Priority', format: 'text', width: 14 },
      { header: 'Status', format: 'text', width: 14 },
    ],
    rows: [
      [
        'REQ-101',
        'Customs tariff validation rule',
        'Validate HS code check digit and currency conversion before declaration posting.',
        'Forwarding',
        'High',
        'draft',
      ],
      [
        'REQ-102',
        'Multi-branch invoice sequence',
        'Generate continuous tax invoice numbers per branch and fiscal year.',
        'Billing',
        'Medium',
        'approved',
      ],
    ],
  };
  return buildXlsx([sheet], { title: 'IST Requirements Template' });
}

/**
 * Maps raw spreadsheet rows into editable preview rows, detecting header columns automatically
 * and flagging missing titles as well as in-file and project-level duplicates.
 */
export function extractRequirementsFromRows(
  rawRows: readonly (readonly string[])[],
  existing: readonly Requirement[],
): ParsedRequirementRow[] {
  const nonEmpty = rawRows
    .map((cells) => cells.map((cell) => cell.trim()))
    .filter((cells) => cells.some((cell) => cell.length > 0));

  if (nonEmpty.length === 0) return [];

  const headerInfo = detectHeaderColumns(nonEmpty[0]);
  const dataRows = headerInfo.hasHeader ? nonEmpty.slice(1) : nonEmpty;
  const startRow = headerInfo.hasHeader ? 2 : 1;

  const parsed: ParsedRequirementRow[] = dataRows.map((cells, index) => {
    const code = (cells[headerInfo.code] ?? '').trim();
    const title = (cells[headerInfo.title] ?? '').trim();
    const description = (cells[headerInfo.description] ?? '').trim();
    const module = (cells[headerInfo.module] ?? '').trim();
    const priority = normalizePriority((cells[headerInfo.priority] ?? '').trim());
    const status = normalizeStatus((cells[headerInfo.status] ?? '').trim());
    return {
      rowNumber: startRow + index,
      code,
      title,
      description,
      module,
      priority,
      status,
      include: title.length > 0,
      duplicateInFile: false,
      duplicateExisting: false,
      missingTitle: title.length === 0,
    };
  });

  return recomputeDuplicates(parsed, existing);
}

/**
 * Re-evaluates duplicate flags and inclusion state after the user edits preview rows.
 */
export function recomputeDuplicates(
  rows: readonly ParsedRequirementRow[],
  existing: readonly Requirement[],
): ParsedRequirementRow[] {
  const existingTitles = new Set(existing.map((r) => normalizeKey(r.title)).filter(Boolean));
  const existingCodes = new Set(existing.map((r) => normalizeKey(r.code)).filter(Boolean));

  const seenTitles = new Set<string>();
  const seenCodes = new Set<string>();

  return rows.map((row) => {
    const titleKey = normalizeKey(row.title);
    const codeKey = normalizeKey(row.code);
    const missingTitle = titleKey.length === 0;
    const duplicateExisting =
      (!missingTitle && existingTitles.has(titleKey)) ||
      (codeKey.length > 0 && existingCodes.has(codeKey));
    const duplicateInFile =
      (!missingTitle && seenTitles.has(titleKey)) || (codeKey.length > 0 && seenCodes.has(codeKey));

    if (titleKey) seenTitles.add(titleKey);
    if (codeKey) seenCodes.add(codeKey);

    const hasIssue = missingTitle || duplicateExisting || duplicateInFile;
    return {
      ...row,
      missingTitle,
      duplicateExisting,
      duplicateInFile,
      include: hasIssue ? false : row.include,
    };
  });
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizePriority(value: string): string {
  const low = value.trim().toLowerCase();
  if (!low) return 'Medium';
  if (low === 'critical' || low === 'urgent' || low === 'عاجل' || low === 'حرج') return 'Critical';
  if (low === 'high' || low === 'مرتفع' || low === 'عالي') return 'High';
  if (low === 'low' || low === 'منخفض') return 'Low';
  if (low === 'medium' || low === 'normal' || low === 'متوسط') return 'Medium';
  return value.trim();
}

function normalizeStatus(value: string): RequirementStatus {
  const low = value.trim().toLowerCase().replace(/\s+/g, '-');
  if (VALID_STATUSES.has(low as RequirementStatus)) {
    return low as RequirementStatus;
  }
  if (low === 'inprogress' || low === 'in_progress' || low === 'قيد-التنفيذ') return 'in-progress';
  if (low === 'done' || low === 'مكتمل') return 'completed';
  if (low === 'معتمد') return 'approved';
  return 'draft';
}

interface ColumnMap {
  hasHeader: boolean;
  code: number;
  title: number;
  description: number;
  module: number;
  priority: number;
  status: number;
}

function detectHeaderColumns(firstRow: readonly string[]): ColumnMap {
  const defaults: ColumnMap = {
    hasHeader: false,
    code: 0,
    title: 1,
    description: 2,
    module: 3,
    priority: 4,
    status: 5,
  };

  let code = -1;
  let title = -1;
  let description = -1;
  let module = -1;
  let priority = -1;
  let status = -1;

  firstRow.forEach((raw, idx) => {
    const cell = raw.trim().toLowerCase();
    if (!cell) return;
    if (
      code === -1 &&
      (cell === 'code' ||
        cell === 'id' ||
        cell === 'req id' ||
        cell === 'req code' ||
        cell === 'ref' ||
        cell === 'الكود' ||
        cell === 'الرمز')
    ) {
      code = idx;
    } else if (
      title === -1 &&
      (cell.includes('title') ||
        cell.includes('requirement') ||
        cell === 'name' ||
        cell.includes('summary') ||
        cell.includes('العنوان') ||
        cell.includes('المتطلب'))
    ) {
      title = idx;
    } else if (
      description === -1 &&
      (cell.includes('desc') ||
        cell.includes('detail') ||
        cell.includes('notes') ||
        cell.includes('الوصف') ||
        cell.includes('التفاصيل'))
    ) {
      description = idx;
    } else if (
      module === -1 &&
      (cell.includes('module') ||
        cell.includes('system') ||
        cell.includes('component') ||
        cell.includes('area') ||
        cell.includes('الوحدة') ||
        cell.includes('النظام'))
    ) {
      module = idx;
    } else if (
      priority === -1 &&
      (cell.includes('priority') || cell.includes('severity') || cell.includes('الأولوية'))
    ) {
      priority = idx;
    } else if (status === -1 && (cell.includes('status') || cell.includes('الحالة'))) {
      status = idx;
    }
  });

  const matchedCount = [code, title, description, module, priority, status].filter(
    (idx) => idx !== -1,
  ).length;

  if (matchedCount >= 2 || title !== -1) {
    return {
      hasHeader: true,
      code: code !== -1 ? code : 0,
      title: title !== -1 ? title : code === 0 ? 1 : 0,
      description: description !== -1 ? description : 2,
      module: module !== -1 ? module : 3,
      priority: priority !== -1 ? priority : 4,
      status: status !== -1 ? status : 5,
    };
  }

  return defaults;
}

// ---------------- OOXML (.xlsx) Reader ----------------

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

async function parseXlsxBytes(bytes: Uint8Array): Promise<ParsedWorkbook> {
  const entries = readZipEntries(bytes);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));

  const readText = async (path: string): Promise<string | null> => {
    const normalized = path.replace(/^\/+/, '');
    const entry = byName.get(normalized);
    if (!entry) return null;
    const raw = await extractZipEntry(bytes, entry);
    return new TextDecoder('utf-8', { fatal: false }).decode(raw);
  };

  const sharedStringsXml = await readText('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsXml ? parseSharedStrings(sharedStringsXml) : [];

  let sheetName = 'Sheet1';
  let sheetPath = 'xl/worksheets/sheet1.xml';

  const workbookXml = await readText('xl/workbook.xml');
  const relsXml = await readText('xl/_rels/workbook.xml.rels');

  if (workbookXml) {
    const firstSheetMatch =
      /<sheet\b[^>]*name="([^"]*)"[^>]*r:id="([^"]*)"|<sheet\b[^>]*r:id="([^"]*)"[^>]*name="([^"]*)"/i.exec(
        workbookXml,
      );
    const parsedName = firstSheetMatch?.[1] ?? firstSheetMatch?.[4];
    const rId = firstSheetMatch?.[2] ?? firstSheetMatch?.[3];
    if (parsedName) sheetName = decodeXml(parsedName);

    if (rId && relsXml) {
      const relRegex = /<Relationship\b([^>]*)\/?>/gi;
      let match: RegExpExecArray | null;
      while ((match = relRegex.exec(relsXml)) !== null) {
        const attrs = match[1] ?? '';
        const idAttr = /\bId="([^"]*)"/i.exec(attrs)?.[1];
        const targetAttr = /\bTarget="([^"]*)"/i.exec(attrs)?.[1];
        if (idAttr === rId && targetAttr) {
          sheetPath = targetAttr.startsWith('xl/')
            ? targetAttr
            : `xl/${targetAttr.replace(/^\/+/, '')}`;
          break;
        }
      }
    }
  }

  let sheetXml = await readText(sheetPath);
  if (!sheetXml) {
    const fallback = entries.find((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name));
    if (fallback) sheetXml = await readText(fallback.name);
  }
  if (!sheetXml) {
    throw new Error('PARSE_ERROR');
  }

  const rows = parseWorksheetXml(sheetXml, sharedStrings);
  return { sheetName, rows };
}

function readZipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate End of Central Directory (0x06054b50) scanning backwards
  const minOffset = Math.max(0, bytes.length - 65_557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  if (eocdOffset !== -1) {
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const cdEnd = Math.min(bytes.length, cdOffset + cdSize);
    const entries: ZipEntry[] = [];
    let pos = cdOffset;
    while (pos + 46 <= cdEnd && view.getUint32(pos, true) === 0x02014b50) {
      const method = view.getUint16(pos + 10, true);
      const compressedSize = view.getUint32(pos + 20, true);
      const uncompressedSize = view.getUint32(pos + 24, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localHeaderOffset = view.getUint32(pos + 42, true);
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      entries.push({
        name,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
      pos += 46 + nameLen + extraLen + commentLen;
    }
    if (entries.length > 0) return entries;
  }

  // Fallback: walk Local File Headers sequentially
  const fallbackEntries: ZipEntry[] = [];
  let pos = 0;
  while (pos + 30 <= bytes.length && view.getUint32(pos, true) === 0x04034b50) {
    const flags = view.getUint16(pos + 6, true);
    const method = view.getUint16(pos + 8, true);
    const compressedSize = view.getUint32(pos + 18, true);
    const uncompressedSize = view.getUint32(pos + 22, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    if ((flags & 0x08) !== 0 && compressedSize === 0) break;
    const name = decoder.decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
    fallbackEntries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset: pos,
    });
    pos += 30 + nameLen + extraLen + compressedSize;
  }
  return fallbackEntries;
}

async function extractZipEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localHeaderOffset;
  if (off + 30 > bytes.length || view.getUint32(off, true) !== 0x04034b50) {
    throw new Error('PARSE_ERROR');
  }
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const payload = bytes.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) {
    return payload;
  }
  if (entry.method === 8) {
    return inflateRaw(payload, entry.uncompressedSize);
  }
  throw new Error('PARSE_ERROR');
}

async function inflateRaw(compressed: Uint8Array, expectedSize: number): Promise<Uint8Array> {
  let ds: DecompressionStream | null = null;
  try {
    ds = typeof DecompressionStream !== 'undefined' ? new DecompressionStream('deflate-raw') : null;
  } catch {
    // The browser/runtime rejects deflate-raw: the pure TS inflate below does it.
  }
  if (!ds) return inflateRawPure(compressed, expectedSize);

  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const writer = ds.writable.getWriter();
  // Not awaited: the reader below pulls the output, and a refused write rejects it too.
  writer
    .write(copy)
    .then(() => writer.close())
    .catch(() => undefined);
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      // Read in pieces and stopped at the limit: a zip bomb never gets to fill the memory.
      if (total > IMPORT_LIMITS.unzippedBytes) {
        await reader.cancel();
        throw new Error('FILE_TOO_LARGE');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'FILE_TOO_LARGE') throw error;
    throw new Error('PARSE_ERROR');
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Pure-TS RFC 1951 deflate-raw decompressor (works identically in browser & jsdom Vitest). */
function inflateRawPure(data: Uint8Array, expectedSize = 0): Uint8Array {
  let bitPos = 0;
  const readBits = (count: number): number => {
    let val = 0;
    for (let i = 0; i < count; i++) {
      const byteIdx = bitPos >> 3;
      const bitIdx = bitPos & 7;
      val |= ((data[byteIdx] >> bitIdx) & 1) << i;
      bitPos++;
    }
    return val;
  };
  const alignByte = () => {
    bitPos = (bitPos + 7) & ~7;
  };

  const out: number[] = [];
  let isFinal = 0;
  const totalBits = data.length * 8;
  /** Past the end of the data every bit reads 0: stop rather than loop forever. */
  const check = () => {
    if (bitPos > totalBits) throw new Error('PARSE_ERROR');
    if (out.length > IMPORT_LIMITS.unzippedBytes) throw new Error('FILE_TOO_LARGE');
  };
  void expectedSize;

  while (!isFinal) {
    check();
    isFinal = readBits(1);
    const type = readBits(2);
    if (type === 0) {
      alignByte();
      const byteIdx = bitPos >> 3;
      const len = data[byteIdx] | (data[byteIdx + 1] << 8);
      bitPos += 32;
      const start = bitPos >> 3;
      for (let i = 0; i < len; i++) out.push(data[start + i]);
      bitPos += len * 8;
    } else if (type === 1 || type === 2) {
      const { litTree, distTree } =
        type === 1 ? fixedHuffmanTrees() : dynamicHuffmanTrees(readBits);
      while (true) {
        check();
        const sym = decodeSymbol(readBits, litTree);
        if (sym < 256) {
          out.push(sym);
        } else if (sym === 256) {
          break;
        } else {
          const lenIdx = sym - 257;
          const length = LEN_BASE[lenIdx] + readBits(LEN_EXTRA[lenIdx]);
          const distSym = decodeSymbol(readBits, distTree);
          const dist = DIST_BASE[distSym] + readBits(DIST_EXTRA[distSym]);
          // A copy from before the start (or a bad code) means the data is damaged.
          if (!(dist >= 1 && dist <= out.length) || !(length >= 0)) {
            throw new Error('PARSE_ERROR');
          }
          for (let i = 0; i < length; i++) {
            out.push(out[out.length - dist]);
          }
        }
      }
    } else {
      throw new Error('PARSE_ERROR');
    }
  }
  return new Uint8Array(out);
}

interface HuffTree {
  counts: number[];
  symbols: number[];
}

const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function buildHuffTree(lengths: readonly number[]): HuffTree {
  const maxBits = Math.max(1, ...lengths);
  const counts = new Array<number>(maxBits + 1).fill(0);
  for (const len of lengths) {
    if (len > 0) counts[len]++;
  }
  const offsets = new Array<number>(maxBits + 1).fill(0);
  let total = 0;
  for (let b = 1; b <= maxBits; b++) {
    offsets[b] = total;
    total += counts[b];
  }
  const symbols = new Array<number>(total).fill(0);
  for (let sym = 0; sym < lengths.length; sym++) {
    const len = lengths[sym];
    if (len > 0) {
      symbols[offsets[len]++] = sym;
    }
  }
  return { counts, symbols };
}

function decodeSymbol(readBits: (n: number) => number, tree: HuffTree): number {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let len = 1; len < tree.counts.length; len++) {
    code |= readBits(1);
    const count = tree.counts[len];
    if (code - count < first) {
      return tree.symbols[index + (code - first)];
    }
    index += count;
    first += count;
    first <<= 1;
    code <<= 1;
  }
  throw new Error('PARSE_ERROR');
}

function fixedHuffmanTrees(): { litTree: HuffTree; distTree: HuffTree } {
  const litLengths = new Array<number>(288);
  for (let i = 0; i <= 143; i++) litLengths[i] = 8;
  for (let i = 144; i <= 255; i++) litLengths[i] = 9;
  for (let i = 256; i <= 279; i++) litLengths[i] = 7;
  for (let i = 280; i <= 287; i++) litLengths[i] = 8;
  const distLengths = new Array<number>(32).fill(5);
  return {
    litTree: buildHuffTree(litLengths),
    distTree: buildHuffTree(distLengths),
  };
}

function dynamicHuffmanTrees(readBits: (n: number) => number): {
  litTree: HuffTree;
  distTree: HuffTree;
} {
  const hlit = readBits(5) + 257;
  const hdist = readBits(5) + 1;
  const hclen = readBits(4) + 4;
  const clLengths = new Array<number>(19).fill(0);
  for (let i = 0; i < hclen; i++) {
    clLengths[CL_ORDER[i]] = readBits(3);
  }
  const clTree = buildHuffTree(clLengths);
  const allLengths: number[] = [];
  while (allLengths.length < hlit + hdist) {
    const sym = decodeSymbol(readBits, clTree);
    if (sym < 16) {
      allLengths.push(sym);
    } else if (sym === 16) {
      const prev = allLengths[allLengths.length - 1] ?? 0;
      const rep = readBits(2) + 3;
      for (let i = 0; i < rep; i++) allLengths.push(prev);
    } else if (sym === 17) {
      const rep = readBits(3) + 3;
      for (let i = 0; i < rep; i++) allLengths.push(0);
    } else {
      const rep = readBits(7) + 11;
      for (let i = 0; i < rep; i++) allLengths.push(0);
    }
  }
  return {
    litTree: buildHuffTree(allLengths.slice(0, hlit)),
    distTree: buildHuffTree(allLengths.slice(hlit)),
  };
}

function parseSharedStrings(xml: string): string[] {
  const result: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let match: RegExpExecArray | null;
  while ((match = siRegex.exec(xml)) !== null) {
    const inner = match[1] ?? '';
    const tParts: string[] = [];
    const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      tParts.push(decodeXml(tMatch[1] ?? ''));
    }
    result.push(tParts.join(''));
  }
  return result;
}

function parseWorksheetXml(xml: string, sharedStrings: readonly string[]): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<row\b([^>]*)>([\s\S]*?)<\/row>/gi;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    const rowBody = rowMatch[2] ?? '';
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const attrs = cellMatch[1] ?? '';
      const body = cellMatch[2] ?? '';
      const ref = /\br="([A-Z]+)\d+"/i.exec(attrs)?.[1];
      const colIndex = ref ? columnIndex(ref) : cells.length;
      // "XFD1" or a made-up "ZZZZZZZ1" would pad the row with millions of cells.
      if (colIndex >= IMPORT_LIMITS.columns) continue;
      const type = /\bt="([^"]*)"/i.exec(attrs)?.[1] ?? '';

      let value = '';
      if (type === 'inlineStr') {
        const tMatch = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/i.exec(body);
        value = decodeXml(tMatch?.[1] ?? '');
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body);
        const raw = decodeXml(vMatch?.[1] ?? '');
        if (type === 's') {
          const idx = Number(raw);
          value = Number.isInteger(idx) && idx >= 0 ? (sharedStrings[idx] ?? '') : '';
        } else if (type === 'b') {
          value = raw === '1' ? 'TRUE' : 'FALSE';
        } else {
          value = raw;
        }
      }

      while (cells.length <= colIndex) cells.push('');
      cells[colIndex] = value;
    }

    rows.push(cells);
    if (rows.length > IMPORT_LIMITS.rows) throw new Error('TOO_MANY_ROWS');
  }
  return rows;
}

function columnIndex(colLetters: string): number {
  let index = 0;
  for (const ch of colLetters.toUpperCase()) {
    index = index * 26 + (ch.charCodeAt(0) - 64);
  }
  return Math.max(0, index - 1);
}

// ---------------- SpreadsheetML 2003 & HTML (.xls) ----------------

function parseSpreadsheetMl(xml: string): ParsedWorkbook {
  const sheetMatch = /<(?:ss:)?Worksheet\b[^>]*?(?:ss:Name|Name)="([^"]*)"/i.exec(xml);
  const sheetName = decodeXml(sheetMatch?.[1] ?? 'Sheet1');
  const rows: string[][] = [];
  const rowRegex = /<(?:ss:)?Row\b[^>]*>([\s\S]*?)<\/(?:ss:)?Row>/gi;
  let rMatch: RegExpExecArray | null;
  while ((rMatch = rowRegex.exec(xml)) !== null) {
    const rowBody = rMatch[1] ?? '';
    const cells: string[] = [];
    const cellRegex = /<(?:ss:)?Cell\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Cell>)/gi;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = cellRegex.exec(rowBody)) !== null) {
      const attrs = cMatch[1] ?? '';
      const body = cMatch[2] ?? '';
      const ssIndex = /\bss:Index="(\d+)"/i.exec(attrs)?.[1];
      const idx = ssIndex ? Number(ssIndex) - 1 : cells.length;
      if (!(idx >= 0 && idx < IMPORT_LIMITS.columns)) continue;
      const dataMatch = /<(?:ss:)?Data\b[^>]*>([\s\S]*?)<\/(?:ss:)?Data>/i.exec(body);
      const val = decodeXml((dataMatch?.[1] ?? body).replace(/<[^>]+>/g, ''));
      while (cells.length <= idx) cells.push('');
      cells[idx] = val;
    }
    rows.push(cells);
    if (rows.length > IMPORT_LIMITS.rows) throw new Error('TOO_MANY_ROWS');
  }
  return { sheetName, rows };
}

function parseHtmlTable(html: string): ParsedWorkbook {
  const rows: string[][] = [];
  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(html)) !== null) {
    const cells: string[] = [];
    const cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = cellRegex.exec(trMatch[1] ?? '')) !== null) {
      if (cells.length >= IMPORT_LIMITS.columns) break;
      cells.push(decodeXml((cMatch[1] ?? '').replace(/<[^>]+>/g, '')).trim());
    }
    if (cells.length > 0) rows.push(cells);
    if (rows.length > IMPORT_LIMITS.rows) throw new Error('TOO_MANY_ROWS');
  }
  return { sheetName: 'Sheet1', rows };
}

// ---------------- Binary OLE2 / BIFF8 (.xls) Reader ----------------

function parseBiff8Xls(bytes: Uint8Array): ParsedWorkbook {
  const stream = extractOle2WorkbookStream(bytes);
  if (!stream) throw new Error('PARSE_ERROR');
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);

  // Collect BIFF records, merging CONTINUE (0x003c) payloads where relevant for SST
  interface BiffRec {
    id: number;
    data: Uint8Array;
    continues: Uint8Array[];
  }
  const records: BiffRec[] = [];
  let pos = 0;
  while (pos + 4 <= stream.length) {
    const id = view.getUint16(pos, true);
    const len = view.getUint16(pos + 2, true);
    if (pos + 4 + len > stream.length) break;
    const data = stream.subarray(pos + 4, pos + 4 + len);
    if (id === 0x003c && records.length > 0) {
      records[records.length - 1].continues.push(data);
    } else {
      records.push({ id, data, continues: [] });
    }
    pos += 4 + len;
  }

  let sheetName = 'Sheet1';
  const sst: string[] = [];
  const cellGrid = new Map<number, Map<number, string>>();
  let inSheet = 0;
  let readingFirstSheet = false;

  const setCell = (r: number, c: number, val: string) => {
    if (c >= IMPORT_LIMITS.columns || r >= IMPORT_LIMITS.rows * 2) return;
    let rowMap = cellGrid.get(r);
    if (!rowMap) {
      rowMap = new Map<number, string>();
      cellGrid.set(r, rowMap);
    }
    rowMap.set(c, val);
  };

  for (const rec of records) {
    const rv = new DataView(rec.data.buffer, rec.data.byteOffset, rec.data.byteLength);
    if (rec.id === 0x0085 && rec.data.length >= 8 && sheetName === 'Sheet1') {
      // BOUNDSHEET
      sheetName = readBiffShortString(rec.data, 6);
    } else if (rec.id === 0x00fc) {
      // SST (Shared String Table)
      sst.push(...parseBiff8Sst(rec.data, rec.continues));
    } else if (rec.id === 0x0809 && rec.data.length >= 4) {
      // BOF
      const subStreamType = rv.getUint16(2, true);
      if (subStreamType === 0x0010) {
        inSheet++;
        readingFirstSheet = inSheet === 1;
      }
    } else if (rec.id === 0x000a) {
      // EOF
      if (readingFirstSheet) break;
    } else if (readingFirstSheet) {
      if (rec.id === 0x00fd && rec.data.length >= 10) {
        // LABELSST
        const r = rv.getUint16(0, true);
        const c = rv.getUint16(2, true);
        const idx = rv.getUint32(6, true);
        setCell(r, c, sst[idx] ?? '');
      } else if (rec.id === 0x0204 && rec.data.length >= 8) {
        // LABEL
        const r = rv.getUint16(0, true);
        const c = rv.getUint16(2, true);
        setCell(r, c, readBiffUnicodeString(rec.data, 6).text);
      } else if (rec.id === 0x0203 && rec.data.length >= 14) {
        // NUMBER
        const r = rv.getUint16(0, true);
        const c = rv.getUint16(2, true);
        const num = rv.getFloat64(6, true);
        setCell(r, c, Number.isFinite(num) ? String(num) : '');
      } else if (rec.id === 0x027e && rec.data.length >= 10) {
        // RK
        const r = rv.getUint16(0, true);
        const c = rv.getUint16(2, true);
        setCell(r, c, String(decodeRk(rv.getUint32(6, true))));
      } else if (rec.id === 0x00bd && rec.data.length >= 10) {
        // MULRK
        const r = rv.getUint16(0, true);
        const firstCol = rv.getUint16(2, true);
        const lastCol = rv.getUint16(rec.data.length - 2, true);
        for (
          let col = firstCol, off = 4;
          col <= lastCol && off + 6 <= rec.data.length - 2;
          col++, off += 6
        ) {
          setCell(r, col, String(decodeRk(rv.getUint32(off + 2, true))));
        }
      } else if (rec.id === 0x0205 && rec.data.length >= 8) {
        // BOOLERR
        const r = rv.getUint16(0, true);
        const c = rv.getUint16(2, true);
        const val = rec.data[6];
        const isErr = rec.data[7] !== 0;
        if (!isErr) setCell(r, c, val ? 'TRUE' : 'FALSE');
      }
    }
  }

  const maxRow = Math.max(-1, ...cellGrid.keys());
  const rows: string[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const rowMap = cellGrid.get(r);
    if (!rowMap) continue;
    const maxCol = Math.max(-1, ...rowMap.keys());
    const cells: string[] = [];
    for (let c = 0; c <= maxCol; c++) {
      cells.push(rowMap.get(c) ?? '');
    }
    rows.push(cells);
  }
  return { sheetName, rows };
}

function extractOle2WorkbookStream(bytes: Uint8Array): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(30, true);
  const sectorSize = 1 << sectorShift;
  const firstDirSector = view.getUint32(48, true);
  const fatCount = view.getUint32(44, true);

  // Build FAT table from DIFAT in header (up to 109 entries) + DIFAT chain if needed
  const fatSectors: number[] = [];
  for (let i = 0; i < Math.min(109, fatCount); i++) {
    const sec = view.getUint32(76 + i * 4, true);
    if (sec < 0xfffffffa) fatSectors.push(sec);
  }

  const fat: number[] = [];
  for (const sec of fatSectors) {
    const offset = (sec + 1) * sectorSize;
    for (let j = 0; j < sectorSize; j += 4) {
      if (offset + j + 4 <= bytes.length) {
        fat.push(view.getUint32(offset + j, true));
      }
    }
  }

  const readChain = (startSector: number, sizeLimit?: number): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let sec = startSector;
    let remaining = sizeLimit ?? Number.MAX_SAFE_INTEGER;
    const seen = new Set<number>();
    while (sec < 0xfffffffa && !seen.has(sec) && remaining > 0) {
      seen.add(sec);
      const offset = (sec + 1) * sectorSize;
      if (offset >= bytes.length) break;
      const take = Math.min(sectorSize, remaining, bytes.length - offset);
      chunks.push(bytes.subarray(offset, offset + take));
      remaining -= take;
      sec = fat[sec] ?? 0xfffffffe;
    }
    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  };

  const dirBytes = readChain(firstDirSector);
  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);

  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameLen = dirView.getUint16(off + 64, true);
    const type = dirBytes[off + 66];
    if (type !== 2 || nameLen < 2 || nameLen > 64) continue;
    let name = '';
    for (let i = 0; i < nameLen - 2; i += 2) {
      name += String.fromCharCode(dirView.getUint16(off + i, true));
    }
    if (name === 'Workbook' || name === 'Book') {
      const startSec = dirView.getUint32(off + 116, true);
      const streamSize = dirView.getUint32(off + 120, true);
      return readChain(startSec, streamSize);
    }
  }
  return null;
}

function readBiffShortString(data: Uint8Array, offset: number): string {
  const len = data[offset] ?? 0;
  const flags = data[offset + 1] ?? 0;
  const isUtf16 = (flags & 1) !== 0;
  let text = '';
  let p = offset + 2;
  for (let i = 0; i < len && p < data.length; i++) {
    if (isUtf16) {
      if (p + 1 >= data.length) break;
      text += String.fromCharCode(data[p] | (data[p + 1] << 8));
      p += 2;
    } else {
      text += String.fromCharCode(data[p]);
      p += 1;
    }
  }
  return text;
}

function readBiffUnicodeString(
  data: Uint8Array,
  offset: number,
): { text: string; nextOffset: number } {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const cch = dv.getUint16(offset, true);
  const flags = data[offset + 2] ?? 0;
  const isUtf16 = (flags & 0x01) !== 0;
  const hasExt = (flags & 0x04) !== 0;
  const hasRich = (flags & 0x08) !== 0;
  let pos = offset + 3;
  const rtRuns = hasRich ? dv.getUint16(pos, true) : 0;
  if (hasRich) pos += 2;
  const extSize = hasExt ? dv.getUint32(pos, true) : 0;
  if (hasExt) pos += 4;

  let text = '';
  for (let i = 0; i < cch && pos < data.length; i++) {
    if (isUtf16) {
      if (pos + 1 >= data.length) break;
      text += String.fromCharCode(data[pos] | (data[pos + 1] << 8));
      pos += 2;
    } else {
      text += String.fromCharCode(data[pos]);
      pos += 1;
    }
  }
  pos += rtRuns * 4 + extSize;
  return { text, nextOffset: pos };
}

function parseBiff8Sst(sstData: Uint8Array, continues: readonly Uint8Array[]): string[] {
  const totalLen = sstData.length + continues.reduce((s, c) => s + c.length, 0);
  const merged = new Uint8Array(totalLen);
  merged.set(sstData, 0);
  let at = sstData.length;
  for (const c of continues) {
    merged.set(c, at);
    at += c.length;
  }
  if (merged.length < 8) return [];
  const dv = new DataView(merged.buffer);
  const uniqueCount = dv.getUint32(4, true);
  const out: string[] = [];
  let pos = 8;
  for (let i = 0; i < uniqueCount && pos + 3 <= merged.length; i++) {
    const parsed = readBiffUnicodeString(merged, pos);
    out.push(parsed.text);
    pos = parsed.nextOffset;
  }
  return out;
}

function decodeRk(rk: number): number {
  const div100 = (rk & 1) !== 0;
  const isInt = (rk & 2) !== 0;
  let value: number;
  if (isInt) {
    value = rk >> 2;
  } else {
    const buf = new ArrayBuffer(8);
    const dv = new DataView(buf);
    dv.setUint32(4, rk & 0xfffffffc, true);
    dv.setUint32(0, 0, true);
    value = dv.getFloat64(0, true);
  }
  return div100 ? value / 100 : value;
}

function decodeXml(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}
