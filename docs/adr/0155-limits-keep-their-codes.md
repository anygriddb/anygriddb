# 0155 — Limits keep their own codes, and a suspension is not written

- Status: Accepted
- Date: 2026-11-29
- Amends: 0131 (attributions), 0132 (a single catalogue of limits)

## Context

Three sentences of two accepted decisions say what the code does not do.

- ADR 0132, "One check", made `limit_reached` the only refusal of a
  ceiling: the codes that already meant one (`too_many_jobs`,
  `page_too_large`, …) would answer as aliases, then fold into it. Its
  storage quotas were to answer with the same code.
- ADR 0132 also had the scattered bounds, `POLICY_BOUNDS` among them,
  become entries of the catalogue, then disappear.
- ADR 0131 says both that a delegated access's suspension is a state
  computed at each use, "not a column nor a line of the change trail",
  and, a few lines below, that "a suspension is written to the trail".

None of the three was built that way. Every ceiling refuses with a code
of its own, which says what to do about it: fewer rows on a page, a job
to wait for, a file to remove from a base that is full
(`base_storage_full`, `account_storage_full`). The days the trash,
restore points and the sign-in trail are kept came into the catalogue;
the security policy's numbers did not. A suspension is computed
(`data/accesses.ts`) and never written.

## Decision

1. **A ceiling keeps the code that says what to do.** There is no
   `limit_reached`: a person, a script or an operator reads a code that
   names the act refused, and its text says what to change. A new
   ceiling registers its own code (`packages/core/src/errors.ts`) and its
   entry in the catalogue; the page Administration › Instance › Limits
   and usage lists every entry, as before.
2. **The security policy's numbers stay its own.** The bounds of a
   lockout, a session, a password's length, a token's days, an inactive
   account, the change trail's retention and the alerts are floors and
   ceilings of what Security lets an administrator set, not limits of
   what an instance holds: they stay in `POLICY_BOUNDS`
   (`packages/core/src/instance.ts`), beside the retention days the
   catalogue gives (`boundsOf`).
3. **A suspension is computed, not written.** Administration › Sharing ›
   Access says an access is suspended from its author and its reach at
   each reading; what caused it is already on the trails (an account
   disabled, a role taken away), and no event is written for the
   suspension itself.

## Consequences

- ADR 0132's "One check", and its storage quotas' "same `limit_reached`
  detail", no longer hold; the rest of it stands.
- ADR 0131's "a suspension is written to the trail" no longer holds; the
  rest of it stands.
