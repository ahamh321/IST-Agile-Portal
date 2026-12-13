import { Component, computed, inject, signal } from '@angular/core';
import { SopStepInput } from '../../core/data/portal-api';
import { I18n } from '../../core/i18n/i18n';
import { Sop, SopStatus } from '../../core/models';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { Modal } from '../../shared/modal';
import { TEXT_LIMITS } from '../../core/limits';
import { debounced } from '../../shared/debounce';
import { Checks, FormCheck } from '../../shared/form-check';

/** The API's refusals about one field of the SOP form, shown under it. */
const SOP_FIELDS = {
  'title-required': 'title',
  'sop-steps-required': 'steps',
} as const;

/** The same for the rejection's reason. */
const REJECT_FIELDS = { 'reason-required': 'reason' } as const;

interface EditableStep extends SopStepInput {
  key: number;
}

/**
 * Dynamic SOP & Approvals Management screen:
 * - Authorized roles create and edit SOPs dynamically (not hardcoded).
 * - Add, edit, reorder, and delete individual steps/lines, each with its own note/comment.
 * - Tracks and displays the latest version (`v1`, `v2`, ...) and revision history.
 * - Preserves approval workflow: Submit -> Manager/Admin Approve or Reject with reason.
 */
@Component({
  selector: 'app-sops-page',
  imports: [Modal],
  templateUrl: './sops-page.html',
})
export class SopsPage {
  private readonly session = inject(Session);
  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  private nextStepKey = 1;

  protected readonly currentUser = this.session.currentUser;
  /** Approves SOPs and edits any of them (`sops.approve`). */
  protected readonly isManager = computed(() => this.store.can('sops.approve'));
  /** Writes SOPs (`sops.write`). */
  protected readonly canCreate = computed(() => this.store.can('sops.write'));

  // Filters
  protected readonly search = signal('');
  protected readonly searchMaxLength = TEXT_LIMITS.search;
  /** Filters once typing stops, not on every key. */
  protected readonly searchSoon = debounced((value: string) => this.search.set(value));
  protected readonly statusFilter = signal<'' | SopStatus>('');
  protected readonly projectFilter = signal('');

  // UI state
  protected readonly expandedRevisions = signal<ReadonlySet<string>>(new Set());
  protected readonly message = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  // Create / Edit Modal state
  protected readonly editorOpen = signal(false);
  protected readonly editingSop = signal<Sop | null>(null);
  protected readonly title = signal('');
  protected readonly description = signal('');
  protected readonly projectId = signal('');
  protected readonly revisionSummary = signal('');
  protected readonly steps = signal<EditableStep[]>([]);
  protected readonly saving = signal(false);
  protected readonly modalError = signal<string | null>(null);

  // Reject Modal state
  protected readonly rejectOpen = signal(false);
  protected readonly rejectingSop = signal<Sop | null>(null);
  protected readonly rejectReason = signal('');
  protected readonly rejecting = signal(false);

  protected readonly limits = TEXT_LIMITS;
  private readonly checks = new Checks(this.i18n);
  /**
   * The SOP form's problems, shown in red under each field. The title and at least one step with
   * a title are required (steps left without a title are dropped when saving).
   */
  protected readonly check = new FormCheck(
    computed(() => ({
      title: this.checks.text(this.title(), TEXT_LIMITS.title),
      description: this.checks.optionalText(this.description(), TEXT_LIMITS.description),
      steps: this.steps().some((step) => step.title.trim())
        ? null
        : this.t('errors.sop-steps-required'),
    })),
  );
  /** The rejection needs a reason. */
  protected readonly rejectCheck = new FormCheck(
    computed(() => ({ reason: this.checks.text(this.rejectReason(), TEXT_LIMITS.note) })),
  );

