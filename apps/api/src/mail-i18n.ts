import {
  PRODUCT_NAME,
  type InstanceCaller,
  type Role,
  WEBHOOK_FAILURE_LIMIT,
  type AlertKind,
  type InstanceSettings,
} from "@anygriddb/core";
import type { NotificationKind } from "./notifications.js";

export type MailLocale = "en" | "fr";

/** User preference when present, else the instance default, else English. */
export function resolveLocale(
  userPreference?: MailLocale | null,
  instanceDefault?: InstanceSettings["defaultLocale"] | null,
): MailLocale {
  if (userPreference === "en" || userPreference === "fr") {
    return userPreference;
  }
  if (instanceDefault === "en" || instanceDefault === "fr") {
    return instanceDefault;
  }
  return "en";
}

/**
 * How the instance speaks in a mail (ADR 0072): the reader's language,
 * the name it goes by, the name its mail is sent under, what closes each
 * mail, and its own note in an invitation. Every mail is written and sent
 * with one, so that none leaves under another name than the others.
 */
export type MailVoice = {
  locale: MailLocale;
  /** The instance's name, or the product's until it has one. */
  name: string;
  /** Before the sender's address; null leaves the address alone. */
  sender: string | null;
  signature: string | null;
  invitationNote: string | null;
};

/** The voice for a reader: their language when known, else the instance's. */
export function mailVoice(
  settings: Pick<
    InstanceSettings,
    | "defaultLocale"
    | "instanceName"
    | "mailSenderName"
    | "mailSignatureEn"
    | "mailSignatureFr"
    | "mailInvitationEn"
    | "mailInvitationFr"
  >,
  preference?: MailLocale | null,
): MailVoice {
  const locale = resolveLocale(preference, settings.defaultLocale);
  const french = locale === "fr";
  return {
    locale,
    name: settings.instanceName ?? PRODUCT_NAME,
    sender: settings.mailSenderName ?? settings.instanceName,
    signature: french ? settings.mailSignatureFr : settings.mailSignatureEn,
    invitationNote: french
      ? settings.mailInvitationFr
      : settings.mailInvitationEn,
  };
}

function tableQuoted(locale: MailLocale, tableName: string): string {
  if (locale === "fr") {
    return `«\u00a0${tableName}\u00a0»`;
  }
  return `"${tableName}"`;
}

const NOTIFICATION_SUBJECTS: Record<
  MailLocale,
  Partial<Record<NotificationKind, (tableName: string, name: string) => string>>
> = {
  en: {
    mention: (table) => `You were mentioned in ${tableQuoted("en", table)}`,
    reply: (table) => `New reply in ${tableQuoted("en", table)}`,
    assigned: (table) =>
      `A row was assigned to you in ${tableQuoted("en", table)}`,
    automation: (table) => `Automation in ${tableQuoted("en", table)}`,
    webhook_disabled: (table) =>
      `Webhook disabled on ${tableQuoted("en", table)}`,
    row_changed: (table, name) =>
      `A sealed row in ${tableQuoted("en", table)} changed outside ${name}`,
    role_given: (table) => `A role changed on ${tableQuoted("en", table)}`,
    owner_named: (table) => `A new owner on ${tableQuoted("en", table)}`,
    account_locked: () => `An account was locked`,
    admin_access: (table) =>
      `An administrator opened ${tableQuoted("en", table)}`,
    acting_as: () => `An administrator is acting as you`,
    acting_as_bases: () =>
      `An administrator is acting as someone on your bases`,
  },
  fr: {
    mention: (table) =>
      `Vous avez été mentionné dans ${tableQuoted("fr", table)}`,
    reply: (table) => `Nouvelle réponse dans ${tableQuoted("fr", table)}`,
    assigned: (table) =>
      `Une ligne vous a été assignée dans ${tableQuoted("fr", table)}`,
    automation: (table) => `Automatisation dans ${tableQuoted("fr", table)}`,
    webhook_disabled: (table) =>
      `Webhook désactivé sur ${tableQuoted("fr", table)}`,
    row_changed: (table, name) =>
      `Une ligne scellée de ${tableQuoted("fr", table)} a changé sans passer par ${name}`,
    role_given: (table) => `Un rôle a changé sur ${tableQuoted("fr", table)}`,
    owner_named: (table) =>
      `Nouveau propriétaire sur ${tableQuoted("fr", table)}`,
    account_locked: () => `Un compte a été verrouillé`,
    admin_access: (table) =>
      `Un administrateur a ouvert ${tableQuoted("fr", table)}`,
    acting_as: () => `Un administrateur agit à votre place`,
    acting_as_bases: () =>
      `Un administrateur agit à la place de quelqu’un sur vos bases`,
  },
};

