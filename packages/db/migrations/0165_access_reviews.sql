-- A review of who has access (ADR 0150): an administrator starts it, its
-- lines are the roles held then, and whoever could change each role keeps
-- it or removes it. Kept with who answered each line and when: the
-- evidence an auditor asks for. Whoever has lines to answer is told, a
-- person event of its own.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'access_review';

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
      'access_review',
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

CREATE TABLE "access_reviews" (
  "id" uuid PRIMARY KEY DEFAULT ag_uuidv7(),
  "name" text NOT NULL
    CONSTRAINT "access_reviews_name" CHECK (char_length("name") BETWEEN 1 AND 200),
  -- The bases it covers, or every base (null).
  "base_ids" uuid[],
  -- Whether the roles of Administration are reviewed with them.
  "administration" boolean NOT NULL,
  "due_at" timestamptz NOT NULL,
  "started_by" uuid REFERENCES "users" ("id") ON DELETE SET NULL,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  -- When the reminder before its last day was claimed: once.
  "reminded_at" timestamptz,
  "closed_by" uuid REFERENCES "users" ("id") ON DELETE SET NULL,
  "closed_at" timestamptz
);

CREATE INDEX "access_reviews_started_by" ON "access_reviews" ("started_by")
  WHERE "started_by" IS NOT NULL;
CREATE INDEX "access_reviews_closed_by" ON "access_reviews" ("closed_by")
  WHERE "closed_by" IS NOT NULL;
CREATE INDEX "access_reviews_open" ON "access_reviews" ("due_at")
  WHERE "closed_at" IS NULL;

-- One role as it was when the review started, named by copies: the role,
-- its table or its base may go, and the line still says what was reviewed.
CREATE TABLE "access_review_lines" (
  "id" uuid PRIMARY KEY DEFAULT ag_uuidv7(),
  "review_id" uuid NOT NULL REFERENCES "access_reviews" ("id") ON DELETE CASCADE,
  -- Its place in the review: by base, then table, roles of Administration last.
  "place" integer NOT NULL,
  -- The role reviewed while it lasts: not a key, it may be taken away.
  "attribution_id" uuid NOT NULL,
  "scope" text NOT NULL
    CONSTRAINT "access_review_lines_scope" CHECK ("scope" IN ('base', 'table', 'instance')),
  "base_id" uuid,
  "base_name" text,
  "table_id" uuid,
  "table_name" text,
  -- Whose it is: a person, a group, or nobody once the person is erased.
  "user_id" uuid REFERENCES "users" ("id") ON DELETE SET NULL,
  "group_id" uuid REFERENCES "groups" ("id") ON DELETE SET NULL,
  "group_name" text,
  -- What it gave: a shipped role's key, a made role, a role of Administration.
  "role" text,
  "made_role_id" uuid,
  "made_role_name" text,
  "instance_role" text,
  "ends_at" timestamptz,
  "answer" text
    CONSTRAINT "access_review_lines_answer" CHECK ("answer" IN ('keep', 'remove')),
  "answered_by" uuid REFERENCES "users" ("id") ON DELETE SET NULL,
  "answered_at" timestamptz,
  "note" text
    CONSTRAINT "access_review_lines_note" CHECK (char_length("note") <= 500),
  -- Where the role stood when the review closed: the evidence keeps it.
  "now_at_close" text
    CONSTRAINT "access_review_lines_now_at_close"
    CHECK ("now_at_close" IN ('same', 'changed', 'gone')),
  CONSTRAINT "access_review_lines_answered"
    CHECK (("answer" IS NULL) = ("answered_at" IS NULL))
);

CREATE UNIQUE INDEX "access_review_lines_place" ON "access_review_lines" ("review_id", "place");
CREATE INDEX "access_review_lines_base" ON "access_review_lines" ("review_id", "base_id", "place");
CREATE INDEX "access_review_lines_user" ON "access_review_lines" ("user_id")
  WHERE "user_id" IS NOT NULL;
CREATE INDEX "access_review_lines_group" ON "access_review_lines" ("group_id")
  WHERE "group_id" IS NOT NULL;
CREATE INDEX "access_review_lines_answered_by" ON "access_review_lines" ("answered_by")
  WHERE "answered_by" IS NOT NULL;
