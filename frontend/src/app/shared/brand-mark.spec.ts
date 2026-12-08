import { TestBed } from '@angular/core/testing';
import { BrandMark } from './brand-mark';

describe('BrandMark', () => {
  async function render(inputs: Partial<{ size: 'sm' | 'lg'; wordmarkOnPhones: boolean }> = {}) {
    const fixture = TestBed.createComponent(BrandMark);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('shows the logo and the name', async () => {
    const { root } = await render();
    expect(root.querySelector('img')?.getAttribute('alt')).toContain('IST logo');
    expect(root.textContent).toContain('IST-Agile-Portal');
  });

  it('shows the name on phones too by default', async () => {
    const { root } = await render();
    const name = [...root.querySelectorAll('span')].find((span) =>
      span.classList.contains('flex-col'),
    )!;
    expect(name.classList).toContain('flex');
    expect(name.classList).not.toContain('hidden');
  });

  it('can hide the name on phones (the header), showing it from sm up', async () => {
    const { root } = await render({ wordmarkOnPhones: false });
    const name = [...root.querySelectorAll('span')].find((span) =>
      span.classList.contains('flex-col'),
    )!;
    expect(name.classList).toContain('hidden');
    expect(name.classList).toContain('sm:flex');
    expect(name.textContent).toContain('IST-Agile-Portal');
  });

  it('switches to the fallback logo if the picture fails to load', async () => {
    const { fixture, root } = await render();
    const img = root.querySelector('img')!;
    img.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(img.getAttribute('src')).toBe('/assets/ist-logo-fallback.svg');

    // A failing fallback doesn't loop.
    img.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(img.getAttribute('src')).toBe('/assets/ist-logo-fallback.svg');
  });

  it('has a large version with the full company line for the sign-in page', async () => {
    const { root } = await render({ size: 'lg' });
    expect(root.textContent).toContain('INFO SYS TECH · SOFTWARE SOLUTIONS');
  });
});
