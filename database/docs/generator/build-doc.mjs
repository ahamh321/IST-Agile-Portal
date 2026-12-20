// Builds the database design document (Word) from the live database's structure and the rendered
// diagrams. Usage: node build-doc.mjs <docgen dir> <output .docx>
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [DIR, OUT] = process.argv.slice(2);
const require = createRequire(join(DIR, 'package.json'));
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ImageRun,
  AlignmentType, PageOrientation, ShadingType, TableOfContents, LevelFormat, BorderStyle, Footer, PageNumber,
} = require('docx');

const meta = JSON.parse(readFileSync(join(DIR, 'meta.json'), 'utf8').replace(/^﻿/, ''));
const areas = JSON.parse(readFileSync(join(DIR, 'areas.json'), 'utf8'));
const shots = JSON.parse(readFileSync(join(DIR, 'img', 'diagrams.json'), 'utf8'));

const FONT = 'Calibri';
const PORTRAIT = { width: 11906, height: 16838 }; // A4, twips
const MARGIN = 1080; // 0.75 in
const contentWidth = (landscape) => (landscape ? PORTRAIT.height : PORTRAIT.width) - 2 * MARGIN;

const TABLES = {
  Roles: 'The four fixed roles the workflow is built on: Tech Support, Engineer, Manager and Admin, with their English and Arabic names. CanManage marks the roles that run the workflow and master data; CanBeAssigned the roles that can be on project teams and be given tasks.',
  Users: 'Everyone who can sign in. Email is unique (case-insensitive collation). The password is stored only as a salted PBKDF2-SHA256 hash. People with history are deactivated (IsActive = 0), never deleted. Several people may have the Admin role; the API keeps the original Admin account (u-admin) an active Admin.',
  UserSessions: 'Signed-in browsers. The browser holds a random 256-bit token in an HttpOnly cookie; only its SHA-256 is stored here, so a copy of the table signs nobody in. A session ends after 8 hours idle or 7 days at most.',
  LoginAttempts: 'Wrong passwords per typed email (not a foreign key: the email may not exist). Five in a row lock the email for 5 minutes.',
  Permissions: 'Every permission a role can have (pages, features, administration), as listed in the frontend\'s permissions.ts.',
  RolePermissions: 'The Roles & permissions matrix the Admin edits: which role has which permission. The Admin always has all of them, and rbac.manage is the Admin\'s alone (enforced by the backend).',
  UserPermissionOverrides: 'Individual permissions: an Admin\'s exception to one person\'s role, per permission (Effect allow or deny; no row means the role decides). Deny beats allow, allow beats the role. Deleted with the person.',
  PermissionAuditLog: 'Every change to someone\'s individual permissions: the previous and new state (inherit, allow, deny), who changed it, why and when. It counts as history, so the person can\'t be deleted.',
  Products: 'IST\'s products: Forwarding, Shipping, Fleet, Yard. Archived (IsActive = 0) once projects use them, instead of deleted.',
  Clients: 'Main clients: companies with several projects, such as Eagle Trans.',
  ProjectPhases: 'The list of project phases (Discovery, UAT, Go-Live Preparation...), in order.',
  Projects: 'One product for one company, named like the TFS project folders (FleetEagleTrans). Its main product, optional main client, phase and target go-live date, and when it was marked complete (CompletedAt, CompletedById; null while open).',
  ProjectSystems: 'All the IST products (systems) a project uses, in order. The main one is also Projects.ProductId.',
  ProjectMembers: 'A project\'s team: the Tech Support members and engineers responsible for it. They see all of its tasks, and only they can be given them.',
  TaskTypes: 'Kinds of task (Bug, Feature, Trip...) with English and Arabic names and a color. DoneBy says who does them: engineers, or Tech Support (trips).',
  Priorities: 'How urgent a task is. Level orders them (1 is the least urgent, unique).',
  PortalSettings: 'The defaults (one row): the default estimate and priority, and the working hours the countdown uses.',
  WorkDays: 'The working days of the week (0 = Sunday ... 6 = Saturday); Sunday to Thursday at IST.',
  Sprints: 'Time boxes of work. A filtered unique index allows only one active sprint at a time.',
  Requirements: 'A project\'s requirements, typed in or imported from Excel. Tasks can implement one.',
  Tasks: 'The work. Ids are IST-<number>, numbers come from the TaskNumbers sequence and are never reused. The status follows the workflow (see the task statuses diagram). A deleted task is only marked deleted (DeletedAt), so it can be restored within 10 minutes and history keeps pointing at it. A filtered unique index allows one task in progress per person.',
  TaskAssignees: 'The people on a task, all equal, in the order they were given (Seq, at most 10). ConfirmedAt is set when each one confirms receiving it. The indexed view PeopleInProgress allows one task in progress per person. NextReminderAt and ReminderStage (0 none sent, 1 reminder sent, 2 Manager alerted) say when the next email about an unconfirmed task is due; the filtered index IX_TaskAssignees_NextReminder finds the due ones.',
  TaskWorkRequests: 'The assignee\'s open request to put a task on hold (with a reason) or resume it, until a Manager decides. At most one per task (the key is TaskId).',
  TaskTags: 'Free labels on a task, in order (at most 10).',
  TaskChecklistItems: 'A task\'s checklist lines, in order (at most 30).',
  TaskLinks: 'This task blocks / relates to / duplicates that one. Stored once; the other task shows the inverse.',
  TaskWatchers: 'People who follow a task besides its creator and assignee.',
  TaskAttachments: 'Files on a task: safe types only, checked by their first bytes, at most 1 MB each and 5 per task. The content is only sent when downloaded.',
  TaskActivities: 'A task\'s timeline: every change, comment, question, answer, hold and request, oldest first. Answers point to their question; follow-ups, subtasks, links and holds to the other task.',
  ActivityAssignees: 'The people a timeline entry names: the new set (Previous = 0) and, for a reassignment or a change of people, the old one (Previous = 1).',
  ActivityMentions: 'The people a comment @mentions (they are notified).',
  Sops: 'Standard operating procedures: drafted, submitted, then approved or rejected by a Manager. Version counts the saved revisions.',
  SopSteps: 'An SOP\'s steps, in order, each with a note and a done mark.',
  SopRevisions: 'An SOP\'s history: one row per saved version.',
  Meetings: 'Scheduled meetings, optionally for a project.',
  MeetingAttendees: 'Who is invited to a meeting.',
  ProjectDelays: 'Delays recorded on a project, by the client or internal, until resolved (ActualResolutionDate).',
  DailyUpdates: 'Standup updates (done, next, blockers) about one person or one project\'s team: exactly one of UserId and ProjectId is set. Filtered unique indexes allow one per person, or team, and day.',
  EmailOutbox: 'The emails waiting to go out and those sent: assigned, reminder, Manager alert and the two thank-yous, each to one person, in English then Arabic. Written in the same save as the change; the API sends the due ones in small batches (ClaimedUntil stops two copies sending the same one), retries a failure later (Attempts, NextAttemptAt, LastError) and gives up after five (FailedAt). Sent and given-up emails are deleted after 90 days.',
  Notifications: 'What each person is told. Subject says what SubjectId points to (a task, meeting, SOP, project or daily update), so it can\'t be one foreign key; SubjectTitle keeps it readable after the subject is deleted. ActorId is empty for reminders the system sends, and never the recipient.',
};

