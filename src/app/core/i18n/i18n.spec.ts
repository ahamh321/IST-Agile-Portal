import { TestBed } from '@angular/core/testing';
import { PortalApiError } from '../data/portal-api';
import { I18n } from './i18n';
import { AR } from './translations-ar';
import { EN } from './translations-en';

/** Every entry as [key, text]; plural forms become 'key#form'. */
function entries(node: unknown, prefix = ''): [string, string][] {
  if (typeof node === 'string') return [[prefix, node]];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    const isPlural = typeof value === 'object' && value !== null && 'other' in value;
    return isPlural
      ? Object.entries(value as Record<string, string>).map(([form, text]): [string, string] => [
          `${path}#${form}`,
          text,
        ])
      : entries(value, path);
  });
}

const placeholders = (text: string) => new Set(text.match(/\{\w+\}/g) ?? []);

describe('I18n', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('starts in English and switches the whole page to Arabic, right to left', () => {
    const i18n = TestBed.inject(I18n);
    expect(i18n.lang()).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');

    i18n.setLang('ar');
    expect(i18n.t('nav.tasks')).toBe('المهام');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    expect(localStorage.getItem('ist-agile-portal.lang.v1')).toBe('ar');
  });

  it('follows the browser language on the first visit', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('ar-EG');
    expect(TestBed.inject(I18n).lang()).toBe('ar');
  });

  it('fills in placeholders', () => {
    const i18n = TestBed.inject(I18n);
    expect(i18n.t('common.taskNotFound', { id: 'IST-1004' })).toBe('Task IST-1004 was not found.');
  });

  it('uses all six Arabic plural forms', () => {
    const i18n = TestBed.inject(I18n);
    i18n.setLang('ar');
    const forms = [1, 2, 3, 11, 100].map((count) => i18n.plural('details.openQuestions', count));
    expect(forms).toEqual([
      'سؤال مفتوح واحد',
      'سؤالان مفتوحان',
      '3 أسئلة مفتوحة',
      '11 سؤالًا مفتوحًا',
      '100 سؤال مفتوح',
    ]);
  });

  it('formats dates in Arabic with Western digits and the Gregorian calendar', () => {
    const i18n = TestBed.inject(I18n);
    i18n.setLang('ar');
    const date = i18n.date('2026-11-08');
    expect(date).toContain('2026');
    expect(date).toContain('نوفمبر');
    expect(date).not.toMatch(/[٠-٩]/);
  });

  it('turns API error codes into messages in the current language', () => {
    const i18n = TestBed.inject(I18n);
    const error = new PortalApiError('already-assigned', { name: 'Lina Park' });
    expect(i18n.error(error)).toBe('This task is already assigned to Lina Park.');
    i18n.setLang('ar');
    expect(i18n.error(error)).toBe('هذه المهمة مُسندة بالفعل إلى Lina Park.');
    expect(i18n.error(new Error('boom'))).toBe('حدث خطأ ما. يرجى المحاولة مرة أخرى.');
  });

  it('has every English text in Arabic, with the same placeholders', () => {
    const arabic = new Map(entries(AR));
    for (const [key, english] of entries(EN)) {
      if (key.includes('#') && !key.endsWith('#other')) continue; // English-only plural forms
      const translated = arabic.get(key);
      expect(translated, key).toBeTruthy();
      expect(placeholders(translated ?? ''), key).toEqual(placeholders(english));
    }
  });
});
