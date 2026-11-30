import { TestBed } from '@angular/core/testing';
import { Session } from '../../core/session';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  providePublishedBuild,
} from '../../testing/demo-data';
import { LoginPage } from './login-page';

describe('LoginPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [LoginPage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render() {
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  function type(root: HTMLElement, selector: string, value: string): void {
    const input = root.querySelector<HTMLInputElement>(selector);
    if (!input) throw new Error(`No ${selector}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  it('lists the demo accounts and fills in the email of the one clicked', async () => {
    const { fixture, root } = await render();
    expect(root.textContent).toContain('123456');

    findButton(root, 'Islam Tarek').click();
    await fixture.whenStable();
    expect(root.querySelector<HTMLInputElement>('#login-email')?.value).toBe(
      'islam.tarek@ist.example',
    );
  });

  it('signs in with the right password', async () => {
    const { root } = await render();
    type(root, '#login-email', 'islam.tarek@ist.example');
    type(root, '#login-password', '123456');
    root.querySelector('form')?.requestSubmit();

    await vi.waitFor(() => expect(TestBed.inject(Session).currentUser()?.role).toBe('manager'));
  });

  it('refuses a wrong password', async () => {
    const { fixture, root } = await render();
    type(root, '#login-email', 'islam.tarek@ist.example');
    type(root, '#login-password', 'not-the-password');
    root.querySelector('form')?.requestSubmit();

    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.textContent).toContain('Wrong email or password.');
    });
    expect(TestBed.inject(Session).currentUser()).toBeNull();
  });

  it('has only the form on the published site, without the demo accounts', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [LoginPage], providers: providePublishedBuild() });
    await loadFreshDemoData();
    const { root } = await render();

    expect(root.textContent).toContain('Sign in with your email and password.');
    expect(root.textContent).not.toContain('Demo accounts');
    expect(root.textContent).not.toContain('123456');
    expect(root.textContent).not.toContain('islam.tarek@ist.example');

    type(root, '#login-email', 'islam.tarek@ist.example');
    type(root, '#login-password', '123456');
    root.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(TestBed.inject(Session).currentUser()?.role).toBe('manager'));
  });
});
