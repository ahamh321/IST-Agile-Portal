import { TestBed } from '@angular/core/testing';
import { Session } from '../../core/session';
import { loadFreshDemoData, provideDemoData, providePublishedBuild } from '../../testing/demo-data';
import { LoginPage } from './login-page';

/** Checking a password takes 600,000 PBKDF2 rounds: slow while the whole suite runs at once. */
const SIGN_IN_WAIT = 10_000;

describe('LoginPage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: provideDemoData(),
    });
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

  it('never lists the accounts, not even in the local copy', async () => {
    const { root } = await render();

    expect(root.textContent).toContain('Sign in with your email and password.');
    expect(root.textContent).not.toContain('Demo accounts');
    expect(root.textContent).not.toContain('123456');
    expect(root.textContent).not.toContain('Islam Tarek');
    expect(root.textContent).not.toContain('islam.tarek@ist.example');
  });

  it('marks both fields required and checks them before sending', async () => {
    const { fixture, root } = await render();
    expect(root.querySelector('label[for="login-email"]')?.classList).toContain('required');
    expect(root.querySelector('label[for="login-password"]')?.classList).toContain('required');

    root.querySelector('form')?.requestSubmit();
    await fixture.whenStable();
    const problems = [...root.querySelectorAll('.field-error')].map((item) =>
      item.textContent?.trim(),
    );
    expect(problems).toEqual(['This field is required.', 'This field is required.']);
    expect(root.querySelector('#login-email')?.getAttribute('aria-invalid')).toBe('true');

    type(root, '#login-email', 'not-an-email');
    type(root, '#login-password', '123456');
    root.querySelector('form')?.requestSubmit();
    await fixture.whenStable();
    expect(root.querySelector('.field-error')?.textContent).toContain('Not a valid email address');
    expect(TestBed.inject(Session).currentUser()).toBeNull();
  });

  it('signs in with the right password', async () => {
    const { root } = await render();
    type(root, '#login-email', 'islam.tarek@ist.example');
    type(root, '#login-password', '123456');
    root.querySelector('form')?.requestSubmit();

    await vi.waitFor(() => expect(TestBed.inject(Session).currentUser()?.role).toBe('manager'), {
      timeout: SIGN_IN_WAIT,
    });
  });

  it('refuses a wrong password', async () => {
    const { fixture, root } = await render();
    type(root, '#login-email', 'islam.tarek@ist.example');
    type(root, '#login-password', 'not-the-password');
    root.querySelector('form')?.requestSubmit();

    await vi.waitFor(
      async () => {
        await fixture.whenStable();
        expect(root.textContent).toContain('Wrong email or password.');
      },
      { timeout: SIGN_IN_WAIT },
    );
    expect(TestBed.inject(Session).currentUser()).toBeNull();
  });

  it('has only the form on the published site, without the demo accounts', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: providePublishedBuild(),
    });
    await loadFreshDemoData();
    const { root } = await render();

    expect(root.textContent).toContain('Sign in with your email and password.');
    expect(root.textContent).not.toContain('Demo accounts');
    expect(root.textContent).not.toContain('123456');
    expect(root.textContent).not.toContain('islam.tarek@ist.example');

    type(root, '#login-email', 'islam.tarek@ist.example');
    type(root, '#login-password', '123456');
    root.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(TestBed.inject(Session).currentUser()?.role).toBe('manager'), {
      timeout: SIGN_IN_WAIT,
    });
  });

  it('renders the official INFO SYS TECH hero logo linking to home', async () => {
    const { fixture, root } = await render();
    const link = root.querySelector<HTMLAnchorElement>('a[href="/"]');
    expect(link).not.toBeNull();
    const img = link?.querySelector<HTMLImageElement>('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe(
      '/assets/aistudio/Gemini_Generated_Image_iel5ptiel5ptiel5_fb53bd18.jfif',
    );
    expect(img?.className).toContain('object-contain');

    img?.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(img?.getAttribute('src')).toBe('/assets/ist-logo-fallback.svg');
  });
});
