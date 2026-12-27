import { addDays, parseDateValue, startOfDay, toDateKey } from '../dates';
import {
  ActivityType,
  Client,
  DailyUpdate,
  Meeting,
  Notification,
  PortalSettings,
  Priority,
  Product,
  Project,
  ProjectDelay,
  ProjectLookup,
  Requirement,
  Role,
  RoleId,
  Sop,
  Sprint,
  Task,
  TaskActivity,
  TaskType,
  User,
} from '../models';
import { notificationsFor } from '../notifications';
import { builtInRoles, defaultRolePermissions, permissionsOf } from '../permissions';
import { DEFAULT_ESTIMATE_MINUTES, DEFAULT_WORK_SCHEDULE } from '../time-tracking';
import { activityExtras, taskExtras } from './defaults';
import { PortalData } from './portal-api';

// Demo data for the prototype: IST's team, products, projects and main clients (the project
// names follow the project folders in TFS). Emails are placeholders. About a third of the tasks
// are written in Arabic, so both kinds of text show up in both layouts.

export const DEFAULT_PROJECT_PHASES: string[] = [
  'Discovery',
  'Gap Analysis',
  'Configuration',
  'Integration & Testing',
  'UAT',
  'Go-Live Preparation',
  'Live Support',
];

export const DEMO_USERS: User[] = [
  person('u-blal', 'Blal Eid', 'blal.eid', 'tech-support'),
  person('u-nasser', 'Ahmed Nasser', 'ahmed.nasser', 'tech-support'),
  person('u-islam', 'Islam Tarek', 'islam.tarek', 'manager'),
  person('u-marawan', 'Marawan Ali', 'marawan.ali', 'engineer'),
  person('u-karim', 'Karim Ehab', 'karim.ehab', 'engineer'),
  person('u-elgabry', 'Ahmed El-Gabry', 'ahmed.elgabry', 'engineer'),
  person('u-adham', 'Adham Hegazy', 'adham.hegazy', 'engineer'),
  // The original Admin account (ORIGINAL_ADMIN_ID), to fall back on; Admins may make others.
  person('u-admin', 'Admin', 'admin', 'admin'),
];

function person(id: string, name: string, mailbox: string, role: RoleId): User {
  return {
    id,
    name,
    email: `${mailbox}@ist.example`,
    role,
    active: true,
    mustChangePassword: false,
    phone: null,
    jobTitle: null,
    bio: null,
    avatar: null,
    secondaryEmail: null,
    joinedOn: null,
    permissions: permissionsOf(role, defaultRolePermissions()),
  };
}

/**
 * Made-up contact details for the demo only (createSeedData): the published starting data keeps
 * the real people's details empty until they fill them in.
 */
const DEMO_PEOPLE_DETAILS: Record<
  string,
  { phone: string; joinedDaysAgo: number; secondaryEmail?: string; jobTitle?: string }
> = {
  'u-blal': {
    phone: '+20 100 234 5678',
    joinedDaysAgo: 900,
    jobTitle: 'Technical Support Specialist',
  },
  'u-nasser': {
    phone: '+20 111 345 6789',
    joinedDaysAgo: 620,
    secondaryEmail: 'ahmed.nasser@personal.example',
  },
  'u-islam': {
    phone: '+20 122 456 7890',
    joinedDaysAgo: 2100,
    secondaryEmail: 'islam.tarek@personal.example',
    jobTitle: 'Engineering Manager',
  },
  'u-marawan': {
    phone: '+20 101 567 8901',
    joinedDaysAgo: 1400,
    jobTitle: 'Senior Software Engineer',
  },
  'u-karim': { phone: '+20 127 678 9012', joinedDaysAgo: 760 },
  'u-elgabry': { phone: '+20 115 789 0123', joinedDaysAgo: 480 },
  'u-adham': { phone: '+20 106 890 1234', joinedDaysAgo: 40, jobTitle: 'Software Engineer' },
  'u-admin': { phone: '+20 2 2345 6789', joinedDaysAgo: 2500 },
};

/** Management levels, support levels and programmes for the demo's projects. */
export const DEMO_PROJECT_LOOKUPS: ProjectLookup[] = [
  { id: 'lk-ml-executive', kind: 'management-level', name: 'Executive sponsor', active: true },
  { id: 'lk-ml-steering', kind: 'management-level', name: 'Steering committee', active: true },
  { id: 'lk-ml-pm', kind: 'management-level', name: 'Project manager', active: true },
  { id: 'lk-sl-gold', kind: 'support-level', name: 'Gold', active: true },
  { id: 'lk-sl-silver', kind: 'support-level', name: 'Silver', active: true },
  { id: 'lk-sl-bronze', kind: 'support-level', name: 'Bronze', active: true },
  { id: 'lk-pg-digital', kind: 'programme', name: 'Digital Transformation', active: true },
  { id: 'lk-pg-erp', kind: 'programme', name: 'ERP Rollout', active: true },
  { id: 'lk-pg-customs', kind: 'programme', name: 'Customs Automation', active: true },
];

/** The demo matrix: the defaults, and the role the Admin added (see DEMO_EXTRA_ROLES). */
function demoRolePermissions(): PortalData['rolePermissions'] {
  return {
    ...defaultRolePermissions(),
    'qa-engineer': ['tasks.work', 'calendar.view', 'sprints.view', 'requirements.view'],
  };
}

/** A role the Admin added, to show the feature: it does tasks, and nobody has it yet. */
const DEMO_EXTRA_ROLES: Role[] = [
  { id: 'qa-engineer', name: 'QA Engineer', nameAr: 'مهندس ضمان الجودة', active: true },
];

/**
 * Every demo account's password, and the starting password of people an Admin adds. Prototype
 * only: real passwords come with the backend, and never live in the frontend.
 */
export const DEMO_PASSWORD = '123456';

export const DEMO_PRODUCTS: Product[] = [
  { id: 'pr-forwarding', name: 'Forwarding', active: true },
  { id: 'pr-shipping', name: 'Shipping', active: true },
  { id: 'pr-fleet', name: 'Fleet', active: true },
  { id: 'pr-yard', name: 'Yard', active: true },
];

/** Main clients: companies with several projects. The others need none. */
export const DEMO_CLIENTS: Client[] = [
  client('c-eagle-trans', 'Eagle Trans'),
  client('c-egyco', 'Egyco'),
];

/** A main client with no contact details yet (the published data fills them in later). */
function client(id: string, name: string): Client {
  return {
    id,
    name,
    active: true,
    email: '',
    phone: '',
    address: '',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    joinedOn: null,
  };
}

/** Made-up contact details for the demo only. */
const DEMO_CLIENT_DETAILS: Record<
  string,
  Omit<Client, 'id' | 'name' | 'active' | 'joinedOn'> & { joinedDaysAgo: number }
> = {
  'c-eagle-trans': {
    email: 'it@eagletrans.example',
    phone: '+20 2 2345 6789',
    address: '14 El Tahrir St., Dokki, Giza, Egypt',
    contactName: 'Mohamed Fathy',
    contactPhone: '+20 100 123 4567',
    contactEmail: 'mohamed.fathy@eagletrans.example',
    joinedDaysAgo: 1100,
  },
  'c-egyco': {
    email: 'info@egyco.example',
    phone: '+20 3 4876 5432',
    address: '27 Fouad St., Raml Station, Alexandria, Egypt',
    contactName: 'Sara Hamdy',
    contactPhone: '+20 122 765 4321',
    contactEmail: 'sara.hamdy@egyco.example',
    joinedDaysAgo: 540,
  },
};

const EAGLE_TRANS = 'c-eagle-trans';
const EGYCO = 'c-egyco';

const BLAL = 'u-blal'; // Tech Support
const NASSER = 'u-nasser'; // Tech Support
const ISLAM = 'u-islam'; // Manager: approves the demo tasks and trips
const MARAWAN = 'u-marawan';
const KARIM = 'u-karim';
const ELGABRY = 'u-elgabry';

interface ProjectMetaSeed {
  systemIds?: string[];
  phase: string;
  goLiveDaysOffset: number;
}

/** The demo's project details (createSeedData only; the published data starts without them). */
interface ProjectDetailsSeed {
  description: string;
  startDaysAgo: number;
  /** Days from today; none for open-ended projects. */
  endDaysOffset?: number;
  managementLevelId?: string;
  supportLevelId?: string;
  programmeIds?: string[];
}

