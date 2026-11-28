import type { InstanceCaller } from "@anygriddb/core";
import { useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { trpc, useTRPC } from "../../lib/trpc";
import { RoleEnd, RoleEndText } from "../settings/role-end";

/**
 * The roles of Administration an account holds, each with its end (ADR
 * 0147): an auditor for a week, support for a month. An administrator's
 * role does not end. They are given and taken away from the account's
 * actions.
 */
export function AccountInstanceRoles({
  userId,
  held,
  ends,
  canChange,
}: {
  userId: string;
  held: readonly InstanceCaller[];
  /** The instant each role that ends stops giving. */
  ends: Partial<Record<InstanceCaller, string>>;
  canChange: boolean;
}) {
  const { t } = useLingui();
  const api = useTRPC();
  const queryClient = useQueryClient();
  if (held.length === 0) return null;
  const names: Record<InstanceCaller, string> = {
    administrator: t`Administrator`,
    support: t`Support`,
    auditor: t`Auditor`,
    account_manager: t`Account manager`,
    source_manager: t`Source manager`,
  };
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: api.admin.account.queryKey() });
  return (
    <section className="flex flex-col gap-1.5 text-sm">
      <h3 className="text-xs font-medium text-muted-foreground">
        {t`Roles of Administration`}
      </h3>
      <ul className="divide-y divide-border rounded-sm border border-border">
        {held.map((role) => (
          <li
            key={role}
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
          >
            <span>{names[role]}</span>
            {role === "administrator" ? null : canChange ? (
              <RoleEnd
                save={(endsAt) =>
                  trpc.admin.setInstanceRoleEnd.mutate({ userId, role, endsAt })
                }
                endsAt={ends[role] ?? null}
                of={{ role: names[role] }}
                onChanged={refresh}
              />
            ) : (
              <RoleEndText endsAt={ends[role] ?? null} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
