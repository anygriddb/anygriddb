# 0147 — A role's end from Administration, and a role of Administration that ends

- Status: Accepted
- Date: 2026-11-28
- Amends: 0146 (an end for the roles of Administration too)
- Relates to: 0057 (Administration gives any base's roles), 0126 (the
  parts of Administration), 0131 (attributions)

## Context

ADR 0146 let a role on a base or a table end on a day, set in the base's
settings by whoever could give it. Administration gives any base's roles
(ADR 0057), from an account's page, a group's page and a base's page, and
could not say when they end. And the example ADR 0146 began with, an
auditor for a week, is a role of Administration: it had no end at all,
and an auditor, support or an account manager kept their role until
someone remembered to take it away.

## Decision

1. **Administration sets a base role's end** where it gives the role: an
   account's bases, a base's members, a group's roles on bases, by
   whoever may give roles there (`access.grant`). A group's role on a
   table is given and ended in the base's settings, and Administration
   shows its end.
2. **A role of Administration may end**: support, an auditor, an account
   manager or a source manager, from the account's page, by whoever may
   give roles of Administration. **An administrator's role does not
   end**: the instance keeps its administrators, as a base keeps its
   owner.
3. **It gives nothing past its end, at once**: every read of what an
   account is in Administration leaves out a role whose end has passed,
   before the hourly purge removes it. Given again before then, it is
   given anew, with no end.
4. **The sign-in trail says it** as it says every change of a role of
   Administration (`account_updated`): an end set (`auditor_until`), taken
   away (`auditor_no_end`), and the role removed by its end
   (`auditor_ended`), under whoever gave it.

## Not now

A notice to the person, or the owners, before an end comes.

## Consequences

- An auditor for a week is given once, with its end, and ends on its
  own; the sign-in trail and the collectors that copy it see it go.
- Administration's pages show every role's end where they show the role.