const RULES = [
  ['Unique emails and names', 'UQ_Users_Email, and a unique name per product, main client, project, task type, priority and phase. The database collation (Arabic_100_CI_AS_SC_UTF8) is case-insensitive, so "Fleet" and "fleet" count as the same.'],
  ['Task numbers never reused', 'The TaskNumbers sequence gives each new task its number; CK_Tasks_Id keeps Id = IST-<Number>. Deleted tasks keep their row (DeletedAt), so a number can\'t come back.'],
  ['One task in progress per person', 'UX_Tasks_OneInProgress: unique AssigneeId among tasks In Progress and not deleted.'],
  ['Assignee matches the status', 'CK_Tasks_Assignee: tasks waiting for approval or rejected have nobody; every other status has someone.'],
  ['The countdown runs only in progress', 'CK_Tasks_WorkStarted: WorkStartedAt is set only while the status is in-progress.'],
  ['One open request per task', 'TaskWorkRequests is keyed by TaskId; a hold request needs a reason (CK_TaskWorkRequests_Reason).'],
  ['One active sprint', 'UX_Sprints_OneActive: unique Status filtered to active.'],
  ['One daily update per person or team and day', 'UX_DailyUpdates_UserDay and UX_DailyUpdates_ProjectDay; CK_DailyUpdates_Subject: exactly one of UserId and ProjectId.'],
  ['Unique priority levels', 'UQ_Priorities_Level, so priorities always have one order.'],
  ['Valid fixed lists', 'Statuses, recurrence, link types, colors, sources and notification and activity types are CHECK constraints with the frontend\'s exact values.'],
  ['Nobody notifies themselves', 'CK_Notifications_NotSelf: ActorId is never the recipient.'],
  ['History is never broken', 'No foreign key cascades from people, projects or master data. Only the rows that live inside another row (a task\'s tags, checklist, watchers, files, timeline; a project\'s team and systems; an SOP\'s steps) are deleted with it. People and master data with history are deactivated or archived instead.'],
];

