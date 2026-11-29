# 0158 — An address with no account locks in the database

- Status: Accepted
- Date: 2026-11-29
- Relates to: 0043 (locks after failed sign-ins), 0066 (the instance's
  keys), 0132 (limits counted in PostgreSQL)

## Context

An account locks after the instance's count of failed passwords or
codes, and its sign-in then answers `account_locked`. An address that
has no account would never say so, and that alone would tell that it
has none: so its failures were counted too, by the same policy, in the
memory of the API process. An account's count is on its row.

The two then parted wherever memory does. After a restart, a locked
account still answered `account_locked` and a locked address with no
account answered `invalid_credentials` again; with two API processes, an
account locked at the instance's count and an address took that count
in each process; past 20,000 addresses counted, the oldest were
forgotten. Each told whether an address has an account.

## Decision

1. **Its failures are counted in `sign_in_failures`**, one row an
   address, in one statement a failure, so that every process and every
   restart sees what an account's row would hold, and guesses that arrive
   together are each counted.
2. **The address is kept as a digest under a key of the instance**
   (HMAC-SHA-256, its own use of `AUTH_ENCRYPTION_KEY`), never in clear:
   a copy of the database does not list who tried to sign in. A lock
   counted under the key before a rotation still holds.
3. **A lock lasts as an account's does**, and a lock that has run out is
   forgotten, its count starting over. The hourly purge removes those,
   and a count nobody added to for as long as the sign-in trail keeps its
   events; a lock that waits for an administrator stays.

## Consequences

- Migration 0169 adds the table. Nothing to do: counts made in memory by
  the version before are not carried, as a restart did not carry them.
- A failed sign-in on an address nobody has writes a row, as one on an
  account writes its own; the rate limit on sign-ins bounds both.

## Rejected

- **Answering `invalid_credentials` to a locked account too**, so that
  nothing needs counting: a person whose account is locked would be told
  their right password is wrong.
