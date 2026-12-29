import { describe, expect, it, vi, beforeEach } from 'vitest';
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), read: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock('@/lib/diagnosticPdfReader', () => ({ readDiagnosticPdfVin: mocks.read }));
import { syncDiagnosticInbox } from '../gmailDiagnosticService';
const VIN = 'WVWZZZ1JZXW000001';
const report = (id: string, status = 'pending') => ({ id, file_name: `${id}.pdf`, received_at: '2026-12-29', status });
beforeEach(() => { vi.resetAllMocks(); vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2]).buffer })); mocks.read.mockResolvedValue({ vin: VIN }); });
describe('manual Gmail inbox sync', () => {
  it('checks every Gmail page from the selected sender, resumes pending imports and does not process a repeated source twice', async () => {
    let pending = 0;
    const requests: Record<string, unknown>[] = [];
    mocks.invoke.mockImplementation(async (_: string, { body }: { body: Record<string, unknown> }) => {
      requests.push(body);
      if (body.action === 'pending') return { data: { reports: pending++ === 0 ? [report('pending1')] : [] } };
      if (body.action === 'page') return { data: body.pageToken ? { reports: [report('new2')], messages: 1, skipped: 3, nextPageToken: null } : { reports: [report('pending1'), report('new1')], messages: 5, skipped: 2, nextPageToken: 'next' } };
      if (body.action === 'file') return { data: { url: 'https://example.test/diagnostic.pdf' } };
      if (body.action === 'resolve') return { data: { status: 'applied' } };
      throw new Error('Unexpected request');
    });
    const result = await syncDiagnosticInbox('mateiuc.c@gmail.com', () => {}, () => false);
    expect(result).toEqual({ attached: 3, skipped: 5, unmatched: 0, messages: 6, stopped: false });
    expect(requests.filter(r => r.action === 'page')).toEqual([
      { action: 'page', sender: 'mateiuc.c@gmail.com', pageToken: undefined },
      { action: 'page', sender: 'mateiuc.c@gmail.com', pageToken: 'next' },
    ]);
    expect(requests.filter(r => r.action === 'resolve')).toHaveLength(3);
  });
  it('keeps unreadable PDFs unmatched rather than selecting a car or dropping the report', async () => {
    mocks.read.mockRejectedValue(new Error('Unreadable PDF'));
    mocks.invoke.mockImplementation(async (_: string, { body }: { body: Record<string, unknown> }) => ({ data:
      body.action === 'pending' ? { reports: [] } :
      body.action === 'page' ? { reports: [report('bad')], skipped: 0, messages: 1, nextPageToken: null } :
      body.action === 'file' ? { url: 'https://example.test/diagnostic.pdf' } : { status: 'unmatched' }
    }));
    const result = await syncDiagnosticInbox('sender@example.test', () => {}, () => false);
    expect(result.unmatched).toBe(1);
    expect(mocks.invoke).toHaveBeenCalledWith('gmail-diagnostics', { body: { action: 'resolve', id: 'bad', vin: null, reason: 'Unreadable PDF', force: false } });
  });
  it('counts a newer attached report as skipped and never requests forced replacement during automatic sync', async () => {
    mocks.invoke.mockImplementation(async (_: string, { body }: { body: Record<string, unknown> }) => ({ data:
      body.action === 'pending' ? { reports: [] } :
      body.action === 'page' ? { reports: [report('older')], skipped: 0, messages: 1, nextPageToken: null } :
      body.action === 'file' ? { url: 'https://example.test/diagnostic.pdf' } : { status: 'superseded' }
    }));
    const result = await syncDiagnosticInbox('sender@example.test', () => {}, () => false);
    expect(result.skipped).toBe(1);
    expect(mocks.invoke).toHaveBeenCalledWith('gmail-diagnostics', { body: { action: 'resolve', id: 'older', vin: VIN, reason: undefined, force: false } });
  });
  it('stops between reports without discarding staged PDFs', async () => {
    mocks.invoke.mockResolvedValue({ data: { reports: [report('still-pending')] } });
    const result = await syncDiagnosticInbox('sender@example.test', () => {}, () => true);
    expect(result.stopped).toBe(true);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });
});
