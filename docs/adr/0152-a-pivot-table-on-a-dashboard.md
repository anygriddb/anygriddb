# 0152 — A pivot table on a dashboard

- Status: Accepted
- Date: 2026-11-29
- Relates to: 0005 (the read engine), 0023 (exact numbers), 0035
  (dashboard charts), 0046 (filters on fields kept in AnyGridDB)

## Context

Those who keep their figures in a spreadsheet build pivot tables: a
line for each agency, a column for each month, a sum in each cell, and
the totals. A dashboard could show a chart of two fields and its table
of values, at most eight series and without any total, or one figure.
Adding up the cells of such a table on the screen gives a wrong total
as soon as the measure is no sum: a mean of means, a count of distinct
values, a row with two options counted twice.

## Decision

1. **A widget of its own, `pivot`** (migration 0166): a field whose
   values name its lines, optionally another whose values name its
   columns, each date grouped by a day, a week, a month, a quarter or a
   year, and the measure of a chart (rows counted, a sum, a mean, an
   extreme, a count of values; not the median) of a field.
2. **Every figure is computed where the rows live**, under the reader's
   field and row rules, as a chart's (ADR 0035): the cells, each line's
   total, each column's, and the whole table's. On AnyGridDB's own
   tables they are read in one snapshot (`repeatable read`); a client's
   database is read one statement after another. A total is never added
   up from cells: lines or columns left out still count in it. An exact
   number stays exact (ADR 0023), and is written in its field's format.
3. **The server lays the table out.** Lines and columns follow a single
   select's options, then a natural order computed by the server
   (numbers as numbers, texts as a reader sorts them), the same on every
   engine: each engine's collation orders texts its own way. The rows
   that hold nothing come last. A group read by two statements is found
   by its value, or by the one spelled alike but for case and trailing
   spaces: a collation that groups such spellings gives either. The
   conformance suite holds the five engines to the same table.
4. **What a read holds bounds the table.** The cells are read in the
   engine's order of their keys (on MySQL and MariaDB, the keys' bytes:
   they sort no JSON), at most as many as a read's groups (2,000). With
   at most 50 columns they come line by line, and only the lines read
   whole are shown; with more, column by column, and every line is shown
   with the first columns read whole. At most 50 columns are shown
   (`pivot.columns`). The table says what it left out, and that the
   totals count it.
5. **On the screen it is a table**: its column headers order the lines,
   the totals staying last; its headers stay in place as it scrolls,
   which the keyboard reaches. Nothing is downloaded from it: rows
   leave a base by an export only.

## Consequences

- A chart's groups and series become a pivot's lines and columns when
  a widget is changed from one into the other, and back.
- A snapshot carries a pivot as it carries a chart (ADR 0108); a version
  before this one refuses a snapshot that holds one.
- On SQL Server the mean of exact numbers keeps six decimals, in a pivot
  as in a grid's footer.
