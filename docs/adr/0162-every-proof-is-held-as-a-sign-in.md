# 0162 — Every proof is held as a sign-in is

- Status: Accepted
- Date: 2026-11-30
- Amends: 0095 (whose turn a guess takes), 0124 (what a signed step's
  proof answers to)
- Relates to: 0042 (the sign-in trail), 0043 (the lock), 0073 (the proof
  before a change)

## Context

A signed-in person gives their password or a code again to sign a row or
a step of a circuit, before a change in Administration, before a second
factor or the password changes, and to delete their account. The proof
is there for the day someone else holds the session. Each place held it
in its own way: a wrong one counted toward the account's lock, or did
not; a locked account's was refused, or compared; and none was on the
sign-in trail, where a refused sign-in is. A signature was the least
held, and it is the one that stands for its person.

Guesses take turns (ADR 0095), by what the call carried. Two calls about
one account could so take the turns of two different subjects.

## Decision

1. **One rule compares every proof** (`auth/proofs.ts`). The account's
   lock is read first, and a locked account's proof is not compared
   (`account_locked`). A wrong one counts toward the lock, as at sign-in,
   and the lock it sets is told to the person and to administrators. One
   left out counts nothing: nothing was guessed.
2. **A turn is the account's**, read from the session or from the sign-in
   under way, whatever the call carries. A sign-in's first step keeps the
   turn of the address it names, which may have no account.
3. **A wrong proof is on the sign-in trail**, as `proof_failed`: the
   account, the client's address, whether it was the password or the
   code when one alone was given, and what it was given for (to sign, for
   a change in Administration, to change a second factor or the
   password, to delete the account). It goes to the collector with the
   others.
4. **A right proof clears no count.** Only a sign-in does, which proves
   every factor the account has.
5. **The row service is given who proves** (`proveSigner`), and signs
   nothing without it: a token, the REST API and an automation give no
   proof.

## Consequences

- Migration 0171 adds the event. Nothing to do: a collector that filters
  by action gains one.
- A person whose account is locked signs nothing until the lock ends or
  an administrator lifts it. Steps that ask no signature, and a first
  second factor, ask no proof: the lock does not hold them.
- Wrong proofs given since the last sign-in add up with each other and
  with the sign-ins that fail.
- Steps without a signature take no turn: a person moves as many rows at
  once as before.

## Rejected

- **Clearing the count on a right proof.** A password alone would start
  over the count of the codes tried at a sign-in's second step.
- **A count of its own for signatures.** The same password is guessed
  wherever it is asked: two counts are twice as many guesses.