// ------------------------------------------------------------------ helpers
const run = (text, opts = {}) => new TextRun({ text, font: FONT, size: opts.size ?? 21, bold: opts.bold, italics: opts.italics, color: opts.color });
const para = (text, opts = {}) => new Paragraph({ children: Array.isArray(text) ? text : [run(text, opts)], spacing: { after: opts.after ?? 120, line: 276 }, alignment: opts.align });
const heading = (text, level) => new Paragraph({ text, heading: level, spacing: { before: level === HeadingLevel.HEADING_1 ? 240 : 200, after: 120 }, keepNext: true });
const bullet = (parts) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, children: parts, spacing: { after: 60 } });
const code = (text) => new Paragraph({ children: [new TextRun({ text, font: 'Consolas', size: 19 })], shading: { type: ShadingType.CLEAR, fill: 'F3F4F6' }, spacing: { after: 60 } });

function table(headers, rows, widths, landscape = false) {
  const total = contentWidth(landscape);
  const sum = widths.reduce((a, b) => a + b, 0);
  const cols = widths.map((w) => Math.floor((w / sum) * total));
  const cell = (text, i, head) => new TableCell({
    width: { size: cols[i], type: WidthType.DXA },
    shading: head ? { type: ShadingType.CLEAR, fill: 'DCE6F2' } : undefined,
    margins: { top: 40, bottom: 40, left: 80, right: 80 },
    children: [new Paragraph({ children: [new TextRun({ text: String(text ?? ''), font: FONT, size: 18, bold: head })] })],
  });
  return new Table({
    width: { size: cols.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: cols,
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(h, i, true)) }),
      ...rows.map((r) => new TableRow({ cantSplit: true, children: r.map((v, i) => cell(v, i, false)) })),
    ],
  });
}

function image(id, landscape) {
  const shot = shots.find((s) => s.id === id);
  const maxW = (contentWidth(landscape) / 1440) * 96;
  const maxH = landscape ? 560 : 860;
  const scale = Math.min(maxW / shot.width, maxH / shot.height, 1);
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new ImageRun({ type: 'png', data: readFileSync(join(DIR, 'img', `${id}.png`)), transformation: { width: Math.round(shot.width * scale), height: Math.round(shot.height * scale) } })],
  });
}

