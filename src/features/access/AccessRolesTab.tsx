"use client";

import { Plus, Shield } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";

import type { Role } from "./accessData";
import { AreaIcons } from "./AreaIcons";
import { roleHint, roleLabel } from "./roleLabel";
import { RoleNameDialog } from "./RoleNameDialog";

/** Every role: what it is for, who has it and, as icons, what it opens. */
export function AccessRolesTab({
  roles,
  singleAdminOrg,
  canManage,
  onOpenRole,
}: {
  readonly roles: readonly Role[];
  readonly singleAdminOrg: boolean;
  readonly canManage: boolean;
  readonly onOpenRole: (roleId: string) => void;
}) {
  const t = useTranslations("Access");
  const [naming, setNaming] = useState(false);
  const active = roles.filter((role) => role.status === "ACTIVE");
  const archived = roles.filter((role) => role.status !== "ACTIVE");
  const list = (shown: readonly Role[]) => (
    <RowList flush aria-label={t("roles.tableLabel")}>
      {shown.map((role) => (
        <ListRow
          key={role._id}
          testId={`access-role-row-${role._id}`}
          title={roleLabel(role, t)}
          facts={roleHint(role, t)}
          value={t("roles.memberCount", { count: role.memberCount })}
          status={
            <>
              <AreaIcons codes={role.permissionCodes} />
              {role.pendingAddedCodes.length > 0 ? (
                <StatusBadge tone="pending" label={t("tabs.approvals")} />
              ) : null}
            </>
          }
          onOpen={() => onOpenRole(role._id)}
        />
      ))}
    </RowList>
  );
  return (
    <div className="max-w-3xl space-y-3">
      {active.length === 0 ? (
        <EmptyState
          compact
          icon={<Shield />}
          title={t("roles.emptyTitle")}
          body={t("roles.emptyBody")}
        />
      ) : (
        list(active)
      )}
      {canManage ? (
        <Button
          type="button"
          variant="ghost"
          onClick={() => setNaming(true)}
          data-testid="access-create-role"
        >
          <Plus aria-hidden="true" />
          {t("roles.createButton")}
        </Button>
      ) : null}
      {archived.length === 0 ? null : (
        <Disclosure label={t("roles.archivedHeading")} plain>
          {list(archived)}
        </Disclosure>
      )}
      <RoleNameDialog
        open={naming}
        singleAdminOrg={singleAdminOrg}
        onClose={() => setNaming(false)}
        onDone={onOpenRole}
      />
    </div>
  );
}
