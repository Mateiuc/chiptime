import { describe, expect, it } from 'vitest';
import {
  SHOP_LINK_SECONDS,
  checkPortalLinkToken,
  makePortalLinkToken,
} from '../../../supabase/functions/_shared/portalLink';

const SECRET = 'test-secret';
const USER = '11111111-2222-3333-4444-555555555555';
const T0 = 1_800_000_000_000;

describe('shop link to a client page', () => {
  it('lasts 15 minutes and names the team member it was made for', async () => {
    expect(SHOP_LINK_SECONDS).toBe(900);
    const { token } = await makePortalLinkToken('abc123', USER, SECRET, T0);
    expect(await checkPortalLinkToken(token, 'abc123', SECRET, T0 + 14 * 60 * 1000)).toBe(USER);
    expect(await checkPortalLinkToken(token, 'abc123', SECRET, T0 + 15 * 60 * 1000 + 1)).toBeNull();
  });

  it('does not open another client page or a changed link', async () => {
    const { token } = await makePortalLinkToken('abc123', USER, SECRET, T0);
    expect(await checkPortalLinkToken(token, 'other', SECRET, T0)).toBeNull();
    expect(await checkPortalLinkToken(token.slice(0, -2) + 'xx', 'abc123', SECRET, T0)).toBeNull();
    expect(await checkPortalLinkToken(token, 'abc123', 'another-secret', T0)).toBeNull();
    expect(await checkPortalLinkToken(null, 'abc123', SECRET, T0)).toBeNull();
  });
});
