import { TestBed } from '@angular/core/testing';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { ClientPage } from './client-page';

describe('ClientPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [ClientPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render(id: string) {
    const fixture = TestBed.createComponent(ClientPage);
    fixture.componentRef.setInput('id', id);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows the contact details and every project, each with its open tasks', async () => {
    const store = await signInAndLoad('u-islam');
    const client = store.clients().find((item) => item.id === 'c-eagle-trans')!;
    const root = await render(client.id);

    expect(root.querySelector('h1')?.textContent).toContain(client.name);
    expect(root.textContent).toContain(client.email);
    expect(root.textContent).toContain(client.contactName);

    const projects = store.projects().filter((project) => project.clientId === client.id);
    expect(projects).toHaveLength(3);
    const rows = [...root.querySelectorAll<HTMLElement>('li.peek-card')];
    expect(rows).toHaveLength(3);
    for (const project of projects) {
      const row = rows.find((item) => item.textContent?.includes(project.name));
      const open = store
        .tasks()
        .filter(
          (task) => task.projectId === project.id && !['done', 'rejected'].includes(task.status),
        ).length;
      expect(row?.textContent).toMatch(new RegExp(`(^|\\D)${open} open task`));
    }
  });

  it('says so for an unknown main client', async () => {
    await signInAndLoad('u-islam');
    const root = await render('c-nobody');
    expect(root.textContent).toContain('This main client was not found.');
  });
});
