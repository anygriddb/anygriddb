/**
 * What the two trails of Administration can be searched by: the change
 * trail's actions and the sign-in trail's, one list each for the API that
 * reads them and the screens that offer them.
 */
export const CHANGE_ACTIONS = [
  "insert",
  "update",
  "delete",
  "submit",
  "lock",
  "unlock",
  "sign",
  "catalog",
  "export",
  "open",
  "purge",
  "access",
] as const;

export const SIGN_IN_ACTIONS = [
  "account_created",
  "login_success",
  "login_failure",
  "proof_failed",
  "logout",
  "session_revoked",
  "factors_cleared",
  "factor_added",
  "token_created",
  "install_token_issued",
  "install_token_used",
  "tokens_revoked",
  "account_locked",
  "account_unlocked",
  "password_changed",
  "password_reset_requested",
  "password_reset",
  "settings_changed",
  "relaxation_enabled",
  "relaxation_disabled",
  "account_disabled",
  "account_erased",
  "account_updated",
  "acting_as_started",
  "acting_as_ended",
  "account_data_exported",
  "sso_unlinked",
  "operator_mail_sent",
  "trail_purged",
] as const;
