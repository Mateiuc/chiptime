import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, handlePreflight } from '../_shared/cors.ts'
import { checkRateLimit } from '../_shared/ratelimit.ts'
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

  // Per-IP throttle runs BEFORE auth/PIN checks so an attacker can't
  // exhaust the bucket without revealing per-PIN bits. Per-portal lockout
  // (failed_attempts) below is the inner ring.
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

    const openedByShop = await checkPortalLinkToken(linkToken, data.id)

    // If portal has an access code, validate it server-side
    if (data.access_code && !openedByShop) {
      // No code provided — return metadata only (requiresCode flag).
      // Surface lock state so the client can disable input early.
      if (!code) {
        const lockedUntilMs = data.locked_until ? new Date(data.locked_until).getTime() : 0
        const isLocked = lockedUntilMs > Date.now()
        return new Response(JSON.stringify({
          requiresCode: true,
          clientName: data.client_name,
          locked: isLocked,
          lockedUntil: isLocked ? new Date(lockedUntilMs).toISOString() : null,
        }), {
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }

      // Enforce lockout before checking the code at all.
      const lockedUntilMs = data.locked_until ? new Date(data.locked_until).getTime() : 0
      if (lockedUntilMs > Date.now()) {
        const retryAfterSeconds = Math.ceil((lockedUntilMs - Date.now()) / 1000)
        return new Response(JSON.stringify({
          error: 'Too many attempts. Try again later.',
          locked: true,
          lockedUntil: new Date(lockedUntilMs).toISOString(),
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

      // Code provided but incorrect — track failures in a 30-min window.
      if (!constantTimeEqual(code, data.access_code)) {
        const WINDOW_MS = 30 * 60 * 1000
        const LOCK_MS = 60 * 60 * 1000
        const MAX_ATTEMPTS = 3

        const firstFailedMs = data.first_failed_at ? new Date(data.first_failed_at).getTime() : 0
        const windowActive = firstFailedMs > 0 && (Date.now() - firstFailedMs) < WINDOW_MS
        const newCount = windowActive ? (data.failed_attempts || 0) + 1 : 1
        const newFirstFailed = windowActive ? data.first_failed_at : new Date().toISOString()

        if (newCount >= MAX_ATTEMPTS) {
          const newLockedUntil = new Date(Date.now() + LOCK_MS).toISOString()
          await supabase
            .from('client_portals')
            .update({
              failed_attempts: newCount,
              first_failed_at: newFirstFailed,
              locked_until: newLockedUntil,
            })
            .eq('id', id)
          const retryAfterSeconds = Math.ceil(LOCK_MS / 1000)
          return new Response(JSON.stringify({
            error: 'Too many attempts. Try again later.',
            locked: true,
            lockedUntil: newLockedUntil,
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

        await supabase
          .from('client_portals')
          .update({
            failed_attempts: newCount,
            first_failed_at: newFirstFailed,
            locked_until: null,
          })
          .eq('id', id)

        return new Response(JSON.stringify({
          error: 'Invalid access code',
          attemptsRemaining: MAX_ATTEMPTS - newCount,
        }), {
          status: 403,
          headers: { ...cors, 'Content-Type': 'application/json' },
        })
      }

      // Code matched — clear failure state.
      if (data.failed_attempts || data.first_failed_at || data.locked_until) {
        await supabase
          .from('client_portals')
          .update({ failed_attempts: 0, first_failed_at: null, locked_until: null })
          .eq('id', id)
      }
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
