/** The sizes of the trucks, on the real functions of the server. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { afterEach, expect, it } from "vitest";

import { refused } from "@tests/fixtures/live-convex";
import {
  button,
  planPage,
  press,
  settled,
  type PlanPageWorld,
} from "@tests/fixtures/plan-page";
import type { Doc } from "../../../../convex/_generated/dataModel";
import { TruckSettingsScreen } from "..";

let own: PlanPageWorld;
const open = async (flow: Parameters<typeof planPage>[0]) => {
  own = await planPage(flow);
  return own.show(<TruckSettingsScreen />, "settings/trucks");
};
afterEach(async () => {
  own.stopHistory();
  await settled();
  expect(refused).toEqual([]);
});
const sizes = async () => {
  const [settings] = (await own.world.rows(
    "stockSettings",
  )) as Doc<"stockSettings">[];
  return settings?.trucks?.sizes?.map(
    ({ name, pallets, kg }) => `${name ?? "-"} ${pallets} ${kg ?? "-"}`,
  );
};
const type = async (label: RegExp, value: string) =>
  fireEvent.change(await screen.findByRole("textbox", { name: label }), {
    target: { value },
  });

it("changes, adds and removes a truck, and never waits for a save", async () => {
  const { container } = await open({ plan: "skip" });
  const list = async () =>
    within(
      (await screen.findByRole("heading", { name: "Your trucks" }))
        .parentElement!,
    )
      .getAllByRole("listitem")
      .map((row) => row.textContent);
  expect(await list()).toHaveLength(3);
  const letThrough = own.holdWrites();
  await press(/^4 wheels/);
  await type(/^Name/, "Pickup");
  await type(/^Pallets/, "2");
  await type(/^Tonnes/, "");
  expect((await axe(container)).violations).toEqual([]);
  await press("Save");
  expect(await button(/^Pickup/)).toHaveTextContent("2 pallets");
  // The first save still runs: nothing is switched off, and this goes after it.
  await press("Add a truck");
  await press("Save");
  expect(await screen.findByText("Give it a name")).toBeVisible();
  expect(screen.getByText("Enter 1 to 50")).toBeVisible();
  await type(/^Name/, "Trailer");
  await type(/^Pallets/, "24");
  await type(/^Tonnes/, "25");
  await press("Save");
  for (const toggle of screen.getAllByRole("switch"))
    expect(toggle).toBeEnabled();
  expect(await button(/^Trailer/)).toHaveTextContent("24 pallets, 25 t");
  await letThrough();
  await waitFor(async () =>
    expect(await sizes()).toEqual([
      ...["Pickup 2 -", "- 10 5000", "- 10 14000", "Trailer 24 25000"],
    ]),
  );
  await press(/^Trailer/);
  await press("Remove Trailer");
  await waitFor(async () => expect(await sizes()).toHaveLength(3));
  expect(await list()).toHaveLength(3);
});

it("shows no sizes while trucks are not planned", async () => {
  await open({});
  expect(await screen.findByText("Ask what left today")).toBeVisible();
  await settled();
  expect(screen.queryByRole("heading", { name: "Your trucks" })).toBeNull();
});

it("only shows them to somebody who may not change them", async () => {
  own = await planPage({ plan: "skip" });
  own.mayDo("handleGoods");
  own.show(<TruckSettingsScreen />, "settings/trucks");
  expect(await screen.findByText("4 wheels")).toBeVisible();
  expect(screen.queryByRole("button", { name: /wheels/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add a truck" })).toBeNull();
});
