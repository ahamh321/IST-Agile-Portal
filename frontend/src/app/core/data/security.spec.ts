import { TestBed } from '@angular/core/testing';
import { buildXlsx } from '../export/xlsx';
import { IMPORT_LIMITS, parseExcelFile } from '../export/excel-reader';
import { attachmentName, contentMatchesType, safeFileName } from '../attachments';
import { User } from '../models';
import { PASSWORD_ITERATIONS, hashPassword, needsRehash, verifyPassword } from '../passwords';
import { Session } from '../session';
import {
  loadFreshDemoData,
  provideDemoData,
  providePublishedBuild,
  signInAs,
} from '../../testing/demo-data';
import { PortalApi, PortalApiError } from './portal-api';

/** The error code a request was refused with. */
async function refusal(request: Promise<unknown>): Promise<string> {
  const error = await request.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(PortalApiError);
  return (error as PortalApiError).code;
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

describe('Security: sessions', () => {
  let api: PortalApi;
  let session: Session;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
    api = TestBed.inject(PortalApi);
    session = TestBed.inject(Session);
  });

  it('gives a random token at sign-in, and acts as the token’s user only', async () => {
    const { user, token } = await api.signIn('karim.ehab@ist.example', '123456');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes
    session.signIn(user, token);
    expect((await api.loadAll()).tasks.length).toBeGreaterThan(0);

    // Editing the stored user into the Admin, keeping Karim's token: no rights at all.
    const admin = { ...user, id: 'u-admin', role: 'admin' } as User;
    session.signIn(admin, token);
    expect((await api.loadAll()).tasks).toEqual([]);
    expect(await refusal(api.resetPassword('u-islam'))).toBe('sign-in-required');
  });

  it('refuses a made-up token', async () => {
    const admin = (await api.loadAll()).users.find((user) => user.id === 'u-admin')!;
    session.signIn(admin, 'made-up-token');
    expect(await refusal(api.createDailyUpdate(updateInput()))).toBe('sign-in-required');
    session.signIn(admin, '__proto__');
    expect(await refusal(api.createDailyUpdate(updateInput()))).toBe('sign-in-required');
  });

  it('ends the session on the server when signing out', async () => {
    const { user, token } = await api.signIn('karim.ehab@ist.example', '123456');
    session.signIn(user, token);
    await api.signOut();
    // A copy of the token kept somewhere no longer works.
    session.signIn(user, token);
    expect(await refusal(api.createDailyUpdate(updateInput()))).toBe('sign-in-required');
  });

  it('signs out other sessions when the password changes, keeping this one', async () => {
    const first = await api.signIn('karim.ehab@ist.example', '123456');
    const second = await api.signIn('karim.ehab@ist.example', '123456');
    session.signIn(second.user, second.token);
    await api.changePassword('123456', 'Better-pass-9');
    expect((await api.loadAll()).tasks.length).toBeGreaterThan(0);
    session.signIn(first.user, first.token);
    expect((await api.loadAll()).tasks).toEqual([]);
  });

  it('signs someone out everywhere when a Manager resets their password', async () => {
    const karim = await api.signIn('karim.ehab@ist.example', '123456');
    signInAs('u-islam');
    await api.resetPassword('u-karim');
    session.signIn(karim.user, karim.token);
    expect((await api.loadAll()).tasks).toEqual([]);
  });

  it('locks guessing the current password when changing it', async () => {
    signInAs('u-karim');
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(await refusal(api.changePassword('wrong-1', 'Better-pass-9'))).toBe('password-wrong');
    }
    expect(await refusal(api.changePassword('123456', 'Better-pass-9'))).toBe('too-many-attempts');
  });

  it('keeps "__proto__" typed as an email from reaching Object.prototype', async () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      await refusal(api.signIn('__proto__', 'x'));
      await refusal(api.signIn('constructor', 'x'));
    }
    const probe = {} as Record<string, unknown>;
    expect(probe['failures']).toBeUndefined();
    expect(probe['lockedUntil']).toBeUndefined();
    // The lock still works for that "email", and for nobody else.
    expect(await refusal(api.signIn('__proto__', 'x'))).toBe('too-many-attempts');
    expect((await api.signIn('karim.ehab@ist.example', '123456')).user.id).toBe('u-karim');
    // 14 sign-ins at 600,000 PBKDF2 rounds each: slow while the whole suite runs.
  }, 30_000);

  it('switches user without a password in the local copy only', async () => {
    signInAs('u-karim');
    expect((await api.switchUser('u-admin')).user.id).toBe('u-admin');
  });

  function updateInput() {
    return {
      date: new Date().toISOString().slice(0, 10),
      userId: null,
      projectId: null,
      done: 'x',
      next: '',
      blockers: '',
    };
  }
});

