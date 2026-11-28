# 0148 — A notice before a role ends

- Status: Accepted
- Date: 2026-11-28
- Relates to: 0123 (person notification preferences), 0146 (a role given
  until a date), 0147 (a role's end from Administration)

## Context

A role given until a day (ADR 0146, 0147) ends on its own, and the trail
says it ended. Nobody was told before: the locum nurse lost the ward's
base on a Monday morning, and the owner who meant to keep her learned it
from her. An end set months ahead is forgotten by the time it comes, by
the person and by whoever set it.

## Decision

1. **A role is told within a week of its end**: a role on a base or a
   table, a person's or a group's, and a role of Administration. The
   hourly purge tells the roles whose end comes within seven days; an end
   set closer than that is told at the next pass.
2. **Once for each end**: the pass keeps which end it told
   (`role_end_notices`). An end changed is told again; one told and then
   taken away is not told until it has an end again.
3. **To the person whose role it is, and to whoever may change it**: on a
   base or a table, those who manage the base's members; for a role of
   Administration, the administrators. A group's role is told to whoever
   may change it, not to everyone in the group. A disabled account is not
   told.
4. **A person event of its own** (`role_ending`, ADR 0123): in the app
   and by immediate mail unless the person chose otherwise; none of its
   channels is required. The notice says whose role, on what, and its
   last day; it opens what the role reaches for its holder, and where its
   end is changed for whoever may change it. The mail gives the instant
   in UTC, as every mail of the instance does.

## Consequences

- Nobody loses a role without a week's notice, unless its end was set
  closer than that.
- A notice that failed on its way is not sent again: the pass notes the
  end it tells before it tells it.