const PROJECT_DETAILS: Record<string, ProjectDetailsSeed> = {
  'p-forwarding-eagle-trans': {
    description: 'Forwarding and Shipping for Eagle Trans: bookings, customs and invoicing.',
    startDaysAgo: 200,
    endDaysOffset: 60,
    managementLevelId: 'lk-ml-steering',
    supportLevelId: 'lk-sl-gold',
    programmeIds: ['lk-pg-digital'],
  },
  'p-fleet-eagle-trans': {
    description: 'Fleet for Eagle Trans: vehicles, drivers, maintenance and trip costs.',
    startDaysAgo: 240,
    endDaysOffset: 45,
    managementLevelId: 'lk-ml-executive',
    supportLevelId: 'lk-sl-gold',
    programmeIds: ['lk-pg-digital', 'lk-pg-erp'],
  },
  'p-shipping-eagle-trans': {
    description: 'Shipping for Eagle Trans, live since last quarter.',
    startDaysAgo: 330,
    managementLevelId: 'lk-ml-pm',
    supportLevelId: 'lk-sl-silver',
  },
  'p-fleet-egyco': {
    description: 'Fleet for Egyco’s trucks, with GPS integration.',
    startDaysAgo: 150,
    endDaysOffset: 90,
    managementLevelId: 'lk-ml-pm',
    supportLevelId: 'lk-sl-silver',
    programmeIds: ['lk-pg-erp'],
  },
  'p-yard-egyco': {
    description: 'Yard management for Egyco’s Alexandria container yard.',
    startDaysAgo: 60,
    supportLevelId: 'lk-sl-bronze',
  },
  'p-tokyo-marine': {
    description: 'Shipping and Forwarding for Tokyo Marine’s Egypt office.',
    startDaysAgo: 180,
    endDaysOffset: 30,
    managementLevelId: 'lk-ml-steering',
    supportLevelId: 'lk-sl-gold',
    programmeIds: ['lk-pg-customs'],
  },
};

/** A subproject of FleetEagleTrans, for the demo only: the drivers' mobile app. */
const FLEET_EAGLE_TRANS_MOBILE = 'p-fleet-eagle-trans-mobile';

const PROJECT_META: Record<string, ProjectMetaSeed> = {
  'p-forwarding-eagle-trans': {
    systemIds: ['pr-forwarding', 'pr-shipping'],
    phase: 'UAT',
    goLiveDaysOffset: 12,
  },
  'p-fleet-eagle-trans': {
    systemIds: ['pr-fleet', 'pr-forwarding', 'pr-yard'],
    phase: 'Go-Live Preparation',
    goLiveDaysOffset: 6,
  },
  'p-shipping-eagle-trans': {
    systemIds: ['pr-shipping'],
    phase: 'Live Support',
    goLiveDaysOffset: -18,
  },
  'p-fleet-egyco': {
    systemIds: ['pr-fleet'],
    phase: 'Integration & Testing',
    goLiveDaysOffset: 24,
  },
  'p-yard-egyco': {
    systemIds: ['pr-yard'],
    phase: 'Gap Analysis',
    goLiveDaysOffset: 42,
  },
  'p-elmisrea-fleet': {
    systemIds: ['pr-fleet'],
    phase: 'UAT',
    goLiveDaysOffset: -4,
  },
  'p-forwarding-nautic': {
    systemIds: ['pr-forwarding'],
    phase: 'Live Support',
    goLiveDaysOffset: -30,
  },
  'p-forwarding-new-trans': {
    systemIds: ['pr-forwarding'],
    phase: 'Configuration',
    goLiveDaysOffset: 19,
  },
  'p-forwarding-unifreight': {
    systemIds: ['pr-forwarding'],
    phase: 'UAT',
    goLiveDaysOffset: 9,
  },
  'p-forwarding-logistic-web': {
    systemIds: ['pr-forwarding'],
    phase: 'Gap Analysis',
    goLiveDaysOffset: 38,
  },
  'p-forwarding-clearance': {
    systemIds: ['pr-forwarding'],
    phase: 'Discovery',
    goLiveDaysOffset: 55,
  },
  'p-tokyo-marine': {
    systemIds: ['pr-shipping', 'pr-forwarding'],
    phase: 'Go-Live Preparation',
    goLiveDaysOffset: 15,
  },
};

/**
 * One product at one company, named like the project folders in TFS, with its team: Tech Support
 * first, then engineers. Every demo task's engineer is on its project's team. FleetEagleTrans,
 * the biggest, has everyone; the others have one or two engineers.
 */
export const DEMO_PROJECTS: Project[] = [
  project('p-forwarding-eagle-trans', 'ForwardingEagleTrans', 'pr-forwarding', EAGLE_TRANS, [
    BLAL,
    ELGABRY,
  ]),
  project('p-fleet-eagle-trans', 'FleetEagleTrans', 'pr-fleet', EAGLE_TRANS, [
    BLAL,
    NASSER,
    MARAWAN,
    KARIM,
    ELGABRY,
  ]),
  project('p-shipping-eagle-trans', 'ShippingEagleTrans', 'pr-shipping', EAGLE_TRANS, [
    BLAL,
    MARAWAN,
  ]),
  project('p-fleet-egyco', 'FleetEgyco', 'pr-fleet', EGYCO, [BLAL, MARAWAN, ELGABRY]),
  project('p-yard-egyco', 'YardEgyco', 'pr-yard', EGYCO, [BLAL, MARAWAN]),
  project('p-elmisrea-fleet', 'ElmisreaFleet', 'pr-fleet', null, [NASSER, ELGABRY]),
  project('p-forwarding-nautic', 'ForwardingNautic', 'pr-forwarding', null, [BLAL, KARIM, ELGABRY]),
  project('p-forwarding-new-trans', 'ForwardingNewTrans', 'pr-forwarding', null, [NASSER, KARIM]),
  project('p-forwarding-unifreight', 'ForwardingUniFreight', 'pr-forwarding', null, [
    NASSER,
    MARAWAN,
  ]),
  project('p-forwarding-logistic-web', 'ForwardingLogisticWeb', 'pr-forwarding', null, [
    NASSER,
    MARAWAN,
  ]),
  project('p-forwarding-clearance', 'ForwardingClearance', 'pr-forwarding', null, [NASSER, KARIM]),
  project('p-tokyo-marine', 'TokyoMarine', 'pr-shipping', null, [BLAL, NASSER, KARIM, ELGABRY]),
];

function project(
  id: string,
  name: string,
  productId: string,
  clientId: string | null,
  memberIds: string[],
): Project {
  const meta = PROJECT_META[id];
  const systemIds = meta?.systemIds ?? [productId];
  return {
    id,
    name,
    productId,
    systemIds,
    clientId,
    memberIds,
    phase: meta?.phase ?? 'Discovery',
    targetGoLiveDate: meta
      ? toDateKey(addDays(startOfDay(new Date()), meta.goLiveDaysOffset))
      : null,
    active: true,
    description: '',
    startDate: null,
    endDate: null,
    phases: [],
    managementLevelId: null,
    supportLevelId: null,
    programmeIds: [],
    parentId: null,
    memberJoinedOn: {},
    completedAt: null,
    completedById: null,
    relatedIds: [],
    createdFromId: null,
  };
}

/** The demo's version of a project: its details, phases and when its team joined. */
function withDemoDetails(item: Project, today: Date): Project {
  const details = PROJECT_DETAILS[item.id];
  const startDaysAgo = details?.startDaysAgo ?? 120;
  const memberJoinedOn: Record<string, string> = {};
  item.memberIds.forEach((id, index) => {
    // The first members joined at the start; the others a little later.
    memberJoinedOn[id] = toDateKey(addDays(today, -Math.max(1, startDaysAgo - index * 14)));
  });
  return {
    ...item,
    description: details?.description ?? `${item.name} implementation.`,
    startDate: toDateKey(addDays(today, -startDaysAgo)),
    endDate:
      details?.endDaysOffset === undefined
        ? null
        : toDateKey(addDays(today, details.endDaysOffset)),
    phases: [...DEFAULT_PROJECT_PHASES],
    managementLevelId: details?.managementLevelId ?? null,
    supportLevelId: details?.supportLevelId ?? null,
    programmeIds: [...(details?.programmeIds ?? [])],
    memberJoinedOn,
  };
}

/** Engineers do every type except Trip: Tech Support's visits to clients, the only one for now. */
export const DEMO_TASK_TYPES: TaskType[] = [
  { id: 'bug', name: 'Bug', nameAr: 'خلل', color: 'red', doneBy: 'engineer', active: true },
  {
    id: 'feature',
    name: 'Feature',
    nameAr: 'ميزة',
    color: 'violet',
    doneBy: 'engineer',
    active: true,
  },
  {
    id: 'change-request',
    name: 'Change Request',
    nameAr: 'طلب تغيير',
    color: 'teal',
    doneBy: 'engineer',
    active: true,
  },
  {
    id: 'support',
    name: 'Support',
    nameAr: 'دعم فني',
    color: 'slate',
    doneBy: 'engineer',
    active: true,
  },
  { id: 'trip', name: 'Trip', nameAr: 'زيارة', color: 'sky', doneBy: 'tech-support', active: true },
];

export const DEMO_PRIORITIES: Priority[] = [
  { id: 'low', name: 'Low', nameAr: 'منخفضة', color: 'slate', active: true, level: 1 },
  { id: 'medium', name: 'Medium', nameAr: 'متوسطة', color: 'blue', active: true, level: 2 },
  { id: 'high', name: 'High', nameAr: 'عالية', color: 'orange', active: true, level: 3 },
  { id: 'critical', name: 'Critical', nameAr: 'حرجة', color: 'red', active: true, level: 4 },
];

