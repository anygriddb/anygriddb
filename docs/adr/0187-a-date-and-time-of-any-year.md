# 0187 — MySQL and MariaDB read a date and time of any year in its zone

- Status: Accepted
- Date: 2026-12-03
- Amends: [0005](0005-multi-dialect-read-engine.md) (one read engine, several engines), [0184](0184-a-seal-keeps-a-dates-time-of-day.md) (a seal keeps a date's time of day)

## Context

A `DATETIME` has no zone: it is in the source's, and the read engine
turns it into an instant with `CONVERT_TZ`. A day, an hour or a format
of an instant in the reader's zone goes through `CONVERT_TZ` too, and so
does a text that names its offset. `CONVERT_TZ` converts only inside the
range of `TIMESTAMP`: before 1970, on MySQL and MariaDB, and after 2038
on MariaDB, it gives the value back as it is, even between two fixed
offsets. MySQL's zone tables also end in 2037, so a date of 2050 reads
with no summer time inside its range. A birth in New York in 1955 read
five hours early, a day in Paris before 1970 could be the day before, and
a write put the UTC clock where the source's was expected.

## Decision

- **Inside [1970-01-02, 2038-01-01), `CONVERT_TZ`.** The engine's zone
  tables keep deciding every value its other readers see the same way.
- **Outside it, the zone's own history.** The process reads, once a zone,
  its offsets from 1800 to 2100 in its IANA data, and the statement
  carries them as one search: `INTERVAL` finds, by halves, the last shift
  the value has reached among their instants in whole seconds since 1800,
  and `ELT` its offset, named once, by a digit of a text a shift; past
  2100, 2100's last offset holds. A value is named once in the statement when it is not a plain
  column. A fixed offset in a text is subtracted, never converted.
- **The reader's zone is bound as before.** Its name travels beside its
  parameter to what builds the statement, which writes only offsets and
  instants it worked out itself.
- **A write outside the span** sends the source's wall clock worked out in
  the process; inside it, `CONVERT_TZ` as before, so that a row reads back
  as it was written.
- **A seal of format 3 reads so.** A seal of format 2 is compared by the
  reading that made it, `CONVERT_TZ` alone, then renewed in format 3 as
  0184 renews it; format 1 kept its own.

## Consequences

- A statement over a zone that shifts often carries a few hundred more
  numbers for each value it converts, some 3 KB for Paris.
- A zone's history costs a process some 40 ms the first time it is read,
  its offsets read two days apart: a stay at one offset shorter than that
  would be missed. The IANA data of 2026 holds none under 167 hours.
- A sealed `DATETIME` outside the span in a source whose zone is not UTC
  is sealed again at its next check, in the source's zone, as every seal
  of format 2 is.
- A zone's history is the process's IANA data, the engine's inside the
  span: where they disagree, the value read at the span's edge shifts by
  their difference.

## Rejected

- **A condition a shift, `CASE WHEN value < '…' THEN …`.** MariaDB took
  some 70 KB to compile each: one statement of forty formulas read in
  Paris's zone took 7.1 GB of the client's server, 2.1 GB as one search.
  Each number a statement names costs it too, hence the offsets'
  digits.
- **Reading the engine's zone tables.** A dedicated account cannot read
  `mysql.time_zone_*`, and they end in 2037.
- **The offset at the span's edge for every value outside it.** Summer
  time before 1970 is not that of 1970, and some zones changed rules.