const NOTIFICATION_FOOTER: Record<MailLocale, string> = {
  en: "You receive this email because of your notification preferences.",
  fr: "Vous recevez cet email selon vos préférences de notification.",
};

export function notificationSubject(
  voice: MailVoice,
  kind: NotificationKind,
  tableName: string,
): string {
  const write = NOTIFICATION_SUBJECTS[voice.locale][kind];
  return write ? write(tableName, voice.name) : tableName;
}

export function notificationMailSubject(
  voice: MailVoice,
  kind: NotificationKind,
  tableName: string,
): string {
  const separator = voice.locale === "fr" ? "\u00a0: " : ": ";
  return `${voice.name}${separator}${notificationSubject(voice, kind, tableName)}`;
}

export function notificationMailBody(
  voice: MailVoice,
  kind: NotificationKind,
  tableName: string,
  link: string,
  unsubscribe?: string,
): string {
  const subject = notificationSubject(voice, kind, tableName);
  const footer = unsubscribe
    ? voice.locale === "fr"
      ? `${NOTIFICATION_FOOTER.fr}\nPour ne plus recevoir ce type de message par e-mail immédiat : ${unsubscribe}`
      : `${NOTIFICATION_FOOTER.en}\nStop immediate email for this kind of notice: ${unsubscribe}`
    : NOTIFICATION_FOOTER[voice.locale];
  return `${subject}.\n\n${link}\n\n${footer}`;
}

export function invitationMailSubject(
  voice: MailVoice,
  baseName: string,
): string {
  const quoted = tableQuoted(voice.locale, baseName);
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: invitation à ${quoted}`
    : `${voice.name}: invitation to ${quoted}`;
}

export function invitationMailBody(
  voice: MailVoice,
  input: {
    inviterName: string;
    link: string;
    expiresDate: string;
  },
): string {
  // The instance's own note sits between who invites and the link: the
  // link and its expiry are there whatever the note says.
  const note = voice.invitationNote ? `${voice.invitationNote}\n\n` : "";
  if (voice.locale === "fr") {
    return `${input.inviterName} vous invite sur ${voice.name}.\n\n${note}${input.link}\n\nLe lien expire le ${input.expiresDate}.`;
  }
  return `${input.inviterName} invited you to ${voice.name}.\n\n${note}${input.link}\n\nThe link expires on ${input.expiresDate}.`;
}

/**
 * What a base's owners are told when an administrator lets themselves in
 * (ADR 0074): for an hour, reading only, or with a role they gave
 * themselves. Always who, and the reason they gave.
 */
export type AdminAccessNotice = {
  adminName: string;
  baseName: string;
  reason: string;
} & (
  | { mode: "emergency"; until: Date }
  /** One of the four by its key, or a made role by its name (ADR 0128). */
  | { mode: "role"; role: string }
);

function roleName(locale: MailLocale, role: string): string {
  return (
    (ROLE_NAMES[locale] as Record<string, string | undefined>)[role] ?? role
  );
}

const ROLE_NAMES: Record<MailLocale, Record<Role, string>> = {
  en: {
    owner: "owner",
    editor: "editor",
    commenter: "commenter",
    viewer: "viewer",
    contributor: "contributor",
    validator: "validator",
    reader: "reader",
  },
  fr: {
    owner: "propriétaire",
    editor: "éditeur",
    commenter: "commentateur",
    viewer: "lecteur",
    contributor: "contributeur",
    validator: "valideur",
    reader: "consultant",
  },
};

export function adminAccessMailSubject(
  voice: MailVoice,
  notice: AdminAccessNotice,
): string {
  const quoted = tableQuoted(voice.locale, notice.baseName);
  if (voice.locale === "fr") {
    return notice.mode === "emergency"
      ? `${voice.name}\u00a0: un administrateur a ouvert ${quoted}`
      : `${voice.name}\u00a0: un administrateur s’est donné un rôle sur ${quoted}`;
  }
  return notice.mode === "emergency"
    ? `${voice.name}: an administrator opened ${quoted}`
    : `${voice.name}: an administrator gave themselves a role on ${quoted}`;
}

export function adminAccessMailBody(
  voice: MailVoice,
  notice: AdminAccessNotice,
  link: string,
): string {
  const quoted = tableQuoted(voice.locale, notice.baseName);
  if (voice.locale === "fr") {
    const what =
      notice.mode === "emergency"
        ? `${notice.adminName}, qui administre ${voice.name}, a ouvert votre base ${quoted} sans en être membre. Cette personne peut la lire, sans rien y modifier, jusqu’au ${moment("fr", notice.until)}.`
        : `${notice.adminName}, qui administre ${voice.name}, s’est donné le rôle ${roleName("fr", notice.role)} sur votre base ${quoted}. Vous pouvez changer ce rôle ou le retirer, comme pour tout membre.`;
    return `${what}\n\nLa raison donnée\u00a0:\n${notice.reason}\n\nC’est inscrit au journal des modifications de l’instance. Les membres de la base\u00a0:\n${link}`;
  }
  const what =
    notice.mode === "emergency"
      ? `${notice.adminName}, an administrator of ${voice.name}, opened your base ${quoted} without being a member of it. They can read it, and change nothing, until ${moment("en", notice.until)}.`
      : `${notice.adminName}, an administrator of ${voice.name}, gave themselves the role of ${roleName("en", notice.role)} on your base ${quoted}. You can change this role or take it away, as for any member.`;
  return `${what}\n\nThe reason they gave:\n${notice.reason}\n\nIt is written to the instance's change trail. The members of the base:\n${link}`;
}

