import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Mail, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { inboxRequest, reportFile, resolveReport, syncDiagnosticInbox, InboxReport, SyncSummary } from '@/services/gmailDiagnosticService';
import { VIN_PATTERN } from '../../supabase/functions/gmail-diagnostics/rules';

interface GmailConnection { status: 'connected' | 'missing' | 'expired' | 'unavailable'; email: string | null }
const connectionProblem = {
  missing: 'No Gmail account is connected. Connect Gmail in Lovable.',
  expired: 'Gmail access has expired. Reconnect Gmail in Lovable.',
  unavailable: 'Gmail could not be reached. Try checking again.',
};
interface Props { allowSync?: boolean; blocked?: boolean; onImported?: () => Promise<void>; onBusyChange?: (busy: boolean) => void }
export function GmailDiagnostics({ allowSync = false, blocked = false, onImported, onBusyChange }: Props) {
  const { workspace } = useAuth();
  const cache = useQueryClient();
  const key = ['gmail-diagnostics', workspace?.id];
  const config = useQuery({ queryKey: [...key, 'config'], queryFn: () => inboxRequest<{ sender: string; connected: boolean }>({ action: 'config' }), retry: false });
  const connection = useQuery({ queryKey: [...key, 'connection'], queryFn: () => inboxRequest<GmailConnection>({ action: 'connection' }), retry: false });
  const [sender, setSender] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [summary, setSummary] = useState<SyncSummary | null>(null);
  const [offset, setOffset] = useState(0);
  const [assigning, setAssigning] = useState(false);
  const stop = useRef(false);
  const unmatched = useQuery({ queryKey: [...key, 'unmatched', offset], queryFn: () => inboxRequest<{ reports: InboxReport[]; count: number }>({ action: 'unmatched', offset }), enabled: allowSync && !!config.data, retry: false });
  const effectiveSender = sender ?? config.data?.sender ?? 'mateiuc.c@gmail.com';
  const senderSave = useMutation({ mutationFn: () => inboxRequest<{ sender: string }>({ action: 'sender', sender: effectiveSender.trim() }), onSuccess: async () => { setSender(null); await cache.invalidateQueries({ queryKey: [...key, 'config'] }); setMessage('Diagnostic sender saved.'); }, onError: error => setFailure(error.message) });
  const run = useMutation({ mutationFn: async () => {
    stop.current = false; setFailure(''); setSummary(null); onBusyChange?.(true);
    try { const result = await syncDiagnosticInbox(config.data!.sender, setMessage, () => stop.current); setSummary(result); return result; }
    finally {
      // Even partial imports may have been committed; reload the cloud before allowing another desktop Save.
      try { await onImported?.(); } finally { onBusyChange?.(false); await cache.invalidateQueries({ queryKey: key }); }
    }
  }, onSuccess: result => setMessage(result.stopped ? 'Stopped after the current report. Sync again to continue.' : 'Inbox sync finished.'), onError: error => { setFailure(error.message); setMessage('Some reports may already be attached. Remaining PDFs are saved for the next sync.'); } });
  const busy = run.isPending || senderSave.isPending || assigning;
  if (config.isPending) return <p role="status">Loading Gmail settings…</p>;
  if (config.error) return <p role="alert" className="text-destructive">{config.error.message}</p>;
  return <Card>
    <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Mail className="h-5 w-5" /> Gmail Diagnostic Reports</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">Checks all emails from this sender, reads the VIN inside each PDF, and replaces the report on the car’s most recent job. Older emails never replace a newer imported report.</p>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-border bg-background p-3">
        <div className="min-w-0" role="status" aria-label="Gmail connection">
          <p className="text-sm font-bold">Connected Gmail</p>
          {connection.isFetching ? <p className="text-sm text-muted-foreground">Checking connection…</p>
            : connection.error ? <p className="text-sm text-destructive">{connection.error.message}</p>
            : connection.data?.status === 'connected' ? <p className="flex items-center gap-1 break-all text-sm font-medium"><CheckCircle2 className="h-4 w-4 shrink-0" />{connection.data.email}</p>
            : connection.data && <p className="text-sm text-destructive">{connectionProblem[connection.data.status as keyof typeof connectionProblem]}</p>}
        </div>
        <Button variant="outline" size="sm" disabled={connection.isFetching} onClick={() => connection.refetch()}>Check connection</Button>
      </div>
      <div className="space-y-2">
        <Label htmlFor="diagnostic-sender">Diagnostic sender email</Label>
        <div className="flex gap-2">
          <Input id="diagnostic-sender" type="email" value={effectiveSender} disabled={busy} onChange={e => setSender(e.target.value)} />
          <Button variant="outline" disabled={busy || effectiveSender === config.data?.sender} onClick={() => { setFailure(''); senderSave.mutate(); }}>Save sender</Button>
        </div>
      </div>
      {allowSync ? <>
        <div className="flex items-center gap-2">
          <Button disabled={busy || blocked || !config.data?.connected || effectiveSender !== config.data.sender} onClick={() => run.mutate()}><RefreshCw className={`mr-2 h-4 w-4 ${run.isPending ? 'animate-spin' : ''}`} />{run.isPending ? 'Syncing inbox…' : 'Sync inbox'}</Button>
          {run.isPending && <Button variant="outline" onClick={() => { stop.current = true; setMessage('Finishing the current report before stopping…'); }}>Stop after this report</Button>}
        </div>
        {blocked && <p className="text-sm text-muted-foreground">Save your desktop changes to Cloud before syncing the inbox.</p>}
      </> : <p className="text-sm text-muted-foreground">Use Sync inbox in the desktop header to import reports. This sender setting saves separately from the other settings.</p>}
      {message && <p role="status" className="text-sm font-medium">{message}</p>}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      {summary && <p className="text-sm font-semibold">{summary.attached} attached / replaced · {summary.skipped} skipped · {summary.unmatched} need review · {summary.messages} emails checked</p>}
      {allowSync && <div className="space-y-3 border-t-2 pt-4">
        <h3 className="font-bold">Unmatched reports ({unmatched.data?.count ?? 0})</h3>
        {unmatched.isPending && <p role="status">Loading unmatched reports…</p>}
        {unmatched.error && <p role="alert" className="text-destructive">{unmatched.error.message}</p>}
        {unmatched.data?.reports.length === 0 && <p className="text-sm text-muted-foreground">No reports need review.</p>}
        {unmatched.data?.reports.map(report => <UnmatchedReport key={report.id} report={report} disabled={busy || blocked} onBusyChange={value => { setAssigning(value); onBusyChange?.(value); }} onAssigned={async () => { await onImported?.(); await cache.invalidateQueries({ queryKey: key }); }} />)}
        <div className="flex gap-2">
          {offset > 0 && <Button variant="outline" disabled={busy} onClick={() => setOffset(Math.max(0, offset - 20))}>Previous reports</Button>}
          {offset + (unmatched.data?.reports.length || 0) < (unmatched.data?.count || 0) && <Button variant="outline" disabled={busy} onClick={() => setOffset(offset + 20)}>More reports</Button>}
        </div>
      </div>}
    </CardContent>
  </Card>;
}
function UnmatchedReport({ report, disabled, onAssigned, onBusyChange }: { report: InboxReport; disabled: boolean; onAssigned: () => Promise<void>; onBusyChange: (busy: boolean) => void }) {
  const [vin, setVin] = useState(report.vin || '');
  const [error, setError] = useState('');
  const open = useMutation({ mutationFn: async () => { const { url } = await reportFile(report.id); window.open(url, '_blank', 'noopener,noreferrer'); }, onError: err => setError(err.message) });
  const assign = useMutation({ mutationFn: async () => {
    setError(''); onBusyChange(true);
    try {
      const result = await resolveReport(report.id, vin.trim().toUpperCase(), undefined, true);
      if (result.status !== 'applied') throw new Error(result.reason || 'Could not match this VIN to a saved job.');
    } finally {
      // Reload even after a response error: the task patch may already have committed.
      try { await onAssigned(); } finally { onBusyChange(false); }
    }
  }, onError: err => setError(err.message) });
  return <div className="space-y-2 rounded-lg border-2 border-border bg-background p-3">
    <div className="flex justify-between items-start gap-2"><div className="min-w-0"><p className="font-semibold break-words">{report.file_name}</p><p className="text-xs text-muted-foreground">{new Date(report.received_at).toLocaleDateString()} · {report.reason}</p></div><Button variant="outline" size="sm" disabled={open.isPending} onClick={() => open.mutate()}>View PDF</Button></div>
    <div className="flex gap-2"><Input aria-label={`VIN for ${report.file_name}`} placeholder="Exact 17-character VIN" value={vin} maxLength={17} onChange={e => setVin(e.target.value.toUpperCase())} disabled={disabled || assign.isPending} /><Button disabled={disabled || assign.isPending || !VIN_PATTERN.test(vin.trim().toUpperCase())} onClick={() => assign.mutate()}>Attach to latest job</Button></div>
    <p className="text-xs text-muted-foreground">Attaching manually replaces that job’s current diagnostic PDF.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
