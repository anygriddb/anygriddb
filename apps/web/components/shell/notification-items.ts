import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { getLocalTimeZone } from "@anygriddb/ui";
import {
  AlertTriangle,
  AtSign,
  CalendarClock,
  ClipboardCheck,
  CornerDownRight,
  Crown,
  DoorOpen,
  UserRound,
  LockKeyhole,
  UserPlus,
  Users,
  Webhook,
  Zap,
} from "lucide-react";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { formatClock, formatDay, intlLocale } from "../../lib/format";
import { useLocale } from "../../lib/i18n";
import { trpc, useTRPC, type RouterOutputs } from "../../lib/trpc";
import { lastDayOf } from "../settings/role-end";
import { useRoleLabel } from "../settings/role-label";

export type NotificationItem =
  RouterOutputs["notifications"]["list"]["notifications"][number];

/** One icon per kind of notification, the bell's and the home page's. */
export const NOTIFICATION_ICONS = {
  mention: AtSign,
  reply: CornerDownRight,
  assigned: UserPlus,
  automation: Zap,
  webhook_disabled: Webhook,
  row_changed: AlertTriangle,
  account_locked: LockKeyhole,
  owner_named: Crown,
  admin_access: DoorOpen,
  acting_as: UserRound,
  acting_as_bases: UserRound,
  role_given: Users,
  role_ending: CalendarClock,
  access_review: ClipboardCheck,
} as const;

/** What a notification says, in one sentence. */
export function useDescribeNotification() {
  const { t } = useLingui();
  const { locale } = useLocale();
  const roleLabel = useRoleLabel();
  /** A role of Administration by its name. */
  const instanceRoleLabel = (role: string | undefined): string =>
    role === "support"
      ? t`Support`
      : role === "auditor"
        ? t`Auditor`
        : role === "account_manager"
          ? t`Account manager`
          : role === "source_manager"
            ? t`Source manager`
            : (role ?? "—");
  return (item: NotificationItem) => {
    const actor = item.actorName ?? t`Someone`;
    const table = item.tableName ?? "—";
    switch (item.kind) {
      case "mention":
        return t`${actor} mentioned you in ${table}`;
      case "reply":
        return t`${actor} replied to your comment in ${table}`;
      case "assigned":
        return t`${actor} assigned you a row in ${table} (${{ field: item.data?.column ?? "—" }})`;
      case "automation":
        if (item.data?.code === "runs_dropped") {
          return t`${{ name: item.data.name ?? t`Automation` }}: runs were dropped after waiting more than a day for their turn`;
        }
        return item.data?.message
          ? t`${{ name: item.data.name ?? t`Automation` }}: ${{ message: item.data.message }}`
          : t`Automation in ${table}`;
      case "webhook_disabled":
        return t`Webhook ${{ name: item.data?.name ?? "" }} on ${table} was turned off after repeated failures`;
      case "row_changed":
        return t`Locked row ${{ row: item.data?.row ?? item.rowId ?? "—" }} of ${table} changed outside AnyGridDB`;
      case "account_locked":
        return item.data?.many
          ? t`Many accounts locked within an hour: see the sign-in trail`
          : t`${{ name: item.data?.name ?? "—" }}'s account locked after failed sign-ins`;
      case "owner_named":
        return t`${actor} made ${{ name: item.data?.name ?? "—" }} an owner of ${{ base: item.data?.base ?? "—" }}`;
      case "acting_as": {
        const until = item.data?.until
          ? new Date(item.data.until).toLocaleString(intlLocale(locale), {
              dateStyle: "medium",
              timeStyle: "short",
            })
          : "—";
        return t`${actor}, an administrator, is acting as you until ${until}. Their reason: ${item.data?.reason ?? "—"}`;
      }
      case "acting_as_bases": {
        const until = item.data?.until
          ? formatClock(item.data.until, locale)
          : "—";
        const person = item.data?.person ?? "—";
        const bases = item.data?.bases ?? "—";
        return t`${actor}, an administrator, is acting as ${person} until ${until} on ${bases}. Their reason: ${item.data?.reason ?? "—"}`;
      }
      case "admin_access": {
        // An administrator let themselves into a base this person owns
        // (ADR 0074): for an hour to read it, or with a role.
        const base = item.data?.base ?? "—";
        const reason = item.data?.reason ?? "—";
        if (item.data?.until) {
          const until = formatClock(item.data.until, locale);
          return t`${actor}, an administrator, opened ${base} to read it until ${until}. Their reason: ${reason}`;
        }
        const role = roleLabel(item.data?.role ?? "viewer");
        return t`${actor}, an administrator, gave themselves a role on ${base} (${role}). Their reason: ${reason}`;
      }
      case "role_given": {
        // An administrator gave a role on a base this person owns
        // (ROADMAP #91): to someone, to several, or through a group; or
        // changed values of someone that a rule of the base reads (ADR
        // 0143), their own with a reason.
        const base = item.data?.base ?? "—";
        const name = item.data?.name ?? "—";
        const group = item.data?.group;
        const role = roleLabel(item.data?.role);
        const attributes = item.data?.attributes;
        if (attributes && item.data?.reason) {
          const reason = item.data.reason;
          return t`${actor}, an administrator, changed their own ${attributes}, which a rule of ${base} reads. Their reason: ${reason}`;
        }
        if (attributes) {
          return t`${actor}, an administrator, changed the ${attributes} of ${name}, which a rule of ${base} reads`;
        }
        if (item.data?.count) {
          return t`${actor}, an administrator, gave ${plural(item.data.count, { one: "# person", other: "# people" })} a role on ${base}`;
        }
        if (group && item.data?.name && item.data.scope === "tables") {
          return t`${actor}, an administrator, added ${name} to the group ${group}, which has a role on tables of ${base}`;
        }
        if (group && item.data?.name) {
          return t`${actor}, an administrator, added ${name} to the group ${group}, which has a role on ${base} (${role})`;
        }
        if (group) {
          return t`${actor}, an administrator, gave the group ${group} a role on ${base} (${role})`;
        }
        return t`${actor}, an administrator, gave ${name} a role on ${base} (${role})`;
      }
      case "role_ending": {
        // A role that ends within the week (ADR 0148): told to whom it is
        // given (`mine`), and to whoever may change it.
        const zone = getLocalTimeZone();
        const day = item.data?.endsAt
          ? formatDay(lastDayOf(item.data.endsAt, zone).toDate(zone), locale)
          : "—";
        const name = item.data?.name ?? "—";
        const mine = item.data?.mine === "true";
        if (item.data?.scope === "instance") {
          const role = instanceRoleLabel(item.data.role);
          return mine
            ? t`Your role ${role} lasts until ${day}`
            : t`The role ${role} of ${name} lasts until ${day}`;
        }
        const base = item.data?.base ?? "—";
        const where = item.data?.table ? `${base} › ${item.data.table}` : base;
        const role = roleLabel(item.data?.role);
        const group = item.data?.group;
        if (mine) return t`Your role on ${where} (${role}) lasts until ${day}`;
        if (group) {
          return t`The role of the group ${group} on ${where} (${role}) lasts until ${day}`;
        }
        return t`The role of ${name} on ${where} (${role}) lasts until ${day}`;
      }
      case "access_review": {
        // Roles to review (ADR 0150): when it starts, and three days
        // before its last day.
        const zone = getLocalTimeZone();
        const day = item.data?.dueAt
          ? formatDay(lastDayOf(item.data.dueAt, zone).toDate(zone), locale)
          : "—";
        const review = item.data?.review ?? "—";
        const count = Number(item.data?.count ?? "0");
        const roles = plural(count, { one: "# role", other: "# roles" });
        return item.data?.when === "reminder"
          ? t`The access review ${review} ends on ${day}: ${roles} still to review`
          : t`The access review ${review} asks you to review ${roles} by ${day}`;
      }
    }
  };
}

