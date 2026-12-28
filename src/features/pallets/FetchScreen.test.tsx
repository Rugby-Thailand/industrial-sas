/** Fetching to the waiting area, on the real functions of the server. */
import { act, screen, waitFor } from "@testing-library/react";
import { axe } from "jest-axe";
import { afterEach, describe, expect, it } from "vitest";

import * as fetching from "../../../convex/stock/fetching";
import * as loads from "../../../convex/stock/loads";
import * as settings from "../../../convex/stock/settings";

import { refused } from "@tests/fixtures/live-convex";
import {
  address,
  nativeBack,
  planPage,
  press,
  settled,
  type PlanPageWorld,
} from "@tests/fixtures/plan-page";
import type { LoadId, PalletId } from "@tests/fixtures/truck-world";
import { FetchScreen, LoadScreen, PlanScreen } from ".";
import { FloorRows } from "./FloorRows";

let own: PlanPageWorld;
afterEach(async () => {
  own.stopHistory();
  await settled();
  expect(refused).toEqual([]);
});

/** Siam's three on A01, Hana's two on A02, and a truck with both. */
async function open(flow: Parameters<typeof planPage>[0]) {
  own = await planPage(flow);
  await own.store(own.s);
  await own.store(own.h, "A02");
  return { ...own, truck: await own.plan([[own.siam], [own.hana]]) };
}
const show = (truck: LoadId) =>
  own.show(<FetchScreen />, `fetch?truck=${truck}`);
const codeOf = async (id: PalletId) => (await own.world.get(id))!.code;
const mark = async (id: PalletId) => (await own.world.get(id))!.fetched;

let clock = 10_000;
/** What a hand scanner does: letters 5 ms apart and Enter, without a field. */
function gun(code: string) {
  for (const [i, key] of [...code, "Enter"].entries()) {
    clock += i ? 5 : 500;
    const event = new KeyboardEvent("keydown", {
      ...{ key, bubbles: true, cancelable: true },
    });
    Object.defineProperty(event, "timeStamp", { value: clock });
    act(() => void document.body.dispatchEvent(event));
  }
}
/** The pallet that the large button names. */
const nextCode = async () =>
  (await screen.findByRole("button", { name: /^Scan P-/ })).textContent.slice(
    "Scan ".length,
  );

