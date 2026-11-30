import { Component, ElementRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { I18n } from '../core/i18n/i18n';
import { Notification } from '../core/models';
import { TaskStore } from '../core/task-store';
import { Avatar } from '../shared/avatar';
import { TimeAgoPipe } from '../shared/time-ago-pipe';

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

  protected async select(notification: Notification): Promise<void> {
    this.open.set(false);
    if (!notification.readAt) void this.store.markRead([notification.id]);
    // Deleted tasks (and anything the user can no longer see) have nothing to open.
    if (this.store.task(notification.subjectId)) {
      await this.router.navigate(['/tasks', notification.subjectId]);
    }
  }

  protected markAllRead(): void {
    void this.store.markRead('all');
  }
}
