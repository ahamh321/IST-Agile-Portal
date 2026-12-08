import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { PERMISSIONS, Permission } from '../../core/permissions';
import { PROFILE_LIMITS, PROFILE_PICTURE_SIZE, PROFILE_PICTURE_TYPES } from '../../core/profile';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { isActive } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { RoleBadge } from '../../shared/badges';
import { JobTitleOptions } from '../../shared/job-title-options';
import { squarePicture } from '../../shared/image';
import { Toaster } from '../../shared/toaster';

/**
 * The signed-in user's own page: their picture and details, which they edit themselves (email and
 * role stay with the Managers), their projects and work, what their role lets them do, and the
 * way to change their password.
 */
@Component({
  selector: 'app-profile-page',
  imports: [RouterLink, Avatar, JobTitleOptions, RoleBadge],
  templateUrl: './profile-page.html',
})
export class ProfilePage {
  protected readonly store = inject(TaskStore);
  private readonly session = inject(Session);
  private readonly toaster = inject(Toaster);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly limits = PROFILE_LIMITS;
  protected readonly pictureTypes = PROFILE_PICTURE_TYPES.join(',');

  /** The stored account (with the profile fields), not just the session's copy. */
  protected readonly me = computed(() => {
    const id = this.session.currentUser()?.id;
    return id ? this.store.user(id) : undefined;
  });

  protected readonly name = linkedSignal(() => this.me()?.name ?? '');
  protected readonly jobTitle = linkedSignal(() => this.me()?.jobTitle ?? '');
  protected readonly phone = linkedSignal(() => this.me()?.phone ?? '');
  protected readonly bio = linkedSignal(() => this.me()?.bio ?? '');
  protected readonly changed = computed(() => {
    const me = this.me();
    return (
      me !== undefined &&
      (this.name() !== me.name ||
        this.jobTitle() !== (me.jobTitle ?? '') ||
        this.phone() !== (me.phone ?? '') ||
        this.bio() !== (me.bio ?? ''))
    );
  });

  protected readonly saving = signal(false);
  protected readonly pictureBusy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pictureError = signal<string | null>(null);

  protected readonly projects = computed(() => {
    const me = this.me();
    return me ? this.store.projectsOf(me.id) : [];
  });

  /** Counts of the tasks the user sees that they created or have. */
  protected readonly work = computed(() => {
    const id = this.me()?.id;
    const tasks = this.store.tasks();
    return {
      created: tasks.filter((task) => task.createdById === id).length,
      active: tasks.filter((task) => task.assigneeId === id && isActive(task)).length,
      done: tasks.filter((task) => task.assigneeId === id && task.status === 'done').length,
    };
  });

  /** What the user's role lets them open and do (see permissions.ts). */
  protected readonly myPermissions = computed(() =>
    PERMISSIONS.filter((permission) => this.store.can(permission)),
  );

  protected permissionLabel(permission: Permission): string {
    return this.t(`permissions.names.${permission}`);
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.store.updateProfile({
        name: this.name(),
        jobTitle: this.jobTitle() || null,
        phone: this.phone() || null,
        bio: this.bio() || null,
      });
      this.toaster.show(this.t('profile.saved'));
    } catch (error) {
      this.error.set(this.i18n.error(error));
    } finally {
      this.saving.set(false);
    }
  }

  /** Checks the picture's type, shrinks it, then saves it. */
  protected async pickPicture(picker: HTMLInputElement): Promise<void> {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    this.pictureError.set(null);
    if (!PROFILE_PICTURE_TYPES.includes(file.type)) {
      this.pictureError.set(this.t('errors.picture-type'));
      return;
    }
    await this.savePicture(async () =>
      this.store.setProfilePicture(await squarePicture(file, PROFILE_PICTURE_SIZE)),
    );
  }

  protected removePicture(): Promise<void> {
    return this.savePicture(() => this.store.setProfilePicture(null));
  }

  private async savePicture(command: () => Promise<unknown>): Promise<void> {
    this.pictureBusy.set(true);
    this.pictureError.set(null);
    try {
      await command();
    } catch (error) {
      this.pictureError.set(this.i18n.error(error));
    } finally {
      this.pictureBusy.set(false);
    }
  }
}
