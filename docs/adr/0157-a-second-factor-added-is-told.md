# 0157 — A second factor added is told

- Status: Accepted
- Date: 2026-11-29
- Relates to: 0043 (the sign-in trail and its notices), 0085 (a code by
  email), 0123 (a person's notification preferences), 0154 (what leaves
  a trail says so)

## Context

An account's second factors are its ways in beside the password. The
sign-in trail kept their removal by an administrator (`factors_cleared`)
and a passkey removed by its account, and the person was mailed when an
administrator removed them. Adding one was kept nowhere: an
authenticator app joined or replaced, a passkey registered, a code by
email turned on, none left an event, and nobody was told. A session
borrowed with its password could add a way in that would outlive a
password change, and the trail would not say when, or that it happened.
A code by email turned off by its account left no event either.

## Decision

1. **A second factor added is on the sign-in trail**, as `factor_added`
   with its method (`totp`, `webauthn`, `email`), under the account
   itself (`self_service`), and goes to the collectors.
2. **Its person is told by mail**, a notice of the account's own safety
   that no preference turns off (ADR 0123), as a password changed is.
3. **A code by email turned off by its account** is on the trail as
   `factors_cleared`, as a passkey removed is.

## Consequences

- Migration 0168 adds the action and the person event.
- An administrator reads, in Administration › Audit log › Sign-ins, every
  way in an account gained, and when.
