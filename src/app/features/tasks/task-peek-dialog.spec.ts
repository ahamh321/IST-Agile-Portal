import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { TaskPeek } from './task-peek';
import { TaskPeekDialog } from './task-peek-dialog';

describe('TaskPeekDialog', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
  });

  it('shows a task in the popup, opens linked tasks inside it, and goes back', async () => {
    const store = await signInAndLoad('u-islam');
    const [first, second] = store.tasks();
    const fixture = TestBed.createComponent(TaskPeekDialog);
    const root = fixture.nativeElement as HTMLElement;
    const peek = TestBed.inject(TaskPeek);

    peek.open(first.id);
    await fixture.whenStable();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(root.textContent).toContain(first.title);
    expect(root.textContent).not.toContain('Back to tasks'); // the popup has its own bar

    peek.open(second.id);
    await fixture.whenStable();
    expect(root.textContent).toContain(second.title);
    expect(peek.canGoBack()).toBe(true);

    peek.back();
    await fixture.whenStable();
    expect(root.textContent).toContain(first.title);

    // Going to another page closes it.
    await TestBed.inject(Router).navigateByUrl('/');
    await fixture.whenStable();
    expect(peek.openId()).toBeNull();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });
});
