# 0182 — A write to a client's table holds no connection of AnyGridDB's

- Status: Accepted
- Date: 2026-12-02
- Amends: 0046 (writes of fields kept in AnyGridDB's database)
- Relates to: 0028 (writes to client tables)

## Context

Every change of a client's row opened a transaction in AnyGridDB's
database and kept it open for the whole write to the client: the wait
for one of the source's connections, the wait for its row locks, each
statement, and the commit. ADR 0046 asked for it, to lock the values of
the fields AnyGridDB keeps for that row while the client's part ran; it
was opened even when the write changed none of them.

That transaction held one of the API's database connections
(`DATABASE_POOL_MAX`, ten by default), and the write took a second one to
record its intent. As many writes at once as the pool has connections
took every one, and each waited for another: nothing the instance did
could reach its own database until the pool gave up on them, half a
minute later. A transaction left waiting more than a minute on the
client was ended by the database; the client's part then committed, and
the person was told the write had failed.

## Decision

1. **A write that changes no field kept in AnyGridDB's database opens no
   transaction there.** Its intent, its fences and its outcome are
   written as before, each in a statement of its own.
2. **A write that changes kept fields and the client's** reads the kept
   values once the client's rows are locked, compares what the person
   saw with them, and locks them only when the client's part is done,
   just before it commits. A kept value it changes that another write
   changed in between refuses it (`source_conflict`), and the client's
   part is rolled back. The kept values are written once the client's
   part committed, as before.
3. A write that changes only kept fields locks, compares and writes them
   in one short transaction, as before: nothing of the client's waits.

## Consequences

- A connection of AnyGridDB's waits on a client's database only for the
  client's commit, and only for a write that changes a kept field too.
- Two writes of the same kept field of one row, one of them with a
  field of the client's, no longer wait for each other: the one that
  reaches the commit second is refused, and is asked again.

## Rejected

- **A cap on the writes to clients under way at once.** It keeps
  connections free, and makes every write wait on the slowest source.
- **Writing the kept values before the client's commit.** A commit that
  fails would leave them changed while the client's row is not.
