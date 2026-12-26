"use client";

import type { FunctionReturnType } from "convex/server";
import { Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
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

import {
  CODE,
  SENSITIVE_PERMISSION_CODES,
} from "../../../convex/model/authorization/featureRegistry";
import { roleLabel } from "./roleLabel";
import { useAccessWrite } from "./useAccessWrite";

type Member = Extract<
  FunctionReturnType<typeof api.authorization.roles.listMembers>,
  { ok: true }
>["value"]["members"][number];
type Role = Extract<
  FunctionReturnType<typeof api.authorization.roles.listRoles>,
  { ok: true }
>["value"]["roles"][number];

const PAYROLL_CODES: ReadonlySet<string> = new Set(
  Object.values(CODE.hrPayroll),
);

const MEMBER_STATUS_TONES: Readonly<Record<Member["status"], BadgeTone>> = {
  ACTIVE: "success",
  SUSPENDED: "warning",
  REVOKED: "danger",
};

export function AccessMembersTab({
  members,
  roles,
  singleAdminOrg,
  canManage,
}: {
  readonly members: readonly Member[];
  readonly roles: readonly Role[];
  readonly singleAdminOrg: boolean;
  readonly canManage: boolean;
}) {
  const t = useTranslations("Access");
  const activeRoles = roles.filter((role) => role.status === "ACTIVE");
  const roleById = useMemo(
    () => new Map<string, Role>(roles.map((role) => [role._id, role])),
    [roles],
  );

  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [selectedRoleIds, setSelectedRoleIds] = useState<readonly string[]>([]);
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [pendingNotice, setPendingNotice] = useState(false);
  const assign = useAccessWrite(
    api.authorization.roles.assignMemberRoles,
    "member-roles",
  );
  const sheetCompletion = useRef<SheetCompletionHandle>(null);

  const openMemberSheet = (member: Member) => {
    setEditingMember(member);
    setSelectedRoleIds(member.roleIds);
    setConfirmPhrase("");
    assign.setError("");
  };
  const closeMemberSheet = () => {
    setEditingMember(null);
    setConfirmPhrase("");
  };

  const toggleRoleId = (roleId: string) => {
    setSelectedRoleIds((prev) =>
      prev.includes(roleId)
        ? prev.filter((id) => id !== roleId)
        : [...prev, roleId],
    );
  };

  const held = new Set<string>(editingMember?.roleIds);
  const addsSensitiveGrant = selectedRoleIds.some(
    (roleId) =>
      !held.has(roleId) &&
      (roleById
        .get(roleId)
        ?.permissionCodes.some((code) =>
          SENSITIVE_PERMISSION_CODES.has(code),
        ) ??
        false),
  );

  // Payroll covers every workplace, so it refuses a member who has only some.
  const payrollNeedsEveryWorkplace =
    editingMember !== null &&
    editingMember.scopeMode !== "ORG_WIDE" &&
    selectedRoleIds.some((roleId) =>
      roleById
        .get(roleId)
        ?.permissionCodes.some((code) => PAYROLL_CODES.has(code)),
    );

  const needsSingleAdminPhrase =
    editingMember !== null && singleAdminOrg && addsSensitiveGrant;
  const requiredPhrase = t("roles.singleAdminConfirmPhrase");

  const handleSaveRoles = () => {
    if (!editingMember || assign.busy) return;
    void assign.send(
      {
        membershipId: editingMember.membershipId,
        roleIds: [...selectedRoleIds],
        ...(needsSingleAdminPhrase ? { confirmSingleAdmin: true } : {}),
      },
      (value) => {
        if (value.status === "PENDING_APPROVAL") setPendingNotice(true);
        assign.complete(() =>
          sheetCompletion.current?.complete(closeMemberSheet),
        );
      },
    );
  };

  return (
    <div className="space-y-4">
      {pendingNotice ? (
        <Notice
          tone="warning"
          title={t("members.pendingAssignmentBanner")}
          testId="access-member-pending-approval-banner"
        />
      ) : null}

      <Panel as="section" className="space-y-4">
        <SectionHeader
          title={t("members.heading")}
          helpText={t("members.summary")}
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
                        {member.roleIds.length === 0 ? (
                          <span className="text-xs text-muted">
                            {t("members.noRoles")}
                          </span>
                        ) : (
                          member.roleIds.map((roleId) => {
                            const role = roleById.get(roleId);
                            return (
                              role && (
                                <StatusBadge
                                  key={roleId}
                                  tone={role.seeded ? "neutral" : "accent"}
                                  label={roleLabel(role, t)}
                                />
                              )
                            );
                          })
                        )}
                        {member.pendingRoleIds.map((roleId) => {
                          const pendingRole = roleById.get(roleId);
                          return (
                            <StatusBadge
                              key={`pending-${roleId}`}
                              tone="pending"
                              label={
                                pendingRole
                                  ? `${roleLabel(pendingRole, t)} · ${t("members.pendingRoleBadge")}`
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
                            disabled={member.isSelf}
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
          if (!next && !assign.busy) closeMemberSheet();
        }}
        backPending={assign.busy}
        completionRef={sheetCompletion}
      >
        <SheetContent
          side="right"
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
              <div className="space-y-1.5 rounded-lg border border-border bg-raised/40 p-3">
                <p className="text-xs font-medium text-muted">
                  {t("members.columns.warehouseScope")}
                </p>
                <WarehouseScopeBadges member={editingMember} />
              </div>

              <div className="space-y-2">
                {activeRoles.map((role) => {
                  const checked = selectedRoleIds.includes(role._id);
                  return (
                    <label
                      key={role._id}
                      className="flex min-h-touch cursor-pointer items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
                    >
                      <span className="flex items-center gap-3">
                        <CheckboxControl
                          checked={checked}
                          disabled={assign.busy}
                          aria-label={roleLabel(role, t)}
                          onChange={() => toggleRoleId(role._id)}
                        />
                        <span className="text-sm font-medium text-text">
                          {roleLabel(role, t)}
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

              {payrollNeedsEveryWorkplace ? (
                <Notice
                  tone="warning"
                  title={t("members.payrollScope")}
                  testId="access-member-payroll-scope"
                />
              ) : null}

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
                        disabled={assign.busy}
                        autoComplete="off"
                        onChange={(event) =>
                          setConfirmPhrase(event.target.value)
                        }
                      />
                    )}
                  </FormField>
                </div>
              ) : null}

              <ErrorNotice message={assign.error || null} />

              <div className="mt-auto flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  disabled={assign.busy}
                  onClick={closeMemberSheet}
                >
                  {t("roles.cancel")}
                </Button>
                <Button
                  type="button"
                  pending={assign.busy}
                  pendingLabel={t("members.savingRoles")}
                  disabled={
                    assign.busy ||
                    (needsSingleAdminPhrase &&
                      confirmPhrase.trim() !== requiredPhrase)
                  }
                  onClick={handleSaveRoles}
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

function WarehouseScopeBadges({ member }: { readonly member: Member }) {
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
          key={wh.warehouseId}
          tone="neutral"
          label={`${wh.code} · ${wh.name}`}
        />
      ))}
    </div>
  );
}