export const DEMO_SETTINGS: PortalSettings = {
  defaultEstimateMinutes: DEFAULT_ESTIMATE_MINUTES,
  defaultPriorityId: 'medium',
  workSchedule: DEFAULT_WORK_SCHEDULE,
};

/** The demo tasks use these ids (DEMO_TASK_TYPES and DEMO_PRIORITIES). */
type SeedTypeId = 'bug' | 'feature' | 'change-request' | 'support' | 'trip';
type SeedPriorityId = 'low' | 'medium' | 'high' | 'critical';

const FORWARDING_EAGLE_TRANS = 'p-forwarding-eagle-trans';
const FLEET_EAGLE_TRANS = 'p-fleet-eagle-trans';
const SHIPPING_EAGLE_TRANS = 'p-shipping-eagle-trans';
const FLEET_EGYCO = 'p-fleet-egyco';
const YARD_EGYCO = 'p-yard-egyco';
const ELMISREA_FLEET = 'p-elmisrea-fleet';
const FORWARDING_NAUTIC = 'p-forwarding-nautic';
const FORWARDING_NEW_TRANS = 'p-forwarding-new-trans';
const FORWARDING_UNIFREIGHT = 'p-forwarding-unifreight';
const FORWARDING_LOGISTIC_WEB = 'p-forwarding-logistic-web';
const TOKYO_MARINE = 'p-tokyo-marine';

/** One step after creation; `hours` is the time since the previous step. */
type SeedStep =
  /** `with`: further people sharing the task with `to`. */
  | { kind: 'approve'; to: string; with?: string[]; hours: number }
  | { kind: 'reject'; reason: string; hours: number }
  | { kind: 'reassign'; to: string; hours: number }
  /** `by`: who confirms (the first person on the task when left out). */
  | { kind: 'confirm'; by?: string; hours: number }
  | { kind: 'complete'; note?: string; hours: number }
  | { kind: 'comment'; by: string; text: string; hours: number }
  | {
      kind: 'question';
      text: string;
      hours: number;
      answer?: { by: string; text: string; hours: number };
    };

interface SeedTask {
  /** Lets a follow-up point at this task. */
  key?: string;
  /** Key of the Done task this one follows up. */
  followUpOf?: string;
  title: string;
  description: string;
  type: SeedTypeId;
  priority: SeedPriorityId;
  project: string;
  by: string;
  /** Created this many days before the seed date (0 = earlier today). */
  daysAgo: number;
  /** Due this many days after the seed date; negative means already overdue. */
  dueIn: number | null;
  /** Trips: when they start ('HH:mm') and where, if not at the client's. */
  dueTime?: string;
  location?: string;
  /** Who approves the task and what happens next (the Manager, Islam, approves). */
  steps?: SeedStep[];
}

