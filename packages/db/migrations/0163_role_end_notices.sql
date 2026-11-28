-- A notice before a role ends (ADR 0148): a week before its end, once for
-- that end, to whom the role is given and to whoever may change it. A
-- person event of its own, which each person chooses how to hear; the
-- pass keeps which end it told, so an end changed is told again.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'role_ending';

ALTER TABLE "notification_defaults"
  DROP CONSTRAINT "notification_defaults_event",
  ADD CONSTRAINT "notification_defaults_event" CHECK (
    "event" IN (
      'mention',
      'reply',
      'assigned',
      'automation',
      'webhook_disabled',
      'row_changed',
      'role_given',
      'owner_named',
      'role_ending',
      'account_locked',
      'admin_access',
      'acting_as',
      'password_changed',
      'factors_removed',
      'sso_linked',
      'locked',
      'inactive_soon',
      'inactive_disabled'
    )
  );

ALTER TABLE "notification_preferences"
  DROP CONSTRAINT "notification_preferences_event",
  ADD CONSTRAINT "notification_preferences_event" CHECK (
    "event" IN (
      'mention',
      'reply',
      'assigned',
      'automation',
      'webhook_disabled',
      'row_changed',
      'role_given',
      'owner_named',
      'role_ending',
      'account_locked',
      'admin_access',
      'acting_as',
      'password_changed',
      'factors_removed',
      'sso_linked',
      'locked',
      'inactive_soon',
      'inactive_disabled'
    )
  );

ALTER TABLE "notification_digest_items"
  DROP CONSTRAINT "notification_digest_event",
  ADD CONSTRAINT "notification_digest_event" CHECK (
    "event" IN (
      'mention',
      'reply',
      'assigned',
      'automation',
      'webhook_disabled',
      'row_changed',
      'role_given',
      'owner_named',
      'role_ending',
      'account_locked',
      'admin_access',
      'acting_as',
      'password_changed',
      'factors_removed',
      'sso_linked',
      'locked',
      'inactive_soon',
      'inactive_disabled'
    )
  );

CREATE TABLE "role_end_notices" (
  "attribution_id" uuid PRIMARY KEY
    REFERENCES "attributions" ("id") ON DELETE CASCADE,
  -- The end that was told: another one is told again.
  "ends_at" timestamptz NOT NULL,
  "told_at" timestamptz NOT NULL DEFAULT now()
);
