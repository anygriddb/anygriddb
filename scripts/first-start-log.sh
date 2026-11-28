#!/usr/bin/env bash
# What PostgreSQL's log of a first start says that an operator would stop
# on, read on standard input: each warning or error is printed, and the
# status is 0 when there is one, as grep's. A client that connects while
# the cluster is still starting is refused, and the server writes that
# refusal as FATAL: the health probe knocking a moment early, not a
# failure of the database, and left out.
set -euo pipefail
grep -vE 'FATAL: +the database system is starting up$' |
  grep -E '^initdb: warning|(WARNING|ERROR|FATAL|PANIC):'