const SEED_TASKS: SeedTask[] = [
  // Pending approval
  {
    title: 'Shipment tracking map is blank for some users',
    description:
      'Since this morning several Eagle Trans dispatchers see an empty map on the Live Tracking page. Refreshing and clearing the cache don’t help. Other clients are not affected.',
    type: 'bug',
    priority: 'high',
    project: FLEET_EAGLE_TRANS,
    by: BLAL,
    daysAgo: 0,
    dueIn: 3,
  },
  {
    title: 'Export the invoices list to Excel',
    description:
      'UniFreight’s accounting team wants to export the filtered invoices list to Excel (.xlsx), with the same columns shown on screen.',
    type: 'feature',
    priority: 'medium',
    project: FORWARDING_UNIFREIGHT,
    by: NASSER,
    daysAgo: 1,
    dueIn: 14,
  },
  {
    title: 'وضع ليلي لتطبيق السائقين',
    description: 'طلب السائقون في المناوبات الليلية واجهة داكنة لتقليل وهج الشاشة أثناء القيادة.',
    type: 'feature',
    priority: 'low',
    project: FLEET_EGYCO,
    by: BLAL,
    daysAgo: 2,
    dueIn: null,
  },
  {
    title: 'Password reset emails go to spam',
    description:
      'Tokyo Marine users say password reset emails land in their spam folder. They use Microsoft 365 for email.',
    type: 'support',
    priority: 'high',
    project: TOKYO_MARINE,
    by: NASSER,
    daysAgo: 1,
    dueIn: 2,
    steps: [
      {
        kind: 'comment',
        by: NASSER,
        text: 'The client confirmed it happens for all of their users, not just a few.',
        hours: 2,
      },
    ],
  },
  {
    title: 'Add a “Delivered late” filter to the shipments list',
    description:
      'Nautic’s operations manager wants to quickly see shipments that were delivered after the promised date.',
    type: 'feature',
    priority: 'low',
    project: FORWARDING_NAUTIC,
    by: BLAL,
    daysAgo: 3,
    dueIn: 21,
  },
  {
    title: 'إجماليات تقرير الوقود غير صحيحة للشهر الماضي',
    description:
      'إجمالي تقرير استهلاك الوقود الشهري لا يطابق مجموع الصفوف اليومية، والفرق حوالي 3%.',
    type: 'bug',
    priority: 'high',
    project: FLEET_EGYCO,
    by: BLAL,
    daysAgo: 2,
    dueIn: -1,
  },
  {
    title: 'New user accounts for the client’s second branch',
    description:
      'New Trans opened a second branch and needs 6 new accounts with the Operator role. The list of names is in the support mailbox.',
    type: 'support',
    priority: 'medium',
    project: FORWARDING_NEW_TRANS,
    by: NASSER,
    daysAgo: 0,
    dueIn: 5,
  },
  {
    followUpOf: 'csv-import',
    title: 'Follow-up: Import customers from a CSV file',
    description:
      'New Trans also wants to import their suppliers the same way, from the same kind of file.',
    type: 'feature',
    priority: 'medium',
    project: FORWARDING_NEW_TRANS,
    by: NASSER,
    daysAgo: 1,
    dueIn: 10,
  },

  // Assigned, waiting for the engineer to confirm
  {
    title: 'Container status isn’t syncing from the shipping line',
    description:
      'Container statuses stopped updating two days ago for all Tokyo Marine shipments. Customers see “In transit” for containers that have already arrived.',
    type: 'bug',
    priority: 'critical',
    project: TOKYO_MARINE,
    by: BLAL,
    daysAgo: 3,
    dueIn: 1,
    steps: [
      // Shared: Karim and Ahmed El-Gabry both have it, and neither has confirmed yet.
      { kind: 'approve', to: KARIM, with: [ELGABRY], hours: 3 },
      {
        kind: 'question',
        text: 'The shipping line’s API now returns 401 with our key. Did they send us new credentials?',
        hours: 2,
      },
    ],
  },
  {
    title: 'Speed up the shipment search',
    description:
      'Searching shipments takes 8–10 seconds for large accounts. Several clients complained about it in the last review meeting.',
    type: 'feature',
    priority: 'medium',
    project: FORWARDING_LOGISTIC_WEB,
    by: NASSER,
    daysAgo: 6,
    dueIn: 10,
    steps: [
      { kind: 'approve', to: MARAWAN, hours: 20 },
      {
        kind: 'question',
        text: 'What response time should we aim for?',
        hours: 4,
        answer: {
          by: ISLAM,
          text: 'Under 2 seconds for accounts with up to 100,000 shipments.',
          hours: 1,
        },
      },
    ],
  },
  {
    title: 'تحديث صفحة الشروط والأحكام',
    description:
      'أرسل القسم القانوني نسخة محدثة من الشروط والأحكام. يرجى استبدال النص الحالي في بوابة العملاء.',
    type: 'change-request',
    priority: 'low',
    project: FORWARDING_EAGLE_TRANS,
    by: BLAL,
    daysAgo: 4,
    dueIn: 7,
    steps: [{ kind: 'approve', to: ELGABRY, hours: 5 }],
  },
  {
    title: 'GPS tracker on one truck stopped reporting',
    description:
      'Truck ET-214 has shown no position since yesterday afternoon. The client checked the device and it has power.',
    type: 'support',
    priority: 'high',
    project: FLEET_EAGLE_TRANS,
    by: NASSER,
    daysAgo: 2,
    dueIn: 0,
    steps: [
      { kind: 'approve', to: KARIM, hours: 1 },
      {
        kind: 'comment',
        by: ISLAM,
        text: 'Reassigning to Ahmed El-Gabry, Karim Ehab is on leave this week.',
        hours: 2,
      },
      { kind: 'reassign', to: ELGABRY, hours: 0.1 },
    ],
  },
  {
    title: 'تجهيز بيئة تجريبية لعميل جديد',
    description:
      'لدى فريق المبيعات عرض تجريبي الأسبوع القادم. يرجى إعداد نسخة تجريبية من Fleet Eagle تحتوي على مركبات وسائقين ورحلات نموذجية.',
    type: 'support',
    priority: 'medium',
    project: YARD_EGYCO,
    by: ISLAM,
    daysAgo: 1,
    dueIn: 4,
    steps: [{ kind: 'approve', to: MARAWAN, hours: 0 }],
  },

  // In progress
  {
    title: 'Driver app crashes when uploading a delivery photo',
    description:
      'Drivers can’t complete deliveries because the app closes when they attach the proof-of-delivery photo.',
    type: 'bug',
    priority: 'critical',
    project: FLEET_EGYCO,
    by: BLAL,
    daysAgo: 5,
    dueIn: -2,
    steps: [
      { kind: 'approve', to: MARAWAN, hours: 2 },
      { kind: 'confirm', hours: 1 },
      {
        kind: 'question',
        text: 'Which phone models are affected? I can’t reproduce it on Android 14.',
        hours: 6,
        answer: {
          by: BLAL,
          text: 'Mostly older Samsung phones on Android 11. The client mentioned the Galaxy A12 and A21s.',
          hours: 2,
        },
      },
      {
        kind: 'comment',
        by: MARAWAN,
        text: 'Reproduced it on an Android 11 emulator. The photo is too large before compression; working on a fix.',
        hours: 20,
      },
    ],
  },
  {
    title: 'Maintenance reminders aren’t sent for some vehicles',
    description:
      'Elmisrea says about a third of their vehicles never get the service reminder email, even when the service date has passed.',
    type: 'bug',
    priority: 'high',
    project: ELMISREA_FLEET,
    by: NASSER,
    daysAgo: 7,
    dueIn: 3,
    steps: [
      { kind: 'approve', to: ELGABRY, hours: 4 },
      { kind: 'confirm', hours: 2 },
      {
        kind: 'question',
        text: 'Should the reminder also go to the fleet manager, or only to the driver?',
        hours: 24,
      },
    ],
  },
  {
    title: 'إضافة عمود اسم السائق إلى تقرير تكلفة الرحلات',
    description:
      'تريد Eagle Trans معرفة السائق الذي نفّذ كل رحلة مباشرة من تقرير تكلفة الرحلات، دون فتح كل رحلة على حدة.',
    type: 'change-request',
    priority: 'medium',
    project: FLEET_EAGLE_TRANS,
    by: BLAL,
    daysAgo: 9,
    dueIn: 5,
    steps: [
      { kind: 'approve', to: KARIM, hours: 6 },
      { kind: 'confirm', hours: 3 },
      {
        kind: 'question',
        text: 'إذا تغيّر السائق أثناء الرحلة، هل نعرض السائق الأول أم السائق الذي أنهى الرحلة؟',
        hours: 30,
      },
    ],
  },
  {
    title: 'Allow multiple delivery stops per trip',
    description:
      'Egyco plans routes with up to 10 drops per trip. Today they have to create a separate trip for every stop.',
    type: 'feature',
    priority: 'high',
    project: FLEET_EGYCO,
    by: NASSER,
    daysAgo: 12,
    dueIn: 9,
    steps: [
      // Shared: Marawan confirmed it; Ahmed El-Gabry, added to help, hasn't yet.
      { kind: 'approve', to: MARAWAN, with: [ELGABRY], hours: 20 },
      { kind: 'confirm', hours: 4 },
      {
        kind: 'comment',
        by: MARAWAN,
        text: 'The backend part is done. Working on the trip planner screen now.',
        hours: 48,
      },
    ],
  },
  {
    title: 'تجديد شهادة SSL قبل انتهاء صلاحيتها',
    description:
      'تنتهي صلاحية شهادة بوابة العملاء في نهاية الأسبوع. يرجى تجديدها والتأكد من أنها تغطي جميع النطاقات الفرعية.',
    type: 'support',
    priority: 'critical',
    project: TOKYO_MARINE,
    by: ISLAM,
    daysAgo: 3,
    dueIn: 2,
    steps: [
      { kind: 'approve', to: ELGABRY, hours: 0 },
      { kind: 'confirm', hours: 1 },
    ],
  },
  {
    title: 'Booking confirmation PDF cuts off long addresses',
    description:
      'Addresses longer than two lines are cut off in the booking confirmation PDF, so the consignee’s city is missing.',
    type: 'bug',
    priority: 'medium',
    project: TOKYO_MARINE,
    by: BLAL,
    daysAgo: 8,
    dueIn: -3,
    steps: [
      { kind: 'approve', to: KARIM, hours: 5 },
      { kind: 'confirm', hours: 20 },
    ],
  },
  {
    title: 'Client can’t see invoices from last year',
    description:
      'UniFreight’s finance team can only see this year’s invoices on the customer portal. They need last year’s invoices for an audit.',
    type: 'support',
    priority: 'medium',
    project: FORWARDING_UNIFREIGHT,
    by: NASSER,
    daysAgo: 4,
    dueIn: 1,
    steps: [
      { kind: 'approve', to: MARAWAN, hours: 3 },
      { kind: 'confirm', hours: 2 },
    ],
  },

  // Done
  {
    title: 'إضافة دور للقراءة فقط للمدققين',
    description:
      'يحتاج المدققون الخارجيون لدى Nautic إلى الاطلاع على الشحنات والفواتير دون القدرة على تعديلها.',
    type: 'feature',
    priority: 'medium',
    project: FORWARDING_NAUTIC,
    by: BLAL,
    daysAgo: 25,
    dueIn: -10,
    steps: [
      { kind: 'approve', to: ELGABRY, hours: 24 },
      { kind: 'confirm', hours: 3 },
      {
        kind: 'complete',
        note: 'تمت إضافة دور «مدقق» جديد يتيح عرض كل البيانات دون إنشاء أو تعديل أي شيء.',
        hours: 96,
      },
    ],
  },
  {
    key: 'csv-import',
    title: 'Import customers from a CSV file',
    description:
      'New Trans is moving 2,000 customers from their old system and wants to import them instead of typing them in.',
    type: 'feature',
    priority: 'medium',
    project: FORWARDING_NEW_TRANS,
    by: NASSER,
    daysAgo: 20,
    dueIn: -6,
    steps: [
      { kind: 'approve', to: KARIM, hours: 10 },
      { kind: 'confirm', hours: 2 },
      {
        kind: 'question',
        text: 'Is the CSV always comma-separated, or can it use semicolons too?',
        hours: 5,
        answer: { by: NASSER, text: 'Both. Their Excel exports use semicolons.', hours: 3 },
      },
      {
        kind: 'complete',
        note: 'Supports comma and semicolon files, with a preview before importing.',
        hours: 72,
      },
    ],
  },
  {
    title: 'Typo on the login page',
    description: 'The password field on the customer portal login page is labelled “Pasword”.',
    type: 'bug',
    priority: 'low',
    project: SHIPPING_EAGLE_TRANS,
    by: BLAL,
    daysAgo: 15,
    dueIn: null,
    steps: [
      { kind: 'approve', to: MARAWAN, hours: 5 },
      { kind: 'confirm', hours: 1 },
      { kind: 'complete', note: 'Fixed: “Pasword” → “Password”.', hours: 2 },
    ],
  },
  {
    title: 'Quotation totals are off by one cent',
    description:
      'Some quotations show a total that is 0.01 higher than the sum of the lines. UniFreight noticed it on several quotes.',
    type: 'bug',
    priority: 'high',
    project: FORWARDING_UNIFREIGHT,
    by: NASSER,
    daysAgo: 18,
    dueIn: -12,
    steps: [
      { kind: 'approve', to: MARAWAN, hours: 2 },
      { kind: 'confirm', hours: 1 },
      {
        kind: 'complete',
        note: 'Rounding now happens once on the total instead of on every line.',
        hours: 30,
      },
    ],
  },
  {
    title: 'عرض رقم اللوحة في قائمة الرحلات',
    description:
      'يتعرّف موظفو التشغيل على الشاحنات من رقم اللوحة، لكن قائمة الرحلات تعرض الرمز الداخلي للمركبة فقط.',
    type: 'change-request',
    priority: 'low',
    project: FLEET_EGYCO,
    by: BLAL,
    daysAgo: 14,
    dueIn: -5,
    steps: [
      { kind: 'approve', to: ELGABRY, hours: 8 },
      { kind: 'confirm', hours: 4 },
      { kind: 'complete', hours: 20 },
    ],
  },
  {
    title: 'Client logo on printed waybills',
    description:
      'Nautic wants their logo at the top of printed waybills instead of the default header.',
    type: 'change-request',
    priority: 'low',
    project: FORWARDING_NAUTIC,
    by: NASSER,
    daysAgo: 11,
    dueIn: -2,
    steps: [
      { kind: 'approve', to: KARIM, hours: 6 },
      { kind: 'confirm', hours: 2 },
      {
        kind: 'complete',
        note: 'The logo uploaded in the client settings now prints on waybills.',
        hours: 12,
      },
    ],
  },

  // Rejected
  {
    title: 'Build a custom accounting module for one client',
    description:
      'UniFreight asked for full accounting (ledgers, VAT returns, payroll) inside Forwarding.',
    type: 'feature',
    priority: 'medium',
    project: FORWARDING_UNIFREIGHT,
    by: NASSER,
    daysAgo: 10,
    dueIn: null,
    steps: [
      {
        kind: 'reject',
        reason:
          'Out of scope for the product. We suggest integrating with the client’s existing accounting system instead.',
        hours: 20,
      },
    ],
  },
  {
    title: 'تغيير ألوان البوابة لتطابق هوية العميل',
    description: 'تريد Tokyo Marine أن تستخدم بوابة العملاء ألوان علامتها التجارية لمستخدميها.',
    type: 'change-request',
    priority: 'low',
    project: TOKYO_MARINE,
    by: BLAL,
    daysAgo: 6,
    dueIn: null,
    steps: [
      {
        kind: 'reject',
        reason: 'لا يدعم النظام المشترك تخصيص ألوان مختلفة لكل عميل.',
        hours: 8,
      },
    ],
  },
  {
    title: 'Send an SMS to drivers for every trip update',
    description:
      'Eagle Trans wants drivers to get an SMS whenever a trip is changed or a new stop is added.',
    type: 'feature',
    priority: 'medium',
    project: FLEET_EAGLE_TRANS,
    by: NASSER,
    daysAgo: 5,
    dueIn: null,
    steps: [
      {
        kind: 'reject',
        reason:
          'SMS costs aren’t covered by the client’s contract. Push notifications in the driver app can do this instead.',
        hours: 6,
      },
    ],
  },

  // Trips: Tech Support's visits to clients. Tech Support do them, and the Manager approving one
  // picks who goes (whoever scheduled it, unless someone else should). The due date is the day.
  {
    title: 'Review the new fleet reports with Egyco’s operations team',
    description: 'Walk through the fuel and maintenance reports, and collect their wish list.',
    type: 'trip',
    priority: 'medium',
    project: FLEET_EGYCO,
    by: BLAL,
    daysAgo: 3,
    dueIn: 2,
    dueTime: '10:00',
    location: 'Egyco head office, 6th of October City',
    steps: [
      { kind: 'approve', to: BLAL, hours: 3 },
      {
        kind: 'comment',
        by: ISLAM,
        text: 'Please bring the new contract draft as well.',
        hours: 0.2,
      },
    ],
  },
  {
    title: 'Walk Tokyo Marine through the booking confirmation fix',
    description: 'Show the fixed PDF with long addresses, and agree on the release date.',
    type: 'trip',
    priority: 'medium',
    project: TOKYO_MARINE,
    by: BLAL,
    daysAgo: 1,
    dueIn: 5,
    dueTime: '13:00',
  },
  {
    title: 'Training for New Trans’s operators on the new shipment screens',
    description:
      'A two-hour session for the operators, at their depot, on the new shipment screens.',
    type: 'trip',
    priority: 'high',
    project: FORWARDING_NEW_TRANS,
    by: NASSER,
    daysAgo: 7,
    dueIn: -1, // its day has passed: overdue
    dueTime: '14:00',
    location: 'New Trans depot',
    steps: [{ kind: 'approve', to: NASSER, hours: 4 }],
  },
  {
    title: 'Nautic: sign-off for the read-only auditor role',
    description:
      'Demonstrate the read-only auditor role to Nautic’s finance team and get their sign-off.',
    type: 'trip',
    priority: 'medium',
    project: FORWARDING_NAUTIC,
    by: BLAL,
    daysAgo: 15,
    dueIn: -6,
    dueTime: '11:00',
    steps: [
      { kind: 'approve', to: BLAL, hours: 2 },
      { kind: 'confirm', hours: 214 }, // on the day
      {
        kind: 'complete',
        note: 'They approved the auditor role. They’d also like an Excel export of shipments next.',
        hours: 3,
      },
    ],
  },
  {
    title: 'Show UniFreight last year’s invoices on the portal',
    description: 'Show their finance team where last year’s invoices are, now that they’re back.',
    type: 'trip',
    priority: 'medium',
    project: FORWARDING_UNIFREIGHT,
    by: NASSER,
    daysAgo: 2,
    dueIn: 1,
    dueTime: '09:30',
    location: 'UniFreight finance department',
    steps: [{ kind: 'approve', to: NASSER, hours: 3 }],
  },
  {
    title: 'Fleet roadmap meeting with Eagle Trans',
    description:
      'Multiple stops per trip: agree with their IT manager on how the stops are ordered.',
    type: 'trip',
    priority: 'high',
    project: FLEET_EAGLE_TRANS,
    by: NASSER,
    daysAgo: 9,
    dueIn: 4,
    dueTime: '12:00',
    // Shared: Ahmed Nasser and Blal Eid go together, both confirmed, and it's in progress.
    steps: [
      { kind: 'approve', to: NASSER, with: [BLAL], hours: 2 },
      { kind: 'confirm', hours: 1 },
      { kind: 'confirm', by: BLAL, hours: 1 },
    ],
  },
  {
    title: 'مراجعة تذكيرات الصيانة مع فريق المصرية',
    description: 'مراجعة إعدادات تذكيرات الصيانة مع فريق المصرية في مقرهم.',
    type: 'trip',
    priority: 'low',
    project: ELMISREA_FLEET,
    by: NASSER,
    daysAgo: 1,
    dueIn: 3,
    dueTime: '11:30',
    steps: [{ kind: 'reject', reason: 'Let’s do this one over a video call first.', hours: 4 }],
  },
  {
    title: 'عرض تجريبي لميزة المحطات المتعددة',
    description: 'عرض الميزة الجديدة وجمع ملاحظات الفريق.',
    type: 'trip',
    priority: 'medium',
    project: FLEET_EAGLE_TRANS,
    by: NASSER,
    daysAgo: 1,
    dueIn: 8,
    dueTime: '10:30',
    location: 'مقر إيجل ترانس',
    steps: [{ kind: 'approve', to: NASSER, hours: 3 }],
  },
];

