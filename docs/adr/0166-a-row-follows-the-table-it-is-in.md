# 0166 — A row follows the rules of the table it is in

- Status: Accepted
- Date: 2026-11-30
- Amends: 0119 (what the application's role cannot do), 0124 (which
  circuit the row trigger reads)
- Relates to: 0065 (a deleted table's purge), 0106 (an upgrade that
  refuses)

## Context

The row trigger holds a table's circuit (ADR 0124) and writes each change
on the trail. It took both the circuit and the table its event names from
`anygrid.table_id`, which the session sets, and any session can set it.
With the application's own account, naming a table whose circuit allows
it was enough to change or delete a signed row of another, and its event
went to the table named.

What a foreign key changes was filed wrongly with no bad intent: deleting
a row empties the link of the rows that point to it, in another table,
and their events went under the table of the row deleted.

Reading the name of the table the trigger is on is not enough alone. The
catalog says which table has that name, and the application's role writes
the catalog: it could rename a table's line, give it another id, or
delete it and write another.

## Decision

1. **The trigger takes the circuit and the event's table from the table
   it is on**, found in the catalog by its name. What the session names
   still has to be there, and no longer decides anything. A table the
   catalog does not have follows the shipped compliance circuit.
2. **A table keeps its identity in the catalog.** Its id, its physical
   name and its storage never change; no other line has its physical
   name; its line stays while the table exists. A trigger and a unique
   index hold it (migration 0175), for whoever writes. The application
   drops a table before its line, as it already did.

## Consequences

- A row whose link a foreign key empties has its event in its own
  history. If it is sealed by its own table's circuit, the deletion that
  would empty the link is refused, whatever the circuit of the table of
  the row deleted.
- A write adds one read of the catalog, by a unique index.

## Rejected

- **Refusing a write whose table is not the one named.** What a foreign
  key changes is never in the table named.
- **Identities in a table of their own, which the role cannot write.**
  Two places would say which table is which, and everything else would
  still read the catalog.
- **The table's `oid`.** It changes when a backup is restored.
