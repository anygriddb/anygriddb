# 0175 — The sign-in events leave from their trail

- Status: Accepted
- Date: 2026-12-03
- Amends: 0056 (the SIEM webhook), 0084 (syslog over TLS), 0125 (one
  outbound service)
- Relates to: 0120 (the change trail leaves a copy), 0154 (the sign-in
  trail's purge)

## Context

Each event of the sign-in trail that a collector watches was queued as a
task of its own when it was written: three tries for the HTTPS collector,
five for syslog, a few seconds apart. A collector down for longer than ten
seconds, or a minute and a half, lost the events of that time, and nothing
said so: they were in no journal, and an administrator saw no failure. A
task that could not be queued was dropped in silence. For a security team
these are the events that matter most, a run of failed sign-ins first, and
a collector restarting is ordinary.

The change trail's copy (0120) already reads its trail after the last event
sent, in the order the events were written: a collector that refuses keeps
its place.

## Decision

- **Each collector reads the sign-in trail after the last event it took.**
  The HTTPS collector and syslog each keep their place, in
  `sign_in_feeds`: one down holds back neither the other nor the trail.
  A run sends the events a collector watches, one at a time, in the
  order they were written, as far as every transaction that could still
  write one below has ended, and moves the place on after each. A
  refusal stops that collector's run; the next one, a minute later at
  most, sends the same event again. An outage of any length loses
  nothing; an event may arrive twice, so each carries its `id`.
- **The order is the change trail's.** An event takes its transaction and
  its write order from the database, as the other trails do (0120,
  0174), and neither can be changed afterwards.
- **What is sent stays the same,** one event a message, with its `id`, and
  `occurredAt` the time the event was written rather than the time it
  was queued.
- **A collector named starts from that moment.** It is not sent the trail
  from before; one no longer named forgets its place. At the upgrade, a
  collector that still had events waiting takes them from the trail,
  from the oldest one waiting.
- **A reset link asked for goes too** (amends 0056): the one
  `anygriddb admin recover` gives an operator was on the trail and at no
  collector, though 0082 says the collector gets what the command does.
  A run of such requests is what a security team watches for.
- **An event recorded asks for a run** at once, so that a collector that
  answers gets it within seconds; a run every minute takes over when
  that request is lost.
- **An automation's call stays a step of its run** (amends 0125): it must
  answer before the next action, which may use what it changed, and its
  failure stops the run and is in the run's log, which is its journal.
  It does not go through the delivery journal.

## Rejected

- **The delivery journal of 0125.** It tries four times over half an
  hour, then needs a person to try again, one delivery at a time: a
  collector down for a night would leave hundreds to try by hand. The
  trail is already kept; a place in it is all a collector needs.
- **Batches, as the change trail's copy.** A collector's rules read one
  event a message; the copy's batches carry fingerprints, not the address
  or the method a rule needs.
