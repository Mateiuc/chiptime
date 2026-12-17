import { describe, it, expect } from 'vitest';
import { createVinConsensus } from '@/lib/vinConsensus';

describe('automatic VIN scan acceptance', () => {
  it.each(['1HGCM82633A004352', 'WVWZZZ1KZ6W612345', 'JTDKB20U793123456'])(
    'requires two exact readings for %s, with no regional shortcuts', (vin) => {
      const c = createVinConsensus();
      expect(c.push(vin)).toBeNull();
      expect(c.push(vin)).toBe(vin);
    },
  );

  it('requires a new matching pair after even one character differs', () => {
    const c = createVinConsensus();
    expect(c.push('1HGCM82633A004352')).toBeNull();
    expect(c.push('1HGCM82633A004353')).toBeNull();
    expect(c.push('1HGCM82633A004352')).toBeNull();
    expect(c.push('1HGCM82633A004352')).toBe('1HGCM82633A004352');
  });

  it('does not accept two different readings, or readings split by an empty frame', () => {
    const c = createVinConsensus();
    expect(c.push('WVWZZZ1KZ6W612345')).toBeNull();
    expect(c.push('WVWZZZ1KZ6W612845')).toBeNull();
    expect(c.push(null)).toBeNull();
    expect(c.push('WVWZZZ1KZ6W612845')).toBeNull();
  });

  it('rejects anything that is not 17 valid VIN characters', () => {
    const c = createVinConsensus();
    expect(c.push('WVWZZZ1KZ6W61234')).toBeNull();
    expect(c.push('WVWZZZ1KZ6W61234')).toBeNull();
    expect(c.push('WVWZZZ1KZ6W61234O')).toBeNull();
  });
});
