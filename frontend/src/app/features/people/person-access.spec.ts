import { TestBed } from '@angular/core/testing';
import { PortalApi, PortalApiError } from '../../core/data/portal-api';
import {
  findButton,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../../testing/demo-data';
import { PeopleSection } from '../master-data/people-section';
import { PersonPage } from './person-page';

describe('PersonAccess (the person page’s Access section)', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [PersonPage, PeopleSection],
      providers: provideDemoData(),
    });
    await loadFreshDemoData();
  });

  async function render(id: string, viewer = 'u-admin') {
    const store = await signInAndLoad(viewer);
    const fixture = TestBed.createComponent(PersonPage);
    fixture.componentRef.setInput('id', id);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const settle = async (check: () => void) => {
      await vi.waitFor(check, { timeout: 5_000 });
      await fixture.whenStable();
    };
    const row = (permission: string) =>
      root.querySelector<HTMLElement>(`li[data-permission="${permission}"]`);
    const source = (permission: string) =>
      row(permission)?.querySelector('[data-source]')?.textContent?.trim();
    const pressed = (permission: string) =>
      row(permission)?.querySelector('button[aria-pressed="true"]')?.textContent?.trim();
    return { store, fixture, root, settle, row, source, pressed };
  }

  it('shows each permission’s role default, setting and source, and saves a change at once', async () => {
    const { store, root, settle, row, source, pressed } = await render('u-karim');
    await settle(() => expect(row('tasks.work')).not.toBeNull());

    expect(root.textContent).toContain('Access');
    expect(source('tasks.work')).toBe('Inherited from role');
    expect(source('sprints.manage')).toBe('Not granted');
    expect(pressed('sprints.manage')).toBe('Inherit');
    // Locked: rbac.manage is the Admin's alone.
    expect(source('rbac.manage')).toBe('Fixed, so nobody can lock out the Admin.');
    expect(findButton(row('rbac.manage')!, 'Allow').disabled).toBe(true);

    findButton(row('sprints.manage')!, 'Allow').click();
    await settle(() => expect(source('sprints.manage')).toBe('Individually granted'));
    expect(pressed('sprints.manage')).toBe('Allow');
    expect(store.user('u-karim')?.permissions).toContain('sprints.manage');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('Plan sprints: Allow');

    findButton(row('tasks.work')!, 'Deny').click();
    await settle(() => expect(source('tasks.work')).toBe('Individually restricted'));
    expect(row('tasks.work')?.textContent).toContain('Not allowed');
    expect(row('tasks.work')?.textContent).toContain('Role: Allowed');

    // The history lists both changes, newest first.
    const history = root.querySelector('details')!;
    expect(history.textContent).toContain('Admin changed “Do tasks” from Inherit to Deny');
    expect(history.textContent).toContain('Admin changed “Plan sprints” from Inherit to Allow');

    // "Only individual settings" leaves just those two.
    const only = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')][0];
    only.checked = true;
    only.dispatchEvent(new Event('change'));
    await settle(() => expect(root.querySelectorAll('li[data-permission]').length).toBe(2));
  });

  it('resets everything to the role’s defaults after a confirmation', async () => {
    const { root, settle, row, source } = await render('u-karim');
    await settle(() => expect(row('sprints.manage')).not.toBeNull());
    findButton(row('sprints.manage')!, 'Allow').click();
    await settle(() => expect(source('sprints.manage')).toBe('Individually granted'));

    findButton(root, 'Reset all to role defaults').click();
    await settle(() => expect(root.querySelector('dialog[open]')).not.toBeNull());
    const dialog = root.querySelector<HTMLElement>('dialog[open]')!;
    expect(dialog.textContent).toContain('Reset Karim Ehab’s access?');
    findButton(dialog, 'Reset access').click();
    await settle(() => expect(source('sprints.manage')).toBe('Not granted'));
    expect(root.querySelector('[role="status"]')?.textContent).toContain(
      'has their role’s permissions again',
    );
    expect(root.querySelector('details')?.textContent).toContain('from Allow to Inherit');
  });

  it('shows the API’s refusal', async () => {
    const { root, settle, row, source } = await render('u-karim');
    await settle(() => expect(row('sprints.manage')).not.toBeNull());
    vi.spyOn(TestBed.inject(PortalApi), 'setPermissionOverride').mockRejectedValue(
      new PortalApiError('override-not-allowed'),
    );
    findButton(row('sprints.manage')!, 'Deny').click();
    await settle(() =>
      expect(root.querySelector('[role="alert"]')?.textContent).toContain(
        'can’t be set for this person individually',
      ),
    );
    expect(source('sprints.manage')).toBe('Not granted');
  });

  it('is only for the Admin, and not on the Admin account', async () => {
    let { root } = await render('u-karim', 'u-islam');
    expect(root.querySelector('li[data-permission]')).toBeNull();
    expect(root.textContent).not.toContain('Individual setting');

    ({ root } = await render('u-admin'));
    expect(root.querySelector('li[data-permission]')).toBeNull();
    expect(root.textContent).toContain('The Admin account’s access is fixed.');
  });

  it('marks people with individual permissions in the People list', async () => {
    const store = await signInAndLoad('u-admin');
    await store.setPermissionOverride('u-karim', {
      permission: 'data.export',
      state: 'allow',
      reason: null,
    });
    const fixture = TestBed.createComponent(PeopleSection);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const badges = [...root.querySelectorAll('[data-custom-access]')];
    expect(badges).toHaveLength(1);
    expect(badges[0].closest('li')?.textContent).toContain('Karim Ehab');
    expect(badges[0].textContent?.trim()).toBe('Custom access');
  });
});
