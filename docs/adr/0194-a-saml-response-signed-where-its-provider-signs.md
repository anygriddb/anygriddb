# 0194 — A SAML response is taken signed where its provider signs it

- Status: Accepted
- Date: 2026-12-06
- Amends: [0050](0050-operator-integrations-ui.md) (operator integrations
  in the UI)

## Context

A SAML provider protects the assertion it sends with a signature, on the
assertion itself or on the response around it. The Web Browser SSO
profile asks for one or the other, and providers differ in what they sign
by default: some sign the assertion alone, others the whole response.

AnyGridDB asked for both, and said so nowhere. A provider set as it comes
was refused at every sign-in, with the same "sign-in refused" a forged
response gets, and an operator had to find in the provider's settings the
signature the instance wanted.

## Decision

- **A response is taken when its assertion is signed, or the response
  around it is, by a certificate the provider's field holds.** A response
  with neither is refused, as before.
- What was signed is what is read: a response that holds more than one
  assertion is refused, and so is one whose signed part is not where it is
  read (signature wrapping). The library that checks the signatures
  (`@node-saml/node-saml`) does both; the tests hold it to them.

## Rejected

- **Both signatures, documented.** Safe, and it leaves every operator
  whose provider signs one part by default to change a setting first,
  after a refusal that does not say why.
- **The assertion's signature only.** It turns away providers that sign
  the whole response by default, which the profile allows.

## Consequences

- A provider signs in as it comes, whichever part it signs.
- A response signed by another key, an unsigned assertion, a signed
  assertion wrapped beside or inside another, a comment in the NameID:
  refused, or read as signed, as before.
