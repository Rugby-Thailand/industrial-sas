"use client";

import { Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";

import type {
  AccessDataSource,
  AccessMemberSummary,
  AccessRefusal,
  AccessRoleSummary,
} from "./accessTypes";
import { SENSITIVE_PERMISSION_CODES } from "./roleGridRegistry";

const MEMBER_STATUS_TONES: Readonly<
  Record<AccessMemberSummary["status"], BadgeTone>
> = {
  ACTIVE: "success",
  SUSPENDED: "warning",
  REVOKED: "danger",
};

export interface AccessMembersTabProps {
  readonly members: readonly AccessMemberSummary[];
  readonly roles: readonly AccessRoleSummary[];
  readonly singleAdminOrg: boolean;
  readonly canManage: boolean;
  readonly dataSource: AccessDataSource;
  readonly formatRefusal: (refusal: AccessRefusal) => string;
}

export function AccessMembersTab({
  members,
  roles,
  singleAdminOrg,
  canManage,
  dataSource,
  formatRefusal,
}: AccessMembersTabProps) {
  const t = useTranslations("Access");
  const activeRoles = useMemo(
    () => roles.filter((role) => role.status === "ACTIVE"),
    [roles],
  );
  const roleById = useMemo(
    () => new Map(roles.map((role) => [role.id, role])),
    [roles],
  );

  const [editingMember, setEditingMember] =
    useState<AccessMemberSummary | null>(null);
  const [selectedRoleIds, setSelectedRoleIds] = useState<readonly string[]>([]);
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingNoticeMemberId, setPendingNoticeMemberId] = useState<
    string | null
  >(null);
  const sheetCompletion = useRef<SheetCompletionHandle>(null);

  const openMemberSheet = (member: AccessMemberSummary) => {
    setEditingMember(member);
    setSelectedRoleIds(member.roles.map((role) => role.id));
    setConfirmPhrase("");
    setError(null);
  };

  const toggleRoleId = (roleId: string) => {
    setSelectedRoleIds((prev) =>
      prev.includes(roleId)
        ? prev.filter((id) => id !== roleId)
        : [...prev, roleId],
    );
  };

  const addsSensitiveGrant = useMemo(() => {
    if (!editingMember) return false;
    const previousRoleIds = new Set(editingMember.roles.map((role) => role.id));
    const newlyAddedRoleIds = selectedRoleIds.filter(
      (id) => !previousRoleIds.has(id),
    );
    return newlyAddedRoleIds.some((roleId) => {
      const role = roleById.get(roleId);
      return (
        role?.permissionCodes.some((code) =>
          SENSITIVE_PERMISSION_CODES.has(code),
        ) ?? false
      );
    });
  }, [editingMember, roleById, selectedRoleIds]);

  const needsSingleAdminPhrase = singleAdminOrg && addsSensitiveGrant;
  const requiredPhrase = t("roles.singleAdminConfirmPhrase");

  const handleSaveRoles = async () => {
    if (!editingMember || saving) return;
    setSaving(true);
    setError(null);
    const result = await dataSource.assignMemberRoles({
      membershipId: editingMember.membershipId,
      roleIds: selectedRoleIds,
      ...(needsSingleAdminPhrase ? { confirmSingleAdmin: true } : {}),
    });
    setSaving(false);

    if (!result.ok) {
      setError(formatRefusal(result));
      return;
    }

    if (result.value.pendingApproval) {
      setPendingNoticeMemberId(editingMember.membershipId);
    }

    setEditingMember(null);
    setConfirmPhrase("");
    setError(null);
  };

  return (
    <div className="space-y-4">
      {pendingNoticeMemberId ? (
        <Notice
          tone="warning"
          title={t("members.pendingAssignmentBanner")}
          testId="access-member-pending-approval-banner"
        />
      ) : null}

      <Panel as="section" className="space-y-4">
        <SectionHeader
          title={t("members.heading")}
          description={t("members.summary")}
        />

        {members.length === 0 ? (
          <EmptyState
            icon={<Users />}
            title={t("members.emptyTitle")}
            body={t("members.emptyBody")}
          />
        ) : (
          <TableScroller label={t("members.tableLabel")}>
            <Table scroll={false} className="min-w-[46rem]">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t("members.columns.member")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("members.columns.status")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("members.columns.warehouseScope")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("members.columns.roles")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("members.columns.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((member) => (
                  <TableRow
                    key={member.membershipId}
                    data-testid={`access-member-row-${member.membershipId}`}
                  >
                    <TableCell wrap>
                      <span className="font-medium text-text">
                        {member.displayName}
                      </span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={MEMBER_STATUS_TONES[member.status]}
                        label={t(`members.status.${member.status}`)}
                      />
                    </TableCell>
                    <TableCell
                      wrap
                      data-testid={`access-member-scope-${member.membershipId}`}
                    >
                      <WarehouseScopeBadges member={member} />
                    </TableCell>
                    <TableCell wrap>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {member.roles.length === 0 ? (
                          <span className="text-xs text-muted">
                            {t("members.noRoles")}
                          </span>
                        ) : (
                          member.roles.map((role) => (
                            <StatusBadge
                              key={role.id}
                              tone={role.seeded ? "neutral" : "accent"}
                              label={role.name}
                            />
                          ))
                        )}
                        {(member.pendingRoleIds ?? []).map((roleId) => {
                          const pendingRole = roleById.get(roleId);
                          return (
                            <StatusBadge
                              key={`pending-${roleId}`}
                              tone="pending"
                              label={
                                pendingRole
                                  ? `${pendingRole.name} · ${t("members.pendingRoleBadge")}`
                                  : t("members.pendingRoleBadge")
                              }
                            />
                          );
                        })}
                      </div>
                    </TableCell>
                    <TableCell wrap>
                      {canManage ? (
                        <div className="space-y-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={Boolean(member.isSelf)}
                            onClick={() => openMemberSheet(member)}
                          >
                            {t("members.manageRoles")}
                          </Button>
                          {member.isSelf ? (
                            <p className="text-xs text-muted">
                              {t("members.selfAssignmentBlocked")}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroller>
        )}
      </Panel>

      {/* Back-aware Sheet for assigning member roles */}
      <Sheet
        open={editingMember !== null}
        onOpenChange={(next) => {
          if (!next && !saving) {
            setEditingMember(null);
            setConfirmPhrase("");
            setError(null);
          }
        }}
        backPending={saving}
        completionRef={sheetCompletion}
      >
        <SheetContent
          side="right"
          size="md"
          closeLabel={t("roles.close")}
          data-testid="access-member-roles-sheet"
        >
          <SheetHeader className="border-b border-border">
            <SheetTitle>
              {editingMember
                ? t("members.sheetTitle", { name: editingMember.displayName })
                : t("members.manageRoles")}
            </SheetTitle>
            <SheetDescription>{t("members.sheetDescription")}</SheetDescription>
          </SheetHeader>

          {editingMember ? (
            <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
              <div className="bg-surface-muted/40 space-y-1.5 rounded-lg border border-border p-3">
                <p className="text-xs font-medium text-muted">
                  {t("members.columns.warehouseScope")}
                </p>
                <WarehouseScopeBadges member={editingMember} />
              </div>

              <div className="space-y-2">
                {activeRoles.map((role) => {
                  const checked = selectedRoleIds.includes(role.id);
                  return (
                    <label
                      key={role.id}
                      className="flex min-h-touch cursor-pointer items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
                    >
                      <span className="flex items-center gap-3">
                        <CheckboxControl
                          checked={checked}
                          disabled={saving}
                          aria-label={role.name}
                          onChange={() => toggleRoleId(role.id)}
                        />
                        <span className="text-sm font-medium text-text">
                          {role.name}
                        </span>
                      </span>
                      <StatusBadge
                        tone={role.seeded ? "neutral" : "accent"}
                        label={t(
                          role.seeded
                            ? "roles.seededBadge"
                            : "roles.customBadge",
                        )}
                      />
                    </label>
                  );
                })}
              </div>

              {needsSingleAdminPhrase ? (
                <div className="space-y-3 rounded-lg border border-warning/40 bg-warning/5 p-3">
                  <p className="text-xs text-text">
                    {t("roles.singleAdminConfirmDescription")}
                  </p>
                  <FormField
                    id="member-single-admin-confirm"
                    label={t("roles.singleAdminConfirmInputLabel")}
                    hint={t("roles.singleAdminConfirmPrompt", {
                      phrase: requiredPhrase,
                    })}
                    required
                  >
                    {(field) => (
                      <Input
                        {...field}
                        value={confirmPhrase}
                        disabled={saving}
                        autoComplete="off"
                        onChange={(event) =>
                          setConfirmPhrase(event.target.value)
                        }
                      />
                    )}
                  </FormField>
                </div>
              ) : null}

              <ErrorNotice message={error} />

              <div className="mt-auto flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setEditingMember(null);
                    setConfirmPhrase("");
                    setError(null);
                  }}
                >
                  {t("roles.cancel")}
                </Button>
                <Button
                  type="button"
                  pending={saving}
                  pendingLabel={t("members.savingRoles")}
                  disabled={
                    saving ||
                    (needsSingleAdminPhrase &&
                      confirmPhrase.trim() !== requiredPhrase)
                  }
                  onClick={() => void handleSaveRoles()}
                  data-testid="access-member-save-roles"
                >
                  {t("members.saveRoles")}
                </Button>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function WarehouseScopeBadges({
  member,
}: {
  readonly member: AccessMemberSummary;
}) {
  const t = useTranslations("Access");
  if (member.scopeMode === "ORG_WIDE") {
    return <StatusBadge tone="accent" label={t("members.scopeOrgWide")} />;
  }
  if (member.warehouses.length === 0) {
    return <StatusBadge tone="muted" label={t("members.scopeNone")} />;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {member.warehouses.map((wh) => (
        <StatusBadge
          key={wh.id}
          tone="neutral"
          label={`${wh.code} · ${wh.name}`}
        />
      ))}
    </div>
  );
}
