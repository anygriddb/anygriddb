# 0171 — An account with no password signs with its sign-in

- Status: Accepted
- Date: 2026-12-03
- Amends: 0130 (what a signature asks)
- Relates to: 0091 (acting as someone), 0114 (sign-on holds to its
  provider), 0085 (a recent sign-in where a code cannot be typed)

## Context

ADR 0130 asks a signature its signer's password, or for a step signed
`step_up` their password or a code of their authenticator. An account
its identity provider signs in has no password here, and neither has one
that signs in with a passkey alone. Such an account could take no signed
step and sign no row: the step it was named for waited on someone else.
A step signed `step_up` asked nothing of the sign-in itself, though the
step-up of Administration takes a recent one from a passkey account.

Deleting one's own account already settles the same case
(`SECURITY.md`, "Account erasure"): where nothing can be typed, a
sign-in less than ten minutes old stands, and after a sign-out the
provider is asked to authenticate the person again (ADR 0114).

An administrator acting as someone (ADR 0091) is the author of what is
written, and a signature was asked of them, with the person's roles:
their own password signed a step that only the person's roles allow.

## Decision

- **An account with a password gives it,** for every signed step, and
  for a step signed `step_up` a code of its authenticator in its place,
  as before.
- **An account with no password gives a code of its authenticator** for a
  step signed `step_up` when it has one.
- **Otherwise its sign-in stands,** when the session that signs began
  less than ten minutes before (`protocol.signature_sign_in_ms`). An
  older one is refused with `fresh_sign_in_required`: the person signs
  out, signs in again, and signs. Nothing typed is compared.
- **Nobody acting as someone signs** (`acting_signs_nothing`): a
  signature is its signer's own, and a step is taken with the roles of
  whoever signs it. A token still signs nothing (`signature_in_app`).
- The sign dialog asks what the account can give: the password, a code,
  or nothing, saying then that the sign-in is the proof.

## Consequences

- A signature by an account its provider signs in is as strong as the
  provider's sign-in, which the instance asks again after a sign-out.
- A refusal for a sign-in too old counts no failure toward the
  account's lock: nothing was guessed.
- A step that an administrator took while acting as someone is now
  refused when it is signed. They stop acting; the person signs.

## Rejected

- **A passkey's assertion at the signature itself.** It would be the
  strongest proof for a passkey account, but asks a ceremony the sign
  dialog does not hold, and leaves an account its provider signs in
  without a way.
- **The erasure's window under its own name.** Ten minutes as well, but
  a limit of its own says what it is for in Administration › Limits.
