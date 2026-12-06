/**
 * Every error the API reports to people (ADR 0013), with a stable code,
 * its HTTP status, and an English message for logs and REST clients. The
 * web app translates the code and its detail; it never reads the message.
 * Any other error is internal: people only learn that something failed.
 */

const BAD = 400;

export const ERRORS = {
  // Sign-in and accounts.
  invalid_credentials: [401, "Invalid credentials"],
  invalid_code: [401, "Invalid code"],
  webauthn_rejected: [401, "WebAuthn rejected"],
  challenge_expired: [401, "Challenge expired"],
  /** A provider's answer this instance cannot take an account from. */
  sso_refused: [403, "Single sign-on refused"],
  access_denied: [403, "Access denied"],
  /** Administration is closed while the administrator acts as someone. */
  acting_as: [403, "Acting as someone"],
  acting_no_job: [403, "No job while acting as someone"],
  acting_signs_nothing: [403, "No signature while acting as someone"],
  acting_gives_no_role: [403, "Acting as someone gives no role"],
  cannot_act_as: [403, "Cannot act as this person"],
  already_acting: [409, "Already acting as someone"],
  mfa_enrollment_required: [403, "MFA enrollment required"],
  account_disabled: [403, "Account disabled"],
  account_locked: [403, "Account locked"],
  /** Guesses about one account take turns; past a few waiting, one is refused. */
  too_many_attempts: [429, "Too many attempts at once"],
  fresh_sign_in_required: [403, "A recent sign-in is required"],
  step_up_required: [403, "Confirm your password or second factor again"],
  signup_closed: [403, "Signup closed"],
  signup_domain_not_allowed: [403, "Signup domain not allowed"],
  signup_needs_mail: [403, "Signup needs email"],
  invalid_signup_link: [BAD, "Invalid signup link"],
  password_too_short: [BAD, "Password too short"],
  /** One of the most common passwords, or the account's address or the instance's name. */
  password_too_common: [BAD, "Password too common"],
  invalid_reset_link: [BAD, "Invalid reset link"],
  password_reset_disabled: [403, "Password reset disabled"],
  sso_account: [BAD, "Account signs in through single sign-on"],
  token_lifetime_too_long: [BAD, "Token lifetime too long"],
  api_tokens_restricted: [403, "API tokens restricted to administrators"],
  install_token_required: [BAD, "Install token required"],
  install_token_invalid: [BAD, "Install token invalid"],
  token_cannot_delete: [403, "API token may not delete records"],
  base_creation_restricted: [403, "Base creation restricted to administrators"],
  invitation_domain_not_allowed: [403, "Invitation domain not allowed"],
  instance_maintenance: [503, "Instance under maintenance"],
  /** AnyGridDB's own database gave no connection: nothing was done. */
  database_unreachable: [503, "Database unreachable"],
  /** AnyGridDB's own database has no room left on its disk: nothing was saved. */
  database_full: [507, "Database full"],
  /** The volume that holds the instance's files has no room left: nothing was saved. */
  instance_storage_full: [507, "File storage full"],
  /** The object store did not answer, or failed to serve: nothing was saved or read. */
  storage_unavailable: [503, "File storage unavailable"],
  uploads_busy: [503, "Too many uploads at once"],
  reads_busy: [503, "Too many large reads at once"],
  imports_busy: [503, "Too many files read at once"],
  /** The client went away during its read: nobody waits for an answer. */
  request_closed: [499, "Request closed by its client"],
  read_timeout: [503, "This request took too long"],
  page_too_large: [BAD, "This page is too large: ask for fewer rows or fields"],
  unknown_account: [404, "Unknown account"],
  account_already_exists: [409, "Account already exists"],
  invalid_account: [BAD, "Invalid account"],
  account_out_of_reach: [403, "Account out of reach"],
  /** `ADMIN_EMAILS` lists it, and the caller may not make an administrator. */
  administrator_address: [403, "This address makes an administrator"],
  invalid_invitation: [BAD, "Invalid invitation"],
  invalid_origin: [BAD, "Invalid origin"],
  invalid_totp_secret: [BAD, "Invalid totp secret"],
  email_otp_invalid: [401, "Invalid email code"],
  email_otp_rate_limited: [429, "Email code rate limited"],
  email_otp_not_sent: [503, "Email code not sent"],
  /** A code by email is no second factor for an administrator (ADR 0085). */
  email_factor_administrator: [403, "Email factor not for an administrator"],

  // Catalog.
  unknown_base: [BAD, "Unknown base"],
  unknown_table: [BAD, "Unknown table"],
  unknown_folder: [BAD, "Unknown folder"],
  unknown_view: [BAD, "Unknown view"],
  unknown_column: [BAD, "Unknown column"],
  unknown_dashboard: [BAD, "Unknown dashboard"],
  unknown_group: [BAD, "Unknown group"],
  unknown_widget: [BAD, "Unknown widget"],
  unknown_share: [BAD, "Unknown share"],
  /** A form's public link, before or after the time it takes answers. */
  form_closed: [403, "The form takes no answers at this time"],
  share_locked: [429, "Share locked"],
  public_links_disabled: [403, "Public links disabled"],
  share_password_required: [BAD, "Share password required"],
  invalid_embed_origin: [BAD, "Invalid embedding site"],
  unknown_template: [BAD, "Unknown template"],
  table_already_exists: [409, "Table already exists"],
  folder_already_exists: [409, "Folder already exists"],
  group_already_exists: [409, "Group already exists"],
  group_provisioned: [403, "Group kept by the identity provider"],
  folder_wrong_base: [BAD, "Folder is not in this base"],
  column_already_exists: [409, "Column already exists"],
  column_in_use: [BAD, "Column in use"],
  column_is_read_only: [BAD, "Column is read-only"],
  duplicate_column: [BAD, "Duplicate column"],
  duplicate_values: [BAD, "Duplicate values"],
  value_duplicate: [409, "Value already used in another row"],
  no_columns: [BAD, "No columns"],
  no_tables: [BAD, "No tables"],
  invalid_column: [BAD, "Invalid column"],
  invalid_column_name: [BAD, "Invalid column name"],
  invalid_table_name: [BAD, "Invalid table name"],
  invalid_identifier: [BAD, "Invalid identifier"],
  invalid_column_count: [BAD, "Invalid column count"],
  invalid_conversion: [BAD, "Invalid conversion"],
  invalid_time_zone: [BAD, "Invalid time zone"],
  conversion_needs_time_zone: [BAD, "This conversion needs a time zone"],
  conversion_too_large: [409, "This table is too large to convert at once"],
  table_converting: [409, "This table is read-only while a field is converted"],
  field_changed: [409, "A field changed type: read it again"],
  primary_field_needed: [BAD, "Another field must be able to name the rows"],
  invalid_default: [BAD, "Invalid default"],
  invalid_option: [BAD, "Invalid option"],
  invalid_order: [BAD, "Invalid order"],
  invalid_owner: [BAD, "Invalid owner"],
  /** A made role (ADR 0128) that is not there. */
  unknown_role: [404, "Unknown role"],
  role_name_taken: [409, "A role already has this name"],
  /** Someone holds it, or an invitation waits with it. */
  role_in_use: [409, "Role in use"],
  /** A role reads rows, and gives only the catalogue's permissions. */
  invalid_permissions: [BAD, "Invalid permissions"],
  /** Nobody gives a role that gives more than they hold. */
  role_beyond_reach: [403, "Role beyond the giver's own"],
  /** A base keeps an owner (ADR 0146). */
  owner_never_ends: [BAD, "An owner's role does not end"],
  /** The instance keeps its administrators: theirs does not end. */
  administrator_never_ends: [BAD, "An administrator's role does not end"],
  /** A role's end is a day to come. */
  end_in_past: [BAD, "The end is past"],
  /** No role of their own here, to end. */
  role_not_given: [404, "No role given here"],
  // A review of who has access (ADR 0150).
  /** Nothing in what the review covers holds a role. */
  review_empty: [BAD, "Nothing to review"],
  /** More roles than one review copies (`review.lines`). */
  review_too_large: [BAD, "Too many roles for one review"],
  /** Closed: nothing is answered after. */
  review_closed: [409, "The review is closed"],
  /** Nobody answers for their own role. */
  review_own_role: [403, "Nobody reviews their own role"],
  /** The role changed or went since the review began: no answer. */
  review_line_changed: [409, "The role changed since the review began"],
  /**
   * A rule narrows only the role it comes with (ADR 0131): it needs a
   * role given on its table, and none on the base that gives it whole.
   */
  rule_needs_table_role: [BAD, "A rule needs a role on its table"],
  /** Whoever manages a table sets its rules: none narrows them. */
  rule_binds_no_manager: [BAD, "A rule does not narrow who manages the table"],
  /** Someone holds no role of their own on the base to give table by table. */
  no_base_role: [BAD, "No role of their own on the base"],
  invalid_relation: [BAD, "Invalid relation"],
  invalid_link_selection: [BAD, "Invalid link selection"],
  airtable_unauthorized: [BAD, "Airtable refused the token"],
  airtable_base_not_found: [BAD, "Airtable base not found"],
  airtable_failed: [BAD, "Airtable did not answer"],
  link_outside_selection: [BAD, "Linked row outside the field's selection"],
  invalid_restore: [BAD, "Invalid restore"],
  invalid_view: [BAD, "Invalid view"],
  invalid_unit: [BAD, "Invalid unit"],

  // Formulas.
  invalid_formula: [BAD, "Invalid formula"],
  formula_column_is_computed: [BAD, "Formula column is computed"],
  formula_too_large: [BAD, "Formula too large"],
  circular_formula: [BAD, "Circular formula"],
  unknown_field: [BAD, "Unknown field"],
  unknown_function: [BAD, "Unknown function"],
  invalid_arguments: [BAD, "Invalid arguments"],
  unexpected_character: [BAD, "Unexpected character"],
  unexpected_end_of_formula: [BAD, "Unexpected end of formula"],
  missing_closing_parenthesis: [BAD, "Missing closing parenthesis"],
  unterminated_field_reference: [BAD, "Unterminated field reference"],
  unterminated_string: [BAD, "Unterminated string"],

  // Rows.
  unknown_row: [BAD, "Unknown row"],
  no_row: [BAD, "No row"],
  row_locked: [409, "Row locked"],
  state_holds_rows: [409, "A state that seals would hold rows no step sealed"],
  row_outside_rule: [403, "This would put the row outside what you can reach"],
  /** A step with four eyes is taken by someone else than the last one. */
  four_eyes: [
    409,
    "Someone other than who took the last step must take this one",
  ],
  /** A row is in a state the circuit read for its copy does not have. */
  circuit_changed: [
    409,
    "The status circuit changed while its table was copied: try again",
  ],
  /** In a copy, who took the last step in the table copied is not known. */
  four_eyes_copied: [
    409,
    "This row was copied, which does not say who took its last step",
  ],
  /** A signature says what it commits its signer to. */
  meaning_required: [BAD, "A signature needs its meaning"],
  /** A signed step asks its signer's proof, which no token gives. */
  signature_in_app: [403, "Sign this step in the application"],
  /** A copy with its rows would carry what the copier's rules hide. */
  copy_under_rules: [
    403,
    "Field or row rules apply to you on this table: copy it without its rows",
  ],
  invalid_place: [BAD, "Invalid place"],
  reason_required: [BAD, "Reason required"],
  already_member: [409, "Already a member of this base"],
  /** Whoever the address is, with an account or without: it is invited. */
  not_a_member: [404, "Not a member of this base"],
  value_required: [BAD, "Value required"],
  /** An attribute of a person the instance does not know (ADR 0142). */
  unknown_attribute: [BAD, "Unknown attribute"],
  /** A key or a label another attribute already has. */
  attribute_exists: [409, "Attribute already exists"],
  /** An attribute the identity provider keeps for this account. */
  attribute_provisioned: [409, "Attribute kept by the identity provider"],
  invalid_reason: [BAD, "Invalid reason"],
  invalid_cell: [BAD, "Invalid cell"],
  invalid_value: [BAD, "Invalid value"],
  /** Text past its field's limit: the detail says the limit. */
  value_too_long: [BAD, "Value too long"],
  /** A number whose comma could be a decimal or a thousands separator. */
  ambiguous_number: [BAD, "Ambiguous number"],
  /** `1.234` where a comma is the decimal mark: a group, or a decimal. */
  ambiguous_point: [BAD, "Ambiguous number: write it 1234 or 1,234"],
  /** A day in numbers with two valid readings, and no order declared. */
  ambiguous_date: [
    BAD,
    "Ambiguous date: write it YYYY-MM-DD or set the field's date format",
  ],
  invalid_number: [BAD, "Invalid number"],
  /** A number past its field's bounds (ADR 0141): the detail says them. */
  value_out_of_range: [BAD, "Value out of the field's range"],
  /** A text that does not fit its field's mask (ADR 0141): the detail is the mask. */
  value_mismatch: [BAD, "Value does not fit the field's pattern"],
  invalid_link: [BAD, "Invalid link"],
  invalid_link_count: [BAD, "Invalid link count"],
  invalid_attachment: [BAD, "Invalid attachment"],
  /** An administrator refused this file's extension or sniffed type. */
  attachment_type_refused: [BAD, "That file type is not allowed"],
  /** A file past its base's or its sender's quota (ADR 0136): `detail` says which. */
  base_storage_full: [
    413,
    "This file would take its base past its quota of storage",
  ],
  account_storage_full: [
    413,
    "This file would take its sender past their quota of storage",
  ],
  /**
   * The files a base brings back (a restore, a copy, a base file) would take
   * the new base, or whoever brings them, past a quota: they count as theirs.
   */
  snapshot_storage_full: [
    413,
    "The base's files would take it or its maker past a quota of storage",
  ],
  invalid_comment: [BAD, "Invalid comment"],
  invalid_status: [BAD, "Invalid status"],
  invalid_row_id: [BAD, "Invalid row id"],
  invalid_record_id: [BAD, "Invalid record id"],

  // Reads.
  invalid_query: [BAD, "Invalid query"],
  invalid_filter: [BAD, "Invalid filter"],
  invalid_group: [BAD, "Invalid group"],
  invalid_aggregate: [BAD, "Invalid aggregate"],
  invalid_limit: [BAD, "Invalid limit"],
  invalid_offset: [BAD, "Invalid offset"],
  invalid_body: [BAD, "Invalid body"],

  // Imports, exports, snapshots, jobs, files.
  invalid_csv: [BAD, "Invalid csv"],
  /** A file of people whose first line does not name `email` and `name`. */
  people_file_columns: [BAD, "People file columns"],
  /** A file of people that names more than one file may add. */
  people_file_too_long: [BAD, "People file too long"],
  invalid_import: [BAD, "Invalid import"],
  invalid_mapping: [BAD, "Invalid mapping"],
  unknown_import: [BAD, "Unknown import"],
  /** An import tried again whose file went: what it had added is in. */
  import_file_gone: [
    BAD,
    "The import's file is no longer kept: what it had added stays",
  ],
  invalid_snapshot: [BAD, "Invalid snapshot"],
  unknown_snapshot: [BAD, "Unknown snapshot"],
  too_large_snapshot: [BAD, "Too large snapshot"],
  snapshot_too_many_tables: [
    BAD,
    "A base of more than 100 tables cannot be copied or exported",
  ],
  too_many_rows: [BAD, "Too many rows"],
  snapshot_too_many_rows: [BAD, "Too many rows for one base file"],
  restore_points_full: [BAD, "Too many restore points"],
  unknown_restore_point: [BAD, "Unknown restore point"],
  export_too_large: [BAD, "Too many rows to export"],
  export_xlsx_rows: [BAD, "Too many rows for one XLSX sheet"],
  /** A view past what one print holds (`print.rows`), refused whole. */
  print_too_large: [BAD, "Too many rows to print"],
  /** Nothing the reader may see in this table or view: no file to write. */
  export_no_columns: [BAD, "No column to export"],
  import_too_large: [BAD, "Too many rows to import"],
  /** No file came from the address a person gave (ADR 0188). */
  download_unreadable: [BAD, "No file could be read at this address"],
  /** The file at the address a person gave is past what may be read. */
  download_too_large: [413, "The file at this address is too large"],
  /** A link to import from that is not public HTTPS (ADR 0188, 0140). */
  download_address_refused: [BAD, "Only a public HTTPS address can be read"],
  /** The address answered with a web page, often a sign-in, not a file. */
  download_is_a_page: [BAD, "This address gives a web page, not a file"],
  too_many_jobs: [BAD, "Too many jobs"],
  unknown_job: [BAD, "Unknown job"],
  invalid_job: [BAD, "Invalid job"],
  job_not_retryable: [BAD, "Job cannot be retried"],
  job_cancelled: [409, "Job cancelled"],
  interrupted: [409, "Interrupted"],
  invalid_file: [BAD, "Invalid file"],
  invalid_logo: [BAD, "Invalid logo"],
  file_too_large: [413, "File too large"],
  smtp_not_configured: [412, "SMTP not configured"],
  invalid_smtp: [BAD, "Invalid email settings"],
  smtp_unreachable: [BAD, "Mail relay unreachable"],
  smtp_tls: [BAD, "Mail relay connection not verified"],
  smtp_account: [BAD, "Mail relay refused the account"],
  no_recipients: [BAD, "No recipients"],
  too_many_recipients: [BAD, "Too many recipients"],
  operator_mail_limited: [429, "Operator mail rate limited"],
  invalid_oidc: [BAD, "Invalid OIDC settings"],
  invalid_saml: [BAD, "Invalid SAML settings"],
  /** Password sign-in while the instance is SSO-only (non-admin). */
  password_sign_in_disabled: [403, "Password sign-in is disabled"],
  /** Turning on SSO-only without a ready identity provider. */
  sso_required: [BAD, "Single sign-on must be configured first"],
  /** Removing the only provider while the instance is SSO-only. */
  sso_last_provider: [409, "The last identity provider cannot be removed"],
  /** Removing the last administrator who can still sign in with a password. */
  sso_last_password_admin: [409, "The last password administrator stays"],
  sso_password_admin_required: [
    409,
    "An administrator with a password is required",
  ],
  /** A change to what the instance's environment sets (ADR 0083). */
  set_by_environment: [409, "Set by the instance's environment"],
  /** A token of the administration API without the scope a request asks. */
  admin_token_scope: [403, "Administration token scope"],
  /** A setting no token changes: it asks for the proof, on screen. */
  admin_token_setting: [403, "Setting not changed with a token"],
  /** A list of sign-in addresses that leaves out the one it is saved from. */
  sign_in_address_left_out: [BAD, "The list leaves out your own address"],
  /** Interactive sign-in from an address outside the allowlist. */
  sign_in_address_denied: [403, "Sign-in is not allowed from this address"],

  // Integrations.
  invalid_webhook: [BAD, "Invalid webhook"],
  invalid_integration: [BAD, "Invalid integration"],
  unknown_integration: [404, "Unknown integration"],
  /** Traces or metrics: nothing the instance sends would test them. */
  integration_untestable: [
    BAD,
    "This integration has nothing to send as a test",
  ],
  integration_limit: [BAD, "Too many integrations"],
  /** An https address the notification rules refuse (ADR 0092). */
  invalid_notify_target: [BAD, "Invalid notification target"],
  /** An https address the outbound service refuses (ADR 0125). */
  invalid_outbound_target: [BAD, "Invalid outbound target"],
  notify_secret_again: [BAD, "Enter the channel's secret again"],
  notify_needs_mail: [BAD, "Mail is not configured"],
  invalid_delivery: [BAD, "Invalid delivery"],
  /** The syslog collector refused, or did not answer, a test event. */
  syslog_unreachable: [BAD, "Syslog collector unreachable"],
  invalid_syslog_target: [BAD, "Syslog collector not allowed"],
  invalid_automation: [BAD, "Invalid automation"],
  /** An automation with a script, while the instance runs none (ADR 0099). */
  scripts_disabled: [403, "Scripts disabled"],
  /** A script names a secret its automation does not keep (ADR 0101). */
  unknown_secret: [BAD, "Unknown secret"],
  /** A secret is sent to its own host and no other. */
  secret_for_another_host: [BAD, "Secret kept for another host"],
  /** A secret moved to another host is given again. */
  secret_value_required: [BAD, "Secret value required"],
  /** What a script may call: a public HTTPS address, a bounded number of times. */
  invalid_script_request: [BAD, "Invalid request"],
  script_requests_exhausted: [429, "Too many requests"],
  /** The call left and did not come back with an answer: why, in a word. */
  script_request_failed: [503, "Request failed"],
  invalid_lock_ttl: [BAD, "Invalid lock ttl"],

  // Sources: client databases (ADRs 0006, 0026).
  unknown_source: [BAD, "Unknown source"],
  source_already_exists: [409, "Source already exists"],
  source_host_not_allowed: [403, "Source host not allowed"],
  source_engine_unsupported: [BAD, "Source engine not supported yet"],
  source_version_unsupported: [BAD, "Source version not supported"],
  source_engine_mismatch: [BAD, "Source engine differs from the server"],
  function_unavailable: [BAD, "The source engine cannot compute this"],
  source_time_zones_missing: [BAD, "Source has no time zone tables"],
  source_unreachable: [BAD, "Source unreachable"],
  source_timeout: [BAD, "Source timed out"],
  source_tls_unavailable: [BAD, "Source does not offer TLS"],
  source_tls_failed: [BAD, "Source certificate not trusted"],
  source_auth_failed: [BAD, "Source sign-in failed"],
  source_unknown_database: [BAD, "Source database not found"],
  source_admin_account: [BAD, "Source account is an administrator"],
  /** The account signs in, and is refused an act it needs: `detail` names it. */
  source_permission_missing: [BAD, "Source account lacks a permission"],
  source_in_use: [409, "Source in use"],
  source_password_required: [BAD, "Source password required at its address"],
  source_schema_changed: [BAD, "Source table changed"],
  source_query_failed: [BAD, "Source query failed"],
  source_query_too_complex: [BAD, "Source query too complex"],
  external_table_read_only: [BAD, "External table is read-only"],
  source_home_template: [
    BAD,
    "A template is not applied to a base held in a source",
  ],
  source_home_not_duplicated: [
    BAD,
    "A table held in a source is not duplicated",
  ],
  source_home_field_type: [
    BAD,
    "This field type is not a column of a table held in a source",
  ],
  external_insert_off: [BAD, "Adding rows is off for this external table"],
  external_delete_off: [BAD, "Deleting rows is off for this external table"],
  external_table_no_key: [BAD, "External table has no primary key"],
  external_action_unavailable: [BAD, "Not available on an external table"],
  external_table_synced: [
    BAD,
    "External table is a synced copy: change it in its source",
  ],
  source_sync_too_large: [BAD, "Table too large to copy: read it live"],
  source_copy_too_large: [BAD, "Table too large to copy"],
  source_copy_ids_taken: [BAD, "Two rows of the store take the same id"],
  source_copy_only: [BAD, "This source is read from a copy only"],
  source_conflict: [409, "Row changed in the source since it was read"],
  row_conflict: [409, "Value changed since it was read"],
  revert_stale: [409, "Changed since it was shown"],
  revert_unavailable: [400, "This cannot be put back"],
  revert_file_gone: [400, "A file from that version is gone"],
  /** A number of the trail with more digits than a write takes. */
  revert_not_exact: [400, "This value cannot be written back exactly"],
  row_changed_elsewhere: [
    409,
    "Row changed outside AnyGridDB since it was sealed",
  ],
  source_row_missing: [409, "Row no longer in the source"],
  source_row_busy: [409, "Source row is locked by another write"],
  source_row_key_unknown: [BAD, "New row's key could not be read back"],
  source_write_ignored: [409, "Source kept the row as it was"],
  source_value_required: [BAD, "Source column requires a value"],
  source_value_duplicate: [409, "Value already used in the source"],
  source_value_reference: [BAD, "Source foreign key refused the value"],
  source_value_check: [BAD, "Source check constraint refused the value"],
  source_value_too_long: [BAD, "Value too long for the source column"],
  source_value_unrepresentable: [
    BAD,
    "The source column cannot keep this value",
  ],
  number_too_long: [BAD, "Number has too many digits"],
  source_flag_holds_code: [409, "This checkbox holds another value"],
  source_value_invalid: [BAD, "Value does not fit the source column"],
  source_write_denied: [403, "Source account may not write here"],
  source_write_refused: [BAD, "Source refused the write"],
  external_table_schema: [BAD, "External table schema is the client's"],
  source_watch_column: [
    BAD,
    "Column cannot tell changes: choose a date and time, or a rowversion",
  ],
  source_watch_unavailable: [
    BAD,
    "Change Tracking is off for this table, or the account may not read it",
  ],
  source_side_missing: [BAD, "The source's side schema does not exist"],
  source_side_denied: [
    403,
    "The source's account may not create tables in its side schema",
  ],
  /** A figure past what the client's engine can compute. */
  source_number_overflow: [BAD, "A figure is too large for this database"],
  /** Texts joined past what the client's engine holds in one text. */
  source_text_too_long: [BAD, "A text is too long for this database"],
  /** A field its engine holds as a large object: it compares nothing. */
  not_comparable: [BAD, "This database cannot compare this field's values"],
  control_plane_sort: [
    BAD,
    "This field is kept in AnyGridDB: it cannot sort or group a live client table",
  ],
  control_plane_filter: [
    BAD,
    "This field is kept in AnyGridDB: on a live client table it filters only a view, with AND, by equality or emptiness",
  ],
  control_plane_formula: [
    BAD,
    "This field is kept in AnyGridDB: formulas, lookups, and rollups cannot read it",
  ],
  control_plane_filter_broad: [
    BAD,
    "This filter on a field kept in AnyGridDB matches more than 1,000 rows: narrow it",
  ],
  source_side_in_use: [
    409,
    "Fields are kept in this side schema: it cannot change while they exist",
  ],
  source_changes_expired: [
    BAD,
    "Changes older than the source keeps were missed: the table was read again",
  ],
  source_watch_future: [
    BAD,
    "Rows are dated ahead of the source's clock: each is told once, and later changes still show",
  ],

  // Releases (ADR 0048): opt-in check for a newer published version.
  release_check_disabled: [403, "Release check is off"],
  release_check_failed: [BAD, "Could not reach the release feed"],

  // Transport: input that failed its schema before any rule ran, a request
  // without a session, a refusal with nothing more to say, a missing
  // resource, and a failure people are not told about.
  invalid_input: [BAD, "Invalid input"],
  unauthenticated: [401, "Authentication required"],
  request_rejected: [BAD, "Request rejected"],
  not_found: [404, "Not found"],
  internal_error: [500, "Internal error"],
} as const satisfies Record<string, readonly [number, string]>;

