"use client";

import { Hourglass, MapPin, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SearchField } from "@/components/ui/SearchField";
import { StatusBadge } from "@/components/ui/StatusBadge";

import { memberWorkplaces, type Member, type Role } from "./accessData";
import { AreaIcons } from "./AreaIcons";
import { roleLabel } from "./roleLabel";

/** Below this many people a search box is only one more thing to read. */
const SEARCH_FROM = 9;

/** Everybody, with their roles and, as icons, what those roles open. */
export function AccessMembersTab({
  members,
  more,
  roles,
  onOpenPerson,
}: {
  readonly members: readonly Member[];
  /** The organization has more people than the server lists. */
  readonly more: boolean;
  readonly roles: readonly Role[];
  readonly onOpenPerson: (membershipId: string) => void;
}) {
  const t = useTranslations("Access");
  const [search, setSearch] = useState("");
  if (members.length === 0)
    return (
      <EmptyState compact icon={<Users />} title={t("members.emptyTitle")} />
    );
  const roleById = new Map<string, Role>(roles.map((role) => [role._id, role]));
  const wanted = search.trim().toLocaleLowerCase();
  const found = members.filter(({ displayName }) =>
    displayName.toLocaleLowerCase().includes(wanted),
  );
  return (
    <div className="max-w-3xl space-y-2 pt-1">
      {members.length < SEARCH_FROM ? null : (
        <SearchField
          value={search}
          onValueChange={setSearch}
          label={t("members.search")}
          clearLabel={t("members.clearSearch")}
          className="max-w-sm"
        />
      )}
      {found.length === 0 ? (
        <p role="status" className="py-3 text-sm leading-6 text-muted">
          {t("members.noMatch")}
        </p>
      ) : (
        <RowList flush aria-label={t("members.tableLabel")}>
          {found.map((member) => {
            const held = member.roleIds.flatMap((id) => roleById.get(id) ?? []);
            const active = held.filter((role) => role.status === "ACTIVE");
            return (
              <ListRow
                key={member.membershipId}
                testId={`access-member-row-${member.membershipId}`}
                leading={
                  <EntityAvatar
                    name={member.displayName}
                    seed={member.membershipId}
                  />
                }
                title={
                  member.isSelf
                    ? `${member.displayName} (${t("who.you")})`
                    : member.displayName
                }
                facts={
                  held.length === 0
                    ? t("members.noRoles")
                    : held.map((role) => roleLabel(role, t)).join(" · ")
                }
                status={
                  <>
                    {/* A closed membership opens nothing, whatever it holds. */}
                    {member.status === "ACTIVE" ? (
                      <AreaIcons
                        codes={active.flatMap((role) => role.permissionCodes)}
                        workplaces={memberWorkplaces(member)}
                      />
                    ) : (
                      <StatusBadge
                        tone={
                          member.status === "REVOKED" ? "danger" : "warning"
                        }
                        label={t(`members.status.${member.status}`)}
                      />
                    )}
                    {member.pendingRoleIds.length === 0 ? null : (
                      <span
                        role="img"
                        aria-label={t("levels.waiting")}
                        title={t("levels.waiting")}
                      >
                        <Hourglass
                          aria-hidden="true"
                          className="size-4 text-pending"
                        />
                      </span>
                    )}
                  </>
                }
                onOpen={() => onOpenPerson(member.membershipId)}
              >
                {/* Every workplace is the usual case and is not repeated. */}
                {member.scopeMode === "ORG_WIDE" ? null : (
                  <span
                    className="flex items-center gap-1 text-xs leading-5 text-muted"
                    data-testid={`access-member-scope-${member.membershipId}`}
                  >
                    <MapPin aria-hidden="true" className="size-3 shrink-0" />
                    {member.warehouses.length === 0
                      ? t("members.scopeNone")
                      : member.warehouses.map(({ code }) => code).join(" · ")}
                  </span>
                )}
              </ListRow>
            );
          })}
        </RowList>
      )}
      {more ? (
        <p className="text-xs leading-5 text-muted">
          {t("members.more", { count: members.length })}
        </p>
      ) : null}
    </div>
  );
}
