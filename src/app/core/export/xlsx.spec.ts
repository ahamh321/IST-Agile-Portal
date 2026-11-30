import { parseXml, readXlsx, xmlPart } from '../../testing/xlsx-files';
import { Sheet, buildXlsx, columnName, crc32, excelDate, timeOfDay } from './xlsx';

/** The cells of a parsed sheet by reference ("B2"), as their style and value. */
function cells(sheet: Document): Map<string, { style: string | null; value: string }> {
  return new Map(
    [...sheet.getElementsByTagName('c')].map((cell) => [
      cell.getAttribute('r') ?? '',
      { style: cell.getAttribute('s'), value: cell.textContent ?? '' },
    ]),
  );
}

describe('buildXlsx', () => {
  it('writes a zip of well-formed Office Open XML parts, one worksheet per sheet', () => {
    // The XML check itself catches malformed XML.
    expect(() => parseXml('<a><b></a>')).toThrow();

    const sheets: Sheet[] = [
      { name: 'Tasks', columns: [{ header: 'ID' }], rows: [['IST-1001']] },
      { name: 'Activity', columns: [{ header: 'Event' }], rows: [] },
    ];
    const files = readXlsx(
      buildXlsx(sheets, {
        title: 'IST Agile Portal',
        author: 'Islam Tarek',
        created: new Date(Date.UTC(2026, 10, 9, 12, 0, 0, 123)),
      }),
    );

    expect([...files.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    for (const path of files.keys()) xmlPart(files, path);
    const workbook = xmlPart(files, 'xl/workbook.xml');
    const names = [...workbook.getElementsByTagName('sheet')].map((sheet) => [
      sheet.getAttribute('name'),
      sheet.getAttribute('r:id'),
    ]);
    expect(names).toEqual([
      ['Tasks', 'rId1'],
      ['Activity', 'rId2'],
    ]);
    // Each sheet's filter range, the way Excel keeps it.
    const filters = [...workbook.getElementsByTagName('definedName')].map(
      (name) => name.textContent,
    );
    expect(filters).toEqual(["'Tasks'!$A$1:$A$2", "'Activity'!$A$1:$A$1"]);
    expect(files.get('xl/_rels/workbook.xml.rels')).toContain('Target="worksheets/sheet2.xml"');
    expect(files.get('[Content_Types].xml')).toContain('PartName="/xl/worksheets/sheet2.xml"');
    const core = files.get('docProps/core.xml');
    expect(core).toContain('<dc:title>IST Agile Portal</dc:title>');
    expect(core).toContain('<dc:creator>Islam Tarek</dc:creator>');
    expect(core).toContain('W3CDTF">2026-11-09T12:00:00Z</dcterms:created>');
  });

  it('writes text, numbers and dates under a bold, frozen and filtered header row', () => {
    const sheet: Sheet = {
      name: 'Tasks',
      columns: [
        { header: 'Title' },
        { header: 'Hours', format: 'decimal' },
        { header: 'When', format: 'dateTime' },
        { header: 'Notes', width: 40 },
      ],
      rows: [
        ['A & <B>', 1.5, new Date(2026, 10, 9, 12, 0), 'Line one\nline two'],
        [null, null, null, ''],
      ],
    };
    const xml = xmlPart(readXlsx(buildXlsx([sheet])), 'xl/worksheets/sheet1.xml');

    const byRef = cells(xml);
    expect([...byRef.keys()]).toEqual(['A1', 'B1', 'C1', 'D1', 'A2', 'B2', 'C2', 'D2']);
    expect(byRef.get('A1')).toEqual({ style: '1', value: 'Title' });
    expect(byRef.get('A2')).toEqual({ style: null, value: 'A & <B>' });
    expect(byRef.get('B2')).toEqual({ style: '2', value: '1.5' });
    // Excel's date number in local time: 2026-11-09 at noon.
    expect(byRef.get('C2')).toEqual({ style: '4', value: '46335.5' });
    expect(byRef.get('D2')?.value).toBe('Line one\nline two');
    // Empty cells are left out, but the row is still there.
    expect(xml.getElementsByTagName('row')).toHaveLength(3);

    const pane = xml.getElementsByTagName('pane')[0];
    expect(pane.getAttribute('state')).toBe('frozen');
    expect(pane.getAttribute('topLeftCell')).toBe('A2');
    expect(xml.getElementsByTagName('autoFilter')[0].getAttribute('ref')).toBe('A1:D3');
    expect(xml.getElementsByTagName('dimension')[0].getAttribute('ref')).toBe('A1:D3');
    // Widths fit the header (with its filter button) or the content, unless given.
    const widths = [...xml.getElementsByTagName('col')].map((col) => col.getAttribute('width'));
    expect(widths).toEqual(['10', '10', '18', '40']);
    expect(xml.getElementsByTagName('sheetView')[0].hasAttribute('rightToLeft')).toBe(false);
  });

  it('keeps text as typed, and leaves out what XML can’t hold', () => {
    const long = 'x'.repeat(40_000);
    const sheet: Sheet = {
      name: 'Text',
      columns: [{ header: 'Text' }],
      rows: [['bell\u0007 and tab\t'], ['_x0041_ stays literal'], ['  spaces  '], [long]],
    };
    const byRef = cells(xmlPart(readXlsx(buildXlsx([sheet])), 'xl/worksheets/sheet1.xml'));

    expect(byRef.get('A2')?.value).toBe('bell and tab\t');
    // Excel would read _x0041_ as "A"; the escaped underscore keeps it as typed.
    expect(byRef.get('A3')?.value).toBe('_x005F_x0041_ stays literal');
    expect(byRef.get('A4')?.value).toBe('  spaces  ');
    // Excel's limit for one cell.
    expect(byRef.get('A5')?.value).toHaveLength(32_767);
  });

  it('gives the sheets names Excel accepts', () => {
    const sheet = (name: string): Sheet => ({ name, columns: [{ header: 'A' }], rows: [] });
    const workbook = xmlPart(
      readXlsx(
        buildXlsx(
          [
            'Q1/Q2: [draft]',
            'tasks',
            'Tasks',
            'History',
            'A very long sheet name that goes on',
          ].map(sheet),
        ),
      ),
      'xl/workbook.xml',
    );
    const names = [...workbook.getElementsByTagName('sheet')].map((item) =>
      item.getAttribute('name'),
    );
    expect(names).toEqual([
      'Q1 Q2   draft',
      'tasks',
      'Tasks (2)',
      'History 4',
      'A very long sheet name that goe',
    ]);
  });

  it('runs every sheet right to left for Arabic', () => {
    const sheets: Sheet[] = [
      { name: 'المهام', columns: [{ header: 'العنوان' }], rows: [['تحديث تقرير الشحنات']] },
      { name: 'سجل النشاط', columns: [{ header: 'الحدث' }], rows: [] },
    ];
    const files = readXlsx(buildXlsx(sheets, { rightToLeft: true }));

    for (const path of ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) {
      const view = xmlPart(files, path).getElementsByTagName('sheetView')[0];
      expect(view.getAttribute('rightToLeft')).toBe('1');
    }
    const names = [...xmlPart(files, 'xl/workbook.xml').getElementsByTagName('sheet')];
    expect(names.map((sheet) => sheet.getAttribute('name'))).toEqual(['المهام', 'سجل النشاط']);
    const first = cells(xmlPart(files, 'xl/worksheets/sheet1.xml'));
    expect(first.get('A2')?.value).toBe('تحديث تقرير الشحنات');
  });

  it('needs at least one sheet', () => {
    expect(() => buildXlsx([])).toThrow();
  });
});

describe('xlsx helpers', () => {
  it('counts dates in days since 1899-12-30, in local time', () => {
    expect(excelDate(new Date(2026, 10, 9))).toBe(46335);
    expect(excelDate(new Date(2026, 10, 9, 18, 0))).toBe(46335.75);
    // After Excel's (deliberate) 29 February 1900.
    expect(excelDate(new Date(1900, 2, 1))).toBe(61);
    expect(timeOfDay('10:30')).toBe(0.4375);
    expect(timeOfDay('00:00')).toBe(0);
  });

  it('names columns like Excel', () => {
    expect([0, 1, 25, 26, 27, 701, 702].map(columnName)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'ZZ',
      'AAA',
    ]);
  });

  it('computes the zip checksum', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});
