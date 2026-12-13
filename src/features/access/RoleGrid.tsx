"use client";

import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { SelectControl } from "@/components/ui/SelectControl";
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

import {
  FEATURE_CELLS,
  FEATURE_KEYS,
  FEATURE_REGISTRY,
  STANDARD_ACTIONS,
  type FeatureCell,
  type FeatureKey,
  type FeatureScope,
} from "../../../convex/model/authorization/featureRegistry";
import {
  CHAT_LEVELS,
  CHAT_TOPICS,
  type ChatLevel,
  type ChatTopic,
} from "../../../convex/model/chat/topics";

const COLUMNS = [...STANDARD_ACTIONS, "extra"] as const;
type Column = (typeof COLUMNS)[number];

interface GridRow {
  readonly id: string;
  readonly featureKey: FeatureKey;
  readonly scope: FeatureScope;
  /** Set on the follow-up row of a feature's second and later extra action. */
  readonly extra?: FeatureCell;
  readonly cells: Partial<Record<Column, FeatureCell>>;
}

const isStandard = (action: string) =>
  (STANDARD_ACTIONS as readonly string[]).includes(action);

/**
 * One row per registry feature. Its first extra action fills the Extra
 * column; each further extra gets a follow-up row of its own.
 */
const GRID_ROWS: readonly GridRow[] = FEATURE_KEYS.flatMap((featureKey) => {
  const cells = FEATURE_CELLS.filter((cell) => cell.featureKey === featureKey);
  const [extra, ...more] = cells.filter((cell) => !isStandard(cell.action));
  const standard = cells.filter((cell) => isStandard(cell.action));
  const { scope } = FEATURE_REGISTRY[featureKey];
  return [
    {
      id: featureKey,
      featureKey,
      scope,
      cells: {
        ...Object.fromEntries(standard.map((cell) => [cell.action, cell])),
        ...(extra === undefined ? {} : { extra }),
      },
    },
    ...more.map((cell) => ({
      id: `${featureKey}.${cell.action}`,
      featureKey,
      scope,
      extra: cell,
      cells: { extra: cell },
    })),
  ];
});

/** A Read stays ticked while any ticked cell needs it (Q7). */
const readLocked = (selected: ReadonlySet<string>, readCode: string) =>
  FEATURE_CELLS.some(
    (cell) => cell.readCode === readCode && selected.has(cell.code),
  );

export interface RoleGridProps {
  readonly staffLineEnabled?: boolean;
  readonly pending?: boolean;
  readonly chatDisabled?: boolean;
  readonly chatLevels?: readonly {
    topic: ChatTopic;
    level: ChatLevel;
    max: ChatLevel;
  }[];
  readonly onChatChange?: (topic: ChatTopic, level: ChatLevel) => void;
  readonly selectedCodes: readonly string[];
  readonly onChange?: (nextCodes: readonly string[]) => void;
  readonly pendingApprovalCodes?: readonly string[];
  readonly readOnly?: boolean;
  readonly singleAdminMode?: boolean;
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  readonly headerActions?: ReactNode;
}

