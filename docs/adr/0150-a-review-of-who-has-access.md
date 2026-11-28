# 0150 — A review of who has access

- Status: Accepted
- Date: 2026-11-28
- Relates to: 0071 (the auditor), 0073 (the proof), 0128 (who gives which
  role), 0131 (attributions), 0146 to 0148 (roles that end)

## Context

Where AnyGridDB is meant to run, access rights are reviewed at regular
intervals by whoever answers for the data, and the review is kept as
evidence: a bank's controls, a health data host's, a ministry's all ask
for it. Until now an administrator exported "Who has access" from
Administration › Security and sent it to each base's owners; their answers
came back by mail, nothing recorded who confirmed what, and a role they
said to remove was removed by hand, later, or not at all.

## Decision

1. **An administrator starts a review** from Administration › People ›
   Access reviews: its name, its last day, and what it covers, every base
   or the bases chosen, with or without the roles of Administration.
2. **Its lines are the roles held when it starts**: each role of a person
   or a group on a base or a table of a live base, and each role of
   Administration but an administrator's, which only another
   administrator changes, on the account's page. A line keeps what names
   the role (its base, its table, its role, its end), so the review still
   says what was reviewed once the role, the table or the base is gone. A
   role given after the start waits for the next review; one changed or
   taken away meanwhile, by any other way, says so and asks no answer.
3. **Who answers a line is who could change the role**: on a base or a
   table, whoever manages the base's members and could give that role
   (ADR 0128), from the review's own page, outside Administration; a role
   of Administration, an administrator. An administrator may answer every
   line, from Administration, with its proof (ADR 0073). Nobody answers
   for their own role, nor for the role of a group they are in, and
   nobody answers while acting as someone else (ADR 0091), nor through an
   API token: the review asks the person.
4. **An answer keeps the role or removes it**, with a note if one is
   wished. Removing takes the role away at once, as its own page would:
   on the change trail under the reviewer's name, the review as its
   reason; a role of Administration on the sign-in trail too. A base
   keeps an owner: its last owner's role cannot be removed. A role kept
   may still be removed while the review is open; a role removed is gone.
5. **Who has lines to answer is told** when the review starts, and again
   three days before its last day if lines are left, once each time
   (`access_review`, a person event, ADR 0123): those who manage a base's
   members on the review's own page, administrators in Administration,
   where an administrator who also manages a base is told once. A review
   started within three days of its last day is told once, at its start.
6. **An administrator closes the review**: nothing is answered after,
   and where each role stood then is kept with its line, so that a later
   change does not move the evidence. A line nobody answered stays "not
   reviewed", and its role as it was. A review is kept with its lines,
   who answered each and when, read by administrators and auditors, and
   taken out as a CSV file by whoever may export the trails: the evidence
   an auditor asks for.

## Not now

- Removing at the close what nobody kept: a choice that takes access away
  from many at once, to be asked for first.
- Reviewing who is in a group: the group's role is reviewed, its members
  are the account managers' (ADR 0126).
- Tokens, links and feeds: they are listed, with their author and end,
  in Administration › Sharing › Access (ADR 0131), and end on their own.
- A review that starts again by itself every quarter.
- "Keep until a day" as an answer: the role's end is set where it is
  given (ADR 0146, 0147).

## Consequences

- A review's answers are kept in the instance, and a role a reviewer
  says to remove is removed when they say it.
- A person erased (ADR 0051) leaves their lines without their name, as
  the trails do: the role, its base and its answer stay.
- Lines are copies: a review started on a large instance writes one row
  for each role in its scope, up to a ceiling in the catalogue
  (`review.lines`).
