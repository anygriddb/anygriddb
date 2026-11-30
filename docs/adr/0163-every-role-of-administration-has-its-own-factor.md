# 0163 — Every role of Administration has a second factor of its own

- Status: Accepted
- Date: 2026-11-30
- Amends: 0043 (who always needs a second factor), 0054, 0071 and 0126
  (the second factor of support, the auditor and each part), 0085 (whom
  a code by email is refused to)
- Relates to: 0073 (the proof before a change), 0131 (a role of
  Administration is an attribution at the instance)

## Context

An administrator always has an authenticator app or a passkey, whatever
the policy asks of others and whatever their provider says (ADR 0043),
and never a code by email (ADR 0085). Support and the auditor were to be
asked for the same (ADRs 0054, 0071); the record of the account manager
and the source manager does not say (ADR 0126). None of the four was:
they needed only what the policy asks of anyone, which by default is
nothing for someone who owns no base, and a code by email or their
provider's word counted. Yet these roles reset passwords, unlock
accounts, read both trails, manage groups or hold the sources' accounts.

A member who had chosen a code by email, then became an administrator,
was no longer asked for it. Their password alone opened the account until
they had set up another factor, which a session without one may do. The
code that no longer counted had still protected the sign-in.

## Decision

1. **Whoever holds a role of Administration needs a second factor of
   their own before they work**, in Administration and in every base: an
   authenticator app or a passkey. The policy decides only for everyone
   else, and a provider's factor does not count for them: after single
   sign-on, their own is asked, even when the instance trusts their
   provider's. A first sign-on that reaches such an account by its
   address is still refused when a code by email is its only factor
   (ADR 0114).
2. **A code by email is none of theirs, and is still asked until they
   have another.** They cannot choose it, and the policy does not count
   it, an administrator's included. But whoever chose it before holding a
   role is asked for it at sign-in while they have no authenticator app
   or passkey, so that a password alone never opens the account
   (`askedFactors`, `countsFactor`). Once they have one, it is not asked,
   nor offered. It counts again when they hold no role.
3. **One question says it**, asked of the attributions when it is needed
   (`holdsAnyInstanceRole`): a role past its end asks nothing.

## Consequences

- **Breaking.** Someone with a role of Administration and neither an
  authenticator app nor a passkey works again once they have set one up.
  Until then their API tokens, and the applications they gave access to,
  are refused too (`mfa_enrollment_required`), as an administrator's are.
- A person given a role is asked for one at their next page.
- Nothing changes for anyone without a role, nor for an administrator
  who has an authenticator app or a passkey. One who has only a code by
  email is asked for it at sign-in, then for the factor the policy asks.

## Rejected

- **Dropping the code by email as soon as a role is held** (ADR 0085). It
  is weaker than the factor that replaces it, and stronger than none.
- **Asking only at Administration's door.** The same session, and the
  same sign-in by a code by email, would still be one step from it.
- **A setting.** It would let an instance turn off what protects the
  accounts that can reset all the others' passwords.
