/**
 * People do all kinds of things with the stock, in any order, and take some of
 * it back. Whatever they do, the records have to agree with each other. For a
 * long run: `SEEDS=500 STEPS=80 pnpm exec vitest run <this file>`.
 */
import { expect, it } from "vitest";

import type { Doc, TableNames } from "../../convex/_generated/dataModel";
import * as counts from "../../convex/stock/counts";
import * as handling from "../../convex/stock/handling";
import * as history from "../../convex/stock/history";
import * as moves from "../../convex/stock/moves";
import * as returns from "../../convex/stock/returns";
import * as shipments from "../../convex/stock/shipments";
import * as transfers from "../../convex/stock/transfers";
import {
  call,
  createStockWorld,
  DAY,
  type StockWorld,
} from "../fixtures/stock-world";

const SEEDS = Number(process.env.SEEDS ?? 30);
const STEPS = Number(process.env.STEPS ?? 60);
const FROM = Number(process.env.FROM ?? 1);

const TABLES = [
  "finishedGoodsPallets",
  "finishedGoodsPlacements",
  "finishedGoodsMoves",
  "stockShipments",
  "stockShipmentPallets",
  "stockTransfers",
  "stockDispatches",
  "stockDailyFlow",
  "stockCounts",
  "stockCountLines",
  "stockHistory",
] as const satisfies readonly TableNames[];
type State = { readonly [Table in (typeof TABLES)[number]]: Doc<Table>[] };
const stateOf = async (world: StockWorld) =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => [table, await world.rows(table)] as const),
    ),
  ) as unknown as State;

const isActive = ({ status }: Doc<"finishedGoodsMoves">) =>
  status === "RESERVED" || status === "IN_TRANSIT";
const isHeld = ({ status }: Doc<"finishedGoodsPlacements">) =>
  status !== "RELEASED";

