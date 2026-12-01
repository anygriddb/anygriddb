# 0169 — An import's file is kept while it may be read

- Status: Accepted
- Date: 2026-12-01
- Amends: 0149 (an import tried again)
- Relates to: 0064 (a file staged for its import), 0078 (a workbook),
  0168 (what a run of a job holds)

## Context

A file sent for an import waits in the store for its job, with a
deadline: half an hour, then two hours once the job is asked for. The
deadline did not depend on what became of the job. One that waited or
ran longer than that could lose its file. An import that stopped offers
"Try again" for as long as it is listed, a week by default, and past the
two hours it answered "Import expired: drop the file again". Its author
did, and the lines already in were added a second time, which is what
taking an import up where it stopped is for.

## Decision

1. **A file is kept to its deadline, and past it while a job may still
   read it**: one that waits or runs, or an import that stopped and may
   be taken up again. Reading it and purging it ask the same question.
2. **It goes when nothing may read it any more**: at once when its import
   ends well, and otherwise at its deadline, or at the hourly purge when
   that is past. A cancelled import, and one that may not be taken up
   again, keep theirs no longer than before. An import's file goes with
   its task at the latest.
3. **An import tried again whose file is gone says so** by a code of its
   own (`import_file_gone`): to leave out the lines it had already added.
   It is not offered again.

## Consequences

- The file of an import that stopped and may be taken up again, with the
  personal data it holds, is kept until it is taken up, or until its task
  is purged: a week, unless "Limits and usage" says otherwise. It was two
  hours. Only the person who sent it can have it read.
- No migration: a job already says which file it reads.

## Rejected

- **A longer deadline.** Any would be too short for some import, and too
  long for every file that nothing needs.
- **Offering "Try again" for two hours only.** An import that stops in
  the night would be left to be finished by hand in the morning.
