# 0154 — What leaves a trail says so on it

- Status: Accepted
- Date: 2026-11-29
- Relates to: 0042 and 0043 (the sign-in trail), 0069 (the change trail
  kept for a time), 0077 (restore points), 0119 (the application owns no
  table)

## Context

Two removals left no trace. The sign-in trail's daily purge deleted the
events past the instance's retention and said nothing, so the trail
could not tell what went or when; and the application's own role could
delete from it, past six months, as much as it liked. A restore point
deleted by a manager, or ended at its date, went with its file and left
no event either: its making was on the change trail, as an export, and
its end was not. An auditor reading either trail could not tell an
absence from a removal.

The change trail already answered this for itself (ADR 0069, 0119): its
purge runs as the store's owner, takes only what the instance's
retention lets go, and writes what it took under who chose that
retention.

## Decision

1. **The sign-in trail's purge is the owner's** (`ag_purge_auth_events`,
   migration 0167). It takes the events older than the instance keeps
   them, never less than the retention set (a year when nobody chose),
   and writes one event, `trail_purged`, with how many went, under the
   administrator who chose the retention. The application's role keeps
   adding to the trail and no longer deletes from it. The event is sent
   to the collectors as the trail's others are.
2. **A restore point is on the change trail as the rest of a base's
   structure is.** Its line is followed by the catalog's trigger: made,
   under who made it; deleted, under who deleted it; ended at its date,
   under who made it, from `retention`; gone with its base, under who
   purged the base. Its export event stays: it says what left the base.
3. **A base's restore points are counted under one lock.** The ceiling
   is asked before the snapshot is written, and again, under a lock of
   the base, with the point's line: two managers at once no longer make
   one more than a base keeps.

## Consequences

- An instance upgraded to this version writes `trail_purged` the first
  night its purge takes something; nothing is asked of its operator.
- A script that read `auth_events` as the application's role still
  reads it; one that deleted from it is refused.
- The change trail of Administration names a restore point's line as
  "Restore point".
