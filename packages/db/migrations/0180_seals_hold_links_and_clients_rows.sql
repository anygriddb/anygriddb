-- What the role the application signs in as could still do to a sealed row
-- without an event (ADR 0119, 0180): change its many-to-many links, which are
-- no column of the row and pass by the row trigger, and take a client's row
-- out of its seal by changing or removing the entry that holds it.

-- A link of a sealed row comes and goes no more than its values do, on each
-- side that shows it: the side whose field made the link, always; the other,
-- unless the catalog says the link is one-way. The catalog is the
-- application's to write, so it is believed only when it takes the other
-- side's field away, a change its own trail keeps. A row in its table's first
-- state takes its links there, as it took its values: the application gives
-- a new row its links once the row is made. Statement by statement, so an
-- import of many links asks each side once.
CREATE FUNCTION ag_hold_links()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  one_way boolean;
  side record;
  sealing text[];
  held boolean;
BEGIN
  SELECT coalesce(bool_and(r.inverse_column_id IS NULL), false)
    INTO one_way
    FROM relations r
   WHERE r.junction_name = TG_TABLE_NAME;
  FOR side IN
    SELECT a.attname AS col, format('%I.%I', n.nspname, t.relname) AS linked,
           t.relname AS name
      FROM pg_constraint k
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      JOIN pg_class t ON t.oid = k.confrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE k.conrelid = TG_RELID AND k.contype = 'f'
       AND a.attname IN ('left_id', 'right_id')
  LOOP
    CONTINUE WHEN side.col = 'right_id' AND one_way;
    SELECT coalesce(array_agg(s.key), '{}')
      INTO sealing
      FROM status_states s
     WHERE s.seal AND NOT s.is_initial
       AND s.circuit_id = coalesce(
         (SELECT c.id
            FROM status_circuits c
            JOIN data_tables d ON d.id = c.table_id
           WHERE d.physical_name = side.name AND d.storage = 'native'),
         (SELECT c.id
            FROM status_circuits c
           WHERE c.table_id IS NULL AND c.key = 'compliance')
       );
    CONTINUE WHEN cardinality(sealing) = 0;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
      EXECUTE format(
        'SELECT EXISTS (SELECT 1 FROM ag_new j JOIN %s r ON r."id" = j.%I WHERE r."ag_status" = ANY ($1))',
        side.linked, side.col
      ) INTO held USING sealing;
      IF held THEN
        RAISE EXCEPTION 'Row locked';
      END IF;
    END IF;
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
      EXECUTE format(
        'SELECT EXISTS (SELECT 1 FROM ag_old j JOIN %s r ON r."id" = j.%I WHERE r."ag_status" = ANY ($1))',
        side.linked, side.col
      ) INTO held USING sealing;
      IF held THEN
        RAISE EXCEPTION 'Row locked';
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;--> statement-breakpoint
-- The owner's alone: a junction is the owner's, and so is its trigger.
CREATE FUNCTION ag_hold_junction(junction regclass)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  EXECUTE format(
    'CREATE TRIGGER ag_hold_links_insert AFTER INSERT ON %s REFERENCING NEW TABLE AS ag_new FOR EACH STATEMENT EXECUTE FUNCTION ag_hold_links()',
    junction
  );
  EXECUTE format(
    'CREATE TRIGGER ag_hold_links_update AFTER UPDATE ON %s REFERENCING OLD TABLE AS ag_old NEW TABLE AS ag_new FOR EACH STATEMENT EXECUTE FUNCTION ag_hold_links()',
    junction
  );
  EXECUTE format(
    'CREATE TRIGGER ag_hold_links_delete AFTER DELETE ON %s REFERENCING OLD TABLE AS ag_old FOR EACH STATEMENT EXECUTE FUNCTION ag_hold_links()',
    junction
  );
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION ag_create_junction(junction text, left_table text, right_table text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM ag_assert_table_name(junction);
  PERFORM ag_assert_table_name(left_table);
  PERFORM ag_assert_table_name(right_table);
  EXECUTE format(
    'CREATE TABLE %I ("left_id" uuid NOT NULL REFERENCES %I ("id") ON DELETE CASCADE, '
    || '"right_id" uuid NOT NULL REFERENCES %I ("id") ON DELETE CASCADE, '
    || 'PRIMARY KEY ("left_id", "right_id"))',
    junction, left_table, right_table
  );
  EXECUTE format('CREATE INDEX %I ON %I ("right_id")', ag_index_name(junction, 'right_id', 'ix'), junction);
  PERFORM ag_hold_junction(format('public.%I', junction)::regclass);
END;
$$;--> statement-breakpoint
-- Every junction there is: a table of two keys, each to a table of rows.
DO $$
DECLARE
  junction regclass;
BEGIN
  FOR junction IN
    SELECT c.oid::regclass
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND pg_has_role(c.relowner, 'USAGE')
       AND (
         SELECT count(DISTINCT a.attname)
           FROM pg_constraint k
           JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
           JOIN pg_attribute s ON s.attrelid = k.confrelid AND s.attname = 'ag_status'
                              AND NOT s.attisdropped
          WHERE k.conrelid = c.oid AND k.contype = 'f'
            AND a.attname IN ('left_id', 'right_id')
       ) = 2
       AND NOT EXISTS (
         SELECT 1 FROM pg_trigger t
          WHERE t.tgrelid = c.oid AND t.tgname = 'ag_hold_links_insert'
       )
  LOOP
    PERFORM ag_hold_junction(junction);
  END LOOP;
END;
$$;--> statement-breakpoint

-- A client's row is sealed by its entry here: a state that seals, the values
-- sealed and their fingerprint (ADR 0033, 0137). A sealed entry now changes,
-- or goes, only in a transaction that writes the row's step on its trail,
-- which the role cannot take back; or with its table, whose removal is on
-- the change trail. Asked at the commit, once the step's event is written.
-- An entry still being sealed holds no fingerprint yet: a step that stopped
-- there goes back without one.
CREATE FUNCTION ag_hold_seals()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND NOT EXISTS (SELECT 1 FROM data_tables t WHERE t.id = OLD.table_id) THEN
    RETURN NULL;
  END IF;
  IF EXISTS (
    SELECT 1
      FROM external_status_events e
     WHERE e.table_id = OLD.table_id AND e.row_id = OLD.row_id
       AND e.action IN ('submit', 'lock', 'unlock', 'sign', 'transition', 'resealed')
       AND e.xmin = pg_current_xact_id()::xid
  ) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'Row locked';
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ag_hold_seals_update
  AFTER UPDATE ON "external_statuses"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    OLD.fingerprint IS NOT NULL AND (
      NEW.table_id IS DISTINCT FROM OLD.table_id
      OR NEW.row_id IS DISTINCT FROM OLD.row_id
      OR NEW.status IS DISTINCT FROM OLD.status
      OR NEW.sealed IS DISTINCT FROM OLD.sealed
      OR NEW.fingerprint IS DISTINCT FROM OLD.fingerprint
      OR NEW.sealed_at IS DISTINCT FROM OLD.sealed_at
      OR NEW.seal_format IS DISTINCT FROM OLD.seal_format
    )
  )
  EXECUTE FUNCTION ag_hold_seals();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ag_hold_seals_delete
  AFTER DELETE ON "external_statuses"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD.fingerprint IS NOT NULL)
  EXECUTE FUNCTION ag_hold_seals();