const typeOf = (c) => {
  if (['varchar', 'nvarchar', 'varbinary', 'char', 'binary'].includes(c.type)) {
    return `${c.type}(${c.maxLength === -1 ? 'max' : c.type.startsWith('n') ? c.maxLength / 2 : c.maxLength})`;
  }
  if (['datetime2', 'time'].includes(c.type)) return `${c.type}(${c.scale})`;
  if (c.type === 'timestamp') return 'rowversion';
  return c.type;
};
const tableNames = [...new Set(meta.columns.map((c) => c.tableName))];
const fkOf = (t, col) => meta.foreignKeys.find((f) => f.childTable === t && f.childColumn === col);
const pkCount = (t) => meta.columns.filter((c) => c.tableName === t && c.isPk).length;
const cleanDefault = (d) => (d ?? '').replace(/^\(\((.*)\)\)$/, '$1').replace(/^\((.*)\)$/, '$1');
const cleanCheck = (d) => d.replace(/\[([A-Za-z]+)\]/g, '$1').replace(/^\((.*)\)$/s, '$1');

// ------------------------------------------------------------------ content
const areaOf = (t) => areas.find((a) => a.tables.includes(t));
const today = '8 December 2026';

const intro = [
  new Paragraph({ spacing: { before: 2400, after: 200 }, alignment: AlignmentType.CENTER, children: [run('IST Agile Portal', { size: 56, bold: true, color: '1F3864' })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 600 }, children: [run('Database design: diagrams, relations and data dictionary', { size: 30, color: '404040' })] }),
  para(`Database: ISTAgilePortal on Microsoft SQL Server 2025 (Express on the development PC)`, { align: AlignmentType.CENTER }),
  para(`35 tables, ${meta.foreignKeys.length} foreign keys, ${meta.checks.length} check constraints, ${meta.indexes.length} indexes`, { align: AlignmentType.CENTER }),
  para(today, { align: AlignmentType.CENTER, after: 2400 }),
  para('Everything in this document was read from the installed database, so it matches the scripts in database/scripts exactly.', { italics: true, align: AlignmentType.CENTER }),
];

const toc = [para('Contents', { bold: true, size: 32, color: '1F3864' }), new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }), para('(In Word: right-click the table of contents and choose Update Field to fill in the page numbers.)', { italics: true, size: 18 })];

const overviewText = [
  heading('1. Overview', HeadingLevel.HEADING_1),
  para('The database holds everything the portal\'s frontend kept in the browser during the prototype: people and their access, the master data, tasks with their timeline, planning, SOPs, meetings, delays, daily updates and notifications. The backend (ASP.NET Core, backend/) is the only program that reads and writes it.'),
  heading('1.1 How the tables are grouped', HeadingLevel.HEADING_2),
  ...areas.map((a) => bullet([run(`${a.title}: `, { bold: true }), run(a.tables.join(', '))])),
  heading('1.2 Conventions', HeadingLevel.HEADING_2),
  bullet([run('Ids ', { bold: true }), run('are short strings, the same the frontend uses (u-islam, p-fleet-egyco, IST-1004). The backend makes new ones (prefix + 12 random characters). Task ids come from the TaskNumbers sequence.')]),
  bullet([run('Times ', { bold: true }), run('("...At" columns) are UTC, datetime2(3). Days are date, times of day time(0).')]),
  bullet([run('Text ', { bold: true }), run('is nvarchar (Arabic and English), with the same length limits as the frontend\'s forms. The collation is Arabic_100_CI_AS_SC_UTF8: case-insensitive, Arabic sorting.')]),
  bullet([run('Nothing with history is deleted. ', { bold: true }), run('People are deactivated and master data archived (IsActive = 0); a deleted task is only marked (DeletedAt). Every foreign key therefore stays valid.')]),
  bullet([run('Cascades ', { bold: true }), run('only go from a row to the rows that live inside it (a task\'s tags, checklist, files, timeline; a project\'s team). SQL Server refuses cascades that reach a table by two paths, and the backend decides what deleting means.')]),
  bullet([run('Fixed lists ', { bold: true }), run('that the workflow is built on (statuses, roles, types of timeline entry) are CHECK constraints or the Roles table. Everything Managers maintain is a table of its own.')]),
  heading('1.3 Reading the diagrams', HeadingLevel.HEADING_2),
  para('The diagrams use crow\'s-foot notation. Each line is a foreign key, labeled with the column that holds it:'),
  bullet([run('||  ', { bold: true }), run('exactly one: the column is required (NOT NULL).')]),
  bullet([run('|o  ', { bold: true }), run('zero or one: the column is optional (NULL allowed).')]),
  bullet([run('o{  ', { bold: true }), run('zero or many rows on the other side; o| zero or one (a one-to-one relation, such as a task and its open request).')]),
  para('In each area\'s diagram, the tables of other areas appear with their key only. PK is the primary key, FK a foreign key, UK a unique column, and "null" marks optional columns.'),
  heading('1.4 Creating the database', HeadingLevel.HEADING_2),
  para('Run database/deploy.ps1 in PowerShell (Windows authentication, no extra tools needed). It runs the four scripts in order:'),
  code('.\\deploy.ps1                          # .\\SQLEXPRESS on this PC'),
  code('.\\deploy.ps1 -Server "db01\\SQL2022"   # another server'),
  code('.\\deploy.ps1 -Recreate                # drop and create again (deletes all data)'),
  table(['Script', 'What it does'], [
    ['01-create-database.sql', 'Creates the empty ISTAgilePortal database (snapshot isolation on).'],
    ['02-schema.sql', 'All tables, keys, relations, checks and indexes.'],
    ['03-reference-data.sql', 'Roles, permissions, the starting Roles & permissions matrix, phases and working days.'],
    ['04-starting-data.sql', 'The published site\'s starting data: the 8 people (password 123456, to be changed at the first sign-in), products, main clients, the 12 projects with empty teams, task types, priorities and settings.'],
  ], [3, 7]),
];

