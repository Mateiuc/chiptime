CREATE OR REPLACE FUNCTION public.app_sync_keep_paid_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _ws uuid;
  _old_tasks jsonb := '[]'::jsonb;
  _tasks jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    _ws := OLD.workspace_id;
    IF jsonb_typeof(OLD.data -> 'tasks') = 'array' THEN
      _old_tasks := OLD.data -> 'tasks';
    END IF;
  ELSE
    _ws := NEW.workspace_id;
  END IF;

  -- Backend jobs (no signed-in user) and rows without a workspace are left alone.
  IF _uid IS NULL OR _ws IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.is_workspace_admin(_uid, _ws) THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.data) IS DISTINCT FROM 'object'
     OR jsonb_typeof(NEW.data -> 'tasks') IS DISTINCT FROM 'array' THEN
    RETURN NEW;
  END IF;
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
  BEFORE INSERT OR UPDATE ON public.app_sync
  FOR EACH ROW EXECUTE FUNCTION public.app_sync_keep_paid_status();