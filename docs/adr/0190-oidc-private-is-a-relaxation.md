# 0190 — An identity provider on a private network is a relaxation

- Status: Accepted
- Date: 2026-12-05
- Amends: [0135](0135-the-last-calls-through-the-outbound-service.md),
  [0140](0140-one-place-for-what-is-relaxed.md),
  [0161](0161-limits-as-built.md)

## Context

ADR 0135 let an identity provider sit on a private network because an
administrator named it, with reserved addresses still refused. ADR 0161
then kept that path out of Relaxed requirements: "naming it is the
administrator's choice." ADR 0140 had already said every requirement that
may be relaxed is a key of one catalogue, listed under Administration ›
Security › Relaxed requirements. Notification channels that call a private
address went into that catalogue; the OpenID provider did not, on the same
grounds. An administrator taking over an instance had to guess whether
SSO reached a private address.

## Decision

- **`oidc.private_networks` is an instance relaxation** in the catalogue
  of ADR 0140. Off (the default), OpenID discovery, token exchange and the
  provider's key set reach only a public HTTPS address. On, they may also
  call a private address, still over HTTPS. Loopback, link-local and cloud
  metadata stay refused either way, as ADR 0135 already set.
- **One way to relax it**: an administrator of the instance, after a
  confirmation that names the consequence, from Integrations (beside the
  OpenID settings) or from Relaxed requirements. The sign-in trail records
  `relaxation_enabled` / `relaxation_disabled` as for every other key.
- **ADR 0135's rule that an identity provider may be private stays**; only
  how that is granted changes. ADR 0161's exception ("no entry in Relaxed
  requirements") is withdrawn for this requirement.

## Consequences

- **Breaking.** An instance whose OpenID provider sits on a private
  network must relax `oidc.private_networks` after upgrading, or discovery
  and sign-in refuse the private address. Public providers need nothing.
- An administrator reads every relaxation in one place, SSO included.

## Rejected

- **Reusing `notify.private_networks` for OpenID.** The risk surfaces
  differ (channels an administrator types versus the sign-in provider),
  and ADR 0140 wants one key per requirement.
- **Auto-enabling the relaxation when an issuer looks private.** A URL
  does not say whether the host resolves to a private address; guessing
  would hide the confirmation.