  protected readonly projects = computed(() =>
    [...this.store.projects()].filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name)),
  );

  protected readonly visibleSops = computed(() => {
    const q = this.search().trim().toLowerCase();
    const status = this.statusFilter();
    const project = this.projectFilter();
    return this.store
      .sops()
      .filter(
        (sop) =>
          (status === '' || sop.status === status) &&
          (project === '' || sop.projectId === project) &&
          (q === '' ||
            sop.title.toLowerCase().includes(q) ||
            sop.description.toLowerCase().includes(q) ||
            sop.steps.some(
              (s) => s.title.toLowerCase().includes(q) || s.note.toLowerCase().includes(q),
            )),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });

  protected canEditSop(sop: Sop): boolean {
    const user = this.currentUser();
    if (!user) return false;
    if (this.isManager()) return true;
    return (
      this.canCreate() &&
      sop.createdById === user.id &&
      (sop.status === 'draft' || sop.status === 'rejected')
    );
  }

  protected canSubmitSop(sop: Sop): boolean {
    const user = this.currentUser();
    if (!user) return false;
    if (sop.status !== 'draft' && sop.status !== 'rejected') return false;
    return this.isManager() || (this.canCreate() && sop.createdById === user.id);
  }

  protected canDeleteSop(sop: Sop): boolean {
    const user = this.currentUser();
    if (!user) return false;
    if (this.isManager()) return true;
    return this.canCreate() && sop.createdById === user.id && sop.status === 'draft';
  }

  protected sopStatusLabel(status: SopStatus): string {
    return this.t(`sops.statuses.${status}`);
  }

  protected statusBadgeClass(status: SopStatus): string {
    switch (status) {
      case 'approved':
        return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
      case 'pending-approval':
        return 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300';
      case 'rejected':
        return 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300';
      default:
        return 'bg-slate-100 text-slate-700 dark:bg-night-elevated dark:text-slate-300';
    }
  }

  protected setStatusFilter(value: string): void {
    if (
      value === 'draft' ||
      value === 'pending-approval' ||
      value === 'approved' ||
      value === 'rejected'
    ) {
      this.statusFilter.set(value);
    } else {
      this.statusFilter.set('');
    }
  }

  protected completedStepsCount(sop: Sop): number {
    return sop.steps.filter((step) => step.completed).length;
  }

  protected toggleRevisions(sopId: string): void {
    const next = new Set(this.expandedRevisions());
    if (next.has(sopId)) next.delete(sopId);
    else next.add(sopId);
    this.expandedRevisions.set(next);
  }

  protected startNewSop(): void {
    this.editingSop.set(null);
    this.title.set('');
    this.description.set('');
    this.projectId.set('');
    this.revisionSummary.set('');
    this.steps.set([this.blankStep()]);
    this.modalError.set(null);
    this.check.reset();
    this.editorOpen.set(true);
  }

  protected startEditSop(sop: Sop): void {
    this.editingSop.set(sop);
    this.title.set(sop.title);
    this.description.set(sop.description);
    this.projectId.set(sop.projectId ?? '');
    this.revisionSummary.set('');
    this.steps.set(
      sop.steps.map((step) => ({
        key: this.nextStepKey++,
        id: step.id,
        title: step.title,
        description: step.description,
        note: step.note,
        completed: step.completed,
      })),
    );
    this.modalError.set(null);
    this.check.reset();
    this.editorOpen.set(true);
  }

  protected addStep(): void {
    this.steps.update((list) => [...list, this.blankStep()]);
  }

  protected removeStep(key: number): void {
    this.steps.update((list) => list.filter((item) => item.key !== key));
  }

  protected moveStep(index: number, delta: -1 | 1): void {
    this.steps.update((list) => {
      const target = index + delta;
      if (target < 0 || target >= list.length) return list;
      const copy = [...list];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  }

  protected updateStepField(
    key: number,
    field: 'title' | 'description' | 'note',
    value: string,
  ): void {
    this.steps.update((list) =>
      list.map((step) => (step.key === key ? { ...step, [field]: value } : step)),
    );
  }

  protected updateStepCompleted(key: number, completed: boolean): void {
    this.steps.update((list) =>
      list.map((step) => (step.key === key ? { ...step, completed } : step)),
    );
  }

  /** Inline note update directly from an SOP card (persists & bumps version). */
  protected async saveInlineStepNote(sop: Sop, stepId: string, note: string): Promise<void> {
    this.error.set(null);
    try {
      await this.store.updateSop(sop.id, {
        title: sop.title,
        description: sop.description,
        projectId: sop.projectId,
        steps: sop.steps.map((s) => (s.id === stepId ? { ...s, note } : s)),
        revisionSummary: 'Updated step note',
      });
      this.message.set(this.t('sops.lineNoteSaved'));
    } catch (err) {
      this.error.set(this.i18n.error(err));
    }
  }

  protected async toggleInlineStepDone(
    sop: Sop,
    stepId: string,
    completed: boolean,
  ): Promise<void> {
    this.error.set(null);
    try {
      await this.store.updateSop(sop.id, {
        title: sop.title,
        description: sop.description,
        projectId: sop.projectId,
        steps: sop.steps.map((s) => (s.id === stepId ? { ...s, completed } : s)),
        revisionSummary: completed ? 'Completed SOP step' : 'Reopened SOP step',
      });
    } catch (err) {
      this.error.set(this.i18n.error(err));
    }
  }

  protected async saveSop(targetStatus?: SopStatus): Promise<void> {
    if (!this.check.submit()) return;
    const existing = this.editingSop();
    this.saving.set(true);
    this.modalError.set(null);
    try {
      const payload = {
        title: this.title(),
        description: this.description(),
        projectId: this.projectId() || null,
        steps: this.steps().map(({ id, title, description, note, completed }) => ({
          id,
          title,
          description,
          note,
          completed,
        })),
        status: targetStatus,
        revisionSummary: this.revisionSummary().trim() || undefined,
      };
      if (existing) {
        await this.store.updateSop(existing.id, payload);
      } else {
        await this.store.createSop(payload);
      }
      this.editorOpen.set(false);
    } catch (err) {
      const message = this.i18n.error(err);
      this.modalError.set(this.check.refuseFrom(err, SOP_FIELDS, message) ? null : message);
    } finally {
      this.saving.set(false);
    }
  }

  protected async submitSop(sopId: string): Promise<void> {
    this.error.set(null);
    try {
      await this.store.submitSop(sopId);
    } catch (err) {
      this.error.set(this.i18n.error(err));
    }
  }

  protected async approveSop(sopId: string): Promise<void> {
    this.error.set(null);
    try {
      await this.store.approveSop(sopId);
    } catch (err) {
      this.error.set(this.i18n.error(err));
    }
  }

  protected startRejectSop(sop: Sop): void {
    this.rejectingSop.set(sop);
    this.rejectReason.set('');
    this.modalError.set(null);
    this.rejectCheck.reset();
    this.rejectOpen.set(true);
  }

  protected async confirmReject(): Promise<void> {
    const sop = this.rejectingSop();
    if (!sop) return;
    if (!this.rejectCheck.submit()) return;
    this.rejecting.set(true);
    this.modalError.set(null);
    try {
      await this.store.rejectSop(sop.id, this.rejectReason());
      this.rejectOpen.set(false);
    } catch (err) {
      const message = this.i18n.error(err);
      this.modalError.set(
        this.rejectCheck.refuseFrom(err, REJECT_FIELDS, message) ? null : message,
      );
    } finally {
      this.rejecting.set(false);
    }
  }

  protected async deleteSop(sopId: string): Promise<void> {
    this.error.set(null);
    try {
      await this.store.deleteSop(sopId);
    } catch (err) {
      this.error.set(this.i18n.error(err));
    }
  }

  private blankStep(): EditableStep {
    return {
      key: this.nextStepKey++,
      title: '',
      description: '',
      note: '',
      completed: false,
    };
  }
}
