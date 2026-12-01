# 0177 — Taking someone's bases is an administrator's way in

- Status: Accepted
- Date: 2026-12-01
- Amends: 0059 (who takes a deleted account's bases), 0074 (what asks a
  reason), 0075 (the gesture of handing over)

## Context

A role an administrator gives themselves on a base asks a reason, and
those who run the base are told (ADR 0074). Two other gestures make an
administrator the owner of bases: handing a person's work over to their
own account (ADR 0075), and deleting an account and naming their own as
the one that takes its bases (ADR 0059). Neither asked why or told
anyone. Nor were a base's owners told when either gesture made someone
else an owner, as they are of any other role given.

## Decision

1. **An administrator who takes bases says why.** A handover or a
   deletion that would give them a base is refused without a reason
   (`reason_required`), before anything changes. The reason is on the
   change trail, with the role.
2. **Those who run the base are told**, in the app and by mail, as for a
   role an administrator gives themselves. A deleted account is told
   nothing: it no longer exists.
3. **When someone else takes the bases, no reason is asked**, and those
   who run them are told in the app who was named an owner.
4. **What moves without a base asks nothing.** An automation or a webhook
   moves only where the administrator may already manage its table.

## Consequences

- A base only the deleted account ran may have nobody left to tell: the
  change trail still has who took it, and why.
- A script that hands bases over to its own administrator sends a
  `reason`.

## Rejected

- **Refusing to let an administrator take them.** On a small instance,
  nobody else may be left to.
