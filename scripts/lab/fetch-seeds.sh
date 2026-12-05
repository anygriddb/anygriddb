#!/usr/bin/env bash
# Downloads the lab's sample databases from their pinned upstream versions
# into docker/lab/seeds (not committed), and checks each file's SHA-256.
# Two MySQL fixes of Northwind are applied here, then checked too.
# Without a flag: the four databases the sample suites read (Chinook,
# Northwind, Sakila, Pagila). --lab adds the ones the lab alone loads
# (DVD Rental, World, Employees); the two SQL Server backups are large
# and come one flag each.
# Usage: ./scripts/lab/fetch-seeds.sh [--lab] [--adventureworks]
#   [--wideworldimporters] [--all]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# HTTPS only; a server's passing error (a 502 for a minute) is tried
# again, five times, half a minute apart.
CURL=(curl -fsSL --proto '=https' --tlsv1.2 --retry 5 --retry-delay 30)
SEEDS="$ROOT/docker/lab/seeds"
WITH_LAB=0
WITH_AW=0
WITH_WWI=0
for arg in "$@"; do
  case "$arg" in
    --lab) WITH_LAB=1 ;;
    --adventureworks) WITH_AW=1 ;;
    --wideworldimporters) WITH_WWI=1 ;;
    --all)
      WITH_LAB=1
      WITH_AW=1
      WITH_WWI=1
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

CHINOOK=https://github.com/lerocha/chinook-database/releases/download/v1.4.5
PAGILA=https://raw.githubusercontent.com/devrimgunduz/pagila/pagila-v3.1.0
NORTHWIND=https://raw.githubusercontent.com/harryho/db-samples/9bd103fc8b12b1453c8d02571e413fc7fa65ecdb
SAKILA=https://downloads.mysql.com/docs/sakila-db.tar.gz
DVDRENTAL=https://raw.githubusercontent.com/neondatabase-labs/postgres-sample-dbs/3da79f6fa6d096375fd1254735c7ce31dc6ea47d/dvdrental.sql
WORLD=https://downloads.mysql.com/docs/world-db.zip
EMPLOYEES=https://codeload.github.com/datacharmer/test_db/tar.gz/refs/tags/v1.0.7
AW=https://github.com/Microsoft/sql-server-samples/releases/download/adventureworks/AdventureWorks2022.bak
WWI=https://github.com/Microsoft/sql-server-samples/releases/download/wide-world-importers-v1.0/WideWorldImporters-Full.bak
WWI_DW=https://github.com/Microsoft/sql-server-samples/releases/download/wide-world-importers-v1.0/WideWorldImportersDW-Full.bak

# Fails when a file is not the one pinned.
check() {
  local expected=$1 file=$2
  local actual
  actual=$(sha256sum "$file" | cut -d' ' -f1)
  if [[ "$actual" != "$expected" ]]; then
    echo "SHA-256 mismatch for $file: $actual, expected $expected" >&2
    rm -f "$file"
    exit 1
  fi
}

# Downloads once; a file already there is checked again.
fetch() {
  local url=$1 file=$2 expected=$3
  mkdir -p "$(dirname "$file")"
  if [[ ! -f "$file" ]]; then
    echo "==> $(basename "$file")"
    "${CURL[@]}" -o "$file.part" "$url"
    mv "$file.part" "$file"
  fi
  check "$expected" "$file"
}

fetch "$CHINOOK/Chinook_PostgreSql.sql" "$SEEDS/chinook/Chinook_PostgreSql.sql" \
  e3fde5c1a5b51a2a91429a702c9ca6e69ba56e6c7f5e112724d70c3d03db695e
fetch "$CHINOOK/Chinook_MySql.sql" "$SEEDS/chinook/Chinook_MySql.sql" \
  02a1835417c3ea19bff64e1d1f22be738ce51b3f88b0473c24eebff9a3ccde4b
fetch "$CHINOOK/Chinook_SqlServer.sql" "$SEEDS/chinook/Chinook_SqlServer.sql" \
  5ea75c9e925ead917d3fabea6ed3cc8c1ff1d036b61e915c94631aafa2b0802b
fetch "$CHINOOK/Chinook_Oracle.sql" "$SEEDS/chinook/Chinook_Oracle.sql" \
  8db05a9b191c5c02d3f92c7775f7f581a611f5a46ba6ba8b614a042736dadcda

fetch "$PAGILA/pagila-schema.sql" "$SEEDS/pagila/pagila-schema.sql" \
  8ce358e4c8014087b85296694a0893887bd7a4190e3ce407f2721b86b98e5707
fetch "$PAGILA/pagila-data.sql" "$SEEDS/pagila/pagila-data.sql" \
  fb81bec377687c83e11d2a24916ae28656d85550bf0ada798305bf7e2af9823b

fetch "$NORTHWIND/pgsql/northwind.sql" "$SEEDS/northwind/northwind.pgsql.sql" \
  ecd1a9d2f9c3a03117c9e01406608c0c255d0437ab9dbc9c21418a0e0901aae0
