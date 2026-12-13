import { describe, it, expect } from 'vitest';
import { createVinConsensus } from '@/lib/vinConsensus';

describe('automatic VIN scan acceptance', () => {
  it('accepts a VIN with a correct check digit on the first frame', () => {
    expect(createVinConsensus().push('1HGCM82633A004352')).toBe('1HGCM82633A004352');
  });

  it('accepts a European VIN without a check digit once two frames in a row agree', () => {
    const c = createVinConsensus();
    expect(c.push('WVWZZZ1KZ6W612345')).toBeNull();
    expect(c.push('WVWZZZ1KZ6W612345')).toBe('WVWZZZ1KZ6W612345');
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