describe('Security: the published build', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: providePublishedBuild() });
    localStorage.clear();
  });

  it('refuses "Switch user"', async () => {
    const api = TestBed.inject(PortalApi);
    const { user, token } = await api.signIn('karim.ehab@ist.example', '123456');
    TestBed.inject(Session).signIn(user, token);
    expect(await refusal(api.switchUser('u-admin'))).toBe('not-allowed');
  });
});

describe('Security: files', () => {
  let api: PortalApi;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
    api = TestBed.inject(PortalApi);
    signInAs('u-islam');
  });

  async function openTaskId(): Promise<string> {
    const { tasks } = await api.loadAll();
    return tasks.find((task) => !['done', 'rejected'].includes(task.status) && !task.parentId)!.id;
  }

  it('refuses content that isn’t the declared type', async () => {
    const taskId = await openTaskId();
    const html = btoa('<html><script>alert(1)</script></html>');
    for (const type of ['image/png', 'application/pdf', 'application/zip']) {
      expect(
        await refusal(
          api.addAttachment(taskId, { name: 'x', type, dataUrl: `data:${type};base64,${html}` }),
        ),
      ).toBe('attachment-type');
    }
    // Text files can't hold binary data.
    const binary = btoa('MZ\u0000\u0000program');
    expect(
      await refusal(
        api.addAttachment(taskId, {
          name: 'notes.txt',
          type: 'text/plain',
          dataUrl: `data:text/plain;base64,${binary}`,
        }),
      ),
    ).toBe('attachment-type');
  });

  it('saves a file under an extension of its type, without direction tricks', async () => {
    const taskId = await openTaskId();
    const text = `data:text/plain;base64,${btoa('hello')}`;
    const { task } = await api.addAttachment(taskId, {
      name: 'invoice.html',
      type: 'text/plain',
      dataUrl: text,
    });
    expect(task.attachments.at(-1)!.name).toBe('invoice.html.txt');
    const { task: second } = await api.addAttachment(taskId, {
      name: 'photo‮gnp.exe',
      type: 'image/png',
      dataUrl: PNG,
    });
    expect(second.attachments.at(-1)!.name).toBe('photognp.exe.png');
  });

  it('refuses a profile picture that isn’t really a picture', async () => {
    const fake = `data:image/png;base64,${btoa('<svg onload=alert(1)>')}`;
    expect(await refusal(api.setProfilePicture(fake))).toBe('picture-type');
    expect((await api.setProfilePicture(PNG)).avatar).toBe(PNG);
  });

  it('checks file signatures and names', () => {
    expect(contentMatchesType(PNG, 'image/png')).toBe(true);
    expect(contentMatchesType('data:image/jpeg;base64,/9j/4AAQ', 'image/jpeg')).toBe(true);
    expect(contentMatchesType(`data:x;base64,${btoa('%PDF-1.7')}`, 'application/pdf')).toBe(true);
    expect(contentMatchesType(`data:x;base64,${btoa('PK\u0003\u0004')}`, 'application/zip')).toBe(
      true,
    );
    expect(contentMatchesType('data:x;base64,!!!', 'image/png')).toBe(false);
    expect(contentMatchesType(PNG, 'image/svg+xml')).toBe(false);
    expect(safeFileName('report.pdf. . ')).toBe('report.pdf');
    expect(safeFileName('a⁦b‏c.txt')).toBe('abc.txt');
    expect(attachmentName('photo.JPEG', 'image/jpeg')).toBe('photo.JPEG');
    expect(attachmentName('tool.exe', 'application/zip')).toBe('tool.exe.zip');
  });
});

describe('Security: passwords', () => {
  it('hashes with OWASP’s rounds, and upgrades older hashes', async () => {
    const hash = await hashPassword('Better-pass-9');
    expect(hash.split('$')[1]).toBe(String(PASSWORD_ITERATIONS));
    expect(needsRehash(hash)).toBe(false);
    expect(needsRehash('pbkdf2-sha256$120000$c2FsdA==$aGFzaA==')).toBe(true);
    expect(needsRehash('123456')).toBe(true);
    expect(await verifyPassword('Better-pass-9', hash)).toBe(true);
    expect(await verifyPassword('better-pass-9', hash)).toBe(false);
  });

  it('refuses damaged or absurd stored hashes instead of hanging', async () => {
    expect(await verifyPassword('x', 'pbkdf2-sha256$999999999999$c2FsdA==$aGFzaA==')).toBe(false);
    expect(await verifyPassword('x', 'pbkdf2-sha256$-5$c2FsdA==$aGFzaA==')).toBe(false);
    expect(await verifyPassword('x', 'pbkdf2-sha256$1000$***$***')).toBe(false);
  });
});

