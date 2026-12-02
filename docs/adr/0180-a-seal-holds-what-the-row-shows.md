# 0180 — A seal holds what the row shows, wherever it is kept

- Status: Accepted
- Date: 2026-12-02
- Amends: 0119 (what the application's role cannot do)
- Relates to: 0033 (a client's row sealed beside it), 0124 (status
  circuits), 0137 (a client's table follows its circuit)

## Context

A sealed row's values are held by the row trigger, whoever writes. Two
things a sealed row shows are not in its row, and the database left both
to the application:

- **A many-to-many link** lives in a junction, a table of two keys that
  the row trigger never sees. The application refuses to change a link a
  sealed row shows, on either side, and writes each change on the trail.
  The application's own account, used directly, added, moved and removed
  such links with no event.
- **A client's row** is sealed by its entry in `external_statuses`: the
  state, the values sealed and their fingerprint, which the checks compare
  with the client's database. The same account changed the state, or
  deleted the entry, and the row was writable again with no event; it
  could also seal other values in place of those sealed.

`SECURITY.md` said that account could not change a value a locked or
signed row holds.

## Decision

1. **Every junction refuses a change of link that a sealed row shows.**
   A trigger, made with the junction and added to every junction there
   was, asks each statement's rows once. The side whose field made the
   link always shows it. The other side shows it unless the catalog says
   the link is one-way. The catalog is the application's to write, so it
   is believed only when it takes the other side's field away, a change
   its own trail keeps: a link the catalog does not name is held on both
   sides.
2. **A row in its table's first state takes its links there.** The
   application gives a new row its links once the row is made, and a
   circuit may seal its first state. The database cannot tell a row born
   a moment ago from one born long ago, so the application alone holds
   the links of a row in a first state that seals.
3. **A client's sealed entry changes, or goes, only with its step on the
   trail.** Its state, its values, their fingerprint, their date and
   format, and which row and table it names change only in a transaction
   that writes a step for that row (`submit`, `lock`, `unlock`, `sign`,
   another step, or `resealed`), asked at the commit. The account can
   write such an event itself, as it can any event; it cannot take the
   seal away without one. An entry goes without one only with its table,
   whose removal the change trail keeps. An entry whose seal is still
   being taken holds no fingerprint, and goes back without an event, as a
   step that stopped does.

## Consequences

- A cascade is held as a write is: deleting a draft row is refused while
  a sealed row shows its link, as the application already refused it.
- A table's copy and a base's import write their links before their rows
  take their states, and a copy's links are one-way; a restore already
  leaves out a link a sealed row would show. None is refused.
- `SECURITY.md` says what the account still could do: write an event in
  someone's name, or take a field away from a link's other side, on the
  trail.

## Rejected

- **Closing both sides of every link.** A link to a sealed row that does
  not show it would be refused: no row could be linked to a locked
  record, or deleted while linked to one.
- **The owner's functions alone writing a client's entry.** Every step,
  check and renewal of a seal would move into SQL, for what one trigger
  holds at the commit.
- **An event written by the trigger.** It would say less than the step
  the application writes, and two events would tell one step.
