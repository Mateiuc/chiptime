// Team invite codes. They let someone join the workspace, so they come from
// the browser's secure random source, never Math.random (which can be predicted).
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols: every byte maps evenly

export function generateInviteCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += CHARS[b % CHARS.length];
  return out.slice(0, 4) + '-' + out.slice(4);
}
