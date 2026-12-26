"use client";

import { Hourglass, MapPin, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { api } from "../../../convex/_generated/api";
import { CursorPagination } from "@/components/system/CursorPagination";
import { UpdatingRegion } from "@/components/system/UpdatingRegion";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { SearchField } from "@/components/ui/SearchField";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { useKeptResult } from "@/hooks/useKeptResult";
import {
  useDebouncedSearch,
  useScanContinuation,
} from "@/hooks/useScanContinuation";

import {
  memberWorkplaces,
  valueOf,
  type Member,
  type OpenedPerson,
  type Role,
} from "./accessData";
import { AreaIcons } from "./AreaIcons";
import { ReadDenied } from "./ReadDenied";
import { roleLabel } from "./roleLabel";
import { useSignedInQuery } from "./useSignedInQuery";

/** Below this many people a search box is only one more thing to read. */
const SEARCH_FROM = 9;
const SCOPE = "access-members";

/**
 * Everybody, a page at a time and found by name on the server, with their
 * roles and, as icons, what those roles open.
 */
export function AccessMembersTab({
  roles,
  onOpenPerson,
}: {
  readonly roles: readonly Role[];
  readonly onOpenPerson: (person: OpenedPerson) => void;
}) {
  const t = useTranslations("Access");
  const [text, setText] = useState("");
  const typed = text.trim();
  const search = useDebouncedSearch(typed);
  const criteria = { search };
  const paging = useCursorPagination({ scope: SCOPE, criteria });
  const scan = useScanContinuation(JSON.stringify([criteria, paging.cursor]));
  const outcome = useSignedInQuery(
    api.authorization.members.membersPage,
    typed === search
      ? {
          ...(search === "" ? {} : { search }),
          ...(paging.cursor === null ? {} : { cursor: paging.cursor }),
          ...(scan.cursor === undefined ? {} : { scanCursor: scan.cursor }),
        }
      : "skip",
  );
  const sync = useCatalogueSync({
    outcome,
    continuation: scan,
    paging,
    resetKey: JSON.stringify(criteria),
  });
  const answer = valueOf(outcome);
  const live = answer?.status === "ready" ? answer : undefined;
  // While a search or a page loads, the last one stays, dimmed.
  const { data: shown, stale } = useKeptResult(
    live,
    outcome?.ok === false ? null : SCOPE,
    JSON.stringify([typed, paging.cursor]),
  );
  if (outcome?.ok === false) return <ReadDenied outcome={outcome} />;
  const searches =
    text !== "" ||
    search !== "" ||
    paging.page > 1 ||
    (shown !== undefined &&
      (shown.page.length >= SEARCH_FROM || !shown.isDone));
  return (
    <div className="max-w-3xl space-y-2 pt-1">
      {searches ? (
        <SearchField
          value={text}
          onValueChange={setText}
          label={t("members.search")}
          clearLabel={t("members.clearSearch")}
          maxLength={100}
          className="max-w-sm"
        />
      ) : null}
      {answer?.status === "reset" ? (
        <Notice
          tone="warning"
          role="alert"
          title={t("members.changed")}
          action={
            <Button type="button" variant="outline" onClick={sync.retry}>
              {t("members.startOver")}
            </Button>
          }
        />
      ) : shown === undefined ? (
        <Notice
          tone="neutral"
          title={t("common.loading")}
          testId="access-screen-loading"
        />
      ) : shown.page.length > 0 ? (
        <UpdatingRegion updating={stale}>
          <MemberRows
            members={shown.page}
            roles={roles}
            onOpenPerson={onOpenPerson}
          />
        </UpdatingRegion>
      ) : search === "" ? (
        <EmptyState compact icon={<Users />} title={t("members.emptyTitle")} />
      ) : (
        <p role="status" className="py-3 text-sm leading-6 text-muted">
          {t("members.noMatch")}
        </p>
      )}
      <CursorPagination
        page={paging.page}
        canPrevious={paging.canPrevious}
        canNext={live !== undefined && !live.isDone}
        loading={live === undefined}
        onPrevious={paging.previous}
        onNext={() => {
          if (live) paging.next(live.continueCursor);
        }}
        separated={false}
      />
    </div>
  );
}

function MemberRows({
  members,
  roles,
  onOpenPerson,
}: {
  readonly members: readonly Member[];
  readonly roles: readonly Role[];
  readonly onOpenPerson: (person: OpenedPerson) => void;
}) {
  const t = useTranslations("Access");
  const roleById = new Map<string, Role>(roles.map((role) => [role._id, role]));
  return (
    <RowList flush aria-label={t("members.tableLabel")}>
      {members.map((member) => {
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
                    tone={member.status === "REVOKED" ? "danger" : "warning"}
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
            onOpen={() =>
              onOpenPerson({
                membershipId: member.membershipId,
                displayName: member.displayName,
                row: member,
              })
            }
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
  );
}
