import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { TrackerTaskStatus } from '../../core/data/portal-api';
import { addDays, parseDateValue, toDateKey, todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { TEXT_LIMITS } from '../../core/limits';
import { Meeting, MeetingStatus, Task } from '../../core/models';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import {
  TRACKER_ACTIONS,
  TrackerStatus,
  availableActions,
  canCreateTasks,
  canManage,
  isAssignee,
  trackerAction,
} from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, StatusBadge } from '../../shared/badges';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';
import { SelectAll, withAll } from '../../shared/select-all';
import { TaskLink, TaskPeek } from '../tasks/task-peek';
import {
  DaySpan,
  ProjectMilestone,
  ProjectMilestoneKind,
  coversDay,
  isMultiDay,
  projectMilestones,
  taskDaySpan,
} from './calendar-items';

/** How many items a month cell lists before "+n more". */
const CELL_ITEMS = 3;

/** The API's refusals about one field of the meeting form, shown under it. */
const MEETING_FIELDS = {
  'title-required': 'title',
  'date-required': 'date',
  'invalid-due-date': 'date',
} as const;

/** The same for the quick task form. */
const QUICK_TASK_FIELDS = {
  'title-required': 'title',
  'description-required': 'description',
  'project-required': 'project',
  'project-archived': 'project',
  'type-required': 'type',
  'type-archived': 'type',
  'date-required': 'dueDate',
  'due-date-past': 'dueDate',
  'invalid-due-date': 'dueDate',
  'engineer-required': 'assignee',
  'tech-support-required': 'assignee',
  'assignee-not-on-team': 'assignee',
  'assignee-required': 'assignee',
} as const;

/** A task in the calendar, with the days it covers. */
interface ScheduledTask {
  task: Task;
  span: DaySpan;
}

/** One line in a month cell: a project's key date, a meeting or a task. */
interface CellItem {
  key: string;
  kind: 'milestone' | 'meeting' | 'task';
  label: string;
}

interface CalendarDayCell {
  dateKey: string;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  /** The first CELL_ITEMS items of the day. */
  items: CellItem[];
  /** How many more the day has. */
  more: number;
}

/**
 * Meetings & Tasks Tracker Calendar:
 * - "My Calendar": my meetings, the tasks I have or created and my projects' tasks, plus my
 *   projects' key dates (start, target go-live, end); "Team Calendar" (Managers/Admin) has all.
 * - A task shows on every day from its start date to its due date (see taskDaySpan).
 * - Click any date to inspect that day's items in the Day Agenda panel; a project date opens the
 *   project in the popup.
 * - Create/edit/delete meetings, create quick tasks, open item details, and update task statuses
 *   (Pending / In Progress / Completed), automatically syncing with the Dashboard.
 */
@Component({
  selector: 'app-calendar-page',
  imports: [TaskLink, Avatar, PriorityBadge, StatusBadge, Modal, SelectAll],
  templateUrl: './calendar-page.html',
})
export class CalendarPage {
  private readonly session = inject(Session);
  private readonly peek = inject(TaskPeek);
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly today = todayKey();
  protected readonly currentUser = this.session.currentUser;
  protected readonly isManager = computed(() => {
    const user = this.currentUser();
    return user !== null && canManage(user);
  });
  /** Schedules meetings (`meetings.schedule`). */
  protected readonly canSchedule = computed(() => this.store.can('meetings.schedule'));
  protected readonly canAddTask = computed(() => {
    const user = this.currentUser();
    return user !== null && canCreateTasks(user);
  });

