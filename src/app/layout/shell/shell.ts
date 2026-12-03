import { Component, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { TaskPeekDialog } from '../../features/tasks/task-peek-dialog';
import { ToastOutlet } from '../../shared/toaster';
import { Sidebar } from '../sidebar/sidebar';
import { TopBar } from '../top-bar/top-bar';

/**
 * The signed-in page frame. It arranges the pieces (the sidebar, the top bar, the page itself and
 * the toasts) and follows the session: activity keeps it alive, and when it ends (idle too long,
 * or signed out in another tab) the sign-in page shows; another tab's user switch reloads.
 */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, Sidebar, TaskPeekDialog, ToastOutlet, TopBar],
  templateUrl: './shell.html',
  host: {
    '(document:keydown.escape)': 'mobileNavOpen.set(false)',
    '(document:pointerdown)': 'session.touch()',
    '(document:keydown)': 'session.touch()',
  },
})
export class Shell {
  protected readonly session = inject(Session);
  private readonly store = inject(TaskStore);
  private readonly router = inject(Router);
  protected readonly mobileNavOpen = signal(false);

  constructor() {
    let shownUserId = this.session.currentUser()?.id ?? null;
    effect(() => {
      const userId = this.session.currentUser()?.id ?? null;
      if (userId === shownUserId) return;
      shownUserId = userId;
      untracked(() => {
        if (!userId) void this.router.navigateByUrl('/login');
        else void this.store.load();
      });
    });
  }
}
