export type RoleGridScope = "ORG" | "WAREHOUSE";

export type DeleteMode = "permanent" | "archive" | "none";

export type RoleGridStandardAction = "read" | "create" | "update" | "delete";

export type RoleGridAction = RoleGridStandardAction | "extra";

export interface RoleGridCell {
  readonly code: string;
  /**
   * Whether selecting this cell requires the row's `read` cell.
   * Defaults to `true` for write cells (`create`, `update`, `delete`, `extra`)
   * and `false` for `read`.
   */
  readonly requiresRead?: boolean;
}

export interface RoleGridExtraCell extends RoleGridCell {
  readonly label: string;
}

export interface RoleGridCells {
  readonly read?: RoleGridCell;
  readonly create?: RoleGridCell;
  readonly update?: RoleGridCell;
  readonly delete?: RoleGridCell;
  readonly extra?: RoleGridExtraCell;
}

export interface RoleGridRow {
  readonly featureKey: string;
  readonly label: string;
  readonly scope: RoleGridScope;
  readonly switchOff?: boolean;
  readonly deleteMode: DeleteMode;
  readonly deleteNote?: string;
  readonly alsoGatesNote?: string;
  readonly cells: RoleGridCells;
}

export type ToggleBlockedReason = "READ_REQUIRED";

export interface ToggleRoleCellResult {
  readonly codes: readonly string[];
  readonly blockedReason?: ToggleBlockedReason;
}

const WRITE_ACTIONS = ["create", "update", "delete", "extra"] as const;

export function toCodeSet(
  codes: ReadonlySet<string> | readonly string[] | undefined,
): ReadonlySet<string> {
  if (!codes) return new Set();
  return codes instanceof Set ? codes : new Set(codes);
}

function toUniqueCodeList(
  codes: ReadonlySet<string> | readonly string[],
): string[] {
  return [...new Set(codes)];
}

/**
 * Returns the interactive cell for a given row and action column.
 * Rows with `deleteMode === "none"` never expose a selectable Delete cell.
 */
export function getRowActionCell(
  row: RoleGridRow,
  action: RoleGridAction,
): RoleGridCell | undefined {
  if (action === "delete" && row.deleteMode === "none") {
    return undefined;
  }
  return row.cells[action];
}

/**
 * Registry-driven `requiresRead` rule (E1.4 / Q7): write cells require Read by
 * default unless explicitly opted out with `requiresRead: false`.
 */
export function cellRequiresRead(
  action: RoleGridAction,
  cell: RoleGridCell,
): boolean {
  return action !== "read" && cell.requiresRead !== false;
}

/**
 * True when any selected write cell on `row` requires that row's `read` grant.
 */
export function isReadLocked(
  selectedCodes: ReadonlySet<string> | readonly string[],
  row: RoleGridRow,
): boolean {
  if (!row.cells.read) return false;
  const selected = toCodeSet(selectedCodes);
  return WRITE_ACTIONS.some((action) => {
    const cell = getRowActionCell(row, action);
    return (
      cell !== undefined &&
      cellRequiresRead(action, cell) &&
      selected.has(cell.code)
    );
  });
}

/**
 * Pure state transition for toggling a single cell in the Role Grid:
 * - Ticking Create, Update, Delete, or a `requiresRead` Extra cell auto-ticks Read.
 * - Clearing Read while any `requiresRead` write cell is ticked is blocked with
 *   `blockedReason: "READ_REQUIRED"`.
 * - Write cells stand alone: Update never implies Delete or Create.
 */
export function toggleRoleCell(
  selectedCodes: ReadonlySet<string> | readonly string[],
  row: RoleGridRow,
  action: RoleGridAction,
): ToggleRoleCellResult {
  const current = toUniqueCodeList(selectedCodes);
  const selected = new Set(current);
  const cell = getRowActionCell(row, action);

  if (!cell) {
    return { codes: current };
  }

  if (selected.has(cell.code)) {
    if (action === "read" && isReadLocked(selected, row)) {
      return { codes: current, blockedReason: "READ_REQUIRED" };
    }
    return {
      codes: current.filter((code) => code !== cell.code),
    };
  }

  const next = [...current, cell.code];
  if (
    cellRequiresRead(action, cell) &&
    row.cells.read !== undefined &&
    !selected.has(row.cells.read.code)
  ) {
    next.push(row.cells.read.code);
  }

  return { codes: next };
}
