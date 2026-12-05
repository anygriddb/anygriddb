# 0161 — Limits as built, and a count PostgreSQL cannot take

- Status: Accepted; amended by 0190
- Date: 2026-11-30
- Amends: 0132 (its tables, and what a failed count does), 0110 (its
  budget is not in the catalogue), 0140 (an identity provider), 0017 (its
  status)

## Context

Requests are counted in PostgreSQL (ADR 0132). When a count failed or took
more than two seconds, the request went through uncounted, so that a busy
pool did not hold every page. That covered sign-ins too: while the
database was busy, nothing limited the guesses from one address. The lock
after failed sign-ins is per account and held, but not against one
password tried on many accounts.

Four records also say what is not so. The tables of ADR 0132 list
families that were never built, and other names for some of the limits.
It says that it declares the read budget of ADR 0110, which is still a
constant. ADR 0140 lists what an administrator relaxes, and leaves out
the private network an identity provider may be on (ADR 0135). ADR 0017
says it is accepted, and was deferred by ADR 0097.

## Decision

1. **A count PostgreSQL cannot take is taken by the process**, in its
   memory, under the same limits and for every kind of request, a minute
   at a time. It holds 10,000 counts; past that, the first one counted
   leaves its place. The failure is still said once a minute in the log.
2. **The catalogue is `packages/core/src/limits.ts`.** Where the tables of
   ADR 0132 differ from it, it is right. Their `policy.*`, `notify.*` and
   `mail.operator_*` limits are not in it: the security policy's stay in
   `POLICY_BOUNDS` (ADR 0155).
3. **The read budget stays a constant** of `apps/api/src/read-budget.ts`.
4. **An identity provider may be on a private network**, by ADR 0135, with
   no entry in Relaxed requirements: naming it is the administrator's
   choice. The machine itself and a cloud's metadata stay refused.
5. **ADR 0017 was not built.**

## Consequences

- While PostgreSQL does not count, each process counts for itself: with
  several, a limit is that many times itself until it counts again.
- A request still waits two seconds for PostgreSQL's count before the
  process takes it.
- Nothing to do when upgrading.

## Rejected

- **Refusing sign-ins whose count cannot be taken:** a few long reads
  holding the pool would stop everyone from signing in, with "too many
  requests", the administrator who comes to look included.
- **Letting them through:** whoever can keep the database busy gets
  unlimited guesses.
