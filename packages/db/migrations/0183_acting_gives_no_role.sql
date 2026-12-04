-- An administrator acting as a person (ADR 0091) used that person's
-- right to manage a base's members for themselves: they invited their own
-- address, or gave a role to a group they belong to, and kept the role
-- once they stopped. While a transaction acts as someone, no role is now
-- written or changed for its author, by their account or a group of
-- theirs, and no invitation goes to the author's address. Taking a role
-- away is left as it was.
CREATE OR REPLACE FUNCTION ag_acting_gives_no_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  acting text := nullif(current_setting('anygrid.impersonated_user_id', true), '');
  author text := nullif(current_setting('anygrid.user_id', true), '');
BEGIN
  IF acting IS NULL OR author IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id::text = author
     OR (NEW.group_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM group_members gm
        WHERE gm.group_id = NEW.group_id AND gm.user_id::text = author
     )) THEN
    RAISE EXCEPTION 'Acting gives no role';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER ag_acting_gives_no_role
  BEFORE INSERT OR UPDATE ON attributions
  FOR EACH ROW EXECUTE FUNCTION ag_acting_gives_no_role();--> statement-breakpoint
CREATE OR REPLACE FUNCTION ag_acting_invites_no_author()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  acting text := nullif(current_setting('anygrid.impersonated_user_id', true), '');
  author text := nullif(current_setting('anygrid.user_id', true), '');
BEGIN
  IF acting IS NULL OR author IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM users u
     WHERE u.id::text = author AND lower(u.email) = lower(NEW.email)
  ) THEN
    RAISE EXCEPTION 'Acting gives no role';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER ag_acting_invites_no_author
  BEFORE INSERT ON invitations
  FOR EACH ROW EXECUTE FUNCTION ag_acting_invites_no_author();
