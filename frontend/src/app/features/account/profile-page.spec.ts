import { TestBed } from '@angular/core/testing';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../../testing/demo-data';
import { ProfilePage } from './profile-page';

describe('ProfilePage', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [ProfilePage], providers: provideDemoData() });
    await loadFreshDemoData();
  });

  async function render() {
    const fixture = TestBed.createComponent(ProfilePage);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  function type(root: HTMLElement, selector: string, value: string): void {
    const input = root.querySelector<HTMLInputElement>(selector);
    if (!input) throw new Error(`No ${selector}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
  }

  it('checks the additional email, and refuses the sign-in email again', async () => {
    const store = await signInAndLoad('u-marawan');
    const { fixture, root } = await render();
    const box = () => root.querySelector('#profile-secondary-email');
    const message = () => box()?.parentElement?.querySelector('.field-error')?.textContent ?? '';

    type(root, '#profile-secondary-email', 'not an email');
    await fixture.whenStable();
    expect(box()?.getAttribute('aria-invalid')).toBe('true');
    expect(message()).not.toBe('');

    type(root, '#profile-secondary-email', store.users().find((u) => u.id === 'u-marawan')!.email);
    await fixture.whenStable();
    expect(box()?.getAttribute('aria-invalid')).toBe('true');

    type(root, '#profile-secondary-email', 'marawan.home@example.com');
    await fixture.whenStable();
    expect(box()?.getAttribute('aria-invalid')).toBeNull();
  });

  it('saves the additional email', async () => {
    const store = await signInAndLoad('u-marawan');
    const { fixture, root } = await render();
    type(root, '#profile-secondary-email', 'marawan.home@example.com');
    await fixture.whenStable();
    root.querySelector<HTMLFormElement>('form')?.requestSubmit();
    await vi.waitFor(() =>
      expect(store.user('u-marawan')?.secondaryEmail).toBe('marawan.home@example.com'),
    );
  });

  it('shows the day they joined the company when it is known', async () => {
    const store = await signInAndLoad('u-marawan');
    const joined = store.user('u-marawan')?.joinedOn;
    const { root } = await render();
    if (joined) expect(root.textContent).toContain('Joined the company');
    else expect(root.textContent).not.toContain('Joined the company');
  });
});