export function actingAsMailSubject(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: un administrateur agit en tant que vous`
    : `${voice.name}: an administrator is acting as you`;
}

export function actingAsMailBody(
  voice: MailVoice,
  notice: { adminName: string; reason: string; until: Date },
): string {
  const when = moment(voice.locale, notice.until);
  if (voice.locale === "fr") {
    return `${notice.adminName}, qui administre ${voice.name}, agit en tant que vous jusqu’au ${when}. Les modifications porteront son nom.\n\nLa raison donnée\u00a0:\n${notice.reason}`;
  }
  return `${notice.adminName}, an administrator of ${voice.name}, is acting as you until ${when}. Changes will carry their name.\n\nThe reason they gave:\n${notice.reason}`;
}

/**
 * What owners of the bases a person can reach are told when an
 * administrator acts as that person (ADR 0189): one mail listing every
 * such base, so an owner of several is not flooded.
 */
export type ActingAsBasesNotice = {
  adminName: string;
  personName: string;
  reason: string;
  until: Date;
  baseNames: readonly string[];
};

export function actingAsBasesMailSubject(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: un administrateur agit sur vos bases`
    : `${voice.name}: an administrator is acting on your bases`;
}

export function actingAsBasesMailBody(
  voice: MailVoice,
  notice: ActingAsBasesNotice,
): string {
  const when = moment(voice.locale, notice.until);
  const listed = notice.baseNames.map((name) => `• ${name}`).join("\n");
  if (voice.locale === "fr") {
    return `${notice.adminName}, qui administre ${voice.name}, agit en tant que ${notice.personName} jusqu’au ${when}. Cette personne peut atteindre vos bases suivantes\u00a0:\n${listed}\n\nLa raison donnée\u00a0:\n${notice.reason}\n\nC’est inscrit au journal de connexion de l’instance.`;
  }
  return `${notice.adminName}, an administrator of ${voice.name}, is acting as ${notice.personName} until ${when}. That person can reach the following bases of yours:\n${listed}\n\nThe reason they gave:\n${notice.reason}\n\nIt is written to the instance's sign-in trail.`;
}

export function testMailSubject(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: message de test`
    : `${voice.name}: test message`;
}

export function testMailBody(voice: MailVoice): string {
  return voice.locale === "fr"
    ? "Ce message confirme que cette instance envoie bien ses emails."
    : "This message confirms that this instance can send email.";
}

/** Fixed footer on an administrator's notice to accounts (ADR 0052). */
export function operatorMailFooter(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `Ce message a été envoyé par un administrateur de votre instance ${voice.name}.`
    : `This message was sent by an administrator of your ${voice.name} instance.`;
}

export function operatorMailText(voice: MailVoice, body: string): string {
  return `${body.trimEnd()}\n\n—\n${operatorMailFooter(voice)}`;
}

export function webhookDisabledMailSubject(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: webhook désactivé`
    : `${voice.name}: webhook disabled`;
}

export function webhookDisabledMailBody(
  voice: MailVoice,
  webhookName: string,
): string {
  const limit = WEBHOOK_FAILURE_LIMIT;
  if (voice.locale === "fr") {
    const quoted = tableQuoted("fr", webhookName);
    return `Le webhook ${quoted} a échoué ${String(limit)} fois de suite et a été désactivé. Réactivez-le depuis les réglages de la base.`;
  }
  const quoted = tableQuoted("en", webhookName);
  return `The webhook ${quoted} failed ${String(limit)} times in a row and was disabled. Re-enable it from the base settings.`;
}

/** What the security mails tell the person (ADR 0043). */
export type SecurityNotice =
  | { kind: "locked"; failures: number; until: Date | null }
  | { kind: "password_changed" }
  | { kind: "factors_removed" }
  | { kind: "factor_added"; method: "totp" | "webauthn" | "email" }
  | { kind: "sso_linked" }
  | { kind: "inactive_soon"; days: number; disableAt: Date }
  | { kind: "inactive_disabled"; days: number };

