"use client";

import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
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
  getRowActionCell,
  isReadLocked,
  toCodeSet,
  toggleRoleCell,
  type DeleteMode,
  type RoleGridAction,
  type RoleGridRow,
} from "./roleGridModel";

export interface RoleGridProps {
  readonly rows: readonly RoleGridRow[];
  readonly selectedCodes: ReadonlySet<string> | readonly string[];
  readonly onChange?: (nextCodes: readonly string[]) => void;
  readonly pendingApprovalCodes?: ReadonlySet<string> | readonly string[];
  readonly readOnly?: boolean;
  readonly singleAdminMode?: boolean;
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  readonly headerActions?: ReactNode;
  readonly onBlockedRead?: (row: RoleGridRow) => void;
}

const DELETE_MODE_TONES: Readonly<Record<DeleteMode, BadgeTone>> = {
  permanent: "danger",
  archive: "accent",
  none: "muted",
};

export function RoleGrid({
  rows,
  selectedCodes,
  onChange,
  pendingApprovalCodes,
  readOnly = false,
  singleAdminMode = false,
  title,
  description,
  headerActions,
  onBlockedRead,
}: RoleGridProps) {
  const t = useTranslations("Access");
  const gridId = useId();
  const [blockedReadFeatureKey, setBlockedReadFeatureKey] = useState<
    string | null
  >(null);

  const selectedSet = toCodeSet(selectedCodes);
  const pendingSet = toCodeSet(pendingApprovalCodes);

  function handleToggle(row: RoleGridRow, action: RoleGridAction) {
    if (readOnly) return;
    const result = toggleRoleCell(selectedCodes, row, action);
    if (result.blockedReason === "READ_REQUIRED") {
      setBlockedReadFeatureKey(row.featureKey);
      onBlockedRead?.(row);
      return;
    }
    setBlockedReadFeatureKey(null);
    onChange?.(result.codes);
  }

  function cellAriaLabel(
    row: RoleGridRow,
    actionLabel: string,
    options: { readonly locked?: boolean; readonly pending?: boolean } = {},
  ): string {
    if (options.locked) {
      return t("grid.cellLockedAriaLabel", {
        action: actionLabel,
        feature: row.label,
      });
    }
    if (options.pending) {
      return t("grid.cellPendingAriaLabel", {
        action: actionLabel,
        feature: row.label,
      });
    }
    return t("grid.cellAriaLabel", {
      action: actionLabel,
      feature: row.label,
    });
  }

  return (
    <Panel as="section" className="space-y-4">
      {title === undefined ? null : (
        <SectionHeader
          title={title}
          description={description}
          actions={headerActions}
        />
      )}

      {readOnly ? (
        <Notice
          tone="neutral"
          title={t("grid.readOnlyNotice")}
          testId="role-grid-readonly-notice"
        />
      ) : null}

      {!readOnly && singleAdminMode ? (
        <Notice
          tone="warning"
          title={t("grid.singleAdminWarning")}
          testId="role-grid-single-admin-warning"
        />
      ) : null}

      <TableScroller label={t("grid.regionLabel")} testId="role-grid-scroller">
        <Table scroll={false} className="min-w-[48rem]">
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="w-[34%]">
                {t("grid.columns.feature")}
              </TableHead>
              <TableHead scope="col">{t("grid.columns.read")}</TableHead>
              <TableHead scope="col">{t("grid.columns.create")}</TableHead>
              <TableHead scope="col">{t("grid.columns.update")}</TableHead>
              <TableHead scope="col">{t("grid.columns.delete")}</TableHead>
              <TableHead scope="col">{t("grid.columns.extra")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const readLocked = isReadLocked(selectedSet, row);
              const showBlockedHint =
                blockedReadFeatureKey === row.featureKey && readLocked;
              const readHintId = `${gridId}-read-hint-${row.featureKey}`;

              const readCell = getRowActionCell(row, "read");
              const createCell = getRowActionCell(row, "create");
              const updateCell = getRowActionCell(row, "update");
              const deleteCell = getRowActionCell(row, "delete");
              const extraCell = row.cells.extra;

              return (
                <TableRow
                  key={row.featureKey}
                  data-testid={`role-grid-row-${row.featureKey}`}
                >
                  <TableCell wrap className="align-top">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-text">
                          {row.label}
                        </span>
                        <StatusBadge
                          tone={row.scope === "ORG" ? "accent" : "neutral"}
                          label={t(`grid.scope.${row.scope}`)}
                        />
                        {row.switchOff ? (
                          <StatusBadge
                            tone="muted"
                            label={t("grid.switchOffBadge")}
                          />
                        ) : null}
                      </div>

                      {row.switchOff ? (
                        <p className="text-xs leading-4 text-muted">
                          {t("grid.switchOffHint")}
                        </p>
                      ) : null}

                      {row.alsoGatesNote ? (
                        <p className="text-xs leading-4 text-muted">
                          {t("grid.alsoGatesPrefix", {
                            details: row.alsoGatesNote,
                          })}
                        </p>
                      ) : null}

                      {showBlockedHint ? (
                        <Notice
                          layout="inline"
                          tone="warning"
                          role="status"
                          title={t("grid.readRequiredRowHint", {
                            feature: row.label,
                          })}
                          testId={`role-grid-read-locked-hint-${row.featureKey}`}
                        />
                      ) : null}
                    </div>
                  </TableCell>

                  <TableCell wrap className="align-top">
                    {readCell ? (
                      <div className="space-y-1.5">
                        <div className="inline-flex items-center gap-1.5">
                          <CheckboxControl
                            checked={selectedSet.has(readCell.code)}
                            disabled={readOnly}
                            aria-disabled={
                              !readOnly && readLocked ? true : undefined
                            }
                            aria-describedby={
                              readLocked ? readHintId : undefined
                            }
                            aria-label={cellAriaLabel(
                              row,
                              t("grid.columns.read"),
                              {
                                locked: readLocked,
                                pending: pendingSet.has(readCell.code),
                              },
                            )}
                            onChange={() => handleToggle(row, "read")}
                          />
                          {readLocked ? (
                            <Lock
                              aria-hidden="true"
                              className="size-3.5 text-muted"
                            />
                          ) : null}
                        </div>
                        {readLocked ? (
                          <p
                            id={readHintId}
                            className="text-xs leading-4 text-muted"
                          >
                            {t("grid.readRequiredHint")}
                          </p>
                        ) : null}
                        {pendingSet.has(readCell.code) ? (
                          <StatusBadge
                            tone="pending"
                            label={t("grid.pendingApprovalBadge")}
                          />
                        ) : null}
                      </div>
                    ) : (
                      <NotApplicableCell label={t("grid.notApplicable")} />
                    )}
                  </TableCell>

                  <TableCell wrap className="align-top">
                    {createCell ? (
                      <div className="space-y-1.5">
                        <CheckboxControl
                          checked={selectedSet.has(createCell.code)}
                          disabled={readOnly}
                          aria-label={cellAriaLabel(
                            row,
                            t("grid.columns.create"),
                            { pending: pendingSet.has(createCell.code) },
                          )}
                          onChange={() => handleToggle(row, "create")}
                        />
                        {pendingSet.has(createCell.code) ? (
                          <StatusBadge
                            tone="pending"
                            label={t("grid.pendingApprovalBadge")}
                          />
                        ) : null}
                      </div>
                    ) : (
                      <NotApplicableCell label={t("grid.notApplicable")} />
                    )}
                  </TableCell>

                  <TableCell wrap className="align-top">
                    {updateCell ? (
                      <div className="space-y-1.5">
                        <CheckboxControl
                          checked={selectedSet.has(updateCell.code)}
                          disabled={readOnly}
                          aria-label={cellAriaLabel(
                            row,
                            t("grid.columns.update"),
                            { pending: pendingSet.has(updateCell.code) },
                          )}
                          onChange={() => handleToggle(row, "update")}
                        />
                        {pendingSet.has(updateCell.code) ? (
                          <StatusBadge
                            tone="pending"
                            label={t("grid.pendingApprovalBadge")}
                          />
                        ) : null}
                      </div>
                    ) : (
                      <NotApplicableCell label={t("grid.notApplicable")} />
                    )}
                  </TableCell>

                  <TableCell wrap className="align-top">
                    <div className="space-y-1.5">
                      {row.deleteMode !== "none" && deleteCell ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <CheckboxControl
                            checked={selectedSet.has(deleteCell.code)}
                            disabled={readOnly}
                            aria-label={cellAriaLabel(
                              row,
                              t("grid.columns.delete"),
                              { pending: pendingSet.has(deleteCell.code) },
                            )}
                            onChange={() => handleToggle(row, "delete")}
                          />
                          <StatusBadge
                            tone={DELETE_MODE_TONES[row.deleteMode]}
                            label={t(`grid.deleteMode.${row.deleteMode}`)}
                          />
                        </div>
                      ) : (
                        <StatusBadge
                          tone={DELETE_MODE_TONES.none}
                          label={t("grid.deleteMode.none")}
                        />
                      )}
                      {row.deleteNote ? (
                        <p className="text-xs leading-4 text-muted">
                          {row.deleteNote}
                        </p>
                      ) : null}
                      {deleteCell && pendingSet.has(deleteCell.code) ? (
                        <StatusBadge
                          tone="pending"
                          label={t("grid.pendingApprovalBadge")}
                        />
                      ) : null}
                    </div>
                  </TableCell>

                  <TableCell wrap className="align-top">
                    {extraCell ? (
                      <div className="space-y-1.5">
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-text has-disabled:cursor-not-allowed has-disabled:text-disabled">
                          <CheckboxControl
                            checked={selectedSet.has(extraCell.code)}
                            disabled={readOnly}
                            aria-label={cellAriaLabel(row, extraCell.label, {
                              pending: pendingSet.has(extraCell.code),
                            })}
                            onChange={() => handleToggle(row, "extra")}
                          />
                          <span>{extraCell.label}</span>
                        </label>
                        {pendingSet.has(extraCell.code) ? (
                          <StatusBadge
                            tone="pending"
                            label={t("grid.pendingApprovalBadge")}
                          />
                        ) : null}
                      </div>
                    ) : (
                      <NotApplicableCell label={t("grid.notApplicable")} />
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableScroller>
    </Panel>
  );
}

function NotApplicableCell({ label }: { readonly label: string }) {
  return (
    <span className="text-sm text-muted">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
