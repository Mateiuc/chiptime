-- 1. Rules that use the membership helpers apply to signed-in users only.
ALTER POLICY "Members can view their workspaces" ON public.workspaces TO authenticated;
ALTER POLICY "Users can view members of their workspaces" ON public.workspace_members TO authenticated;
ALTER POLICY "Admins can view invites of their workspaces" ON public.workspace_invites TO authenticated;
ALTER POLICY "Admins can delete invites" ON public.workspace_invites TO authenticated;
ALTER POLICY "Members can read their workspace sync" ON public.app_sync TO authenticated;
ALTER POLICY "Members can insert their workspace sync" ON public.app_sync TO authenticated;
ALTER POLICY "Members can update their workspace sync" ON public.app_sync TO authenticated;

-- 2. Only an owner can create an invite that gives ownership.
ALTER POLICY "Admins can create invites" ON public.workspace_invites TO authenticated
  WITH CHECK (
    public.is_workspace_admin(auth.uid(), workspace_id)
    AND created_by = auth.uid()
    AND (
      role <> 'owner'::public.workspace_role
      OR EXISTS (
        SELECT 1 FROM public.workspace_members m
        WHERE m.workspace_id = workspace_invites.workspace_id
          AND m.user_id = auth.uid()
          AND m.role = 'owner'::public.workspace_role
      )
    )
  );