/**
 * Time tracking per task (by title): the Admin's estimate in hours (4 when missing), minutes
 * worked, and for running timers, how many minutes ago the current run started.
 */
const TIMERS: Record<string, { estimateHours?: number; worked?: number; runningFor?: number }> = {
  // Assigned, not started yet
  'Container status isn’t syncing from the shipping line': { estimateHours: 8 },
  'Speed up the shipment search': { estimateHours: 16 },
  'تحديث صفحة الشروط والأحكام': { estimateHours: 2 },
  'تجهيز بيئة تجريبية لعميل جديد': { estimateHours: 6 },
  // Confirmed: the running one per engineer stays In Progress, the others are On Hold (HOLDS)
  'Driver app crashes when uploading a delivery photo': { worked: 210 },
  'Maintenance reminders aren’t sent for some vehicles': {
    estimateHours: 8,
    worked: 120,
    runningFor: 50,
  },
  'إضافة عمود اسم السائق إلى تقرير تكلفة الرحلات': { worked: 90 },
  'Allow multiple delivery stops per trip': { estimateHours: 16, worked: 600 },
  'تجديد شهادة SSL قبل انتهاء صلاحيتها': { estimateHours: 2, worked: 30 },
  'Booking confirmation PDF cuts off long addresses': { worked: 260, runningFor: 20 },
  'Client can’t see invoices from last year': { worked: 60, runningFor: 35 },
  // A shared trip in progress (Tech Support have no other task in progress)
  'Fleet roadmap meeting with Eagle Trans': { estimateHours: 3, worked: 25, runningFor: 25 },
  // Done
  'Nautic: sign-off for the read-only auditor role': { estimateHours: 3, worked: 170 },
  'Import customers from a CSV file': { estimateHours: 8, worked: 450 },
  'Typo on the login page': { estimateHours: 1, worked: 15 },
  'Quotation totals are off by one cent': { worked: 200 },
};

/**
 * How the confirmed tasks without a running timer went On Hold (by title): an Admin put them on
 * hold (with an optional note), or approved the engineer's `request`.
 */
const HOLDS: Record<string, { note?: string; request?: string }> = {
  'Driver app crashes when uploading a delivery photo': {
    note: 'Please switch to UniFreight’s invoices first: they need them for an audit.',
  },
  'Allow multiple delivery stops per trip': {
    request: 'Waiting for Eagle Trans to confirm how the stops should be ordered.',
  },
  'إضافة عمود اسم السائق إلى تقرير تكلفة الرحلات': {},
  'تجديد شهادة SSL قبل انتهاء صلاحيتها': { note: 'سيتم التجديد في عطلة نهاية الأسبوع.' },
};

/** Engineers' requests still waiting for an Admin (by title), made this many minutes ago. */
const OPEN_REQUESTS: Record<
  string,
  { type: 'hold' | 'resume'; minutesAgo: number; reason?: string }