export type ErrorCode = keyof typeof ERRORS;

export const ERROR_CODES = Object.keys(ERRORS) as ErrorCode[];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && Object.hasOwn(ERRORS, value);
}

/**
 * An error people may read. `detail` names what it is about (a field, a
 * function, a character), and joins the English message after a colon.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly detail: string | undefined;

  /** `new AppError(code)`, `(code, detail)`, `(code, { cause })`, or all three. */
  constructor(
    code: ErrorCode,
    detailOrOptions?: string | ErrorOptions,
    options?: ErrorOptions,
  ) {
    const [, message] = ERRORS[code];
    const detail =
      typeof detailOrOptions === "string" ? detailOrOptions : undefined;
    super(
      detail === undefined ? message : `${message}: ${detail}`,
      typeof detailOrOptions === "object" ? detailOrOptions : options,
    );
    this.name = "AppError";
    this.code = code;
    this.detail = detail;
  }

  get status(): number {
    return ERRORS[this.code][0];
  }
}

/**
 * The public error a schema's refusal names, if it names one: a check of
 * a rule of the product rather than of a shape (a range of two ends) says
 * which error the caller is told (`params.code`, `filterInputSchema`).
 */
export function namedRefusal(error: unknown): AppError | undefined {
  const issues =
    error instanceof Error ? (error as { issues?: unknown }).issues : undefined;
  if (!Array.isArray(issues)) return undefined;
  for (const issue of issues as Array<{ params?: { code?: unknown } }>) {
    const code = issue.params?.code;
    if (isErrorCode(code)) return new AppError(code);
  }
  return undefined;
}

