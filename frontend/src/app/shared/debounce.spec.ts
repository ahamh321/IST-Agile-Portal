import { TestBed } from '@angular/core/testing';
import { SEARCH_DEBOUNCE_MS, debounced } from './debounce';

describe('debounced', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A debounced spy, created in the test module's injection context. */
  function setup(ms?: number) {
    const run = vi.fn<(value: string) => void>();
    const call = TestBed.runInInjectionContext(() => debounced(run, ms));
    return { run, call };
  }

  it('waits until calls stop, then runs once with the last value', () => {
    const { run, call } = setup();
    call('a');
    call('ab');
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
    call('abc');
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('abc');
  });

  it('waits 300 ms by default, or the given time', () => {
    expect(SEARCH_DEBOUNCE_MS).toBe(300);
    const { run, call } = setup(50);
    call('x');
    vi.advanceTimersByTime(50);
    expect(run).toHaveBeenCalledWith('x');
  });

  it('flush runs at once with the waiting value, and only once', () => {
    const { run, call } = setup();
    call('enter');
    call.flush();
    expect(run).toHaveBeenCalledExactlyOnceWith('enter');

    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('flush with nothing waiting does nothing', () => {
    const { run, call } = setup();
    call.flush();
    expect(run).not.toHaveBeenCalled();
  });

  it('cancel drops the waiting value', () => {
    const { run, call } = setup();
    call('typed');
    call.cancel();
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    call.flush();
    expect(run).not.toHaveBeenCalled();
  });

  it('is cancelled when its component is destroyed', () => {
    const { run, call } = setup();
    call('leaving');
    TestBed.resetTestingModule(); // destroys the injector the debounce was made in
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    expect(run).not.toHaveBeenCalled();
  });
});