-- 3. Membership helpers: callers may only ask about themselves; no signed-out access.
CREATE OR REPLACE FUNCTION public.is_workspace_member(_user_id uuid, _workspace_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (coalesce(_user_id = auth.uid(), false) OR coalesce(auth.role() = 'service_role', false))
    AND EXISTS (
      SELECT 1 FROM public.workspace_members
      WHERE user_id = _user_id AND workspace_id = _workspace_id
    );
$function$;

CREATE OR REPLACE FUNCTION public.is_workspace_admin(_user_id uuid, _workspace_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (coalesce(_user_id = auth.uid(), false) OR coalesce(auth.role() = 'service_role', false))
    AND EXISTS (
      SELECT 1 FROM public.workspace_members
      WHERE user_id = _user_id AND workspace_id = _workspace_id
        AND role IN ('owner', 'admin')
    );
$function$;

CREATE OR REPLACE FUNCTION public.shares_workspace(_a uuid, _b uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (coalesce(_a = auth.uid(), false) OR coalesce(_b = auth.uid(), false)
          OR coalesce(auth.role() = 'service_role', false))
    AND EXISTS (
      SELECT 1
      FROM public.workspace_members ma
      JOIN public.workspace_members mb ON ma.workspace_id = mb.workspace_id
      WHERE ma.user_id = _a AND mb.user_id = _b
    );
$function$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE roles && array['public', 'anon']::name[]
      AND concat(qual, ' ', with_check) ~ '(is_workspace_member|is_workspace_admin|shares_workspace)\('
  ) THEN
    RAISE EXCEPTION 'a policy that calls a membership helper still applies to anon';
  END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.is_workspace_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_workspace_admin(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.shares_workspace(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_workspace_member(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_workspace_admin(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.shares_workspace(uuid, uuid) TO authenticated, service_role;

-- 4. Only owners and admins can turn a job into "paid".
CREATE OR REPLACE FUNCTION public.app_sync_keep_paid_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _old_tasks jsonb;
  _tasks jsonb;
BEGIN
  -- Backend jobs (no signed-in user) and rows without a workspace are left alone.
  IF _uid IS NULL OR OLD.workspace_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.is_workspace_admin(_uid, OLD.workspace_id) THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.data) IS DISTINCT FROM 'object'
     OR jsonb_typeof(NEW.data -> 'tasks') IS DISTINCT FROM 'array' THEN
    RETURN NEW;
  END IF;

  _old_tasks := CASE WHEN jsonb_typeof(OLD.data -> 'tasks') = 'array' THEN OLD.data -> 'tasks' ELSE '[]'::jsonb END;
  IF NEW.data -> 'tasks' = _old_tasks THEN
    RETURN NEW;
  END IF;

  -- A job a worker sends as paid keeps the status it had before
  -- (a job that is new to the server becomes "completed").
  SELECT coalesce(jsonb_agg(
           CASE
             WHEN n.t ->> 'status' = 'paid' AND o.status IS DISTINCT FROM 'paid'
               THEN (n.t - 'paidAt' - 'depositApplied')
                    || jsonb_build_object('status', coalesce(o.status, 'completed'))
             ELSE n.t
           END
           ORDER BY n.ord), '[]'::jsonb)
    INTO _tasks
    FROM jsonb_array_elements(NEW.data -> 'tasks') WITH ORDINALITY AS n(t, ord)
    LEFT JOIN (
      SELECT DISTINCT ON (t ->> 'id') t ->> 'id' AS id, t ->> 'status' AS status
      FROM jsonb_array_elements(_old_tasks) AS t
      WHERE t ->> 'id' IS NOT NULL
      ORDER BY t ->> 'id', (coalesce(t ->> 'status', '') = 'paid') DESC
    ) o ON o.id = n.t ->> 'id';

  NEW.data := jsonb_set(NEW.data, '{tasks}', _tasks, true);
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.app_sync_keep_paid_status() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS app_sync_keep_paid_status ON public.app_sync;
CREATE TRIGGER app_sync_keep_paid_status
  BEFORE UPDATE ON public.app_sync
  FOR EACH ROW EXECUTE FUNCTION public.app_sync_keep_paid_status();

-- 5. Wrong client-page PIN tries, counted per network address.
CREATE TABLE public.portal_pin_failures (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  portal_id text NOT NULL REFERENCES public.client_portals(id) ON DELETE CASCADE,
  ip text NOT NULL,
  tried_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.portal_pin_failures TO service_role;
ALTER TABLE public.portal_pin_failures ENABLE ROW LEVEL SECURITY;
CREATE INDEX portal_pin_failures_portal_tried_idx ON public.portal_pin_failures (portal_id, tried_at DESC);

-- Checks whether this address may try a PIN on this client page and, with
-- _consume, counts the try (removed again by portal_pin_clear when it was right).
-- 3 wrong tries per address per hour; 15 per hour over all addresses as a
-- safety net against guessing a PIN from many addresses.
CREATE OR REPLACE FUNCTION public.portal_pin_attempt(_portal_id text, _ip text, _consume boolean)
 RETURNS TABLE(allowed boolean, attempts_remaining integer, locked_until timestamptz)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _per_ip constant int := 3;
  _per_portal constant int := 15;
  _since timestamptz := now() - interval '1 hour';
  _ip_times timestamptz[];
  _all_times timestamptz[];
  _ip_n int;
  _all_n int;
  _lock timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('portal-pin:' || _portal_id, 0));

  IF _consume THEN
    DELETE FROM public.portal_pin_failures WHERE tried_at < now() - interval '1 day';
  END IF;

  SELECT array_agg(f.tried_at ORDER BY f.tried_at DESC) INTO _ip_times
    FROM public.portal_pin_failures f
    WHERE f.portal_id = _portal_id AND f.ip = _ip AND f.tried_at > _since;
  SELECT array_agg(f.tried_at ORDER BY f.tried_at DESC) INTO _all_times
    FROM public.portal_pin_failures f
    WHERE f.portal_id = _portal_id AND f.tried_at > _since;
  _ip_n := coalesce(array_length(_ip_times, 1), 0);
  _all_n := coalesce(array_length(_all_times, 1), 0);

  IF _ip_n >= _per_ip THEN
    _lock := _ip_times[_per_ip] + interval '1 hour';
  END IF;
  IF _all_n >= _per_portal THEN
    _lock := greatest(_lock, _all_times[_per_portal] + interval '1 hour');
  END IF;
  IF _lock IS NOT NULL THEN
    RETURN QUERY SELECT false, 0, _lock;
    RETURN;
  END IF;

  IF NOT _consume THEN
    RETURN QUERY SELECT true, _per_ip - _ip_n, NULL::timestamptz;
    RETURN;
  END IF;

  INSERT INTO public.portal_pin_failures (portal_id, ip) VALUES (_portal_id, _ip);

  -- When this try turns out wrong: the time until which the address is blocked.
  IF _ip_n + 1 >= _per_ip THEN
    _lock := coalesce(_ip_times[_per_ip - 1], now()) + interval '1 hour';
  END IF;
  IF _all_n + 1 >= _per_portal THEN
    _lock := greatest(_lock, coalesce(_all_times[_per_portal - 1], now()) + interval '1 hour');
  END IF;
  RETURN QUERY SELECT true, greatest(0, _per_ip - _ip_n - 1), _lock;
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_pin_clear(_portal_id text, _ip text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  DELETE FROM public.portal_pin_failures WHERE portal_id = _portal_id AND ip = _ip;
$function$;

REVOKE EXECUTE ON FUNCTION public.portal_pin_attempt(text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.portal_pin_clear(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_pin_attempt(text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.portal_pin_clear(text, text) TO service_role;

COMMENT ON COLUMN public.client_portals.failed_attempts IS 'DEPRECATED: replaced by portal_pin_failures (per address)';
COMMENT ON COLUMN public.client_portals.first_failed_at IS 'DEPRECATED: replaced by portal_pin_failures (per address)';
COMMENT ON COLUMN public.client_portals.locked_until IS 'DEPRECATED: replaced by portal_pin_failures (per address)';