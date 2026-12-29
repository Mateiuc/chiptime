import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Client, Settings, Task, Vehicle } from '@/types';

const native = vi.hoisted(() => ({ on: false }));
vi.mock('@capacitor/core', async (orig) => {
  const mod = await orig<typeof import('@capacitor/core')>();
  return { ...mod, Capacitor: { ...mod.Capacitor, isNativePlatform: () => native.on, getPlatform: () => 'web' } };
});
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: { writeFile: vi.fn(async () => ({})), getUri: vi.fn(async () => ({ uri: 'file:///bill.pdf' })) },
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ workspace: { role: 'owner' }, user: { id: 'u1' } }) }));
vi.mock('@/hooks/useNotifications', () => ({ useNotifications: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/billPdfRenderer', () => ({
  renderBillPdf: vi.fn(async () => ({ output: () => 'data:application/pdf;base64,AAAA' })),
}));
vi.mock('@/lib/billDiagnostic', () => ({ billWithDiagnostic: vi.fn(async () => ({ blob: new Blob(), attached: false })) }));

import { TaskCard } from '@/components/TaskCard';
import { renderBillPdf } from '@/lib/billPdfRenderer';

const settings: Settings = { defaultHourlyRate: 100 };
const client: Client = { id: 'c1', name: 'Ann', createdAt: new Date() };
const task: Task = {
  id: 't1', clientId: 'c1', vehicleId: 'v1', customerName: 'Ann', carVin: '', status: 'completed',
  totalTime: 0, needsFollowUp: false, sessions: [], createdAt: new Date(), importedSalary: 500,
};

async function shareMessage(deposit: number) {
  const vehicle: Vehicle = { id: 'v1', clientId: 'c1', vin: 'V1', make: 'Ford', prepaidAmount: deposit };
  render(
    <MemoryRouter>
      <TaskCard task={task} client={client} vehicle={vehicle} settings={settings}
        onMarkBilled={vi.fn()} onMarkPaid={vi.fn()} onRestartTimer={vi.fn()} />
    </MemoryRouter>
  );
  const menu = screen.getAllByRole('button').find(b => b.getAttribute('aria-haspopup') === 'menu')!;
  fireEvent.keyDown(menu, { key: 'Enter' });
  fireEvent.click(await screen.findByText('Generate Bill & Mark Billed'));
  return ((await screen.findByRole('textbox')) as HTMLTextAreaElement).value;
}

describe.each([['browser', false], ['phone app', true]])('shared bill message (%s)', (_name, isNative) => {
  beforeEach(() => {
    native.on = isNative;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it.each([
    [100, '$400'],
    [0, '$500'],
    [600, '$0'],
  ])('a 500 job with a deposit of %s asks for %s', async (deposit, expected) => {
    expect(await shareMessage(deposit)).toBe(`Hi Ann, your bill for Ford is ready.\nTotal: ${expected}\nThank you! - Chip`);
    // The PDF gets the same deposit, once (never more than the job costs).
    expect(vi.mocked(renderBillPdf).mock.lastCall![0].deposit).toBe(Math.min(deposit, 500));
  });
});
