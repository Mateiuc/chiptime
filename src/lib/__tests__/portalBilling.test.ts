import { describe, expect, it } from 'vitest';
import { keepAdminPortalFields } from '../../../supabase/functions/sync-portal/portalBilling';

const shop = {
  defaultHourlyRate: 120,
  paymentMethods: [{ label: 'Zelle', url: 'https://shop.example/zelle' }],
  portalBusinessName: 'Chip EV',
};

describe('a worker cannot change payment buttons or branding on a client page', () => {
  it('replaces the worker payment links with the shop ones', () => {
    const out: any = keepAdminPortalFields(
      { v: [1], pms: [{ l: 'Pay me', u: 'https://worker.example' }], pl: 'https://worker.example', plbl: 'Pay' },
      shop,
      null,
    );
    expect(out.pms).toEqual([{ l: 'Zelle', u: 'https://shop.example/zelle' }]);
    expect(out.pl).toBeUndefined();
    expect(out.plbl).toBeUndefined();
    expect(out.v).toEqual([1]);
  });
  it('removes payment buttons when the shop has none', () => {
    const out: any = keepAdminPortalFields({ pms: [{ l: 'x', u: 'https://x' }] }, {}, null);
    expect('pms' in out).toBe(false);
  });
  it('keeps the branding already published on the page', () => {
    const out: any = keepAdminPortalFields({ biz: 'Worker Garage', logo: 'w.png' }, shop, { biz: 'Client Special', bgc: '#111' });
    expect(out.biz).toBe('Client Special');
    expect(out.bgc).toBe('#111');
    expect('logo' in out).toBe(false);
  });
  it('gives a new page the shop branding', () => {
    const out: any = keepAdminPortalFields({ biz: 'Worker Garage' }, shop, null);
    expect(out.biz).toBe('Chip EV');
  });
});
