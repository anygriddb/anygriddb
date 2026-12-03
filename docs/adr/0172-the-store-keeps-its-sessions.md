# 0172 — The store keeps its sessions, from PostgreSQL 16

- Status: Accepted
- Date: 2026-12-03
- Amends: 0003 (AnyGridDB's own store is PostgreSQL only)
- Relates to: 0170 (a stopped process lets go of its jobs)

## Context

0003 named PostgreSQL 17 the oldest version supported, and said that the
API checks its connection at the start and refuses a pooled one with a
clear message. The migrations refuse a server older than 16, and the
guide says 16; nothing refused a pooled connection.

Behind a pooler that lends a server for each transaction (PgBouncer in
transaction mode, a provider's pooled address), what lasts as long as a
session breaks without a word, and the process starts and serves:

- the bus listens on a server the pooler lends to others, and hears
  nothing another process sends;
- the migrations' lock and a copy's refresh lock are held by a server, not
  by the process that took them;
- a queue worker's lock (0170) goes with a server the pooler closes, and
  the jobs of a process that still runs are then released as a stopped
  one's.

## Decision

1. **PostgreSQL 16 is the oldest version the store runs on**, as the
   migrations already ask; 17 and 18 are recommended, and the image ships 18.
2. **The start asks whether its connections keep their session**, and so
   does `anygriddb database prepare`, before either changes anything: one
   connection of the pool listens on a channel named for the occasion,
   another sends on it. A message not heard within ten seconds stops the
   process, which says to give the server's own address or a pooler's in
   session mode. A pooler in session mode keeps the session: it is
   accepted.

## Consequences

- An instance whose address is a pooler in transaction mode stops at the
  upgrade, where it served with each of these broken. Its operator gives
  the server's own address, or the pooler's in session mode.
- A start takes two connections a moment more; a refusal takes ten
  seconds.

## Rejected

- **Reading the pooler's name.** Nothing on the wire says one is there: a
  pooler answers as the server does.
- **A setting written by one statement and read by the next.** A pooler
  that lends the same server twice in a row keeps it, and the check
  passes where the session is not kept.
