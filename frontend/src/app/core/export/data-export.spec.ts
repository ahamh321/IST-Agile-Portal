import { TestBed } from '@angular/core/testing';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { readXlsx, xmlPart } from '../../testing/xlsx-files';
import { parseDateValue } from '../dates';
import { I18n } from '../i18n/i18n';
import { Task } from '../models';
import { taskNumber } from '../task-filters';
import { TaskStore } from '../task-store';
import { DataExport, exportFileName } from './data-export';
import { CellValue, Sheet, XLSX_MIME_TYPE, timeOfDay } from './xlsx';

/** A sheet's rows as objects keyed by header, for readable checks. */
function records(sheet: Sheet): Record<string, CellValue>[] {
  return sheet.rows.map((row) =>
    Object.fromEntries(sheet.columns.map((column, index) => [column.header, row[index] ?? null])),
  );
}

function sheetNamed(sheets: readonly Sheet[], name: string): Record<string, CellValue>[] {
  const sheet = sheets.find((candidate) => candidate.name === name);
  if (!sheet) throw new Error(`There is no "${name}" sheet.`);
  return records(sheet);
}

function taskTitled(store: TaskStore, start: string): Task {
  const task = store.tasks().find((candidate) => candidate.title.startsWith(start));
  if (!task) throw new Error(`There is no task "${start}…".`);
  return task;
}

/** Runs `download` with the browser's file saving stubbed, and returns what it saved. */
async function captureDownload(download: () => void) {
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:export');
  const revokeObjectURL = vi.fn((_url: string) => undefined);
  // jsdom has neither, so the stubs are simply added.
  Object.assign(URL, { createObjectURL, revokeObjectURL });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  try {
    download();
    expect(click).toHaveBeenCalledOnce();
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.href).toBe('blob:export');
    expect(link.isConnected).toBe(false);
    const blob = createObjectURL.mock.calls[0][0];
    // The URL is let go of later, once the browser has the file.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:export');
    return {
      name: link.download,
      type: blob.type,
      files: readXlsx(new Uint8Array(await blob.arrayBuffer())),
    };
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
}

