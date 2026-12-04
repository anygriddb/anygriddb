# 0181 — A restore point gives back the groups still in the base

- Status: Accepted
- Date: 2026-12-02
- Amends: 0077 (who gets access to a restored base)
- Relates to: 0131 (attributions), 0146 (a role given until a date)

## Context

ADR 0077 gives a restored base's members their roles and rules of then,
if they are still in the base now, and its groups the role they have on
it now, as a snapshot kept no group. Restore points have kept their
groups' roles since, on the base and on each table with its rules, and
gave each back as the point kept it whenever the group still existed.

A group taken out of the base after the point therefore got its role
back on the restored base, with the rows of then, and the person who
restored the point was not told. Taking a group's role away is how a
base's managers, or an administrator, end a team's access: a restore
must not undo it.

## Decision

1. **A group gets its roles of then back if it is still in the base
   now**: it holds a role on the base, or on one of its tables, that has
   not ended. It is the members' rule, as they were less those who left.
2. **A group that left is left out and counted**, as a deleted group is,
   in the report of the restore.
3. A point made before restore points kept their groups gives back the
   base's groups as they are now, as before.

## Consequences

- A group taken out of a base, then given a role on one of its tables
  again, gets back what the point kept, on the base included: it is in
  the base, as a member with a role on one table is.

## Rejected

- **The roles groups have now.** A group's rules on a table then belong
  to the rows of then, which the point keeps.
- **Asking the person who restores.** They may not know why a group
  left, and a group is the instance's, not theirs to give back.
