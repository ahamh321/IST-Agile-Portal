import { dataUrlBytes, readAsDataUrl, saveFile } from './files';

describe('files', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('dataUrlBytes decodes the base64 part of a data URL', () => {
    expect(Array.from(dataUrlBytes('data:text/plain;base64,SGk='))).toEqual([72, 105]); // "Hi"
    expect(dataUrlBytes('data:application/octet-stream;base64,')).toHaveLength(0);
  });

  it('readAsDataUrl reads a file as a base64 data URL, and back', async () => {
    const url = await readAsDataUrl(new Blob(['Hi'], { type: 'text/plain' }));
    expect(url).toBe('data:text/plain;base64,SGk=');
    expect(new TextDecoder().decode(dataUrlBytes(url))).toBe('Hi');
  });

  it('saveFile downloads through a temporary link, then frees the file', () => {
    vi.useFakeTimers();
    // jsdom has no object URLs.
    const create = vi.fn(() => 'blob:test');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    let clicked: HTMLAnchorElement | null = null;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked = this;
    });

    saveFile(new Uint8Array([1, 2, 3]), 'report.xlsx', 'application/octet-stream');

    expect(create).toHaveBeenCalledOnce();
    const link = clicked as HTMLAnchorElement | null;
    expect(link?.download).toBe('report.xlsx');
    expect(link?.getAttribute('href')).toBe('blob:test');
    expect(link?.rel).toBe('noopener');
    expect(document.body.contains(link)).toBe(false); // removed again
    expect(revoke).not.toHaveBeenCalled(); // the browser may still be reading it

    vi.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledWith('blob:test');
  });
});
