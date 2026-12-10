import { describe, expect, it } from 'vitest';
import { fmt, parseNum } from '../src/components/ui';

describe('parseNum (hücre düzenleme)', () => {
  it('fmt çıktısını aynen geri okur: 46.000 → 46000 (binlik ayraç), tutar kaybolmaz', () => {
    for (const n of [46000, 6300, 1500, 1234567, 12.5, 0.75, 1162689.17]) {
      const shown = fmt(n, Number.isInteger(n) ? 0 : 2);
      expect(parseNum(shown)).toBeCloseTo(n, 2);
    }
  });
  it('ondalık nokta ve virgül biçimleri', () => {
    expect(parseNum('1.5')).toBe(1.5);
    expect(parseNum('1.500,25')).toBe(1500.25);
    expect(parseNum('1500,5')).toBe(1500.5);
    expect(parseNum('46000')).toBe(46000);
    expect(parseNum('')).toBeUndefined();
  });
});