/** The role grid, built from the feature registry. */
export function RoleGrid({
  staffLineEnabled = false,
  pending: writing = false,
  chatDisabled = false,
  chatLevels,
  onChatChange,
  selectedCodes,
  onChange,
  pendingApprovalCodes = [],
  readOnly = false,
  singleAdminMode = false,
  title,
  description,
  headerActions,
}: RoleGridProps) {
  const t = useTranslations("Access");
  const gridId = useId();
  const [blockedRowId, setBlockedRowId] = useState<string | null>(null);
  const selected = new Set(selectedCodes);
  const pending = new Set(pendingApprovalCodes);

  function toggle(row: GridRow, cell: FeatureCell) {
    if (readOnly || writing) return;
    const next = new Set(selected);
    if (!next.has(cell.code)) {
      next.add(cell.code);
      if (cell.readCode !== undefined) next.add(cell.readCode);
    } else if (cell.action === "read" && readLocked(selected, cell.code)) {
      setBlockedRowId(row.id);
      return;
    } else {
      next.delete(cell.code);
    }
    setBlockedRowId(null);
    onChange?.([...next]);
  }

  const rowLabel = (row: GridRow) => {
    const feature = t(`features.${row.featureKey}`);
    return row.extra === undefined
      ? feature
      : `${feature} · ${t(`actions.${row.extra.action}`)}`;
  };
  const note = (row: GridRow, kind: "delete" | "alsoGates") => {
    const key = `notes.${row.featureKey}.${kind}`;
    return row.extra === undefined && t.has(key) ? t(key) : null;
  };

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

      {staffLineEnabled && chatLevels === undefined ? (
        <p role="status" className="text-sm text-muted">
          {t("common.loading")}
        </p>
      ) : staffLineEnabled && !readOnly ? (
        <p className="text-sm text-muted">
          {t(chatDisabled ? "grid.chat.saveWebFirst" : "grid.chat.hint")}
        </p>
      ) : null}
      <TableScroller label={t("grid.regionLabel")} testId="role-grid-scroller">
        <Table
          scroll={false}
          className={staffLineEnabled ? "min-w-[60rem]" : "min-w-[48rem]"}
        >
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="w-[34%]">
                {t("grid.columns.feature")}
              </TableHead>
              {COLUMNS.map((column) => (
                <TableHead key={column} scope="col">
                  {t(`grid.columns.${column}`)}
                </TableHead>
              ))}
              {staffLineEnabled ? (
                <TableHead scope="col">{t("grid.columns.chat")}</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {GRID_ROWS.map((row) => {
              if (!staffLineEnabled && row.featureKey === "staffLine")
                return null;
              const label = rowLabel(row);
              const chat = chatLevels?.find(
                ({ topic }) => CHAT_TOPICS[topic].row === row.id,
              );
              const read = row.cells.read;
              const locked =
                read !== undefined && readLocked(selected, read.code);
              const alsoGates = note(row, "alsoGates");
              const deleteNote = note(row, "delete");
              return (
                <TableRow key={row.id} data-testid={`role-grid-row-${row.id}`}>
                  <TableCell wrap className="align-top">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-text">{label}</span>
                        <StatusBadge
                          tone={row.scope === "ORG" ? "accent" : "neutral"}
                          label={t(`grid.scope.${row.scope}`)}
                        />
                      </div>
                      {alsoGates ? (
                        <p className="text-xs leading-4 text-muted">
                          {t("grid.alsoGatesPrefix", { details: alsoGates })}
                        </p>
                      ) : null}
                      {blockedRowId === row.id && locked ? (
                        <Notice
                          layout="inline"
                          tone="warning"
                          role="status"
                          title={t("grid.readRequiredRowHint", {
                            feature: label,
                          })}
                          testId={`role-grid-read-locked-hint-${row.id}`}
                        />
                      ) : null}
                    </div>
                  </TableCell>
                  {COLUMNS.map((column) => {
                    const cell = row.cells[column];
                    const actionLabel =
                      column === "extra" && cell !== undefined
                        ? t(`actions.${cell.action}`)
                        : t(`grid.columns.${column}`);
                    return (
                      <TableCell key={column} wrap className="align-top">
                        {cell === undefined ? (
                          column === "delete" ? (
                            <StatusBadge
                              tone="muted"
                              label={t("grid.deleteMode.none")}
                            />
                          ) : (
                            <span className="text-sm text-muted">
                              <span aria-hidden="true">—</span>
                              <span className="sr-only">
                                {t("grid.notApplicable")}
                              </span>
                            </span>
                          )
                        ) : (
                          <GridCell
                            cell={cell}
                            checked={selected.has(cell.code)}
                            locked={column === "read" && locked}
                            pending={pending.has(cell.code)}
                            readOnly={readOnly || writing}
                            hintId={`${gridId}-read-hint-${row.id}`}
                            showLabel={column === "extra"}
                            actionLabel={actionLabel}
                            feature={label}
                            onToggle={() => toggle(row, cell)}
                          />
                        )}
                        {column === "delete" && deleteNote ? (
                          <p className="mt-1.5 text-xs leading-4 text-muted">
                            {deleteNote}
                          </p>
                        ) : null}
                      </TableCell>
                    );
                  })}
                  {staffLineEnabled ? (
                    <TableCell className="align-top">
                      {chatLevels === undefined ? (
                        "—"
                      ) : !chat ? (
                        <span className="text-sm text-muted">
                          {t("grid.chat.none")}
                        </span>
                      ) : readOnly || chat.max === "off" ? (
                        t(`grid.chat.${chat.level}`)
                      ) : (
                        <SelectControl
                          size="compact"
                          label={t("grid.cellAriaLabel", {
                            action: t("grid.columns.chat"),
                            feature: label,
                          })}
                          value={chat.level}
                          pending={writing}
                          disabled={chatDisabled}
                          placeholder={t("grid.columns.chat")}
                          emptyLabel={t("grid.chat.none")}
                          options={CHAT_LEVELS.slice(
                            0,
                            CHAT_LEVELS.indexOf(chat.max) + 1,
                          ).map((value) => ({
                            value,
                            label: t(`grid.chat.${value}`),
                          }))}
                          onValueChange={(value) => {
                            const level = CHAT_LEVELS.find(
                              (item) => item === value,
                            );
                            if (level) onChatChange?.(chat.topic, level);
                          }}
                        />
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableScroller>
    </Panel>
  );
}

/** One ticked-or-not cell: Read lock, Delete mode, extra label, pending. */
function GridCell({
  cell,
  checked,
  locked,
  pending,
  readOnly,
  hintId,
  showLabel,
  actionLabel,
  feature,
  onToggle,
}: {
  readonly cell: FeatureCell;
  readonly checked: boolean;
  readonly locked: boolean;
  readonly pending: boolean;
  readonly readOnly: boolean;
  readonly hintId: string;
  readonly showLabel: boolean;
  readonly actionLabel: string;
  readonly feature: string;
  readonly onToggle: () => void;
}) {
  const t = useTranslations("Access");
  const ariaKey = locked
    ? "grid.cellLockedAriaLabel"
    : pending
      ? "grid.cellPendingAriaLabel"
      : "grid.cellAriaLabel";
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-text has-disabled:cursor-not-allowed has-disabled:text-disabled">
          <CheckboxControl
            checked={checked}
            disabled={readOnly}
            aria-disabled={!readOnly && locked ? true : undefined}
            aria-describedby={locked ? hintId : undefined}
            aria-label={t(ariaKey, { action: actionLabel, feature })}
            onChange={onToggle}
          />
          {showLabel ? <span>{actionLabel}</span> : null}
        </label>
        {locked ? (
          <Lock aria-hidden="true" className="size-3.5 text-muted" />
        ) : null}
        {cell.deleteMode === undefined ? null : (
          <StatusBadge
            tone={cell.deleteMode === "permanent" ? "danger" : "accent"}
            label={t(`grid.deleteMode.${cell.deleteMode}`)}
          />
        )}
      </div>
      {locked ? (
        <p id={hintId} className="text-xs leading-4 text-muted">
          {t("grid.readRequiredHint")}
        </p>
      ) : null}
      {pending ? (
        <StatusBadge tone="pending" label={t("grid.pendingApprovalBadge")} />
      ) : null}
    </div>
  );
}
