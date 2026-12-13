import { Component, computed, inject, input } from '@angular/core';
import { I18n } from '../core/i18n/i18n';
import { RoleId, TaskStatus } from '../core/models';
import { LABEL_COLORS, STATUS_META, roleColors } from '../core/task-meta';
import { TaskStore } from '../core/task-store';

const PILL =
  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset';

@Component({
  selector: 'app-status-badge',
  template: `
    <span [class]="classes()">
      <span class="size-1.5 rounded-full" [class]="dot()" aria-hidden="true"></span>
      {{ label() }}
    </span>
  `,
})
export class StatusBadge {
  readonly status = input.required<TaskStatus>();
  private readonly i18n = inject(I18n);
  protected readonly label = computed(() => this.i18n.status(this.status()));
  protected readonly dot = computed(() => STATUS_META[this.status()].dot);
  protected readonly classes = computed(() => `${PILL} ${STATUS_META[this.status()].classes}`);
}

/** A priority (master data) by id: its name in the current language and its color. */
@Component({
  selector: 'app-priority-badge',
  template: `<span [class]="classes()">{{ label() }}</span>`,
})
export class PriorityBadge {
  readonly priority = input.required<string>();
  private readonly store = inject(TaskStore);
  protected readonly label = computed(() => this.store.priorityName(this.priority()));
  protected readonly classes = computed(() => {
    const color = this.store.priority(this.priority())?.color ?? 'slate';
    return `${PILL} ${LABEL_COLORS[color].soft}`;
  });
}

/** A task type (master data) by id: its name in the current language and its color. */
@Component({
  selector: 'app-type-badge',
  template: `<span [class]="classes()">{{ label() }}</span>`,
})
export class TypeBadge {
  readonly type = input.required<string>();
  private readonly store = inject(TaskStore);
  protected readonly label = computed(() => this.store.typeName(this.type()));
  protected readonly classes = computed(() => {
    const color = this.store.taskType(this.type())?.color ?? 'slate';
    return `${PILL} ${LABEL_COLORS[color].outline}`;
  });
}

@Component({
  selector: 'app-role-badge',
  template: `<span [class]="classes()">{{ label() }}</span>`,
})
export class RoleBadge {
  /** A role id: its name shows, in the current language. */
  readonly role = input.required<RoleId>();
  private readonly store = inject(TaskStore);
  protected readonly label = computed(() => this.store.roleName(this.role()));
  protected readonly classes = computed(() => `${PILL} ${roleColors(this.role()).classes}`);
}
