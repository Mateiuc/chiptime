CREATE TABLE public.gmail_diagnostic_config (
 workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
 sender text NOT NULL CHECK (length(sender) BETWEEN 3 AND 254),
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.gmail_diagnostic_config TO authenticated;
GRANT UPDATE(sender, updated_at) ON public.gmail_diagnostic_config TO authenticated;
GRANT ALL ON public.gmail_diagnostic_config TO service_role;
ALTER TABLE public.gmail_diagnostic_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read inbox configuration" ON public.gmail_diagnostic_config FOR SELECT TO authenticated USING (public.is_workspace_admin(auth.uid(),workspace_id));
CREATE POLICY "Admins edit diagnostic sender" ON public.gmail_diagnostic_config FOR UPDATE TO authenticated USING (public.is_workspace_admin(auth.uid(),workspace_id)) WITH CHECK (public.is_workspace_admin(auth.uid(),workspace_id));
INSERT INTO public.gmail_diagnostic_config (workspace_id,sender) VALUES ('92b1ba2d-7935-4959-8a30-c55375779c88','mateiuc.c@gmail.com');
CREATE TABLE public.gmail_diagnostic_reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES public.gmail_diagnostic_config(workspace_id) ON DELETE CASCADE,
 source_key text NOT NULL,
 message_id text NOT NULL,
 file_name text NOT NULL,
 sender text NOT NULL,
 received_at timestamptz NOT NULL,
 storage_path text NOT NULL,
 vin text,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','unmatched','applied','superseded','error')),
 reason text,
 task_id text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,source_key)
);
CREATE INDEX gmail_diagnostic_reports_workspace_status_idx ON public.gmail_diagnostic_reports(workspace_id,status,created_at,id);
GRANT SELECT ON public.gmail_diagnostic_reports TO authenticated;
GRANT ALL ON public.gmail_diagnostic_reports TO service_role;
ALTER TABLE public.gmail_diagnostic_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read diagnostic imports" ON public.gmail_diagnostic_reports FOR SELECT TO authenticated USING(public.is_workspace_admin(auth.uid(),workspace_id));