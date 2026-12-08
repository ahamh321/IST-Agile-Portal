import { classifyGoLive } from './go-live';

describe('classifyGoLive', () => {
  const today = '2026-12-06';

  it('has no urgency without a date', () => {
    expect(classifyGoLive(null, today)).toEqual({ urgency: 'none', days: null });
    expect(classifyGoLive('', today)).toEqual({ urgency: 'none', days: null });
  });

  it('is past once the date has gone, with negative days', () => {
    expect(classifyGoLive('2026-12-05', today)).toEqual({ urgency: 'past', days: -1 });
    expect(classifyGoLive('2026-11-06', today)).toEqual({ urgency: 'past', days: -30 });
  });

  it('is upcoming from today up to 30 days ahead', () => {
    expect(classifyGoLive(today, today)).toEqual({ urgency: 'upcoming', days: 0 });
    expect(classifyGoLive('2027-01-05', today)).toEqual({ urgency: 'upcoming', days: 30 });
  });

  it('is scheduled further ahead', () => {
    expect(classifyGoLive('2027-01-06', today)).toEqual({ urgency: 'scheduled', days: 31 });
  });

  it('counts whole days across a month and year end', () => {
    expect(classifyGoLive('2027-03-01', '2027-02-28').days).toBe(1);
    expect(classifyGoLive('2027-01-01', '2026-12-31').days).toBe(1);
  });
});
