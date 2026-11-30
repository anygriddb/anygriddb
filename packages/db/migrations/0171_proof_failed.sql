-- A proof given again and refused is on the sign-in trail, as a refused
-- sign-in is (ADR 0162): to sign a row or a step, before a change in
-- Administration, before a second factor or the password changes, or to
-- delete one's own account.
ALTER TYPE "public"."auth_action" ADD VALUE IF NOT EXISTS 'proof_failed';
