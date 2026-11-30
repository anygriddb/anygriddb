import { useLingui } from "@lingui/react/macro";

/**
 * The words for what the sign-in trail records: its actions and how a
 * person proved who they were. Shared by the trail and an account's page.
 */
export function useAuthLabels() {
  const { t } = useLingui();
  const actions: Record<string, string> = {
    account_created: t`Account created`,
    login_success: t`Signed in`,
    login_failure: t`Sign-in refused`,
    proof_failed: t`Proof refused`,
    logout: t`Signed out`,
    session_revoked: t`Session ended`,
    factors_cleared: t`Second factors removed`,
    factor_added: t`Second factor added`,
    token_created: t`API token created`,
    install_token_issued: t`Install token asked for`,
    install_token_used: t`Install token used`,
    tokens_revoked: t`API tokens revoked`,
    account_locked: t`Account locked`,
    account_unlocked: t`Account unlocked`,
    password_changed: t`Password changed`,
    password_reset_requested: t`Reset link sent`,
    password_reset: t`Password reset`,
    settings_changed: t`Setting changed`,
    relaxation_enabled: t`Requirement relaxed`,
    relaxation_disabled: t`Requirement back to strict`,
    account_disabled: t`Account disabled`,
    account_erased: t`Account deleted`,
    acting_as_started: t`Started acting as this person`,
    acting_as_ended: t`Stopped acting as this person`,
    account_updated: t`Account changed`,
    account_data_exported: t`Account data exported`,
    sso_unlinked: t`Single sign-on unlinked`,
    operator_mail_sent: t`Notice emailed`,
    trail_purged: t`Sign-in trail purged`,
  };
  const methods: Record<string, string> = {
    password: t`Password`,
    totp: t`Authenticator code`,
    backup: t`Backup code`,
    webauthn: t`Passkey`,
    email: t`Code by email`,
    oidc: "OIDC",
    saml: "SAML",
    signup: t`Sign-up`,
    admin: t`Administrator`,
    admin_token: t`Administration token`,
    scim: "SCIM",
    command: t`Command line`,
    environment: t`Environment`,
  };
  return {
    action: (value: string) => actions[value] ?? value,
    method: (value: string | null) => (value ? (methods[value] ?? value) : "—"),
  };
}
