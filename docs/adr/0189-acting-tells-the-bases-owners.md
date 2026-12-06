# 0189 — Acting as someone tells the bases' owners

- Status: Accepted
- Date: 2026-12-05
- Amends: [0091](0091-acting-as.md) (an administrator acts with another person's rights)
- Relates to: [0074](0074-emergency-access.md) (an administrator's way into a base is told to its owners)

## Context

ADR 0074 promised that an administrator of the instance never reads a base
without a word to its owners. ADR 0091 then let an administrator act, for
thirty minutes, with another person's rights: that person was told, and the
sign-in trail recorded the start, but the owners of every base that person
could reach were not. Acting as someone was the only way into a base that
stayed silent to those who run it. ADR 0186 closed the lasting role an
administrator could keep after acting; it left the silent reading.

## Decision

- **When acting as someone starts, the owners of every base that person
  can reach are told at once**, in the app and by mail, as emergency access
  already tells them. Who runs the base is who holds `base.manage` on it
  (owners and made roles that grant it), as ADR 0074's notice already uses.
- **One notice per owner**, listing every such base they run that the
  person can reach: an owner of several is not mailed once per base. The
  person acted as, and the administrator, are left out of that list (the
  person already has the notice of ADR 0091).
- **The mail and the bell name** the administrator, the person, the
  reason, until when, and the bases. A failure to tell is logged and does
  not undo the start, as for emergency access.
- **Nothing else of 0091 changes**: the session stays the administrator's,
  Administration stays closed, API tokens ignore it, and who may be acted
  as stays as 0091 and 0126 set it.

## Consequences

- A base's owners count on being told whenever an administrator can read
  their rows, acting as a member included.
- An administrator who acts as someone on dozens of bases still sends one
  mail per owner, not one per base.

## Rejected

- **Telling only when a base is first opened while acting.** That would
  leave every other way in (REST, MCP, a job) to remember the notice, and
  would delay what 0074 promises at once.
- **Reusing the `admin_access` event.** Its copy says the administrator
  opened the base as themselves; acting as someone is a different gesture.