/**
 * Opens what a notification is about, and marks it read: the row it names,
 * or the page that deals with it.
 */
export function useOpenNotification() {
  const api = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return async (item: NotificationItem) => {
    if (!item.read) {
      await trpc.notifications.markRead.mutate({ ids: [item.id] });
      void queryClient.invalidateQueries({
        queryKey: api.notifications.list.queryKey(),
      });
    }
    if (item.kind === "account_locked") {
      void navigate({
        to: "/admin/people/accounts",
        search: { status: "locked" },
      });
      return;
    }
    if (item.kind === "access_review" && item.data?.reviewId) {
      // Whoever manages a base's members answers on the review's page; an
      // administrator, in Administration.
      void navigate(
        item.data.to === "administrator"
          ? {
              to: "/admin/people/reviews/$reviewId",
              params: { reviewId: item.data.reviewId },
            }
          : {
              to: "/reviews/$reviewId",
              params: { reviewId: item.data.reviewId },
            },
      );
      return;
    }
    if (item.kind === "role_ending") {
      // The person whose role ends opens what it reaches; whoever may
      // change it opens where it is changed.
      const mine = item.data?.mine === "true";
      if (item.data?.scope === "instance") {
        if (mine) void navigate({ to: "/admin" });
        else if (item.data.userId) {
          void navigate({
            to: "/admin/people/accounts/$userId",
            params: { userId: item.data.userId },
          });
        }
      } else if (item.data?.baseId) {
        void navigate({
          to: mine ? "/b/$baseId" : "/b/$baseId/settings",
          params: { baseId: item.data.baseId },
        });
      }
      return;
    }
    if (
      (item.kind === "owner_named" ||
        item.kind === "admin_access" ||
        item.kind === "role_given") &&
      item.data?.baseId
    ) {
      void navigate({
        to: "/b/$baseId/settings",
        params: { baseId: item.data.baseId },
      });
      return;
    }
    if (!item.baseId || !item.tableId) return;
    if (item.kind === "webhook_disabled") {
      void navigate({
        to: "/b/$baseId/settings",
        params: { baseId: item.baseId },
      });
      return;
    }
    void navigate({
      to: "/b/$baseId/t/$tableId/{-$viewId}",
      params: { baseId: item.baseId, tableId: item.tableId },
      search: { row: item.rowId ?? undefined },
    });
  };
}
