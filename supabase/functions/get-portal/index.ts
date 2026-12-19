import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, handlePreflight } from '../_shared/cors.ts'
import { checkRateLimit, extractIp } from '../_shared/ratelimit.ts'
import { checkPortalLinkToken } from '../_shared/portalLink.ts'
import {
  PORTAL_LINK_SECONDS,
  extractStoragePath,
  isLegacyPath,
  isPortalDiagnosticPath,
  isPortalPhotoPath,
} from './portalPaths.ts'

// Constant-time string compare to avoid leaking access-code prefixes via
// response-time differences. Length check is acceptable here — portal
// PINs are a fixed length, so length is not secret.
function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

Deno.serve(async (req) => {
  const pre = handlePreflight(req)
  if (pre) return pre

  // Per-IP throttle runs BEFORE auth/PIN checks. Wrong PIN tries are counted
  // per address below (portal_pin_attempt) as the inner ring.
  const rl = await checkRateLimit(req, 'get-portal', { windowSec: 60, maxRequests: 30 })
  if (rl) return rl

  const cors = corsHeaders(req)

  try {
    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    const code = url.searchParams.get('code')
    // `t` = random open link made by portal-open-link for a workspace member.
    // (The old ?preview=1 is no longer accepted: it let anyone skip the PIN.)
    const linkToken = url.searchParams.get('t')

    if (!id) {
      return new Response(JSON.stringify({ error: 'Missing id parameter' }), {
        status: 400,
        headers: { ...cors, 'Content-Type': 'application/json' },
      })
    }

    // Use service role key to bypass RLS
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    const { data, error } = await supabase
      .from('client_portals')
      .select('*')
      .eq('id', id)
      .maybeSingle()

    if (error) {
      console.error('Portal lookup error:', error)
      return new Response(JSON.stringify({ error: 'Database error' }), {
        status: 500,
        headers: { ...cors, 'Content-Type': 'application/json' },
      })
    }

    if (!data) {
      return new Response(JSON.stringify({ error: 'Portal not found' }), {
        status: 404,
        headers: { ...cors, 'Content-Type': 'application/json' },
      })
    }

    // A shop link only counts while the person it was made for is still in
    // the portal's workspace: removing a worker ends their links right away.
    let openedByShop = false
    const linkUserId = await checkPortalLinkToken(
      linkToken, data.id, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )
    if (linkUserId && data.workspace_id) {
      const { data: member, error: memberErr } = await supabase
        .from('workspace_members').select('user_id')
        .eq('workspace_id', data.workspace_id).eq('user_id', linkUserId).maybeSingle()
      if (memberErr) console.error('Portal link member check error:', memberErr)
      openedByShop = !!member
    }

    // If portal has an access code, validate it server-side
    if (data.access_code && !openedByShop) {
      // Wrong tries are counted per network address, so one person entering
      // wrong codes cannot lock the customer out of their own page.
      const ip = extractIp(req)

      // No code provided — return metadata only (requiresCode flag).
      // Surface lock state so the client can disable input early.
      if (!code) {
        const state = await pinAttempt(supabase, data.id, ip, false)
        const isLocked = !!state && !state.allowed && !!state.lockedUntil
        return new Response(JSON.stringify({
          requiresCode: true,
          clientName: data.client_name,
          locked: isLocked,
          lockedUntil: isLocked ? state!.lockedUntil : null,
        }), {
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }

      // Count the try before looking at the code (so parallel requests cannot
      // get extra guesses); a correct code removes it again below.
      const attempt = await pinAttempt(supabase, data.id, ip, true)
      if (!attempt) {
        return new Response(JSON.stringify({ error: 'Could not check the code. Try again.' }), {
          status: 500,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }
      const tooMany = (lockedUntil: string) => {
        const retryAfterSeconds = Math.max(1, Math.ceil((new Date(lockedUntil).getTime() - Date.now()) / 1000))
        return new Response(JSON.stringify({
          error: 'Too many attempts. Try again later.',
          locked: true,
          lockedUntil,
          retryAfterSeconds,
        }), {
          status: 429,
          headers: {
            ...cors,
            'Content-Type': 'application/json',
            'Retry-After': String(retryAfterSeconds),
          },
        })
      }
      if (!attempt.allowed) {
        return tooMany(attempt.lockedUntil || new Date(Date.now() + 60 * 60 * 1000).toISOString())
      }

      if (!constantTimeEqual(code, data.access_code)) {
        if (attempt.lockedUntil) return tooMany(attempt.lockedUntil)
        return new Response(JSON.stringify({
          error: 'Invalid access code',
          attemptsRemaining: attempt.attemptsRemaining,
        }), {
          status: 403,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }

      // Code matched — forget this address's wrong tries.
      const { error: clearErr } = await supabase.rpc('portal_pin_clear', { _portal_id: data.id, _ip: ip })
      if (clearErr) console.error('Portal PIN clear error:', clearErr)
    }

    // Code valid or no code required — return data (never expose accessCode).
    // Resolve any private storage paths in the photo arrays into short-lived
    // signed URLs so the public portal can render them without making the
    // session-photos bucket public.
    // Only files of the workspace that owns this portal are ever signed.
    let portalData = await signPortalPhotos(supabase, data.data, data.workspace_id)
    portalData = await signPortalDiagnosticPdfs(supabase, portalData, data.workspace_id)

    return new Response(JSON.stringify({
      data: portalData,
      clientName: data.client_name,
      requiresCode: false,
    }), {
      headers: { ...cors, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    console.error('get-portal error:', e)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...cors, 'Content-Type': 'application/json' },
    })
  }
})

// Asks the database whether this address may try a PIN on this portal.
// With consume=true the try is counted. Returns null when the check failed.
async function pinAttempt(
  supabase: any, portalId: string, ip: string, consume: boolean,
): Promise<{ allowed: boolean; attemptsRemaining: number; lockedUntil: string | null } | null> {
  const { data, error } = await supabase.rpc('portal_pin_attempt', {
    _portal_id: portalId, _ip: ip, _consume: consume,
  })
  if (error) {
    console.error('Portal PIN attempt check error:', error)
    return null
  }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) return null
  return {
    allowed: row.allowed === true,
    attemptsRemaining: Number(row.attempts_remaining) || 0,
    lockedUntil: row.locked_until ? new Date(row.locked_until).toISOString() : null,
  }
}

// Task (and vehicle) ids of the workspace, used to accept old files stored
// as `taskId/photo.jpg` or `taskId/report.pdf`.
async function loadWorkspaceTaskIds(supabase: any, workspaceId: string, withVehicles = false): Promise<Set<string>> {
  const ids = new Set<string>()
  const { data: rows, error } = await supabase
    .from('app_sync')
    .select(withVehicles ? 'tasks:data->tasks, vehicles:data->vehicles' : 'tasks:data->tasks')
    .eq('workspace_id', workspaceId)
  if (error) {
    console.error('Portal task lookup error:', error)
    return ids
  }
  for (const row of rows || []) {
    if (!Array.isArray(row?.tasks)) continue
    for (const task of row.tasks) {
      if (typeof task?.id === 'string') ids.add(task.id)
    }
    if (Array.isArray(row?.vehicles)) {
      for (const vehicle of row.vehicles) {
        if (typeof vehicle?.id === 'string') ids.add(vehicle.id)
      }
    }
  }
  return ids
}

// Walk the slimmed portal payload and replace storage paths in `ph[]` with
// short-lived signed URLs. Only photos that belong to the portal's own
// workspace are signed; any other stored-file entry is removed.
async function signPortalPhotos(supabase: any, payload: any, workspaceId: string | null): Promise<any> {
  if (!payload || !Array.isArray(payload.v)) return payload

  const candidates = new Set<string>()
  for (const vehicle of payload.v) {
    if (!Array.isArray(vehicle?.s)) continue
    for (const session of vehicle.s) {
      if (!Array.isArray(session?.ph)) continue
      for (const entry of session.ph) {
        const p = extractStoragePath(entry, 'session-photos')
        if (p) candidates.add(p)
      }
    }
  }

  if (candidates.size === 0) return payload

  const candidateList = Array.from(candidates)
  let ownedTaskIds = new Set<string>()
  if (workspaceId && candidateList.some(isLegacyPath)) {
    ownedTaskIds = await loadWorkspaceTaskIds(supabase, workspaceId)
  }
  const allowed = candidateList.filter((p) => isPortalPhotoPath(p, workspaceId, ownedTaskIds))
  if (allowed.length !== candidateList.length) {
    console.warn(`Portal photos: dropped ${candidateList.length - allowed.length} path(s) outside workspace ${workspaceId}`)
  }

  const map: Record<string, string> = {}
  if (allowed.length > 0) {
    const { data: signed, error } = await supabase.storage
      .from('session-photos')
      .createSignedUrls(allowed, PORTAL_LINK_SECONDS)
    if (error) console.error('Portal photo signing error:', error)
    for (const item of signed || []) {
      if (item.path && item.signedUrl) map[item.path] = item.signedUrl
    }
  }

  for (const vehicle of payload.v) {
    if (!Array.isArray(vehicle?.s)) continue
    for (const session of vehicle.s) {
      if (!Array.isArray(session?.ph)) continue
      session.ph = session.ph.flatMap((entry: unknown) => {
        const p = extractStoragePath(entry, 'session-photos')
        if (!p) return [entry] // not a stored file (plain outside link)
        return map[p] ? [map[p]] : []
      })
    }
  }

  return payload
}

// Walk the slimmed portal payload and replace `dpdf` storage paths with
// short-lived signed URLs from the diagnostic-pdfs bucket. Only reports of
// the portal's own workspace are signed; any other stored path is removed.
async function signPortalDiagnosticPdfs(supabase: any, payload: any, workspaceId: string | null): Promise<any> {
  if (!payload || !Array.isArray(payload.v)) return payload

  const candidates = new Set<string>()
  for (const vehicle of payload.v) {
    if (!Array.isArray(vehicle?.s)) continue
    for (const session of vehicle.s) {
      const p = extractStoragePath(session?.dpdf, 'diagnostic-pdfs')
      if (p) candidates.add(p)
    }
  }

  if (candidates.size === 0) return payload

  const candidateList = Array.from(candidates)
  let ownedIds = new Set<string>()
  if (workspaceId && candidateList.some(isLegacyPath)) {
    ownedIds = await loadWorkspaceTaskIds(supabase, workspaceId, true)
  }
  const allowed = candidateList.filter((p) => isPortalDiagnosticPath(p, workspaceId, ownedIds))
  if (allowed.length !== candidates.size) {
    console.warn(`Portal reports: dropped ${candidates.size - allowed.length} path(s) outside workspace ${workspaceId}`)
  }

  const map: Record<string, string> = {}
  if (allowed.length > 0) {
    const { data: signed, error } = await supabase.storage
      .from('diagnostic-pdfs')
      .createSignedUrls(allowed, PORTAL_LINK_SECONDS)
    if (error) console.error('Portal diagnostic PDF signing error:', error)
    for (const item of signed || []) {
      if (item.path && item.signedUrl) map[item.path] = item.signedUrl
    }
  }

  for (const vehicle of payload.v) {
    if (!Array.isArray(vehicle?.s)) continue
    for (const session of vehicle.s) {
      const p = extractStoragePath(session?.dpdf, 'diagnostic-pdfs')
      if (!p) continue
      if (map[p]) session.dpdf = map[p]
      else delete session.dpdf
    }
  }

  return payload
}
