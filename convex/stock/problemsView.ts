/** Reported problems as the lists and pages show them. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { peopleReader } from "./people";

type Problem = Doc<"stockProblems">;
/** The map marks as many (`board.marks`). */
const MAX_OPEN = 500;

export async function problemViews(
  ctx: TenantFunctionContext,
  problems: readonly Problem[],
) {
  const db = ctx.tenantDb;
  const person = peopleReader(ctx);
  return Promise.all(
    problems.map(async (problem) => {
      const [by, pallet, place] = await Promise.all([
        person(problem.createdByUserId),
        problem.palletId
          ? db.get<Doc<"finishedGoodsPallets">>(
              "finishedGoodsPallets",
              problem.palletId,
            )
          : null,
        problem.locationId
          ? db.get<Doc<"locations">>("locations", problem.locationId)
          : null,
      ]);
      return {
        id: problem._id,
        number: problem.number,
        reason: problem.reason,
        at: problem.createdAt,
        by,
        ...(problem.text === undefined ? {} : { text: problem.text }),
        ...(pallet ? { pallet: { id: pallet._id, code: pallet.code } } : {}),
        ...(place ? { place: { id: place._id, code: place.code } } : {}),
      };
    }),
  );
}

/** What is still open about one pallet or one place. */
export async function openProblems(
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
  about: (problem: Problem) => boolean,
) {
  const { rows } = await ctx.tenantDb
    .byIndex<Problem>("stockProblems", "by_orgId_buildingId_status", [
      { field: "buildingId", value: buildingId },
      { field: "status", value: "OPEN" },
    ])
    .upTo(MAX_OPEN);
  return problemViews(ctx, rows.filter(about).reverse());
}
