import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";

type Roles = typeof api.authorization.roles;
type Reach = typeof api.authorization.reach;
type Value<Ref extends Roles[keyof Roles] | Reach[keyof Reach]> = Extract<
  FunctionReturnType<Ref>,
  { ok: true }
>["value"];

export type Role = Value<Roles["listRoles"]>["roles"][number];
export type Member = Value<Roles["listMembers"]>["members"][number];
export type Approval = Value<
  Roles["listPendingApprovals"]
>["approvals"][number];
export type HistoryEntry = Value<Roles["listAccessHistory"]>["events"][number];
export type AreaHolders = Value<Reach["sensitiveHolders"]>["areas"][number];
export type Leaver = Value<Reach["leaversWithRoles"]>["leavers"][number];

/** The value of a read the member may make, else undefined. */
export const valueOf = <Result>(
  outcome:
    | { readonly ok: true; readonly value: Result }
    | { readonly ok: false }
    | undefined,
): Result | undefined => (outcome?.ok ? outcome.value : undefined);
