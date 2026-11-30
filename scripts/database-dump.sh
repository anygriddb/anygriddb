# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154 # shared with the scripts that source this
# Sourced by the scripts that dump the stack's database and put it back
# (ADR 0160). They set `compose`, the command that runs the stack, and
# define `read_dump`, which writes the dump, decrypted, on its output.
#
# The database may hold more than AnyGridDB's own: an administrator adds
# an extension, a view for a report, a schema. The dump holds all of it,
# and so is not made by the role that owns AnyGridDB's tables: it may not
# read what someone else made, and pg_dump stops at the first table it may
# not read. Nor is it made by the superuser, with whose rights pg_dump
# would run what someone put in its way: `anygriddb_backup` reads
# everything and changes nothing.
#
# It is put back by the tables' owner, never by the superuser, which would run
# what the dump holds with every right on the cluster. The superuser makes
# the extensions alone, which come from the server's own files, and the
# rows they keep in their own tables, while the database holds nothing
# else. What only a superuser may make and the cluster would then run or reach by itself (an
# event trigger, a subscription, a foreign server) is left out, and named.

# `postgres`, or the role an older volume was first made with.
SUPERUSER_SQL="select rolname from pg_roles where rolsuper order by rolname = 'postgres' desc, oid limit 1"

# It has no password, and so signs in through the container's socket alone.
BACKUP_ROLE=anygriddb_backup
BACKUP_ROLE_SQL="SET client_min_messages = warning;
SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '$BACKUP_ROLE') AS absent \\gset
\\if :absent
  CREATE ROLE $BACKUP_ROLE;
\\endif
ALTER ROLE $BACKUP_ROLE LOGIN INHERIT BYPASSRLS PASSWORD NULL
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT pg_read_all_data TO $BACKUP_ROLE;"

# Where the lists of a dump's entries are, in the database's container.
dump_lists=/tmp/anygriddb-dump-lists

# The dump, on the input of a command that may stop reading once it knows
# the dump's contents, which come first: what then writes it is told so.
from_dump() (
  set +o pipefail
  read_dump 2>/dev/null | "$@"
)

# Sorts the dump's entries by who makes them. A line of `pg_restore -l` is
# an entry's numbers, then its kind, before any name: a name cannot pass
# for a kind. Rows carry their table's number, and a sequence's place only
# its name: those of no table or sequence in the dump are an extension's.
read -r -d '' SORT_ENTRIES <<'SH' || true
set -e
umask 077
rm -rf "$1"
mkdir "$1"
cd "$1"
pg_restore -l >all
entry="^[0-9]+; [0-9]+ [0-9]+"
left="EVENT TRIGGER|PUBLICATION|PUBLICATION TABLE|PUBLICATION TABLES IN SCHEMA|SUBSCRIPTION|SUBSCRIPTION TABLE|FOREIGN DATA WRAPPER|SERVER|USER MAPPING|FOREIGN TABLE"
grep -E "$entry SCHEMA - " all >schemas || true
grep -E "$entry EXTENSION - " all >extensions || true
grep -E "$entry ($left) " all >left || true
awk '
  { named = $0; sub(/^[0-9]+; [0-9]+ [0-9]+ /, "", named) }
  FNR == NR {
    if ($2 == 1259 && named ~ /^TABLE /) tables[$3] = 1
    if ($2 == 1259 && sub(/^SEQUENCE /, "", named)) sequences[named] = 1
    next
  }
  $2 == 0 && named ~ /^TABLE DATA / && !($3 in tables) { print; next }
  $2 == 0 && sub(/^SEQUENCE SET /, "", named) && !(named in sequences) { print }
' all all >extension-rows
grep -vE "$entry (SCHEMA - |EXTENSION - |COMMENT - (EXTENSION|$left) |($left) )" all |
  grep -vxFf extension-rows >rest
SH

# The extensions the dump names and this server does not have.
# shellcheck disable=SC2016 # run in the container, where it expands
MISSING_EXTENSIONS='set -e
cd "$1"
psql -X -At -v ON_ERROR_STOP=1 -U "$2" -d "$3" \
  -c "select name from pg_available_extensions" | sort >available
sed -E "s/^[0-9]+; [0-9]+ [0-9]+ EXTENSION - (.*) $/\1/" extensions | sort >wanted
comm -13 available wanted'

# sort_dump <superuser> <database to ask>: the lists, in the container, and
# on the output the extensions this server lacks, one a line.
sort_dump() {
  from_dump "${compose[@]}" exec -T db sh -c "$SORT_ENTRIES" sh "$dump_lists" &&
    "${compose[@]}" exec -T db sh -c "$MISSING_EXTENSIONS" sh \
      "$dump_lists" "$1" "$2" </dev/null
}

# The whole dump is read for them, so only when there are any.
restore_extension_rows() {
  local admin="$1" database="$2"
  shift 2
  if ! "${compose[@]}" exec -T db test -s "$dump_lists/extension-rows" </dev/null; then
    return 0
  fi
  read_dump | "${compose[@]}" exec -T db pg_restore -U "$admin" -d "$database" \
    -L "$dump_lists/extension-rows" --no-owner --exit-on-error "$@"
}

# restore_dump <superuser> <owner> <database> [pg_restore options]: the
# schemas, the extensions and their rows, then everything else. Any
# failure ends it.
restore_dump() {
  local admin="$1" owner="$2" database="$3"
  shift 3
  from_dump "${compose[@]}" exec -T db pg_restore -U "$owner" -d "$database" \
    -L "$dump_lists/schemas" --no-owner --no-privileges --exit-on-error &&
    from_dump "${compose[@]}" exec -T db pg_restore -U "$admin" -d "$database" \
      -L "$dump_lists/extensions" --no-owner --no-privileges --no-comments \
      --exit-on-error &&
    restore_extension_rows "$admin" "$database" "$@" &&
    read_dump | "${compose[@]}" exec -T db pg_restore -U "$owner" -d "$database" \
      -L "$dump_lists/rest" --no-owner --no-privileges --no-security-labels \
      --exit-on-error "$@"
}

# Names what the restore left out, for whoever made it to make it again.
say_left_out() {
  local left
  left="$("${compose[@]}" exec -T db sed -E 's/^[0-9]+; [0-9]+ [0-9]+ /  /' \
    "$dump_lists/left" </dev/null 2>/dev/null)" || left=""
  if [[ -z "$left" ]]; then return 0; fi
  echo "Left out, for an administrator of the database to make again:"
  printf '%s\n' "$left"
}

forget_dump() {
  "${compose[@]}" exec -T db rm -rf "$dump_lists" </dev/null >/dev/null 2>&1 || true
}
