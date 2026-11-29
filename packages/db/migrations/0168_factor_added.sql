-- A way to sign in added to an account is on the sign-in trail, and its
-- person is told by mail, as a removed one already was (ADR 0157): an
-- authenticator app, a passkey, or a code by email.
ALTER TYPE "public"."auth_action" ADD VALUE IF NOT EXISTS 'factor_added';--> statement-breakpoint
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
      'password_changed',
      'factors_removed',
      'factor_added',
      'sso_linked',
      'locked',
      'inactive_soon',
      'inactive_disabled'
    )
  );--> statement-breakpoint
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
      'password_changed',
      'factors_removed',
      'factor_added',
      'sso_linked',
      'locked',
      'inactive_soon',
      'inactive_disabled'
    )
  );--> statement-breakpoint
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
      'password_changed',
      'factors_removed',
      'factor_added',
      'sso_linked',
      'locked',
      'inactive_soon',
      'inactive_disabled'
    )
  );