> = {
  'Maintenance reminders aren’t sent for some vehicles': {
    type: 'hold',
    minutesAgo: 10,
    reason: 'Waiting for Elmisrea to answer my question about the fleet managers.',
  },
  'إضافة عمود اسم السائق إلى تقرير تكلفة الرحلات': { type: 'resume', minutesAgo: 120 },
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * What the published build starts with: the people and the master data, and nothing made up for
 * the demo. So there are no tasks, trips or notifications, and the project teams are empty: they
 * were invented to match the demo tasks, and Master data sets the real ones.
 */
export function createStartingData(): PortalData {
  return {
    users: DEMO_USERS.map((user) => ({ ...user, mustChangePassword: true })),
    products: DEMO_PRODUCTS.map((product) => ({ ...product })),
    projects: DEMO_PROJECTS.map((project) => ({
      ...project,
      systemIds: [...project.systemIds],
      memberIds: [],
    })),
    clients: DEMO_CLIENTS.map((client) => ({ ...client })),
    taskTypes: DEMO_TASK_TYPES.map((type) => ({ ...type })),
    priorities: DEMO_PRIORITIES.map((priority) => ({ ...priority })),
    settings: { ...DEMO_SETTINGS, workSchedule: { ...DEMO_SETTINGS.workSchedule } },
    phases: [...DEFAULT_PROJECT_PHASES],
    projectLookups: [],
    roles: builtInRoles(),
    tasks: [],
    activity: [],
    notifications: [],
    sops: [],
    meetings: [],
    requirements: [],
    delays: [],
    sprints: [],
    dailyUpdates: [],
    rolePermissions: defaultRolePermissions(),
  };
}

/**
 * Builds the demo data with dates relative to `now`, so the demo always looks current. The
 * notifications come from the same rules the API uses; anything older than two days starts read,
 * except each person's two newest.
 */
export function createSeedData(now: Date = new Date()): PortalData {
  const nowMs = now.getTime();
  const today = startOfDay(now);
  const tasks: Task[] = [];
  const activity: TaskActivity[] = [];
  const notifications: Notification[] = [];
  const tasksByKey = new Map<string, Task>();

  const entryCounts = new Map<string, number>();
  /** Records an entry for `task` (as it is right now) and the notifications it causes. */
  const log = (
    task: Task,
    type: ActivityType,
    actorId: string,
    at: string,
    extra: Partial<TaskActivity> = {},
  ): TaskActivity => {
    const count = (entryCounts.get(task.id) ?? 0) + 1;
    entryCounts.set(task.id, count);
    const entry: TaskActivity = {
      id: `${task.id}-${count}`,
      taskId: task.id,
      type,
      actorId,
      at,
      text: null,
      assigneeIds: [],
      previousAssigneeIds: [],
      questionId: null,
      relatedTaskId: null,
      changedFields: null,
      ...activityExtras(),
      ...extra,
    };
    activity.push(entry);
    const history = activity.filter((item) => item.taskId === task.id);
    const project = DEMO_PROJECTS.find((item) => item.id === task.projectId);
    for (const draft of notificationsFor(entry, task, history, DEMO_USERS, project)) {
      notifications.push({
        id: `n-${entry.id}-${draft.userId}`,
        ...draft,
        subject: 'task',
        subjectId: task.id,
        subjectTitle: task.title,
        actorId,
        at,
        readAt: Date.parse(at) < nowMs - 2 * DAY ? at : null,
      });
    }
    return entry;
  };

  // Oldest first, so task numbers go up over time.
  const specs = [...SEED_TASKS].sort((a, b) => b.daysAgo - a.daysAgo);
  const tasksPerDay = new Map<number, number>();
  for (const spec of specs) tasksPerDay.set(spec.daysAgo, (tasksPerDay.get(spec.daysAgo) ?? 0) + 1);
  const placedPerDay = new Map<number, number>();

  specs.forEach((spec, index) => {
    const id = `IST-${1001 + index}`;
    const position = placedPerDay.get(spec.daysAgo) ?? 0;
    placedPerDay.set(spec.daysAgo, position + 1);
    let clock =
      spec.daysAgo === 0
        ? // Earlier today, spaced out and ending shortly before now.
          nowMs - ((tasksPerDay.get(0) ?? 1) - position) * 47 * MINUTE
        : // During working hours on that day, in order: 9:xx, 11:xx, 13:xx…
          today.getTime() -
          spec.daysAgo * DAY +
          (9 + 2 * position) * HOUR +
          ((index * 17) % 60) * MINUTE;
    /** Moves the clock forward, never past "a minute ago". */
    const later = (hours: number): string => {
      clock = Math.min(clock + hours * HOUR, nowMs - MINUTE);
      return new Date(clock).toISOString();
    };

    const original = spec.followUpOf ? tasksByKey.get(spec.followUpOf) : undefined;
    if (spec.followUpOf && original?.status !== 'done') {
      throw new Error(`Seed task "${spec.title}" must follow up an older, done task.`);
    }

    const createdAt = later(0);
    const task: Task = {
      id,
      title: spec.title,
      description: spec.description,
      type: spec.type,
      priority: spec.priority,
      projectId: spec.project,
      dueDate: spec.dueIn === null ? null : toDateKey(addDays(today, spec.dueIn)),
      dueTime: spec.dueTime ?? null,
      location: spec.location ?? null,
      status: 'pending-approval',
      createdById: spec.by,
      assigneeIds: [],
      confirmedIds: [],
      rejectionReason: null,
      followUpOf: original ? { id: original.id, title: original.title, deleted: false } : null,
      estimateMinutes: null,
      workedMinutes: 0,
      workStartedAt: null,
      request: null,
      ...taskExtras(),
      createdAt,
      updatedAt: createdAt,
    };
    const timer = TIMERS[spec.title] ?? {};
    /** The (first) engineer, or the Tech Support member going on a trip. */
    const assignee = (): string => {
      const first = task.assigneeIds[0];
      if (!first) throw new Error(`Seed task "${spec.title}" has no assignee yet.`);
      return first;
    };

    log(task, 'created', spec.by, createdAt);
    if (original) log(original, 'follow-up', spec.by, createdAt, { relatedTaskId: id });

    for (const step of spec.steps ?? []) {
      switch (step.kind) {
        case 'approve': {
          const at = later(step.hours);
          task.status = 'assigned';
          task.assigneeIds = [step.to, ...(step.with ?? [])];
          task.estimateMinutes = (timer.estimateHours ?? 4) * 60;
          task.updatedAt = at;
          log(task, 'approved', ISLAM, at, { assigneeIds: [...task.assigneeIds] });
          break;
        }
        case 'reject': {
          const at = later(step.hours);
          task.status = 'rejected';
          task.rejectionReason = step.reason;
          task.updatedAt = at;
          log(task, 'rejected', ISLAM, at, { text: step.reason });
          break;
        }
        case 'reassign': {
          const at = later(step.hours);
          const previousAssigneeIds = [...task.assigneeIds];
          task.status = 'assigned';
          task.assigneeIds = [step.to];
          task.confirmedIds = [];
          task.workStartedAt = null;
          task.updatedAt = at;
          log(task, 'reassigned', ISLAM, at, { assigneeIds: [step.to], previousAssigneeIds });
          break;
        }
        case 'confirm': {
          // The first confirmation starts it; on a shared task, the others are recorded.
          const at = later(step.hours);
          const by = step.by ?? assignee();
          if (task.status === 'assigned') {
            task.status = 'in-progress';
            task.workStartedAt = at;
          }
          task.confirmedIds = task.assigneeIds.filter(
            (id) => id === by || task.confirmedIds.includes(id),
          );
          task.updatedAt = at;
          log(task, 'confirmed', by, at);
          break;
        }
        case 'complete': {
          const at = later(step.hours);
          task.status = 'done';
          task.workedMinutes = timer.worked ?? task.estimateMinutes ?? 0;
          task.workStartedAt = null;
          task.updatedAt = at;
          log(task, 'completed', assignee(), at, { text: step.note ?? null });
          break;
        }
        case 'comment':
          log(task, 'comment', step.by, later(step.hours), { text: step.text });
          break;
        case 'question': {
          const question = log(task, 'question', assignee(), later(step.hours), {
            text: step.text,
          });
          if (step.answer) {
            log(task, 'answer', step.answer.by, later(step.answer.hours), {
              text: step.answer.text,
              questionId: question.id,
            });
          }
          break;
        }
      }
    }

    // Confirmed tasks: the one each engineer works on now stays In Progress with its countdown
    // running; the others are On Hold. Only an Admin puts tasks on hold or back in progress.
    if (task.status === 'in-progress') {
      task.workedMinutes = timer.worked ?? 0;
      task.workStartedAt = null;
      if (timer.runningFor) {
        const restartedAt = nowMs - timer.runningFor * MINUTE;
        if (restartedAt > clock) {
          if ((timer.worked ?? 0) > timer.runningFor) {
            // Worked on before this run too, so it was on hold in between.
            task.status = 'on-hold';
            log(task, 'paused', ISLAM, iso((clock + restartedAt) / 2));
          }
          task.status = 'in-progress';
          task.workStartedAt = iso(restartedAt);
          log(task, 'resumed', ISLAM, task.workStartedAt);
          clock = restartedAt;
        } else {
          task.workStartedAt = iso(restartedAt);
        }
      } else {
        const hold = HOLDS[spec.title] ?? {};
        if (hold.request) {
          const at = later(1);
          task.request = { type: 'hold', byId: assignee(), at, reason: hold.request };
          log(task, 'hold-requested', assignee(), at, { text: hold.request });
          task.request = null;
          task.status = 'on-hold';
          log(task, 'hold-approved', ISLAM, later(1));
        } else {
          task.status = 'on-hold';
          log(task, 'paused', ISLAM, later(3), { text: hold.note ?? null });
        }
      }
      task.updatedAt = new Date(clock).toISOString();

      const open = OPEN_REQUESTS[spec.title];
      if (open) {
        const at = iso(nowMs - open.minutesAgo * MINUTE);
        const reason = open.reason ?? null;
        task.request = { type: open.type, byId: assignee(), at, reason };
        task.updatedAt = at;
        log(task, open.type === 'hold' ? 'hold-requested' : 'resume-requested', assignee(), at, {
          text: reason,
        });
      }
    }

    // Every other engineer task with a due date gets a start date a few days before it, and
    // its project's current phase, so both show in the demo.
    const projectMeta = PROJECT_META[task.projectId];
    if (task.dueDate && task.type !== 'trip' && index % 2 === 0) {
      task.startDate = toDateKey(addDays(parseDateValue(task.dueDate), -3));
      task.phase = projectMeta?.phase ?? null;
    }

    tasks.push(task);
    if (spec.key) tasksByKey.set(spec.key, task);
  });

  // Everyone starts with something new on the bell: their two newest notifications stay unread.
  for (const user of DEMO_USERS) {
    const newest = notifications
      .filter((notification) => notification.userId === user.id)
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 2);
    for (const notification of newest) notification.readAt = null;
  }

  const projects = DEMO_PROJECTS.map((item) => {
    const meta = PROJECT_META[item.id];
    return withDemoDetails(
      {
        ...item,
        systemIds: [...item.systemIds],
        memberIds: [...item.memberIds],
        targetGoLiveDate: meta
          ? toDateKey(addDays(today, meta.goLiveDaysOffset))
          : item.targetGoLiveDate,
      },
      today,
    );
  });

  const parent = projects.find((item) => item.id === FLEET_EAGLE_TRANS);
  if (parent) {
    projects.push({
      ...parent,
      id: FLEET_EAGLE_TRANS_MOBILE,
      name: 'FleetEagleTrans-Mobile',
      description: 'The drivers’ mobile app for FleetEagleTrans: trips, fuel and photos.',
      clientId: null,
      systemIds: ['pr-fleet'],
      productId: 'pr-fleet',
      memberIds: [NASSER, KARIM],
      memberJoinedOn: {
        [NASSER]: toDateKey(addDays(today, -50)),
        [KARIM]: toDateKey(addDays(today, -50)),
      },
      phase: 'Configuration',
      startDate: toDateKey(addDays(today, -50)),
      endDate: toDateKey(addDays(today, 70)),
      programmeIds: ['lk-pg-digital'],
      parentId: FLEET_EAGLE_TRANS,
    });
  }

  return {
    users: DEMO_USERS.map((user) => {
      const details = DEMO_PEOPLE_DETAILS[user.id];
      return details
        ? {
            ...user,
            phone: details.phone,
            joinedOn: toDateKey(addDays(today, -details.joinedDaysAgo)),
            secondaryEmail: details.secondaryEmail ?? null,
            jobTitle: details.jobTitle ?? user.jobTitle,
          }
        : { ...user };
    }),
    products: DEMO_PRODUCTS.map((product) => ({ ...product })),
    projects,
    clients: DEMO_CLIENTS.map((item) => {
      const details = DEMO_CLIENT_DETAILS[item.id];
      if (!details) return { ...item };
      const { joinedDaysAgo, ...contact } = details;
      return { ...item, ...contact, joinedOn: toDateKey(addDays(today, -joinedDaysAgo)) };
    }),
    taskTypes: DEMO_TASK_TYPES.map((type) => ({ ...type })),
    priorities: DEMO_PRIORITIES.map((priority) => ({ ...priority })),
    settings: { ...DEMO_SETTINGS, workSchedule: { ...DEMO_SETTINGS.workSchedule } },
    phases: [...DEFAULT_PROJECT_PHASES],
    projectLookups: DEMO_PROJECT_LOOKUPS.map((item) => ({ ...item })),
    roles: [...builtInRoles(), ...DEMO_EXTRA_ROLES.map((role) => ({ ...role }))],
    tasks,
    activity,
    notifications,
    sops: seedSops(nowMs),
    meetings: seedMeetings(today, nowMs),
    requirements: seedRequirements(nowMs),
    delays: seedDelays(today, nowMs),
    sprints: seedSprints(today, nowMs, tasks),
    dailyUpdates: seedDailyUpdates(today, nowMs),
    rolePermissions: demoRolePermissions(),
  };
}

