# 0173 — An account's file answers for every column that names it

- Status: Accepted
- Date: 2026-12-03
- Amends: 0081 (an account's data exported as a file)
- Relates to: 0028 (writes to a client's table), 0091 (acting as
  someone), 0130 (taking a circuit step), 0142 (attributes), 0150 (access
  reviews)

## Context

0081 listed what an account's file holds, and that list was written by
hand when the file was made. The store has grown since, and the file did
not follow: the roles of Administration beyond two, the attributes, the
links to an identity provider, the signatures, the writes and steps on
clients' tables, the writes an administrator made acting as the account,
the automation runs it set off, its notifications, the reviews of its
roles, the accesses it gave beyond API tokens and its own choices were
held by the instance and absent from the file, which did not say so.

## Decision

1. **Every column of the store that names an account has its line**
   beside the file's writer: the key of the file that holds it, or why it
   holds none. The reasons are three: a secret or a step of a sign-in
   under way, state that passes (a connection, a job, a file on its
   way), and who last changed something whose act the file already
   holds among the writes or the sign-in events. A test reads the
   catalog's foreign keys to accounts and asks each its line, and that
   each key named is in the file: a column a migration adds fails it
   until it is answered for.
2. **The file holds**, beside 0081's lists: the roles of Administration,
   the attributes, the links to an identity provider, every access the
   account gave (tokens, applications, links, feeds) by kind, an
   administrator's openings of a base, the reviews of its roles or that
   it answered, its own choices (notifications, pins, recent tables,
   personal views); and, as long lists read a page at a time, the
   signatures with their meaning, the writes and status steps on
   clients' tables, the automation runs it set off, and its
   notifications. Its writes include those an administrator made acting
   as it, marked so, and its comments those it resolved.
3. **What stays out is 0081's:** cell values, comment texts, files, and
   secrets. A notification is its kind and its place, not its text.

## Consequences

- The key `tokens` of the file is now `accesses`, every kind with its
  kind.
- A table that names an account is answered for in the change that adds
  it.

## Rejected

- **Finding the columns by their names** (`user_id`, `*_by`). A column
  named otherwise would be missed, and one so named that is not an
  account counted: the foreign keys say which they are.
