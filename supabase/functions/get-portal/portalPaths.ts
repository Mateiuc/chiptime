// Which stored files a client portal may hand out links for.
// A portal only ever links to files of the workspace that owns it; anything
// else written into the portal data is dropped, never signed.

/** How long a photo / report link from the portal keeps working. */
export const PORTAL_LINK_SECONDS = 15 * 60

export type PortalBucket = 'session-photos' | 'diagnostic-pdfs'

const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/

/** Storage path inside `bucket` for a portal entry, or null when the entry is not a file of that bucket. */
export function extractStoragePath(entry: unknown, bucket: PortalBucket): string | null {
  if (typeof entry !== 'string' || !entry) return null
  if (!/^https?:\/\//i.test(entry)) return entry
  const m = entry.match(new RegExp(`/storage/v1/object/(?:public|sign|authenticated)/${bucket}/([^?#]+)`, 'i'))
  if (!m) return null
  try { return decodeURIComponent(m[1]) } catch { return m[1] }
}

function splitClean(path: string): string[] | null {
  if (typeof path !== 'string' || !path || path.includes('\\')) return null
  const segs = path.split('/')
  for (const s of segs) {
    if (!s || s === '.' || s === '..') return null
  }
  return segs
}

/** Old files saved before workspaces existed: taskId/photoId.jpg, taskId/report.pdf */
export function isLegacyPath(path: string): boolean {
  const segs = splitClean(path)
  return !!segs && segs.length === 2
}

/**
 * Photo path the portal of `workspaceId` may link to:
 * - workspaceId/taskId/photo.jpg
 * - taskId/photo.jpg (old photos) only when that task belongs to the workspace
 */
export function isPortalPhotoPath(
  path: string,
  workspaceId: string | null | undefined,
  ownedTaskIds: ReadonlySet<string>,
): boolean {
  if (!workspaceId) return false
  const segs = splitClean(path)
  if (!segs || !segs.every((s) => SAFE_SEGMENT.test(s))) return false
  if (segs.length === 3) return segs[0] === workspaceId
  if (segs.length === 2) return ownedTaskIds.has(segs[0])
  return false
}

/**
 * Diagnostic report path the portal of `workspaceId` may link to:
 * - workspaceId/.../report.pdf
 * - taskId/report.pdf (old reports) only when that task or vehicle belongs to the workspace
 */
export function isPortalDiagnosticPath(
  path: string,
  workspaceId: string | null | undefined,
  ownedIds: ReadonlySet<string> = new Set(),
): boolean {
  if (!workspaceId) return false
  const segs = splitClean(path)
  if (!segs || segs.length < 2) return false
  if (segs.length === 2) return ownedIds.has(segs[0])
  return segs[0] === workspaceId
}
