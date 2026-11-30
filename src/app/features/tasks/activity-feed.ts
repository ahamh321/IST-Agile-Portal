import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TranslationKey } from '../../core/i18n/translations-en';
import { Task, TaskActivity } from '../../core/models';
import { Session } from '../../core/session';
import { TaskStore } from '../../core/task-store';
import { canAnswer } from '../../core/task-workflow';
import { Avatar } from '../../shared/avatar';
import { LocalDatePipe } from '../../shared/local-date-pipe';
import { TimeAgoPipe } from '../../shared/time-ago-pipe';

const FIELD_KEYS: Partial<Record<keyof Task, TranslationKey>> = {
  title: 'activity.fields.title',
  description: 'activity.fields.description',
  type: 'activity.fields.type',
  priority: 'activity.fields.priority',
  projectId: 'activity.fields.projectId',
  dueDate: 'activity.fields.dueDate',
  dueTime: 'activity.fields.dueTime',
  location: 'activity.fields.location',
};

/** Marks where the person's name goes in a sentence, so the name can be shown in bold. */
const ACTOR = '\u0000';

/** Everything that happened to a task, with comments, questions and their answers. */
@Component({
  selector: 'app-activity-feed',
  imports: [RouterLink, Avatar, LocalDatePipe, TimeAgoPipe],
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

  protected readonly comment = signal('');
  protected readonly answeringId = signal<string | null>(null);
  protected readonly answerText = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected answerTo(question: TaskActivity): TaskActivity | undefined {
    return this.answers().get(question.id);
  }

  /**
   * The entry as a sentence in the current language, split around the person's name. Arabic
   * uses passive forms («تم … بواسطة {actor}»), so the name isn't always at the start.
   */
  protected sentence(entry: TaskActivity): { before: string; after: string } {
    const text = this.t(this.sentenceKey(entry), {
      actor: ACTOR,
      assignee: this.store.userName(entry.assigneeId),
      fields: this.fieldList(entry.changedFields),
      task: entry.relatedTaskId ?? '',
    });
    const [before = '', after = ''] = text.split(ACTOR);
    return { before, after };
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
    const sent = await this.save(() => this.store.comment(this.task().id, this.comment()));
    if (sent) this.comment.set('');
  }

  private sentenceKey(entry: TaskActivity): TranslationKey {
    switch (entry.type) {
      case 'approved':
        return entry.changedFields ? 'activity.approvedWithChanges' : 'activity.approved';
      case 'confirmed':
        // Confirmed while the engineer was busy with another task: it waits on hold.
        return entry.relatedTaskId ? 'activity.confirmedWaiting' : 'activity.confirmed';
      case 'paused':
        // On hold because an Admin started the engineer on another task.
        return entry.relatedTaskId ? 'activity.pausedFor' : 'activity.paused';
      default:
        return `activity.${entry.type}`;
    }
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
