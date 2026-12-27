/** A truck yard in which several jobs of one customer can share a pallet. */
import { expect } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as handling from "../../convex/stock/handling";
import * as packing from "../../convex/stock/packing";
import {
  expectAllowed,
  expectWritten,
  type StockWorldOptions,
} from "./stock-world";
import { day, truckWorld, type PalletId, type Values } from "./truck-world";

export type JobId = Id<"stockPackJobs">;

/**
 * Two more jobs of Siam: 300 are left of FO-11, which leaves later, and
 * FO-12 is large and leaves today.
 */
export async function sharedWorld(options: StockWorldOptions = {}) {
  const at = await truckWorld(options);
  const { world, ask, done, newJob, siam, buildingId, read } = at;
  const { customerId } = (await world.get(siam))!;
  const more = (number: string, fields: object = {}) =>
    newJob(number, "Siam", { customerId, ...fields });
  const small = await more("FO-11", { ordered: 300, deliveryOn: day(2) });
  const large = await more("FO-12", { ordered: 1_000 });
  const full = (jobId: JobId, pieces: number, args: object = {}) =>
    ask(packing.full, { jobId, buildingId, pieces, ...args });
  /** 300 of FO-11 with 100 of FO-12, unless other numbers are given. */
  const share = async (one = 300, two = 100, args: object = {}) => {
    const answer = await done(packing.full, {
      ...{ jobId: small, buildingId, pieces: one },
      ...{ also: [{ jobId: large, pieces: two }], ...args },
    });
    return { answer, pallet: (answer.palletIds as PalletId[])[0]! };
  };
  /** The pieces of each job on it, by its number: "FO-11 #1 300". */
  const parts = async (palletId: PalletId) => {
    const lines = (await world.rows("stockPalletLines")).filter(
      (line) => line.palletId === palletId,
    );
    return Promise.all(
      lines.map(async ({ jobId, no, pieces }) => {
        const { number } = (await world.get(jobId))!;
        return `${number} #${no} ${pieces}`;
      }),
    );
  };
  /** Every pallet and every job is the sum of its lines. */
  const addsUp = async () => {
    const lines = await world.rows("stockPalletLines");
    const sum = (
      some: typeof lines,
      of: (line: Doc<"stockPalletLines">) => number,
    ) => some.reduce((total, line) => total + of(line), 0);
    for (const pallet of await world.rows("finishedGoodsPallets")) {
      const own = lines.filter(({ palletId }) => palletId === pallet._id);
      if (!own.length) continue;
      const there = pallet.retiredAt === undefined;
      expect(sum(own, ({ pieces }) => pieces)).toBe(
        there ? pallet.quantity : 0,
      );
      for (const line of own) expect(line.here).toBe(line.pieces > 0);
    }
    for (const job of await world.rows("stockPackJobs")) {
      const own = lines.filter(({ jobId }) => jobId === job._id);
      expect([job.here, job.left, job.palletsHere, job.palletsLeft]).toEqual([
        sum(own, ({ pieces }) => pieces),
        sum(own, ({ left }) => left),
        own.filter(({ here }) => here).length,
        own.filter(({ left }) => left > 0).length,
      ]);
      expect(job.closedBecause === "ALL_LEFT").toBe(
        job.left >= job.ordered && job.here === 0,
      );
    }
  };
  const sticker = async (palletId: PalletId) =>
    (
      await read<{ pallets: Values[]; undo: { ids: string[] } | null }>(
        packing.stickers,
        { palletIds: [palletId], today: undefined },
      )
    ).pallets[0]!;
  const recount = (palletId: PalletId, one: number, two: number) =>
    ask(packing.change, {
      palletId,
      pieces: one + two,
      jobs: [
        { jobId: small, pieces: one },
        { jobId: large, pieces: two },
      ],
    });
  const take = (palletId: PalletId, pieces: number, to: object, args = {}) =>
    ask(handling.takePieces, { buildingId, palletId, pieces, to, ...args });
  const correct = (palletId: PalletId, pieces: number) =>
    ask(handling.correct, {
      ...{ buildingId, palletId, pieces, reason: "TYPED_WRONG" },
    });
  return {
    ...at,
    ...{ customerId, more, small, large, full, share, parts, addsUp },
    ...{ sticker, recount, take, correct },
  };
}

/** What a change answered that has to be written. */
export const written = (answer: unknown) => {
  expectWritten(answer);
  return expectAllowed(answer) as Values;
};
