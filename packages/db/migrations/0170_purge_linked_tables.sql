-- What a purge counts before it drops something (ADR 0119): the rows a
-- state seals (ADR 0124) that hold a value there. The junction of a link of
-- many rows to many has no state of its own: the rows it links are counted,
-- on each side by its own table's circuit. Since 0136 the state of the
-- junction itself was read, and no such link, nor a field, a table or a
-- base that has one, could be purged. A table that is gone holds nothing:
-- a table linked to itself names its junction twice.

-- The keys of the states that seal a table's rows.
CREATE FUNCTION ag_sealing_states(tbl text)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(array_agg(s.key), '{}')
    FROM status_states s
   WHERE s.seal
     AND s.circuit_id = coalesce(
       (SELECT c.id
          FROM status_circuits c
          JOIN data_tables t ON t.id = c.table_id
         WHERE t.physical_name = tbl),
       (SELECT c.id
          FROM status_circuits c
         WHERE c.table_id IS NULL AND c.key = 'compliance')
     );
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION ag_sealing_states(text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION ag_signed_rows_holding(tbl text, col text)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  rel regclass;
  held bigint := 0;
  linked bigint;
  side record;
BEGIN
  PERFORM ag_assert_table_name(tbl);
  IF col IS NOT NULL THEN
    PERFORM ag_assert_field_column(col);
  END IF;
  rel := to_regclass(format('public.%I', tbl));
  IF rel IS NULL THEN
    RETURN 0;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = rel AND attname = 'ag_status' AND NOT attisdropped
  ) THEN
    IF col IS NULL THEN
      EXECUTE format('SELECT count(*) FROM %s WHERE "ag_status" = ANY ($1)', rel)
        INTO held USING ag_sealing_states(tbl);
    ELSIF EXISTS (
      SELECT 1 FROM pg_attribute
       WHERE attrelid = rel AND attname = col AND NOT attisdropped
    ) THEN
      EXECUTE format(
        'SELECT count(*) FROM %s WHERE "ag_status" = ANY ($1) AND %I IS NOT NULL',
        rel, col
      ) INTO held USING ag_sealing_states(tbl);
    END IF;
    RETURN held;
  END IF;
  FOR side IN
    SELECT c.confrelid::regclass AS linked_table, r.relname AS name, a.attname AS col
      FROM pg_constraint c
      JOIN pg_class r ON r.oid = c.confrelid
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.conrelid = rel AND c.contype = 'f'
       AND EXISTS (
         SELECT 1 FROM pg_attribute s
          WHERE s.attrelid = c.confrelid AND s.attname = 'ag_status'
            AND NOT s.attisdropped
       )
  LOOP
    EXECUTE format(
      'SELECT count(*) FROM %s j JOIN %s r ON r."id" = j.%I WHERE r."ag_status" = ANY ($1)',
      rel, side.linked_table, side.col
    ) INTO linked USING ag_sealing_states(side.name);
    held := held + linked;
  END LOOP;
  RETURN held;
END;
$$;
