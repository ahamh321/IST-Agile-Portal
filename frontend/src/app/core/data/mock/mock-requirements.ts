import { TEXT_LIMITS } from '../../limits';
import { Requirement, User } from '../../models';
import {
  PortalApiError,
  RequirementApi,
  RequirementImportItem,
  RequirementInput,
} from '../portal-api';
import { MockDatabase, clone } from './mock-database';
import { requireText } from './validation';

/** A requirement code: REQ-001, REQ-002… */
function requirementCode(sequence: number): string {
  return `REQ-${String(sequence).padStart(3, '0')}`;
}

/**
 * Project requirements, typed in or imported from Excel. Titles and codes are unique within a
 * project (ignoring case); a requirement without a code gets the next free REQ-nnn.
 */
export class MockRequirements implements RequirementApi {
  constructor(private readonly db: MockDatabase) {}

  async createRequirement(input: RequirementInput): Promise<Requirement> {
    await this.db.delay();
    const actor = this.requireWriter();
    const project = this.db.requireProjectId(input.projectId);
    const title = requireText(input.title, 'title-required', TEXT_LIMITS.title);
    const code = input.code.trim() || this.nextCode(project);
    this.assertNoDuplicate(project, title, code, null);
    const now = new Date().toISOString();
    const requirement: Requirement = {
      id: this.db.newId('req'),
      projectId: project,
      code,
      title,
      description: input.description.trim(),
      module: input.module.trim(),
      priority: this.priorityId(input.priority),
      status: input.status,
      source: 'manual',
      createdById: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    this.db.data.requirements.unshift(requirement);
    return this.db.saved(requirement);
  }

  async importRequirements(
    projectId: string,
    items: readonly RequirementImportItem[],
  ): Promise<Requirement[]> {
    await this.db.delay();
    const actor = this.requireWriter();
    const project = this.db.requireProjectId(projectId);
    const now = new Date().toISOString();
    const created: Requirement[] = [];
    const existing = this.db.data.requirements.filter((item) => item.projectId === project);
    const seenTitles = new Set(existing.map((item) => item.title.trim().toLowerCase()));
    const seenCodes = new Set(
      existing
        .filter((item) => item.code.trim() !== '')
        .map((item) => item.code.trim().toLowerCase()),
    );

    let seq = existing.length + 1;
    for (const item of items) {
      const title = requireText(item.title, 'title-required', TEXT_LIMITS.title);
      const titleKey = title.toLowerCase();
      let code = item.code.trim();
      if (!code) {
        code = requirementCode(seq++);
        while (seenCodes.has(code.toLowerCase())) {
          code = requirementCode(seq++);
        }
      }
      const codeKey = code.toLowerCase();
      if (seenTitles.has(titleKey) || seenCodes.has(codeKey)) {
        throw new PortalApiError('requirement-duplicate');
      }
      seenTitles.add(titleKey);
      seenCodes.add(codeKey);
      created.push({
        id: this.db.newId('req'),
        projectId: project,
        code,
        title,
        description: item.description.trim(),
        module: item.module.trim(),
        priority: this.priorityId(item.priority),
        status: item.status,
        source: 'excel',
        createdById: actor.id,
        createdAt: now,
        updatedAt: now,
      });
    }
    this.db.data.requirements.unshift(...created);
    this.db.persist();
    return clone(created);
  }

  async updateRequirement(requirementId: string, input: RequirementInput): Promise<Requirement> {
    await this.db.delay();
    this.requireWriter();
    const req = this.db.data.requirements.find((item) => item.id === requirementId);
    if (!req || !this.db.sees('requirementIds', req.id)) {
      throw new PortalApiError('requirement-not-found');
    }
    const project = this.db.requireProjectId(input.projectId);
    const title = requireText(input.title, 'title-required', TEXT_LIMITS.title);
    const code = input.code.trim() || req.code;
    this.assertNoDuplicate(project, title, code, req.id);
    Object.assign(req, {
      projectId: project,
      code,
      title,
      description: input.description.trim(),
      module: input.module.trim(),
      priority: this.priorityId(input.priority),
      status: input.status,
      updatedAt: new Date().toISOString(),
    });
    return this.db.saved(req);
  }

  async deleteRequirement(requirementId: string): Promise<void> {
    await this.db.delay();
    this.requireWriter();
    const requirements = this.db.data.requirements;
    const exists = requirements.some((item) => item.id === requirementId);
    if (!exists || !this.db.sees('requirementIds', requirementId)) {
      throw new PortalApiError('requirement-not-found');
    }
    this.db.data.requirements = requirements.filter((item) => item.id !== requirementId);
    this.db.persist();
  }

  // Helpers

  /**
   * A Priority id from master data. Typed in, it's already an id; imported from Excel, it may be a
   * priority's name in either language. Empty or unknown, it's the default priority (Settings).
   */
  private priorityId(value: string): string {
    const wanted = value.trim().toLowerCase();
    const match = this.db.data.priorities.find(
      (priority) =>
        priority.id === value ||
        priority.name.toLowerCase() === wanted ||
        (priority.nameAr.trim() !== '' && priority.nameAr.trim().toLowerCase() === wanted),
    );
    return match?.id ?? this.db.data.settings.defaultPriorityId;
  }

  /** The acting user, who must be allowed to write requirements. */
  private requireWriter(): User {
    return this.db.requirePermission('requirements.manage', 'not-allowed');
  }

  /** The first free REQ-nnn code of the project, counting on from its number of requirements. */
  private nextCode(projectId: string): string {
    const inProject = this.db.data.requirements.filter((item) => item.projectId === projectId);
    let step = inProject.length + 1;
    let candidate = requirementCode(step);
    while (inProject.some((item) => item.code.toLowerCase() === candidate.toLowerCase())) {
      step += 1;
      candidate = requirementCode(step);
    }
    return candidate;
  }

  private assertNoDuplicate(
    projectId: string,
    title: string,
    code: string,
    ownId: string | null,
  ): void {
    const tKey = title.trim().toLowerCase();
    const cKey = code.trim().toLowerCase();
    const dup = this.db.data.requirements.some(
      (item) =>
        item.id !== ownId &&
        item.projectId === projectId &&
        (item.title.trim().toLowerCase() === tKey ||
          (cKey !== '' && item.code.trim().toLowerCase() === cKey)),
    );
    if (dup) throw new PortalApiError('requirement-duplicate');
  }
}
