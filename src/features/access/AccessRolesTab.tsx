"use client";

import { useQuery } from "@/lib/convex/react";
import type { FunctionReturnType } from "convex/server";
import { Copy, Plus, Shield, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { api } from "../../../convex/_generated/api";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";

import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readDenialReason } from "@/lib/authorization/refusalMessage";
import { RoleGrid } from "./RoleGrid";
import { sensitiveCodesAmong } from "../../../convex/model/authorization/featureRegistry";
import { roleLabel } from "./roleLabel";
import { useAccessWrite } from "./useAccessWrite";

type Role = Extract<
  FunctionReturnType<typeof api.authorization.roles.listRoles>,
  { ok: true }
>["value"]["roles"][number];

/** The one role-name dialog: a new empty role, or a copy of `source`. */
type NameDialog =
  | { readonly mode: "create" }
  | { readonly mode: "duplicate"; readonly source: Role };

function sameCodeSet(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  return setA.size === new Set(b).size && b.every((code) => setA.has(code));
}

export function AccessRolesTab({
  roles,
  staffLineEnabled,
  singleAdminOrg,
  canManage,
  onRegisterGuardTransition,
}: {
  readonly staffLineEnabled: boolean;
  readonly roles: readonly Role[];
  readonly singleAdminOrg: boolean;
  readonly canManage: boolean;
  readonly onRegisterGuardTransition?: (
    requestTransition: (action: () => void) => void,
  ) => void;
}) {
  const t = useTranslations("Access");

  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(
    () => roles[0]?._id ?? null,
  );
  const selectedRole =
    roles.find((role) => role._id === selectedRoleId) ?? roles[0] ?? null;

  // Draft codes keyed by roleId so switching roles after clean/discard starts fresh.
  const [draftState, setDraftState] = useState<{
    readonly roleId: string;
    readonly codes: readonly string[];
  } | null>(null);

  const currentCodes =
    selectedRole && draftState?.roleId === selectedRole._id
      ? draftState.codes
      : (selectedRole?.permissionCodes ?? []);

  const isRoleEditable =
    canManage &&
    selectedRole !== null &&
    !selectedRole.seeded &&
    selectedRole.status === "ACTIVE";

  const isDirty =
    isRoleEditable &&
    draftState?.roleId === selectedRole._id &&
    !sameCodeSet(selectedRole.permissionCodes, draftState.codes);

  const [pendingBannerRoleIds, setPendingBannerRoleIds] = useState<
    readonly string[]
  >([]);
  const save = useAccessWrite(
    api.authorization.roles.updateRoleCells,
    "role-cells",
  );

  const formatRefusal = useRefusalFormatter();
  const chatLevels = useQuery(
    api.authorization.roles.getRoleChatLevels,
    staffLineEnabled && selectedRole ? { roleId: selectedRole._id } : "skip",
  );
  const chat = useAccessWrite(
    api.authorization.roles.updateRoleChatLevels,
    "role-chat",
  );

  // Single-admin typed confirmation state for sensitive role edits.
  const [singleAdminDialogOpen, setSingleAdminDialogOpen] = useState(false);
  const [singleAdminPhrase, setSingleAdminPhrase] = useState("");
  const singleAdminCompletion = useRef<DialogCompletionHandle>(null);

  // Kept while closing so the dialog keeps its copy through the exit.
  const [nameDialog, setNameDialog] = useState<NameDialog>({ mode: "create" });
  const [nameOpen, setNameOpen] = useState(false);
  const [roleName, setRoleName] = useState("");
  const [roleDescription, setRoleDescription] = useState("");
  const create = useAccessWrite(api.authorization.roles.createRole, "create");
  const duplicate = useAccessWrite(
    api.authorization.roles.duplicateRole,
    "duplicate",
  );
  const nameWrite = nameDialog.mode === "duplicate" ? duplicate : create;
  const nameCompletion = useRef<DialogCompletionHandle>(null);

  const [archiveTarget, setArchiveTarget] = useState<Role | null>(null);
  const archive = useAccessWrite(
    api.authorization.roles.archiveRole,
    "archive",
  );
  const archiveCompletion = useRef<DialogCompletionHandle>(null);

  const draft = useNavigationDraft({
    dirty: isDirty,
    pending: save.busy || chat.busy,
    discard: () => {
      setDraftState(null);
      save.setError("");
    },
    discardDescription: t("roles.discardPrompt"),
  });

  // Expose the draft guard transition helper to parent tab switching.
  useEffect(() => {
    onRegisterGuardTransition?.(draft.requestTransition);
  }, [draft.requestTransition, onRegisterGuardTransition]);

  const selectRole = (roleId: string) => {
    if (roleId === selectedRole?._id) return;
    draft.requestTransition(() => {
      setDraftState(null);
      save.setError("");
      chat.setError("");
      setSelectedRoleId(roleId);
    });
  };

  const executeSaveCells = (confirmSingleAdmin: boolean) => {
    if (!selectedRole || save.busy) return;
    const roleId = selectedRole._id;
    void save.send(
      {
        roleId,
        permissionCodes: [...currentCodes],
        ...(confirmSingleAdmin ? { confirmSingleAdmin: true } : {}),
      },
      (value) => {
        if (value.status === "PENDING_APPROVAL")
          setPendingBannerRoleIds((prev) =>
            prev.includes(roleId) ? prev : [...prev, roleId],
          );
        draft.settle(() => setDraftState(null));
        if (confirmSingleAdmin)
          save.complete(() =>
            singleAdminCompletion.current?.complete(() =>
              setSingleAdminDialogOpen(false),
            ),
          );
      },
    );
  };

  const handleSaveCellsClick = () => {
    if (!selectedRole || !isDirty || save.busy) return;
    const sensitiveAdded = sensitiveCodesAmong(currentCodes).filter(
      (code) => !selectedRole.permissionCodes.includes(code),
    );
    if (sensitiveAdded.length > 0 && singleAdminOrg) {
      save.setError("");
      setSingleAdminPhrase("");
      setSingleAdminDialogOpen(true);
      return;
    }
    executeSaveCells(false);
  };

  const openNameDialog = (next: NameDialog) => {
    setRoleName(
      next.mode === "duplicate" ? `${roleLabel(next.source, t)} (Copy)` : "",
    );
    setRoleDescription("");
    (next.mode === "duplicate" ? duplicate : create).setError("");
    setNameDialog(next);
    setNameOpen(true);
  };

  const handleNameSubmit = () => {
    if (!nameOpen || nameWrite.busy) return;
    const name = roleName.trim();
    if (!name) {
      nameWrite.setError(t("roles.nameRequired"));
      return;
    }
    const done = (value: { readonly roleId?: string }) => {
      setSelectedRoleId(value.roleId ?? null);
      setDraftState(null);
      nameWrite.complete(() =>
        nameCompletion.current?.complete(() => setNameOpen(false)),
      );
    };
    if (nameDialog.mode === "duplicate")
      void duplicate.send({ sourceRoleId: nameDialog.source._id, name }, done);
    else {
      const description = roleDescription.trim();
      void create.send(
        {
          name,
          ...(description ? { description } : {}),
          permissionCodes: [],
        },
        done,
      );
    }
  };

  const handleArchiveConfirm = () => {
    if (!archiveTarget || archive.busy) return;
    const archivedId = archiveTarget._id;
    void archive.send({ roleId: archivedId }, () => {
      if (selectedRole?._id === archivedId) setDraftState(null);
      archive.complete(() =>
        archiveCompletion.current?.complete(() => setArchiveTarget(null)),
      );
    });
  };

  const requiredPhrase = t("roles.singleAdminConfirmPhrase");
  const showPendingBanner =
    selectedRole !== null &&
    !singleAdminOrg &&
    (pendingBannerRoleIds.includes(selectedRole._id) ||
      selectedRole.pendingAddedCodes.length > 0);

  return (
    <div className="space-y-6">
      <Panel as="section" className="space-y-4">
        <SectionHeader
          title={t("roles.heading")}
          helpText={t("roles.summary")}
          actions={
            canManage ? (
              <Button
                type="button"
                disabled={chat.busy}
                onClick={() => openNameDialog({ mode: "create" })}
                data-testid="access-create-role"
              >
                <Plus aria-hidden="true" className="size-4" />
                {t("roles.createButton")}
              </Button>
            ) : null
          }
        />

        {roles.length === 0 ? (
          <EmptyState
            icon={<Shield />}
            title={t("roles.emptyTitle")}
            body={t("roles.emptyBody")}
          />
        ) : (
          <TableScroller label={t("roles.tableLabel")}>
            <Table scroll={false} className="min-w-[40rem]">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t("roles.columns.role")}</TableHead>
                  <TableHead scope="col">{t("roles.columns.type")}</TableHead>
                  <TableHead scope="col" numeric>
                    {t("roles.columns.members")}
                  </TableHead>
                  <TableHead scope="col" numeric>
                    {t("roles.columns.permissions")}
                  </TableHead>
                  <TableHead scope="col">
                    {t("roles.columns.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {roles.map((role) => {
                  const selected = selectedRole?._id === role._id;
                  return (
                    <TableRow
                      key={role._id}
                      data-testid={`access-role-row-${role._id}`}
                      data-selected={selected ? "true" : "false"}
                      className={selected ? "bg-raised/60" : undefined}
                    >
                      <TableCell wrap>
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-text">
                              {roleLabel(role, t)}
                            </span>
                            {role.status === "ARCHIVED" ? (
                              <StatusBadge
                                tone="muted"
                                label={t("roles.archivedBadge")}
                              />
                            ) : null}
                          </div>
                          {role.description ? (
                            <p className="text-xs text-muted">
                              {role.description}
                            </p>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={role.seeded ? "neutral" : "accent"}
                          label={t(
                            role.seeded
                              ? "roles.seededBadge"
                              : "roles.customBadge",
                          )}
                        />
                      </TableCell>
                      <TableCell numeric>
                        {t("roles.memberCount", { count: role.memberCount })}
                      </TableCell>
                      <TableCell numeric>
                        {t("roles.permissionCount", {
                          count: role.permissionCodes.length,
                        })}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant={selected ? "default" : "outline"}
                            onClick={() => selectRole(role._id)}
                          >
                            {canManage &&
                            !role.seeded &&
                            role.status === "ACTIVE"
                              ? t("roles.editButton")
                              : t("roles.viewButton")}
                          </Button>
                          {canManage ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={chat.busy}
                              onClick={() =>
                                openNameDialog({
                                  mode: "duplicate",
                                  source: role,
                                })
                              }
                            >
                              <Copy aria-hidden="true" className="size-3.5" />
                              {t("roles.duplicateButton")}
                            </Button>
                          ) : null}
                          {canManage &&
                          !role.seeded &&
                          role.status === "ACTIVE" ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={chat.busy}
                              variant="destructive"
                              onClick={() => {
                                archive.setError("");
                                setArchiveTarget(role);
                              }}
                            >
                              <Trash2 aria-hidden="true" className="size-3.5" />
                              {t("roles.archiveButton")}
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableScroller>
        )}
      </Panel>

      {selectedRole ? (
        <div className="space-y-4">
          {showPendingBanner ? (
            <Notice
              tone="warning"
              title={t("roles.pendingBannerTitle")}
              body={t("roles.pendingBannerBody")}
              testId="access-role-pending-approval-banner"
            />
          ) : null}

          {isDirty ? (
            <Notice
              tone="accent"
              title={t("roles.unsavedNotice", {
                name: roleLabel(selectedRole, t),
              })}
              testId="access-role-dirty-notice"
            />
          ) : null}

          <ErrorNotice message={save.error || chat.error || null} />
          {staffLineEnabled && chatLevels?.ok === false ? (
            <ErrorNotice
              message={formatRefusal({
                reason: readDenialReason(chatLevels.denial),
                requestId: chatLevels.requestId,
              })}
            />
          ) : null}

          <RoleGrid
            staffLineEnabled={staffLineEnabled && chatLevels?.ok !== false}
            pending={chat.busy || (staffLineEnabled && save.busy)}
            chatDisabled={isDirty}
            {...(chatLevels?.ok ? { chatLevels: chatLevels.value } : {})}
            onChatChange={(topic, level) => {
              if (!isRoleEditable || isDirty || chat.busy || save.busy) return;
              void chat.send({ roleId: selectedRole._id, topic, level }, () =>
                chat.setError(""),
              );
            }}
            selectedCodes={currentCodes}
            pendingApprovalCodes={selectedRole.pendingAddedCodes}
            readOnly={!isRoleEditable}
            singleAdminMode={isRoleEditable && singleAdminOrg}
            title={roleLabel(selectedRole, t)}
            {...(selectedRole.description
              ? { description: selectedRole.description }
              : {})}
            headerActions={
              isRoleEditable ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!isDirty || save.busy}
                    onClick={() => {
                      setDraftState(null);
                      save.setError("");
                    }}
                  >
                    {t("roles.discardChanges")}
                  </Button>
                  <Button
                    type="button"
                    disabled={!isDirty || save.busy}
                    pending={save.busy}
                    pendingLabel={t("roles.savingChanges")}
                    onClick={handleSaveCellsClick}
                    data-testid="access-save-role-cells"
                  >
                    {t("roles.saveChanges")}
                  </Button>
                </div>
              ) : null
            }
            onChange={(nextCodes) => {
              save.setError("");
              setDraftState({ roleId: selectedRole._id, codes: nextCodes });
            }}
          />
        </div>
      ) : (
        <Notice tone="neutral" title={t("roles.selectPrompt")} />
      )}

      {/* One role-name dialog for create and duplicate */}
      <ConfirmDialog
        open={nameOpen}
        onOpenChange={setNameOpen}
        completionRef={nameCompletion}
        title={t(`roles.${nameDialog.mode}Title`)}
        description={
          nameDialog.mode === "duplicate"
            ? t("roles.duplicateDescription", {
                name: roleLabel(nameDialog.source, t),
              })
            : t("roles.createDescription")
        }
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t(`roles.${nameDialog.mode}Confirm`)}
        pendingLabel={t(
          nameDialog.mode === "duplicate"
            ? "roles.duplicating"
            : "roles.creating",
        )}
        pending={nameWrite.busy}
        error={nameWrite.error || null}
        onConfirm={handleNameSubmit}
        testId={`access-${nameDialog.mode}-role-dialog`}
      >
        <div className="space-y-4 py-2">
          <FormField id="role-name" label={t("roles.nameLabel")} required>
            {(field) => (
              <Input
                {...field}
                value={roleName}
                placeholder={t("roles.namePlaceholder")}
                disabled={nameWrite.busy}
                onChange={(event) => setRoleName(event.target.value)}
              />
            )}
          </FormField>
          {nameDialog.mode === "create" ? (
            <FormField
              id="role-description"
              label={t("roles.descriptionLabel")}
            >
              {(field) => (
                <Input
                  {...field}
                  value={roleDescription}
                  placeholder={t("roles.descriptionPlaceholder")}
                  disabled={nameWrite.busy}
                  onChange={(event) => setRoleDescription(event.target.value)}
                />
              )}
            </FormField>
          ) : null}
        </div>
      </ConfirmDialog>

      {/* Archive role confirmation dialog (shows affected member count, E2.1) */}
      <ConfirmDialog
        open={archiveTarget !== null}
        onOpenChange={(next) => {
          if (!next) setArchiveTarget(null);
        }}
        completionRef={archiveCompletion}
        tone="destructive"
        title={t("roles.archiveTitle")}
        description={
          archiveTarget
            ? t("roles.archiveDescription", {
                name: roleLabel(archiveTarget, t),
                count: archiveTarget.memberCount,
              })
            : undefined
        }
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t("roles.archiveConfirm")}
        pendingLabel={t("roles.archivePending")}
        pending={archive.busy}
        error={archive.error || null}
        onConfirm={handleArchiveConfirm}
        testId="access-archive-role-dialog"
      />

      {/* Single-admin typed confirmation for sensitive grants (Q4) */}
      <ConfirmDialog
        open={singleAdminDialogOpen}
        onOpenChange={(next) => {
          setSingleAdminDialogOpen(next);
          if (!next) {
            setSingleAdminPhrase("");
            save.setError("");
          }
        }}
        completionRef={singleAdminCompletion}
        tone="destructive"
        title={t("roles.singleAdminConfirmTitle")}
        description={t("roles.singleAdminConfirmDescription")}
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t("roles.singleAdminConfirmAction")}
        pendingLabel={t("roles.savingChanges")}
        pending={save.busy}
        confirmDisabled={singleAdminPhrase.trim() !== requiredPhrase}
        error={save.error || null}
        onConfirm={() => executeSaveCells(true)}
        testId="access-single-admin-confirm-dialog"
      >
        <div className="space-y-3 py-2">
          <p className="text-sm text-muted">
            {t("roles.singleAdminConfirmPrompt", { phrase: requiredPhrase })}
          </p>
          <FormField
            id="single-admin-confirm-input"
            label={t("roles.singleAdminConfirmInputLabel")}
            required
          >
            {(field) => (
              <Input
                {...field}
                value={singleAdminPhrase}
                disabled={save.busy}
                autoComplete="off"
                onChange={(event) => setSingleAdminPhrase(event.target.value)}
              />
            )}
          </FormField>
        </div>
      </ConfirmDialog>
    </div>
  );
}