/** Everything that does not add up, in words. */
function mistakes(state: State): string[] {
  const wrong: string[] = [];
  const check = (right: boolean, text: string) => {
    if (!right) wrong.push(text);
  };
  const byId = <Row extends { readonly _id: string }>(rows: readonly Row[]) =>
    new Map<string, Row>(rows.map((row) => [row._id, row]));
  const pallets = byId(state.finishedGoodsPallets);
  const placements = byId(state.finishedGoodsPlacements);
  const planned = byId(state.stockShipments);
  const active = state.finishedGoodsMoves.filter(isActive);
  const booked = state.stockShipmentPallets.filter((row) => row.active);

  const targets = new Set<string>(active.map((move) => move.targetPlacementId));
  const seats = new Set<string>();
  for (const place of state.finishedGoodsPlacements.filter(isHeld)) {
    const pallet = pallets.get(place.palletId)!;
    check(
      pallet.placementId === place._id || targets.has(place._id),
      "a place is held for nothing",
    );
    check(
      pallet.retiredAt === undefined && pallet.transferId === undefined,
      "a pallet that is not here holds a place",
    );
    const { c, l } = (place as { slot?: { c: number; l: number } }).slot!;
    const seat = [place.locationId, c, l].join("/");
    check(!seats.has(seat), "two pallets have the same position");
    seats.add(seat);
  }

  const book = new Map<string, number>();
  const add = (key: string, amount: number) =>
    book.set(key, (book.get(key) ?? 0) + amount);
  for (const row of state.stockDailyFlow) {
    // Those left the book when they were sent.
    if (row.reason === "LOST_ON_THE_WAY") continue;
    add(`pieces ${row.buildingId} ${row.productId}`, row.pieces);
    add(`pallets ${row.buildingId} ${row.productId}`, row.pallets);
  }

  for (const pallet of pallets.values()) {
    const { _id, quantity, productId, transferId } = pallet;
    const place = placements.get(pallet.placementId ?? "");
    const gone = pallet.retiredAt !== undefined;
    if (pallet.status === "STORED" || pallet.status === "RESERVED")
      check(
        place?.status === pallet.status,
        `a pallet is ${pallet.status}, its place ${place?.status}`,
      );
    else check(!place, "a pallet that waits has a place");
    const buildingId = place?.buildingId ?? pallet.waitingBuildingId;
    if (!gone && !transferId) {
      check(buildingId !== undefined, "a pallet waits nowhere");
      check(quantity > 0, "a pallet has no pieces");
      add(`pieces ${buildingId} ${productId}`, -quantity);
      add(`pallets ${buildingId} ${productId}`, -1);
    }

    const mine = booked.filter((row) => row.palletId === _id);
    check(mine.length < 2, "a pallet is booked twice");
    const [booking] = mine;
    check(
      booking?.shipmentId === pallet.shipmentId,
      "a pallet and its booking disagree",
    );
    if (booking) {
      const shipment = planned.get(booking.shipmentId)!;
      check(shipment.status === "PLANNED", "booked for what is not planned");
      check(!gone && !transferId, "a pallet that is not here is booked");
      check(buildingId === shipment.buildingId, "booked in another building");
      check(pallet.holdReason === undefined, "a pallet on hold is booked");
      check((booking.pieces ?? 0) <= quantity, "more is booked than there is");
    }

    const going = active.filter((move) => move.palletId === _id);
    check(going.length < 2, "a pallet has two moves");
    for (const move of going) {
      const from = placements.get(move.sourcePlacementId)!;
      const to = placements.get(move.targetPlacementId)!;
      check(from._id === place?._id, "a move starts where the pallet is not");
      check(
        to.status === "RESERVED",
        "a move goes to a place it does not hold",
      );
      check(from.buildingId === to.buildingId, "a move leaves the building");
    }
  }
  for (const [key, left] of book)
    check(
      Math.abs(left) < 0.001,
      `the book is ${left} ${key.split(" ")[0]} off`,
    );

  for (const { _id, status, lines } of state.stockShipments) {
    if (status !== "PLANNED") continue;
    for (const { productId, unit, quantity } of lines) {
      const own = booked.flatMap(({ shipmentId, palletId, byHand, pieces }) => {
        const pallet = pallets.get(palletId)!;
        return shipmentId === _id && !byHand && pallet.productId === productId
          ? (pieces ?? pallet.quantity)
          : [];
      });
      check(
        (unit === "PIECES"
          ? own.reduce((sum, pieces) => sum + pieces, 0)
          : own.length) <= quantity,
        "a shipment books more than it asks for",
      );
    }
  }
  const onTheWay = new Set<string>(
    state.stockTransfers.flatMap(({ status, palletIds }) =>
      status === "ON_THE_WAY" ? palletIds : [],
    ),
  );
  for (const { _id, transferId } of pallets.values())
    check(
      onTheWay.has(_id) === (transferId !== undefined),
      "a pallet and its transfer disagree",
    );
  const open = new Set<string>(
    state.stockCounts.flatMap(({ _id, status }) =>
      status === "OPEN" || status === "REVIEW" ? _id : [],
    ),
  );
  for (const line of state.stockCountLines)
    check(
      !line.active || open.has(line.countId),
      "an ended count holds a spot",
    );
  return [...new Set(wrong)];
}

/** The same numbers for the same seed, so that a failure can be repeated. */
function chance(seed: number) {
  let state = seed * 7_919 + 13;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  const below = (most: number) => Math.floor(next() * most);
  return {
    below,
    likely: (share: number) => next() < share,
    one: <T>(list: readonly T[]): T | undefined => list[below(list.length)],
    some<T>(list: readonly T[], most: number): T[] {
      const left = [...list];
      const count = 1 + below(Math.min(most, left.length));
      return Array.from({ length: Math.min(count, left.length) }, () =>
        left.splice(below(left.length), 1),
      ).flat();
    },
  };
}

const day = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );

/** How often it is done, and what. Without the second there is nothing to do. */
type Choice = readonly [
  often: number,
  step: readonly [fn: unknown, args: object] | false | undefined,
];