describe("the fetch page", () => {
  it("goes through the list by scans, until all is at the door or on", async () => {
    const { truck, s, h } = await open({ plan: "skip", fetch: "skip" });
    const { container } = show(truck);
    expect(
      await screen.findByRole("heading", { name: "Fetch for truck 1" }),
    ).toBeVisible();
    expect(await screen.findByText("0 of 5 fetched")).toBeVisible();
    expect(
      screen.getByRole("img", { name: "0 of 3 places taken" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Skip, load from the rows" }),
    ).toHaveAttribute("href", `/storage-map/load?truck=${truck}`);
    expect((await axe(container)).violations).toEqual([]);
    for (let n = 1; n <= 5; n++) {
      gun(await nextCode());
      expect(await screen.findByText(`${n} of 5 fetched`)).toBeVisible();
    }
    expect(await screen.findByText("3 wait, 2 are on the truck")).toBeVisible();
    expect(screen.getByRole("link", { name: "Start loading" })).toHaveAttribute(
      "href",
      `/storage-map/load?truck=${truck}`,
    );
    for (const id of s) expect(await mark(id)).toBeDefined();
    for (const id of h)
      expect((await own.world.get(id))!.shipmentId).toBe(truck);
    expect((await axe(container)).violations).toEqual([]);
  });

  it("names no place for the pallets that went from the door onto the truck", async () => {
    const { truck, s } = await open({ plan: "skip", fetch: "skip" });
    // From the top of the stack down.
    for (const palletId of [...s].reverse())
      await own.done(fetching.fetch, {
        ...{ buildingId: own.buildingId, palletId, truckId: truck },
      });
    for (const palletId of s)
      await own.done(loads.put, {
        ...{ buildingId: own.buildingId, shipmentId: truck },
        palletIds: [palletId],
      });
    const view = own.show(<LoadScreen />, `load?truck=${truck}`);
    expect(await screen.findByText("3 of 3 on the truck")).toBeVisible();
    expect(view.container.textContent).not.toContain("Waiting");
  });

  it("says that the truck waits, and asks for no scan", async () => {
    const { truck, h } = await open({
      ...{ plan: "skip", fetch: "skip", order: "must" },
    });
    await own.done(settings.save, { set: { waitPlaces: 1 } });
    // One of the last stop goes to the door, the other one onto the truck.
    for (const palletId of [h[1], h[0]])
      await own.done(fetching.fetch, {
        ...{ buildingId: own.buildingId, palletId, truckId: truck },
      });
    show(truck);
    expect(
      await screen.findByText("The truck waits for 1 pallet of a later stop"),
    ).toBeVisible();
    expect(screen.getByText("Put the one at the door on first")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Scan/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("link", { name: "Start loading" })).toBeVisible();
  });

  it("says who fetched one that is scanned again, and follows the other forklift", async () => {
    const { truck, s } = await open({ plan: "skip", fetch: "skip" });
    show(truck);
    await screen.findByText("0 of 5 fetched");
    const code = await codeOf(s[2]!);
    await own.meanwhile(() =>
      own.done(fetching.fetch, {
        ...{ buildingId: own.buildingId, palletId: s[2], truckId: truck },
      }),
    );
    expect(await screen.findByText("1 of 5 fetched")).toBeVisible();
    gun(code);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      new RegExp(`fetched ${code} at \\d\\d:\\d\\d`),
    );
  });

  it("reports one that is not there, and goes on", async () => {
    const { truck } = await open({ plan: "skip", fetch: "must" });
    show(truck);
    const code = await nextCode();
    expect(
      screen.queryByRole("link", { name: "Skip, load from the rows" }),
    ).toBeNull();
    await press("It is not there");
    expect(
      await screen.findByRole("heading", { name: /^Not in A0/ }),
    ).toBeVisible();
    await nativeBack();
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: /^Not in/ })).toBeNull(),
    );
    expect(address()).toBe(`/fetch?truck=${truck}`);
    await press("It is not there");
    await press("Report it");
    expect(
      await screen.findByText(`${code} is reported as not there`),
    ).toBeVisible();
    await waitFor(async () => expect(await nextCode()).not.toBe(code));
    expect(await own.world.rows("stockProblems")).toHaveLength(1);

    // The next one too: still one line, with both.
    const other = await nextCode();
    await press("It is not there");
    await press("Report it");
    const line = await screen.findByText(
      new RegExp(`^Reported as not there: .*${other}`),
    );
    expect(line).toHaveTextContent(code);
  });

  it("takes a tap where scanning is off", async () => {
    const { truck } = await open({
      ...{ plan: "skip", fetch: "skip", scan: "off" },
    });
    show(truck);
    await press(/^Fetched P-/);
    expect(await screen.findByText("1 of 5 fetched")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("the rule", () => {
  const WORDS = /fetch|waiting area|ดึงของ|จุดพักรอ/i;

  it("off: no page, no link and no word of it", async () => {
    const { truck, world } = await open({ plan: "skip" });
    const views = [
      [<FloorRows key="floor" warehouseId={world.warehouseId} />, "floor"],
      [<PlanScreen key="plan" />, `plan?truck=${truck}`],
      [<LoadScreen key="load" />, `load?truck=${truck}`],
    ] as const;
    for (const [view, path] of views) {
      const shown = own.show(view, path);
      await screen.findAllByRole("link");
      await settled();
      expect(document.body.textContent).not.toMatch(WORDS);
      expect(document.body.innerHTML).not.toContain("/storage-map/fetch");
      expect(
        screen.queryByRole("link", { name: WORDS }),
      ).not.toBeInTheDocument();
      shown.unmount();
    }
    // Somebody who kept the address lands on the start screen of the floor.
    show(truck);
    await waitFor(() => expect(address()).toBe("/floor"));
  });

  it("on: the floor, the plan and the truck lead to it", async () => {
    const { truck, world } = await open({ plan: "skip", fetch: "skip" });
    const floor = own.show(
      <FloorRows warehouseId={world.warehouseId} />,
      "floor",
    );
    const row = await screen.findByRole("link", { name: /^Fetch/ });
    expect(row).toHaveTextContent("Truck 1");
    expect(row).toHaveAttribute("href", `/storage-map/fetch?truck=${truck}`);
    floor.unmount();
    const plan = own.show(<PlanScreen />, `plan?truck=${truck}`);
    expect(
      await screen.findByRole("link", { name: "Ready to fetch" }),
    ).toHaveAttribute("href", `/storage-map/fetch?truck=${truck}`);
    plan.unmount();
    own.show(<LoadScreen />, `load?truck=${truck}`);
    expect(
      await screen.findByRole("link", { name: "Fetch to the waiting area" }),
    ).toBeVisible();
  });
});
