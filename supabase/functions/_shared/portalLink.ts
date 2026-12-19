// One-time-style portal open links for the shop (replaces the old ?preview=1).
// Each time someone in the workspace opens a client portal from the app, the
// server makes a NEW random link: portal id + expiry + random part, signed
// with a server-only secret. get-portal accepts it in place of the PIN until
// it expires. Clients who only have ?id=... still need the PIN.

const LINK_TTL_MS = 60 * 60 * 1000 // 1 hour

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

async function sign(payload: string): Promise<string> {
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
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

export async function makePortalLinkToken(portalId: string): Promise<{ token: string; expiresAt: string }> {
  const rnd = new Uint8Array(16)
  crypto.getRandomValues(rnd)
  const exp = Date.now() + LINK_TTL_MS
  const payload = `${portalId}.${exp}.${b64url(rnd)}`
  const token = `${b64urlText(payload)}.${await sign(payload)}`
  return { token, expiresAt: new Date(exp).toISOString() }
}

export async function checkPortalLinkToken(token: string | null, portalId: string): Promise<boolean> {
  if (!token || typeof token !== 'string' || token.length > 400) return false
  const dot = token.lastIndexOf('.')
  if (dot <= 0) return false
  let payload: string
  try { payload = fromB64urlText(token.slice(0, dot)) } catch { return false }
  const parts = payload.split('.')
  if (parts.length !== 3) return false
  const [id, expStr] = parts
  if (id !== portalId) return false
  const exp = Number(expStr)
  if (!Number.isFinite(exp) || exp < Date.now()) return false
  const expected = await sign(payload)
  return constantTimeEqual(token.slice(dot + 1), expected)
}
