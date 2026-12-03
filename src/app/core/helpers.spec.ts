import { renderMarkdown } from '../shared/markdown';
import { dataUrlBytes, safeFileName } from './attachments';
import { cleanTags } from './limits';
import { hashPassword, passwordProblem, verifyPassword } from './passwords';
import { DEFAULT_WORK_SCHEDULE, workingMinutesBetween } from './time-tracking';

describe('safe formatting (renderMarkdown)', () => {
  it('escapes HTML, so typed text never becomes markup or script', () => {
    const html = renderMarkdown('<img src=x onerror=alert(1)> **bold**');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('<strong>bold</strong>');
  });

  it('links http(s) only, never javascript:', () => {
    expect(renderMarkdown('[ok](https://ist.example)')).toContain('href="https://ist.example"');
    expect(renderMarkdown('[bad](javascript:alert(1))')).not.toContain('href=');
  });

  it('makes lists and keeps code as typed', () => {
    const html = renderMarkdown('- one\n- two\n\n`**not bold**`');
    expect(html).toContain('<ul');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('**not bold**');
  });

  it('highlights the people a comment mentions', () => {
    expect(renderMarkdown('Hi @Karim Ehab', ['Karim Ehab'])).toContain('@Karim Ehab</span>');
  });
});

describe('tags (cleanTags)', () => {
  it('trims, joins words with dashes and drops repeats', () => {
    expect(cleanTags([' vpn ', 'month end', 'VPN', ''])).toEqual(['vpn', 'month-end']);
  });

  it('refuses too many or too long tags', () => {
    expect(cleanTags(['x'.repeat(25)])).toBeNull();
    expect(cleanTags(Array.from({ length: 11 }, (_, index) => `tag${index}`))).toBeNull();
  });
});

describe('attachments', () => {
  it('cleans file names of folders and reserved characters', () => {
    expect(safeFileName('C:\\Users\\me\\report<v2>.pdf')).toBe('reportv2.pdf');
    expect(safeFileName('')).toBe('file');
  });

  it('measures a data URL only when it is of the declared type', () => {
    expect(dataUrlBytes('data:image/png;base64,iVBORw0KGgo=', 'image/png')).toBe(8);
    expect(dataUrlBytes('data:text/html;base64,PGI+', 'image/png')).toBeNull();
  });
});

describe('passwords', () => {
  it('needs 8 characters with a letter and a digit', () => {
    expect(passwordProblem('123456')).toBe('password-weak');
    expect(passwordProblem('abcdefgh')).toBe('password-weak');
    expect(passwordProblem('Good-pass-1')).toBeNull();
  });

  it('stores a salted hash, never the password itself', async () => {
    const stored = await hashPassword('Good-pass-1');
    expect(stored).not.toContain('Good-pass-1');
    expect(await hashPassword('Good-pass-1')).not.toBe(stored); // a new salt each time
    expect(await verifyPassword('Good-pass-1', stored)).toBe(true);
    expect(await verifyPassword('Wrong-pass-1', stored)).toBe(false);
  });
});

describe('working hours (workingMinutesBetween)', () => {
  // Sunday to Thursday, 09:00 to 17:00.
  const at = (date: string, time: string) => new Date(`${date}T${time}:00`).getTime();

  it('counts only the working hours', () => {
    // Sunday 2026-11-29, 16:00 to Monday 10:00: one hour each day.
    expect(
      workingMinutesBetween(
        at('2026-11-29', '16:00'),
        at('2026-11-30', '10:00'),
        DEFAULT_WORK_SCHEDULE,
      ),
    ).toBe(120);
  });

  it('skips the weekend', () => {
    // Friday 2026-12-04 to Saturday 2026-12-05: nothing.
    expect(
      workingMinutesBetween(
        at('2026-12-04', '09:00'),
        at('2026-12-05', '17:00'),
        DEFAULT_WORK_SCHEDULE,
      ),
    ).toBe(0);
  });
});
