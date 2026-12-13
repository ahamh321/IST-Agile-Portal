import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SelectAll, selectionState, withAll } from './select-all';

@Component({
  imports: [SelectAll],
  template: `
    <app-select-all
      [options]="options()"
      [selected]="selected()"
      label="Select all: Engineers"
      (toggle)="selected.set(apply($event))"
    />
  `,
})
class Host {
  readonly options = signal<readonly string[]>(['a', 'b', 'c']);
  /** 'x' isn't an option (a locked box): Select all never changes it. */
  readonly selected = signal<ReadonlySet<string>>(new Set(['x']));
  apply(on: boolean): Set<string> {
    return withAll(this.selected(), this.options(), on);
  }
}

describe('SelectAll', () => {
  it('adds or removes only the options, keeping anything else selected', () => {
    expect([...withAll(['x', 'a'], ['a', 'b'], true)].sort()).toEqual(['a', 'b', 'x']);
    expect([...withAll(new Set(['x', 'a']), ['a', 'b'], false)]).toEqual(['x']);
  });

  it('says whether none, some or all of the options are selected', () => {
    expect(selectionState(new Set(['x']), ['a', 'b'])).toBe('none');
    expect(selectionState(['a', 'x'], ['a', 'b'])).toBe('some');
    expect(selectionState(['b', 'a'], ['a', 'b'])).toBe('all');
  });

  it('is a tri-state box that selects every option, then clears them', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const box = () => root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(box().getAttribute('aria-label')).toBe('Select all: Engineers');
    expect(root.textContent).toContain('Select all');
    expect(box().checked).toBe(false);
    expect(box().indeterminate).toBe(false);

    fixture.componentInstance.selected.set(new Set(['x', 'a']));
    await fixture.whenStable();
    expect(box().indeterminate).toBe(true);

    box().click(); // from "some": selects all
    await fixture.whenStable();
    expect([...fixture.componentInstance.selected()].sort()).toEqual(['a', 'b', 'c', 'x']);
    expect(box().checked).toBe(true);
    expect(box().indeterminate).toBe(false);

    box().click(); // from "all": clears the options only
    await fixture.whenStable();
    expect([...fixture.componentInstance.selected()]).toEqual(['x']);
    expect(box().checked).toBe(false);
  });

  it('shows nothing with fewer than two options', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.options.set(['a']);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('input')).toBeNull();
  });
});
