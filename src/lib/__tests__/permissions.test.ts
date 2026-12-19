import { describe, expect, it } from 'vitest';
import { canMarkPaid } from '../permissions';

describe('who can mark a job as paid', () => {
  it('owners and admins can', () => {
    expect(canMarkPaid('owner')).toBe(true);
    expect(canMarkPaid('admin')).toBe(true);
  });
  it('workers and signed-out people cannot', () => {
    expect(canMarkPaid('member')).toBe(false);
    expect(canMarkPaid(undefined)).toBe(false);
  });
});
