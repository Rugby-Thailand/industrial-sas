/**
 * Who did a change: somebody with a login, or a customer who answered in LINE
 * (`asking.ts`). Registers no functions.
 */
import type { Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { peopleReader, type Person } from "./people";

/** A change that a customer makes. `tenant.actor` is not who did it then. */
export interface ByCustomer {
  readonly byCustomer?: true;
}
/** What a record keeps of it: one of the two. */
export interface ByWhom extends ByCustomer {
  readonly byUserId?: Id<"users">;
}

export const byWhom = (ctx: TenantFunctionContext & ByCustomer): ByWhom =>
  ctx.byCustomer ? { byCustomer: true } : { byUserId: ctx.tenant.actor._id };

/** The name to show. A customer's own one says that it came from LINE. */
export function whoReader(ctx: TenantFunctionContext) {
  const person = peopleReader(ctx);
  return async (
    { byUserId }: ByWhom,
    customer: string | undefined,
  ): Promise<Person> =>
    byUserId
      ? person(byUserId)
      : { id: "", name: [customer, "(LINE)"].filter(Boolean).join(" ") };
}
