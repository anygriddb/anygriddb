# 0184 — A seal keeps the time of day a date's column holds

- Status: Accepted; amended by 0187
- Date: 2026-12-02
- Amends: [0118](0118-a-seal-knows-how-it-was-read.md) (a seal knows how it was read)

## Context

An Oracle `DATE` holds a day and a time of day. AnyGridDB shows it as a
date field: what a person reads, filters and writes is the day, and a day
written keeps the time the column held. A lock sealed the row as a read
gives it, so the time was not in the seal: another application could
change the time of a sealed row, and every check found the row as it was
sealed. A seal that cannot see part of what its row holds says the row
did not change when it did.

## Decision

- **A seal of format 3 keeps the time.** A date field whose day is read
  out of a stored value that holds a time (an Oracle `DATE`, or a
  `TIMESTAMP` behind a date field) seals `YYYY-MM-DD HH24:MI:SS`, with a
  `TIMESTAMP`'s fractions to nine digits. Every other value seals as in
  format 2, and the fingerprint's prefix says 3. A `DATETIME` of MySQL
  or MariaDB seals as format 3 reads it, in its zone whatever its year
  ([0187](0187-a-date-and-time-of-any-year.md)).
- **The time travels only to a seal.** A read gives it, beside the row's
  values, only when a seal asks for it: no page, filter, export or API
  call sees it, and none of them changes.
- **Earlier seals are renewed as 0118 renews the first.** A seal of format
  1 or 2 is compared by the reading that made it. When the row still holds
  what it says, read alike before and after the comparison (and in the
  copy of a synced table), it is sealed again in format 3, and its trail
  gets one `resealed` entry naming the format it came from, the
  fingerprint it replaces and the values sealed. Signatures keep the
  fingerprint they signed.

## Consequences

- After the upgrade, each sealed row of a client's table is sealed again
  at its next check, one entry in its trail, on every engine: the prefix
  changes even where no value does.
- A time changed on a sealed row before the upgrade cannot be told from
  one that was not: format 2 did not see it.
- A synced table's seal reads its copy, which holds the day a read gives:
  a time changed in the client's table is still not seen there. A table
  whose dates' times matter is sealed where it is read live.

## Rejected

- **Showing the time in the grid.** A date field that shows a time is a
  date-and-time field: every view, filter and formula over it would
  change, for a time that the people who read the table do not use.
- **Renewing only the tables that hold such a date.** Format 2 would stay
  a second reading of the same values, kept and compared for no row that
  needs it; one entry for each sealed row is the price of one reading.
