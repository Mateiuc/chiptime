import { describe, expect, it, vi } from 'vitest';
import { generateInviteCode } from '../inviteCode';

describe('team invite code', () => {
  it('is built from secure random bytes, not Math.random', () => {
    const mathSpy = vi.spyOn(Math, 'random');
    const cryptoSpy = vi.spyOn(crypto, 'getRandomValues').mockImplementation((arr: any) => {
      arr.set([0, 1, 2, 3, 28, 29, 30, 31]);
      return arr;
    });
    expect(generateInviteCode()).toBe('ABCD-6789');
    expect(cryptoSpy).toHaveBeenCalledTimes(1);
    expect(mathSpy).not.toHaveBeenCalled();
    mathSpy.mockRestore();
    cryptoSpy.mockRestore();
  });
  it('keeps the XXXX-XXXX shape without look-alike characters', () => {
    for (let i = 0; i < 50; i++) expect(generateInviteCode()).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  });
});
