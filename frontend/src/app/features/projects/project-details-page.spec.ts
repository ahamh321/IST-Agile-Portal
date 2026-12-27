import { TestBed } from '@angular/core/testing';
import { I18n } from '../../core/i18n/i18n';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { TaskPeek } from '../tasks/task-peek';
import { ProjectDetailsPage } from './project-details-page';

describe('ProjectDetailsPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [ProjectDetailsPage],
      providers: provideDemoData(),
    });
    await loadFreshDemoData();
  });

  async function render(id: string) {
    const fixture = TestBed.createComponent(ProjectDetailsPage);
    fixture.componentRef.setInput('id', id);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('lists a main project’s subprojects, and links a subproject to its main project', async () => {
    const store = await signInAndLoad('u-islam');
    const sub = store.projects().find((project) => project.parentId !== null);
    if (!sub?.parentId) throw new Error('No subproject in the demo data');
    const main = store.project(sub.parentId);
    if (!main) throw new Error('No main project');

    const { root } = await render(main.id);
    expect(root.textContent).toContain('Subprojects');
    // The subproject's row opens it in the popup.
    const row = [...root.querySelectorAll<HTMLElement>('li.peek-card')].find((item) =>
      item.textContent?.includes(sub.name),
    );
    row?.click();
    expect(TestBed.inject(TaskPeek).current()).toEqual({ kind: 'project', id: sub.id });

    const { root: subRoot } = await render(sub.id);
    expect(subRoot.textContent).toContain(`Subproject of ${main.name}`);
  });

  it('shows the description, the dates and when each member joined the project', async () => {
    const store = await signInAndLoad('u-islam');
    const project = store
      .projects()
      .find((item) => item.description && Object.keys(item.memberJoinedOn).length > 0);
    if (!project) throw new Error('No project with details in the demo data');
    const [memberId, day] = Object.entries(project.memberJoinedOn)[0];
    const member = store.user(memberId);

    const { root } = await render(project.id);
    const text = root.textContent ?? '';
    expect(text).toContain(project.description);
    const joined = `Joined ${TestBed.inject(I18n).date(day)}`;
    const chip = [...root.querySelectorAll('span')].find(
      (span) =>
        span.textContent?.includes(member?.name ?? '?') && span.textContent.includes(joined),
    );
    expect(chip).toBeTruthy();
  });

  it('requires a description and a start date when editing', async () => {
    const project = (await signInAndLoad('u-islam')).projects()[0];
    const { fixture, root } = await render(project.id);
    const edit = [...root.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Edit project details',
    );
    edit?.click();
    await fixture.whenStable();

    const description = root.querySelector<HTMLTextAreaElement>('#detail-description');
    if (!description) throw new Error('No description box');
    description.value = '';
    description.dispatchEvent(new Event('input'));
    root.querySelector<HTMLFormElement>('app-modal form')?.requestSubmit();
    await fixture.whenStable();

    expect(description.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('label[for="detail-start"]')?.classList.contains('required')).toBe(
      true,
    );
  });

  it('selects every phase and the whole team at once in the edit form', async () => {
    const store = await signInAndLoad('u-islam');
    const project = store.project('p-forwarding-clearance')!;
    const { fixture, root } = await render(project.id);
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Edit project details')
      ?.click();
    await fixture.whenStable();
    const selectAll = (name: string) =>
      root.querySelector<HTMLInputElement>(`input[aria-label="Select all: ${name}"]`)!;

    // It has every phase: the box clears them, then ticks them all again.
    expect(selectAll('Phases').checked).toBe(project.phases.length === store.phases().length);
    if (selectAll('Phases').checked) {
      selectAll('Phases').click();
      await fixture.whenStable();
      expect(selectAll('Phases').checked).toBe(false);
    }
    selectAll('Phases').click();
    await fixture.whenStable();
    expect(selectAll('Phases').checked).toBe(true);
    selectAll('Team').click();
    await fixture.whenStable();
    expect(selectAll('Team').checked).toBe(true);
    root.querySelector<HTMLFormElement>('app-modal form')?.requestSubmit();

    // Anyone active, of any role, can be on a team.
    const everyone = store
      .users()
      .filter((user) => user.active)
      .map((user) => user.id)
      .sort();
    await vi.waitFor(() => {
      const saved = store.project(project.id)!;
      expect(saved.phases).toEqual(store.phases());
      expect([...saved.memberIds].sort()).toEqual(everyone);
    });
  });

  it('links an existing project and creates a new related one from the edit form', async () => {
    const store = await signInAndLoad('u-islam');
    const project = store.project('p-tokyo-marine')!;
    const other = store.project('p-forwarding-nautic')!;
    const { fixture, root } = await render(project.id);
    expect(root.textContent).toContain('No related projects.');
    const openEdit = async () => {
      [...root.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === 'Edit project details')
        ?.click();
      await fixture.whenStable();
    };
    await openEdit();

    // Tick an existing project, then save the form: both projects list each other.
    const box = [...root.querySelectorAll<HTMLLabelElement>('fieldset label')]
      .find((label) => label.textContent?.trim() === other.name)
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!box) throw new Error('No checkbox for the other project');
    box.click();
    await fixture.whenStable();
    root.querySelector<HTMLFormElement>('app-modal form')?.requestSubmit();
    await vi.waitFor(() => expect(store.project(project.id)!.relatedIds).toEqual([other.id]));
    expect(store.project(other.id)!.relatedIds).toContain(project.id);
    await fixture.whenStable();
    const row = [...root.querySelectorAll<HTMLElement>('li.peek-card')].find((item) =>
      item.textContent?.includes(other.name),
    );
    expect(row).toBeTruthy();

    // Create a new related project: only its required fields, then it's linked straight away.
    await openEdit();
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Create a new related project'))
      ?.click();
    await fixture.whenStable();
    const type = (selector: string, value: string) => {
      const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
    };
    type('#new-related-name', 'TokyoMarine-Portal');
    type('#new-related-description', 'The customer portal.');
    type('#new-related-start', '2026-12-01');
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Create and link')
      ?.click();
    await vi.waitFor(() =>
      expect(store.projects().some((item) => item.name === 'TokyoMarine-Portal')).toBe(true),
    );
    const created = store.projects().find((item) => item.name === 'TokyoMarine-Portal')!;
    expect(created.relatedIds).toEqual([project.id]);
    expect(store.project(project.id)!.relatedIds).toContain(created.id);

    // Saving the form afterwards keeps both links.
    await fixture.whenStable();
    root.querySelector<HTMLFormElement>('app-modal form')?.requestSubmit();
    await vi.waitFor(() =>
      expect([...store.project(project.id)!.relatedIds].sort()).toEqual(
        [other.id, created.id].sort(),
      ),
    );
  });
});
