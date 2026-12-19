// Payment buttons and shop branding on a client page belong to the shop admin.
// When a worker (not owner/admin) refreshes a client page, these fields are
// taken from the shop's saved settings / the page as the admin last published
// it, never from what the worker's device sent.

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

function put(target: Obj, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') delete target[key]
  else target[key] = value
}

const BRANDING: Array<[string, string]> = [
  ['logo', 'portalLogoUrl'],
  ['bgc', 'portalBgColor'],
  ['biz', 'portalBusinessName'],
  ['bgi', 'portalBgImageUrl'],
]

/**
 * @param payload      slim portal data sent by the worker's device
 * @param shopSettings `settings` from the workspace's shared data (admin-controlled)
 * @param existingData slim data of the already published page, if any
 */
export function keepAdminPortalFields(payload: unknown, shopSettings: unknown, existingData: unknown): unknown {
  if (!isObj(payload)) return payload
  const out: Obj = { ...payload }
  const s: Obj = isObj(shopSettings) ? shopSettings : {}

  const methods = Array.isArray(s.paymentMethods)
    ? s.paymentMethods
        .filter((m): m is Obj => isObj(m) && typeof m.label === 'string' && typeof m.url === 'string')
        .map((m) => (m.icon ? { l: m.label, u: m.url, i: m.icon } : { l: m.label, u: m.url }))
    : []
  put(out, 'pms', methods.length > 0 ? methods : undefined)
  put(out, 'pl', typeof s.paymentLink === 'string' ? s.paymentLink : undefined)
  put(out, 'plbl', typeof s.paymentLabel === 'string' ? s.paymentLabel : undefined)

  // Branding: keep what the published page already shows (it may be this
  // client's own branding); a brand-new page gets the shop's branding.
  const prev = isObj(existingData) ? existingData : null
  for (const [slimKey, settingKey] of BRANDING) {
    put(out, slimKey, prev ? prev[slimKey] : s[settingKey])
  }
  return out
}
