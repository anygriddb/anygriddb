# 0164 — An address is proved before it makes or reaches an account

- Status: Accepted
- Date: 2026-11-30
- Amends: 0111 (a new address from a SAML provider), 0058 (what single
  sign-on proves)
- Relates to: 0050 (what is set in Administration), 0083 (the environment
  wins), 0114 (the subject first)

## Context

Every account's address is proved (ADR 0058), and what trusts an address
needs no check of its own: an invitation, a role given by address, and
`ADMIN_EMAILS`, which gives administration. Single sign-on did not keep
it. An address reached an existing account only once verified, but made a
new one unless the provider said it was not: an OIDC provider that does
not say, and every SAML provider, whose assertion cannot. Such an account
held whatever its address was given, then or later.

Whether an address could reach an account, and whether it could make one,
were two options, both allowed when a caller left them out.

## Decision

1. **One question, always answered: is this address proved?** A first
   sign-on with one that is not neither makes nor reaches an account. An
   account already bound to the provider's subject signs in as before,
   whatever its address says.
2. **Proved means** that an OIDC provider says `email_verified: true`, or
   that it says nothing and an administrator says this provider verifies
   addresses. `email_verified: false`, or any other value, is always
   refused.
3. **The choice SAML has (ADR 0111) is OIDC's too:** in Administration, or
   `OIDC_TRUST_ADDRESSES`, off for a new provider and for one already set
   up (migration 0173). For SAML it now decides for a new account as well.

## Consequences

- **Breaking.** With a SAML provider, or an OIDC provider that does not
  send `email_verified`, people who have no account yet cannot sign in
  until an administrator turns the choice on. Those already bound are not
  concerned.
- Nothing tells an account made earlier from an address nobody verified
  from the others: an administrator reviews the accounts that came by
  single sign-on.

## Rejected

- **Refusing only the addresses `ADMIN_EMAILS` lists, or that are
  invited.** An invitation sent later would still reach the account.
- **On for the providers already set up.** Only an administrator knows
  what theirs verifies, as ADR 0111 found for SAML.
- **An account whose address is marked as not proved.** Everything that
  trusts an address would have to ask, and one forgotten would give
  access.
