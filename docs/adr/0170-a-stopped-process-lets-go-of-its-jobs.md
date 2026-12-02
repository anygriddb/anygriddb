# 0170 — A stopped process lets go of its jobs

- Status: Accepted
- Date: 2026-12-02
- Amends: 0008 (graphile-worker for events and jobs)
- Relates to: 0115 (a burst of runs waits its turn), 0168 (a job's run
  holds what it makes)

## Context

A worker takes a job by writing its own id and the time on it. A job
taken by a process that then stops (killed, out of memory, a machine
turned off, a container stopped before it ended) stays taken: the
library frees it four hours later, a figure written in its code. Until
then a webhook's delivery, a mail to a collector, a row's events wait.
Then a job with attempts left runs, four hours late; one with none, as
an automation's run (tried once: it sends mail and calls addresses),
stays failed with no word, and its automation's log says nothing of it.

The library cannot tell a stopped worker from a slow one: it knows only
when a job was taken. A people-facing job has its own lease (ADR 0168);
the queue's other jobs have none.

A container stopped by Compose is killed after ten seconds, while the
process gives itself twenty to end what it runs.

## Decision

1. **A worker lives while its process holds a lock named after it.**
   Each process holds, on a connection of its own, a PostgreSQL advisory
   lock for each of its workers (`anygriddb.queue_worker`, the worker's
   id), taken as the worker starts. A process that stops, however it
   stops, lets go of them with its connection. A lost connection is
   opened again and takes them again.
2. **Every minute, a task of the instance's own lane releases the jobs
   of workers no session holds**, once a job of theirs is a minute old:
   a worker takes its lock well within that.
   - A job with attempts left runs again at once.
   - A job with none is failed with why (`Process stopped`), and an
     automation's run says so in its log, as a failed run. It is not run
     again: it may already have done what it does.
   - `anygriddb_queue_jobs_released_total` counts both.
3. **Compose gives the process thirty seconds to stop**, more than the
   twenty it gives itself.

## Consequences

- A stopped process's jobs run again, or are said to have stopped,
  within two minutes rather than four hours. No migration: the locks
  live in PostgreSQL's memory, and the jobs in the library's tables.
- A worker of a version before this one holds no lock: started beside
  this version, its jobs would be taken for a stopped process's. The
  supported shape is one API process, and an upgrade stops it first.
- A process whose lock connection alone is cut, while it goes on, may
  see a job of its released before it takes its locks again (a second).
  A job with attempts left then runs twice; one without is said stopped
  while it ends.

## Rejected

- **Freeing jobs older than a fixed time.** A long automation or copy is
  not a stopped one; a short time repeats what still runs, a long one is
  the four hours again.
- **A table of workers that each process renews.** The same answer, a
  migration and a write every few seconds; a lock costs nothing and goes
  with its process by itself.
- **Running an automation's run again.** It may have sent its mail or
  called its address before its process stopped.
