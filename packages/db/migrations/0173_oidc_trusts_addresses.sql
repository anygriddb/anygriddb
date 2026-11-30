-- An OIDC provider may not say whether an address was verified. An address
-- it says nothing of makes or reaches an account only once an
-- administrator says this provider verifies them (ADR 0164), as a SAML
-- provider's does (migration 0121). Off for one already set up.
ALTER TABLE "instance_oidc"
  ADD COLUMN "trusts_addresses" boolean NOT NULL DEFAULT false;
