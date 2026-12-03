# 0174 — The copy carries every trail, signatures and clients' tables included

- Status: Accepted
- Date: 2026-12-03
- Amends: 0120 (the change trail leaves a copy), 0121 (the whole trail
  leaves)
- Relates to: 0028 (writes to a client's table), 0033 (a client row's
  states and seals), 0119 (the trails answer to their owner)

## Context

The copy of 0120 and 0121 sends the change trail, `audit_events`, and
nothing else. Four trails sit beside it, append-only as it is, and out of
the application's reach since 0119: the signatures (`row_signatures`),
and for a client's table the writes asked of it (`external_writes`),
what became of each (`external_write_steps`), and its rows' steps and
seals (`external_status_events`). Whoever holds the owner's credentials
could change a signature's meaning, remove the step that refused a
write, or give a client row's seal another author, and no collector
would see it. A signature is the first record an inspector asks for.

## Decision

- **One trail, five tables.** Each of the four takes a write order from
  the change trail's sequence, and its transaction, as an event does: a
  role that does not own the store gets both from the database, whatever
  its insert said; the owner keeps what it writes. The transaction is
  taken before the order, so the horizon of 0120 holds for all five.
  Their rows from before this version have no order: they leave with the
  early events, by their date then their id.
- **An entry says its trail.** `trail` is `signature`, `client_write`,
  `client_write_step` or `client_step`; an event of the change trail has
  none, so that a collector, and the batches already sent, read as
  before. An entry carries what an event does: its id, order, date,
  action, author, and a keyed fingerprint of everything its row holds.
  A step of a client's write gets an id of its own, given to the steps
  already kept by the migration.
- **A signer's name goes as a fingerprint** (`name`), under the batch's
  key, and is checked with its author: an erasure replaces both, the name
  by `Erased account`, and only then may it differ.
- **The early events go again.** The copy restarts its early events
  over the five tables, so the four trails' rows from before go: an event
  of the change trail from before 0.6.1 may reach a collector twice, as
  0121 already allowed; none is missing.
- **`anygriddb trail verify` reads the five.** Nothing purges the four
  trails: a row of theirs missing is deleted, whatever its date.

## What this does not do

It detects and does not prevent, as 0120. A client's own database is out
of reach: what it holds is the client's.

## Rejected

- **A copy per trail, each with its own batches.** Five chains to keep,
  and an event moved from one table to another would show in none.
- **An id made from a step's write and its name.** It cannot be indexed:
  a step's name is an enum, whose text PostgreSQL does not hold fixed.
- **Putting the signer's name in the fingerprint of the signature.** An
  erasure would then show as a signature changed.