const diagramSections = [];
diagramSections.push({ landscape: false, children: [heading('2. Entity relationship diagram (all tables)', HeadingLevel.HEADING_1), para('How the tables relate, with each table\'s key. The links to people (who created a row, who has a task, who approved...) are left out here, since nearly every table has them; they are in each area\'s diagram in section 3 and in the relationship list in section 5.'), image('overview', false)] });
areas.forEach((a, i) => {
  const shot = shots.find((s) => s.id === a.id);
  const landscape = shot.width / shot.height > 1.25;
  diagramSections.push({ landscape, children: [
    ...(i === 0 ? [heading('3. Diagrams by area', HeadingLevel.HEADING_1)] : []),
    heading(`3.${i + 1} ${a.title}${a.id === 'people' ? ' (users)' : ''}`, HeadingLevel.HEADING_2),
    para(a.tables.map((t) => TABLES[t].split('. ')[0] + '.').slice(0, 3).join(' ')),
    image(a.id, landscape),
  ] });
});
diagramSections.push({ landscape: true, children: [
  heading('4. Workflow diagrams', HeadingLevel.HEADING_1),
  heading('4.1 Task statuses', HeadingLevel.HEADING_2),
  para('The values of Tasks.Status and who moves a task between them. Rejected and Done are final. The database enforces that a task waiting for approval or rejected has no assignee, that only a task In Progress has a running countdown, and that each person has at most one task In Progress.'),
  image('task-states', true),
  heading('4.2 Signing in', HeadingLevel.HEADING_2),
  para('Which tables signing in and every later request use.'),
  image('sign-in', true),
] });

const relRows = meta.foreignKeys.map((f) => [
  `${f.childTable}.${f.childColumn}`, `${f.parentTable}.${f.parentColumn}`,
  f.nullable ? 'Optional (0..1)' : 'Required (1)',
  pkCount(f.childTable) === 1 && meta.columns.find((c) => c.tableName === f.childTable && c.col === f.childColumn)?.isPk ? 'One-to-one' : 'One-to-many',
  f.onDelete === 'CASCADE' ? 'Cascade' : 'No action',
]);
const relations = [
  heading('5. Relationships', HeadingLevel.HEADING_1),
  para(`All ${meta.foreignKeys.length} foreign keys. "Required" means every row must point to a parent row; "On delete" says what happens to the child rows when the parent is deleted (No action: the delete is refused while child rows exist).`),
  table(['Foreign key (child)', 'Refers to (parent)', 'Parent side', 'Kind', 'On delete'], relRows, [3.4, 2.4, 1.6, 1.4, 1.2], true),
];

