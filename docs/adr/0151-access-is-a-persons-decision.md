# 0151 — Who reaches a base is a person's decision

- Status: Accepted; amended by 0178
- Date: 2026-11-28
- Relates to: 0043 and 0094 (tokens, applications), 0086 (the
  administration API), 0128 (who gives which role), 0131 (attributions),
  0150 (a review of who has access)

## Context

An API token acts with its author's rights on the bases its role lets it
reach (ADR 0131). Through the application's own procedures it could also
do what its author does in a base's settings: list the members, give a
role, take one away, invite someone, set a role on a table, its rules or
its end. A token kept in a script, or taken from one, could then add
whoever it wanted to a base, or remove its people. A live pass on 0.15.7
found that it could also answer an access review (ADR 0150), fixed in
#578 for the review alone. Administration already refuses tokens whole,
and its own API's tokens give no role (ADR 0086).

## Decision

1. **A token never decides who reaches a base**, whatever its role and
   its scope: every way in that asks to manage a base's members
   (`members.manage`) refuses it, the members' list included. The role
   of its author on the base gives the token everything else it gives.
2. **One rule, where the base's and the table's rights are asked**: the
   permissions only a person uses are named once (`PERSON_ONLY`), and
   the guard refuses them to a token before it looks anything up.
3. **A person does it from the screens**: the base's settings, or
   Administration, as before.

## Consequences

- A script that gave or took away roles with an API token is refused,
  said first in the CHANGELOG. Nothing of the REST API or MCP asked this
  permission.
- A token stolen from a script reads and writes what its role reaches,
  and adds nobody to a base.