/** A date and time in UTC, as the person reads it. */
export function moment(locale: MailLocale, date: Date): string {
  const text = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date);
  return `${text} UTC`;
}

export function securityMailSubject(
  voice: MailVoice,
  notice: SecurityNotice,
): string {
  const fr = {
    locked: "votre compte est verrouillé",
    password_changed: "votre mot de passe a changé",
    factors_removed: "vos seconds facteurs ont été retirés",
    factor_added: "un second facteur a été ajouté à votre compte",
    sso_linked: "votre compte est lié à un fournisseur d’identité",
    inactive_soon: "votre compte sera bientôt désactivé",
    inactive_disabled: "votre compte est désactivé",
  };
  const en = {
    locked: "your account is locked",
    password_changed: "your password was changed",
    factors_removed: "your second factors were removed",
    factor_added: "a second factor was added to your account",
    sso_linked: "your account was linked to an identity provider",
    inactive_soon: "your account will soon be disabled",
    inactive_disabled: "your account is disabled",
  };
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: ${fr[notice.kind]}`
    : `${voice.name}: ${en[notice.kind]}`;
}

export function securityMailBody(
  voice: MailVoice,
  notice: SecurityNotice,
): string {
  if (voice.locale === "fr") {
    const warn =
      "Si ce n’était pas vous, prévenez votre administrateur sans attendre.";
    switch (notice.kind) {
      case "locked":
        return `Après ${String(notice.failures)} essais de connexion manqués, votre compte ${voice.name} est verrouillé ${notice.until ? `jusqu’au ${moment(voice.locale, notice.until)}` : "jusqu’à ce qu’un administrateur le déverrouille"}.\n\nSi ce n’était pas vous, quelqu’un essaie peut-être votre mot de passe : prévenez votre administrateur.`;
      case "password_changed":
        return `Le mot de passe de votre compte ${voice.name} vient de changer, et vos autres sessions ont pris fin.\n\n${warn}`;
      case "factors_removed":
        return `Un administrateur a retiré les seconds facteurs de votre compte ${voice.name} (application d’authentification, clés d’accès, codes de secours). Configurez-en un à votre prochaine connexion.\n\n${warn}`;
      case "factor_added":
        return `Un second facteur vient d’être ajouté à votre compte ${voice.name}\u00a0: ${
          {
            totp: "une application d’authentification",
            webauthn: "une clé d’accès",
            email: "un code par email",
          }[notice.method]
        }.\n\n${warn}`;
      case "sso_linked":
        return `Votre compte ${voice.name} vient d’être lié à une identité de votre fournisseur d’authentification\u00a0: celle-ci ouvre désormais ce compte.\n\n${warn}`;
      case "inactive_soon":
        return `Votre compte ${voice.name} n’a pas servi depuis longtemps. Sans connexion d’ici le ${moment(voice.locale, notice.disableAt)}, il sera désactivé, comme tout compte inutilisé pendant ${String(notice.days)} jours sur cette instance.\n\nPour le garder, connectez-vous simplement.`;
      case "inactive_disabled":
        return `Votre compte ${voice.name} n’a pas servi depuis ${String(notice.days)} jours\u00a0: il est désactivé, et ses jetons d’API ne fonctionnent plus. Ses données restent en place.\n\nPour le retrouver, demandez à un administrateur de le réactiver.`;
    }
  }
  const warn = "If it was not you, tell your administrator at once.";
  switch (notice.kind) {
    case "locked":
      return `After ${String(notice.failures)} failed sign-in attempts, your ${voice.name} account is locked ${notice.until ? `until ${moment(voice.locale, notice.until)}` : "until an administrator unlocks it"}.\n\nIf it was not you, someone may be trying your password: tell your administrator.`;
    case "password_changed":
      return `The password of your ${voice.name} account was just changed, and your other sessions ended.\n\n${warn}`;
    case "factors_removed":
      return `An administrator removed the second factors of your ${voice.name} account (authenticator app, passkeys, backup codes). Set one up again at your next sign-in.\n\n${warn}`;
    case "factor_added":
      return `A second factor was just added to your ${voice.name} account: ${
        {
          totp: "an authenticator app",
          webauthn: "a passkey",
          email: "a code by email",
        }[notice.method]
      }.\n\n${warn}`;
    case "sso_linked":
      return `Your ${voice.name} account was just linked to an identity at your sign-on provider, which now opens this account.\n\n${warn}`;
    case "inactive_soon":
      return `Your ${voice.name} account has not been used for a long time. Unless you sign in by ${moment(voice.locale, notice.disableAt)}, it will be disabled, as any account unused for ${String(notice.days)} days is on this instance.\n\nTo keep it, just sign in.`;
    case "inactive_disabled":
      return `Your ${voice.name} account was not used for ${String(notice.days)} days: it is disabled, and its API tokens stop working. Its data stays.\n\nTo get it back, ask an administrator to enable it again.`;
  }
}

/**
 * A notice before a role ends (ADR 0148): to whom the role is given, or to
 * whoever may change it, with the instant it gives nothing from. A role
 * on a base or a table is named by its key or a made role's name; a role
 * of Administration that ends is never an administrator's.
 */
export type RoleEndingNotice = {
  endsAt: Date;
  to: "holder" | "manager";
  link: string;
} & (
  | {
      scope: "instance";
      role: Exclude<InstanceCaller, "administrator">;
      person: string;
    }
  | {
      scope: "base" | "table";
      role: string;
      base: string;
      table?: string;
      /** Whose it is, for whoever may change it: a person or a group. */
      person?: string;
      group?: string;
    }
);

const ADMINISTRATION_ROLES: Record<
  MailLocale,
  Record<Exclude<InstanceCaller, "administrator">, string>
> = {
  en: {
    support: "support role",
    auditor: "auditor role",
    account_manager: "account manager role",
    source_manager: "source manager role",
  },
  fr: {
    support: "rôle de support",
    auditor: "rôle d’auditeur",
    account_manager: "rôle de gestionnaire des comptes",
    source_manager: "rôle de gestionnaire des sources",
  },
};

export function roleEndingMail(
  voice: MailVoice,
  notice: RoleEndingNotice,
): { subject: string; text: string } {
  const fr = voice.locale === "fr";
  const from = moment(voice.locale, notice.endsAt);
  const said = (subject: string, body: string) => ({
    subject: `${voice.name}${fr ? "\u00a0: " : ": "}${subject}`,
    text: body,
  });
  if (notice.scope === "instance") {
    const role = ADMINISTRATION_ROLES[voice.locale][notice.role];
    if (notice.to === "holder") {
      return fr
        ? said(
            `votre ${role} prend bientôt fin`,
            `Votre ${role} sur ${voice.name} ne donnera plus rien à partir du ${from}.\n\nPour le garder, demandez-le à un administrateur.\n\n${notice.link}`,
          )
        : said(
            `your ${role} ends soon`,
            `Your ${role} on ${voice.name} gives nothing from ${from}.\n\nTo keep it, ask an administrator.\n\n${notice.link}`,
          );
    }
    return fr
      ? said(
          `le ${role} donné à ${notice.person} prend bientôt fin`,
          `Le ${role} donné à ${notice.person} ne donnera plus rien à partir du ${from}.\n\nPour le garder, donnez-lui une autre fin, ou aucune, sur sa page\u00a0:\n${notice.link}`,
        )
      : said(
          `the ${role} of ${notice.person} ends soon`,
          `The ${role} of ${notice.person} gives nothing from ${from}.\n\nTo keep it, give it another end, or none, on their page:\n${notice.link}`,
        );
  }
  const where = tableQuoted(
    voice.locale,
    notice.table ? `${notice.base} › ${notice.table}` : notice.base,
  );
  const role = roleName(voice.locale, notice.role);
  if (notice.to === "holder") {
    return fr
      ? said(
          `votre rôle sur ${where} prend bientôt fin`,
          `Votre rôle sur ${where} (${role}) ne donnera plus rien à partir du ${from}.\n\nPour le garder, demandez-le à qui gère les membres de la base.\n\n${notice.link}`,
        )
      : said(
          `your role on ${where} ends soon`,
          `Your role on ${where} (${role}) gives nothing from ${from}.\n\nTo keep it, ask whoever manages the base's members.\n\n${notice.link}`,
        );
  }
  const whose = fr
    ? notice.group
      ? `au groupe ${notice.group}`
      : `à ${notice.person ?? "—"}`
    : notice.group
      ? `the group ${notice.group}`
      : (notice.person ?? "—");
  return fr
    ? said(
        `le rôle donné ${whose} sur ${where} prend bientôt fin`,
        `Le rôle donné ${whose} sur ${where} (${role}) ne donnera plus rien à partir du ${from}.\n\nPour le garder, donnez-lui une autre fin, ou aucune, là où il est donné\u00a0:\n${notice.link}`,
      )
    : said(
        `the role of ${whose} on ${where} ends soon`,
        `The role of ${whose} on ${where} (${role}) gives nothing from ${from}.\n\nTo keep it, give it another end, or none, where it is given:\n${notice.link}`,
      );
}

