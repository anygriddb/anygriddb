-- A seal from format 3 keeps the time of day an Oracle DATE holds behind a
-- date field (ADR 0184). Earlier seals keep their format, and are sealed
-- again in this one once a check finds their row as they say.
ALTER TABLE "external_statuses" DROP CONSTRAINT "external_statuses_seal_format";--> statement-breakpoint
ALTER TABLE "external_statuses" ADD CONSTRAINT "external_statuses_seal_format" CHECK ("seal_format" IN (1, 2, 3));--> statement-breakpoint
ALTER TABLE "external_statuses" ALTER COLUMN "seal_format" SET DEFAULT 3;
