# 0160 — Limits as built, and auth counts that refuse when they fail

- Status: Accepted
- Date: 2026-11-30
- Amends: 0132 (catalogue as written vs as built; rate-limit failure),
  0110 (read budget still a constant), 0140 (named identity provider),
  0017 (status)

## Context

ADR 0132 declared one catalogue of every ceiling, one refusal code
(`limit_reached`), and that security-policy numbers would fold into it.
ADR 0155 kept each ceiling's own code and left `POLICY_BOUNDS` beside the
catalogue. The tree's identifiers and families then drifted from 0132's
tables: storage quotas are in mebibytes, retention ids use `retention.*`,
several families 0132 named were never built, and the 64 MiB read budget
(ADR 0110) is still the module constant `READ_BYTES_PER_REQUEST`, not a
catalogue entry.

The PostgreSQL rate counter (ADR 0132) lets a request through when the
count fails or waits past two seconds, so a busy pool does not stall the
app. That same path covers `rate.auth`, `rate.sign_on` and `rate.oauth`:
saturating the pool would disable the bounds that hold password guesses
and the way to an identity provider.

ADR 0140 put every administrator relaxation in one place. An identity
provider an administrator named may sit on a private network (ADR 0135);
that allowance was never a row of `relaxations`.

ADR 0017 still says "Accepted" while its body describes a layout that was
never built; 0097 deferred it and the tree keeps tables in `public`.

## Decision

1. **The catalogue is what `packages/core/src/limits.ts` holds today.**
   Identifiers, units, admin flags and defaults there are the source of
   truth. ADR 0132's tables that disagree no longer hold; its shape
   (one entry, bounds, Administration › Limits and usage) stands. Codes
   stay per ceiling (ADR 0155). `POLICY_BOUNDS` stays in
   `packages/core/src/instance.ts`. Families 0132 listed that have no
   entry (`notify.*`, `mail.operator_*`, and the old `policy.*` names)
   are not built: they are not missing rows to add without a new record.
2. **The read budget stays a constant** until a later record moves it
   into the catalogue. ADR 0132's claim that it "amends 0110" by
   declaring the budget there does not hold for the id; the 64 MiB
   ceiling itself stands in `apps/api/src/read-budget.ts`.
3. **When a count cannot be taken, auth refuses.** For the buckets
   `auth`, `signOn` and `oauth`, a failed or late count answers as over
   the ceiling (HTTP 429). Every other bucket still lets the request
   through (`skipOnError`), so a slow database does not take the product
   pages down. The failure is still logged once a minute.
4. **A named identity provider on a private network is a standing
   exception**, not a relaxation on Administration › Security › Relaxed
   requirements. Loopback and cloud metadata stay refused. `SECURITY.md`
   says so beside ADR 0140's two relaxations.
5. **ADR 0017's status is "Not built: deferred by 0097".** The rejected
   layout in that record (all user tables in `public`) is what the tree
   runs. Cross-base links stay deferred with it.

## Consequences

- `rate-store.ts` refuses auth, sign-on and OAuth when it cannot count;
  the integration suite holds both failure modes.
- Operators who see 429 on sign-in while PostgreSQL is unreachable know
  the count failed closed, not that their password is wrong.
- A later record that adds a catalogue family, or moves the read budget
  in, amends this one.

## Rejected

- **Failing closed on every bucket.** A stuck pool would then refuse the
  signed-in app, health aside, and turn a database stall into a total
  outage of pages that only read memory.
- **Failing open on auth too.** A saturated pool would then accept
  unlimited password guesses and provider round-trips.
- **Putting the identity provider behind a relaxation toggle.** Naming
  the issuer is already the administrator's act that bears the risk;
  another confirmation page would not change who typed the address.
