import { EnvironmentProviders, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  loadFreshDemoData,
  provideDemoData,
  providePublishedBuild,
  signInAndLoad,
} from '../testing/demo-data';
import { Shell } from './shell';

describe('Shell', () => {
  /** The header as Islam Tarek, with the user menu open. */
  async function renderWithMenu(providers: (Provider | EnvironmentProviders)[]) {
    TestBed.configureTestingModule({ imports: [Shell], providers });
    await loadFreshDemoData();
    await signInAndLoad('u-islam');
    const fixture = TestBed.createComponent(Shell);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const menuButton = root.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    if (!menuButton) throw new Error('No user menu');
    menuButton.click();
    await fixture.whenStable();
    return root;
  }

  it('has the testing shortcuts in the local copy', async () => {
    const root = await renderWithMenu(provideDemoData());
    const text = root.textContent ?? '';
    expect(text).toContain('Prototype · demo data');
    expect(text).toContain('Switch user');
    expect(text).toContain('Blal Eid'); // an account to switch to
    expect(text).toContain('Reset demo data');
    expect(text).toContain('Sign out');
  });

  it('leaves them out of the published site', async () => {
    const root = await renderWithMenu(providePublishedBuild());
    const text = root.textContent ?? '';
    expect(text).not.toContain('demo data');
    expect(text).not.toContain('Switch user');
    expect(text).not.toContain('Blal Eid');
    expect(text).not.toContain('Reset demo data');
    expect(text).toContain('Islam Tarek'); // who is signed in
    expect(text).toContain('Sign out');
  });
});
