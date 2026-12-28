/**
 * The driver's own phone, after the code at the door. THE ONLY FUNCTIONS OF THE
 * STOCK THAT STRANGERS CAN CALL.
 *
 * - They read through a database that refuses every write. `say` writes one
 *   thing, the note on its own code; `driverCodes.yes` makes something of it.
 * - Whatever is wrong with a code, the answer is the same.
 * - The answers hold no id, no name of our people and no reason. Each has an
 *   exact validator, and a test compares the whole of it.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  mutation as publicMutation,
  query as publicQuery,
  type QueryCtx,
} from "../_generated/server";
import { usedInWindow } from "../lib/actionQuota";
import { sha256Hex } from "../lib/idempotency";
import { mintRequestId } from "../lib/requestId";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  createMutationTenantStorage,
  createQueryTenantStorage,
} from "../lib/tenantStorage";
import { DRIVER_LIMITS, isDriverCode } from "../model/stock/driver";
import type { DriverCode, OpenCode } from "./driverEnding";
import { driverRows, lookAtCode } from "./driverReading";
import { readOnce } from "./readOnce";
import { buildingOf, dayOf } from "./shared";

interface Opened extends OpenCode {
  readonly ctx: TenantFunctionContext;
}

/**
 * What the code opens. One that cannot be a code costs no read at all, and one
 * that never was costs a hash and one read of an index. Nobody counts those:
 * Convex tells a function nothing of where a call comes from, and to keep a
 * count of all strangers together would let one of them shut out every driver.
 */
async function opened(
  db: QueryCtx["db"],
  code: string,
  /** Asked before the truck and the building are looked up, which costs more. */
  goesOn: (
    row: DriverCode,
    ctx: TenantFunctionContext,
  ) => Promise<boolean> = async () => true,
): Promise<Opened | null> {
  if (!isDriverCode(code)) return null;
  const codeHash = await sha256Hex(code);
  const route = await db
    .query("stockDriverRoutes")
    .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
    .unique();
  if (!route) return null;
  const organization = await db.get("organizations", route.ownerOrganizationId);
  if (organization?.status !== "ACTIVE") return null;
  const requestId = crypto.randomUUID();
  // Nobody is signed in: there is no person, no right and no way to write. What
  // asks for one of them fails here, and never guesses.
  const ctx = {
    requestId,
    tenant: { requestId, organization },
    // Many pallets of a list stand together, on one plan and for few jobs.
    tenantDb: readOnce(
      createTenantDocumentAccess(
        { orgId: organization._id, requestId },
        createQueryTenantStorage({ db }, requestId),
      ),
      "stockPackJobs",
    ),
  } as unknown as TenantFunctionContext;
  const row = await ctx.tenantDb.get<DriverCode>(
    "stockDriverCodes",
    route.codeId,
  );
  const warehouse =
    row &&
    (await ctx.tenantDb.get<Doc<"warehouses">>("warehouses", row.warehouseId));
  if (warehouse?.status !== "ACTIVE" || !(await goesOn(row!, ctx))) return null;
  const open = await lookAtCode(ctx, row);
  return open && { ...open, ctx };
}

const sign = v.object({
  name: v.string(),
  colour: v.union(v.number(), v.null()),
  company: v.union(v.object({ code: v.string(), name: v.string() }), v.null()),
});

/** What the page shows. Null: there is no such code, whatever the reason. */
export const look = publicQuery({
  args: { code: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      /** Goes up when somebody changes the note, on this phone or another. */
      rev: v.number(),
      /** The note: numbers of pallets. Null: nothing was said yet. */
      said: v.union(v.array(v.string()), v.null()),
      customers: v.array(
        v.object({
          customer: sign,
          pallets: v.array(
            v.object({
              number: v.string(),
              /** Where it stands, of those that can be ticked. Else "". */
              place: v.string(),
              state: v.union(
                v.literal("free"),
                v.literal("on"),
                v.literal("scan"),
                v.literal("stays"),
              ),
            }),
          ),
          /**
           * So many of the free ones go with this truck. When there are more,
           * the phone does not know which: the driver says it.
           */
          goes: v.number(),
        }),
      ),
      /** Not all of them are listed. */
      more: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const open = await opened(ctx.db, args.code);
    if (!open) return null;
    const { rows, more } = await driverRows(open.ctx, open);
    const { rev, note } = open.code;
    return {
      rev,
      said: note?.numbers ?? null,
      customers: rows
        .filter(({ pallets }) => pallets.length > 0)
        .map(({ customer: { name, colour, company }, pallets, goes }) => ({
          customer: {
            name,
            colour,
            company: company && { code: company.code, name: company.name },
          },
          pallets: pallets.map(({ number, place, state }) => ({
            number,
            place: state === "free" ? place : "",
            state,
          })),
          goes,
        })),
      more,
    };
  },
});

