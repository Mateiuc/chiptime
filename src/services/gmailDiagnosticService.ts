import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { readDiagnosticPdfVin } from '@/lib/diagnosticPdfReader';

export interface InboxReport {
  id: string; file_name: string; received_at: string;
  status: 'pending' | 'unmatched' | 'error' | 'applied' | 'superseded';
  reason?: string; vin?: string; task_id?: string;
}
export interface SyncSummary { attached: number; skipped: number; unmatched: number; messages: number; stopped: boolean }
export async function inboxRequest<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('gmail-diagnostics', { body });
  if (error) {
    let message = error.message;
    if (error instanceof FunctionsHttpError) {
      try { const detail = await error.context.json(); message = detail.error || message; } catch { /* retain request failure */ }
    }
    throw new Error(message);
  }
  return data as T;
}
export const reportFile = (id: string) => inboxRequest<{ url: string }>({ action: 'file', id });
export const resolveReport = (id: string, vin: string | null, reason?: string, force = false) =>
  inboxRequest<{ status: InboxReport['status']; taskId?: string; reason?: string; alreadyApplied?: boolean }>({ action: 'resolve', id, vin, reason, force });

export async function syncDiagnosticInbox(sender: string, progress: (message: string) => void, shouldStop: () => boolean): Promise<SyncSummary> {
  const summary: SyncSummary = { attached: 0, skipped: 0, unmatched: 0, messages: 0, stopped: false };
  const processed = new Set<string>();
  const process = async (report: InboxReport) => {
    if (processed.has(report.id)) return;
    processed.add(report.id);
    if (report.status !== 'pending') { summary.unmatched++; return; }
    progress(`Reading ${report.file_name}…`);
    const { url } = await reportFile(report.id);
    const response = await fetch(url);
    if (!response.ok) throw new Error('The saved PDF could not be downloaded. Start Sync inbox again.');
    let result: { vin: string | null; reason?: string };
    try { result = await readDiagnosticPdfVin(new Uint8Array(await response.arrayBuffer())); }
    catch (error) { result = { vin: null, reason: error instanceof Error ? error.message : 'The PDF could not be read. Review it manually.' }; }
    const outcome = await resolveReport(report.id, result.vin, result.reason);
    if (outcome.status === 'applied') { if (outcome.alreadyApplied) summary.skipped++; else summary.attached++; }
    else if (outcome.status === 'superseded') summary.skipped++;
    else summary.unmatched++;
  };
  // Finish reports staged by a previous interrupted sync before searching the mailbox again.
  let cursor: string | undefined;
  for (;;) {
    const pending = await inboxRequest<{ reports: InboxReport[] }>({ action: 'pending', cursor });
    if (!pending.reports.length) break;
    for (const report of pending.reports) {
      if (shouldStop()) { summary.stopped = true; return summary; }
      await process(report); cursor = report.id;
    }
  }
  let pageToken: string | undefined;
  do {
    if (shouldStop()) { summary.stopped = true; break; }
    progress(`Checking emails from ${sender}… (${summary.messages} checked)`);
    const page = await inboxRequest<{ reports: InboxReport[]; skipped: number; messages: number; nextPageToken: string | null }>({ action: 'page', sender, pageToken });
    summary.skipped += page.skipped; summary.messages += page.messages;
    for (const report of page.reports) {
      if (shouldStop()) { summary.stopped = true; return summary; }
      await process(report);
    }
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return summary;
}
