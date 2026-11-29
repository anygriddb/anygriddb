-- The failed sign-ins of an address that has no account (ADR 0158),
-- counted where every process of the instance and every restart sees
-- them, as an account's are on its row: a lock then tells nothing of
-- whether the address has one. The address is kept as a digest under a
-- key of the instance, never in clear.
CREATE TABLE "sign_in_failures" (
  "address_digest" bytea PRIMARY KEY CHECK (octet_length("address_digest") = 32),
  "failed" integer NOT NULL CHECK ("failed" > 0),
  "locked_at" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX "sign_in_failures_updated" ON "sign_in_failures" ("updated_at");
