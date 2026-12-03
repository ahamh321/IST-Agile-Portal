import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TrackerTaskStatus } from '../../core/data/portal-api';
import { addDays, parseDateValue, toDateKey, todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { Meeting, MeetingStatus, Task } from '../../core/models';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import {
  TRACKER_ACTIONS,
  TrackerStatus,
  availableActions,
  canCreateTasks,
  canManage,
  trackerAction,
} from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { PriorityBadge, StatusBadge } from '../../shared/badges';
import { Modal } from '../../shared/modal';
import { TaskLink } from '../tasks/task-peek';

interface CalendarDayCell {
  dateKey: string;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  meetings: Meeting[];
  tasks: Task[];
}

/**
 * Meetings & Tasks Tracker Calendar:
 * - Personalized "My Calendar" view (assigned meetings & tasks), plus "Team Calendar" for Managers/Admin.
 * - Click any date to inspect that day's meetings & tasks in the Day Agenda panel.
 * - Create/edit/delete meetings, create quick tasks, open item details, and update task statuses
 *   (Pending / In Progress / Completed), automatically syncing with the Dashboard.
 */
@Component({
  selector: 'app-calendar-page',
  imports: [TaskLink, RouterLink, Avatar, PriorityBadge, StatusBadge, Modal],
  templateUrl: './calendar-page.html',
})
export class CalendarPage {
  private readonly session = inject(Session);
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

  /** Scheduled tasks visible in the active scope ('mine' vs 'team'). */
  protected readonly scopedTasks = computed(() => {
    const user = this.currentUser();
    const all = this.store.tasks().filter((t) => t.dueDate !== null);
    if (this.scope() === 'team' && this.isManager()) return all;
    if (!user) return [];
    return all.filter((t) => t.assigneeId === user.id || t.createdById === user.id);
  });

  protected readonly calendarGrid = computed<CalendarDayCell[]>(() => {
    const firstOfMonth = this.cursorMonth();
    const year = firstOfMonth.getFullYear();
    const month = firstOfMonth.getMonth();
    const startOffset = firstOfMonth.getDay();
    const startCell = addDays(firstOfMonth, -startOffset);

    const meetingsByDate = new Map<string, Meeting[]>();
    for (const mtg of this.scopedMeetings()) {
      const list = meetingsByDate.get(mtg.date);
      if (list) list.push(mtg);
      else meetingsByDate.set(mtg.date, [mtg]);
    }

    const tasksByDate = new Map<string, Task[]>();
    for (const task of this.scopedTasks()) {
      if (!task.dueDate) continue;
      const list = tasksByDate.get(task.dueDate);
      if (list) list.push(task);
      else tasksByDate.set(task.dueDate, [task]);
    }

    const cells: CalendarDayCell[] = [];
    for (let i = 0; i < 42; i++) {
      const date = addDays(startCell, i);
      const dateKey = toDateKey(date);
      const meetings = [...(meetingsByDate.get(dateKey) ?? [])].sort((a, b) =>
        a.time.localeCompare(b.time),
      );
      const tasks = [...(tasksByDate.get(dateKey) ?? [])];
      cells.push({
        dateKey,
        dayNumber: date.getDate(),
        inMonth: date.getMonth() === month && date.getFullYear() === year,
        isToday: dateKey === this.today,
        meetings,
        tasks,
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

  protected readonly dayTasks = computed(() => {
    const date = this.selectedDate();
    return this.scopedTasks().filter((t) => t.dueDate === date);
  });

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
    [...this.store.projects()].filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name)),
  );
  protected readonly activeUsers = computed(() =>
    [...this.store.activeUsers()].sort((a, b) => a.name.localeCompare(b.name)),
  );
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
    this.mtgTime.set('10:00');
    this.mtgLocation.set('');
    this.mtgProjectId.set('');
    this.mtgStatus.set('scheduled');
    this.mtgAssignees.set(new Set(me ? [me.id] : []));
    this.mtgError.set(null);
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
    this.meetingFormOpen.set(true);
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

  protected async saveMeeting(): Promise<void> {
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
      this.meetingFormOpen.set(false);
      this.bannerMessage.set(this.t('calendar.meetingSaved'));
    } catch (err) {
      this.mtgError.set(this.i18n.error(err));
    } finally {
      this.savingMeeting.set(false);
    }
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
    this.taskModalOpen.set(true);
  }

  protected async saveQuickTask(): Promise<void> {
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
        assigneeId: manager ? this.taskAssigneeId() || null : null,
        estimateMinutes: null,
        followUpOf: null,
      });
      if (this.taskDueDate()) this.selectedDate.set(this.taskDueDate());
      this.taskModalOpen.set(false);
      this.bannerMessage.set(this.t('calendar.taskCreated', { id: created.id }));
    } catch (err) {
      this.taskError.set(this.i18n.error(err));
    } finally {
      this.savingTask.set(false);
    }
  }
}
