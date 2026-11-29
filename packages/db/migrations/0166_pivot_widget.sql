-- A pivot table on a dashboard (ADR 0152): the rows of a table grouped
-- down its side and across its top, an aggregate in each cell, and the
-- totals of each line, each column, and every row, computed by the source.
ALTER TYPE "public"."dashboard_widget_kind" ADD VALUE IF NOT EXISTS 'pivot';