describe('DataExport', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
  });

  it('writes a sheet for the tasks, their activity and each kind of master data', async () => {
    await signInAndLoad('u-islam');
    const sheets = TestBed.inject(DataExport).sheets();
    expect(sheets.map((sheet) => sheet.name)).toEqual([
      'Tasks',
      'Activity',
      'People',
      'Projects',
      'Products',
      'Main clients',
      'Task types',
      'Priorities',
      'Sprints',
      'Daily updates',
      'Project lists',
      'Roles',
    ]);
    // Every row has a cell for each column.
    for (const sheet of sheets) {
      for (const row of sheet.rows) expect(row).toHaveLength(sheet.columns.length);
    }
  });

  it('gives each task a row, with names, dates and hours ready to filter and pivot', async () => {
    const store = await signInAndLoad('u-islam');
    const now = new Date();
    const tasks = sheetNamed(TestBed.inject(DataExport).sheets(now), 'Tasks');

    // Everything a Manager sees, oldest first.
    expect(tasks.map((row) => row['ID'])).toEqual(
      store
        .tasks()
        .map((task) => task.id)
        .sort((a, b) => taskNumber(a) - taskNumber(b)),
    );
    expect(tasks).toHaveLength(37);

    // A trip: its product and main client come through the project.
    const trip = taskTitled(store, 'Review the new fleet reports');
    const tripRow = tasks.find((row) => row['ID'] === trip.id);
    expect(tripRow).toMatchObject({
      Title: trip.title,
      Status: 'Assigned',
      Type: 'Trip',
      Priority: 'Medium',
      Project: 'FleetEgyco',
      Product: 'Fleet',
      'Main client': 'Egyco',
      'Created by': 'Blal Eid',
      'Assigned to': 'Blal Eid',
      'Created on': new Date(trip.createdAt),
      'Confirmed on': null,
      'Done on': null,
      'Due date': parseDateValue(trip.dueDate ?? ''),
      'Due time': timeOfDay('10:00'),
      Location: 'Egyco head office, 6th of October City',
      Overdue: 'No',
      'Estimate (hours)': 4,
      'Worked (hours)': null,
      'Open request': null,
      'Open questions': 0,
      Description: trip.description,
    });
    const approval = store.activityFor(trip.id).find((entry) => entry.type === 'approved');
    expect(tripRow?.['Approved on']).toEqual(new Date(approval?.at ?? ''));

    // A done task: when each step happened, and the time it took.
    const done = store.tasks().find((task) => task.status === 'done' && task.workedMinutes > 0);
    const doneRow = tasks.find((row) => row['ID'] === done?.id);
    const completed = store.activityFor(done?.id ?? '').find((e) => e.type === 'completed');
    expect(doneRow?.['Status']).toBe('Done');
    expect(doneRow?.['Done on']).toEqual(new Date(completed?.at ?? ''));
    expect(doneRow?.['Confirmed on']).toBeInstanceOf(Date);
    expect(doneRow?.['Worked (hours)']).toBe(Math.round(done?.workedMinutes ?? 0) / 60);

    // The columns that point at something else.
    const followUp = store.tasks().find((task) => task.followUpOf);
    expect(tasks.find((row) => row['ID'] === followUp?.id)?.['Follow-up of']).toBe(
      followUp?.followUpOf?.id,
    );
    const rejected = store.tasks().find((task) => task.status === 'rejected');
    expect(tasks.find((row) => row['ID'] === rejected?.id)?.['Rejection reason']).toBe(
      rejected?.rejectionReason,
    );
    const requests = tasks.filter((row) => row['Open request'] !== null);
    expect(requests.map((row) => row['Open request']).sort()).toEqual(
      store
        .tasks()
        .filter((task) => task.request)
        .map((task) => (task.request?.type === 'hold' ? 'Hold requested' : 'Resume requested'))
        .sort(),
    );
    expect(tasks.filter((row) => Number(row['Open questions']) > 0)).toHaveLength(
      store.openQuestionTaskIds().size,
    );
    expect(tasks.filter((row) => row['Overdue'] === 'Yes').length).toBeGreaterThan(0);
  });

  it('lists every activity entry, oldest first, with who did what', async () => {
    const store = await signInAndLoad('u-islam');
    const activity = sheetNamed(TestBed.inject(DataExport).sheets(), 'Activity');

    expect(activity).toHaveLength(store.activity().length);
    const times = activity.map((row) => (row['Date and time'] as Date).getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));

    const trip = taskTitled(store, 'Review the new fleet reports');
    expect(activity.filter((row) => row['Task'] === trip.id)).toEqual([
      expect.objectContaining({
        'Task title': trip.title,
        Project: 'FleetEgyco',
        Event: 'Created',
        By: 'Blal Eid',
      }),
      expect.objectContaining({ Event: 'Approved', By: 'Islam Tarek', 'Assigned to': 'Blal Eid' }),
      expect.objectContaining({
        Event: 'Comment',
        By: 'Islam Tarek',
        Text: 'Please bring the new contract draft as well.',
      }),
    ]);
    // Every kind of entry has an event name.
    expect(activity.every((row) => typeof row['Event'] === 'string' && row['Event'] !== '')).toBe(
      true,
    );
  });

  it('adds the people, the project teams and the master data lists', async () => {
    await signInAndLoad('u-islam');
    const sheets = TestBed.inject(DataExport).sheets();

    const people = sheetNamed(sheets, 'People');
    expect(sheets.find((sheet) => sheet.name === 'People')?.columns.map((c) => c.header)).toEqual([
      'Name',
      'Email',
      'Role',
      'Job title',
      'Phone',
      'Additional email',
      'Joined on',
      'Active',
      'Projects',
      'Permissions',
      'Individual permissions',
    ]);
    expect(people).toHaveLength(8);
    expect(people.find((row) => row['Name'] === 'Blal Eid')).toMatchObject({
      Email: 'blal.eid@ist.example',
      Role: 'Tech Support',
      Phone: '+20 100 234 5678',
      Active: 'Yes',
      'Individual permissions': 'No',
    });
    expect(people.find((row) => row['Name'] === 'Ahmed Nasser')?.['Additional email']).toBe(
      'ahmed.nasser@personal.example',
    );
    expect(people.find((row) => row['Name'] === 'Blal Eid')?.['Joined on']).toBeInstanceOf(Date);
    expect(String(people.find((row) => row['Name'] === 'Blal Eid')?.['Projects'])).toContain(
      'FleetEgyco',
    );
    // Managers aren't on teams.
    expect(people.find((row) => row['Name'] === 'Islam Tarek')?.['Projects']).toBeNull();

    expect(
      sheetNamed(sheets, 'Projects').find((row) => row['Name'] === 'FleetEgyco'),
    ).toMatchObject({
      Name: 'FleetEgyco',
      Product: 'Fleet',
      'Main client': 'Egyco',
      Active: 'Yes',
      'Tech Support': 'Blal Eid',
      Engineers: 'Ahmed El-Gabry, Marawan Ali',
      'Subproject of': null,
      Description: 'Fleet for Egyco’s trucks, with GPS integration.',
      Phase: 'Integration & Testing',
      'Management level': 'Project manager',
      'Support level': 'Silver',
      Programmes: 'ERP Rollout',
    });
    expect(
      sheetNamed(sheets, 'Projects').find((row) => row['Name'] === 'FleetEagleTrans-Mobile'),
    ).toMatchObject({ 'Subproject of': 'FleetEagleTrans', 'Tech Support': 'Ahmed Nasser' });
    expect(sheetNamed(sheets, 'Products').find((row) => row['Name'] === 'Fleet')).toEqual({
      Name: 'Fleet',
      Active: 'Yes',
      Projects: 'ElmisreaFleet, FleetEagleTrans, FleetEagleTrans-Mobile, FleetEgyco',
    });
    expect(sheetNamed(sheets, 'Main clients').find((row) => row['Name'] === 'Egyco')).toMatchObject(
      {
        Name: 'Egyco',
        Email: 'info@egyco.example',
        'Person responsible': 'Sara Hamdy',
        Active: 'Yes',
        Projects: 'FleetEgyco, YardEgyco',
      },
    );
    expect(sheetNamed(sheets, 'Project lists').find((row) => row['Name'] === 'Gold')).toMatchObject(
      {
        List: 'Support levels',
        Active: 'Yes',
      },
    );
    const roles = sheetNamed(sheets, 'Roles');
    expect(roles.map((row) => row['Name (English)'])).toEqual([
      'Admin',
      'Manager',
      'QA Engineer',
      'Software Engineer',
      'Tech Support',
    ]);
    expect(roles.find((row) => row['Name (English)'] === 'QA Engineer')).toEqual({
      'Name (English)': 'QA Engineer',
      'Name (Arabic)': 'مهندس ضمان الجودة',
      Active: 'Yes',
      Permissions: 'Do tasks, Calendar, Sprints, Requirements',
      People: null,
    });
    expect(roles.find((row) => row['Name (English)'] === 'Manager')?.['People']).toBe(
      'Islam Tarek',
    );
    expect(
      sheetNamed(sheets, 'Task types').find((row) => row['Name (English)'] === 'Trip'),
    ).toEqual({
      'Name (English)': 'Trip',
      'Name (Arabic)': 'زيارة',
      'Done by': 'People who go on trips',
      Active: 'Yes',
    });
    // Most urgent first; Medium is the default.
    expect(
      sheetNamed(sheets, 'Priorities').map((row) => [
        row['Level'],
        row['Name (English)'],
        row['Default'],
      ]),
    ).toEqual([
      [4, 'Critical', 'No'],
      [3, 'High', 'No'],
      [2, 'Medium', 'Yes'],
      [1, 'Low', 'No'],
    ]);
  });

  it('writes the headers and values in Arabic when the portal is in Arabic', async () => {
    const store = await signInAndLoad('u-islam');
    TestBed.inject(I18n).setLang('ar');
    const sheets = TestBed.inject(DataExport).sheets();

    expect(sheets.map((sheet) => sheet.name)).toEqual([
      'المهام',
      'سجل النشاط',
      'المستخدمون',
      'المشاريع',
      'المنتجات',
      'العملاء الرئيسيون',
      'أنواع المهام',
      'الأولويات',
      'السبرنتات',
      'التحديثات اليومية',
      'قوائم المشاريع',
      'الأدوار',
    ]);
    const trip = taskTitled(store, 'Review the new fleet reports');
    expect(sheetNamed(sheets, 'المهام').find((row) => row['الرقم'] === trip.id)).toMatchObject({
      الحالة: 'مُسندة',
      النوع: 'زيارة',
      الأولوية: 'متوسطة',
      متأخرة: 'لا',
    });
    expect(sheetNamed(sheets, 'سجل النشاط').find((row) => row['المهمة'] === trip.id)).toMatchObject(
      { الحدث: 'إنشاء' },
    );
  });

  it('downloads the workbook as an .xlsx file named after when it was exported', async () => {
    await signInAndLoad('u-islam');
    const exporter = TestBed.inject(DataExport);

    const saved = await captureDownload(() => exporter.download(new Date(2026, 10, 9, 14, 30)));

    expect(saved.name).toBe('IST-Agile-Portal-2026-11-09-1430.xlsx');
    expect(saved.type).toBe(XLSX_MIME_TYPE);
    expect(saved.files.get('docProps/core.xml')).toContain('<dc:creator>Islam Tarek</dc:creator>');
    const workbook = xmlPart(saved.files, 'xl/workbook.xml');
    expect(workbook.getElementsByTagName('sheet')).toHaveLength(12);
    const tasks = xmlPart(saved.files, 'xl/worksheets/sheet1.xml');
    expect(tasks.getElementsByTagName('row')).toHaveLength(38); // the header and 37 tasks
    expect(tasks.getElementsByTagName('sheetView')[0].hasAttribute('rightToLeft')).toBe(false);
  });

  it('downloads right-to-left sheets in Arabic', async () => {
    await signInAndLoad('u-islam');
    TestBed.inject(I18n).setLang('ar');
    const exporter = TestBed.inject(DataExport);

    const saved = await captureDownload(() => exporter.download());

    const tasks = xmlPart(saved.files, 'xl/worksheets/sheet1.xml');
    expect(tasks.getElementsByTagName('sheetView')[0].getAttribute('rightToLeft')).toBe('1');
    const names = xmlPart(saved.files, 'xl/workbook.xml').getElementsByTagName('sheet');
    expect(names[0].getAttribute('name')).toBe('المهام');
  });

  it('names the file after the local date and time', () => {
    expect(exportFileName(new Date(2026, 0, 5, 9, 7))).toBe(
      'IST-Agile-Portal-2026-01-05-0907.xlsx',
    );
  });
});