describe('Security: Excel import', () => {
  /** Node's zlib (the specs run in Node), to make compressed test files. */
  const zlib = (
    globalThis as unknown as {
      process: {
        getBuiltinModule(name: 'node:zlib'): { deflateRawSync(data: Uint8Array): Uint8Array };
      };
    }
  ).process.getBuiltinModule('node:zlib');

  /** A zip with the given entries (name → content, stored or deflated). */
  function zip(entries: { name: string; data: Uint8Array; deflate?: boolean }[]): Uint8Array {
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const entry of entries) {
      const name = new TextEncoder().encode(entry.name);
      const body = entry.deflate ? new Uint8Array(zlib.deflateRawSync(entry.data)) : entry.data;
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(8, entry.deflate ? 8 : 0, true);
      local.setUint32(18, body.length, true);
      local.setUint32(22, entry.data.length, true);
      local.setUint16(26, name.length, true);
      const dir = new DataView(new ArrayBuffer(46));
      dir.setUint32(0, 0x02014b50, true);
      dir.setUint16(4, 20, true);
      dir.setUint16(6, 20, true);
      dir.setUint16(10, entry.deflate ? 8 : 0, true);
      dir.setUint32(20, body.length, true);
      dir.setUint32(24, entry.data.length, true);
      dir.setUint16(28, name.length, true);
      dir.setUint32(42, offset, true);
      parts.push(new Uint8Array(local.buffer), name, body);
      central.push(new Uint8Array(dir.buffer), name);
      offset += 30 + name.length + body.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
    let position = 0;
    for (const part of all) {
      out.set(part, position);
      position += part.length;
    }
    return out;
  }

  const text = (value: string) => new TextEncoder().encode(value);

  async function importError(bytes: Uint8Array): Promise<string> {
    const error = await parseExcelFile(bytes, 'requirements.xlsx').then(
      () => null,
      (reason: unknown) => reason,
    );
    return error instanceof Error ? error.message : 'no error';
  }

  it('stops a zip bomb at the limit', async () => {
    const bomb = new Uint8Array(IMPORT_LIMITS.unzippedBytes + 1024 * 1024);
    const file = zip([{ name: 'xl/sharedStrings.xml', data: bomb, deflate: true }]);
    expect(file.length).toBeLessThan(IMPORT_LIMITS.fileBytes); // tiny on the way in
    expect(await importError(file)).toBe('FILE_TOO_LARGE');
  });

  it('stops a zip bomb in the fallback decompressor too', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    try {
      const bomb = new Uint8Array(IMPORT_LIMITS.unzippedBytes + 1024 * 1024);
      const file = zip([{ name: 'xl/sharedStrings.xml', data: bomb, deflate: true }]);
      expect(await importError(file)).toBe('FILE_TOO_LARGE');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('doesn’t hang on truncated compressed data', async () => {
    vi.stubGlobal('DecompressionStream', undefined);
    try {
      // A stored block that isn't the last, then the data ends: every bit after it reads 0.
      const name = 'xl/sharedStrings.xml';
      const damaged = zip([{ name, data: new Uint8Array([0x00]) }]);
      // Mark the entry as deflated, in its local header and in the central directory.
      new DataView(damaged.buffer).setUint16(8, 8, true);
      new DataView(damaged.buffer).setUint16(damaged.length - 22 - 46 - name.length + 10, 8, true);
      expect(await importError(damaged)).toBe('PARSE_ERROR');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores cells in absurd columns instead of filling millions of cells', async () => {
    const sheet =
      '<worksheet><sheetData><row r="1">' +
      '<c r="ZZZZZZZ1" t="inlineStr"><is><t>far</t></is></c>' +
      '<c r="A1" t="inlineStr"><is><t>Title</t></is></c>' +
      '</row></sheetData></worksheet>';
    const file = zip([{ name: 'xl/worksheets/sheet1.xml', data: text(sheet) }]);
    const workbook = await parseExcelFile(file, 'requirements.xlsx');
    expect(workbook.rows).toEqual([['Title']]);
  });

  it('refuses files too large or with too many rows', async () => {
    const huge = new Uint8Array(IMPORT_LIMITS.fileBytes + 1);
    huge.set([0x50, 0x4b, 0x03, 0x04]);
    expect(await importError(huge)).toBe('FILE_TOO_LARGE');
    const rows = '<Row><Cell><Data>x</Data></Cell></Row>'.repeat(IMPORT_LIMITS.rows + 1);
    expect(await importError(text(`<Workbook><Worksheet ss:Name="S"><Table>${rows}`))).toBe(
      'TOO_MANY_ROWS',
    );
  });

  it('still reads a normal workbook', async () => {
    const file = buildXlsx([
      { name: 'Requirements', columns: [{ header: 'Title' }], rows: [['Login page']] },
    ]);
    const workbook = await parseExcelFile(file, 'requirements.xlsx');
    expect(workbook.rows.flat()).toContain('Login page');
  });
});
