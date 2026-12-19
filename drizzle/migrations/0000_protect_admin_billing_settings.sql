DROP FUNCTION IF EXISTS public.claim_unclaimed_workspace();

CREATE OR REPLACE FUNCTION public.app_sync_keep_admin_settings()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _keys text[] := ARRAY[
    'defaultHourlyRate', 'defaultCloningRate', 'defaultProgrammingRate',
    'defaultAddKeyRate', 'defaultAllKeysLostRate',
    'paymentMethods', 'paymentLink', 'paymentLabel',
    'portalLogoUrl', 'portalBgColor', 'portalBusinessName', 'portalBgImageUrl'
  ];
  _k text;
  _old jsonb;
  _new jsonb;
BEGIN
  -- Backend jobs (no signed-in user) and rows without a workspace are left alone.
  IF _uid IS NULL OR OLD.workspace_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- Owners and admins may change billing settings.
  IF public.is_workspace_admin(_uid, OLD.workspace_id) THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.data) IS DISTINCT FROM 'object' THEN
    RETURN NEW;
  END IF;

  _old := CASE WHEN jsonb_typeof(OLD.data -> 'settings') = 'object' THEN OLD.data -> 'settings' ELSE '{}'::jsonb END;
  _new := CASE WHEN jsonb_typeof(NEW.data -> 'settings') = 'object' THEN NEW.data -> 'settings' ELSE '{}'::jsonb END;

  -- Everyone else: billing settings stay exactly as the admin last saved them.
  FOREACH _k IN ARRAY _keys LOOP
    IF _old ? _k THEN
      _new := jsonb_set(_new, ARRAY[_k], _old -> _k, true);
    ELSE
      _new := _new - _k;
    END IF;
  END LOOP;

  NEW.data := jsonb_set(NEW.data, '{settings}', _new, true);
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.app_sync_keep_admin_settings() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS app_sync_keep_admin_settings ON public.app_sync;
CREATE TRIGGER app_sync_keep_admin_settings
  BEFORE UPDATE ON public.app_sync
  FOR EACH ROW
  EXECUTE FUNCTION public.app_sync_keep_admin_settings();