-- PostgreSQL looks a table's name up among the session's temporary tables
-- first, even before its own catalog, unless the path says where. A function
-- whose path did not could read, or write to, a session's table in place of
-- the instance's (ADR 0119). They come last in every function's path, as
-- they did in the owner's. A function written again keeps `pg_temp` there:
-- `runtime-role.integration.test.ts` reads every function's path.
ALTER FUNCTION ag_assert_field_column(text) SET search_path = pg_catalog, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_assert_table_name(text) SET search_path = pg_catalog, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_field_sql_type(text) SET search_path = pg_catalog, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_index_name(text, text, text) SET search_path = pg_catalog, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_refuse_while_converting() SET search_path = public, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_rights_changed() SET search_path = pg_catalog, public, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_role_owns_store(name) SET search_path = pg_catalog, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_row_positions(numeric, numeric, integer) SET search_path = public, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_stamp() SET search_path = public, pg_temp;--> statement-breakpoint
ALTER FUNCTION ag_uuidv7() SET search_path = pg_catalog, pg_temp;--> statement-breakpoint
ALTER FUNCTION audit_catalog() SET search_path = public, pg_temp;--> statement-breakpoint
ALTER FUNCTION audit_events_note_acting() SET search_path = public, pg_temp;--> statement-breakpoint
ALTER FUNCTION audit_record() SET search_path = public, pg_temp;--> statement-breakpoint
ALTER FUNCTION auth_events_guard() SET search_path = public, pg_temp;--> statement-breakpoint
ALTER FUNCTION prevent_audit_tampering() SET search_path = public, pg_temp;
