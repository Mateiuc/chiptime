import { describe, expect, it } from 'vitest';
import { addressKey, extractIp } from '../../../supabase/functions/_shared/addressKey';

describe('visitor address used to count wrong PIN tries', () => {
  it('keeps an IPv4 address and groups an IPv6 connection by its /64 block', () => {
    expect(addressKey('81.85.115.31')).toBe('81.85.115.31');
    expect(addressKey('::ffff:81.85.115.31')).toBe('81.85.115.31');
    expect(addressKey('2a07:8247:ab1e:4003:a655:39cc:c8a7:177d')).toBe('2a07:8247:ab1e:4003::/64');
    expect(addressKey('2A07:8247:AB1E:4003::1')).toBe('2a07:8247:ab1e:4003::/64');
    expect(addressKey('2a06:98c0:3600::103')).toBe('2a06:98c0:3600:0::/64');
    // The real visitor address wins over the shared proxy address.
    const req = new Request('https://x.test', {
      headers: { 'sb-forwarded-for': '198.51.100.7', 'cf-connecting-ip': '2a06:98c0:3600::103' },
    });
    expect(extractIp(req)).toBe('198.51.100.7');
  });
});