async function work(seed: number) {
  const { below, likely, one, some } = chance(seed);
  const world = await createStockWorld();
  const { warehouseId, buildingId, otherBuildingId, places, products } = world;
  let requests = 0;
  /** "written", or the code of the refusal. */
  const run = async (fn: unknown, args: object): Promise<string> => {
    const all = { warehouseId, requestId: `r-${++requests}`, ...args };
    try {
      const answer = (await call(world, fn, all)) as {
        ok: boolean;
        value: { written: boolean; error: { code: string } };
      };
      if (!answer.ok) return "denied";
      return answer.value.written ? "written" : answer.value.error.code;
    } catch (error) {
      const { data } = error as { data?: { code: string } };
      if (data) return data.code;
      throw error;
    }
  };
  for (const [pieces, code] of [
    [100, "F1"],
    [50, "F2"],
  ] as const)
    await run(handling.addPallets, {
      buildingId,
      productId: products.film,
      pieces: pieces * 3,
      piecesPerPallet: pieces,
      lot: { code },
      size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_000 },
    });
  const spots = (["A01", "A02", "SH1", "OUT", "B01"] as const).map(
    (code) => places[code].id,
  );
  // Most work is about pallets that have a place.
  for (const { _id } of await world.rows("finishedGoodsPallets"))
    if (likely(0.8))
      await run(handling.putAway, {
        buildingId,
        locationId: one(spots.slice(0, 3)),
        palletIds: [_id],
        how: "PLACE",
      });

  const actions = (state: State): Choice[] => {
    const here = state.finishedGoodsPallets.filter(
      (row) => row.retiredAt === undefined && row.transferId === undefined,
    );
    const buildingWith = (row: Doc<"finishedGoodsPallets">) =>
      state.finishedGoodsPlacements.find(({ _id }) => _id === row.placementId)
        ?.buildingId ?? row.waitingBuildingId;
    const pallet = one(here);
    const at = { buildingId: pallet ? buildingWith(pallet)! : buildingId };
    const palletIds = some(
      here.filter((row) => buildingWith(row) === at.buildingId),
      2,
    ).map(({ _id }) => _id);
    const group = { ...at, palletIds };
    const locationId =
      at.buildingId === buildingId ? one(spots.slice(0, 4))! : places.B01.id;
    const move = one(state.finishedGoodsMoves.filter(isActive));
    const moving = move && {
      buildingId: state.finishedGoodsPlacements.find(
        ({ _id }) => _id === move.sourcePlacementId,
      )!.buildingId,
      palletIds: [move.palletId],
    };
    const shipment = one(
      state.stockShipments.filter(({ status }) => status === "PLANNED"),
    );
    const bookings = state.stockShipmentPallets.filter(
      (row) => row.active && row.shipmentId === shipment?._id,
    );
    const transfer = one(
      state.stockTransfers.filter(({ status }) => status === "ON_THE_WAY"),
    );
    const dispatch = one(
      state.stockDispatches.filter(({ transferId }) => !transferId),
    );
    const sent = dispatch && one(dispatch.pallets);
    const line = one(state.stockCountLines.filter((row) => row.active));
    const count = one(
      state.stockCounts.filter(
        ({ status }) => status === "OPEN" || status === "REVIEW",
      ),
    );
    const missing = one(
      state.finishedGoodsPallets.filter(
        ({ retirementKind }) => retirementKind === "MISSING",
      ),
    );
    const undoable = state.stockHistory.filter(
      ({ undoId, undoneAt }) => undoId && undoneAt === undefined,
    );
    // First what kind of change: putting away would hide all others.
    const kind = one([...new Set(undoable.map(({ text }) => text.key))]);
    const change = one(undoable.filter(({ text }) => text.key === kind));
    const wants = () => ({
      acceptShort: true,
      leavesOn: day(1),
      lines: likely(0.7)
        ? [
            likely(0.5)
              ? { unit: "PALLETS", quantity: 1 + below(3) }
              : { unit: "PIECES", quantity: 10 + below(200) },
          ].map((wanted) => ({ productId: products.film, ...wanted }))
        : [],
      byHand: likely(0.5) ? palletIds : [],
    });
    const elsewhere =
      at.buildingId === buildingId ? otherBuildingId : buildingId;

    return [
      [9, change && [history.undo, { historyId: change._id }]],
      [
        5,
        [
          handling.putAway,
          { ...group, locationId, how: likely(0.5) ? "PLACE" : "RESERVE" },
        ],
      ],
      [2, [handling.confirm, group]],
      [2, [handling.release, group]],
      [2, [handling.hold, { ...group, reason: "DAMAGED", on: likely(0.5) }]],
      [1, [handling.takeOut, { ...group, reason: "SAMPLE" }]],
      [
        2,
        pallet && [
          handling.takePieces,
          {
            ...at,
            palletId: pallet._id,
            pieces: 10,
            to: likely(0.5)
              ? { kind: "NEW", heightMm: 500 }
              : { kind: "PALLET", palletId: palletIds[0] ?? pallet._id },
          },
        ],
      ],
      [
        1,
        pallet && [
          handling.correct,
          {
            ...at,
            palletId: pallet._id,
            pieces: 20 + below(100),
            reason: "TYPED_WRONG",
          },
        ],
      ],
      [
        4,
        pallet && [
          moves.plan,
          { ...at, moves: [{ palletId: pallet._id, locationId }] },
        ],
      ],
      [4, [moves.moveNow, { ...group, locationId }]],
      [2, moving && [moves.pickUp, moving]],
      [2, moving && [moves.putBack, moving]],
      [2, moving && [moves.cancel, moving]],
      [3, moving && [moves.arrive, moving]],
      [
        5,
        [
          shipments.save,
          {
            ...at,
            to: likely(0.5)
              ? { kind: "CUSTOMER", name: "Siam" }
              : { kind: "BUILDING", buildingId: elsewhere, name: "" },
            ...wants(),
          },
        ],
      ],
      [
        3,
        shipment && [
          shipments.save,
          {
            buildingId: shipment.buildingId,
            shipmentId: shipment._id,
            to: shipment.to,
            ...wants(),
          },
        ],
      ],
      [2, shipment && [shipments.cancel, { shipmentId: shipment._id }]],
      [1, shipment && [shipments.fill, { shipmentId: shipment._id }]],
      [1, shipment && [shipments.bringOut, { shipmentId: shipment._id }]],
      [
        5,
        shipment &&
          bookings.length > 0 && [
            shipments.send,
            {
              shipmentId: shipment._id,
              palletIds: likely(0.6)
                ? []
                : some(bookings, 2).map(({ palletId }) => palletId),
              rest: likely(0.5) ? "KEEP" : "DROP",
            },
          ],
      ],
      [
        5,
        transfer && [
          transfers.arrive,
          {
            transferId: transfer._id,
            palletIds: some(transfer.palletIds, 2),
            lost: likely(0.2),
          },
        ],
      ],
      [
        2,
        sent && [
          returns.comeBack,
          {
            dispatchId: dispatch._id,
            lines: [{ palletId: sent.palletId, pieces: 5 }],
            reason: "TOO_MANY",
            hold: likely(0.5),
          },
        ],
      ],
      [
        1,
        [
          counts.start,
          {
            ...at,
            scope: { kind: "PICKED" },
            locationIds:
              at.buildingId === buildingId
                ? some(spots.slice(0, 3), 3)
                : [places.B01.id],
            blind: false,
            still: likely(0.3),
          },
        ],
      ],
      [
        4,
        line && [
          counts.mark,
          {
            countId: line.countId,
            locationId: line.locationId,
            missing: likely(0.5) ? some(line.expected, 1) : [],
            found: likely(0.5) ? some(palletIds, 1) : [],
            reason: "NOT_KNOWN",
          },
        ],
      ],
      [2, count && [counts.finish, { countId: count._id }]],
      [
        2,
        count && [
          counts.approve,
          {
            countId: count._id,
            reasons: state.stockCountLines
              .filter(({ countId }) => countId === count._id)
              .map((row) => ({
                locationId: row.locationId,
                reason: "NOT_KNOWN",
              })),
          },
        ],
      ],
      [1, missing && [handling.found, { palletId: missing._id, locationId }]],
    ];
  };

  let before = await stateOf(world);
  const done: string[] = [];
  for (let step = 0; step < STEPS; step++) {
    const possible = actions(before).flatMap(([often, action], i) =>
      action ? [{ often, action, i }] : [],
    );
    let roll = below(possible.reduce((sum, { often }) => sum + often, 0));
    const { action, i } = possible.find(({ often }) => (roll -= often) < 0)!;
    const answer = await run(...action);
    const after = await stateOf(world);
    done.push(`${i}: ${answer}`);
    const where = `seed ${seed}, after ${done.slice(-6).join(", ")}`;
    expect(mistakes(after), where).toEqual([]);
    if (answer !== "written") expect(after, where).toEqual(before);
    before = after;
  }
  return done.filter((text) => text.endsWith("written")).length;
}

it(
  "keeps the stock whole, whatever people do",
  { timeout: 600_000 },
  async () => {
    let written = 0;
    for (let seed = FROM; seed < FROM + SEEDS; seed++)
      written += await work(seed);
    // Most of it has to be real work, or this proves little.
    expect(written).toBeGreaterThan((SEEDS * STEPS) / 4);
  },
);
