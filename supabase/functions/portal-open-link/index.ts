// Makes a new random portal link for a signed-in workspace member.
// Replaces the old ?preview=1 (which let anyone skip the PIN).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, handlePreflight } from '../_shared/cors.ts'
import { checkRateLimit } from '../_shared/ratelimit.ts'
import { makePortalLinkToken } from '../_shared/portalLink.ts'

Deno.serve(async (req) => {
  const pre = handlePreflight(req)
  if (pre) return pre
  const rl = await checkRateLimit(req, 'portal-open-link', { windowSec: 60, maxRequests: 60 })
  if (rl) return rl
  const cors = corsHeaders(req)
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) return json({ error: 'Unauthorized' }, 401)
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: userData, error: userErr } = await admin.auth.getUser(authHeader.replace('Bearer ', ''))
    if (userErr || !userData?.user) return json({ error: 'Unauthorized' }, 401)

    const { portalId } = await req.json().catch(() => ({}))
    if (!portalId || typeof portalId !== 'string') return json({ error: 'Missing portalId' }, 400)

    const { data: portal } = await admin
      .from('client_portals').select('id, workspace_id').eq('id', portalId).maybeSingle()
    if (!portal) return json({ error: 'Portal not found' }, 404)

    // Only people in the portal's own workspace get a link.
    const { data: member } = await admin
      .from('workspace_members').select('user_id')
      .eq('workspace_id', portal.workspace_id).eq('user_id', userData.user.id).maybeSingle()
    if (!member) return json({ error: 'Forbidden' }, 403)

    return json(await makePortalLinkToken(
      portal.id, userData.user.id, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    ))
  } catch (e) {
    console.error('portal-open-link error:', e)
    return json({ error: 'Internal server error' }, 500)
  }
})
