/** Loading a truck the office planned, on the real functions of the server. */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { axe } from "jest-axe";
import { afterEach, describe, expect, it } from "vitest";

import { refused } from "@tests/fixtures/live-convex";
import {
  address,
  button,
  nativeBack,
  planPage,
  press,
  settled,
  type PlanPageWorld,
} from "@tests/fixtures/plan-page";
import { day, type LoadId, type PalletId } from "@tests/fixtures/truck-world";
import { LoadScreen } from ".";

let own: PlanPageWorld;
const open = async (flow: Parameters<typeof planPage>[0]) => {
  own = await planPage(flow);
  return own;
};
afterEach(async () => {
  own.stopHistory();
  await settled();
  expect(refused).toEqual([]);
});

const load = (truckId?: LoadId) =>
  own.show(<LoadScreen />, truckId ? `load?truck=${truckId}` : "load");
const codeOf = async (id: PalletId) => (await own.world.get(id))!.code;
const onTruck = async () =>
  (await own.world.rows("stockShipmentPallets")).flatMap(
    ({ palletId, loadedAt }) => (loadedAt === undefined ? [] : [palletId]),
  );
const areOn = (...ids: PalletId[]) =>
  waitFor(async () => {
    const on = await onTruck();
    expect([...on].sort()).toEqual([...ids].sort());
  });
/** Later than a double tap, and once somebody can have seen what is asked. */
const answer = async (name: string | RegExp) => {
  await act(() => new Promise((resolve) => setTimeout(resolve, 620)));
  await press(name);
};
/** The customers from top to bottom: the order in which they go in. */
const rowsShown = () =>
  screen
    .getAllByRole("button", { name: /^(Siam|Hana|Mali)/ })
    .map((row) => /^(Siam|Hana|Mali)/.exec(row.textContent)![1])
    .join(", ");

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

describe("a planned truck", () => {
  it("fills from the last stop to the first, and leaves", async () => {
    const { siam, hana, mali, s, h, m, plan } = await open({
      ...{ plan: "skip", order: "skip" },
    });
    const truck = await plan([[siam], [hana], [[mali, 1]]]);
    const { container } = load();
    await press(/^Truck 1/);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Load truck 1" }),
    ).toBeVisible();
    expect(address()).toBe(`/load?truck=${truck}`);
    expect(await screen.findByText("Next: Mali")).toBeVisible();
    expect(rowsShown()).toBe("Mali, Hana, Siam");
    expect((await axe(container)).violations).toEqual([]);

    // The first stop too early: nothing of it is on.
    await press(/^Siam/);
    const early = await screen.findByRole("alert");
    expect(early).toHaveTextContent("Too early");
    expect(early).toHaveTextContent("Mali goes in first");
    expect((await axe(container)).violations).toEqual([]);
    await answer("Put it aside");
    expect(await onTruck()).toEqual([]);

    await press(/^Mali/);
    expect(await screen.findByText("Next: Hana")).toBeVisible();
    await areOn(...m);
    await press(/^Hana/);
    expect(await screen.findByText("Next: Siam")).toBeVisible();
    await press(/^Siam/);
    expect(await screen.findByText("All 6 are on")).toBeVisible();
    await areOn(...m, ...h, ...s);
    await press("Truck leaves with 6");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Truck left" }),
    ).toBeVisible();
    expect((await own.sendings()).map(({ to }) => to).sort()).toEqual([
      ...["Hana", "Mali", "Siam"],
    ]);
    expect((await own.world.get(truck))!.status).toBe("SENT");
  });

  it("takes one that is too early where the order can be skipped", async () => {
    const { siam, hana, s, plan } = await open({
      ...{ plan: "skip", order: "skip" },
    });
    load(await plan([[siam], [hana]]));
    await press(/^Siam/);
    await answer("Load it anyway");
    await areOn(...s);
    expect(await screen.findByText("Next: Hana")).toBeVisible();
    // The answer has to be here: Back waits for a save that still runs.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    // Back leaves the page, and is no step into the question again.
    await nativeBack();
    expect(address()).toBe("/jobs");
  });

  it("does not take one that is too early where the order must be", async () => {
    const { siam, hana, h, plan } = await open({
      ...{ plan: "must", order: "must" },
    });
    load(await plan([[siam], [hana]]));
    await press(/^Siam/);
    expect(await screen.findByText("Too early")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Load it anyway" })).toBeNull();
    await answer("Put it aside");
    await press(/^Hana/);
    await areOn(...h);
  });

  it("stops a pallet of another truck in red", async () => {
    const { siam, hana, mali, s, h, m, plan } = await open({
      ...{ plan: "skip", order: "skip" },
    });
    const first = await plan([[siam], [hana]]);
    await plan([[mali]]);
    load(first);
    expect(await screen.findByText("Next: Hana")).toBeVisible();
    // Only what goes on this truck is offered.
    expect(rowsShown()).toBe("Hana, Siam");
    gun(await codeOf(m[0]!));
    expect(await screen.findByText("Not this truck")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveFocus();
    await answer("Put it back");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await onTruck()).toEqual([]);
    gun(await codeOf(h[0]!));
    await areOn(h[0]!);
    gun(await codeOf(s[0]!));
    expect(await screen.findByText("Too early")).toBeVisible();
  });

  it("asks before it leaves without what is not here yet", async () => {
    const { mali, hana, h, m, plan } = await open({
      ...{ plan: "skip", order: "off" },
    });
    load(await plan([[mali], [hana]]));
    expect(await screen.findByText("5 pallets to go")).toBeVisible();
    await press(/^Hana/);
    await press(/^Mali/);
    await areOn(...h, ...m);
    await press("Truck leaves with 3");
    expect(
      await screen.findByText(
        "2 pallets are not here yet. Does the truck leave without them?",
      ),
    ).toBeVisible();
    await nativeBack();
    expect(screen.queryByText(/Does the truck leave/)).toBeNull();
    expect(await own.sendings()).toEqual([]);
    await answer("Truck leaves with 3");
    await answer("Yes, it leaves now");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Truck left" }),
    ).toBeVisible();
    // What was not here is free for another truck.
    await plan([[mali]]);
    expect((await own.view()).trucks).toHaveLength(1);
  });

  it("takes off what is not planned for it any more", async () => {
    const { siam, hana, s, h, plan } = await open({ plan: "skip" });
    const truck = await plan([[siam], [hana]]);
    await own.put([...h, s[0]!], { shipmentId: truck });
    load(truck);
    expect(await button("Truck leaves with 3")).toBeEnabled();
    await own.meanwhile(() => own.changeJob(siam, { deliveryOn: day(2) }));
    expect(
      await screen.findByText("Not for this truck any more"),
    ).toBeVisible();
    await answer("Put it back");
    await areOn(...h);
    expect(await button("Truck leaves with 2")).toBeEnabled();
  });

  it("answers what is asked before a stop that comes meanwhile", async () => {
    const { siam, hana, s, h, plan } = await open({
      ...{ plan: "skip", order: "skip" },
    });
    const truck = await plan([[siam], [hana]]);
    await own.put([h[0]!], { shipmentId: truck });
    load(truck);
    await press(/^Siam/);
    expect(await screen.findByText("Too early")).toBeVisible();
    await own.meanwhile(() => own.changeJob(hana, { deliveryOn: day(2) }));
    expect(screen.getByText("Too early")).toBeVisible();
    await answer("Load it anyway");
    expect(
      await screen.findByText("Not for this truck any more"),
    ).toBeVisible();
    await answer("Put it back");
    await areOn(...s);
  });
});

