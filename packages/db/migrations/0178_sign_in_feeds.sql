-- Each collector reads the sign-in trail after the last event it took (ADR
-- 0175): an event takes its transaction and its write order from the
-- database, as the other trails do (0177), and each collector keeps its
-- place. A collector down loses nothing; before, each event was a task of
-- its own, given up after a few seconds.
--
-- The columns come first and their defaults after, so that the trail is not
-- rewritten: the events already kept have neither. The transaction's column
-- comes before the order's, so that the owner's defaults take them in that
-- order too.
ALTER TABLE "auth_events" ADD COLUMN "xact_id" xid8;--> statement-breakpoint
ALTER TABLE "auth_events" ADD COLUMN "write_order" bigint;--> statement-breakpoint
ALTER TABLE "auth_events" ALTER COLUMN "xact_id" SET DEFAULT pg_current_xact_id();--> statement-breakpoint
ALTER TABLE "auth_events" ALTER COLUMN "write_order" SET DEFAULT nextval('audit_events_write_order_seq');--> statement-breakpoint
CREATE TRIGGER trail_take_order
  BEFORE INSERT ON "auth_events"
  FOR EACH ROW
  EXECUTE FUNCTION trail_take_order();--> statement-breakpoint
-- Neither changes once written: an event moved below a collector's place
-- would never reach it.
CREATE OR REPLACE FUNCTION "auth_events_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.occurred_at < now() - interval '180 days' THEN
      RETURN OLD;
    END IF;
  ELSIF NEW.id = OLD.id
    AND NEW.occurred_at = OLD.occurred_at
    AND NEW.action = OLD.action
    AND NEW.method IS NOT DISTINCT FROM OLD.method
    AND NEW.detail IS NOT DISTINCT FROM OLD.detail
    AND NEW.xact_id IS NOT DISTINCT FROM OLD.xact_id
    AND NEW.write_order IS NOT DISTINCT FROM OLD.write_order
    AND (NEW.user_id IS NULL OR NEW.user_id = OLD.user_id)
    AND (NEW.actor_id IS NULL OR NEW.actor_id = OLD.actor_id)
    AND (NEW.ip IS NULL OR NEW.ip = OLD.ip) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Auth events are append-only';
END;
$$;--> statement-breakpoint
-- Where each collector is: the last event it took, by its write order, and
-- the point it may reach once every transaction that could still write
-- below it has ended. Both start at the upgrade: every event written from
-- then on goes to a collector named. One not named forgets its place at
-- the next run, and one named later starts from that moment.
CREATE TABLE "sign_in_feeds" (
  "collector" text PRIMARY KEY CHECK ("collector" IN ('siem', 'syslog')),
  "sent_order" bigint NOT NULL,
  "horizon_order" bigint,
  "horizon_xact" xid8,
  -- Events from before the write order a collector was still waiting for
  -- at the upgrade: sent first, by their date then their id.
  "early_at" timestamptz,
  "early_id" uuid,
  "early_done" boolean NOT NULL DEFAULT true,
  "sent_at" timestamptz,
  "failed_at" timestamptz
);--> statement-breakpoint
INSERT INTO "sign_in_feeds" ("collector", "sent_order")
VALUES ('siem', 0), ('syslog', 0);--> statement-breakpoint
-- The events each collector was still waiting for, as tasks of their own,
-- leave from the trail instead, from the oldest one: an event already sent
-- after it may arrive again. The tasks go; no version runs them any more.
DO $$
DECLARE
  feed text;
  task text;
  oldest timestamptz;
BEGIN
  IF to_regclass('graphile_worker.jobs') IS NULL THEN
    RETURN;
  END IF;
  FOR feed, task IN VALUES ('siem', 'siem_event'), ('syslog', 'syslog_event') LOOP
    EXECUTE 'SELECT min(created_at) FROM graphile_worker.jobs
      WHERE task_identifier = $1 AND attempts < max_attempts'
      INTO oldest USING task;
    IF oldest IS NOT NULL THEN
      UPDATE "sign_in_feeds"
         SET "early_at" = oldest - interval '5 seconds', "early_done" = false
       WHERE "collector" = feed;
    END IF;
  END LOOP;
  EXECUTE 'SELECT graphile_worker.complete_jobs(array(
    SELECT id FROM graphile_worker.jobs
     WHERE task_identifier IN (''siem_event'', ''syslog_event'')))';
END $$;--> statement-breakpoint
-- The events in the order they were written. A long trail gets this index
-- beside the writes, after the start (`anygriddb database indexes`); a
-- short one gets it now.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth_events OFFSET 100000 LIMIT 1) THEN
    CREATE INDEX IF NOT EXISTS "auth_events_write_order"
      ON "auth_events" ("write_order") WHERE "write_order" IS NOT NULL;
  END IF;
END $$;
