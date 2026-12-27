/**
 * What people do with trucks that are at the customer, for the test that does
 * everything in any order: they say what arrived, take that back, and goods
 * come back weeks later and leave again.
 */
import type { Doc } from "../../convex/_generated/dataModel";
import {
  arrivedOf,
  backOf,
  missingOf,
} from "../../convex/model/stock/arrivals";
import { roundPieces } from "../../convex/model/stock/shipping";
import * as arrivals from "../../convex/stock/arrivals";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as loads from "../../convex/stock/loads";
import * as returns from "../../convex/stock/returns";
import type { chance } from "./chance";

type Pallet = Doc<"finishedGoodsPallets">;
type Dispatch = Doc<"stockDispatches">;
type Sent = Dispatch["pallets"][number];
type Parts = NonNullable<Pallet["jobs"]>;

interface State {
  readonly finishedGoodsPallets: readonly Pallet[];
  readonly finishedGoodsPlacements: readonly Doc<"finishedGoodsPlacements">[];
  readonly stockPalletLines: readonly Doc<"stockPalletLines">[];
  readonly stockDispatches: readonly Dispatch[];
  readonly stockShipments: readonly Doc<"stockShipments">[];
  readonly stockHistory: readonly Doc<"stockHistory">[];
}

/** Written out here, so that a mistake in the app is not made twice. */
export const arrivedJobs = (
  { stockPalletLines }: Pick<State, "stockPalletLines">,
  { palletId, pieces, jobs, short }: Sent,
): Parts => {
  const first = stockPalletLines.find((line) => line.palletId === palletId);
  const sent =
    jobs ?? (first ? [{ jobId: first.jobId, pieces }] : ([] as Parts));
  return sent.map((part) => ({
    jobId: part.jobId,
    pieces: roundPieces(
      part.pieces -
        (short?.jobs?.find(({ jobId }) => jobId === part.jobId)?.pieces ?? 0),
    ),
  }));
};
export const missingJobs = ({ short }: Sent): Parts =>
  short && !short.back ? (short.jobs ?? []) : [];

/** Sendings that do not agree with themselves or with their pallets. */
export function arrivalMistakes(state: State): string[] {
  const wrong: string[] = [];
  const check = (right: boolean, text: string) => {
    if (!right) wrong.push(text);
  };
  for (const { arrival, awaits, undoneAt, pallets } of state.stockDispatches) {
    check(!arrival || !awaits, "somebody is asked again what arrived");
    check(!arrival || undoneAt === undefined, "a truck arrived and never left");
    for (const { short, pieces, returned, jobs, palletId } of pallets) {
      check(returned <= pieces, "more came back than left");
      if (!short) continue;
      check(!!arrival, "something is missing, and nobody said so");
      check(
        short.pieces > 0 && short.pieces <= pieces,
        "more or less is missing than left",
      );
      check(
        !short.jobs?.length ||
          roundPieces(short.jobs.reduce((sum, one) => sum + one.pieces, 0)) ===
            short.pieces,
        "what is missing is not of the jobs",
      );
      check(
        !jobs?.length || !!short.jobs?.length,
        "nobody knows of which job something is missing",
      );
      if (!short.back) continue;
      check(returned >= short.pieces, "it came back, and is not returned");
      const whole = short.back.palletId === palletId;
      check(
        !whole || short.pieces === pieces,
        "a part came back under the old number",
      );
    }
  }
  return [...new Set(wrong)];
}

/**
 * Changes from before a pallet came back without a job. The arrivals and the
 * returns themselves are not among them.
 */
export function olderThanReturn(state: State) {
  const back = new Map<string, number>(
    state.finishedGoodsPallets.flatMap(({ _id, noJob, cameBackAt }) =>
      noJob && cameBackAt !== undefined ? [[_id, cameBackAt] as const] : [],
    ),
  );
  return state.stockHistory.filter(
    ({ kind, at, undoId, undoneAt, palletIds }) =>
      undoId &&
      undoneAt === undefined &&
      kind !== "ARRIVED" &&
      kind !== "CUSTOMER_RETURN" &&
      palletIds.some((id) => at < (back.get(id) ?? 0)),
  );
}

type Chance = ReturnType<typeof chance>;
type Choice = readonly [
  often: number,
  step: readonly [fn: unknown, args: object] | false | undefined,
];

