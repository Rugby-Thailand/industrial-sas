/** Who did something, and what the reader of an answer may see. */
import type { Id } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";

export interface Person {
  readonly id: string;
  readonly name: string;
}
/** Names of people, each looked up once. "" for somebody without a name. */
export function peopleReader(ctx: TenantFunctionContext) {
  const known = new Map<string, Promise<Person>>();
  return (id: Id<"users">) => {
    const person =
      known.get(id) ??
      ctx.members.displayName(id).then((name) => ({ id, name: name ?? "" }));
    known.set(id, person);
    return person;
  };
}

type Code = Parameters<typeof grantedPermissionsAmong>[1][number];
export const mayRead = async (ctx: TenantFunctionContext, code: Code) =>
  (await grantedPermissionsAmong(ctx, [code])).length > 0;
export const maySeeCosts = (ctx: TenantFunctionContext) =>
  mayRead(ctx, CODE.stock.seeCosts);
