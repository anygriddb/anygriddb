# 0159 — An IPv6 client counts by its network

- Status: Accepted
- Date: 2026-11-30
- Amends: 0132 (requests counted per client address)

## Context

Requests are counted per client address, a minute at a time. An IPv4
client has one address. An IPv6 client is given a network, a `/64` at
least, and may send each request from another address of it: counted by
its full address, it stays under every limit. An IPv4 address can also
be written as an IPv6 one (`::ffff:203.0.113.7`), and was then counted
apart from itself.

The lock after failed sign-ins is counted per account and held. What
relied on the address alone did not: one password tried on many
accounts, public links and forms, and the mails anyone may ask for.

## Decision

Requests are counted under an IPv4 address, however it is written, or
under the `/64` network of an IPv6 address. Only the count changes: the
sign-in trail, the log and the allowlist of sign-in addresses keep the
full address.

## Consequences

- The people of one IPv6 network share its limits, as the people behind
  one IPv4 address do. An administrator raises a limit for both the same
  way.
- "Limits and usage" counts an IPv6 network as one address.
- Nothing to do when upgrading: a count lasts a minute.

## Rejected

- **A wider network (`/56` or `/48`):** some providers give each customer
  a `/64`, so it would count strangers together. A client that holds
  many networks has one limit for each, as one that holds many IPv4
  addresses does.
- **A setting for the width:** no instance has shown a need for another.
