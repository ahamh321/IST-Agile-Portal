import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { PERMISSIONS, Permission } from '../../core/permissions';
import {
  PHONE,
  PROFILE_LIMITS,
  PROFILE_PICTURE_SIZE,
  PROFILE_PICTURE_TYPES,
} from '../../core/profile';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { isActive } from '../../core/task-workflow';
import { Task } from '../../core/models';
import { Avatar } from '../../shared/avatar';
import { RoleBadge } from '../../shared/badges';
import { Checks, FormCheck } from '../../shared/form-check';
import { JobTitleOptions } from '../../shared/job-title-options';
import { squarePicture } from '../../shared/image';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { Toaster } from '../../shared/toaster';
import { PeekCard } from '../tasks/task-peek';

/** The API's refusals that are about one field of the form, shown under it. */
const PROFILE_FIELDS = {
  'name-required': 'name',
  'job-title-invalid': 'jobTitle',
  'phone-invalid': 'phone',
  'secondary-email-invalid': 'secondaryEmail',
} as const;

/**
 * The signed-in user's own page: their picture and details, which they edit themselves (email and
 * role stay with the Managers), their projects and work, what their role lets them do, and the
 * way to change their password.
 */
@Component({
  selector: 'app-profile-page',
  imports: [RouterLink, Avatar, JobTitleOptions, LocalDatePipe, PeekCard, RoleBadge],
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
  /** A second address to reach them; signing in stays with the main email. */
  protected readonly secondaryEmail = linkedSignal(() => this.me()?.secondaryEmail ?? '');
  protected readonly changed = computed(() => {
    const me = this.me();
    return (
      me !== undefined &&
      (this.name() !== me.name ||
        this.jobTitle() !== (me.jobTitle ?? '') ||
        this.phone() !== (me.phone ?? '') ||
        this.bio() !== (me.bio ?? '') ||
        this.secondaryEmail() !== (me.secondaryEmail ?? ''))
    );
  });

  protected readonly saving = signal(false);
  protected readonly pictureBusy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pictureError = signal<string | null>(null);

  private readonly checks = new Checks(this.i18n);
  /** Each field's problem, shown in red under it. Only the name is required. */
  protected readonly check = new FormCheck(
    computed(() => {
      const phone = this.phone().trim();
      const secondary = this.secondaryEmail().trim();
      const own = this.me()?.email.toLowerCase();
      return {
        secondaryEmail:
          secondary && (this.checks.email(secondary) !== null || secondary.toLowerCase() === own)
            ? this.t('errors.secondary-email-invalid')
            : null,
        name: this.checks.text(this.name(), PROFILE_LIMITS.name),
        jobTitle: this.checks.jobTitle(this.jobTitle()),
        phone: phone && !PHONE.test(phone) ? this.t('errors.phone-invalid') : null,
        bio: this.checks.optionalText(this.bio(), PROFILE_LIMITS.bio),
      };
    }),
  );

  protected readonly projects = computed(() => {
    const me = this.me();
    return me ? this.store.projectsOf(me.id) : [];
  });

  /** Counts of the tasks the user sees that they created or have. */
  protected readonly work = computed(() => {
    const id = this.me()?.id;
    const tasks = this.store.tasks();
    const mine = (task: Task) => id !== undefined && task.assigneeIds.includes(id);
    return {
      created: tasks.filter((task) => task.createdById === id).length,
      active: tasks.filter((task) => mine(task) && isActive(task)).length,
      done: tasks.filter((task) => mine(task) && task.status === 'done').length,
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
    if (!this.check.submit()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.store.updateProfile({
        name: this.name(),
        jobTitle: this.jobTitle() || null,
        phone: this.phone() || null,
        bio: this.bio() || null,
        secondaryEmail: this.secondaryEmail().trim() || null,
      });
      this.toaster.show(this.t('profile.saved'));
      this.check.reset();
    } catch (error) {
      const message = this.i18n.error(error);
      this.error.set(this.check.refuseFrom(error, PROFILE_FIELDS, message) ? null : message);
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
