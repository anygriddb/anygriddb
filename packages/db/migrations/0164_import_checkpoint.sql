-- Where an import stands (ADR 0149): the columns it made, whether it can
-- be taken up again, and, for one that only adds rows, the lines of its
-- file it has done, written in the transaction that wrote the last of
-- them. A retry takes it up there: no line is written twice.
ALTER TABLE "jobs" ADD COLUMN "checkpoint" jsonb;
