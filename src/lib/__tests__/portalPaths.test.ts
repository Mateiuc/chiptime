import { describe, expect, it } from 'vitest';
import {
  PORTAL_LINK_SECONDS,
  extractStoragePath,
  isPortalDiagnosticPath,
  isPortalPhotoPath,
} from '../../../supabase/functions/get-portal/portalPaths';

const WS = '92b1ba2d-7935-4959-8a30-c55375779c88';
const OTHER = '37b4b15e-cf70-4c56-9c86-13f3ad6336ab';
const owned = new Set(['task-1']);

describe('client portal only links to its own workspace files', () => {
  it('allows photos of the portal workspace', () => {
    expect(isPortalPhotoPath(`${WS}/task-9/p.jpg`, WS, owned)).toBe(true);
  });
  it('refuses photos of another workspace', () => {
    expect(isPortalPhotoPath(`${OTHER}/task-9/p.jpg`, WS, owned)).toBe(false);
  });
  it('allows old photos only for tasks the workspace owns', () => {
    expect(isPortalPhotoPath('task-1/p.jpg', WS, owned)).toBe(true);
    expect(isPortalPhotoPath('task-2/p.jpg', WS, owned)).toBe(false);
  });
  it('refuses path tricks', () => {
    expect(isPortalPhotoPath(`${WS}/../${OTHER}/p.jpg`, WS, owned)).toBe(false);
    expect(isPortalPhotoPath(`${WS}//p.jpg`, WS, owned)).toBe(false);
    expect(isPortalPhotoPath(`${WS}/a/b/p.jpg`, WS, owned)).toBe(false);
    expect(isPortalPhotoPath(`${WS}/task-9/p.jpg`, null, owned)).toBe(false);
  });
  it('allows diagnostic reports of the portal workspace only', () => {
    expect(isPortalDiagnosticPath(`${WS}/task-9/subaru report.pdf`, WS)).toBe(true);
    expect(isPortalDiagnosticPath(`${OTHER}/task-9/subaru.pdf`, WS)).toBe(false);
    expect(isPortalDiagnosticPath(`${WS}/../${OTHER}/x.pdf`, WS)).toBe(false);
    expect(isPortalDiagnosticPath('task-9/subaru.pdf', WS)).toBe(false);
    expect(isPortalDiagnosticPath('task-9/subaru.pdf', WS, owned)).toBe(false);
  });
  it('allows old reports only for tasks the workspace owns', () => {
    expect(isPortalDiagnosticPath('task-1/bm_x4.pdf', WS, owned)).toBe(true);
  });
  it('reads the path out of an old full link, so it gets the same check', () => {
    const url = `https://x.supabase.co/storage/v1/object/public/session-photos/${OTHER}/t/p.jpg?token=abc`;
    const path = extractStoragePath(url, 'session-photos');
    expect(path).toBe(`${OTHER}/t/p.jpg`);
    expect(isPortalPhotoPath(path!, WS, owned)).toBe(false);
    expect(extractStoragePath('https://example.com/a.jpg', 'session-photos')).toBeNull();
  });
  it('portal file links last 15 minutes', () => {
    expect(PORTAL_LINK_SECONDS).toBe(900);
  });
});
