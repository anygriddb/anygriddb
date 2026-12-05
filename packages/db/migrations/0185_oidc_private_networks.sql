-- An identity provider on a private network is a relaxation of the
-- instance (ADR 0190), listed with the others under Relaxed requirements.
ALTER TABLE "relaxations"
  DROP CONSTRAINT "relaxations_key",
  ADD CONSTRAINT "relaxations_key" CHECK (
    "key" IN (
      'source.plaintext',
      'notify.private_networks',
      'oidc.private_networks'
    )
  );