export function arrivalChoices(
  state: State,
  { one, some, likely, below }: Chance,
  /** Where goods of this building can be put. */
  spotIn: (buildingId: string) => string,
): Choice[] {
  const sent = state.stockDispatches.filter(
    ({ transferId, undoneAt }) => !transferId && undoneAt === undefined,
  );
  const waits = one(sent.filter(({ arrival }) => !arrival));
  const said = one(sent.filter(({ arrival }) => arrival));
  const sharedWaits = one(
    sent.filter(
      ({ arrival, pallets }) =>
        !arrival && pallets.some(({ jobs = [] }) => jobs.length > 1),
    ),
  );
  const notAll = (pallet: Sent) => {
    const { palletId, pieces, jobs = [] } = pallet;
    const back = likely(0.5) ? { back: "DAMAGED" } : {};
    if (jobs.length < 2 || likely(0.4)) {
      const arrived = one([0, 0, Math.max(0, pieces - 5), below(pieces)])!;
      return { palletId, arrived, ...back };
    }
    const parts = jobs.map((part) => ({
      jobId: part.jobId,
      pieces: likely(0.5) ? part.pieces : below(part.pieces),
    }));
    return {
      palletId,
      arrived: roundPieces(parts.reduce((sum, part) => sum + part.pieces, 0)),
      jobs: parts,
      ...back,
    };
  };
  const pallets = new Map<string, Pallet>(
    state.finishedGoodsPallets.map((row) => [row._id, row]),
  );
  /** Weeks later: all that the customer had of it. */
  const later = one(
    sent.flatMap((dispatch) =>
      dispatch.pallets.flatMap((pallet) =>
        pallet.returned < arrivedOf(pallet) ? [{ dispatch, pallet }] : [],
      ),
    ),
  );
  /** One that came back before is out again, and comes back once more. */
  const twice = one(
    sent.flatMap((dispatch) =>
      dispatch.pallets.flatMap((pallet) => {
        const { cameBackAt = Infinity } = pallets.get(pallet.palletId) ?? {};
        return cameBackAt < dispatch.sentAt && !pallet.returned
          ? [{ dispatch, pallet }]
          : [];
      }),
    ),
  );
  const cameBack = state.finishedGoodsPallets.filter(
    ({ cameBackAt, retiredAt, transferId }) =>
      cameBackAt !== undefined && retiredAt === undefined && !transferId,
  );
  const buildingOf = ({ placementId, waitingBuildingId }: Pallet) =>
    state.finishedGoodsPlacements.find(({ _id }) => _id === placementId)
      ?.buildingId ?? waitingBuildingId!;
  const held = one(cameBack.filter(({ holdReason }) => holdReason));
  const ready = one(
    cameBack.filter(({ holdReason, shipmentId }) => !holdReason && !shipmentId),
  );
  const load = one(
    state.stockShipments.filter(({ status }) => status === "LOADING"),
  );
  const undoable = state.stockHistory.filter(
    ({ kind, undoId, undoneAt }) =>
      undoId &&
      undoneAt === undefined &&
      (kind === "ARRIVED" || kind === "CUSTOMER_RETURN"),
  );
  // Mostly the last one, which nothing else was built on.
  const change = likely(0.7) ? undoable.at(-1) : one(undoable);
  // Its last truck, while nobody said yet what arrived.
  const again = state.stockHistory
    .filter(
      ({ kind, at, undoId, undoneAt, palletIds }) =>
        kind === "SHIPPED" &&
        undoId &&
        undoneAt === undefined &&
        palletIds.some((id) => (pallets.get(id)?.cameBackAt ?? at) < at) &&
        sent.some(
          (dispatch) =>
            !dispatch.arrival &&
            dispatch.sentAt === at &&
            dispatch.pallets.some(({ palletId }) =>
              palletIds.includes(palletId),
            ),
        ),
    )
    .at(-1);
  /** Weeks later is not so after all, before anything else happens to it. */
  const notBack = undoable
    .filter(({ palletIds }) =>
      palletIds.some((id) => {
        const { noJob, placementId, shipmentId } = pallets.get(id) ?? {};
        return noJob && !placementId && !shipmentId;
      }),
    )
    .at(-1);
  // Pieces went on or off it before its truck left, and nothing came back of
  // it yet: once it does, that older change is asked to be undone.
  const wrotePieces = state.stockHistory.filter(
    ({ kind, undoId, undoneAt }) =>
      undoId &&
      undoneAt === undefined &&
      (kind === "SHIPPED" || kind === "CORRECTED"),
  );
  const changedFirst = one(
    sent.flatMap((dispatch) =>
      dispatch.pallets.flatMap((pallet) => {
        const { retiredAt } = pallets.get(pallet.palletId) ?? {};
        return retiredAt === dispatch.sentAt &&
          pallet.returned < arrivedOf(pallet) &&
          wrotePieces.some(
            ({ at, palletIds }) =>
              at < dispatch.sentAt && palletIds.includes(pallet.palletId),
          )
          ? [{ dispatch, pallet }]
          : [];
      }),
    ),
  );
  /** A part of it left, or it was put together or taken apart: it is here. */
  const changedHere = one(
    state.finishedGoodsPallets.filter(
      ({ _id, retiredAt, transferId, holdReason, shipmentId, noJob }) =>
        [retiredAt, transferId, holdReason, shipmentId, noJob].every(
          (value) => value === undefined,
        ) &&
        wrotePieces.some(
          ({ kind, text, palletIds }) =>
            (kind === "SHIPPED" ||
              text.key === "pallets.merged" ||
              text.key === "pallets.split") &&
            palletIds.includes(_id),
        ),
    ),
  );
  const older = one(olderThanReturn(state));
  const olderPieces = one(
    olderThanReturn(state).filter(
      ({ _id, at, palletIds }) =>
        wrotePieces.some((entry) => entry._id === _id) &&
        // Not the truck that it came back from.
        sent.some(
          ({ sentAt, pallets: gone }) =>
            at < sentAt &&
            gone.some(
              ({ palletId, returned }) =>
                returned > 0 && palletIds.includes(palletId),
            ),
        ),
    ),
  );
  return [
    [2, older && [history.undo, { historyId: older._id }]],
    [
      5,
      changedHere && [
        loads.put,
        {
          buildingId: buildingOf(changedHere),
          palletIds: [changedHere._id],
          anyway: ["SAME_COLOUR", "OTHER_DAY"],
        },
      ],
    ],
    [20, olderPieces && [history.undo, { historyId: olderPieces._id }]],
    [
      7,
      changedFirst && [
        returns.comeBack,
        {
          dispatchId: changedFirst.dispatch._id,
          lines: [
            {
              palletId: changedFirst.pallet.palletId,
              pieces: arrivedOf(changedFirst.pallet),
            },
          ],
          reason: "TOO_MANY",
          hold: false,
        },
      ],
    ],
    [3, waits && [arrivals.confirm, { dispatchId: waits._id, notAll: [] }]],
    [
      4,
      waits && [
        arrivals.confirm,
        {
          dispatchId: waits._id,
          notAll: some(waits.pallets, 2).map(notAll),
        },
      ],
    ],
    [
      4,
      sharedWaits && [
        arrivals.confirm,
        {
          dispatchId: sharedWaits._id,
          notAll: sharedWaits.pallets.map(notAll),
        },
      ],
    ],
    [
      9,
      sharedWaits && [
        arrivals.confirm,
        {
          dispatchId: sharedWaits._id,
          notAll: sharedWaits.pallets
            .filter(({ jobs = [] }) => jobs.length > 1)
            .map(({ palletId }) => ({ palletId, arrived: 0, back: "REFUSED" })),
        },
      ],
    ],
    [
      16,
      twice &&
        (twice.dispatch.arrival
          ? [
              returns.comeBack,
              {
                dispatchId: twice.dispatch._id,
                lines: [
                  {
                    palletId: twice.pallet.palletId,
                    pieces: arrivedOf(twice.pallet),
                  },
                ],
                reason: "DAMAGED",
                hold: false,
              },
            ]
          : [
              arrivals.confirm,
              {
                dispatchId: twice.dispatch._id,
                notAll: [
                  {
                    palletId: twice.pallet.palletId,
                    arrived: 0,
                    back: "WRONG_PRODUCT",
                  },
                ],
              },
            ]),
    ],
    [3, said && [arrivals.takeBack, { dispatchId: said._id }]],
    [4, change && [history.undo, { historyId: change._id }]],
    [
      4,
      later && [
        returns.comeBack,
        {
          dispatchId: later.dispatch._id,
          lines: [
            {
              palletId: later.pallet.palletId,
              pieces: arrivedOf(later.pallet),
            },
          ],
          reason: "REFUSED",
          hold: likely(0.5),
        },
      ],
    ],
    [
      5,
      held && [
        handling.hold,
        {
          buildingId: buildingOf(held),
          palletIds: [held._id],
          reason: "",
          on: false,
        },
      ],
    ],
    [
      14,
      ready && [
        loads.put,
        {
          buildingId: buildingOf(ready),
          palletIds: [ready._id],
          anyway: ["SAME_COLOUR", "OTHER_DAY"],
          ...(load && likely(0.8) ? { shipmentId: load._id } : {}),
        },
      ],
    ],
    [
      2,
      ready &&
        !ready.placementId && [
          handling.putAway,
          {
            buildingId: buildingOf(ready),
            locationId: spotIn(buildingOf(ready)),
            palletIds: [ready._id],
            how: "PLACE",
          },
        ],
    ],
    [6, notBack && [history.undo, { historyId: notBack._id }]],
    [16, again && [history.undo, { historyId: again._id }]],
  ];
}