function seedSops(nowMs: number): Sop[] {
  const twoDaysAgo = iso(nowMs - 2 * DAY);
  const fiveDaysAgo = iso(nowMs - 5 * DAY);
  const yesterday = iso(nowMs - DAY);
  return [
    {
      id: 'sop-go-live',
      title: 'Production Go-Live Readiness Checklist',
      description:
        'Standard verification steps required before cutting over any Forwarding or Fleet client environment.',
      projectId: FLEET_EAGLE_TRANS,
      version: 2,
      status: 'approved',
      steps: [
        {
          id: 'step-gl-1',
          order: 1,
          title: 'Verify database backup and rollback snapshot',
          description: 'Confirm automated snapshot exists and restore script is tested.',
          note: 'Client IT confirmed backup window at 22:00 CLT.',
          completed: true,
        },
        {
          id: 'step-gl-2',
          order: 2,
          title: 'Validate SSL certificates and custom domains',
          description: 'Check expiry and SAN coverage across web and driver API endpoints.',
          note: 'Renewed wildcard cert covers portal + driver sync.',
          completed: true,
        },
        {
          id: 'step-gl-3',
          order: 3,
          title: 'Obtain client UAT sign-off confirmation',
          description: 'Archive signed UAT protocol from operations lead.',
          note: 'Pending final signature on multi-stop dispatch test.',
          completed: false,
        },
      ],
      createdById: BLAL,
      updatedById: ISLAM,
      approvedById: ISLAM,
      approvedAt: yesterday,
      rejectionReason: null,
      revisions: [
        {
          version: 1,
          updatedAt: fiveDaysAgo,
          updatedById: BLAL,
          summary: 'Initial go-live checklist draft',
          status: 'draft',
        },
        {
          version: 2,
          updatedAt: yesterday,
          updatedById: ISLAM,
          summary: 'Added SSL verification and approved checklist',
          status: 'approved',
        },
      ],
      createdAt: fiveDaysAgo,
      updatedAt: yesterday,
    },
    {
      id: 'sop-uat-handover',
      title: 'UAT Environment Handover & Defect Triage',
      description:
        'Procedure for delivering UAT builds to client super-users and logging gap items.',
      projectId: TOKYO_MARINE,
      version: 1,
      status: 'pending-approval',
      steps: [
        {
          id: 'step-uat-1',
          order: 1,
          title: 'Seed anonymized master shipment records',
          description: 'Import sample containers, vessels, and tariff templates.',
          note: 'Use latest Q4 port tariff sheet.',
          completed: true,
        },
        {
          id: 'step-uat-2',
          order: 2,
          title: 'Conduct 60-minute key user walkthrough',
          description: 'Walk through booking confirmation, manifests, and invoicing.',
          note: 'Scheduled with Tokyo Marine ops coordinator.',
          completed: false,
        },
      ],
      createdById: NASSER,
      updatedById: NASSER,
      approvedById: null,
      approvedAt: null,
      rejectionReason: null,
      revisions: [
        {
          version: 1,
          updatedAt: twoDaysAgo,
          updatedById: NASSER,
          summary: 'Submitted UAT handover SOP for Manager approval',
          status: 'pending-approval',
        },
      ],
      createdAt: twoDaysAgo,
      updatedAt: twoDaysAgo,
    },
    {
      id: 'sop-gps-onboarding',
      title: 'GPS Hardware & Driver App Onboarding',
      description: 'Field steps for binding vehicle telematics trackers and mobile credentials.',
      projectId: FLEET_EGYCO,
      version: 1,
      status: 'draft',
      steps: [
        {
          id: 'step-gps-1',
          order: 1,
          title: 'Register IMEI numbers against fleet plate numbers',
          description: 'Upload vehicle mapping sheet before field activation.',
          note: 'Check older Samsung Android 11 devices for photo upload cap.',
          completed: false,
        },
      ],
      createdById: BLAL,
      updatedById: BLAL,
      approvedById: null,
      approvedAt: null,
      rejectionReason: null,
      revisions: [
        {
          version: 1,
          updatedAt: yesterday,
          updatedById: BLAL,
          summary: 'Draft created for Egyco fleet rollout',
          status: 'draft',
        },
      ],
      createdAt: yesterday,
      updatedAt: yesterday,
    },
  ];
}