/**
 * Roles to review (ADR 0150): to whoever has lines of a review to answer,
 * when it starts and three days before its last day. Those who manage a
 * base's members answer on the review's page, administrators in
 * Administration. `dueAt` is the instant after its last day.
 */
export type AccessReviewNotice = {
  review: string;
  dueAt: Date;
  count: number;
  link: string;
  when: "started" | "reminder";
  to: "manager" | "administrator";
};

export function accessReviewMail(
  voice: MailVoice,
  notice: AccessReviewNotice,
): { subject: string; text: string } {
  const fr = voice.locale === "fr";
  const before = moment(voice.locale, notice.dueAt);
  const review = tableQuoted(voice.locale, notice.review);
  const said = (subject: string, body: string) => ({
    subject: `${voice.name}${fr ? "\u00a0: " : ": "}${subject}`,
    text: `${body}\n\n${notice.link}`,
  });
  const roles = fr
    ? notice.count === 1
      ? "1 rôle"
      : `${String(notice.count)} rôles`
    : notice.count === 1
      ? "1 role"
      : `${String(notice.count)} roles`;
  const where = fr
    ? notice.to === "manager"
      ? "dans les bases dont vous gérez les membres"
      : "dans l’Administration"
    : notice.to === "manager"
      ? "in the bases whose members you manage"
      : "in Administration";
  if (notice.when === "reminder") {
    return fr
      ? said(
          `la revue des accès ${review} se termine bientôt`,
          `La revue des accès ${review} se termine le ${before}\u00a0: ${roles} ${notice.count === 1 ? "reste" : "restent"} à revoir ${where}. Gardez chacun ou retirez-le.`,
        )
      : said(
          `the access review ${review} ends soon`,
          `The access review ${review} ends on ${before}: ${roles} ${notice.count === 1 ? "is" : "are"} still to review ${where}. Keep each one or remove it.`,
        );
  }
  return fr
    ? said(
        `${roles} à revoir pour la revue des accès ${review}`,
        `La revue des accès ${review} vous demande de revoir ${roles} ${where}, avant le ${before}\u00a0: gardez chacun ou retirez-le.`,
      )
    : said(
        `${roles} to review for the access review ${review}`,
        `The access review ${review} asks you to review ${roles} ${where}, before ${before}: keep each one or remove it.`,
      );
}

