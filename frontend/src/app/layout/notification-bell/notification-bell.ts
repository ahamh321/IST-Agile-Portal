import { Component, ElementRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { Notification } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { Avatar } from '../../shared/avatar';
import { TimeAgoPipe } from '../../shared/time-ago-pipe';
import { TaskPeek } from '../../features/tasks/task-peek';

/**
 * The bell in the header: the unread count, and a panel with the signed-in user's
 * notifications. Clicking one opens its task and marks it read.
 */
@Component({
  selector: 'app-notification-bell',
  imports: [Avatar, TimeAgoPipe],
  templateUrl: './notification-bell.html',
  host: {
    '(document:click)': 'closeOnOutsideClick($event)',
    '(document:keydown.escape)': 'open.set(false)',
  },
})
export class NotificationBell {
  protected readonly store = inject(TaskStore);
  private readonly router = inject(Router);
  private readonly peek = inject(TaskPeek);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly open = signal(false);
  protected readonly items = computed(() => this.store.notifications().slice(0, 30));
  protected readonly unread = this.store.unreadCount;
  protected readonly badge = computed(() => (this.unread() > 9 ? '9+' : String(this.unread())));
  protected readonly buttonLabel = computed(
    () =>
      `${this.t('notifications.button')} · ${this.i18n.plural('notifications.unread', this.unread())}`,
  );

  /** The notification's sentence, split around the name of the person who acted. */
  protected sentence(notification: Notification): { before: string; after: string } {
    return this.i18n.parts(`notifications.types.${notification.type}`, {
      assignee: this.store.userName(notification.assigneeId),
    });
  }

  protected closeOnOutsideClick(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  /** The text under the sentence; a reminder's is the due date. */
  protected detail(notification: Notification): string {
    const text = notification.text ?? '';
    const reminder = notification.type === 'task-due-soon' || notification.type === 'task-overdue';
    return reminder ? this.t('notifications.dueOn', { date: this.i18n.date(text) }) : text;
  }

  protected async select(notification: Notification): Promise<void> {
    this.open.set(false);
    if (!notification.readAt) void this.store.markRead([notification.id]);
    if (notification.subject === 'task') {
      // A task opens in the popup, over whatever page is showing.
      if (this.store.task(notification.subjectId)) this.peek.open(notification.subjectId);
      return;
    }
    if (notification.subject === 'project') {
      // So does a project.
      if (this.store.project(notification.subjectId)) {
        this.peek.show('project', notification.subjectId);
      }
      return;
    }
    const target = this.target(notification);
    if (target) await this.router.navigate(target);
  }

  /** Where a notification leads; nowhere when its subject is gone or can't be seen any more. */
  private target(notification: Notification): string[] | null {
    const id = notification.subjectId;
    switch (notification.subject) {
      case 'task':
        return this.store.task(id) ? ['/tasks', id] : null;
      case 'meeting':
        return this.store.meetings().some((meeting) => meeting.id === id) ? ['/calendar'] : null;
      case 'sop':
        return this.store.sops().some((sop) => sop.id === id) ? ['/sops'] : null;
      case 'project':
        return this.store.project(id) ? ['/projects', id] : null;
      case 'daily-update':
        return ['/daily-updates'];
    }
  }

  protected markAllRead(): void {
    void this.store.markRead('all');
  }
}
