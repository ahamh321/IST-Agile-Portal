import { Component, computed, inject, signal } from '@angular/core';
import { byName } from '../../core/collections';
import { canEditDailyUpdate, managesDailyUpdates } from '../../core/daily-updates';
import { addDays, toDateKey, todayKey } from '../../core/dates';
import { I18n } from '../../core/i18n/i18n';
import { DailyUpdate } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Avatar } from '../../shared/avatar';
import { Modal } from '../../shared/modal';
import { Toaster } from '../../shared/toaster';
import { DailyUpdateFormDialog } from './daily-update-form-dialog';

/** "Whose" filter: everyone's, the user's own, one person's ('u:<id>') or one team's ('p:<id>'). */
type WhoseFilter = 'all' | 'mine' | `u:${string}` | `p:${string}`;

/**
 * Daily updates: what each person did, what's next and what's in their way, a day at a time.
 * Everyone writes their own; Managers also write them for team members and project teams, and
 * see everyone's (see core/daily-updates.ts). Others see their own and their projects' teams'.
 */
@Component({
  selector: 'app-daily-updates-page',
  imports: [Avatar, DailyUpdateFormDialog, Modal],
  templateUrl: './daily-updates-page.html',
})
export class DailyUpdatesPage {
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  private readonly toaster = inject(Toaster);
  protected readonly t = this.i18n.t;

  protected readonly manager = computed(() =>
    managesDailyUpdates(this.store.currentUser(), this.store.rolePermissions()),
  );

  protected readonly day = signal('');
  protected readonly whose = signal<WhoseFilter>('all');

  protected readonly formOpen = signal(false);
  protected readonly editing = signal<DailyUpdate | null>(null);
  protected readonly deleting = signal<DailyUpdate | null>(null);
  protected readonly busy = signal(false);

  /** The user hasn't written today's update yet. */
  protected readonly missingToday = computed(() => {
    const me = this.store.currentUser()?.id;
    const today = todayKey();
    return !this.store.dailyUpdates().some((item) => item.userId === me && item.date === today);
  });

  /** The people and teams the visible updates are about, for the "Whose" filter. */
  protected readonly people = computed(() => {
    const me = this.store.currentUser()?.id;
    const ids = new Set(this.store.dailyUpdates().map((item) => item.userId));
    return byName(this.store.users().filter((user) => ids.has(user.id) && user.id !== me));
  });
  protected readonly teams = computed(() => {
    const ids = new Set(this.store.dailyUpdates().map((item) => item.projectId));
    return byName(this.store.projects().filter((project) => ids.has(project.id)));
  });

  protected readonly filtered = computed(() => {
    const me = this.store.currentUser()?.id;
    const day = this.day();
    const whose = this.whose();
    return this.store.dailyUpdates().filter((item) => {
      if (day && item.date !== day) return false;
      if (whose === 'mine') return item.userId === me || item.authorId === me;
      if (whose.startsWith('u:')) return item.userId === whose.slice(2);
      if (whose.startsWith('p:')) return item.projectId === whose.slice(2);
      return true;
    });
  });

  /** The filtered updates by day, newest day first. */
  protected readonly days = computed(() => {
    const groups = new Map<string, DailyUpdate[]>();
    for (const item of this.filtered()) {
      const list = groups.get(item.date) ?? [];
      list.push(item);
      groups.set(item.date, list);
    }
    return [...groups].map(([date, updates]) => ({ date, updates }));
  });

  protected readonly filtering = computed(() => this.day() !== '' || this.whose() !== 'all');

  protected dayLabel(date: string): string {
    if (date === todayKey()) return this.t('dailyUpdates.today');
    if (date === toDateKey(addDays(new Date(), -1))) return this.t('dailyUpdates.yesterday');
    return this.i18n.date(date, 'weekday');
  }

  /** The person's name, or "<project> team". */
  protected subjectName(update: DailyUpdate): string {
    if (update.projectId) {
      const project = this.store.project(update.projectId);
      return this.t('dailyUpdates.teamOf', { project: project?.name ?? '' });
    }
    return this.store.userName(update.userId);
  }

  /** "Written by …" when someone else wrote it. */
  protected writtenBy(update: DailyUpdate): string | null {
    return update.authorId === update.userId
      ? null
      : this.t('dailyUpdates.writtenBy', { name: this.store.userName(update.authorId) });
  }

  protected canEdit(update: DailyUpdate): boolean {
    const user = this.store.currentUser();
    return !!user && canEditDailyUpdate(update, user, this.store.rolePermissions());
  }

  protected pickWhose(value: string): void {
    const valid =
      value === 'all' || value === 'mine' || value.startsWith('u:') || value.startsWith('p:');
    this.whose.set(valid ? (value as WhoseFilter) : 'all');
  }

  protected clearFilters(): void {
    this.day.set('');
    this.whose.set('all');
  }

  protected add(): void {
    this.editing.set(null);
    this.formOpen.set(true);
  }

  protected edit(update: DailyUpdate): void {
    this.editing.set(update);
    this.formOpen.set(true);
  }

  protected async confirmDelete(): Promise<void> {
    const update = this.deleting();
    if (!update) return;
    this.busy.set(true);
    try {
      await this.store.deleteDailyUpdate(update.id);
      this.deleting.set(null);
      this.toaster.show(this.t('dailyUpdates.deleted'));
    } catch (error) {
      this.toaster.show(this.i18n.error(error), { kind: 'error' });
    } finally {
      this.busy.set(false);
    }
  }
}
