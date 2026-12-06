import { byName } from './collections';

describe('byName', () => {
  it('sorts by name without changing the original list', () => {
    const items = [{ name: 'Yard' }, { name: 'Fleet' }, { name: 'Shipping' }];
    expect(byName(items).map((item) => item.name)).toEqual(['Fleet', 'Shipping', 'Yard']);
    expect(items.map((item) => item.name)).toEqual(['Yard', 'Fleet', 'Shipping']);
  });

  it('keeps the other fields and handles an empty list', () => {
    expect(
      byName([
        { name: 'b', id: 2 },
        { name: 'a', id: 1 },
      ]),
    ).toEqual([
      { name: 'a', id: 1 },
      { name: 'b', id: 2 },
    ]);
    expect(byName([])).toEqual([]);
  });
});
