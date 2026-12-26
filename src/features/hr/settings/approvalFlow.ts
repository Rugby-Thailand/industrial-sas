import {
  FLOW_CHOICES,
  type FlowChoice,
} from "../../../../convex/model/hr/flowChoice";
import {
  MONEY_KINDS,
  type HrFlowKind,
} from "../../../../convex/model/hr/requests";

export type FlowNode =
  | { readonly type: "SUPERVISOR" | "DEPARTMENT_MANAGER" | "HR" }
  | { readonly type: "LEVEL"; readonly levelId: string }
  | { readonly type: "POSITION"; readonly positionId: string }
  | { readonly type: "USERS"; readonly userIds: readonly string[] };

/** Saved steps for one kind, for one department or for everybody ("*"). */
export interface FlowRow {
  readonly departmentKey: string;
  readonly nodes: readonly FlowNode[];
  readonly active: boolean;
  readonly version: number;
}

export const ALL_DEPARTMENTS = "*";

/** Leave and money always wait for somebody. */
export const needsApproval = (kind: HrFlowKind) =>
  kind === "LEAVE" || MONEY_KINDS.has(kind);

/** Without saved steps the team lead decides. */
export const nodesOf = (choice: FlowChoice): readonly FlowNode[] =>
  FLOW_CHOICES[choice].map((type) => ({ type }));

/**
 * What one row shows: the steps this department set for itself, or null
 * where it follows everybody, and the steps everybody else has.
 */
export function savedSteps(rows: readonly FlowRow[], departmentKey: string) {
  const row = rows.find((item) => item.departmentKey === departmentKey);
  const shared = rows.find((item) => item.departmentKey === ALL_DEPARTMENTS);
  const general = shared?.active ? shared.nodes : nodesOf("LEAD");
  return {
    row,
    own: row?.active
      ? row.nodes
      : departmentKey === ALL_DEPARTMENTS
        ? general
        : null,
    general,
  };
}

/** One step as the value of a select: its type and who it names. */
export const stepValue = (node: FlowNode): string =>
  node.type === "LEVEL"
    ? `LEVEL:${node.levelId}`
    : node.type === "POSITION"
      ? `POSITION:${node.positionId}`
      : node.type;

export function stepFrom(value: string): FlowNode {
  const [type, id = ""] = value.split(":");
  switch (type) {
    case "LEVEL":
      return { type, levelId: id };
    case "POSITION":
      return { type, positionId: id };
    case "USERS":
      return { type, userIds: [] };
    case "DEPARTMENT_MANAGER":
    case "HR":
      return { type };
    default:
      return { type: "SUPERVISOR" };
  }
}
