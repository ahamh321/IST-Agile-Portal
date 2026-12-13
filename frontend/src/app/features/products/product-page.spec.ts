import { TestBed } from '@angular/core/testing';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { TaskPeek } from '../tasks/task-peek';
import { ProductPage } from './product-page';

describe('ProductPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [ProductPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render(id: string) {
    const fixture = TestBed.createComponent(ProductPage);
    fixture.componentRef.setInput('id', id);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('lists the projects that use it with their main client, each opening the project', async () => {
    const store = await signInAndLoad('u-islam');
    const root = await render('pr-fleet');

    expect(root.querySelector('h1')?.textContent).toContain('Fleet');
    const projects = store
      .projects()
      .filter((project) => store.projectSystems(project).some((item) => item.id === 'pr-fleet'));
    expect(projects.map((project) => project.name)).toContain('FleetEagleTrans');
    const rows = [...root.querySelectorAll<HTMLElement>('li.peek-card')];
    expect(rows).toHaveLength(projects.length);
    const eagle = rows.find((row) => row.textContent?.includes('FleetEagleTrans'));
    expect(eagle?.textContent).toContain('Eagle Trans');
    eagle?.click();
    expect(TestBed.inject(TaskPeek).current()).toEqual({
      kind: 'project',
      id: 'p-fleet-eagle-trans',
    });
  });

  it('counts only the open tasks the viewer can see', async () => {
    const store = await signInAndLoad('u-karim');
    const root = await render('pr-fleet');
    const row = [...root.querySelectorAll<HTMLElement>('li.peek-card')].find((item) =>
      item.textContent?.includes('FleetEagleTrans'),
    );
    const open = store
      .tasks()
      .filter(
        (task) =>
          task.projectId === 'p-fleet-eagle-trans' && !['done', 'rejected'].includes(task.status),
      ).length;
    expect(row?.textContent).toMatch(new RegExp(`(^|\\D)${open} open task`));
  });

  it('says so for an unknown product', async () => {
    await signInAndLoad('u-islam');
    const root = await render('pr-nobody');
    expect(root.textContent).toContain('This product was not found.');
  });
});
