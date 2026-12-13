import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { PeekCard, TaskLink, TaskPeek } from './task-peek';

@Component({
  imports: [TaskLink],
  template: `<a [appTaskLink]="'IST-1004'">IST-1004</a>`,
})
class Host {}

@Component({
  imports: [PeekCard],
  template: `<div (click)="outerClicks = outerClicks + 1">
    <article appPeekCard="person" [peekId]="'u-marawan'">
      <h2>Marawan Ali</h2>
      <button type="button" (click)="buttonClicks = buttonClicks + 1">Edit</button>
      <a href="/elsewhere">Elsewhere</a>
    </article>
  </div>`,
})
class PeekHost {
  outerClicks = 0;
  buttonClicks = 0;
}

describe('TaskPeek', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
  });

  it('opens tasks on a stack, and Back returns to the one before', () => {
    const peek = TestBed.inject(TaskPeek);
    expect(peek.openId()).toBeNull();
    expect(peek.canGoBack()).toBe(false);

    peek.open('IST-1001');
    peek.open('IST-1002');
    expect(peek.openId()).toBe('IST-1002');
    expect(peek.canGoBack()).toBe(true);

    peek.back();
    expect(peek.openId()).toBe('IST-1001');
    expect(peek.canGoBack()).toBe(false);

    peek.back();
    expect(peek.openId()).toBeNull();
  });

  it("doesn't stack the same task twice in a row", () => {
    const peek = TestBed.inject(TaskPeek);
    peek.open('IST-1001');
    peek.open('IST-1001');
    expect(peek.canGoBack()).toBe(false);
  });

  it('shows people, projects, main clients and products on the same stack', () => {
    const peek = TestBed.inject(TaskPeek);
    peek.open('IST-1001');
    peek.show('person', 'u-marawan');
    expect(peek.current()).toEqual({ kind: 'person', id: 'u-marawan' });
    expect(peek.openId()).toBeNull(); // not a task
    peek.show('person', 'u-marawan');
    peek.show('project', 'p-tokyo-marine');
    peek.back();
    peek.back();
    expect(peek.openId()).toBe('IST-1001');
  });

  it('close empties it, and going to another page closes it', async () => {
    const peek = TestBed.inject(TaskPeek);
    peek.open('IST-1001');
    peek.open('IST-1002');
    peek.close();
    expect(peek.openId()).toBeNull();

    peek.open('IST-1003');
    await TestBed.inject(Router).navigateByUrl('/tasks/IST-1003/edit');
    expect(peek.openId()).toBeNull();
  });
});

describe('TaskLink', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
  });

  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const link = (fixture.nativeElement as HTMLElement).querySelector('a')!;
    return { link, peek: TestBed.inject(TaskPeek) };
  }

  function click(link: HTMLAnchorElement, init: MouseEventInit = {}): MouseEvent {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    link.dispatchEvent(event);
    return event;
  }

  it("is a real link to the task's full page", async () => {
    const { link } = await render();
    expect(link.getAttribute('href')).toBe('/tasks/IST-1004');
  });

  it('a plain click opens the popup instead of leaving the page', async () => {
    const { link, peek } = await render();
    const event = click(link);
    expect(event.defaultPrevented).toBe(true);
    expect(peek.openId()).toBe('IST-1004');
  });

  it('Ctrl/⌘/Shift/Alt and middle clicks keep the browser behaviour (a new tab)', async () => {
    const { link, peek } = await render();
    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      const event = click(link, init);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(peek.openId()).toBeNull();
  });
});

describe('PeekCard', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
  });

  afterEach(() => vi.restoreAllMocks());

  async function render() {
    const fixture = TestBed.createComponent(PeekHost);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    return {
      card: root.querySelector('article')!,
      host: fixture.componentInstance,
      peek: TestBed.inject(TaskPeek),
    };
  }

  function click(element: Element, init: MouseEventInit = {}): MouseEvent {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    element.dispatchEvent(event);
    return event;
  }

  it('is focusable and announced as a link, with the hover style', async () => {
    const { card } = await render();
    expect(card.getAttribute('tabindex')).toBe('0');
    expect(card.getAttribute('role')).toBe('link');
    expect(card.classList).toContain('peek-card');
  });

  it('a click anywhere on it opens the popup, without also clicking what is around it', async () => {
    const { card, host, peek } = await render();
    click(card.querySelector('h2')!);
    expect(peek.current()).toEqual({ kind: 'person', id: 'u-marawan' });
    expect(host.outerClicks).toBe(0);
  });

  it('leaves the buttons and links inside it to themselves', async () => {
    const { card, host, peek } = await render();
    click(card.querySelector('button')!);
    click(card.querySelector('a')!, { ctrlKey: true }); // not followed by jsdom when modified
    expect(host.buttonClicks).toBe(1);
    expect(peek.current()).toBeNull();
  });

  it('Enter or Space on it opens the popup', async () => {
    const { card, peek } = await render();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    expect(peek.current()).toEqual({ kind: 'person', id: 'u-marawan' });
    peek.close();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(peek.current()).toEqual({ kind: 'person', id: 'u-marawan' });
  });

  it('Ctrl/⌘-click and a middle click open its full page in a new tab', async () => {
    const { card, peek } = await render();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    click(card, { ctrlKey: true });
    card.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith('/people/u-marawan', '_blank', 'noopener');
    expect(peek.current()).toBeNull();
  });
});
