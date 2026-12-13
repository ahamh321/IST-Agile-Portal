import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Modal } from './modal';

@Component({
  imports: [Modal],
  template: `
    <app-modal heading="Reject task" description="Say why." [(open)]="open">
      <button type="button" id="inside">Inside</button>
    </app-modal>
  `,
})
class Host {
  readonly open = signal(false);
}

describe('Modal', () => {
  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, root, dialog: root.querySelector('dialog')! };
  }

  it('shows and hides with [(open)]', async () => {
    const { fixture, dialog } = await render();
    expect(dialog.hasAttribute('open')).toBe(false);

    fixture.componentInstance.open.set(true);
    await fixture.whenStable();
    expect(dialog.hasAttribute('open')).toBe(true);

    fixture.componentInstance.open.set(false);
    await fixture.whenStable();
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('labels the dialog with its heading, and shows the description and content', async () => {
    const { root, dialog } = await render();
    const heading = root.querySelector('h2')!;
    expect(heading.textContent?.trim()).toBe('Reject task');
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(root.textContent).toContain('Say why.');
    expect(root.querySelector('#inside')).not.toBeNull();
  });

  it('closes with its ✕ button, not on a click outside or inside the content', async () => {
    const { fixture, root, dialog } = await render();
    fixture.componentInstance.open.set(true);
    await fixture.whenStable();

    root.querySelector<HTMLButtonElement>('#inside')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(true);

    // A click on the dimmed backdrop lands on the <dialog> itself.
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(true);

    root.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('reports closing by the browser (Esc) back to [(open)]', async () => {
    const { fixture, dialog } = await render();
    fixture.componentInstance.open.set(true);
    await fixture.whenStable();

    dialog.dispatchEvent(new Event('close'));
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('never grows taller than the screen: it scrolls inside', async () => {
    const { dialog } = await render();
    expect(dialog.className).toContain('max-h-[calc(100dvh-2rem)]');
    expect(dialog.className).toContain('overflow-y-auto');
  });
});