fetch "$NORTHWIND/mssql/northwind.sql" "$SEEDS/northwind/northwind.mssql.sql" \
  c26608b4bab5616839bbf7498a61e0445a5c3b6960858519a507ae3068d8f3df
fetch "$NORTHWIND/mysql/northwind.sql" "$SEEDS/northwind/upstream.mysql.sql" \
  157a3acb2fccc4b30fb66e6a998fdde1a53f3b44a8da753ed9c231dcf4fe2595
# InnoDB needs orderId alone as the key OrderDetail refers to; MariaDB has
# no utf8mb4_0900_ai_ci collation.
if [[ ! -f "$SEEDS/northwind/northwind.mysql.sql" ]]; then
  sed 's/  ,PRIMARY KEY (orderId,custId)/  ,PRIMARY KEY (orderId)/' \
    "$SEEDS/northwind/upstream.mysql.sql" >"$SEEDS/northwind/northwind.mysql.sql"
fi
check 057b662f82d97b9edf27ee4d050770d1a6df78e1cd817a15230baf5657d515c4 \
  "$SEEDS/northwind/northwind.mysql.sql"
if [[ ! -f "$SEEDS/northwind/northwind.mariadb.sql" ]]; then
  sed 's/utf8mb4_0900_ai_ci/utf8mb4_unicode_ci/g' \
    "$SEEDS/northwind/northwind.mysql.sql" >"$SEEDS/northwind/northwind.mariadb.sql"
fi
check 6437de5c639afda0329556ee90a7e063f503a9f1ea9e99349702caf2eb083b80 \
  "$SEEDS/northwind/northwind.mariadb.sql"

# MySQL publishes Sakila without a version: its two files are checked.
if [[ ! -f "$SEEDS/sakila/sakila-schema.sql" || ! -f "$SEEDS/sakila/sakila-data.sql" ]]; then
  echo "==> sakila-db.tar.gz"
  mkdir -p "$SEEDS/sakila"
  work=$(mktemp -d)
  "${CURL[@]}" -o "$work/sakila.tar.gz" "$SAKILA"
  tar -xzf "$work/sakila.tar.gz" -C "$work"
  cp "$work/sakila-db/sakila-schema.sql" "$work/sakila-db/sakila-data.sql" "$SEEDS/sakila/"
  rm -rf "$work"
fi
check b32170e1e2ad5828749b61a5ec896155bcd143104b076e5ee8a3a3b013f44915 \
  "$SEEDS/sakila/sakila-schema.sql"
check 8c228c678cec6ea9e5145ea868f48be87982252e806a547dcddb67758cadf174 \
  "$SEEDS/sakila/sakila-data.sql"

if [[ "$WITH_LAB" -eq 1 ]]; then
  fetch "$DVDRENTAL" "$SEEDS/dvdrental/dvdrental.sql" \
    fa73f75e117e7f2af010ba7542b224d76897a17ac4972be257513c86ad4da12a

  # MySQL publishes World without a version, as it does Sakila: the
  # archive and the file it holds are both checked.
  if [[ ! -f "$SEEDS/world/world.sql" ]]; then
    echo "==> world-db.zip"
    mkdir -p "$SEEDS/world"
    work=$(mktemp -d)
    "${CURL[@]}" -o "$work/world-db.zip" "$WORLD"
    check fdb10ffb615ab00e8d8972d8410f20ea58d206c1c6d111baa8aa7d4651bfd231 \
      "$work/world-db.zip"
    unzip -q -o "$work/world-db.zip" -d "$work"
    cp "$work/world-db/world.sql" "$SEEDS/world/world.sql"
    rm -rf "$work"
  fi
  check dc96faace01d61c3d571c45f0fa55a5c9dd26baa2a700f05a6fd74f382482b7b \
    "$SEEDS/world/world.sql"

  # Employees is kept as its archive: seed.sh unpacks it where it loads it.
  fetch "$EMPLOYEES" "$SEEDS/employees/test_db-1.0.7.tar.gz" \
    dddfdb13228d9eec9fd76a3e316037a279768155e015f08fb5302bf6a6541250
fi

if [[ "$WITH_AW" -eq 1 ]]; then
  fetch "$AW" "$SEEDS/adventureworks/AdventureWorks2022.bak" \
    d17567adb1521f972e1dc183a7216cea869c4580b5d75632425bcadbaf82ce5e
fi

if [[ "$WITH_WWI" -eq 1 ]]; then
  fetch "$WWI" "$SEEDS/wideworldimporters/WideWorldImporters-Full.bak" \
    e842bad6ce02f74f166947e559dab1b476edd7eaae3da2ab9e3f522f1dd87124
  fetch "$WWI_DW" "$SEEDS/wideworldimporters/WideWorldImportersDW-Full.bak" \
    e2f4a37c2db3aa494ca8f7bee2f52372b3d2cceac2ec7e3aa3b140bd1e77bee5
fi

echo "==> Seeds ready in $SEEDS"
