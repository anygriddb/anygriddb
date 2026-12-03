-- The copy of the change trail carries the four trails beside it (ADR
-- 0174): the signatures, and for a client's table its writes, what became
-- of each, and its rows' steps and seals. Each takes its write order from
-- the change trail's sequence, and its transaction, as an event does.
--
-- One function gives both to the five, the transaction first: an order
-- taken by a transaction no snapshot sees yet could fall below a horizon
-- already noted (ADR 0120). A role that does not own the store gets both
-- whatever its insert said; the owner keeps what it writes, so that a
-- restore brings each row's own.
CREATE FUNCTION trail_take_order()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT ag_role_owns_store(current_user) THEN
    NEW.xact_id := pg_current_xact_id();
    NEW.write_order := nextval('audit_events_write_order_seq');
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER audit_events_take_order ON audit_events;--> statement-breakpoint
DROP FUNCTION audit_events_take_order();--> statement-breakpoint
CREATE TRIGGER trail_take_order
  BEFORE INSERT ON audit_events
  FOR EACH ROW
  EXECUTE FUNCTION trail_take_order();--> statement-breakpoint
-- The columns come first and their defaults after, so that no trail is
-- rewritten: the rows already kept have neither, and leave with the early
-- events. The transaction's column comes before the order's, so that the
-- owner's defaults take them in that order too.
DO $$
DECLARE
  trail text;
BEGIN
  FOREACH trail IN ARRAY ARRAY['row_signatures', 'external_writes',
    'external_write_steps', 'external_status_events'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN "xact_id" xid8', trail);
    EXECUTE format('ALTER TABLE %I ADD COLUMN "write_order" bigint', trail);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "xact_id" SET DEFAULT pg_current_xact_id()', trail);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "write_order" SET DEFAULT nextval(''audit_events_write_order_seq'')', trail);
    EXECUTE format('CREATE TRIGGER trail_take_order BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION trail_take_order()', trail);
  END LOOP;
END $$;--> statement-breakpoint
-- A write's step had no id of its own: the steps already kept get one, the
-- table rewritten once (two or three short rows a write).
ALTER TABLE "external_write_steps" ADD COLUMN "id" uuid NOT NULL DEFAULT gen_random_uuid();--> statement-breakpoint
CREATE UNIQUE INDEX "external_write_steps_id" ON "external_write_steps" ("id");--> statement-breakpoint
-- The copy sends its early events again, over the five trails, so that
-- the four trails' rows from before leave too: an event of the change
-- trail may reach a collector twice; none is missing (ADR 0121).
UPDATE "trail_shipping"
   SET "early_done" = false, "early_at" = NULL, "early_id" = NULL
 WHERE "id";--> statement-breakpoint
-- The indexes the copy reads them by: a short trail gets them here, a long
-- one beside the writes, after the start (`anygriddb database indexes`).
DO $$
DECLARE
  trail text;
  written text;
  short boolean;
BEGIN
  FOR trail, written IN VALUES ('row_signatures', 'signed_at'),
    ('external_writes', 'requested_at'), ('external_write_steps', 'at'),
    ('external_status_events', 'at') LOOP
    EXECUTE format('SELECT NOT EXISTS (SELECT 1 FROM %I OFFSET 100000 LIMIT 1)', trail)
      INTO STRICT short;
    IF short THEN
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I ("write_order") WHERE "write_order" IS NOT NULL',
        trail || '_write_order', trail);
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (%I, "id") WHERE "write_order" IS NULL',
        trail || '_early', trail, written);
    END IF;
  END LOOP;
END $$;
