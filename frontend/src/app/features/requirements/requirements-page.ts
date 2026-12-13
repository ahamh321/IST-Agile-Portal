import {
  Component,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import {
  IMPORT_LIMITS,
  ParsedRequirementRow,
  buildRequirementsTemplateXlsx,
  extractRequirementsFromRows,
  parseExcelFile,
  recomputeDuplicates,
} from '../../core/export/excel-reader';
import { XLSX_MIME_TYPE } from '../../core/export/xlsx';
import { I18n } from '../../core/i18n/i18n';
import { Requirement, RequirementStatus } from '../../core/models';
import { TaskStore } from '../../core/task-store';
import { PriorityBadge } from '../../shared/badges';
import { Checks, FormCheck } from '../../shared/form-check';
import { Modal } from '../../shared/modal';
import { TEXT_LIMITS } from '../../core/limits';
import { debounced } from '../../shared/debounce';

/** The longest requirement code the API keeps (REQ-001…). */
const REQUIREMENT_CODE_LIMIT = 40;

/** The API's refusals that are about one field of the form, shown under it. */
const REQUIREMENT_FIELDS = {
  'title-required': 'title',
  'requirement-duplicate': 'title',
} as const;

/**
 * Project Requirements & Excel Import screen:
 * - View, search, filter, and manually add/edit/delete project requirements.
 * - Upload `.xlsx` or `.xls` spreadsheets, validate headers/rows, preview & edit extracted
 *   requirements, prevent in-file and existing duplicates, and commit approved rows to the project.
 */
@Component({
  selector: 'app-requirements-page',
  imports: [Modal, PriorityBadge],
  templateUrl: './requirements-page.html',
})
export class RequirementsPage {
  /** Optional query param `?project=...`. */
  readonly project = input<string>();

  protected readonly store = inject(TaskStore);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;

  protected readonly projects = computed(() =>
    [...this.store.projects()].filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name)),
  );

  protected readonly selectedProjectId = linkedSignal(() => {
    const requested = this.project();
    const list = this.projects();
    if (requested && list.some((p) => p.id === requested)) return requested;
    return list[0]?.id ?? '';
  });

  /** Adds, imports, edits and deletes requirements (`requirements.manage`). */
  protected readonly canEdit = computed(() => this.store.can('requirements.manage'));

  protected readonly search = signal('');
  protected readonly searchMaxLength = TEXT_LIMITS.search;
  /** Filters once typing stops, not on every key. */
  protected readonly searchSoon = debounced((value: string) => this.search.set(value));
  protected readonly statusFilter = signal<'' | RequirementStatus>('');
  protected readonly message = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  protected readonly projectRequirements = computed(() => {
    const pid = this.selectedProjectId();
    return pid ? this.store.projectRequirements(pid) : [];
  });

  protected readonly visibleRequirements = computed(() => {
    const q = this.search().trim().toLowerCase();
    const st = this.statusFilter();
    return this.projectRequirements().filter(
      (req) =>
        (st === '' || req.status === st) &&
        (q === '' ||
          req.code.toLowerCase().includes(q) ||
          req.title.toLowerCase().includes(q) ||
          req.module.toLowerCase().includes(q) ||
          req.description.toLowerCase().includes(q)),
    );
  });

  // Add / Edit Requirement Modal
  protected readonly reqModalOpen = signal(false);
  protected readonly editingReq = signal<Requirement | null>(null);
  protected readonly formCode = signal('');
  protected readonly formTitle = signal('');
  protected readonly formDescription = signal('');
  protected readonly formModule = signal('');
  /** A Priority id (master data); new requirements start with the default priority. */
  /** How many of the tasks the user sees implement the requirement. */
  protected linkedTaskCount(requirementId: string): number {
    return this.store.tasks().filter((task) => task.requirementId === requirementId).length;
  }

  protected readonly formPriority = signal(this.store.settings().defaultPriorityId);
  /** Active priorities, plus the one the edited requirement has (it may be archived since). */
  protected readonly priorityOptions = computed(() =>
    this.store
      .priorities()
      .filter((priority) => priority.active || priority.id === this.formPriority()),
  );
  protected readonly formStatus = signal<RequirementStatus>('draft');
  protected readonly savingReq = signal(false);
  protected readonly modalError = signal<string | null>(null);
  protected readonly limits = TEXT_LIMITS;
  /** The longest code the API keeps. */
  protected readonly codeLimit = REQUIREMENT_CODE_LIMIT;
  /** After "Save & add another": which requirement was just added, shown in the emptied form. */
  protected readonly addedNext = signal<string | null>(null);
  private readonly titleBox = viewChild<ElementRef<HTMLInputElement>>('titleBox');
  private readonly checks = new Checks(this.i18n);
  /** Each field's problem, shown in red under it. */
  protected readonly check = new FormCheck(
    computed(() => ({
      code: this.checks.optionalText(this.formCode(), REQUIREMENT_CODE_LIMIT),
      title: this.checks.text(this.formTitle(), TEXT_LIMITS.title),
      description: this.checks.optionalText(this.formDescription(), TEXT_LIMITS.description),
      module: this.checks.optionalText(this.formModule(), TEXT_LIMITS.title),
    })),
  );

  // Excel Preview & Edit Modal
  protected readonly previewOpen = signal(false);
  protected readonly previewSheetName = signal('Sheet1');
  protected readonly previewRows = signal<ParsedRequirementRow[]>([]);
  protected readonly importing = signal(false);
  protected readonly importError = signal<string | null>(null);

  protected readonly previewStats = computed(() => {
    const rows = this.previewRows();
    const duplicates = rows.filter((r) => r.duplicateInFile || r.duplicateExisting).length;
    const valid = rows.filter(
      (r) => r.include && !r.missingTitle && !r.duplicateInFile && !r.duplicateExisting,
    ).length;
    return { total: rows.length, valid, duplicates };
  });

  protected setStatusFilter(value: string): void {
    if (
      value === 'draft' ||
      value === 'approved' ||
      value === 'in-progress' ||
      value === 'completed'
    ) {
      this.statusFilter.set(value);
    } else {
      this.statusFilter.set('');
    }
  }

  protected setFormStatus(value: string): void {
    if (
      value === 'draft' ||
      value === 'approved' ||
      value === 'in-progress' ||
      value === 'completed'
    ) {
      this.formStatus.set(value);
    }
  }

  protected reqStatusLabel(status: RequirementStatus): string {
    return this.t(`requirements.statuses.${status}`);
  }

  protected reqSourceLabel(source: Requirement['source']): string {
    return this.t(`requirements.sources.${source}`);
  }

  protected statusBadgeClass(status: RequirementStatus): string {
    switch (status) {
      case 'completed':
        return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
      case 'approved':
        return 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300';
      case 'in-progress':
        return 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300';
      default:
        return 'bg-slate-100 text-slate-700 dark:bg-night-elevated dark:text-slate-300';
    }
  }

  protected downloadTemplate(): void {
    const bytes = buildRequirementsTemplateXlsx();
    const blob = new Blob([bytes], { type: XLSX_MIME_TYPE });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ist-requirements-template.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  }

  protected async onExcelSelected(inputEl: HTMLInputElement): Promise<void> {
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;

    this.error.set(null);
    this.message.set(null);
    this.importError.set(null);

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
      this.error.set(this.t('requirements.invalidFileType'));
      return;
    }

    try {
      const workbook = await parseExcelFile(file, file.name);
      const extracted = extractRequirementsFromRows(workbook.rows, this.projectRequirements());
      if (extracted.length === 0) {
        this.error.set(this.t('requirements.emptyWorkbook'));
        return;
      }
      this.previewSheetName.set(workbook.sheetName);
      this.previewRows.set(extracted);
      this.previewOpen.set(true);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INVALID_FILE_TYPE') {
        this.error.set(this.t('requirements.invalidFileType'));
      } else if (code === 'EMPTY_WORKBOOK') {
        this.error.set(this.t('requirements.emptyWorkbook'));
      } else if (code === 'FILE_TOO_LARGE') {
        this.error.set(this.t('requirements.fileTooLarge'));
      } else if (code === 'TOO_MANY_ROWS') {
        this.error.set(this.t('requirements.tooManyRows', { max: IMPORT_LIMITS.rows }));
      } else {
        this.error.set(this.t('requirements.parseError'));
      }
    }
  }

  protected updatePreviewField(
    index: number,
    field: 'code' | 'title' | 'description' | 'module' | 'priority',
    value: string,
  ): void {
    const updated = this.previewRows().map((row, idx) =>
      idx === index ? { ...row, [field]: value } : row,
    );
    this.previewRows.set(recomputeDuplicates(updated, this.projectRequirements()));
  }

  protected updatePreviewStatus(index: number, value: string): void {
    const status: RequirementStatus =
      value === 'approved' || value === 'in-progress' || value === 'completed' ? value : 'draft';
    this.previewRows.update((rows) =>
      rows.map((row, idx) => (idx === index ? { ...row, status } : row)),
    );
  }

  protected togglePreviewInclude(index: number, include: boolean): void {
    this.previewRows.update((rows) =>
      rows.map((row, idx) => (idx === index ? { ...row, include } : row)),
    );
  }

  protected removePreviewRow(index: number): void {
    const remaining = this.previewRows().filter((_, idx) => idx !== index);
    this.previewRows.set(recomputeDuplicates(remaining, this.projectRequirements()));
  }

  protected async commitImport(): Promise<void> {
    const pid = this.selectedProjectId();
    if (!pid) return;
    const ready = this.previewRows().filter(
      (r) => r.include && !r.missingTitle && !r.duplicateInFile && !r.duplicateExisting,
    );
    if (ready.length === 0) return;

    this.importing.set(true);
    this.importError.set(null);
    try {
      const created = await this.store.importRequirements(
        pid,
        ready.map((r) => ({
          code: r.code,
          title: r.title,
          description: r.description,
          module: r.module,
          priority: r.priority,
          status: r.status,
        })),
      );
      this.previewOpen.set(false);
      this.previewRows.set([]);
      this.message.set(this.t('requirements.importedSuccess', { count: created.length }));
    } catch (err) {
      this.importError.set(this.i18n.error(err));
    } finally {
      this.importing.set(false);
    }
  }

  protected startAddRequirement(): void {
    this.editingReq.set(null);
    this.formCode.set('');
    this.formTitle.set('');
    this.formDescription.set('');
    this.formModule.set('');
    this.formPriority.set(this.store.settings().defaultPriorityId);
    this.formStatus.set('draft');
    this.modalError.set(null);
    this.addedNext.set(null);
    this.check.reset();
    this.reqModalOpen.set(true);
  }

  protected startEditRequirement(req: Requirement): void {
    this.editingReq.set(req);
    this.formCode.set(req.code);
    this.formTitle.set(req.title);
    this.formDescription.set(req.description);
    this.formModule.set(req.module);
    this.formPriority.set(req.priority);
    this.formStatus.set(req.status);
    this.modalError.set(null);
    this.addedNext.set(null);
    this.check.reset();
    this.reqModalOpen.set(true);
  }

  /**
   * Saves the requirement. `addAnother` (only while adding) keeps the form open, emptied for the
   * next one of the same project, keeping the priority and status chosen.
   */
  protected async saveRequirement(addAnother = false): Promise<void> {
    const pid = this.selectedProjectId();
    if (!pid) return;
    this.addedNext.set(null);
    if (!this.check.submit()) return;
    this.savingReq.set(true);
    this.modalError.set(null);
    const input = {
      projectId: pid,
      code: this.formCode(),
      title: this.formTitle(),
      description: this.formDescription(),
      module: this.formModule(),
      priority: this.formPriority(),
      status: this.formStatus(),
    };
    try {
      const existing = this.editingReq();
      if (existing) {
        await this.store.updateRequirement(existing.id, input);
      } else {
        const created = await this.store.createRequirement(input);
        if (addAnother) {
          this.startNextRequirement(created.title);
          return;
        }
      }
      this.reqModalOpen.set(false);
    } catch (err) {
      const message = this.i18n.error(err);
      this.modalError.set(this.check.refuseFrom(err, REQUIREMENT_FIELDS, message) ? null : message);
    } finally {
      this.savingReq.set(false);
    }
  }

  /** Empties the form for the next requirement and puts the cursor in its title. */
  private startNextRequirement(addedTitle: string): void {
    this.formCode.set('');
    this.formTitle.set('');
    this.formDescription.set('');
    this.formModule.set('');
    this.check.reset();
    this.addedNext.set(this.t('validation.addedNext', { name: addedTitle }));
    setTimeout(() => this.titleBox()?.nativeElement.focus());
  }

  protected async deleteRequirement(reqId: string): Promise<void> {
    this.error.set(null);
    try {
      await this.store.deleteRequirement(reqId);
    } catch (err) {
      this.error.set(this.i18n.error(err));
    }
  }
}