/** A step of a refused input's path that may be said back: a key or an index. */
const PATH_STEP = /^[A-Za-z0-9_]{1,64}$/;

/**
 * What a Zod (or Zod-shaped) refusal becomes when it names no product
 * code: `invalid_input`, with the first issue's path as detail so a
 * client can say which field was wrong. A record's key is the caller's
 * own text: the path stops before any step that is not a plain key or an
 * index, so nothing it typed is said back or logged.
 */
export function invalidInputFromZod(error: unknown): AppError {
  const issues =
    error instanceof Error ? (error as { issues?: unknown }).issues : undefined;
  const path = Array.isArray(issues)
    ? (issues[0] as { path?: unknown } | undefined)?.path
    : undefined;
  if (!Array.isArray(path)) return new AppError("invalid_input");
  const steps: string[] = [];
  for (const step of path) {
    const text =
      typeof step === "number" || typeof step === "string" ? String(step) : "";
    if (!PATH_STEP.test(text)) break;
    steps.push(text);
  }
  return steps.length === 0
    ? new AppError("invalid_input")
    : new AppError("invalid_input", steps.join("."));
}

/** What a client receives about a failure: its code, detail, and message. */
/**
 * What a single sign-on that came back refused may say on the sign-in
 * page. The page's address carries the code, and nothing else is read
 * from it.
 */
export const SIGN_ON_REFUSALS = [
  "account_disabled",
  "challenge_expired",
  "install_token_required",
  "instance_maintenance",
  "sign_in_address_denied",
  "signup_closed",
  "signup_domain_not_allowed",
  "sso_refused",
  "too_many_attempts",
] as const satisfies readonly ErrorCode[];

export type SignOnRefusal = (typeof SIGN_ON_REFUSALS)[number];

/** The sentence a refused sign-on is told by: `sso_refused` unless named. */
export function signOnRefusal(error: unknown): SignOnRefusal {
  if (!(error instanceof AppError)) return "sso_refused";
  return SIGN_ON_REFUSALS.find((code) => code === error.code) ?? "sso_refused";
}

export type PublicError = {
  code: ErrorCode;
  detail?: string;
  message: string;
};

export function publicError(error: unknown): PublicError {
  if (error instanceof AppError) {
    return error.detail === undefined
      ? { code: error.code, message: error.message }
      : { code: error.code, detail: error.detail, message: error.message };
  }
  return { code: "internal_error", message: "Internal error" };
}
