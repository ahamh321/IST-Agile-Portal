import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TaskLink, TaskPeek } from './task-peek';

@Component({
  imports: [TaskLink],
  template: `<a [appTaskLink]="'IST-1004'">IST-1004</a>`,
})
class Host {}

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
