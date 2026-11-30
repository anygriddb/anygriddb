# 0160 — A backup holds the whole database, and restores without a superuser

- Status: Accepted
- Date: 2026-11-30
- Relates to: 0003 (the application's role), 0119 (the trail answers to
  its owner)

## Context

Those who run AnyGridDB's database add to it: an extension that watches
its queries, a view or a schema for reports, a publication. The scripts
dumped and restored it as the role that owns AnyGridDB's tables, which is
no superuser:

- a table in another role's schema stopped the backup, and so every one
  after it;
- an extension (`pg_stat_statements`, say) was dumped, and then stopped
  the restore: creating one asks for a superuser. The backups looked
  sound until one was needed. With `--in-place`, the database was already
  dropped by then.

The move from PostgreSQL 17 to 18 did the same.

## Decision

1. **The backup holds all the database**, whoever made what it holds. It
   is made by `anygriddb_backup`, which each backup makes sure of:
   `pg_read_all_data` and `BYPASSRLS`, no superuser, no password, so that
   it signs in through the container's own socket alone. pg_dump as a
   superuser would run, with every right on the cluster, what a stolen
   application account put in its way.
2. **The restore is still the owner's**, for the same reason. It makes
   the schemas, then the superuser makes the extensions, from the
   server's own files, and puts back the rows they keep in tables of
   their own (PostGIS does), while the database holds nothing else. The
   owner then makes everything else, and any failure ends it.
3. **What only a superuser may make and the cluster then runs or reaches
   by itself is left out**, and named at the end: event triggers,
   publications, subscriptions, foreign servers and their tables, and user
   mappings. Making them again is an administrator's decision.
4. **Before anything changes**, the extensions the backup needs are
   looked for in the server, and the restore is refused when one is
   missing. With `--in-place`, the whole structure, without rows, is first
   restored in a temporary database.
5. The move to PostgreSQL 18 uses the same steps. It dumps as the old
   cluster's superuser, which runs alone, without a network or the
   application, and so needs no role added to the volume it leaves as it
   was.

## Consequences

- A backup made by an earlier version is restored the same way, and so
  now restores with its extensions.
- What is restored belongs to `POSTGRES_USER`, views and schemas someone
  else made included: they give them back to their owner and readers.
- A dump that holds something else only a superuser may make (a function
  in C, an operator class) still ends the restore, before anything
  changes: beside the database in service, or on the structure restored
  first for `--in-place`.

## Rejected

- **Dumping AnyGridDB's schemas alone:** a restore replaces the database,
  and would take the reports with it.
- **Leaving out what another role owns:** a table of AnyGridDB's under
  another owner, from an old restore by hand, would silently stay out.
- **Restoring as the superuser, then giving the rest to the owner:** it
  runs what the dump holds (a function, a check, an index's expression)
  with every right on the cluster.
