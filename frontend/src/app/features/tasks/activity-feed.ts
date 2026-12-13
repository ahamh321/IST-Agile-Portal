import { Component, computed, inject, input, signal } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { TranslationKey } from '../../core/i18n/translations-en';
import { TEXT_LIMITS } from '../../core/limits';
import { Task, TaskActivity, TaskLinkType } from '../../core/models';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { canAnswer, canDeleteEntry, canEditEntry, canSee } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { Checks, FormCheck } from '../../shared/form-check';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { MarkdownPipe } from '../../shared/markdown';
import { TimeAgoPipe } from '../../shared/time-ago-pipe';
import { CommentComposer, mentionedIn } from './comment-composer';
import { TaskLink } from './task-peek';

const FIELD_KEYS: Partial<Record<keyof Task, TranslationKey>> = {
  title: 'activity.fields.title',
  description: 'activity.fields.description',
  type: 'activity.fields.type',
  priority: 'activity.fields.priority',
  projectId: 'activity.fields.projectId',
  dueDate: 'activity.fields.dueDate',
  dueTime: 'activity.fields.dueTime',
  location: 'activity.fields.location',
  tags: 'activity.fields.tags',
  requirementId: 'activity.fields.requirementId',
  recurrence: 'activity.fields.recurrence',
  startDate: 'activity.fields.startDate',
  phase: 'activity.fields.phase',
  sprintId: 'activity.fields.sprintId',
  storyPoints: 'activity.fields.storyPoints',
  status: 'activity.fields.status',
};

const LINK_TYPES: readonly TaskLinkType[] = ['blocks', 'relates', 'duplicates'];

/** Marks where the person's name goes in a sentence, so the name can be shown in bold. */
const ACTOR = '\u0000';

/**
 * Everything that happened to a task, with comments, questions and their answers. Comments are
 * formatted (see renderMarkdown), can mention people (@name), and their author can edit or delete
 * them; an unanswered question can be edited by whoever asked it.
 */
@Component({
  selector: 'app-activity-feed',
  imports: [TaskLink, Avatar, CommentComposer, LocalDatePipe, MarkdownPipe, TimeAgoPipe],
  templateUrl: './activity-feed.html',
})
export class ActivityFeed {
  readonly task = input.required<Task>();
  readonly activity = input.required<readonly TaskActivity[]>();

  protected readonly store = inject(TaskStore);
  private readonly user = inject(Session).currentUser;
  private readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  /** Answers are shown under their question instead of as separate entries. */
  protected readonly entries = computed(() =>
    this.activity().filter((entry) => entry.type !== 'answer'),
  );

  private readonly answers = computed(() => {
    const byQuestion = new Map<string, TaskActivity>();
    for (const entry of this.activity()) {
      if (entry.type === 'answer' && entry.questionId) byQuestion.set(entry.questionId, entry);
    }
    return byQuestion;
  });

  protected readonly canAnswer = computed(() => {
    const user = this.user();
    return user !== null && canAnswer(this.task(), user);
  });