/** An open alert as a mail names it (ROADMAP #25). */
type MailedAlert = {
  kind: AlertKind;
  detail: Record<string, string | number | null>;
};

function alertLine(locale: MailLocale, alert: MailedAlert): string {
  const { detail } = alert;
  const when = (value: unknown) =>
    typeof value === "string" ? moment(locale, new Date(value)) : null;
  const fr = locale === "fr";
  switch (alert.kind) {
    case "backup_late": {
      const last = when(detail.lastGoodAt);
      return fr
        ? `Aucune sauvegarde n’a réussi depuis plus de ${String(detail.hours)} heures. La dernière réussie\u00a0: ${last ?? "aucune"}.`
        : `No backup has succeeded for more than ${String(detail.hours)} hours. The last that did: ${last ?? "none"}.`;
    }
    case "backup_failed":
      return fr
        ? `La dernière sauvegarde a échoué, le ${when(detail.failedAt) ?? ""}.`
        : `The last backup failed, on ${when(detail.failedAt) ?? ""}.`;
    case "storage_full":
      return fr
        ? `Le volume où sont les fichiers est plein à ${String(detail.percent)}\u00a0% (alerte à ${String(detail.threshold)}\u00a0%).`
        : `The volume the files are on is ${String(detail.percent)}% full (alert at ${String(detail.threshold)}%).`;
    case "certificate_expiring":
      return fr
        ? `Le certificat de l’instance expire dans ${String(detail.days)} jours, le ${when(detail.expiresAt) ?? ""}.`
        : `The instance's certificate expires in ${String(detail.days)} days, on ${when(detail.expiresAt) ?? ""}.`;
    case "source_unreachable":
      return fr
        ? `La source ${String(detail.name)} ne répond pas\u00a0: ses tables surveillées n’ont pas pu être lues.`
        : `The source ${String(detail.name)} does not answer: its watched tables could not be read.`;
    case "failures":
      return fr
        ? `${String(detail.count)} tâches, envois et exécutions d’automatisations ont échoué en 24 heures (alerte à ${String(detail.threshold)}).`
        : `${String(detail.count)} jobs, deliveries, and automation runs failed in 24 hours (alert at ${String(detail.threshold)}).`;
  }
}

const ALERT_TITLES: Record<AlertKind, [en: string, fr: string]> = {
  backup_late: ["the backup is late", "la sauvegarde est en retard"],
  backup_failed: ["the last backup failed", "la dernière sauvegarde a échoué"],
  storage_full: [
    "file storage is nearly full",
    "le stockage des fichiers est presque plein",
  ],
  certificate_expiring: [
    "the certificate is close to expiry",
    "le certificat expire bientôt",
  ],
  source_unreachable: ["a source does not answer", "une source ne répond pas"],
  failures: ["failures are piling up", "les échecs s’accumulent"],
};

