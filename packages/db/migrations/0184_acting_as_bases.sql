-- Owners of the bases a person can reach are told when an administrator
-- acts as that person (ADR 0189): one person event for the digest.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'acting_as_bases';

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
      'access_review',
      'account_locked',
      'admin_access',
      'acting_as',
      'acting_as_bases',
      'password_changed',
      'factors_removed',
      'factor_added',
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
      'access_review',
      'account_locked',
      'admin_access',
      'acting_as',
      'acting_as_bases',
      'password_changed',
      'factors_removed',
      'factor_added',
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
      'access_review',
      'account_locked',
      'admin_access',
      'acting_as',
      'acting_as_bases',
      'password_changed',
      'factors_removed',
      'factor_added',
      'sso_linked',
      'locked',
      'inactive_soon',
      'inactive_disabled'
    )
  );
