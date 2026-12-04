# 0186 — Acting as someone gives the administrator no role

- Status: Accepted
- Date: 2026-12-02
- Amends: [0091](0091-acting-as.md) (an administrator acts with another person's rights)

## Context

0091 lets an administrator act, for thirty minutes, with another person's
rights, the administrator staying the author of every change. A person
who manages a base's members may give a role to anyone. Acting as such a
person, an administrator invited their own address, or gave a role to a
group they belong to, and kept the role once they stopped. An
administrator who gives themselves a role on a base does it in
Administration (0057, 0074): with a reason, and the base's owners are
told. Acting as an owner did neither, and the role lasted.

## Decision

- **While a change acts as someone, nothing is given to its author.** The
  database refuses a role written or changed for the administrator who
  acts, by their own account or a group they belong to, and an invitation
  to their own address: `acting_gives_no_role`. Taking a role away is
  left as it was.
- It holds in the database, where every role is written under the
  change's author and the person acted as: an invitation, a share of a
  table, a group's role, a base created or copied (whose author becomes
  its owner), a role's end moved, a rule widened.

## Consequences

- A base is no longer created, copied or restored as a new base while
  acting: it would be the administrator's.
- An administrator who needs a role on the person's base stops, and gives
  it to themselves in Administration, where the owners are told.
