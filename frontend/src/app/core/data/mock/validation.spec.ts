import { Label } from '../../models';
import { MAX_ESTIMATE_MINUTES } from '../../time-tracking';
import { PortalApiError } from '../portal-api';
import {
  futureDueDate,
  limitText,
  optionalText,
  requireNamed,
  requireText,
  uniqueName,
  validDueDate,
  validEmail,
  validEstimate,
  validLabel,
  validTime,
} from './validation';

/** The error code a call throws, or null when it doesn't throw. */
function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(PortalApiError);
    return (error as PortalApiError).code;
  }
}

describe('validation', () => {
  describe('requireText', () => {
    it('trims the text', () => {
      expect(requireText('  Fix login  ', 'title-required')).toBe('Fix login');
    });

    it('refuses empty or blank text with the given code', () => {
      expect(codeOf(() => requireText('', 'title-required'))).toBe('title-required');
      expect(codeOf(() => requireText('   \n ', 'title-required'))).toBe('title-required');
    });

    it('refuses text over the limit, counted after trimming', () => {
      expect(requireText('  abc  ', 'title-required', 3)).toBe('abc');
      expect(codeOf(() => requireText('abcd', 'title-required', 3))).toBe('text-too-long');
    });
  });

  describe('optionalText', () => {
    it('gives null for missing or blank text', () => {
      expect(optionalText(null, 10)).toBeNull();
      expect(optionalText(undefined, 10)).toBeNull();
      expect(optionalText('   ', 10)).toBeNull();
    });

    it('trims and still applies the limit', () => {
      expect(optionalText(' note ', 10)).toBe('note');
      expect(codeOf(() => optionalText('x'.repeat(11), 10))).toBe('text-too-long');
    });
  });

  it('limitText passes the limit as a parameter for the message', () => {
    try {
      limitText('toolong', 3);
      expect.unreachable();
    } catch (error) {
      expect((error as PortalApiError).params).toEqual({ max: '3' });
    }
    expect(limitText('anything', undefined)).toBe('anything');
  });

  describe('dates and times', () => {
    it('accepts yyyy-mm-dd dates, and treats empty as none', () => {
      expect(validDueDate('2026-12-31')).toBe('2026-12-31');
      expect(validDueDate('')).toBeNull();
      expect(validDueDate(null)).toBeNull();
    });

    it('refuses other date formats', () => {
      for (const bad of ['31/12/2026', '2026-1-5', '2026-12-31T00:00', 'tomorrow']) {
        expect(codeOf(() => validDueDate(bad))).toBe('invalid-due-date');
      }
    });

    it('futureDueDate allows today but not the past', () => {
      expect(futureDueDate('2026-12-06', '2026-12-06')).toBe('2026-12-06');
      expect(futureDueDate('2027-01-01', '2026-12-06')).toBe('2027-01-01');
      expect(futureDueDate(null, '2026-12-06')).toBeNull();
      expect(codeOf(() => futureDueDate('2026-12-05', '2026-12-06'))).toBe('due-date-past');
    });

    it('accepts 24-hour HH:mm times only', () => {
      expect(validTime('00:00')).toBe('00:00');
      expect(validTime('23:59')).toBe('23:59');
      expect(validTime('')).toBeNull();
      for (const bad of ['24:00', '9:30', '12:60', '12:30:00', 'noon']) {
        expect(codeOf(() => validTime(bad))).toBe('invalid-time');
      }
    });
  });

  describe('validEstimate', () => {
    it('rounds to whole minutes within the range', () => {
      expect(validEstimate(1)).toBe(1);
      expect(validEstimate(90.4)).toBe(90);
      expect(validEstimate(MAX_ESTIMATE_MINUTES)).toBe(MAX_ESTIMATE_MINUTES);
    });

    it('refuses zero, negatives, too much and non-numbers', () => {
      for (const bad of [0, -5, MAX_ESTIMATE_MINUTES + 1, Number.NaN, Infinity]) {
        expect(codeOf(() => validEstimate(bad))).toBe('invalid-estimate');
      }
    });
  });

  describe('validEmail', () => {
    const users = [
      { id: 'u-1', email: 'Ahmed@IST.example' },
      { id: 'u-2', email: 'karim@ist.example' },
    ];

    it('trims and lower-cases the email', () => {
      expect(validEmail(users, '  New.Person@IST.example ', null)).toBe('new.person@ist.example');
    });

    it('refuses malformed addresses', () => {
      for (const bad of ['', 'no-at-sign', 'a@b', 'a @b.com', '@ist.example']) {
        expect(codeOf(() => validEmail(users, bad, null))).toBe('email-invalid');
      }
    });

    it("refuses someone else's email, ignoring case, but lets the owner keep theirs", () => {
      expect(codeOf(() => validEmail(users, 'ahmed@ist.example', null))).toBe('email-taken');
      expect(codeOf(() => validEmail(users, 'AHMED@ist.example', 'u-2'))).toBe('email-taken');
      expect(validEmail(users, 'ahmed@ist.example', 'u-1')).toBe('ahmed@ist.example');
    });
  });

  describe('names', () => {
    const list = [
      { id: 'pr-fleet', name: 'Fleet', active: true },
      { id: 'pr-yard', name: 'Yard', active: false },
    ];

    it('requireNamed finds the item or throws the given code', () => {
      expect(requireNamed(list, 'pr-yard', 'product-not-found').name).toBe('Yard');
      expect(codeOf(() => requireNamed(list, 'pr-x', 'product-not-found'))).toBe(
        'product-not-found',
      );
    });

    it('uniqueName refuses a name in use, ignoring case and archived state', () => {
      expect(codeOf(() => uniqueName(list, ' fleet ', 'product-exists', null))).toBe(
        'product-exists',
      );
      expect(codeOf(() => uniqueName(list, 'YARD', 'product-exists', null))).toBe('product-exists');
    });

    it('uniqueName allows renaming an item to its own name, and new names', () => {
      expect(uniqueName(list, 'FLEET', 'product-exists', 'pr-fleet')).toBe('FLEET');
      expect(uniqueName(list, '  Shipping ', 'product-exists', null)).toBe('Shipping');
    });

    it('uniqueName names the clashing item for the message', () => {
      try {
        uniqueName(list, 'fleet', 'product-exists', null);
        expect.unreachable();
      } catch (error) {
        expect((error as PortalApiError).params).toEqual({ name: 'Fleet' });
      }
    });

    it('uniqueName requires a name', () => {
      expect(codeOf(() => uniqueName(list, '  ', 'product-exists', null))).toBe('name-required');
    });
  });

  describe('validLabel', () => {
    const labels = [
      { id: 'bug', name: 'Bug', nameAr: 'خطأ', color: 'red', active: true },
    ] as Label[];

    it('trims both names and keeps a palette color', () => {
      expect(
        validLabel(labels, { name: ' Task ', nameAr: ' مهمة ', color: 'sky' }, 'type-exists', null),
      ).toEqual({ name: 'Task', nameAr: 'مهمة', color: 'sky' });
    });

    it('refuses colors outside the palette', () => {
      const input = { name: 'Task', nameAr: '', color: 'chartreuse' as Label['color'] };
      expect(codeOf(() => validLabel(labels, input, 'type-exists', null))).toBe('color-invalid');
    });

    it('refuses a name another label has', () => {
      const input = { name: 'bug', nameAr: '', color: 'sky' as Label['color'] };
      expect(codeOf(() => validLabel(labels, input, 'type-exists', null))).toBe('type-exists');
    });
  });
});
