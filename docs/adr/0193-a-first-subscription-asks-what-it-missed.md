# 0193 — A page's first subscription asks what it missed

- Status: Accepted
- Date: 2026-12-06
- Amends: [0049](0049-realtime-gaps.md) (realtime gaps)

## Context

A page re-reads what it shows after any gap in its realtime link (ADR
0049), except one: a page whose first link opens at once reads nothing
twice. The record took the window between the page's first read and its
first subscription to be a few milliseconds. It is longer: the page reads
over HTTP as soon as it is drawn, while its link still opens, has its
session looked up, and subscribes. Tens of milliseconds on a quiet
machine, more under load.

Work done in the background lands in that window as easily as anywhere.
A client table set to be read from a copy makes its first copy at once,
in the queue; a page opened right after said "Copy in preparation"
until it was opened again, because the message that the copy had arrived
was sent between its read and its subscription. Another person's change
made then stays unseen the same way, until the next change or a reload.

## Decision

- **A subscribe says how long the page has been reading what the channel
  shows** (`since`, in milliseconds, from when the page first subscribed
  to it).
- **The server answers whether the channel changed meanwhile**: each
  process notes when it last heard a change on each channel (any message
  but who is where and a cell's lock), for two minutes, and when its bus
  last came back after losing messages. Its `subscribed` carries
  `missed: true` when one of those falls after the subscribe arrived,
  less `since`, less two seconds for the way there.
- **At such an answer the page re-reads**, as after a lost link. Without
  it, a first subscription still reads nothing twice.

## Rejected

- **Re-reading at every first subscription.** Correct, and it doubles
  every page's first reads (a grid's rows, the catalog, a dashboard) for
  a change that is rarely there.
- **Subscribing before reading.** The page would wait for its link to
  open before it shows anything, and a page without a link would show
  nothing.
- **Numbered messages replayed from a log**: still what ADR 0049
  rejected; a time per channel is enough to know that something came.

## Consequences

- A page opened while something changes re-reads once, at its first
  `subscribed`; on a quiet channel nothing changes from ADR 0049.
- A channel quiet for two minutes leaves no entry: the memory follows
  the channels that move, not those that exist.
- A page that does not send `since` (one loaded before an upgrade) is
  answered as before.
