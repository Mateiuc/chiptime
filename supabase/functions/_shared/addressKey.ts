// The visitor's network address, used to count requests and wrong PIN tries.

// One key per visitor network: an IPv4 address, or the /64 block of an IPv6
// address (one home or phone connection owns a whole /64).
export function addressKey(ip: string): string {
  const v = ip.trim().toLowerCase();
  if (!v.includes(':')) return v;
  // IPv4 written in IPv6 form (::ffff:1.2.3.4) is that IPv4 address.
  const mapped = v.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  const [head, tail] = v.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = v.includes('::')
    ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
    : h;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

// The visitor's address. `sb-forwarded-for` is set by the platform on every
// route and cannot be chosen by the caller (checked live); behind the app's
// API proxy `cf-connecting-ip` is the proxy itself, the same for everyone.
export function extractIp(req: Request): string {
  const sb = req.headers.get('sb-forwarded-for');
  if (sb) {
    const first = sb.split(',')[0]?.trim();
    if (first) return addressKey(first);
  }
  const cf = req.headers.get('cf-connecting-ip');
  if (cf) return addressKey(cf);
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return addressKey(first);
  }
  return 'unknown';
}
