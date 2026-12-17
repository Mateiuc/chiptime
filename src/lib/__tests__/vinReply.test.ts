import { describe, expect, it } from 'vitest';
import { parseVinReply } from '../../../supabase/functions/ai-vin-ocr/vinReply';

describe('strict VIN reply', () => {
  it('accepts only an exact, complete 17-character VIN field', () => {
    expect(parseVinReply('{"vin":"1HGCM82633A004352"}')).toBe('1HGCM82633A004352');
  });
  it.each([
    'Maybe 1HGCM82633A004352',
    '{"vin":"Maybe 1HGCM82633A004352"}',
    '{"vin":"1HGCM82633A004352","uncertain":true}',
    '{"vin":"1HGCM82633AOO4352"}',
    '{"vin":"1HGCM82633A004352"',
    '{"vin":null}',
  ])('rejects invalid or uncertain output: %s', (text) => {
    expect(parseVinReply(text)).toBeNull();
  });
});