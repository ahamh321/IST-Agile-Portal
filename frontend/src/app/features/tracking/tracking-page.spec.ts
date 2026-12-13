import { TestBed } from '@angular/core/testing';
import { I18n } from '../../core/i18n/i18n';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { TrackingPage } from './tracking-page';

describe('TrackingPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [TrackingPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render(userId: string) {
    const store = await signInAndLoad(userId);
    const fixture = TestBed.createComponent(TrackingPage);
    await fixture.whenStable();
    return { store, fixture, root: fixture.nativeElement as HTMLElement };
  }

  /** The task id a row's link points to. */
  function rowTaskId(element: Element): string {
    const href = element.closest('li')?.querySelector('a')?.getAttribute('href') ?? '';
    return href.split('/').pop() ?? '';
  }

  function rowButton(root: HTMLElement, taskId: string, label: string): HTMLButtonElement {
    const button = [...root.querySelectorAll<HTMLButtonElement>('li button')].find(
      (candidate) => rowTaskId(candidate) === taskId && candidate.textContent?.includes(label),
    );
    if (!button) throw new Error(`No "${label}" button for ${taskId}`);
    return button;
  }

  it('shows the Admin what every engineer is on, and each Tech Support member’s requests', async () => {
    const { store, root } = await render('u-islam');
    const [engineersSection, supportSection] = [...root.querySelectorAll('section')];
    const engineerCards = [...engineersSection.querySelectorAll('article')];
    expect(engineerCards).toHaveLength(store.engineers().length);

    for (const engineer of store.engineers()) {
      // By the card's header: a card's notes can name the other people on a shared task.
      const card = engineerCards.find((item) =>
        item.querySelector('header')?.textContent?.includes(engineer.name),
      );
      if (!card) throw new Error(`No card for ${engineer.name}`);
      for (const task of store.tasks().filter((item) => item.assigneeIds.includes(engineer.id))) {
        const shown = ['assigned', 'in-progress', 'on-hold'].includes(task.status);
        expect(card.textContent?.includes(task.id)).toBe(shown);
      }
      // Each engineer with demo work works on one task right now (a new one has none yet).
      const working = store
        .tasks()
        .some((task) => task.assigneeIds.includes(engineer.id) && task.status === 'in-progress');
      if (working) expect(card.querySelector('header')?.textContent).toContain('Timer running');
    }

    const supportCards = [...supportSection.querySelectorAll('article')];
    expect(supportCards.map((card) => card.querySelector('header')?.textContent)).toEqual([
      expect.stringContaining('Blal Eid'),
      expect.stringContaining('Ahmed Nasser'),
    ]);
  });

  it('lets the Admin put an engineer’s task on hold and start another one', async () => {
    const { store, fixture, root } = await render('u-islam');
    const current = store
      .tasks()
      .find((task) => task.assigneeIds.includes('u-marawan') && task.status === 'in-progress');
    const next = store
      .tasks()
      .find((task) => task.assigneeIds.includes('u-marawan') && task.status === 'on-hold');
    if (!current || !next) throw new Error('Marawan needs a task in progress and one on hold');

    // Starting the one on hold puts the current one on hold: one task at a time.
    expect(root.textContent).toContain(`Starting it puts ${current.id} on hold for Marawan Ali.`);
    rowButton(root, next.id, 'Resume').click();
    await vi.waitFor(() => expect(store.task(next.id)?.status).toBe('in-progress'));
    await fixture.whenStable();
    expect(store.task(current.id)?.status).toBe('on-hold');
  });

  it('lets the Admin decide on an engineer’s request', async () => {
    const { store, root } = await render('u-islam');
    const asked = store.tasks().find((task) => task.request?.type === 'hold');
    if (!asked) throw new Error('No open hold request in the demo data');
    expect(rowButton(root, asked.id, 'Approve hold')).toBeTruthy();
    expect(root.textContent).toContain('Hold requested');

    rowButton(root, asked.id, 'Approve hold').click();
    await vi.waitFor(() => expect(store.task(asked.id)?.status).toBe('on-hold'));
    expect(store.task(asked.id)?.request).toBeNull();
  });

  it('lets an engineer ask to stop work, but not stop it themselves', async () => {
    const { store, fixture, root } = await render('u-marawan');
    expect(root.querySelectorAll('article')).toHaveLength(1);
    expect(root.textContent).not.toContain('Karim Ehab');
    const current = store
      .tasks()
      .find((task) => task.status === 'in-progress' && task.assigneeIds.includes('u-marawan'));
    if (!current) throw new Error('No task in progress for Marawan');
    expect(root.textContent).not.toContain('Put on hold');

    rowButton(root, current.id, 'Ask to put on hold').click();
    await fixture.whenStable();
    const reason = root.querySelector<HTMLTextAreaElement>('#request-hold-reason');
    if (!reason) throw new Error('No reason field');
    reason.value = 'Waiting for the client to send the data.';
    reason.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    reason.form?.requestSubmit();

    await vi.waitFor(() => expect(store.task(current.id)?.request?.type).toBe('hold'));
    await fixture.whenStable();
    expect(store.task(current.id)?.status).toBe('in-progress'); // until an Admin approves
    expect(findButton(root, 'Withdraw request')).toBeTruthy();
  });

  it('works in Arabic', async () => {
    TestBed.inject(I18n).setLang('ar');
    const { root } = await render('u-islam');
    expect(root.querySelector('h1')?.textContent).toContain('المتابعة');
    expect(root.textContent).toContain('المؤقت قيد التشغيل');
    expect(root.textContent).toContain('متوقفة مؤقتًا');
  });
});