describe("a truck that nobody planned", () => {
  it("asks once before it takes what another truck needs", async () => {
    const { siam, s, plan } = await open({ plan: "skip" });
    await plan([[siam]]);
    load();
    fireEvent.click(await button(new RegExp(await codeOf(s[0]!))));
    expect(
      await screen.findByRole("heading", { name: "Planned for truck 1" }),
    ).toBeVisible();
    await answer("Leave it here");
    expect(await onTruck()).toEqual([]);
    fireEvent.click(await button(new RegExp(await codeOf(s[0]!))));
    await answer("Take it along");
    await areOn(s[0]!);
  });

  it("is not there where every truck must be planned", async () => {
    const { siam, plan } = await open({ plan: "must" });
    const { unmount } = load();
    expect(await screen.findByText("No truck is planned")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Siam/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /what goes on/ })).toBeNull();
    unmount();
    await plan([[siam]]);
    await own.meanwhile(async () => {});
    load();
    expect(
      await screen.findByRole("heading", { name: "Choose the truck" }),
    ).toBeVisible();
    await press(/^Truck 1/);
    expect(await button(/^Siam/)).toBeEnabled();
  });

  it("forgets what it asked once every truck must be planned", async () => {
    const { siam, s, plan, steps } = await open({ plan: "skip" });
    await plan([[siam]]);
    load();
    fireEvent.click(await button(new RegExp(await codeOf(s[0]!))));
    expect(
      await screen.findByRole("heading", { name: "Planned for truck 1" }),
    ).toBeVisible();
    await waitFor(() => expect(address()).not.toBe("/load"));
    await own.meanwhile(() => steps({ plan: "must" }));
    expect(
      await screen.findByRole("heading", { name: "Choose the truck" }),
    ).toBeVisible();
    await waitFor(() => expect(address()).toBe("/load"));
    // The question is no step any more that Back would go through.
    await nativeBack();
    expect(address()).toBe("/jobs");
  });

  it("says nothing of plans while both steps are off", async () => {
    const { siam, s, plan, steps } = await open({ plan: "skip" });
    await plan([[siam]]);
    await steps({ plan: "off", order: "off" });
    load();
    await press(/^Siam/);
    await areOn(...s);
    expect(await button("Truck leaves with 3")).toBeEnabled();
    expect(screen.queryByText(/plan|stop \d|Truck 1/i)).toBeNull();
    expect(screen.queryByRole("img", { name: /on the truck$/ })).toBeNull();
  });
});