export function alertMailSubject(
  voice: MailVoice,
  alerts: readonly MailedAlert[],
): string {
  const first = alerts[0];
  if (alerts.length === 1 && first) {
    const [en, fr] = ALERT_TITLES[first.kind];
    return voice.locale === "fr"
      ? `${voice.name}\u00a0: ${fr}`
      : `${voice.name}: ${en}`;
  }
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: ${String(alerts.length)} alertes sont ouvertes`
    : `${voice.name}: ${String(alerts.length)} alerts are open`;
}

export function alertMailBody(
  voice: MailVoice,
  alerts: readonly MailedAlert[],
  healthUrl: string,
): string {
  const lines = alerts.map((alert) => `- ${alertLine(voice.locale, alert)}`);
  const close =
    voice.locale === "fr"
      ? "Une alerte se ferme d’elle-même quand sa cause a disparu. Tant qu’elle reste ouverte, vous êtes prévenu une fois par jour au plus. Les seuils se règlent dans Administration > Santé."
      : "An alert closes by itself once its cause is gone. While it stays open, you are told once a day at most. Thresholds are set in Administration > Health.";
  return `${lines.join("\n")}\n\n${close}\n\n${healthUrl}`;
}

/** What administrators are told when an account locks (ADR 0044). */
export type LockAlert =
  | {
      many: false;
      name: string;
      email: string;
      failures: number;
      until: Date | null;
    }
  | { many: true };

export function lockAlertSubject(voice: MailVoice, alert: LockAlert): string {
  if (alert.many) {
    return voice.locale === "fr"
      ? `${voice.name}\u00a0: de nombreux comptes se verrouillent`
      : `${voice.name}: many accounts are locking`;
  }
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: le compte de ${alert.name} est verrouillé`
    : `${voice.name}: ${alert.name}'s account is locked`;
}

export function lockAlertBody(
  voice: MailVoice,
  alert: LockAlert,
  adminUrl: string,
): string {
  if (alert.many) {
    return voice.locale === "fr"
      ? `Plus de 10 comptes se sont verrouillés en une heure\u00a0: quelqu’un essaie peut-être des mots de passe en masse. Vous ne recevrez plus d’alerte par compte pendant cette heure ; le journal des connexions les garde toutes.\n\n${adminUrl}`
      : `More than 10 accounts locked within an hour: someone may be trying passwords at scale. You will get no more alerts per account for this hour; the sign-in trail keeps them all.\n\n${adminUrl}`;
  }
  const until = alert.until ? moment(voice.locale, alert.until) : null;
  if (voice.locale === "fr") {
    return `Le compte de ${alert.name} (${alert.email}) est verrouillé après ${String(alert.failures)} essais manqués, ${until ? `jusqu’au ${until}` : "jusqu’à ce qu’un administrateur le déverrouille"}.\n\nSi la personne vous le demande, déverrouillez-le depuis Administration > Comptes. Sinon, quelqu’un essaie peut-être son mot de passe.\n\n${adminUrl}`;
  }
  return `${alert.name}'s account (${alert.email}) is locked after ${String(alert.failures)} failed attempts, ${until ? `until ${until}` : "until an administrator unlocks it"}.\n\nIf the person asks, unlock it from Administration > Accounts. Otherwise, someone may be trying their password.\n\n${adminUrl}`;
}

export function resetMailSubject(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: choisir un nouveau mot de passe`
    : `${voice.name}: set a new password`;
}

export function resetMailBody(
  voice: MailVoice,
  input: { link: string; expiresAt: Date; byAdmin: boolean },
): string {
  const until = moment(voice.locale, input.expiresAt);
  if (voice.locale === "fr") {
    const who = input.byAdmin
      ? `Un administrateur vous envoie un lien pour choisir un nouveau mot de passe ${voice.name}.`
      : `Vous avez demandé à choisir un nouveau mot de passe ${voice.name}.`;
    return `${who}\n\n${input.link}\n\nLe lien sert une fois, jusqu’au ${until}. Vos seconds facteurs restent en place.\n\nSi vous n’avez rien demandé, ignorez ce message\u00a0: votre mot de passe ne change pas.`;
  }
  const who = input.byAdmin
    ? `An administrator sent you a link to set a new ${voice.name} password.`
    : `You asked to set a new ${voice.name} password.`;
  return `${who}\n\n${input.link}\n\nThe link works once, until ${until}. Your second factors stay as they are.\n\nIf you did not ask for it, ignore this email: your password does not change.`;
}

/** The link that proves the address of a sign-up (ADR 0058). */
export function signupMailSubject(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: confirmer votre adresse`
    : `${voice.name}: confirm your address`;
}

