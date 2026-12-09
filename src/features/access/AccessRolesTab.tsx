"use client";

import { Copy, Plus, Shield, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";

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

import { RoleGrid } from "./RoleGrid";
import type {
  AccessDataSource,
  AccessRefusal,
  AccessRoleSummary,
} from "./accessTypes";
import { addedSensitiveCodes, buildRegistryGridRows } from "./roleGridRegistry";

function sameCodeSet(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return false;
  for (const code of setA) {
    if (!setB.has(code)) return false;
  }
  return true;
}

export interface AccessRolesTabProps {
  readonly roles: readonly AccessRoleSummary[];
  readonly switchedOffKeys: readonly string[];
  readonly singleAdminOrg: boolean;
  readonly canManage: boolean;
  readonly dataSource: AccessDataSource;
  readonly formatRefusal: (refusal: AccessRefusal) => string;
  readonly onRegisterGuardTransition?: (
    requestTransition: (action: () => void) => void,
  ) => void;
}

export function AccessRolesTab({
  roles,
  switchedOffKeys,
  singleAdminOrg,
  canManage,
  dataSource,
  formatRefusal,
  onRegisterGuardTransition,
}: AccessRolesTabProps) {
  const t = useTranslations("Access");
  const gridRows = useMemo(
    () => buildRegistryGridRows((key) => t(key as never), switchedOffKeys),
    [switchedOffKeys, t],
  );

  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(
    () => roles[0]?.id ?? null,
  );
  const selectedRole = useMemo(
    () => roles.find((role) => role.id === selectedRoleId) ?? roles[0] ?? null,
    [roles, selectedRoleId],
  );

  // Draft codes keyed by roleId so switching roles after clean/discard starts fresh.
  const [draftState, setDraftState] = useState<{
    readonly roleId: string;
    readonly codes: readonly string[];
  } | null>(null);

  const currentCodes =
    selectedRole && draftState?.roleId === selectedRole.id
      ? draftState.codes
      : (selectedRole?.permissionCodes ?? []);

  const isRoleEditable =
    canManage &&
    selectedRole !== null &&
    !selectedRole.seeded &&
    selectedRole.status === "ACTIVE";

  const isDirty =
    isRoleEditable &&
    selectedRole !== null &&
    draftState?.roleId === selectedRole.id &&
    !sameCodeSet(selectedRole.permissionCodes, draftState.codes);

  const [savingCells, setSavingCells] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingBannerRoleIds, setPendingBannerRoleIds] = useState<
    readonly string[]
  >([]);

  // Single-admin typed confirmation state for sensitive role edits.
  const [singleAdminDialogOpen, setSingleAdminDialogOpen] = useState(false);
  const [singleAdminPhrase, setSingleAdminPhrase] = useState("");
  const singleAdminCompletion = useRef<DialogCompletionHandle>(null);

  // Create role dialog state.
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createPending, setCreatePending] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const createCompletion = useRef<DialogCompletionHandle>(null);

  // Duplicate role dialog state.
  const [duplicateSource, setDuplicateSource] =
    useState<AccessRoleSummary | null>(null);
  const [duplicateName, setDuplicateName] = useState("");
  const [duplicatePending, setDuplicatePending] = useState(false);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const duplicateCompletion = useRef<DialogCompletionHandle>(null);

  // Archive role dialog state.
  const [archiveTarget, setArchiveTarget] = useState<AccessRoleSummary | null>(
    null,
  );
  const [archivePending, setArchivePending] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const archiveCompletion = useRef<DialogCompletionHandle>(null);

  const draft = useNavigationDraft({
    dirty: isDirty,
    pending: savingCells,
    discard: () => {
      setDraftState(null);
      setSaveError(null);
    },
    discardDescription: t("roles.discardPrompt"),
  });

  // Expose the draft guard transition helper to parent tab switching.
  useEffect(() => {
    onRegisterGuardTransition?.(draft.requestTransition);
  }, [draft.requestTransition, onRegisterGuardTransition]);

  const selectRole = (roleId: string) => {
    if (roleId === selectedRole?.id) return;
    draft.requestTransition(() => {
      setDraftState(null);
      setSaveError(null);
      setSelectedRoleId(roleId);
    });
  };

  const executeSaveCells = async (confirmSingleAdmin: boolean) => {
    if (!selectedRole) return;
    setSavingCells(true);
    setSaveError(null);
    const result = await dataSource.updateRoleCells({
      roleId: selectedRole.id,
      permissionCodes: currentCodes,
      ...(confirmSingleAdmin ? { confirmSingleAdmin: true } : {}),
    });
    setSavingCells(false);

    if (!result.ok) {
      setSaveError(formatRefusal(result));
      return;
    }

    if (result.value.pendingApproval) {
      setPendingBannerRoleIds((prev) =>
        prev.includes(selectedRole.id) ? prev : [...prev, selectedRole.id],
      );
    }

    if (confirmSingleAdmin) {
      setSingleAdminDialogOpen(false);
      setSingleAdminPhrase("");
    }

    draft.settle(() => {
      setDraftState(null);
    });
  };

  const handleSaveCellsClick = () => {
    if (!selectedRole || !isDirty || savingCells) return;
    const sensitiveAdded = addedSensitiveCodes(
      selectedRole.permissionCodes,
      currentCodes,
    );
    if (sensitiveAdded.length > 0 && singleAdminOrg) {
      setSaveError(null);
      setSingleAdminPhrase("");
      setSingleAdminDialogOpen(true);
      return;
    }
    void executeSaveCells(false);
  };

  const handleCreateSubmit = async () => {
    const trimmed = createName.trim();
    if (!trimmed) {
      setCreateError(t("roles.nameRequired"));
      return;
    }
    setCreatePending(true);
    setCreateError(null);
    const result = await dataSource.createRole({
      name: trimmed,
      ...(createDescription.trim()
        ? { description: createDescription.trim() }
        : {}),
      permissionCodes: [],
    });
    setCreatePending(false);
    if (!result.ok) {
      setCreateError(formatRefusal(result));
      return;
    }
    setCreateOpen(false);
    setCreateName("");
    setCreateDescription("");
    setSelectedRoleId(result.value.roleId);
    setDraftState(null);
  };

  const handleDuplicateSubmit = async () => {
    if (!duplicateSource) return;
    const trimmed = duplicateName.trim();
    if (!trimmed) {
      setDuplicateError(t("roles.nameRequired"));
      return;
    }
    setDuplicatePending(true);
    setDuplicateError(null);
    const result = await dataSource.duplicateRole({
      sourceRoleId: duplicateSource.id,
      name: trimmed,
    });
    setDuplicatePending(false);
    if (!result.ok) {
      setDuplicateError(formatRefusal(result));
      return;
    }
    setDuplicateSource(null);
    setDuplicateName("");
    setSelectedRoleId(result.value.roleId);
    setDraftState(null);
  };

  const handleArchiveConfirm = async () => {
    if (!archiveTarget) return;
    setArchivePending(true);
    setArchiveError(null);
    const result = await dataSource.archiveRole({ roleId: archiveTarget.id });
    setArchivePending(false);
    if (!result.ok) {
      setArchiveError(formatRefusal(result));
      return;
    }
    const archivedId = archiveTarget.id;
    setArchiveTarget(null);
    if (selectedRole?.id === archivedId) {
      setDraftState(null);
    }
  };

  const requiredPhrase = t("roles.singleAdminConfirmPhrase");
  const showPendingBanner =
    selectedRole !== null &&
    !singleAdminOrg &&
    (pendingBannerRoleIds.includes(selectedRole.id) ||
      (selectedRole.pendingApprovalCodes?.length ?? 0) > 0);

  return (
    <div className="space-y-6">
      <Panel as="section" className="space-y-4">
        <SectionHeader
          title={t("roles.heading")}
          description={t("roles.summary")}
          actions={
            canManage ? (
              <Button
                type="button"
                onClick={() => {
                  setCreateName("");
                  setCreateDescription("");
                  setCreateError(null);
                  setCreateOpen(true);
                }}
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
                  const selected = selectedRole?.id === role.id;
                  return (
                    <TableRow
                      key={role.id}
                      data-testid={`access-role-row-${role.id}`}
                      data-selected={selected ? "true" : "false"}
                      className={selected ? "bg-surface-muted/60" : undefined}
                    >
                      <TableCell wrap>
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-text">
                              {role.name}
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
                            onClick={() => selectRole(role.id)}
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
                              onClick={() => {
                                setDuplicateSource(role);
                                setDuplicateName(`${role.name} (Copy)`);
                                setDuplicateError(null);
                              }}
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
                              variant="destructive"
                              onClick={() => {
                                setArchiveTarget(role);
                                setArchiveError(null);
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
              title={t("roles.unsavedNotice", { name: selectedRole.name })}
              testId="access-role-dirty-notice"
            />
          ) : null}

          <ErrorNotice message={saveError} />

          <RoleGrid
            rows={gridRows}
            selectedCodes={currentCodes}
            {...(selectedRole.pendingApprovalCodes
              ? { pendingApprovalCodes: selectedRole.pendingApprovalCodes }
              : {})}
            readOnly={!isRoleEditable}
            singleAdminMode={isRoleEditable && singleAdminOrg}
            title={selectedRole.name}
            {...(selectedRole.description
              ? { description: selectedRole.description }
              : {})}
            headerActions={
              isRoleEditable ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!isDirty || savingCells}
                    onClick={() => {
                      setDraftState(null);
                      setSaveError(null);
                    }}
                  >
                    {t("roles.discardChanges")}
                  </Button>
                  <Button
                    type="button"
                    disabled={!isDirty || savingCells}
                    pending={savingCells}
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
              setSaveError(null);
              setDraftState({ roleId: selectedRole.id, codes: nextCodes });
            }}
          />
        </div>
      ) : (
        <Notice tone="neutral" title={t("roles.selectPrompt")} />
      )}

      {/* Create role dialog */}
      <ConfirmDialog
        open={createOpen}
        onOpenChange={(next) => {
          setCreateOpen(next);
          if (!next) setCreateError(null);
        }}
        completionRef={createCompletion}
        title={t("roles.createTitle")}
        description={t("roles.createDescription")}
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t("roles.createConfirm")}
        pendingLabel={t("roles.creating")}
        pending={createPending}
        error={createError}
        onConfirm={() => void handleCreateSubmit()}
        testId="access-create-role-dialog"
      >
        <div className="space-y-4 py-2">
          <FormField
            id="create-role-name"
            label={t("roles.nameLabel")}
            required
          >
            {(field) => (
              <Input
                {...field}
                value={createName}
                placeholder={t("roles.namePlaceholder")}
                disabled={createPending}
                onChange={(event) => setCreateName(event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id="create-role-description"
            label={t("roles.descriptionLabel")}
          >
            {(field) => (
              <Input
                {...field}
                value={createDescription}
                placeholder={t("roles.descriptionPlaceholder")}
                disabled={createPending}
                onChange={(event) => setCreateDescription(event.target.value)}
              />
            )}
          </FormField>
        </div>
      </ConfirmDialog>

      {/* Duplicate role dialog */}
      <ConfirmDialog
        open={duplicateSource !== null}
        onOpenChange={(next) => {
          if (!next) {
            setDuplicateSource(null);
            setDuplicateError(null);
          }
        }}
        completionRef={duplicateCompletion}
        title={t("roles.duplicateTitle")}
        description={
          duplicateSource
            ? t("roles.duplicateDescription", { name: duplicateSource.name })
            : undefined
        }
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t("roles.duplicateConfirm")}
        pendingLabel={t("roles.duplicating")}
        pending={duplicatePending}
        error={duplicateError}
        onConfirm={() => void handleDuplicateSubmit()}
        testId="access-duplicate-role-dialog"
      >
        <div className="py-2">
          <FormField
            id="duplicate-role-name"
            label={t("roles.nameLabel")}
            required
          >
            {(field) => (
              <Input
                {...field}
                value={duplicateName}
                disabled={duplicatePending}
                onChange={(event) => setDuplicateName(event.target.value)}
              />
            )}
          </FormField>
        </div>
      </ConfirmDialog>

      {/* Archive role confirmation dialog (shows affected member count, E2.1) */}
      <ConfirmDialog
        open={archiveTarget !== null}
        onOpenChange={(next) => {
          if (!next) {
            setArchiveTarget(null);
            setArchiveError(null);
          }
        }}
        completionRef={archiveCompletion}
        tone="destructive"
        title={t("roles.archiveTitle")}
        description={
          archiveTarget
            ? t("roles.archiveDescription", {
                name: archiveTarget.name,
                count: archiveTarget.memberCount,
              })
            : undefined
        }
        cancelLabel={t("roles.cancel")}
        closeLabel={t("roles.close")}
        confirmLabel={t("roles.archiveConfirm")}
        pendingLabel={t("roles.archivePending")}
        pending={archivePending}
        error={archiveError}
        onConfirm={() => void handleArchiveConfirm()}
        testId="access-archive-role-dialog"
      />

      {/* Single-admin typed confirmation for sensitive grants (Q4) */}
      <ConfirmDialog
        open={singleAdminDialogOpen}
        onOpenChange={(next) => {
          setSingleAdminDialogOpen(next);
          if (!next) {
            setSingleAdminPhrase("");
            setSaveError(null);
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
        pending={savingCells}
        confirmDisabled={singleAdminPhrase.trim() !== requiredPhrase}
        error={saveError}
        onConfirm={() => void executeSaveCells(true)}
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
                disabled={savingCells}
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
