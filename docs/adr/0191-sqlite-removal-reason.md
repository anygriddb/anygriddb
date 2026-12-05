# 0191 — Why a SQLite source was removed

- Status: Accepted
- Date: 2026-12-05
- Amends: [0107](0107-sqlite-is-no-longer-a-source.md)

## Context

ADR 0107 removed SQLite as a source. Its Context measured the engine on
the conformance suite: a table of numbers alone could be read; a table
with text, formulas, filters, sorts, searches, or foreign keys failed.
Its Consequences then said "No grid is lost: none of those tables
opened." That second sentence contradicts the measurement the Decision
rests on, and would mislead an operator reading only the Consequences.

## Decision

- **The reason an operator must delete a SQLite source before upgrading
  stays as 0107 decided**: the dialect was outside the suite, disagreed
  with the five engines on formulas and numbers, and a file on the host
  is not a client's database as ADR 0026 means one.
- **What 0107's Consequences meant by "no grid is lost"** is that no
  ordinary grid worked: a table with text never opened, and what a table
  of numbers alone showed was not the product's exact numbers. The
  operator still deletes those tables and the source before upgrading;
  nothing of a working grid is taken away with the engine.

## Consequences

- An operator reading 0107 through this record is not told that SQLite
  never showed a row.
