import { PHONE, PROFILE_PICTURE_MAX_BYTES, PROFILE_PICTURE_TYPES } from './profile';

describe('profile rules', () => {
  it('accepts phone numbers as people write them', () => {
    for (const phone of ['+20 100 123 4567', '(02) 2345-6789', '01001234567', '12345']) {
      expect(PHONE.test(phone)).toBe(true);
    }
  });

  it('refuses letters, other symbols, and too short or too long numbers', () => {
    for (const phone of ['call me', '0100.123.4567', '1234', '1'.repeat(31), '+20 100<script>']) {
      expect(PHONE.test(phone)).toBe(false);
    }
  });

  it('allows only small, common image types', () => {
    expect(PROFILE_PICTURE_TYPES).toEqual(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    expect(PROFILE_PICTURE_TYPES).not.toContain('image/svg+xml'); // SVG can carry scripts
    expect(PROFILE_PICTURE_MAX_BYTES).toBe(150 * 1024);
  });
});
