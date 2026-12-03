# 0176 — A sign-up's link lets its mailbox choose the password

- Status: Accepted
- Date: 2026-12-03
- Amends: 0058 (a sign-up proves its address)

## Context

A password sign-up keeps a request and mails a link to the address (ADR
0058); the account is made when the link is opened with the password
given at sign-up. An address has at most three live requests, so that
nobody can flood a mailbox with links: past them, a sign-up answers the
same and mails nothing.

Anyone may sign up with any address. Three sign-ups with someone's
address, with a password they alone know, used up its requests for a
day: the person's own sign-up then mailed nothing, and each link in their
mailbox asked for a password they never chose. The person who holds the
address could not create their account until the requests expired.

## Decision

- **The link's page offers to choose the password.** Beside the password
  given at sign-up, the page takes a new password and a display name. The
  link proves the mailbox, as a reset link does for an account; whoever
  holds it chooses the password, and the one given at sign-up is not
  kept.
- **The instance's rules hold as on any password set**: its length, the
  policy that decides whether the address may have an account, the
  network addresses allowed to sign in. The account is made, every
  request for the address goes, and the person is signed in, as before.
- **The mail says so**: someone who did not sign up may ignore it, or open
  the link and choose a password there.
- **The limit stays**: three live links per address, then nothing more is
  mailed. Each of them now serves the mailbox's holder.

## Consequences

- A sign-up made with someone else's address can no longer keep them out,
  and its password never becomes the account's: the person who opens the
  link sets it.
- Opening a link and choosing a password gives no more than a reset link
  would: both need the mailbox.
- The display name given at sign-up is replaced by the one chosen on the
  link's page, so a name someone else typed does not stay.

## Rejected

- **Letting a new sign-up replace the oldest request past the limit.**
  Each sign-up would mail again, and the limit would no longer bound what
  one address receives.
- **Choosing the password on the link's page only**, never at sign-up
  (rejected by 0058): the form would change shape between the first
  account, an invitation and the others. The password given at sign-up
  still opens the link; choosing one there is the way for whoever did not
  give it.
