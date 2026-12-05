/**
 * What a failure says to people (ADR 0013). The API sends a stable code
 * and, sometimes, a detail such as a field name; this file holds the
 * message of every code. The English text of a failure is never read.
 */
import { ERRORS, isErrorCode, type ErrorCode } from "@anygriddb/core";
import { msg } from "@lingui/core/macro";
import type { MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react";
import { useCallback } from "react";
import { knownText } from "./known-text";

const ERROR_MESSAGES: Record<ErrorCode, MessageDescriptor> = {
  invalid_credentials: msg`Invalid email or password`,
  invalid_code: msg`Invalid code`,
  webauthn_rejected: msg`The passkey was not accepted`,
  challenge_expired: msg`Time is up: start again`,
  sso_refused: msg`Your organization's sign-in was not accepted here. Ask an administrator to check that it sends a verified email address.`,
  access_denied: msg`Access denied`,
  acting_as: msg`Stop acting as this person before using Administration`,
  acting_no_job: msg`Stop acting as this person before starting this: it would run with your own rights`,
  acting_signs_nothing: msg`A signature is its signer's own: the person signs it themselves`,
  acting_gives_no_role: msg`Acting as this person gives you no role of your own: stop acting, then give yourself one in Administration, where the base's owners are told`,
  cannot_act_as: msg`You cannot act as this person`,
  already_acting: msg`Stop acting as the other person first`,
  mfa_enrollment_required: msg`Turn on a second factor in your settings`,
  account_disabled: msg`This account is disabled`,
  account_locked: msg`This account is locked after too many failed attempts. Try again later, or ask an administrator to unlock it.`,
  too_many_attempts: msg`Too many attempts at once. Wait a moment, then try again.`,
  fresh_sign_in_required: msg`Sign out, sign in again, and do this within ten minutes: your sign-in is the proof it asks for.`,
  step_up_required: msg`Confirm your password or second factor again to continue`,
  signup_closed: msg`Sign-up is not open for this address`,
  signup_domain_not_allowed: msg`Sign-up is open only to your organization's addresses`,
  signup_needs_mail: msg`This instance sends no email, so it cannot confirm your address. Ask an administrator for an account, or use the invitation link you were sent.`,
  invalid_signup_link: msg`This link no longer works: create an account again`,
  password_too_short: msg`Password too short. Minimum length`,
  password_too_common: msg`This password is too easy to guess: it is a common one, your email address, or this instance's name. Choose another.`,
  invalid_reset_link: msg`This link no longer works: ask for a new one`,
  password_reset_disabled: msg`Ask an administrator to reset your password`,
  sso_account: msg`This account signs in through your organization's sign-in: it has no password here`,
  token_lifetime_too_long: msg`Too long for this instance. Most days allowed`,
  api_tokens_restricted: msg`On this instance, only administrators create API tokens`,
  install_token_required: msg`The first account needs the install token: whoever runs this instance asks for it with the command anygriddb install-token`,
  install_token_invalid: msg`This install token is wrong, was used already, or is more than an hour old`,
  token_cannot_delete: msg`This API token may not delete rows`,
  base_creation_restricted: msg`On this instance, only administrators create bases`,
  invitation_domain_not_allowed: msg`On this instance, people are invited only with your organization's addresses`,
  instance_maintenance: msg`The instance is under maintenance. Try again later.`,
  database_unreachable: msg`The instance cannot reach its database: nothing was done. Try again in a moment.`,
  database_full: msg`The instance's database has no room left: nothing was saved. Tell its administrator.`,
  instance_storage_full: msg`The instance has no room left for files: nothing was saved. Tell its administrator.`,
  storage_unavailable: msg`The instance cannot reach its file storage right now. Try again in a moment.`,
  uploads_busy: msg`Too many files are being sent right now. Try again in a moment.`,
  imports_busy: msg`Too many files are being read right now. Try again in a moment.`,
  read_timeout: msg`This request took too long. Try again in a moment.`,
  reads_busy: msg`Too much is being read right now. Try again in a moment.`,
  request_closed: msg`The request was stopped before its answer. Try again.`,
  page_too_large: msg`This page holds too much to read at once. Show fewer rows or fields.`,
  unknown_account: msg`No account with this email`,
  account_already_exists: msg`This account already exists`,
  invalid_account: msg`This cannot be done to this account`,
  account_out_of_reach: msg`This account holds a role of Administration: only an administrator can do this`,
  administrator_address: msg`On this instance, whoever has this address is an administrator: only an administrator can give it to an account`,
  invalid_invitation: msg`This invitation does not exist or has expired`,
  invalid_origin: msg`Passkeys need a hostname in PUBLIC_URL (a DNS name or localhost), not an IP address. Open AnyGridDB at that address, or use a TOTP app.`,
  invalid_totp_secret: msg`Invalid TOTP secret`,
  admin_token_scope: msg`This token does not have the scope the request asks for`,
  admin_token_setting: msg`This setting is changed in Administration, not with a token`,
  email_otp_invalid: msg`This code is wrong, or works no longer`,
  email_otp_rate_limited: msg`A code was sent a moment ago: wait a minute before asking for another`,
  email_otp_not_sent: msg`The code could not be sent: try again in a minute, or use a backup code`,
  email_factor_administrator: msg`With a role of Administration, the second factor is an authenticator app or a passkey, not a code by email`,

  unknown_base: msg`Base not found`,
  unknown_table: msg`Table not found`,
  unknown_folder: msg`Folder not found`,
  folder_already_exists: msg`A folder already has this name`,
  folder_wrong_base: msg`That folder is not in this base`,
  unknown_view: msg`View not found`,
  unknown_column: msg`Unknown field`,
  unknown_dashboard: msg`Dashboard not found`,
  unknown_group: msg`Group not found`,
  group_already_exists: msg`A group already has this name`,
  group_provisioned: msg`This group is kept by the identity provider`,
  unknown_widget: msg`Widget not found`,
  public_links_disabled: msg`Public links are turned off on this instance`,
  share_locked: msg`This link is locked after too many wrong passwords. Try again later.`,
  share_password_required: msg`On this instance, a public link needs a password`,
  invalid_embed_origin: msg`A site that embeds a link is an address starting with https://, with no path and no wildcard: 20 at most`,
  unknown_share: msg`Share not found`,
  form_closed: msg`This form takes no answers at this time`,
  unknown_template: msg`Unknown template`,
  table_already_exists: msg`A table already has this name`,
  column_already_exists: msg`A field already has this name`,
  column_in_use: msg`Field used by`,
  column_is_read_only: msg`This field is read-only`,
  duplicate_column: msg`This field appears twice`,
  duplicate_values: msg`Duplicate values prevent uniqueness`,
  value_duplicate: msg`Another row already holds this value, in a field of unique values`,
  no_columns: msg`No fields`,
  no_tables: msg`Add at least one table before exporting`,
  invalid_column: msg`Invalid field`,
  invalid_column_name: msg`Invalid field name`,
  invalid_table_name: msg`Invalid table name`,
  invalid_identifier: msg`Invalid identifier`,
  invalid_column_count: msg`Invalid number of fields`,
  invalid_conversion: msg`This conversion is not possible`,
  invalid_time_zone: msg`This time zone is not one`,
  conversion_needs_time_zone: msg`This conversion needs a time zone`,
  conversion_too_large: msg`This table is too large to convert at once: try again`,
  table_converting: msg`This table is read-only while one of its fields is converted`,
  field_changed: msg`This field has just changed type: nothing was written, read it again`,
  primary_field_needed: msg`This field names the rows: create or choose another that can before converting it`,
  invalid_default: msg`Invalid default value`,
  invalid_option: msg`Invalid option`,
  invalid_order: msg`Invalid order`,
  invalid_owner: msg`A base must keep at least one owner whose account is not disabled`,
  unknown_role: msg`This role no longer exists`,
  role_name_taken: msg`A role already has this name`,
  role_in_use: msg`Someone holds this role, or an invitation waits with it: give them another role first`,
  invalid_permissions: msg`A role reads rows, and gives only the permissions listed`,
  role_beyond_reach: msg`You can give only a role that gives no more than yours`,
  owner_never_ends: msg`An owner's role does not end: a base keeps an owner`,
  administrator_never_ends: msg`An administrator's role does not end: the instance keeps its administrators`,
  end_in_past: msg`Choose a day to come`,
  role_not_given: msg`They hold no role of their own here`,
  review_empty: msg`Nothing in what you chose holds a role to review`,
  review_too_large: msg`Too many roles for one review: choose fewer bases`,
  review_closed: msg`This review is closed: nothing is answered after`,
  review_own_role: msg`Your own role is reviewed by someone else`,
  review_line_changed: msg`This role changed or went since the review began: there is nothing to answer`,
  rule_binds_no_manager: msg`Whoever manages this table sets its rules: no rule narrows them`,
  no_base_role: msg`They hold no role of their own on this base: a group gives it, or they have left`,
  rule_needs_table_role: msg`A rule narrows only a role given on this table. Give them a role here, and none on the base, which gives them the whole table`,
  invalid_relation: msg`Invalid link`,
  invalid_link_selection: msg`Pick a shared view of the linked table`,
  airtable_unauthorized: msg`Airtable refuses this token: it needs data.records:read and schema.bases:read on this base`,
  airtable_base_not_found: msg`Airtable cannot find this base, or the token has no access to it`,
  airtable_failed: msg`Airtable did not answer: try again later`,
  link_outside_selection: msg`This row is not among those this field offers: pick one from the list`,
  invalid_restore: msg`Cannot restore: restore the table or fields it depends on first`,
  invalid_view: msg`Invalid view`,
  invalid_unit: msg`Invalid unit`,

  invalid_formula: msg`Invalid formula`,
  formula_column_is_computed: msg`This field is computed`,
  formula_too_large: msg`Formula too long`,
  circular_formula: msg`Circular formula: it depends on itself`,
  unknown_field: msg`Unknown column`,
  unknown_function: msg`Unknown function`,
  invalid_arguments: msg`Invalid arguments for`,
  unexpected_character: msg`Unexpected character`,
  unexpected_end_of_formula: msg`Incomplete formula`,
  missing_closing_parenthesis: msg`Missing closing parenthesis`,
  unterminated_field_reference: msg`Unclosed field reference`,
  unterminated_string: msg`Unclosed text: a quote is missing`,

  unknown_row: msg`No row`,
  no_row: msg`Row not found`,
  row_locked: msg`Row locked`,
  state_holds_rows: msg`Rows of this client table would be shown sealed with no seal: a state that holds them cannot start to seal, nor can they be moved into one, and the first state cannot seal. Move them through a step that seals them`,
  row_outside_rule: msg`This change would put the row outside what you can reach`,
  four_eyes: msg`Someone other than whoever took the last step must take this one`,
  circuit_changed: msg`The table's status circuit changed while it was being copied. Try again`,
  four_eyes_copied: msg`This row was copied, and the copy does not say who took its last step. Take it back, then through its steps again`,
  meaning_required: msg`Say what the signature commits you to`,
  signature_in_app: msg`Sign this step in the application: a token cannot sign`,
  copy_under_rules: msg`Your field or row rules on this table hide part of it: copy it without its rows`,
  invalid_place: msg`A row cannot be placed next to itself`,
  reason_required: msg`A reason is required`,
  already_member: msg`You already have a role on this base: open it as its member`,
  not_a_member: msg`This person is not a member of this base: invite them`,
  value_required: msg`A value is required`,
  unknown_attribute: msg`This attribute is not one the instance knows`,
  attribute_exists: msg`Another attribute already has this name`,
  attribute_provisioned: msg`Your identity provider sends this value: change it there`,
  invalid_reason: msg`Invalid reason`,
  invalid_cell: msg`Invalid value`,
  invalid_value: msg`Invalid value for`,
  value_too_long: msg`Too long for its field. Most characters allowed`,
  ambiguous_number: msg`This number reads two ways: say which decimal separator it uses`,
  ambiguous_point: msg`With a comma for decimals, a point here reads two ways: write it 1234 or 1,234`,
  ambiguous_date: msg`This date reads two ways: write it YYYY-MM-DD, or set the field's date format`,
  invalid_number: msg`Invalid number`,
  value_out_of_range: msg`Outside the values this field takes`,
  value_mismatch: msg`Not in the form this field takes`,
  invalid_link: msg`Invalid link`,
  invalid_link_count: msg`This link takes only one row`,
  invalid_attachment: msg`A file could not be attached. Add it again.`,
  attachment_type_refused: msg`That file type is not allowed on this instance.`,
  base_storage_full: msg`This file would take the base past the storage an administrator allows: remove files it no longer needs, or ask an administrator`,
  account_storage_full: msg`This file would take your files past the storage an administrator allows: remove files you no longer need, or ask an administrator`,
  snapshot_storage_full: msg`The base's files would take it, or your files, past the storage an administrator allows: a restore, a copy or a base brought from a file counts its files as sent by whoever makes it. Ask an administrator to raise the quota in Limits and usage`,
  invalid_comment: msg`Invalid comment`,
  invalid_status: msg`Status change refused`,
  invalid_row_id: msg`Invalid row identifier`,
  invalid_record_id: msg`Invalid record identifier`,

  invalid_query: msg`Invalid query`,
  invalid_filter: msg`Invalid filter`,
  invalid_group: msg`Invalid grouping`,
  invalid_aggregate: msg`Invalid aggregate`,
  invalid_limit: msg`Invalid limit`,
  invalid_offset: msg`Invalid position`,
  invalid_body: msg`Invalid request body`,

  invalid_csv: msg`Invalid CSV file: check the headers and values`,
  people_file_columns: msg`The first line of the file must name the columns email and name`,
  people_file_too_long: msg`This file is too long: at most 200 people in one file`,
  invalid_import: msg`Unreadable file: use a CSV, TSV, JSON, or Excel file with a header row`,
  invalid_mapping: msg`Invalid column mapping`,
  unknown_import: msg`Import expired: drop the file again`,
  import_file_gone: msg`The file of this import is no longer kept. Drop it again, without the lines this import had already added, if any`,
  invalid_snapshot: msg`Unreadable base file`,
  unknown_snapshot: msg`Unknown import`,
  too_large_snapshot: msg`File too large (2 GiB at most)`,
  snapshot_too_many_tables: msg`A base of more than 100 tables cannot be copied or exported`,
  too_many_rows: msg`Too many rows (100,000 at most)`,
  snapshot_too_many_rows: msg`This base has more rows than this instance puts in one base file`,
  restore_points_full: msg`This base keeps as many restore points as it may: delete one to make another`,
  unknown_restore_point: msg`This restore point no longer exists`,
  export_too_large: msg`This view has more rows than this instance exports at once: filter it first`,
  export_xlsx_rows: msg`An XLSX file holds about a million rows at most: export this view as CSV, or filter it first`,
  print_too_large: msg`This view has more rows than one print holds: filter it, or export it`,
  export_no_columns: msg`There is no field you can read here, so there is nothing to export`,
  import_too_large: msg`This file has more rows than this instance imports at once: split it first`,
  too_many_jobs: msg`Too many jobs running: wait for one to finish`,
  unknown_job: msg`Job not found`,
  invalid_job: msg`Invalid job`,
  job_not_retryable: msg`This job cannot be retried`,
  job_cancelled: msg`Job cancelled`,
  interrupted: msg`The job was interrupted by a restart. Start it again.`,
  invalid_file: msg`Invalid file`,
  invalid_logo: msg`A logo is a PNG, JPEG, or WebP image of 256 KiB at most`,
  file_too_large: msg`File too large`,
  smtp_not_configured: msg`Email is not set up on this instance`,
  invalid_smtp: msg`Invalid email settings: check the host, port, and password`,
  smtp_unreachable: msg`No mail relay answers at this host and port`,
  smtp_tls: msg`The connection to the mail relay cannot be encrypted and verified: 465 for TLS from the start, or 587 with STARTTLS, and a certificate this instance trusts (paste its authority under Connections if it is private)`,
  smtp_account: msg`The mail relay refused the username or the password`,
  no_recipients: msg`No accounts match this selection`,
  too_many_recipients: msg`Too many recipients (500 at most per send)`,
  operator_mail_limited: msg`At most five notices an hour: try again later`,
  invalid_oidc: msg`Invalid OpenID Connect settings: the issuer must answer OpenID discovery over HTTPS, and name itself by this address`,
  invalid_saml: msg`Invalid SAML settings: the entry point must be HTTPS and the certificate must be a valid, unexpired PEM`,
  password_sign_in_disabled: msg`Password sign-in is off: use single sign-on. An administrator signing in with a password should check it`,
  sso_required: msg`Turn on single sign-on (OIDC or SAML) before requiring it for everyone`,
  sso_last_provider: msg`Single sign-on only is on: keep this identity provider, or turn that setting off first`,
  sso_last_password_admin: msg`Single sign-on only is on: this is the last administrator who can sign in with a password if the provider fails`,
  sso_password_admin_required: msg`Single sign-on only leaves administrators their password, the way in if the provider fails: first give an active administrator a password`,
  set_by_environment: msg`The instance's environment sets this: its operator changes it where the instance is installed`,
  sign_in_address_left_out: msg`This list leaves out the address you are saving it from, and would refuse your next sign-in. Add it, or check the trusted proxies if it is not yours`,
  sign_in_address_denied: msg`Sign-in is not allowed from this network address`,

  invalid_webhook: msg`Invalid webhook: a public HTTPS address or an email is required`,
  invalid_integration: msg`This integration is not valid. Check the address, the secret, and the events.`,
  source_permission_missing: msg`The source's account signs in, but lacks a permission this needs. Give its role the one named here (the sources guide lists them)`,
  unknown_integration: msg`This integration no longer exists`,
  integration_untestable: msg`This integration sends nothing as a test: what it receives shows that it works.`,
  integration_limit: msg`This instance already has as many integrations as it can`,
  invalid_notify_target: msg`This address is not allowed. Use HTTPS. A private network stays blocked unless you allow it on this page.`,
  download_unreadable: msg`No file could be read at this address. Check that it opens the file without signing in.`,
  download_too_large: msg`The file at this address is too large to import (256 MB, 64 MB for Excel, 20 MB for JSON).`,
  download_is_a_page: msg`This address opens a web page, not a file. Use the link that downloads the file, shared with anyone who has it.`,
  download_address_refused: msg`Only a public HTTPS address can be read. Send a file from a private network instead.`,
  invalid_outbound_target: msg`This address is not allowed. Use HTTPS. A private network stays blocked unless an administrator allows it.`,
  notify_secret_again: msg`This channel's address changed: enter its secret again, so that it is not sent to the new host unasked`,
  notify_needs_mail: msg`Configure the mail relay under Connections before this channel can send.`,
  invalid_delivery: msg`This delivery cannot be sent again`,
  syslog_unreachable: msg`The syslog collector did not take the event: check its address, its port, and the certificate it presents`,
  invalid_syslog_target: msg`This address is not allowed for a collector. One of a private network stays blocked unless private networks are allowed, under Notifications.`,
  invalid_automation: msg`Invalid automation`,
  scripts_disabled: msg`Scripts in automations are turned off on this instance`,
  unknown_secret: msg`This automation keeps no secret of that name`,
  secret_for_another_host: msg`A secret is sent only to the host it is kept for`,
  secret_value_required: msg`Type the value of a new secret, and of one sent to another host`,
  invalid_script_request: msg`A script calls public https:// addresses only, with headers of its own`,
  script_requests_exhausted: msg`A script makes 10 calls at most`,
  script_request_failed: msg`The script's call got no answer`,
  invalid_lock_ttl: msg`Invalid lock duration`,

  unknown_source: msg`Source not found`,
  source_already_exists: msg`A source already has this name`,
  source_host_not_allowed: msg`This host is not allowed: the operator must allow it`,
  source_engine_unsupported: msg`This engine is not supported yet`,
  source_version_unsupported: msg`This server version is not supported: PostgreSQL 13, MySQL 8.0.16, MariaDB 10.6, SQL Server 2017, Oracle 19c, or later`,
  source_engine_mismatch: msg`The server is not of the chosen engine: MySQL and MariaDB differ`,
  function_unavailable: msg`This database engine cannot compute it`,
  source_time_zones_missing: msg`The server has no time zone tables: ask its administrator to load them (mysql_tzinfo_to_sql)`,
  source_unreachable: msg`Source unreachable: check the host, the port, and the firewall`,
  source_timeout: msg`The source did not answer in time`,
  source_tls_unavailable: msg`The source does not offer TLS: enable it on the server`,
  source_tls_failed: msg`The source's certificate is not trusted, or does not name this host: paste its certificate authority or its certificate, and use a host it names`,
  source_auth_failed: msg`Sign-in refused: check the account and the password`,
  source_unknown_database: msg`Database not found on the source`,
  source_admin_account: msg`This account is an administrator: create an account dedicated to AnyGridDB`,

  source_in_use: msg`Tables of this source are in a base, or in its trash: delete them first`,
  source_password_required: msg`Type the password again: a saved password goes only to the address, the engine and the encryption it was given for`,
  source_schema_changed: msg`The client's table changed: refresh its fields`,
  source_query_failed: msg`The client's database refused the query`,
  source_query_too_complex: msg`SQL Server finds this read too complex: the table has too many computed fields for one query. This is a SQL Server limit.`,
  external_table_read_only: msg`Changes are not allowed on this table: an administrator can enable them in its source`,
  source_home_template: msg`A starting point is not applied when the tables live in a source. Create the base empty, then add its tables.`,
  source_home_not_duplicated: msg`A table that lives in an external source is not duplicated. Add another table there.`,
  source_home_field_type: msg`This kind of field is not a column of a table that lives in an external source. Multiple select, duration, collaborator, attachment, links, lookups, rollups, and the row's own times, authors, and number stay out.`,
  external_insert_off: msg`Adding rows is not allowed on this table: an administrator can enable it in its source`,
  external_delete_off: msg`Deleting rows is not allowed on this table: an administrator can enable it in its source`,
  external_table_no_key: msg`This table has no primary key: its rows cannot be changed`,
  external_action_unavailable: msg`This action is not available on a client's table yet`,
  external_table_synced: msg`This table is a copy refreshed on a schedule: change it in the client's database`,
  source_sync_too_large: msg`This table has over a million rows: read it live rather than from a copy`,
  source_copy_too_large: msg`This table has over a million rows: AnyGridDB copies a million at most`,
  source_copy_ids_taken: msg`Two rows of this table read as the same id, even with their key's type: rename one in the client's store`,
  source_copy_only: msg`This source is read from a copy only: it takes no write, no field of AnyGridDB's and no read replica`,
  source_conflict: msg`This value changed in the client's database since you read it: the current value now shows, make your change again if needed`,
  row_conflict: msg`Someone changed this value while you were changing it: the current value now shows, make your change again if needed`,
  revert_stale: msg`This changed since you opened it. The history has been read again.`,
  revert_unavailable: msg`This cannot be put back`,
  revert_file_gone: msg`A file from that version is no longer stored`,
  revert_not_exact: msg`This value holds more digits than a field can be given back: it was left as it is`,
  row_changed_elsewhere: msg`This row was changed outside AnyGridDB since it was sealed: take it back out of this state, check it, then seal it again`,
  source_row_missing: msg`This row no longer exists in the client's database`,
  source_row_busy: msg`Another application is changing this row: try again in a moment`,
  source_row_key_unknown: msg`The client's database does not give the new row's key: fill it in`,
  source_write_ignored: msg`The client's database kept this row as it was: a rule or a trigger there set the change aside, so nothing was changed`,
  source_value_required: msg`The client's database requires a value`,
  source_value_duplicate: msg`This value already exists in the client's database`,
  source_value_reference: msg`The client's database cannot find the linked row`,
  source_value_check: msg`A rule of the client's database refuses this value`,
  source_value_too_long: msg`Text too long for the client's database column`,
  source_value_unrepresentable: msg`The client's database cannot keep these characters in this field, so nothing was changed`,
  number_too_long: msg`This number has more than 60 digits`,
  source_flag_holds_code: msg`This checkbox holds another value in the client's database, so it cannot be changed here`,
  source_value_invalid: msg`This value does not fit the client's database column`,
  source_write_denied: msg`The source's account may not make this change: its administrator can grant it`,
  source_write_refused: msg`The client's database refused the change`,
  external_table_schema: msg`AnyGridDB does not change a client's table: this field cannot be added or changed there`,
  source_watch_column: msg`This column does not tell when a row changes: choose a date and time set on every change, or a rowversion`,
  source_watch_unavailable: msg`Change Tracking is off on this table, or the account lacks VIEW CHANGE TRACKING`,
  source_number_overflow: msg`This figure is too large for the client's database to compute`,
  source_text_too_long: msg`This text is too long for the client's database to compute`,
  not_comparable: msg`This field holds long text its database cannot sort, group, or compare`,
  control_plane_sort: msg`This field is kept in AnyGridDB: it cannot sort or group a live client table`,
  control_plane_filter: msg`This field is kept in AnyGridDB: on a live client table it filters only a view, with AND, by equality or emptiness`,
  control_plane_formula: msg`This field is kept in AnyGridDB: formulas, lookups, and rollups cannot read it`,
  control_plane_filter_broad: msg`This filter on a field kept in AnyGridDB matches more than 1,000 rows: narrow it`,
  source_side_in_use: msg`Fields are kept in this side schema: it cannot change while they exist`,
  source_side_missing: msg`The schema kept for AnyGridDB does not exist in the client's database: its administrator must create it`,
  source_side_denied: msg`The source's account may not create tables in the schema kept for AnyGridDB: its administrator must allow it`,
  source_changes_expired: msg`SQL Server no longer kept the changes: the table was read again in full`,
  source_watch_future: msg`Rows are dated ahead of the source's clock: each is told once, and later changes still show`,

  release_check_disabled: msg`Turn on the release check in Health first`,
  release_check_failed: msg`Could not reach the release feed`,

  invalid_input: msg`Invalid input`,
  unauthenticated: msg`Sign in to continue`,
  request_rejected: msg`Request refused`,
  not_found: msg`Not found`,
  internal_error: msg`Internal error`,
};

/** A message and what it is about, such as a field: `Champ inconnu : prix`. */
const WITH_DETAIL = msg`${{ message: "" }}: ${{ detail: "" }}`;

type Reason = { code: ErrorCode; detail?: string };

function asReason(value: unknown): Reason | undefined {
  if (!value || typeof value !== "object" || !("code" in value)) return;
  if (!isErrorCode(value.code)) return;
  const detail =
    "detail" in value && typeof value.detail === "string"
      ? value.detail
      : undefined;
  return { code: value.code, detail };
}

/**
 * The code of a failure, wherever it comes from: a tRPC call
 * (`data.reason`), an HTTP route's body (`code`), or a job (`reason`).
 */
export function reasonOf(cause: unknown): Reason {
  return givenReason(cause) ?? { code: "request_rejected" };
}

/**
 * Whether the server said why: false for a call that never reached it
 * (the network gone, the API restarting), which has no code to translate.
 */
export function hasReason(cause: unknown): boolean {
  return givenReason(cause) !== undefined;
}

/**
 * Whether the server answered with one of these codes. A read that failed
 * another way (the server down, the network gone, too many requests) did
 * not say so: a page must not tell a person that what they asked for does
 * not exist when it only could not be read.
 */
export function refusedAs(
  cause: unknown,
  ...codes: readonly ErrorCode[]
): boolean {
  const reason = givenReason(cause);
  return reason !== undefined && codes.includes(reason.code);
}

function givenReason(cause: unknown): Reason | undefined {
  if (!cause || typeof cause !== "object") return;
  if ("data" in cause && cause.data && typeof cause.data === "object") {
    const fromTrpc = asReason(
      "reason" in cause.data ? cause.data.reason : undefined,
    );
    if (fromTrpc) return fromTrpc;
  }
  if ("reason" in cause) {
    const fromJob = asReason(cause.reason);
    if (fromJob) return fromJob;
  }
  return asReason(cause);
}

const BY_MESSAGE = new Map<string, ErrorCode>(
  (Object.keys(ERRORS) as ErrorCode[]).map((code) => [ERRORS[code][1], code]),
);

/**
 * The code of a failure stored as text by a record made without codes:
 * an automation step or a webhook delivery (`Unknown column: prix`).
 */
function storedReason(text: string): Reason | undefined {
  const exact = BY_MESSAGE.get(text);
  if (exact) return { code: exact };
  const colon = text.indexOf(": ");
  const code = colon > 0 ? BY_MESSAGE.get(text.slice(0, colon)) : undefined;
  return code ? { code, detail: text.slice(colon + 2) } : undefined;
}

/**
 * Turns a failure into a sentence in the person's language: a thrown
 * error, a response body, a job, or the text an older record stored.
 */
export function useErrorText(): (cause: unknown) => string {
  const { i18n } = useLingui();
  return useCallback(
    (cause: unknown) => {
      if (typeof cause === "string") {
        const value = knownText(cause);
        if (value) return i18n._(value);
        const stored = storedReason(cause);
        if (!stored) return cause;
        cause = stored;
      }
      const reason = reasonOf(cause);
      const message = i18n._(ERROR_MESSAGES[reason.code]);
      return reason.detail === undefined
        ? message
        : i18n._({
            ...WITH_DETAIL,
            values: { message, detail: reason.detail },
          });
    },
    [i18n],
  );
}
