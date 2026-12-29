import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3.25.76';
import { latestJobForVin, shouldReplace, pdfParts, parseGmailBatch, VIN_PATTERN, normalizeVin, type GmailPart } from './rules.ts';

const BASE = 'https://connector-gateway.lovable.dev/google_mail';
const MAX_BYTES = 25 * 1024 * 1024;
const Request = z.discriminatedUnion('action', [
  z.object({ action: z.literal('config') }),
  z.object({ action: z.literal('connection') }),
  z.object({ action: z.literal('sender'), sender: z.string().trim().email().max(254) }),
  z.object({ action: z.literal('page'), pageToken: z.string().max(2048).optional(), sender: z.string().email().max(254) }),
  z.object({ action: z.literal('pending'), cursor: z.string().uuid().optional() }),
  z.object({ action: z.literal('unmatched'), offset: z.number().int().min(0).max(1000000).default(0) }),
  z.object({ action: z.literal('file'), id: z.string().uuid() }),
  z.object({ action: z.literal('resolve'), id: z.string().uuid(), vin: z.string().regex(VIN_PATTERN).nullable(), reason: z.string().max(300).optional(), force: z.boolean().default(false) }),
]);
const reportFields = 'id,file_name,received_at,status,reason,vin,task_id';
const decode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const headers = { ...corsHeaders, 'Content-Type': 'application/json' };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  try {
    const bearer = req.headers.get('Authorization');
    if (!bearer?.startsWith('Bearer ')) return reply({ error: 'Sign in to use Sync inbox.' }, 401);
    const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: bearer } }, auth: { persistSession: false } });
    const { data: auth, error: authError } = await caller.auth.getUser(bearer.slice(7));
    if (authError || !auth.user) return reply({ error: 'Sign in to use Sync inbox.' }, 401);
    const { data: workspaceId, error: wsError } = await caller.rpc('user_primary_workspace', { _user_id: auth.user.id });
    if (wsError || !workspaceId) return reply({ error: 'Workspace access is required.' }, 403);
    const { data: isAdmin, error: roleError } = await caller.rpc('is_workspace_admin', { _user_id: auth.user.id, _workspace_id: workspaceId });
    if (roleError || !isAdmin) return reply({ error: 'Only workspace owners and admins can access the connected inbox.' }, 403);
    const input = Request.safeParse(await req.json());
    if (!input.success) return reply({ error: 'Invalid inbox request.', details: input.error.flatten() }, 400);
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    // There is one pre-provisioned workspace binding; other workspaces cannot claim the builder's mailbox.
    const { data: config, error: configError } = await admin.from('gmail_diagnostic_config').select('sender').eq('workspace_id', workspaceId).maybeSingle();
    if (configError) throw configError;
    if (!config) return reply({ error: 'Gmail is not connected to this workspace.' }, 403);
    const gatewayHeaders = () => {
      const key = Deno.env.get('GOOGLE_MAIL_API_KEY');
      const gatewayKey = Deno.env.get('LOVABLE_API_KEY');
      if (!key || !gatewayKey) throw new Error('Gmail is not connected. Connect Gmail in Lovable before syncing.');
      return { Authorization: `Bearer ${gatewayKey}`, 'X-Connection-Api-Key': key };
    };
    const gmail = async (path: string, init?: RequestInit) => {
      const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...gatewayHeaders(), ...(init?.headers || {}) } });
      if (!res.ok) {
        const details = await res.text();
        console.error('Gmail request failed', res.status, details);
        throw new Error(`Gmail request failed (${res.status}): ${details.slice(0, 500)}`);
      }
      return res;
    };
    const action = input.data;
    if (action.action === 'config') return reply({ sender: config.sender, connected: !!Deno.env.get('GOOGLE_MAIL_API_KEY') });
    if (action.action === 'connection') {
      if (!Deno.env.get('GOOGLE_MAIL_API_KEY')) return reply({ status: 'missing', email: null });
      const res = await fetch(`${BASE}/gmail/v1/users/me/profile`, { headers: gatewayHeaders() });
      if (!res.ok) {
        console.error('Gmail connection check failed', res.status, await res.text());
        return reply({ status: res.status === 401 ? 'expired' : 'unavailable', email: null });
      }
      const profile = await res.json();
      return reply({ status: 'connected', email: profile.emailAddress });
    }
    if (action.action === 'sender') {
      const { error } = await admin.from('gmail_diagnostic_config').update({ sender: action.sender.toLowerCase(), updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId);
      if (error) throw error;
      return reply({ sender: action.sender.toLowerCase() });
    }
    if (action.action === 'unmatched' || action.action === 'pending') {
      let query = admin.from('gmail_diagnostic_reports').select(reportFields, { count: 'exact' }).eq('workspace_id', workspaceId);
      if (action.action === 'pending') {
        query = query.eq('status', 'pending').eq('sender', config.sender).order('id').limit(10);
        if (action.cursor) query = query.gt('id', action.cursor);
      } else {
        query = query.in('status', ['unmatched', 'error']).order('received_at', { ascending: false }).order('id').range(action.offset, action.offset + 19);
      }
      const { data, error, count } = await query;
      if (error) throw error;
      return reply({ reports: data || [], count });
    }
    if (action.action === 'page') {
      if (action.sender.toLowerCase() !== config.sender.toLowerCase()) return reply({ error: 'The sender changed. Start Sync inbox again.' }, 409);
      // Inspect MIME types too: genuine PDFs need not have a .pdf filename.
      const params = new URLSearchParams({ q: `from:${config.sender} has:attachment`, maxResults: '5', includeSpamTrash: 'true' });
      if (action.pageToken) params.set('pageToken', action.pageToken);
      const listed = await (await gmail(`/gmail/v1/users/me/messages?${params}`)).json();
      const ids = (listed.messages || []).map((m: { id: string }) => m.id);
      if (!ids.length) return reply({ reports: [], skipped: 0, messages: 0, nextPageToken: null });
      const boundary = `gmail_${crypto.randomUUID()}`;
      const body = ids.map((id: string) => `--${boundary}\r\nContent-Type: application/http\r\n\r\nGET /gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full\r\n\r\n`).join('') + `--${boundary}--\r\n`;
      const batched = await gmail('/batch/gmail/v1', { method: 'POST', headers: { 'Content-Type': `multipart/mixed; boundary=${boundary}` }, body });
      const messages = parseGmailBatch(batched.headers.get('Content-Type') || '', await batched.text());
      if (messages.length !== ids.length) throw new Error('Gmail did not return every requested message. Start sync again.');
      const profile = await (await gmail('/gmail/v1/users/me/profile')).json();
      const reports = [];
      let skipped = 0;
      for (const message of messages) {
        const m = message as { id: string; internalDate: string; payload: GmailPart & { headers?: { name: string; value: string }[] } };
        const from = m.payload.headers?.find(h => h.name.toLowerCase() === 'from')?.value || '';
        const address = (/<([^>]+)>/.exec(from)?.[1] || from).trim().toLowerCase();
        if (address !== config.sender.toLowerCase()) { skipped++; continue; }
        const parts = pdfParts(m.payload);
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          const sourceKey = await hash(`${profile.emailAddress}\n${m.id}\n${part.partId || i}`);
          const { data: existing, error: existError } = await admin.from('gmail_diagnostic_reports').select(reportFields).eq('workspace_id', workspaceId).eq('source_key', sourceKey).maybeSingle();
          if (existError) throw existError;
          if (existing) { if (existing.status === 'pending') reports.push(existing); else skipped++; continue; }
          const name = (part.filename || 'diagnostic.pdf').slice(0, 200);
          const record = { workspace_id: workspaceId, source_key: sourceKey, message_id: m.id, file_name: name, sender: config.sender, received_at: new Date(Number(m.internalDate)).toISOString() };
          let storagePath = '';
          let failure: string | null = null;
          if ((part.body?.size || 0) > MAX_BYTES) failure = 'PDF exceeds the 25MB import limit.';
          else {
            let data = part.body?.data;
            if (!data && part.body?.attachmentId) data = (await (await gmail(`/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(part.body.attachmentId)}`)).json()).data;
            if (!data) failure = 'This attachment has no readable PDF data.';
            else {
              const bytes = decode(data);
              if (bytes.length > MAX_BYTES) failure = 'PDF exceeds the 25MB import limit.';
              else if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') failure = 'The attachment is not a valid PDF.';
              else {
                storagePath = `${workspaceId}/${sourceKey}/diagnostic.pdf`;
                const { error } = await admin.storage.from('diagnostic-inbox').upload(storagePath, bytes, { contentType: 'application/pdf', upsert: true });
                if (error) throw error;
              }
            }
          }
          const { data: saved, error: saveError } = await admin.from('gmail_diagnostic_reports').upsert({ ...record, storage_path: storagePath, status: failure ? 'error' : 'pending', reason: failure }, { onConflict: 'workspace_id,source_key', ignoreDuplicates: true }).select(reportFields).maybeSingle();
          if (saveError) throw saveError;
          if (saved) reports.push(saved);
        }
      }
      return reply({ reports, skipped, messages: ids.length, nextPageToken: listed.nextPageToken || null });
    }
    const { data: report, error: reportError } = await admin.from('gmail_diagnostic_reports').select('*').eq('workspace_id', workspaceId).eq('id', action.id).maybeSingle();
    if (reportError) throw reportError;
    if (!report) return reply({ error: 'Report not found in this workspace.' }, 404);
    if (action.action === 'file') {
      if (!report.storage_path) return reply({ error: report.reason || 'No PDF file is available.' }, 400);
      const { data, error } = await admin.storage.from('diagnostic-inbox').createSignedUrl(report.storage_path, 900);
      if (error) throw error;
      return reply({ url: data.signedUrl });
    }
    // Resolve uses only a scoped report and the latest cloud snapshot, never a client-supplied task or workspace.
    if (report.status === 'applied' && !action.force) return reply({ status: 'applied', taskId: report.task_id, alreadyApplied: true });
    const vin = action.vin ? normalizeVin(action.vin) : null;
    const setResult = async (status: string, reason: string | null, taskId?: string) => {
      const { error } = await admin.from('gmail_diagnostic_reports').update({ status, reason, vin, task_id: taskId || null, updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId).eq('id', report.id);
      if (error) throw error;
      return reply({ status, reason, taskId });
    };
    if (!vin) return await setResult('unmatched', action.reason || 'A single exact VIN could not be read inside this PDF.');
    if (!report.storage_path) return reply({ error: 'This report has no PDF to attach.' }, 400);
    const { data: pdf, error: pdfError } = await admin.storage.from('diagnostic-inbox').download(report.storage_path);
    if (pdfError || !pdf) throw pdfError || new Error('The saved report could not be downloaded.');
    for (let attempt = 0; attempt < 4; attempt++) {
      const { data: row, error } = await admin.from('app_sync').select('data,data_version').eq('workspace_id', workspaceId).maybeSingle();
      if (error) throw error;
      const snapshot = row?.data;
      if (!snapshot) return await setResult('unmatched', 'Save your cars and jobs to Cloud first.');
      const matched = latestJobForVin(snapshot.tasks || [], snapshot.vehicles || [], vin);
      if (!matched.task) return await setResult('unmatched', matched.reason!);
      const task = matched.task;
      if (task.diagnosticInboxId === report.id) return await setResult('applied', null, task.id);
      if (!action.force && !shouldReplace(task, report.received_at, report.source_key)) return await setResult('superseded', 'A newer email report is already attached to this job.', task.id);
      const path = `${workspaceId}/${task.id}/gmail-${report.id}.pdf`;
      const { error: uploadError } = await admin.storage.from('diagnostic-pdfs').upload(path, pdf, { contentType: 'application/pdf', upsert: true });
      if (uploadError) throw uploadError;
      const { data: signed, error: signError } = await admin.storage.from('diagnostic-pdfs').createSignedUrl(path, 900);
      if (signError || !signed) throw signError || new Error('Could not open the diagnostic report.');
      const tasks = snapshot.tasks.map((t: { id: string }) => t.id === task.id ? { ...t, diagnosticPdfPath: path, diagnosticPdfUrl: signed.signedUrl, diagnosticInboxId: report.id, diagnosticEmailReceivedAt: report.received_at, diagnosticEmailSourceKey: report.source_key } : t);
      const { data: updated, error: updateError } = await admin.from('app_sync').update({ data: { ...snapshot, tasks }, data_version: Number(row.data_version) + 1, updated_at: new Date().toISOString() }).eq('workspace_id', workspaceId).eq('data_version', row.data_version).select('data_version').maybeSingle();
      if (updateError) throw updateError;
      if (updated) return await setResult('applied', null, task.id);
    }
    return reply({ error: 'The job changed while importing. Start Sync inbox again; the report is safely saved.' }, 409);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The inbox operation could not be completed.';
    console.error('Gmail diagnostics failed:', message);
    return reply({ error: message }, 500);
  }
});