  /** Who a comment can mention: the active people who can see the task, other than oneself. */
  protected readonly mentionCandidates = computed(() => {
    const task = this.task();
    const me = this.user()?.id;
    const project = this.store.project(task.projectId);
    return this.store
      .activeUsers()
      .filter((user) => user.id !== me && canSee(task, user, project))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  protected readonly commentLimit = TEXT_LIMITS.comment;
  protected readonly noteLimit = TEXT_LIMITS.note;
  protected readonly editingId = signal<string | null>(null);
  protected readonly editText = signal('');
  protected readonly comment = signal('');
  protected readonly answeringId = signal<string | null>(null);
  protected readonly answerText = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  private readonly checks = new Checks(this.i18n);
  /** The new comment: required, and no longer than the limit. */
  protected readonly check = new FormCheck(
    computed(() => ({ comment: this.checks.text(this.comment(), TEXT_LIMITS.comment) })),
  );

  protected answerTo(question: TaskActivity): TaskActivity | undefined {
    return this.answers().get(question.id);
  }

  /**
   * The entry as a sentence in the current language, split around the person's name. Arabic
   * uses passive forms («تم … بواسطة {actor}»), so the name isn't always at the start.
   */
  protected sentence(entry: TaskActivity): { before: string; after: string } {
    const linkType = LINK_TYPES.find((type) => type === entry.text);
    const text = this.t(this.sentenceKey(entry), {
      actor: ACTOR,
      assignee: this.names(entry.assigneeIds),
      removed: this.names(entry.previousAssigneeIds),
      fields: this.fieldList(entry.changedFields),
      task: entry.relatedTaskId ?? '',
      time: this.i18n.duration(entry.minutes ?? 0),
      file: entry.text ?? '',
      link: linkType ? this.t(`activity.linkTypes.${linkType}`) : '',
    });
    const [before = '', after = ''] = text.split(ACTOR);
    return { before, after };
  }

  protected canEdit(entry: TaskActivity): boolean {
    const user = this.user();
    return user !== null && canEditEntry(entry, user, this.activity());
  }

  protected canDelete(entry: TaskActivity): boolean {
    const user = this.user();
    return user !== null && canDeleteEntry(entry, user);
  }

  /** The names a comment mentions, to highlight them. */
  protected mentionNames(entry: TaskActivity): string[] {
    return (entry.mentionIds ?? []).map((id) => this.store.userName(id));
  }

  protected startEdit(entry: TaskActivity): void {
    this.error.set(null);
    this.editText.set(entry.text ?? '');
    this.editingId.set(entry.id);
  }

  protected async saveEdit(entry: TaskActivity): Promise<void> {
    const text = this.editText();
    const mentions = mentionedIn(text, this.mentionCandidates()).map((user) => user.id);
    const saved = await this.save(() =>
      this.store.editEntry(
        this.task().id,
        entry.id,
        text,
        entry.type === 'comment' ? mentions : [],
      ),
    );
    if (saved) this.editingId.set(null);
  }

  protected async deleteEntry(entry: TaskActivity): Promise<void> {
    if (!window.confirm(this.t('activity.confirmDelete'))) return;
    await this.save(() => this.store.deleteEntry(this.task().id, entry.id));
  }

  protected startAnswer(question: TaskActivity): void {
    this.error.set(null);
    this.answerText.set('');
    this.answeringId.set(question.id);
  }

  protected async sendAnswer(question: TaskActivity): Promise<void> {
    const sent = await this.save(() =>
      this.store.answer(this.task().id, question.id, this.answerText()),
    );
    if (sent) this.answeringId.set(null);
  }

  protected async addComment(): Promise<void> {
    if (!this.check.submit()) return;
    const text = this.comment();
    const mentions = mentionedIn(text, this.mentionCandidates()).map((user) => user.id);
    const sent = await this.save(() =>
      this.store.commentWithMentions(this.task().id, text, mentions),
    );
    if (sent) {
      this.comment.set('');
      this.check.reset();
    }
  }

  private sentenceKey(entry: TaskActivity): TranslationKey {
    switch (entry.type) {
      case 'created':
        // The next occurrence of a recurring task points at the one it follows.
        return entry.relatedTaskId ? 'activity.createdRecurring' : 'activity.created';
      case 'approved':
        return entry.changedFields ? 'activity.approvedWithChanges' : 'activity.approved';
      case 'confirmed':
        // Confirmed while someone on it was busy with another task: it waits on hold. On a shared
        // task, only the first confirmation starts it; the others are recorded.
        if (entry.relatedTaskId) return 'activity.confirmedWaiting';
        return this.startedEarlier(entry) ? 'activity.confirmedJoined' : 'activity.confirmed';
      case 'assignees-changed':
        if (entry.previousAssigneeIds.length === 0) return 'activity.assigneesAdded';
        return entry.assigneeIds.length === 0
          ? 'activity.assigneesRemoved'
          : 'activity.assigneesChanged';
      case 'paused':
        // On hold because an Admin started the engineer on another task.
        return entry.relatedTaskId ? 'activity.pausedFor' : 'activity.paused';
      default:
        return `activity.${entry.type}`;
    }
  }

  /** Names, as a list in the current language ("Karim and Marawan"). */
  private names(ids: readonly string[]): string {
    return this.i18n.list(ids.map((id) => this.store.userName(id)));
  }

  /**
   * Whether someone confirmed this task before `entry` since it was last given out (approved or
   * reassigned): then `entry` joined work already started.
   */
  private startedEarlier(entry: TaskActivity): boolean {
    const activity = this.activity();
    const index = activity.findIndex((item) => item.id === entry.id);
    for (let i = index - 1; i >= 0; i--) {
      const type = activity[i].type;
      if (type === 'confirmed') return true;
      if (type === 'approved' || type === 'reassigned') return false;
    }
    return false;
  }

  private fieldList(fields: readonly (keyof Task)[] | null): string {
    const labels = (fields ?? []).map((field) => {
      const key = FIELD_KEYS[field];
      return key ? this.t(key) : field;
    });
    return this.i18n.list(labels);
  }

  private async save(command: () => Promise<unknown>): Promise<boolean> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await command();
      return true;
    } catch (error) {
      this.error.set(this.i18n.error(error));
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
