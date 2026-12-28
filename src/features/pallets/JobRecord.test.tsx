/** The record of a job on paper, from its button on the real functions. */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { axe } from "jest-axe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ORG_A } from "@tests/fixtures/hr-backend";
import { refused, signIn } from "@tests/fixtures/live-convex";
import { button, planPage, press, settled } from "@tests/fixtures/plan-page";
import { expectWritten } from "@tests/fixtures/stock-world";
import * as handling from "../../../convex/stock/handling";
import { JobRecord } from "./JobRecord";

let own: Awaited<ReturnType<typeof planPage>>;

beforeEach(async () => {
  vi.stubGlobal("print", vi.fn());
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve(), load: () => Promise.resolve([]) },
  });
  own = await planPage({});
});
afterEach(async () => {
  own.stopHistory();
  await settled();
  expect(refused).toEqual([]);
});

const PRINT = "Print job record";
const paper = () => document.querySelector("[data-print-root]");
const show = () =>
  own.show(
    <JobRecord warehouseId={own.world.warehouseId} jobId={own.siam} />,
    "jobs",
  );
/** The cells of each line, as they are read on paper. */
const lines = () =>
  [...paper()!.querySelectorAll("tbody tr")].map((row) =>
    [...row.children].map((cell) => cell.textContent),
  );

it("prints every pallet of the job with its sums, and is gone then", async () => {
  const { world, siam, s } = own;
  const numbers = await Promise.all(
    s.map(async (id) => (await world.get(id))!.code),
  );
  // More than one page of the server.
  await world.t.run((ctx) => ctx.db.patch(siam, { ordered: 10_000 }));
  const more = [];
  for (let i = 0; i < 12; i++) more.push(await own.pack(siam, 400));
  await own.leave(await own.put([s[0]!]));

  show();
  await press(PRINT);
  await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
  expect(paper()).toHaveTextContent("Pallet record of a job");
  expect(paper()).toHaveTextContent("FO-1 · Siam");
  expect(paper()!.querySelector("style")).toHaveTextContent(
    "@page { size: A4; margin: 12mm }",
  );
  const all = lines();
  expect(all).toHaveLength(s.length + more.length);
  expect(all.map(([no]) => no)).toEqual(all.map((_, i) => String(i + 1)));
  const [first, second] = all;
  expect([first![1], second![1]]).toEqual(numbers.slice(0, 2));
  // In, out with its day, what the customer got, and what is left.
  expect(first!.slice(4)).toEqual([
    "400",
    expect.stringMatching(/^400.+\d{4}$/),
    "—",
    "0",
  ]);
  expect(second!.slice(4)).toEqual(["400", "0", "—", "400"]);
  expect(
    [...paper()!.querySelectorAll("tfoot td")].map((cell) => cell.textContent),
  ).toEqual(["15 pallets", "5,800", "400", "—", "5,400"]);
  expect((await axe(paper() as HTMLElement)).violations).toEqual([]);

  act(() => void fireEvent(window, new Event("afterprint")));
  expect(paper()).toBeNull();
  expect(await button(PRINT)).toBeEnabled();
});

it("reads it again when pieces went onto another pallet meanwhile", async () => {
  const { world, siam, s } = own;
  await world.t.run((ctx) => ctx.db.patch(siam, { ordered: 10_000 }));
  for (let i = 0; i < 12; i++) await own.pack(siam, 400);
  await own.store([s[0]!]);
  let pages = 0;
  const withIdentity = world.t.withIdentity.bind(world.t);
  const between = {
    ...world,
    t: {
      withIdentity: (identity: Parameters<typeof withIdentity>[0]) => {
        const client = withIdentity(identity);
        const read = client.query as (...asked: unknown[]) => Promise<unknown>;
        return {
          query: async (...asked: unknown[]) => {
            const answer = await read(...asked);
            // After the first page, that has the pallet with all its pieces.
            if (++pages === 1)
              expectWritten(
                await own.ask(handling.takePieces, {
                  ...{ buildingId: world.buildingId, palletId: s[0] },
                  ...{ pieces: 100, to: { kind: "NEW" } },
                }),
              );
            return answer;
          },
        };
      },
    },
  } as unknown as typeof world;
  signIn(between, { subject: "user_fixture_a", org_id: ORG_A });
  show();
  await press(PRINT);
  await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
  expect(pages).toBe(4);
  // That it was split stands under both of them.
  const all = lines().filter((row) => row.length === 8);
  expect(all).toHaveLength(16);
  expect(all[0]!.slice(4)).toEqual(["300", "0", "—", "300"]);
  expect(
    [...paper()!.querySelectorAll("tfoot td")].map((cell) => cell.textContent),
  ).toEqual(["16 pallets", "5,800", "0", "—", "5,800"]);
});

it("says how much of what left is not confirmed, and strikes what is undone", async () => {
  const { world, siam, s } = own;
  await own.leave(await own.put([s[0]!]));
  await own.leave(await own.put([s[1]!]));
  await world.t.run(async (ctx) => {
    const [sending] = await ctx.db.query("stockDispatches").collect();
    await ctx.db.patch(sending!._id, {
      arrival: { at: Date.now(), byUserId: world.userA },
    });
    const line = (await ctx.db.query("stockPalletLines").collect()).find(
      ({ palletId }) => palletId === s[2],
    )!;
    await ctx.db.patch(line._id, { pieces: 0, here: false });
    const { here } = (await ctx.db.get(siam))!;
    await ctx.db.patch(siam, { here: here - line.pieces });
  });
  show();
  await press(PRINT);
  await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
  expect(lines().map((row) => row[6])).toEqual(["400", "—", "—"]);
  expect(paper()!.querySelectorAll("tfoot td")[3]).toHaveTextContent(
    "400400 not confirmed",
  );
  const struck = [...paper()!.querySelectorAll("tbody tr")].map((row) =>
    row.children[1]!.classList.contains("line-through"),
  );
  expect(struck).toEqual([false, false, true]);
});

it("prints nothing when it cannot be read", async () => {
  show();
  await own.world.t.run((ctx) => ctx.db.delete(own.siam));
  await press(PRINT);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The job record could not be read. Try again.",
  );
  expect(paper()).toBeNull();
  expect(window.print).not.toHaveBeenCalled();
});
