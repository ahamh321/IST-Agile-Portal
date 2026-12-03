import { TestBed } from '@angular/core/testing';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { ChangePasswordPage } from '../account/change-password-page';
import { SprintsPage } from './sprints-page';

describe('SprintsPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
  });

  it('shows the active sprint with its burndown, and planning for Managers', async () => {
    await signInAndLoad('u-islam');
    const fixture = TestBed.createComponent(SprintsPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Sprint 2');
    expect(root.textContent).toContain('Burndown');
    expect(root.querySelector('app-burndown-chart polyline')).not.toBeNull();
    expect(root.textContent).toContain('New sprint');
  });

  it('is read-only for engineers', async () => {
    await signInAndLoad('u-karim');
    const fixture = TestBed.createComponent(SprintsPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Sprint 2');
    const buttons = [...root.querySelectorAll('button')].map((button) =>
      button.textContent?.trim(),
    );
    expect(buttons).not.toContain('New sprint');
    expect(buttons).not.toContain('Complete sprint');
  });
});

describe('ChangePasswordPage', () => {
  it('renders the form', async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
    await signInAndLoad('u-karim');
    const fixture = TestBed.createComponent(ChangePasswordPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('input[type="password"]')).toHaveLength(3);
  });
});
