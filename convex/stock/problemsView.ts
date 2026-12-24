/** Reported problems as the lists and pages show them. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { personReader } from "./historyEntries";

type Problem = Doc<"stockProblems">;
/** A building with more open problems than this shows the newest ones. */
const MAX_OPEN = 100;

export async function problemViews(
  ctx: TenantFunctionContext,
  problems: readonly Problem[],
) {
  const db = ctx.tenantDb;
  const person = personReader(ctx);
  return Promise.all(
    problems.map(async (problem) => {
      const [by, pallet, place, settledBy] = await Promise.all([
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
        problem.settledByUserId ? person(problem.settledByUserId) : null,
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
        ...(problem.settledAt !== undefined && settledBy
          ? {
              settled: {
                at: problem.settledAt,
                by: settledBy,
                ...(problem.settledNote ? { note: problem.settledNote } : {}),
              },
            }
          : {}),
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
  const rows = await ctx.tenantDb
    .byIndex<Problem>("stockProblems", "by_orgId_buildingId_status", [
      { field: "buildingId", value: buildingId },
      { field: "status", value: "OPEN" },
    ])
    .take(MAX_OPEN, "desc");
  return problemViews(ctx, rows.filter(about));
}
