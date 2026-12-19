// Shop open links for client portals (replaces the old ?preview=1).
// Each time someone in the workspace opens a client portal from the app, the
// server makes a NEW random link: portal id + expiry + the member's user id +
// random part, signed with a server-only secret. get-portal accepts it in
// place of the PIN only while it has not expired AND that person is still in
// the portal's workspace. Clients who only have ?id=... still need the PIN.

export const SHOP_LINK_SECONDS = 15 * 60

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlText(text: string): string {
  return b64url(new TextEncoder().encode(text))
}

function fromB64urlText(s: string): string {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4))
  return atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
}

async function sign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode('portal-open-link:' + secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return b64url(new Uint8Array(sig))
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

export async function makePortalLinkToken(
  portalId: string,
  userId: string,
  secret: string,
  now: number = Date.now(),
): Promise<{ token: string; expiresAt: string }> {
  const rnd = new Uint8Array(16)
  crypto.getRandomValues(rnd)
  const exp = now + SHOP_LINK_SECONDS * 1000
  const payload = `${portalId}.${exp}.${userId}.${b64url(rnd)}`
  const token = `${b64urlText(payload)}.${await sign(payload, secret)}`
  return { token, expiresAt: new Date(exp).toISOString() }
}

/**
 * Returns the user id the link was made for, or null when the link is not a
 * valid, unexpired link for this portal. The caller must still check that
 * this user is a member of the portal's workspace right now.
 */
export async function checkPortalLinkToken(
  token: string | null,
  portalId: string,
  secret: string,
  now: number = Date.now(),
): Promise<string | null> {
  if (!secret || !token || typeof token !== 'string' || token.length > 500) return null
  const dot = token.lastIndexOf('.')
  if (dot <= 0) return null
  let payload: string
  try { payload = fromB64urlText(token.slice(0, dot)) } catch { return null }
  const parts = payload.split('.')
  if (parts.length !== 4) return null
  const [id, expStr, userId] = parts
  if (id !== portalId) return null
  const exp = Number(expStr)
  if (!Number.isFinite(exp) || exp < now) return null
  if (!USER_ID.test(userId)) return null
  const expected = await sign(payload, secret)
  return constantTimeEqual(token.slice(dot + 1), expected) ? userId : null
}