/** What has to happen now and then, or the rules above are not tried. */
export function arrivalsSeen(before: State, after: State): string[] {
  const fresh = after.stockDispatches.filter(
    ({ _id, arrival }) =>
      arrival &&
      !before.stockDispatches.find((row) => row._id === _id)?.arrival,
  );
  const undone = before.stockDispatches.filter(
    ({ _id, arrival }) =>
      arrival && !after.stockDispatches.find((row) => row._id === _id)?.arrival,
  );
  const was = new Map<string, Pallet>(
    before.finishedGoodsPallets.map((row) => [row._id, row]),
  );
  const some = (sendings: readonly Dispatch[], is: (pallet: Sent) => boolean) =>
    sendings.some(({ pallets }) => pallets.some(is));
  const isWhole = ({ short, palletId }: Sent) =>
    short?.back?.palletId === palletId;
  const isShared = ({ jobs = [] }: Sent) => jobs.length > 1;
  const changed = after.finishedGoodsPallets.flatMap((now) => {
    const then = was.get(now._id);
    return then ? [{ then, now }] : [];
  });
  const jobless = ({ noJob }: Pallet) => noJob === true;
  return Object.entries({
    "all of it arrived": fresh.some(({ pallets }) =>
      pallets.every(({ short }) => !short),
    ),
    "pieces did not arrive": some(fresh, (one) => missingOf(one) > 0),
    "of a shared pallet pieces did not arrive": some(
      fresh,
      (one) => isShared(one) && missingOf(one) > 0 && arrivedOf(one) > 0,
    ),
    "a pallet was not taken": some(fresh, isWhole),
    "a shared pallet was not taken": some(
      fresh,
      (one) => isWhole(one) && isShared(one),
    ),
    "a part of a pallet was not taken": some(
      fresh,
      (one) => backOf(one) > 0 && !isWhole(one),
    ),
    "an arrival was taken back": undone.length > 0,
    "and what was missing is there": some(undone, (one) => missingOf(one) > 0),
    "and a pallet is at the customer after all": some(undone, isWhole),
    "a pallet came back weeks later": changed.some(
      ({ then, now }) =>
        then.retiredAt !== undefined &&
        now.retiredAt === undefined &&
        then.cameBackAt !== now.cameBackAt &&
        jobless(now),
    ),
    "and that was not so": changed.some(
      ({ then, now }) => jobless(then) && !jobless(now),
    ),
    "a pallet left a second time": changed.some(
      ({ then, now }) =>
        then.cameBackAt !== undefined &&
        then.retiredAt === undefined &&
        now.retirementKind === "SHIPPED" &&
        now.cameBackAt === then.cameBackAt,
    ),
    "and that truck came back": changed.some(
      ({ then, now }) =>
        then.cameBackAt !== undefined &&
        then.retirementKind === "SHIPPED" &&
        now.retiredAt === undefined &&
        now.cameBackAt === then.cameBackAt,
    ),
    "a pallet came back a second time": changed.some(
      ({ then, now }) =>
        then.cameBackAt !== undefined &&
        now.cameBackAt !== undefined &&
        now.cameBackAt > then.cameBackAt,
    ),
  }).flatMap(([what, happened]) => (happened ? [what] : []));
}
