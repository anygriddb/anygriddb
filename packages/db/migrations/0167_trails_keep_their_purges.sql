-- What leaves a trail says so on it (ADR 0154). The sign-in trail's purge
-- runs as the store's owner and writes what it took, under who chose the
-- retention, as the change trail's does (ADR 0119): the application no
-- longer deletes from it itself. A restore point made, deleted or ended is
-- on the change trail, as the rest of a base's structure is.
ALTER TYPE "public"."auth_action" ADD VALUE IF NOT EXISTS 'trail_purged';--> statement-breakpoint

CREATE FUNCTION ag_purge_auth_events(days integer, at_time timestamptz)
RETURNS TABLE (gone integer, chooser uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  kept text;
  cutoff timestamptz;
BEGIN
  IF days IS NULL OR days < 180 OR days > 365 OR at_time IS NULL THEN
    RAISE EXCEPTION 'Invalid purge';
  END IF;
  SELECT value #>> '{}', updated_by INTO kept, chooser
    FROM instance_settings WHERE key = 'authRetentionDays';
  -- Never less than the instance keeps: 365 days when nobody chose.
  IF days < coalesce(
    CASE WHEN kept ~ '^[0-9]{1,4}$' THEN kept::integer END, 365
  ) THEN
    gone := 0;
    chooser := NULL;
    RETURN NEXT;
    RETURN;
  END IF;
  cutoff := least(at_time, now()) - (days + 1) * interval '86400 seconds';
  DELETE FROM auth_events WHERE occurred_at < cutoff;
  GET DIAGNOSTICS gone = ROW_COUNT;
  IF gone > 0 THEN
    INSERT INTO auth_events (action, actor_id, detail)
    VALUES ('trail_purged', chooser, gone::text);
  END IF;
  RETURN NEXT;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION ag_purge_auth_events(integer, timestamptz) FROM PUBLIC;--> statement-breakpoint

CREATE TRIGGER audit_catalog
  AFTER INSERT OR UPDATE OR DELETE ON "restore_points"
  FOR EACH ROW
  EXECUTE FUNCTION audit_catalog();