const not = (why: "OVER" | "CHANGED" | "NOT_THESE" | "TOO_OFTEN") => ({
  said: false as const,
  why,
});

/**
 * "I took 5": writes these pallets on the code, in place of what it said
 * before. None takes it back. Nothing of the stock changes.
 */
export const say = publicMutation({
  args: {
    code: v.string(),
    /** The numbers on their stickers. */
    pallets: v.array(v.string()),
    /** Of the note the page showed: another phone may have changed it. */
    rev: v.number(),
  },
  returns: v.union(
    v.object({ said: v.literal(true), rev: v.number() }),
    v.object({
      said: v.literal(false),
      why: v.union(
        /** The code is over, or never was one. */
        v.literal("OVER"),
        v.literal("CHANGED"),
        /** One of them cannot be taken, or is not in the list. */
        v.literal("NOT_THESE"),
        v.literal("TOO_OFTEN"),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const { pallets, number: longest } = DRIVER_LIMITS;
    if (
      args.pallets.length > pallets ||
      args.pallets.some(({ length }) => length > longest)
    )
      return not("NOT_THESE");
    const wanted = new Set(args.pallets);
    const now = Date.now();
    // Whatever is asked counts, before anything is read for it.
    let wrote: ReturnType<typeof usedInWindow> = null;
    let why: "OVER" | "TOO_OFTEN" = "OVER";
    const open = await opened(ctx.db, args.code, async (row, reading) => {
      wrote = usedInWindow(row.wrote, DRIVER_LIMITS.say, now);
      // A code that nothing ended yet can be over all the same.
      if (
        !wrote &&
        row.day === dayOf(reading) &&
        (await buildingOf(reading, row))?.status === "ACTIVE"
      )
        why = "TOO_OFTEN";
      return wrote !== null;
    });
    if (!open || !wrote) return not(why);
    const { code } = open;
    /** The one row that this page writes. */
    const write = (fields: {
      readonly rev?: number;
      readonly saidAt?: number;
      readonly note?: DriverCode["note"] | undefined;
    }) => {
      const requestId = mintRequestId();
      return createTenantDocumentAccess(
        { orgId: code.orgId, requestId },
        createMutationTenantStorage(ctx, requestId),
      ).patch("stockDriverCodes", code._id, { ...fields, wrote: wrote! });
    };
    const before = new Set(code.note?.numbers);
    // The answer to the try before this one was lost on its way.
    if (
      args.rev >= 0 &&
      code.rev === args.rev + 1 &&
      before.size === wanted.size &&
      [...wanted].every((number) => before.has(number))
    ) {
      await write({});
      return { said: true as const, rev: code.rev };
    }
    if (code.rev !== args.rev) {
      await write({});
      return not("CHANGED");
    }
    const { rows } = wanted.size
      ? await driverRows(open.ctx, open, wanted)
      : { rows: [] };
    const taken = rows.flatMap((row) =>
      row.pallets.filter(
        ({ number, state }) => state === "free" && wanted.has(number),
      ),
    );
    if (taken.length !== wanted.size) {
      await write({});
      return not("NOT_THESE");
    }
    const rev = code.rev + 1;
    await write({
      rev,
      saidAt: now,
      note: taken.length
        ? {
            palletIds: taken.map(({ id }) => id),
            numbers: taken.map(({ number }) => number),
          }
        : undefined,
    });
    return { said: true as const, rev };
  },
});