function seedMeetings(today: Date, nowMs: number): Meeting[] {
  const created = iso(nowMs - 3 * DAY);
  return [
    {
      id: 'mtg-101',
      title: 'FleetEagleTrans Go-Live Cutover Review',
      description: 'Review open blockers, SOP checklist, and hardware readiness with Eagle Trans.',
      date: toDateKey(today),
      time: '11:00',
      projectId: FLEET_EAGLE_TRANS,
      assigneeIds: [ISLAM, BLAL, KARIM, ELGABRY],
      location: 'Microsoft Teams / Conference Room A',
      status: 'scheduled',
      createdById: ISLAM,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: 'mtg-102',
      title: 'TokyoMarine UAT Defect Triage',
      description: 'Prioritize container sync 401 issue and long address PDF fix before go-live.',
      date: toDateKey(addDays(today, 2)),
      time: '14:00',
      projectId: TOKYO_MARINE,
      assigneeIds: [ISLAM, NASSER, KARIM],
      location: 'Zoom Call',
      status: 'scheduled',
      createdById: ISLAM,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: 'mtg-103',
      title: 'FleetEgyco Route Multi-Stop Workshop',
      description: 'Confirm drop-order sequencing rules for Egyco dispatchers.',
      date: toDateKey(addDays(today, 4)),
      time: '10:30',
      projectId: FLEET_EGYCO,
      assigneeIds: [BLAL, MARAWAN],
      location: 'Egyco HQ, 6th of October City',
      status: 'scheduled',
      createdById: BLAL,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: 'mtg-104',
      title: 'UniFreight Audit Invoices Sign-off',
      description: 'Confirm historical invoice visibility in production portal.',
      date: toDateKey(addDays(today, -1)),
      time: '15:00',
      projectId: FORWARDING_UNIFREIGHT,
      assigneeIds: [NASSER, MARAWAN],
      location: 'Online',
      status: 'completed',
      createdById: NASSER,
      createdAt: created,
      updatedAt: created,
    },
  ];
}

function seedRequirements(nowMs: number): Requirement[] {
  const created = iso(nowMs - 4 * DAY);
  return [
    {
      id: 'req-101',
      projectId: FLEET_EAGLE_TRANS,
      code: 'REQ-FLT-01',
      title: 'Live GPS truck position refresh under 30 seconds',
      description:
        'Dispatchers must see truck coordinates and ignition status refresh automatically.',
      module: 'Fleet',
      priority: 'high',
      status: 'approved',
      source: 'manual',
      createdById: ISLAM,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: 'req-102',
      projectId: FLEET_EAGLE_TRANS,
      code: 'REQ-FLT-02',
      title: 'Driver name column on trip cost report',
      description: 'Display assigned driver full name in trip cost export and summary grid.',
      module: 'Fleet',
      priority: 'medium',
      status: 'in-progress',
      source: 'excel',
      createdById: BLAL,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: 'req-103',
      projectId: TOKYO_MARINE,
      code: 'REQ-SHP-01',
      title: 'Automated shipping line EDI container sync',
      description: 'Sync gate-in, gate-out, and arrival milestones every 15 minutes.',
      module: 'Shipping',
      priority: 'critical',
      status: 'in-progress',
      source: 'excel',
      createdById: ISLAM,
      createdAt: created,
      updatedAt: created,
    },
  ];
}

/**
 * Daily updates from the last two days: people's own, one Islam wrote for Ahmed El-Gabry, and a
 * team update for FleetEagleTrans. Newest day first.
 */
function seedDailyUpdates(today: Date, nowMs: number): DailyUpdate[] {
  const day = (offset: number) => toDateKey(addDays(today, offset));
  const update = (
    id: string,
    offset: number,
    who: { userId: string } | { projectId: string },
    authorId: string,
    done: string,
    next: string,
    blockers = '',
  ): DailyUpdate => {
    const at = iso(nowMs + offset * DAY - 2 * HOUR);
    return {
      id,
      date: day(offset),
      userId: 'userId' in who ? who.userId : null,
      projectId: 'projectId' in who ? who.projectId : null,
      authorId,
      done,
      next,
      blockers,
      createdAt: at,
      updatedAt: at,
    };
  };
  return [
    update(
      'du-101',
      0,
      { userId: MARAWAN },
      MARAWAN,
      'Fixed the trip sheet totals for FleetEagleTrans and sent the build for testing.',
      'Start the multi-stop order rules once Eagle Trans signs them off.',
    ),
    update(
      'du-102',
      0,
      { userId: BLAL },
      BLAL,
      'زيارة Eagle Trans لمراجعة شاشة أوامر الشحن مع فريق التشغيل.',
      'تجهيز ملاحظات الزيارة ومشاركتها مع الفريق.',
      'في انتظار موافقة العميل على قواعد الأوامر متعددة التوقفات.',
    ),
    update(
      'du-103',
      0,
      { projectId: FLEET_EAGLE_TRANS },
      ISLAM,
      'Cutover review went well; the client accepted the fleet dashboard.',
      'Go-live rehearsal on Thursday with the whole team.',
    ),
    update(
      'du-104',
      -1,
      { userId: KARIM },
      KARIM,
      'Reproduced the 401 error on the TokyoMarine shipping line sync.',
      'Switch the sync to the renewed API key when it arrives.',
      'Waiting for the client IT to renew the API credentials.',
    ),
    update(
      'du-105',
      -1,
      { userId: ELGABRY },
      ISLAM,
      'Finished the yard gate-in report and handed it to Tech Support.',
      'Performance pass on the container search.',
    ),
  ];
}

function seedDelays(today: Date, nowMs: number): ProjectDelay[] {
  const created = iso(nowMs - 3 * DAY);
  return [
    {
      id: 'dly-101',
      projectId: FLEET_EAGLE_TRANS,
      source: 'client',
      reason: 'Waiting for Eagle Trans operations sign-off on multi-stop order rules',
      startDate: toDateKey(addDays(today, -5)),
      expectedResolutionDate: toDateKey(addDays(today, 3)),
      actualResolutionDate: null,
      notes: 'Follow up with Fleet Manager during cutover review meeting.',
      createdById: BLAL,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: 'dly-102',
      projectId: TOKYO_MARINE,
      source: 'client',
      reason: 'Shipping line API credentials expired; waiting for renewed key from client IT',
      startDate: toDateKey(addDays(today, -3)),
      expectedResolutionDate: toDateKey(addDays(today, 2)),
      actualResolutionDate: null,
      notes: 'Karim confirmed 401 Unauthorized on sandbox and production sync.',
      createdById: ISLAM,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: 'dly-103',
      projectId: FLEET_EGYCO,
      source: 'internal',
      reason: 'Android 11 proof-of-delivery image compression hotfix in QA',
      startDate: toDateKey(addDays(today, -7)),
      expectedResolutionDate: toDateKey(addDays(today, -2)),
      actualResolutionDate: toDateKey(addDays(today, -1)),
      notes: 'Compression patch verified on Galaxy A12 emulator.',
      createdById: MARAWAN,
      createdAt: created,
      updatedAt: created,
    },
  ];
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** Story points the demo hands out, in turn. */
const SEED_POINTS = [3, 5, 2, 8, 1, 3, 5, 2];

/**
 * Three sprints of two weeks: the last one (completed), the current one (active) and the next
 * (planned). The current one gets the active engineering tasks, plus the ones done since it
 * started, so its burndown has progress to show; the last one gets the tasks done during it.
 * Planning a task changes nothing else about it, so this runs after the tasks are built.
 */
function seedSprints(today: Date, nowMs: number, tasks: Task[]): Sprint[] {
  const key = (days: number) => toDateKey(addDays(today, days));
  const at = new Date(nowMs - 20 * DAY).toISOString();
  const sprint = (
    id: string,
    name: string,
    goal: string,
    start: number,
    end: number,
    status: Sprint['status'],
  ): Sprint => ({
    id,
    name,
    goal,
    startDate: key(start),
    endDate: key(end),
    status,
    createdAt: at,
    updatedAt: at,
  });
  const sprints = [
    sprint('sp-3', 'Sprint 3', 'Get the trip planning ready for the new season.', 7, 20, 'planned'),
    sprint('sp-2', 'Sprint 2', 'Clear the urgent client bugs.', -7, 6, 'active'),
    sprint('sp-1', 'Sprint 1', 'Stabilize the Fleet releases.', -21, -8, 'completed'),
  ];
  const [, current, last] = sprints;
  let turn = 0;
  const plan = (task: Task, sprintId: string) => {
    task.sprintId = sprintId;
    task.storyPoints = SEED_POINTS[turn++ % SEED_POINTS.length];
  };
  for (const task of tasks) {
    if (task.type === 'trip' || task.status === 'rejected') continue;
    const doneOn = task.status === 'done' ? task.updatedAt.slice(0, 10) : null;
    if (doneOn && doneOn >= current.startDate) plan(task, current.id);
    else if (doneOn && doneOn >= last.startDate && doneOn <= last.endDate) plan(task, last.id);
    else if (!doneOn && task.status !== 'pending-approval') plan(task, current.id);
    else if (task.status === 'pending-approval') task.storyPoints = SEED_POINTS[turn++ % 8];
  }
  return sprints;
}