const dictionary = [heading('6. Data dictionary', HeadingLevel.HEADING_1), para('Every table with its columns, keys, defaults and constraints, grouped by area.')];
let n = 0;
for (const area of areas) {
  for (const t of area.tables) {
    n++;
    const cols = meta.columns.filter((c) => c.tableName === t);
    dictionary.push(heading(`6.${n} ${t}`, HeadingLevel.HEADING_2), para(TABLES[t]));
    dictionary.push(table(['Column', 'Type', 'Null', 'Key', 'Default / refers to'], cols.map((c) => {
      const fk = fkOf(t, c.col);
      const keys = [c.isPk ? 'PK' : '', fk ? 'FK' : ''].filter(Boolean).join(', ');
      const extra = [fk ? `→ ${fk.parentTable}.${fk.parentColumn}` : '', c.isIdentity ? 'identity' : '', cleanDefault(c.defaultValue)].filter(Boolean).join('; ');
      return [c.col, typeOf(c), c.nullable ? 'yes' : 'no', keys, extra];
    }), [2.6, 1.7, 0.7, 0.8, 3.2]));
    const idx = meta.indexes.filter((i) => i.tableName === t && !i.isPk);
    const checks = meta.checks.filter((c) => c.tableName === t);
    if (idx.length || checks.length) {
      dictionary.push(para('Constraints and indexes:', { bold: true, after: 60 }));
      for (const i of idx) dictionary.push(bullet([run(`${i.name}: `, { bold: true }), run(`${i.isUnique ? 'unique' : 'index'} on (${i.cols})${i.filter ? ` where ${cleanCheck(i.filter)}` : ''}`)]));
      for (const c of checks) dictionary.push(bullet([run(`${c.name}: `, { bold: true }), run(cleanCheck(c.definition))]));
    }
  }
}

const rules = [heading('7. Rules the database enforces', HeadingLevel.HEADING_1), para('Besides the keys, these rules hold even if a program other than the backend writes to the database. Every other workflow rule (who may approve, the team rule, visibility...) is enforced by the backend.'), table(['Rule', 'How'], RULES, [3, 7])];

const roles = ['tech-support', 'engineer', 'manager', 'admin'];
const has = (r, p) => meta.rolePermissions.some((x) => x.RoleCode === r && x.PermissionCode === p);
const matrix = [
  heading('8. Starting Roles & permissions', HeadingLevel.HEADING_1),
  para('The RolePermissions rows the scripts create (the Admin can change them in Master data → Roles & permissions, except the locked ones).'),
  table(['Permission', 'Group', 'Tech Support', 'Engineer', 'Manager', 'Admin'],
    meta.permissions.map((p) => [p.Code, p.GroupKey, ...roles.map((r) => (has(r, p.Code) ? '✓' : ''))]), [3, 2, 1.3, 1.2, 1.2, 1.1]),
];

const section = (children, landscape = false) => ({
  properties: { page: { size: { ...PORTRAIT, orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } },
  footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['IST Agile Portal: database design · page ', PageNumber.CURRENT], font: FONT, size: 16, color: '808080' })] })] }) },
  children,
});

const doc = new Document({
  creator: 'IST Agile Portal',
  title: 'IST Agile Portal: database design',
  features: { updateFields: true },
  styles: {
    default: { document: { run: { font: FONT, size: 21 } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 32, bold: true, color: '1F3864' }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 26, bold: true, color: '2E74B5' }, paragraph: { spacing: { before: 200, after: 100 }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: { config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 260 } } } }] }] },
  sections: [
    section([...intro]),
    section([...toc]),
    section(overviewText),
    ...diagramSections.map((s) => section(s.children, s.landscape)),
    section(relations, true),
    section([...dictionary, ...rules, ...matrix]),
  ],
});
writeFileSync(OUT, await Packer.toBuffer(doc));
console.log('written', OUT);