export function signupMailBody(
  voice: MailVoice,
  input: { link: string; expiresAt: Date },
): string {
  const until = moment(voice.locale, input.expiresAt);
  if (voice.locale === "fr") {
    return `Pour créer votre compte ${voice.name}, ouvrez ce lien et saisissez le mot de passe choisi à l’inscription\u00a0:\n\n${input.link}\n\nLe lien sert jusqu’au ${until}.\n\nSi vous n’avez rien demandé, ignorez ce message\u00a0: aucun compte n’est créé. Pour créer quand même un compte avec cette adresse, ouvrez le lien et choisissez-y un mot de passe.`;
  }
  return `To create your ${voice.name} account, open this link and enter the password you chose when signing up:\n\n${input.link}\n\nThe link works until ${until}.\n\nIf you did not ask for it, ignore this email: no account is created. To create an account with this address all the same, open the link and choose a password there.`;
}

/**
 * A sign-up for an address that has an account already: the person learns
 * it here, never on the page, which answers the same for every address.
 */
export function accountExistsMailSubject(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: vous avez déjà un compte`
    : `${voice.name}: you already have an account`;
}

export function accountExistsMailBody(
  voice: MailVoice,
  input: { loginUrl: string },
): string {
  if (voice.locale === "fr") {
    return `Quelqu’un a voulu créer un compte ${voice.name} avec cette adresse, qui en a déjà un. Rien n’a changé.\n\nPour vous connecter, ou choisir un nouveau mot de passe si vous l’avez oublié :\n\n${input.loginUrl}\n\nSi vous n’avez rien demandé, ignorez ce message.`;
  }
  return `Someone tried to create an ${voice.name} account with this address, which already has one. Nothing changed.\n\nTo sign in, or to set a new password if you forgot it:\n\n${input.loginUrl}\n\nIf you did not ask for it, ignore this email.`;
}

/**
 * A second factor's code (ADR 0085), asked for at a sign-in or to choose
 * the factor. The code stands alone on its line, and the mail holds no
 * link. A code asked for at a sign-in came after the right password: the
 * mail says what that means for whoever did not ask.
 */
export function emailOtpMailSubject(
  voice: MailVoice,
  purpose: "enroll" | "login",
): string {
  if (voice.locale === "fr") {
    return purpose === "login"
      ? `${voice.name}\u00a0: votre code de connexion`
      : `${voice.name}\u00a0: votre code de confirmation`;
  }
  return purpose === "login"
    ? `${voice.name}: your sign-in code`
    : `${voice.name}: your confirmation code`;
}

export function emailOtpMailBody(
  voice: MailVoice,
  input: { code: string; expiresAt: Date; purpose: "enroll" | "login" },
): string {
  const until = moment(voice.locale, input.expiresAt);
  if (voice.locale === "fr") {
    const use = `Il sert une fois, jusqu’au ${until}. Ne le donnez à personne.`;
    return input.purpose === "login"
      ? `Quelqu’un se connecte à ${voice.name} avec votre mot de passe et a demandé ce code\u00a0:\n\n${input.code}\n\n${use}\n\nSi ce n’est pas vous, votre mot de passe est connu de quelqu’un d’autre\u00a0: changez-le.`
      : `Ce code confirme votre adresse comme second facteur de votre compte ${voice.name}\u00a0:\n\n${input.code}\n\n${use}\n\nSi vous n’avez rien demandé, ignorez ce message\u00a0: rien ne change.`;
  }
  const use = `It works once, until ${until}. Give it to no one.`;
  return input.purpose === "login"
    ? `Someone is signing in to ${voice.name} with your password, and asked for this code:\n\n${input.code}\n\n${use}\n\nIf it is not you, someone else knows your password: change it.`
    : `This code confirms your address as the second factor of your ${voice.name} account:\n\n${input.code}\n\n${use}\n\nIf you did not ask for it, ignore this email: nothing changes.`;
}

/** An account an administrator created (ROADMAP #67): the first password. */
export function welcomeMailSubject(voice: MailVoice): string {
  return voice.locale === "fr"
    ? `${voice.name}\u00a0: votre compte vous attend`
    : `${voice.name}: your account is ready`;
}

export function welcomeMailBody(
  voice: MailVoice,
  input: { creatorName: string; link: string; expiresAt: Date },
): string {
  const until = moment(voice.locale, input.expiresAt);
  if (voice.locale === "fr") {
    return `${input.creatorName} vous a créé un compte ${voice.name}. Choisissez votre mot de passe avec ce lien\u00a0:\n\n${input.link}\n\nLe lien sert une fois, jusqu’au ${until}. Passé ce délai, demandez-en un nouveau à un administrateur, ou depuis la page de connexion.`;
  }
  return `${input.creatorName} created an ${voice.name} account for you. Choose your password with this link:\n\n${input.link}\n\nThe link works once, until ${until}. After that, ask an administrator for a new one, or ask for one from the sign-in page.`;
}
