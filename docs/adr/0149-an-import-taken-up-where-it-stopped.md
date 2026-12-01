# 0149 — An import taken up where it stopped

- Status: Accepted; amended by 0168, 0169
- Date: 2026-11-28
- Relates to: 0064 (imports written as the file is read), 0008 (one
  event for an import)

## Context

An import writes its file a batch at a time, each batch in a
transaction of its own (ADR 0064): a file of a million rows is not held
in one transaction. When it stops, on a restart of the instance or a
failure, the batches already written stay. An export, a copy or a
restore is tried again from the tasks menu; an import was not, for its
rows would have been written twice, and its author was left to find
which lines of the file were in, and to import the rest by hand.

## Decision

1. **An import notes where it stands** in its task (`jobs.checkpoint`):
   whether it can be taken up again, and the fields it made, each as
   soon as it is made, so that a second attempt makes none again. While
   it makes them it cannot be taken up: one made and not yet noted would
   be made twice.
2. **One that only adds rows to AnyGridDB's table notes the lines it
   kept** in the transaction that writes them: the last line done, the
   rows added, and what it refused and reported of those lines. A batch
   that fails takes its note with it, so the note says exactly what is
   in. A row written alone, when a rule refuses its batch, notes its own
   line.
3. **Tried again, it goes on after the lines it kept**, and its report
   counts each line once. **One by key is taken up from its start**:
   each line finds the row an earlier attempt wrote, and changes it
   rather than adding it again; but not once a line with no key added a
   row, which nothing would find again: it says so before writing it.
   Whether an import is by key is decided once, from its mapping.
4. **What it kept is said** when it stops, a restart of the instance
   or its author's cancel included, and the tasks menu says it.
5. **Not taken up**: an import that only adds rows to a client's table,
   whose writes are the client's database's and not in AnyGridDB's
   transaction, and one begun before this version, which noted nothing.
   They stay as before: their author imports the rest.

## Consequences

- A restart in the middle of a long import no longer leaves its author
  to sort the file by hand: "Try again" in the tasks menu finishes it.
- Each batch writes one more row, its task's, in its transaction.