  protected readonly scope = signal<'mine' | 'team'>('mine');
  protected readonly cursorMonth = signal<Date>(
    new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  protected readonly selectedDate = signal<string>(this.today);

  protected readonly monthTitle = computed(() => {
    const d = this.cursorMonth();
    const locale = this.i18n.lang() === 'ar' ? 'ar-EG' : 'en-US';
    return new Intl.DateTimeFormat(locale, {
      month: 'long',
      year: 'numeric',
    }).format(d);
  });

  protected readonly weekdayHeaders = computed(() => {
    const locale = this.i18n.lang() === 'ar' ? 'ar-EG' : 'en-US';
    const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short' });
    // Start on Sunday (2026-11-01 was a Sunday)
    const base = new Date(2026, 10, 1);
    return Array.from({ length: 7 }, (_, i) => fmt.format(addDays(base, i)));
  });

  /** Meetings visible in the active scope ('mine' vs 'team'). */
  protected readonly scopedMeetings = computed(() => {
    const user = this.currentUser();
    const all = this.store.meetings();
    if (this.scope() === 'team' && this.isManager()) return all;
    if (!user) return [];
    return all.filter((m) => m.assigneeIds.includes(user.id) || m.createdById === user.id);
  });

  /**
   * The tasks in the active scope, each with the days it shows on (see taskDaySpan). "My
   * Calendar" has the tasks I have or created, and those of the projects whose team I'm on; the
   * Managers' "Team Calendar" has every task they see.
   */
  protected readonly scopedTasks = computed<ScheduledTask[]>(() => {
    const user = this.currentUser();
    if (!user) return [];
    const all = this.store.tasks();
    const team = this.scope() === 'team' && this.isManager();
    const mine = this.store.myProjectIds();
    return all
      .filter(
        (task) =>
          team ||
          isAssignee(task, user) ||
          task.createdById === user.id ||
          mine.has(task.projectId),
      )
      .map((task) => ({ task, span: taskDaySpan(task) }));
  });

  /**
   * The key dates (start, target go-live, end) of the active projects in the active scope: my
   * projects, or every project in the Team Calendar.
   */
  protected readonly scopedMilestones = computed<ProjectMilestone[]>(() => {
    const team = this.scope() === 'team' && this.isManager();
    const mine = this.store.myProjectIds();
    return this.store
      .projects()
      .filter((project) => project.active && (team || mine.has(project.id)))
      .flatMap(projectMilestones);
  });

  protected milestoneLabel(kind: ProjectMilestoneKind): string {
    return this.t(`calendar.projectDates.${kind}`);
  }

  protected readonly calendarGrid = computed<CalendarDayCell[]>(() => {
    const firstOfMonth = this.cursorMonth();
    const year = firstOfMonth.getFullYear();
    const month = firstOfMonth.getMonth();
    const startOffset = firstOfMonth.getDay();
    const startCell = addDays(firstOfMonth, -startOffset);
    const firstKey = toDateKey(startCell);
    const lastKey = toDateKey(addDays(startCell, 41));

    const meetingsByDate = new Map<string, Meeting[]>();
    for (const mtg of this.scopedMeetings()) {
      const list = meetingsByDate.get(mtg.date);
      if (list) list.push(mtg);
      else meetingsByDate.set(mtg.date, [mtg]);
    }
    const milestonesByDate = new Map<string, ProjectMilestone[]>();
    for (const item of this.scopedMilestones()) {
      const list = milestonesByDate.get(item.date);
      if (list) list.push(item);
      else milestonesByDate.set(item.date, [item]);
    }
    // Only the tasks that touch the six weeks shown.
    const tasks = this.scopedTasks().filter(
      ({ span }) => span.start <= lastKey && span.end >= firstKey,
    );

    const cells: CalendarDayCell[] = [];
    for (let i = 0; i < 42; i++) {
      const date = addDays(startCell, i);
      const dateKey = toDateKey(date);
      const items: CellItem[] = [
        ...(milestonesByDate.get(dateKey) ?? []).map((item) => ({
          key: `p:${item.projectId}:${item.kind}`,
          kind: 'milestone' as const,
          label: `${this.milestoneLabel(item.kind)}: ${item.projectName}`,
        })),
        ...[...(meetingsByDate.get(dateKey) ?? [])]
          .sort((a, b) => a.time.localeCompare(b.time))
          .map((mtg) => ({
            key: `m:${mtg.id}`,
            kind: 'meeting' as const,
            label: `${mtg.time} ${mtg.title}`.trim(),
          })),
        ...tasks
          .filter(({ span }) => coversDay(span, dateKey))
          .map(({ task }) => ({
            key: `t:${task.id}`,
            kind: 'task' as const,
            label: `${task.id}: ${task.title}`,
          })),
      ];
      cells.push({
        dateKey,
        dayNumber: date.getDate(),
        inMonth: date.getMonth() === month && date.getFullYear() === year,
        isToday: dateKey === this.today,
        items: items.slice(0, CELL_ITEMS),
        more: Math.max(0, items.length - CELL_ITEMS),
      });
    }
    return cells;
  });

  protected readonly dayMeetings = computed(() => {
    const date = this.selectedDate();
    return this.scopedMeetings()
      .filter((m) => m.date === date)
      .sort((a, b) => a.time.localeCompare(b.time));
  });

  /** The selected day's tasks, those due that day first. */
  protected readonly dayTasks = computed(() => {
    const date = this.selectedDate();
    return this.scopedTasks()
      .filter(({ span }) => coversDay(span, date))
      .sort((a, b) => Number(b.span.end === date) - Number(a.span.end === date));
  });

  protected readonly dayMilestones = computed(() => {
    const date = this.selectedDate();
    return this.scopedMilestones()
      .filter((item) => item.date === date)
      .sort((a, b) => a.projectName.localeCompare(b.projectName));
  });

  /** How a task spanning several days says its days, e.g. "Nov 8 – Nov 11". */
  protected spanLabel(span: DaySpan): string | null {
    return isMultiDay(span)
      ? this.t('calendar.taskDays', {
          start: this.i18n.date(span.start),
          end: this.i18n.date(span.end),
        })
      : null;
  }

  protected openProject(projectId: string): void {
    this.peek.show('project', projectId);
  }

  protected readonly selectedDateLabel = computed(() => {
    const locale = this.i18n.lang() === 'ar' ? 'ar-EG' : 'en-US';
    return new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(parseDateValue(this.selectedDate()));
  });

  protected readonly projects = computed(() =>
    [...this.store.ownProjects()]
      .filter((p) => p.active)
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
  protected readonly activeUsers = computed(() =>
    [...this.store.activeUsers()].sort((a, b) => a.name.localeCompare(b.name)),
  );
  protected readonly activeUserIds = computed(() => this.activeUsers().map((user) => user.id));
  protected readonly priorities = computed(() => this.store.activePriorities());
  protected readonly taskTypes = computed(() => this.store.activeTaskTypes());

  // Messages
  protected readonly bannerMessage = signal<string | null>(null);
  protected readonly bannerError = signal<string | null>(null);

  // Add/Edit Meeting Modal
  protected readonly meetingFormOpen = signal(false);
  protected readonly editingMeeting = signal<Meeting | null>(null);
  protected readonly mtgTitle = signal('');
  protected readonly mtgDescription = signal('');
  protected readonly mtgDate = signal('');
  protected readonly mtgTime = signal('10:00');
  protected readonly mtgLocation = signal('');
  protected readonly mtgProjectId = signal('');
  protected readonly mtgStatus = signal<MeetingStatus>('scheduled');
  protected readonly mtgAssignees = signal<ReadonlySet<string>>(new Set());
  protected readonly savingMeeting = signal(false);
  protected readonly mtgError = signal<string | null>(null);
  /** After "Save & add another": the meeting just added, named at the top of the emptied form. */
  protected readonly mtgAddedNext = signal<string | null>(null);
  private readonly mtgTitleBox = viewChild<ElementRef<HTMLInputElement>>('mTitle');
  protected readonly limits = TEXT_LIMITS;
  private readonly checks = new Checks(this.i18n);
  /** Each meeting field's problem, shown in red under it. The title and the date are required. */
  protected readonly mtgCheck = new FormCheck(
    computed(() => ({
      title: this.checks.text(this.mtgTitle(), TEXT_LIMITS.title),
      description: this.checks.optionalText(this.mtgDescription(), TEXT_LIMITS.description),
      date: this.checks.required(this.mtgDate()),
      location: this.checks.optionalText(this.mtgLocation(), TEXT_LIMITS.location),
    })),
  );

  // View Meeting Details Modal
  protected readonly detailMeeting = signal<Meeting | null>(null);

  // Quick Add Task Modal
  protected readonly taskModalOpen = signal(false);
  protected readonly taskTitle = signal('');
  protected readonly taskDescription = signal('');
  protected readonly taskProjectId = signal('');
  protected readonly taskTypeId = signal('');
  protected readonly taskPriorityId = signal('');
  protected readonly taskDueDate = signal('');
  protected readonly taskAssigneeId = signal('');
  protected readonly savingTask = signal(false);
  protected readonly taskError = signal<string | null>(null);

  /** Whether the quick task's type is done by Tech Support (a trip), which needs a date. */
  protected readonly quickTaskIsTrip = computed(
    () => this.store.doneBy(this.taskTypeId()) === 'tech-support',
  );
  /** Each quick task field's problem. Everything is required but the due date (except a trip's). */
  protected readonly taskCheck = new FormCheck(
    computed(() => {
      const choose = (value: string) =>
        this.checks.required(value) ? this.t('validation.choose') : null;
      return {
        title: this.checks.text(this.taskTitle(), TEXT_LIMITS.title),
        description: this.checks.text(this.taskDescription(), TEXT_LIMITS.description),
        project: choose(this.taskProjectId()),
        type: choose(this.taskTypeId()),
        priority: choose(this.taskPriorityId()),
        dueDate: this.checks.dateFrom(this.taskDueDate(), this.today, this.quickTaskIsTrip()),
        assignee: this.isManager() ? choose(this.taskAssigneeId()) : null,
      };
    }),
  );

  protected readonly quickTaskAssignees = computed(() => {
    const type = this.taskTypeId() || this.taskTypes()[0]?.id || '';
    const projectId = this.taskProjectId() || this.projects()[0]?.id || '';
    const choices = this.store.assigneeChoices({
      type,
      projectId,
      createdById: null,
    });
    return [...choices.team, ...choices.others];
  });

  protected prevMonth(): void {
    const d = this.cursorMonth();
    this.cursorMonth.set(new Date(d.getFullYear(), d.getMonth() - 1, 1));
  }

  protected nextMonth(): void {
    const d = this.cursorMonth();
    this.cursorMonth.set(new Date(d.getFullYear(), d.getMonth() + 1, 1));
  }

  protected goToday(): void {
    const now = new Date();
    this.cursorMonth.set(new Date(now.getFullYear(), now.getMonth(), 1));
    this.selectedDate.set(this.today);
  }

  protected selectDay(dateKey: string): void {
    this.selectedDate.set(dateKey);
  }

  protected meetingStatusLabel(status: MeetingStatus): string {
    return this.t(`calendar.statuses.${status}`);
  }

  protected trackerValue(task: Task): TrackerTaskStatus {
    if (task.status === 'done') return 'completed';
    if (task.status === 'in-progress') return 'in-progress';
    return 'pending';
  }

  /**
   * The quick statuses a task can move to from here: where it is now, plus each one the workflow
   * allows the user right now (see TRACKER_ACTIONS). Anything else (an engineer pausing, which
   * needs a request with a reason) happens on the task page.
   */
  protected trackerOptions(task: Task): TrackerStatus[] {
    const user = this.currentUser();
    if (!user) return [];
    const actions = availableActions(
      task,
      user,
      this.store.activityFor(task.id),
      this.store.project(task.projectId),
    );
    const current = this.trackerValue(task);
    const statuses = Object.keys(TRACKER_ACTIONS) as TrackerStatus[];
    return statuses.filter(
      (status) => status === current || trackerAction(status, actions) !== null,
    );
  }

  protected trackerLabel(status: TrackerStatus): string {
    return this.t(`calendar.taskStatus.${status}`);
  }

  protected canChangeTaskStatus(task: Task): boolean {
    return this.trackerOptions(task).length > 1;
  }

  /**
   * The people invited who already have another meeting at the same date and time (not
   * cancelled): a warning, since it can be on purpose.
   */
  protected readonly mtgConflicts = computed(() => {
    const date = this.mtgDate();
    const time = this.mtgTime();
    const editingId = this.editingMeeting()?.id;
    const invited = this.mtgAssignees();
    const busy = new Set<string>();
    for (const meeting of this.store.meetings()) {
      if (meeting.id === editingId || meeting.status === 'cancelled') continue;
      if (meeting.date !== date || meeting.time !== time) continue;
      for (const id of meeting.assigneeIds) if (invited.has(id)) busy.add(id);
    }
    return [...busy].map((id) => this.store.userName(id));
  });

  protected async onTaskStatusChange(task: Task, value: string): Promise<void> {
    const status: TrackerTaskStatus =
      value === 'completed' ? 'completed' : value === 'in-progress' ? 'in-progress' : 'pending';
    this.bannerError.set(null);
    try {
      await this.store.setTrackerTaskStatus(task.id, status);
    } catch (err) {
      this.bannerError.set(this.i18n.error(err));
    }
  }

  protected canEditMeeting(meeting: Meeting): boolean {
    const user = this.currentUser();
    if (!user) return false;
    return (
      canManage(user) || meeting.createdById === user.id || meeting.assigneeIds.includes(user.id)
    );
  }

  protected canDeleteMeeting(meeting: Meeting): boolean {
    const user = this.currentUser();
    if (!user) return false;
    return canManage(user) || meeting.createdById === user.id;
  }

  protected startNewMeeting(): void {
    const me = this.currentUser();
    this.editingMeeting.set(null);
    this.mtgTitle.set('');
    this.mtgDescription.set('');
    this.mtgDate.set(this.selectedDate());
    // The optional details (time, description, place, project) are added when editing.
    this.mtgTime.set('');
    this.mtgLocation.set('');
    this.mtgProjectId.set('');
    this.mtgStatus.set('scheduled');
    this.mtgAssignees.set(new Set(me ? [me.id] : []));
    this.mtgError.set(null);
    this.mtgAddedNext.set(null);
    this.mtgCheck.reset();
    this.meetingFormOpen.set(true);
  }

  protected startEditMeeting(meeting: Meeting): void {
    this.detailMeeting.set(null);
    this.editingMeeting.set(meeting);
    this.mtgTitle.set(meeting.title);
    this.mtgDescription.set(meeting.description);
    this.mtgDate.set(meeting.date);
    this.mtgTime.set(meeting.time);
    this.mtgLocation.set(meeting.location ?? '');
    this.mtgProjectId.set(meeting.projectId ?? '');
    this.mtgStatus.set(meeting.status);
    this.mtgAssignees.set(new Set(meeting.assigneeIds));
    this.mtgError.set(null);
    this.mtgAddedNext.set(null);
    this.mtgCheck.reset();
    this.meetingFormOpen.set(true);
  }

  /** "Select all" on the invited people: every active person, or nobody. */
  protected setAllMeetingAssignees(on: boolean): void {
    this.mtgAssignees.set(withAll(this.mtgAssignees(), this.activeUserIds(), on));
  }

  protected toggleMeetingAssignee(userId: string, on: boolean): void {
    const next = new Set(this.mtgAssignees());
    if (on) next.add(userId);
    else next.delete(userId);
    this.mtgAssignees.set(next);
  }

  protected setMeetingStatusValue(value: string): void {
    if (
      value === 'scheduled' ||
      value === 'in-progress' ||
      value === 'completed' ||
      value === 'cancelled'
    ) {
      this.mtgStatus.set(value);
    }
  }

  /**
   * Saves the meeting. With `addAnother` (only while adding), the form stays open for the next
   * one: same day, time, project and people, with the title, description and place emptied.
   */
  protected async saveMeeting(addAnother = false): Promise<void> {
    if (!this.mtgCheck.submit()) return;
    this.savingMeeting.set(true);
    this.mtgError.set(null);
    const input = {
      title: this.mtgTitle(),
      description: this.mtgDescription(),
      date: this.mtgDate(),
      time: this.mtgTime(),
      projectId: this.mtgProjectId() || null,
      assigneeIds: [...this.mtgAssignees()],
      location: this.mtgLocation().trim() || null,
      status: this.mtgStatus(),
    };
    try {
      const existing = this.editingMeeting();
      if (existing) {
        await this.store.updateMeeting(existing.id, input);
      } else {
        await this.store.createMeeting(input);
      }
      this.selectedDate.set(input.date);
      if (addAnother && !existing) {
        this.startNextMeeting(input.title.trim());
        return;
      }
      this.meetingFormOpen.set(false);
      this.bannerMessage.set(this.t('calendar.meetingSaved'));
    } catch (err) {
      const message = this.i18n.error(err);
      this.mtgError.set(this.mtgCheck.refuseFrom(err, MEETING_FIELDS, message) ? null : message);
    } finally {
      this.savingMeeting.set(false);
    }
  }

  private startNextMeeting(added: string): void {
    this.mtgTitle.set('');
    this.mtgTime.set('');
    this.mtgProjectId.set('');
    this.mtgDescription.set('');
    this.mtgLocation.set('');
    this.mtgCheck.reset();
    this.mtgAddedNext.set(this.t('validation.addedNext', { name: added }));
    setTimeout(() => this.mtgTitleBox()?.nativeElement.focus());
  }

  protected async deleteMeeting(meetingId: string): Promise<void> {
    this.bannerError.set(null);
    try {
      await this.store.deleteMeeting(meetingId);
      this.detailMeeting.set(null);
    } catch (err) {
      this.bannerError.set(this.i18n.error(err));
    }
  }

  protected openMeetingDetails(meeting: Meeting): void {
    this.detailMeeting.set(meeting);
  }

  protected startQuickTask(): void {
    const defaultProj = this.projects()[0]?.id ?? '';
    const defaultType = this.taskTypes()[0]?.id ?? '';
    const defaultPrio = this.store.settings().defaultPriorityId || this.priorities()[0]?.id || '';
    this.taskTitle.set('');
    this.taskDescription.set('');
    this.taskProjectId.set(defaultProj);
    this.taskTypeId.set(defaultType);
    this.taskPriorityId.set(defaultPrio);
    this.taskDueDate.set(this.selectedDate());
    const choices = this.store.assigneeChoices({
      type: defaultType,
      projectId: defaultProj,
      createdById: null,
    });
    this.taskAssigneeId.set(choices.team[0]?.id ?? choices.others[0]?.id ?? '');
    this.taskError.set(null);
    this.taskCheck.reset();
    this.taskModalOpen.set(true);
  }

  protected async saveQuickTask(): Promise<void> {
    if (!this.taskCheck.submit()) return;
    this.savingTask.set(true);
    this.taskError.set(null);
    const manager = this.isManager();
    try {
      const created = await this.store.createTask({
        title: this.taskTitle(),
        description: this.taskDescription(),
        type: this.taskTypeId(),
        priority: this.taskPriorityId(),
        projectId: this.taskProjectId(),
        dueDate: this.taskDueDate() || null,
        dueTime: null,
        location: null,
        assigneeIds: manager && this.taskAssigneeId() ? [this.taskAssigneeId()] : [],
        estimateMinutes: null,
        followUpOf: null,
      });
      if (this.taskDueDate()) this.selectedDate.set(this.taskDueDate());
      this.taskModalOpen.set(false);
      this.bannerMessage.set(this.t('calendar.taskCreated', { id: created.id }));
    } catch (err) {
      const message = this.i18n.error(err);
      this.taskError.set(
        this.taskCheck.refuseFrom(err, QUICK_TASK_FIELDS, message) ? null : message,
      );
    } finally {
      this.savingTask.set(false);
    }
  }
}
