# Operating AnyGridDB

Runbook for Docker Compose. Procedures were tried on a stack of their own
before they were written down. Assumes Docker Engine, Compose, TLS, and a
collector of your own are known.

| Task                                     | Section                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| Install a release                        | [Install](#install)                                                                       |
| Choose the machine                       | [What machine](#what-machine)                                                             |
| Change the encryption key                | [Changing the encryption key](#changing-the-encryption-key)                               |
| Keep files in an S3 store, or move them  | [Where files are kept](#where-files-are-kept)                                             |
| Set `PUBLIC_URL` / TLS                   | [Address people open](#address-people-open-public_url)                                    |
| Run behind a reverse proxy               | [Behind a reverse proxy](#behind-a-reverse-proxy)                                         |
| Get back in as an administrator          | [When no administrator can sign in](#when-no-administrator-can-sign-in)                   |
| Upgrade AnyGridDB                        | [Update AnyGridDB](#update-anygriddb)                                                     |
| Move PostgreSQL 17 → 18                  | [PostgreSQL 17 to 18](#postgresql-17-to-18)                                               |
| Limit an earlier stack's PostgreSQL role | [A stack made before the role was limited](#a-stack-made-before-the-role-was-limited)     |
| Back up and restore                      | [Backups](#backups)                                                                       |
| Use a managed PostgreSQL                 | [A PostgreSQL of your own](#a-postgresql-of-your-own)                                     |
| Provision accounts (SCIM)                | [Provisioning with SCIM](#provisioning-with-scim)                                         |
| Script Administration                    | [The administration API](#the-administration-api)                                         |
| Run several API processes                | [Several API processes](#several-api-processes)                                           |
| See and set the limits                   | [Limits and usage](#limits-and-usage)                                                     |
| Size memory for large reads              | [How much a read may hold](#how-much-a-read-may-hold)                                     |
| Ship logs / metrics                      | [Shipping logs](#shipping-logs-to-a-collector), [Metrics and traces](#metrics-and-traces) |
| Send sign-in events to a collector       | [Sign-in events to a collector](#sign-in-events-to-a-collector)                           |
| Notify when something fails              | [Notifications](integrations/notifications.md)                                            |
| Ping a monitor when a job runs           | [Heartbeats](integrations/heartbeats.md)                                                  |
| Post into a room or Alertmanager         | [Rooms and alerts](integrations/rooms.md)                                                 |
| Scrape Prometheus                        | [Metrics](integrations/metrics.md)                                                        |
| Send errors and traces                   | [Errors and traces](integrations/errors.md)                                               |
| See whether the instance can serve       | [Health](integrations/health.md)                                                          |
| Let an application ask people for access | [Applications (OAuth)](integrations/oauth.md)                                             |
| Acceptance checklist                     | [Acceptance checklist](#acceptance-checklist)                                             |

## Install

Release tag `vX.Y.Z` only, never `main` (ADR 0048). Needs Docker Engine +
Compose plugin (2.26+), `curl`, `openssl`, and a free host port (3000 by
default). Scripts under `scripts/` need a checkout (`git`).

Published image, pinned by version and digest:

```sh
version=X.Y.Z   # the release to install, from GitHub Releases
files="https://raw.githubusercontent.com/anygriddb/anygriddb/v$version/docker"
mkdir anygriddb && cd anygriddb
curl -fsSLO "$files/compose.yml"
curl -fsSLO "$files/compose.release.yml"
curl -fsSL -o .env "$files/.env.example"
curl -fsSLO "https://github.com/anygriddb/anygriddb/releases/download/v$version/image-pin.env"
# .env before first start: POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB,
# PUBLIC_URL, AUTH_ENCRYPTION_KEY (`openssl rand -base64 32`). Keep the key apart.
docker compose -f compose.yml -f compose.release.yml \
  --env-file .env --env-file image-pin.env up -d
```

Further commands in this guide are written as from a checkout's `docker/`.
On an install as above, always pass the release files and pin:

```sh
docker compose -f compose.yml -f compose.release.yml \
  --env-file .env --env-file image-pin.env …
```

Without them Compose builds or starts the wrong image. Extra overlays
(`compose.s3.yml`, `compose.proxy.yml`, `compose.secrets.yml`) are fetched
the same way and added with their own `-f`.

**Product constraints on first start**

- `POSTGRES_PASSWORD`: any character (`openssl rand -hex 24` makes one);
  single-quoted in `.env` when it holds `$` or a space. Wrong password on
  empty volumes: `down -v` then `up -d`.
- `POSTGRES_USER`: any name but `postgres` (refused before create).
- First account: one-shot token (ADR 0080), once, one hour:

```sh
docker compose -f compose.yml -f compose.release.yml \
  --env-file .env --env-file image-pin.env exec app anygriddb install-token
```

- Give Compose **both** `.env` and `image-pin.env` (pin alone hides `.env`).
  Image is multi-arch; digest covers both. Verify before install, with the
  GitHub CLI (2.49 or later) signed in (`gh auth login`, any account: the
  attestations of a public repository are read with a token):

```sh
. ./image-pin.env
gh attestation verify "oci://$ANYGRIDDB_IMAGE@$ANYGRIDDB_DIGEST" \
  --repo anygriddb/anygriddb
```

SPDX SBOMs ship per arch on the release
(`anygriddb-amd64.spdx.json`, `anygriddb-arm64.spdx.json`).

A PostgreSQL of your own takes `compose.managed.yml` and
`compose.managed.release.yml` instead: [below](#a-postgresql-of-your-own).

From a checkout instead:

```sh
git clone https://github.com/anygriddb/anygriddb.git && cd anygriddb
git checkout "$(git tag --list 'v*' --sort=-v:refname | head -n 1)"
cd docker && cp .env.example .env
# fill POSTGRES_*, PUBLIC_URL, AUTH_ENCRYPTION_KEY
../scripts/build-image.sh
docker compose up -d
```

HTTPS only on `PUBLIC_URL` (ADR 0029). Without your cert, the instance
makes its own authority; fingerprint in the start log and Administration >
Health. TLS 1.2 or 1.3; over 1.2, AES-GCM and ChaCha20-Poly1305 with an
ECDHE exchange only, never CBC, for browsers and a proxy in front alike.
HSTS comes with your certificate only: with the instance's authority, it
would leave a browser that does not trust it yet no way past its warning.
`AUTH_ENCRYPTION_KEY` seals source passwords, second factors, and
TLS keys — lose it and they stay closed. Leave disk room under `/tmp` for
the largest upload/import/export/snapshot.

A modified build that must offer its source: set `SOURCE_URL` before build
(shown in About).

### What machine

Measured with the release's composition, the application and PostgreSQL
held to the limits below, on a table of 100,000 generated rows that ten
people and two integrations read, sort, search and write at once:

| Application + PostgreSQL                           | What it gives                                                                                                                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 CPU, 1.5 GiB (1 CPU, 1 GiB + 1 CPU, 512 MiB)     | 95% of calls under 0.3 s, 99% of sorts and searches under 1.7 s, none failed in 30 minutes. The application peaked at 360 MiB, PostgreSQL at 280 MiB                          |
| 1 CPU, 1 GiB (0.6 CPU, 640 MiB + 0.4 CPU, 384 MiB) | Holds, slowly: 95% of calls under 3 to 12 s, by the minute. A sort of the 100,000 rows may pass a read's time and answer `read_timeout` (503): 6% of sorts did, in 15 minutes |
| 512 MiB (320 + 192 MiB)                            | Too small: PostgreSQL's defaults do not fit in 192 MiB                                                                                                                        |

The first is the smallest machine for daily work; the second, for a
trial. An object store in the stack, a large import or export, and a
client database on the same machine come on top.

### Secrets from files

Any of `DATABASE_URL`, `DATABASE_PASSWORD`, `AUTH_ENCRYPTION_KEY`,
`AUTH_ENCRYPTION_PREVIOUS_KEYS`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`,
`SMTP_PASSWORD`, `OIDC_CLIENT_SECRET`, `METRICS_TOKEN`,
`OTEL_EXPORTER_OTLP_HEADERS` may use `NAME_FILE` instead of `NAME`. Both set
is refused at start. Trailing newline ignored. App user is 1000.
`DATABASE_PASSWORD` gives the password apart from `DATABASE_URL`, which then
needs none: it may hold any character, where the address would need `/`,
`?`, `#` and `%` percent-encoded.

Bundled DB secrets out of `.env`:

```sh
scripts/install.sh
scripts/compose.sh up -d
```

`install.sh` writes `secrets/` beside `.env` and mounts via
`compose.secrets.yml`. `compose.sh`, `backup.sh`, `restore.sh`,
`upgrade-postgres.sh` read the same files. Pass the same `-f` set the stack
runs with.

### Email and single sign-on: Administration, or the environment

SMTP / OIDC / SAML: Administration → Connections after the first account, or
env vars (`SMTP_*`, `OIDC_*`, `OIDC_TRUST_ADDRESSES`, `SAML_*`, `SAML_TRUST_ADDRESSES`,
`ATTACHMENT_MAX_BYTES`). Environment wins; Administration shows it without
secrets and cannot change it (ADR 0083). Half a config is none. A relay
whose certificate a private authority signs: paste that authority in
Administration, or name its PEM file in `SMTP_CA_FILE` beside `SMTP_HOST`;
the certificate is still verified.

**Addresses a provider does not prove** (ADR 0164). A first sign-in makes an
account, or reaches the one with the same address, only with a proved
address: an OIDC provider says `email_verified: true`, or **This identity
provider verifies addresses** is on (`OIDC_TRUST_ADDRESSES=true`,
`SAML_TRUST_ADDRESSES=true`), for an OIDC provider that does not say or for
SAML, which cannot. Either variable acts only beside its provider's others in
the environment: alone, beside a provider saved in Administration, it changes
nothing. Locked out by it: the recovery command with `--create` ("When no
administrator can sign in"), then turn it on in Administration. Turn it on only if people cannot change their address at
the provider without proving it. `email_verified: false` is always refused.
The second factor here is still required when set. Bound accounts are found
by subject afterwards, whatever their address says.
Transient/address NameIDs bind nothing. Email notifies when an existing
account is bound.

**Bindings before 0.4.0** may be address-only; they survive upgrades. Audit:

```sql
SELECT u.email, i.provider, i.issuer, i.subject, i.created_at, i.last_seen_at
FROM sso_identities i JOIN users u ON u.id = i.user_id
WHERE i.provider = 'saml' AND i.created_at > u.created_at
ORDER BY EXISTS (SELECT 1 FROM attributions a WHERE a.user_id = u.id
  AND a.instance_role = 'administrator') DESC, i.created_at;
```

Unlink in Administration, then end sessions.

**Second factor.** Whoever holds a role of Administration always keeps an
authenticator app or a passkey of their own, even with
**Trust the identity provider's second factor** (ADR 0163). Others: provider `amr`/`acr`
or SAML auth class can replace the local factor when that setting is on.

**Sessions.** SAML sessions never outlive `SessionNotOnOrAfter`. Disabling at
the IdP does not end sessions or API tokens here — disable/deprovision here,
or OIDC back-channel logout URL under Connections. Sign-out here leaves the
IdP session for other apps.

**SSO-only** offers to end password sessions and revoke non-admin API tokens.
It turns on only while an active admin has a password. Last provider and last
admin with a password cannot be removed while on, by Administration or by
SCIM.

**SAML cert rotation:** paste new PEM beside old, switch, remove old. OIDC
must sign ID tokens with a published key.

### Encryption at rest

`AUTH_ENCRYPTION_KEY` ciphertext stays sealed wherever copied. Rows, trail,
and files are as safe as their storage: put `postgres_18` and files
(`files` volume or bucket) on encrypted storage with a key kept apart.

S3 object encryption optional: `S3_SERVER_SIDE_ENCRYPTION=AES256` or
`aws:kms` (+ `S3_KMS_KEY_ID`). Service must accept it or uploads fail.

### Changing the encryption key

1. `docker compose exec app anygriddb keys new` → `20261113:Jm0…=`
2. Move old key to `AUTH_ENCRYPTION_PREVIOUS_KEYS` (prefix `0:` if it had no
   id); put new key in `AUTH_ENCRYPTION_KEY`.
3. `docker compose up -d`
4. `docker compose exec app anygriddb keys rotate` then `keys status`
5. When status shows only the new key, drop the old from
   `AUTH_ENCRYPTION_PREVIOUS_KEYS` but keep it with backups made under it.
   If the change trail goes to a collector, its batches already sent keep
   the key that signed them (status counts them): keep the old key there
   as long as `anygriddb trail verify` must check them.

Backup codes are hashes: tell people to remake them (Account > Security)
before removing the previous key.

### Uploads

Written to system temp, then to the files store — never whole in memory.
`UPLOAD_CONCURRENCY` 1–64 (default 8); over → 503 + `Retry-After`. Files
read for an import: two at once per process, each in a worker of its own
(`import.parse_heap_mb`); a preview past that → 503 `imports_busy`, an
import waits (ADR 0183). Public
forms: 30 files/min/address; unclaimed after a day purged hourly (ADR 0062).

### Where files are kept

Default: `files` volume. S3: `compose.s3.yml` (needs `RUSTFS_ACCESS_KEY` /
`RUSTFS_SECRET_KEY`) or `STORAGE_DRIVER=s3` + `S3_*`.

Migrate with both stores configured (`STORAGE_DRIVER` must be `disk` when
S3 vars are set but you still use disk):

```bash
docker compose exec app anygriddb storage migrate --from disk --to s3
# switch STORAGE_DRIVER, up -d, migrate again for files written meanwhile
```

`anygriddb storage sweep [--dry-run]` removes orphan uploads older than a
day. One store per instance; restore DB with files of the same moment.

A transfer with an S3 store takes as long as it needs: a large file read
over a slow link, or copied by `storage migrate`, streams to its end. What
is bounded is how long the store keeps it waiting: 60 s for its answer,
and 60 s for its next bytes either way (`timeout.object_store_ms`).

A store that cannot serve (down, unreachable, silent past that minute, or
answering that it failed) loses nothing, and rows are still written. An
upload or a file's read answers `503 storage_unavailable` with
`Retry-After`, never as a file that is gone, and
`anygriddb_storage_unavailable_total` counts such calls. Health's storage
check waits 10 s for the store (`timeout.object_store_connect_ms`) and
then says `s3: storage_unavailable`. Once the store is back, everything
it held is read again.

### When the key does not open the certificates

Authority keys on `tls` are sealed with `AUTH_ENCRYPTION_KEY`. Wrong key →
`certs` or managed `app` exits. Put the sealing key back (or in
`AUTH_ENCRYPTION_PREVIOUS_KEYS`). If lost for good:

```bash
docker compose down
docker compose run --rm certs anygriddb tls reset --yes
docker compose up -d
# managed: run --rm app anygriddb tls reset --yes
```

Workstations and client DBs that trusted the old authority must take the
new one. Sealed DB secrets stay closed.

### Replacing your own certificate

`TLS_CERT_FILE` holds your certificate, then its intermediates; a private
root may be left out. Replace `TLS_CERT_FILE` / `TLS_KEY_FILE` together;
reloaded every minute. Mismatched pair refused (`TLS certificate check
failed`); old pair stays.

A container that is not healthy says why (a certificate lapsed, or for
another name than `PUBLIC_URL`'s):

```sh
docker inspect -f '{{range .State.Health.Log}}{{.Output}}{{end}}' \
  "$(docker compose ps -q app)"
```

### Address people open (`PUBLIC_URL`)

HTTPS origin for mail links, cookies, API docs, cert CN, passkeys.
`TLS_NAMES` adds SAN names/IPs only.

| `PUBLIC_URL`                          | Works                                   |
| ------------------------------------- | --------------------------------------- |
| Hostname (`https://grid.example.org`) | HTTPS, TOTP, passkeys (once CA trusted) |
| IP alone                              | HTTPS, TOTP; no passkeys (WebAuthn)     |

LAN + passkeys: name in DNS/`/etc/hosts`, `PUBLIC_URL=https://grid.lan:3000`,
IP in `TLS_NAMES`.

The stack publishes port 3000, so `PUBLIC_URL` names it
(`https://grid.example.org:3000`). To publish on 443 with no proxy in
front, add a file of your own beside the others, give it to every command
with its `-f`, and drop the port from `PUBLIC_URL`:

```yaml
# compose.port.yml
services:
  app:
    ports: !override
      - "443:4000"
```

### Behind a reverse proxy

Forward to HTTPS (`https://app:4000` on the stack network, or
`https://127.0.0.1:3000`), upgrade `/ws`, idle ≥ 30 s (ping every 25). Else
live updates stall ("Connection lost" after 10 s).

Loopback-only publish: `compose.proxy.yml`. Set `ANYGRIDDB_TRUSTED_PROXIES`
to the proxy CIDR; empty when published directly. Untrusted proxy → all
clients share one rate-limit/sign-in address.

### Offline

Nothing leaves the instance unless an operator or an administrator points
it somewhere: mail, single sign-on, an object store, client databases,
webhooks and automations' calls, notification channels, the trails'
collectors, traces (OTLP), the release check (Health, off by default), and
the map's tiles (fetched by the browser, none by default). An import from
Airtable calls it with the token the person gives. Offline, those fail;
the rest works.

```sh
../scripts/build-image.sh
docker save anygriddb:local postgres:18 | gzip > anygriddb-images.tar.gz
# copy + docker load; compose up -d (no --build)
```

Add `rustfs/rustfs` when using `compose.s3.yml`, and `postgres:17` for an
instance that still runs PostgreSQL 17: `scripts/upgrade-postgres.sh` reads
its data with it.

### Imports / exports / snapshots / restore points

| Limit                 | Default                   | Range          | Notes                                                                       |
| --------------------- | ------------------------- | -------------- | --------------------------------------------------------------------------- |
| Rows an import holds  | 1_000_000                 | 100k–10M       | 256 MiB for CSV and TSV, 64 MiB for Excel, 20 MiB for JSON; file kept ≤ 2 h |
| Rows an export writes | 1_000_000                 | 100k–10M       | export kept 24 h; XLSX ≤ 1,048,575 (one sheet)                              |
| Snapshot rows         | min of import/export caps | —              | archive ≤ 2 GiB; kept 24 h                                                  |
| Restore points        | 20/base, 30 days (≤ 365)  | Admin Security | live with instance                                                          |

The rows an import holds and an export writes are set in Administration ›
Instance › Limits and usage. `IMPORT_MAX_ROWS` and `EXPORT_MAX_ROWS` fix
them instead, within the same range: the page then shows the environment's
value and offers no field.

Imported snapshot history is not trusted: rows come back as drafts; claimed
status/date refused. Restore points / base&table copies keep dates, authors,
status, comments (ADR 0122), and each table's status circuit (ADR 0167);
downloaded files do not. A signed row restores without its signature, as
closed as it was: locked, in the compliance circuit. Points before 0.5.0 →
drafts.

### Scripts in automations

Off until Administration → Security allows. Isolated process: no env, no
network, no disk write; max 4 concurrent; 128 MiB process / 64 MiB script;
10 s; share a minute per automation. Calls to URLs leave from the app
(public HTTPS only). Secrets sealed with `AUTH_ENCRYPTION_KEY`.

```bash
docker compose exec app anygriddb scripts check
```

### What takes rows out of a base

Reading rows and taking them out are two permissions (ADR 0129). Owner,
editor, commenter and viewer give both **Export** (`data.export`) and
**Reach by a token** (`api.access`); reader, contributor and validator give
neither (ADR 0131); a made role gives them only when ticked, since a permission
a version adds goes to no made role. What is made in someone's name acts by
their roles when it runs: it pauses while they lack what it asks or are
disabled, and is never deleted for it. A token never decides who
reaches a base, whatever its role (ADR 0151): giving, ending or taking
away a role, an invitation, and the members' list ask a person.

| Way out                                                               | Asks of its maker, when made and when used                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A token: REST API, MCP, an application                                | `api.access`, then what each call asks; reading rows: `data.export` too |
| A view's file, a calendar feed, a base's snapshot                     | `data.export` (snapshot: and `base.manage`)                             |
| A view printed (never by a token)                                     | `data.export`                                                           |
| A view's public link (a form's asks `publish` alone)                  | `publish`, `data.export`                                                |
| A base's public link                                                  | `base.manage`, `publish`, `data.export`                                 |
| A webhook                                                             | `webhooks.manage`, `data.export`                                        |
| An automation that mails, calls, posts, runs a script, or copies rows | `automations.manage`, `data.export` on each table it reads              |
| A table copied with its rows                                          | `schema.manage`, `data.export`, and no field or row rule there          |
| A base copied, or a restore point read back as a new base             | `base.manage`, `data.export`                                            |

Each reads through the roles that give the export, and no other: what
someone reads through another role stays in the application (ADR 0179).
For a token, that covers files, comments, row counts, a base's activity
and the trash as well as rows; for an automation, its conditions.

Within the reader's own reach on purpose: the grid's copy, a printed row, a
field copied with its values (hidden under column rules until opened), the
application's API console, dashboards, a notification's mail.

## When no administrator can sign in

```sh
docker compose -f compose.yml -f compose.release.yml \
  --env-file .env --env-file image-pin.env exec app \
  anygriddb admin recover --email ada@example.org
```

Prints a one-hour password-set link (ADR 0082). Options:

| Flag                      | When                                                   |
| ------------------------- | ------------------------------------------------------ |
| `--clear-factors`         | Lost second factor                                     |
| `--create "Ada Lovelace"` | No account / SSO-only account needs a password account |
| `--any-address`           | Sign-in address list blocks you (empties it)           |

On the sign-in trail as CLI. Re-run replaces the link only.

## Update AnyGridDB

Back up first. Published image:

```sh
version=X.Y.Z
files="https://raw.githubusercontent.com/anygriddb/anygriddb/v$version/docker"
curl -fsSLO "$files/compose.yml"
curl -fsSLO "$files/compose.release.yml"
curl -fsSLO "https://github.com/anygriddb/anygriddb/releases/download/v$version/image-pin.env"
docker compose -f compose.yml -f compose.release.yml \
  --env-file .env --env-file image-pin.env up -d
```

A PostgreSQL of your own: `compose.managed.yml` and
`compose.managed.release.yml` in their place, after the owner's `prepare`
when the application has a role of its own.

Checkout: `git checkout v$version` → `scripts/build-image.sh` → `compose up -d`.

Read notes before major (or minor before 1.0). Migrations run in one-shot
`prepare` under a lock; failure → app does not start
(`docker compose logs prepare`). Its log names the migration that failed
and says whether this start kept the ones before it: then the version
that ran before no longer starts on the database. PostgreSQL's log
says what it refused (`docker compose logs db`): correct that and start
the version again. A channel told of `migration.failed` is given the
migration's name: at once where the application migrates as the tables'
owner (a PostgreSQL of your own), and at the application's next start
in the bundled composition, whose `prepare` holds neither the channels'
secrets nor a way out to them. A `prepare` stopped mid-way (killed, the
host restarted) keeps nothing of the migration it was running, and the
next start runs it again; if it was waiting on a lock, PostgreSQL keeps
its session until the lock comes, and the next start waits behind it
(`pg_stat_activity` shows both). A release that needs a pre-step refuses
with "Upgrade refused" and changes nothing (ADR 0106): start the previous
version, do the step, upgrade again. When the refusal says what the upgrade
would change and that it may be accepted (0.12.0, where roles add up: ADR
0131), read it, then set `ANYGRIDDB_ACCEPT_UPGRADE` in `.env` to the
migration it names (`0150`; several by commas) and start again; remove it
once the upgrade has run. A version older than the database refuses to
start ("migrations this version does not know"), whatever role it signs in
as: start the version the database was brought to, or restore the backup
taken before it.

Version: Administration → Health, or
`docker compose exec app anygriddb version`.

### Links of rows already in the trash

Rows trashed before link recovery existed come back without one-to-many
keys. Once after upgrade:

```bash
docker compose exec app anygriddb trash recover-links --dry-run
docker compose exec app anygriddb trash recover-links
```

Adds trail entries only; idempotent; skips locked/signed since.

## The application's database role

Compose: `POSTGRES_USER` owns tables — only `prepare` uses it. App signs
in as `anygriddb_app` (password on `service_certs`, no table ownership).
That role cannot rewrite trails or locked/signed values. It is given
rights on what `POSTGRES_USER` owns, at each start: what someone else makes
beside it (a view for a report, a table, an extension) stays theirs, and
stops no start.

Stolen app credentials can still forge events/signatures, unlock, drop
tables, erase accounts, or purge past a year — each leaves an irremovable
event. Ship the sign-in trail out, keep backups out of reach, guard
`POSTGRES_PASSWORD`.

If `prepare` stops on `role "anygriddb_app" does not exist` (seen 0.7.0–0.7.4
with object-store overlay):

```sh
docker compose restart db
docker compose up -d
```

Missing file-field index (pre-0.4.1 / interrupted build): named in start log;
`docker compose run --rm indexes`.

## A stack made before the role was limited

Older volumes may still have `POSTGRES_USER` as superuser (warning in log /
Health). Check:

```sh
docker compose exec db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc \
  "select rolsuper from pg_roles where rolname = current_user"
```

`t` → migrate: backup, stop, remove `<project>_postgres_18` only, start,
restore.

## PostgreSQL 17 to 18

Data lives on `postgres_18`. Unmoved 17 data (`postgres_data`) →
`postgres-upgrade-check` stops the stack (never starts empty over data).

```sh
scripts/upgrade-postgres.sh
```

Stops app → dump with PG17 on old volume → restore to PG18 → start app.
Old volume and dump kept until you drop them. Moves what an administrator
added as a restore does ("What others add to the database", below).

## Backups

```sh
scripts/backup.sh
```

Writes `data/backups/<dated>/`: `database.dump`, `files_data.tar.gz`,
`tls_data.tar.gz`, optional `rustfs_data.tar.gz`, `SHA256SUMS`. External S3
is not included (script says so). Failed/stopped runs leave no partial
folder. Owner-only perms. `AUTH_ENCRYPTION_KEY` is **not** in the backup —
keep it elsewhere. The instance keeps serving: the database is dumped
first, so a file sent while the files are copied is one it does not name
yet, which the next backup keeps.

Optional [age](https://age-encryption.org) encryption:

```sh
# docker/.env
BACKUP_AGE_RECIPIENT=age1…
BACKUP_KEEP_DAYS=30   # optional; this stack's folders only
```

```cron
15 2 * * * cd /srv/anygriddb && scripts/backup.sh >> data/backups/backup.log 2>&1
```

Health shows last runs; admins alerted after failure or 36 h without success
(configurable). External backups can report:

```sh
docker compose exec app anygriddb backups record \
  --name nightly-2026-11-13 --started 2026-11-13T02:15:00Z
```

Restore (same `AUTH_ENCRYPTION_KEY`):

```sh
scripts/restore.sh data/backups/anygriddb-20261108T021500Z
BACKUP_AGE_IDENTITY=/path/to/anygriddb-backup.key \
  scripts/restore.sh data/backups/anygriddb-20261108T021500Z
```

Checks sums → decrypt → room for two copies → restore to temp DB →
`keys status` → cut over; previous data removed only when healthy. Exit 3 =
key mismatch, 4 = no room, 1 = other. `--in-place` when disk cannot hold two
copies (failure not undoable; the structure is first restored, empty, beside
the database in service). `--keep-store-files` for backups without
object-store files. `RESTORE_START_SECONDS` default 600.

### What others add to the database

A backup holds all of it: an extension, a view or a schema for reports. It
is made by the role `anygriddb_backup` (reads everything, changes nothing,
no password, the container's socket only), which the script creates
(ADR 0160).

A restore puts it back as `POSTGRES_USER`, which then owns it: give views
and schemas back to their owner and readers. Extensions are made again
from the server's own files; one this PostgreSQL does not have refuses the
restore before anything changes: run an image that has it. Event triggers,
publications, subscriptions, and foreign servers, tables and user mappings
are left out, named at the end, for an administrator to make again.

Pass the same `-f` / `ENV_FILE` the stack uses. Published-image installs:
checkout the tag beside the install and point scripts at its compose files
(see script headers).

Per-base export: Settings → `.anygriddb.json` / `.anygriddb.zip` (ADR 0039).

## A PostgreSQL of your own

In `docker/.env`, the address, and the password apart (any character, single-quoted):

```sh
DATABASE_URL=postgres://anygriddb@pg.example.net:5432/anygriddb?sslmode=verify-full&sslrootcert=/managed-ca/ca.pem
DATABASE_PASSWORD='…'
```

Then, with the published image, in the folder of `.env` (the files of
the release as in [Install](#install), these two instead of `compose.yml`
and `compose.release.yml`):

```sh
curl -fsSLO "$files/compose.managed.yml"
curl -fsSLO "$files/compose.managed.release.yml"
mkdir -p managed-ca && cp provider-ca.pem managed-ca/ca.pem
docker compose -f compose.managed.yml -f compose.managed.release.yml \
  --env-file .env --env-file image-pin.env up -d
```

From a checkout instead: `docker/managed-ca/ca.pem`, then
`docker compose -f compose.managed.yml up -d --build` in `docker/`. The
commands below are written as from a checkout; with the published image,
pass the release files and pin as above.

- PostgreSQL ≥ 16 (17/18 recommended); no extension.
- The server's own address, or a pooler's in session mode. A pooler that
  lends a server for each transaction (PgBouncer in transaction mode, a
  provider's pooled address) is refused at the start and by `prepare`:
  it breaks the bus and the locks the queue and the migrations hold
  (ADR 0172).
- TLS: `sslmode=verify-full` (or `verify-ca` / `require` / `ssl=true`
  without `uselibpqcompat=true`). Refused otherwise (ADR 0030).
- The server's, the database's or the role's settings (`postgresql.conf`,
  `ALTER DATABASE … SET`) change nothing AnyGridDB reads or writes: each
  connection sets its own zone (UTC), date style (ISO), string escapes
  (`standard_conforming_strings`), isolation (read committed) and search
  path (`public`) at sign-in. A schema of the role's name, as PostgreSQL
  advises for a role's own objects, takes none of AnyGridDB's.
- Account owns the DB; creates tables + `graphile_worker` / `ag_sync`. Alone
  it signs the app in as table owner (warned in log/Health).
- ~22 connections per process default (`DATABASE_POOL_MAX` 4–64, default 10).
  A base's export, copy or restore point holds one of them while it reads
  the base at one instant: keep `JOB_CONCURRENCY` below it.
- Backups: provider tools + copy `files_data` / `tls_data` yourself.

### A role of its own for the application

Once, as server admin (replace `anygriddb` with the owner role):

```sql
CREATE ROLE anygriddb_app LOGIN PASSWORD '…'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT anygriddb_app TO anygriddb WITH INHERIT FALSE, SET TRUE;
```

Before each new version, migrate as owner: its address, then its password
(an empty line when the address holds it).

```sh
read -rs DATABASE_URL && read -rs DATABASE_PASSWORD
export DATABASE_URL DATABASE_PASSWORD
docker compose -f compose.managed.yml run --rm --no-deps -T -e DATABASE_URL \
  -e DATABASE_PASSWORD -e DATABASE_PASSWORD_FILE= app anygriddb database prepare
unset DATABASE_URL DATABASE_PASSWORD
```

Then `.env`'s `DATABASE_URL` names `anygriddb_app`, and `DATABASE_PASSWORD`
is its password. App refuses start until `prepare` ran.

## Provisioning with SCIM

1. Administration → People → Provisioning (SCIM): create token (shown once;
   works while maker is active admin).
2. IdP SCIM 2.0 app: base `https://<address>/scim/v2`, bearer token.
   Okta: "SCIM 2.0 Test App (Header Auth)", push users/groups,
   `userName` = email. Entra: Automatic provisioning; map UPN/mail →
   `userName` / `emails[type eq "work"].value`.
3. Assign groups roles on bases or tables in each base's settings, or on
   bases in Administration → People → Groups.
4. For a row rule that names a person's attribute (their ward, their
   department), add it in Administration → People → Attributes and bind it
   to a field of the enterprise extension (`department`, `division`,
   `organization`, `costCenter`): the provider's value is kept at each
   provisioning, and is the provider's to change. A value set by hand on
   an account's page is told to the owners of each base whose rules name
   the attribute, as a role given is; an administrator's own asks a
   reason first.

- Accounts keyed by email; provisioned user takes existing account.
- Local groups (ADR 0070) are invisible to IdP; same name → refused.
- Deactivate ≠ erase. Erase refuses SCIM-managed accounts; last active
  admin cannot deactivate via SCIM or erase self.
- SCIM sets no password (OIDC/SAML sign-in). Rate limit 600/min/address.

## The administration API

ADR 0086. Token under Administration → Connections → Administration API
(name, TTL, scopes `accounts` / `invitations` / `settings`; proof required
to create). OpenAPI: `/api/v1/admin/openapi.json` (no token).

```bash
curl -sS -X PATCH https://<address>/api/v1/admin/settings \
  -H "Authorization: Bearer $ANYGRIDDB_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"maintenance": true, "banner": "Back at noon"}'
```

Token dies with maker's admin role; trails under their name. Cannot do
proof-guarded acts; new accounts are never admins / have no base role.
Writable settings: `maintenance`, `banner`, `defaultLocale`,
`attachmentMaxBytes`, `releaseCheck`, alert thresholds. Not the map's tile
server: it learns which places people look at, and is set on screen.
Env-held settings refused. Base/API/SCIM tokens and sessions do not open this API.
Rate limit 600/min/address.

## Several API processes

Supported shape: **one** API process. Multiple behind a balancer:

- Rate limits are counted in PostgreSQL, so they hold across processes. Set
  `ANYGRIDDB_TRUSTED_PROXIES` so each client is counted by its own address.
- Failed sign-ins are counted in PostgreSQL too, an account's and an
  address's with no account (ADR 0158), so a lock holds across processes
  and after a restart. Guesses sent together take turns in each process:
  as many as there are processes may be compared at once.
- An account's live connections and its queued or running jobs are
  counted in PostgreSQL, one account at a time, so "Limits and usage"
  holds for the whole instance: a socket past the limit is refused
  (1013) on whichever process it reaches, and of two jobs asked at once
  on two processes the one past the limit is refused.
- WebSocket presence per process; row fan-out via `LISTEN`/`NOTIFY`.
- An upgrade stops every process before the first of the new version
  starts: a worker of a version before 0.19 holds no lock, and its jobs
  would be taken for a stopped process's (ADR 0170).

Balancer: `/ready` (Postgres ≤ 2 s) / `/readyz` (+ migrations). `/health` /
`/healthz` = process up. See [Health](integrations/health.md).

While PostgreSQL gives no connection (down, refusing the sign-in, or out
of connections), a request answers `503 database_unreachable` with
`Retry-After`, and has done nothing; the process stays up and takes the
database back on its own once it answers, its jobs and realtime with it.
A pool can wait up to 30 s to open a connection to a server that neither
answers nor refuses. A request whose connection PostgreSQL ends under it
(it stops, restarts or crashes mid-statement, or the network breaks)
answers the same: what it had not committed went with the session. Only
one whose commit was on its way when the connection ended cannot know
whether it was kept. A server that keeps its connections and stops
answering (a stalled disk) holds the requests already sent to it until
it answers again.

A full disk refuses writes, never what was written. The files' volume:
an upload, an export or a snapshot answers `507 instance_storage_full`
and keeps nothing of the file; the alert `storage_full` (`disk.low` on
the channels) opens at 90 % used, by default, and closes once there is
room. PostgreSQL's volume: a write answers `507 database_full` while
PostgreSQL can still say so, the one it was writing for when it stopped
included, each counted in `anygriddb_database_full_total`; once it
cannot write its log it stops and restarts until there is room, and
meanwhile every request answers `503 database_unreachable`. Whatever it acknowledged is kept, and it
takes up again on its own within half a minute of room being made: free
space or grow the volume, nothing else. AnyGridDB cannot read that
volume's free space: watch it from the host.

## Limits and usage

Administration › Instance › **Limits and usage** lists every limit the
instance keeps, where it is set (AnyGridDB, the environment, Settings),
and what is used of it where it is counted: for each kind of request,
the most one address sent over this minute and the one before, and how
many addresses were refused; for jobs, the most one account holds. Counts
only, never an address or an account. An IPv6 address counts with the
others of its `/64` network (ADR 0159).

The requests a minute, per address, are set there, each between a floor
that still protects the instance and a top that still protects the
database; a limit left at its shipped value follows a later version's.
Every process reads a change within five seconds. Raise one when many
people share an address (an office behind one proxy, with
`ANYGRIDDB_TRUSTED_PROXIES` set). The sign-in trail says who changed the
limits; the log line `limits changed` holds the values before and after.

## How much a read may hold

≤ 64 MiB rows per request; ≤ ¼ heap for all reads (ADR 0110).
Over → `page_too_large` (400) or `reads_busy` (503). Client gone →
`request_closed` (499) at info. Exports/snapshots/automations not counted.

## Recovery objectives (RPO / RTO)

| Objective | With the scripts                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------ |
| **RPO**   | Time since last successful `scripts/backup.sh` (~24 h on sample cron); WAL archiving shortens it |
| **RTO**   | `scripts/restore.sh` on a spare + DNS/LB cutover; measure once                                   |

Restore onto a spare after every major upgrade.

## Shipping logs to a collector

JSON on stdout (pino). Point your collector at it. No third-party SDK;
metrics/OTEL opt-in below.

Errors log `type`, `code`, PostgreSQL `constraint`, `stack` — not the
message (it may quote values). Search by `code`. Administration → Instance
→ Logs keeps recent lines in process memory (ADR 0087); full history is
stdout.

## Sign-in events to a collector

Failed sign-ins, locks, account/role/settings/token events: ids and codes,
never email/secret. Each collector reads the sign-in trail after the last
event it took (ADR 0175): one that is away keeps its place and gets what
it missed once back, in order. An event may arrive twice, with the same
`id`; `occurredAt` is when it was written. Needs the index
`auth_events_write_order`: `docker compose run --rm indexes` when the app
does not own tables.

- **HTTPS webhook** (ADR 0056): Administration → Connections. Private nets
  need Notifications allow-list, as for syslog; loopback/cloud metadata
  never accepted (ADR 0140).
- **Syslog over TLS** RFC 5425 (ADR 0084): host/port (default 6514), optional
  CA PEM. Private nets need Notifications allow-list; loopback/cloud
  metadata never accepted (ADR 0105). Or pin in env (wins, ADR 0083):

```sh
SYSLOG_HOST=logs.internal
SYSLOG_PORT=6514
SYSLOG_CA_FILE=/run/secrets/syslog_ca
```

Facility `local0`, app `anygriddb`, msgid `auth`. No cleartext.

## The change trail to a collector

DB trails are rewritable by the table-owning role. Administration → Security →
Change trail → **Send to the collectors** ships batches (ADRs 0120, 0121,
0174): the change trail, signatures, and clients' tables' writes and steps,
metadata only, ≤ 20 events / ≤ 8 KiB syslog msgid `trail`, chained digests.
Needs indexes: `docker compose run --rm indexes` when the app does not own
tables. Admin shows last batch / waiting count (caps at 100k).

```sh
docker compose exec -T app anygriddb trail verify < trail.jsonl
```

Exit 0 = intact; 1 = tampered/missing/duplicate contents. The report names
the batches this instance sent that the file does not hold, before its
first or after its last: what they carried was not checked, and a file of
one month is that month's check. A batch keeps the key that signed it,
which no rotation changes: keep previous keys in
`AUTH_ENCRYPTION_PREVIOUS_KEYS` while older batches are checked; without
its key a batch is reported as made with a key this instance no longer
holds. ~24 B/event in memory.

## Metrics and traces

Off until enabled (ADR 0018).

**Metrics.** `METRICS_TOKEN` (≥ 32 chars) or Administration → Connections →
Notifications (env wins). Without token, `/metrics` → 404.

```yaml
scrape_configs:
  - job_name: anygriddb
    scheme: https
    authorization:
      credentials: "<METRICS_TOKEN>"
    tls_config:
      ca_file: /etc/prometheus/anygriddb-authority.crt # /tls/authority.crt
    static_configs:
      - targets: ["anygriddb.example.net:3000"]
```

| Series                                                                                 | Meaning                                         |
| -------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `anygriddb_http_requests_total`, `anygriddb_http_request_duration_seconds`             | HTTP by route                                   |
| `anygriddb_trpc_procedure_duration_seconds`                                            | tRPC by procedure/outcome                       |
| `anygriddb_db_pool_connections`                                                        | pool open/idle/waiting                          |
| `anygriddb_db_query_duration_seconds`                                                  | own-DB query time (no statement label)          |
| `anygriddb_database_size_bytes` / `_reachable`                                         | size; 0 if DB down (`/metrics` still answers)   |
| `anygriddb_database_unreachable_total`                                                 | connections the DB did not give, or ended       |
| `anygriddb_database_full_total`                                                        | statements refused for a full DB disk           |
| `anygriddb_source_operation_duration_seconds`, `anygriddb_source_operations_in_flight` | client-DB ops                                   |
| `anygriddb_job_duration_seconds` / `anygriddb_queue_jobs`                              | jobs                                            |
| `anygriddb_queue_jobs_released_total`                                                  | jobs a stopped process held: rerun / failed     |
| `anygriddb_client_errors_total`                                                        | browser-reported failures                       |
| `anygriddb_websocket_connections`, `anygriddb_websocket_refused_total`                 | sockets / refusals                              |
| `anygriddb_automation_scripts_total`, `anygriddb_automation_runs_paced_total`          | scripts / pacing                                |
| `anygriddb_webhook_filters_refused_total`                                              | events a webhook's unreadable filter held back  |
| `anygriddb_automation_fields_gone_total`                                               | automations held by a field they name that went |
| `anygriddb_acting_as_total` / `anygriddb_build_info`                                   | acting-as / version                             |
| `anygriddb_undeclared_permission_total`                                                | a check its way in did not declare: report it   |

Plus process/node defaults. Starter alerts:

```yaml
groups:
  - name: anygriddb
    rules:
      - alert: AnyGridDBDown
        expr: up{job="anygriddb"} == 0
        for: 2m
      - alert: AnyGridDBDatabaseUnreachable
        expr: anygriddb_database_reachable == 0
        for: 1m
      - alert: AnyGridDBServerErrors
        expr: |
          sum(rate(anygriddb_http_requests_total{status="5xx"}[5m]))
            / sum(rate(anygriddb_http_requests_total[5m])) > 0.02
        for: 10m
      - alert: AnyGridDBSlowRequests
        expr: |
          histogram_quantile(0.95, sum by (le)
            (rate(anygriddb_http_request_duration_seconds_bucket[5m]))) > 2
        for: 10m
      - alert: AnyGridDBRequestsWaitForTheDatabase
        expr: anygriddb_db_pool_connections{state="waiting"} > 0
        for: 5m
      - alert: AnyGridDBBackgroundWorkBehind
        expr: anygriddb_queue_jobs{state="ready"} > 1000
        for: 15m
      - alert: AnyGridDBPagesFail
        expr: sum(increase(anygriddb_client_errors_total[15m])) > 5
```

**Traces.** `OTEL_EXPORTER_OTLP_ENDPOINT` (HTTPS) + optional
`OTEL_EXPORTER_OTLP_HEADERS` / `OTEL_SERVICE_NAME`. Or save under
Notifications. See [Errors and traces](integrations/errors.md).

## Acceptance checklist

Before opening the instance to users:

1. Release image pinned by digest; `PUBLIC_URL` + `AUTH_ENCRYPTION_KEY`; Health shows trusted cert path.
2. DB + files on encrypted storage.
3. SMTP test from Support (or invite/admin-created accounts only).
4. OIDC or SAML: Test issuer/certificate, then one real sign-in.
5. Optional SSO-only (admins keep a password).
6. Optional sign-in addresses + `ANYGRIDDB_TRUSTED_PROXIES`.
7. SCIM: push one user + group; assign a base role.
8. MFA scope; confirm enrollment gate.
9. Maintenance on briefly; non-admins signed out.
10. `scripts/backup.sh` + `scripts/restore.sh` on a spare.
11. SIEM webhook or syslog: test event arrives.
12. Scrape `/metrics` with `METRICS_TOKEN` over HTTPS.
