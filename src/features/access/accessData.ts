import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";
import { workplacesOf } from "../../../convex/model/authorization/sensitiveAreas";

type Roles = typeof api.authorization.roles;
type Reach = typeof api.authorization.reach;
type Members = typeof api.authorization.members;
type Value<
  Ref extends Roles[keyof Roles] | Reach[keyof Reach] | Members[keyof Members],
> = Extract<FunctionReturnType<Ref>, { ok: true }>["value"];

export type Role = Value<Roles["listRoles"]>["roles"][number];
export type Member = Value<Members["membersPage"]>["page"][number];
/** Whose roles are opened, with what the page already knows of them. */
export interface OpenedPerson {
  readonly membershipId: string;
  readonly displayName: string;
  readonly row?: Member;
}
export type Approval = Value<
  Roles["listPendingApprovals"]
>["approvals"][number];
export type HistoryEntry = Value<Roles["listAccessHistory"]>["events"][number];
export type AreaHolders = Value<Reach["sensitiveHolders"]>["areas"][number];
export type Leaver = Value<Reach["leaversWithRoles"]>["leavers"][number];
/** As it arrives: not yet, refused, or the people. */
export type LeaversAnswer =
  FunctionReturnType<Reach["leaversWithRoles"]> | undefined;

/** Where somebody's roles count, which some areas ask for. */
export const memberWorkplaces = ({ scopeMode, warehouses }: Member) =>
  workplacesOf(scopeMode, warehouses.length > 0);

/** The value of a read the member may make, else undefined. */
export const valueOf = <Result>(
  outcome:
    | { readonly ok: true; readonly value: Result }
    | { readonly ok: false }
    | undefined,
): Result | undefined => (outcome?.ok ? outcome.value : undefined);
