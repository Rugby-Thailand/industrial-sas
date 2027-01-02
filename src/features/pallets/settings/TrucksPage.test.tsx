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

const carriers = async () => {
  const [settings] = (await own.world.rows(
    "stockSettings",
  )) as Doc<"stockSettings">[];
  return settings?.trucks?.carriers?.map(({ id: _, ...carrier }) => carrier);
};

it("keeps who drives the trucks, and which one they use most", async () => {
  const { container } = await open({});
  await press("Add a company");
  // The first one is most likely the usual one.
  expect(
    await screen.findByRole("checkbox", {
      name: "Most trucks go with this one",
    }),
  ).toBeChecked();
  await type(/^Hours/, "400");
  await type(/^Their page/, "http://track.example.com/{number}");
  await press("Save");
  expect(await screen.findByText("Give it a name")).toBeVisible();
  expect(screen.getByText("Enter whole hours from 1 to 336")).toBeVisible();
  expect(screen.getByText("Start with https://")).toBeVisible();
  expect((await axe(container)).violations).toEqual([]);
  await type(/^Name/, "Chai Express");
  await type(/^Hours/, "24");
  await type(/^Their page/, "https://track.example.com/{number}");
  await press("Save");
  expect(await button(/^Chai Express/)).toHaveTextContent(
    /24 hours · has a page.*Usual/,
  );

  await press("Add a company");
  await type(/^Name/, "chai express ");
  await press("Save");
  // Nobody could tell the two apart.
  expect(await screen.findByText("This name is taken")).toBeVisible();
  await type(/^Name/, "Our own driver");
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Most trucks go with this one" }),
  );
  await press("Save");
  expect(await button(/^Our own driver/)).toHaveTextContent(/Usual/);
  expect(await button(/^Chai Express/)).not.toHaveTextContent(/Usual/);
  const page = "https://track.example.com/{number}";
  await waitFor(async () =>
    expect(await carriers()).toEqual([
      { name: "Chai Express", page, hours: 24 },
      { name: "Our own driver", usual: true },
    ]),
  );
  await press(/^Chai Express/);
  await press("Remove Chai Express");
  await waitFor(async () => expect(await carriers()).toHaveLength(1));
  expect(screen.queryByText("Chai Express")).toBeNull();
});

it("only shows who drives to somebody who may not change it", async () => {
  own = await planPage({ plan: "skip" });
  await own.world.t.run(async (ctx) => {
    const settings = await ctx.db.query("stockSettings").first();
    const trucks = {
      ...settings!.trucks,
      carriers: [
        { id: "chai", name: "Chai Express", hours: 24, usual: true as const },
      ],
    };
    await ctx.db.patch(settings!._id, { trucks });
  });
  own.mayDo("handleGoods");
  own.show(<TruckSettingsScreen />, "settings/trucks");
  expect(await screen.findByText("Chai Express")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Chai Express/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add a company" })).toBeNull();
});

const asks = () =>
  screen.findByRole("switch", { name: "Ask the customer in LINE" });

it("asks customers in LINE only once somebody switched it on", async () => {
  await open({});
  expect(await asks()).not.toBeChecked();
  fireEvent.click(await asks());
  await waitFor(async () => {
    const [settings] = (await own.world.rows(
      "stockSettings",
    )) as Doc<"stockSettings">[];
    expect(settings?.trucks).toMatchObject({ ask: true });
  });
  expect(await asks()).toBeChecked();
});

it("asks for no company where nobody follows what left", async () => {
  await open({ arrive: "off" });
  expect(await screen.findByText("Ask what left today")).toBeVisible();
  await settled();
  expect(
    screen.queryByRole("heading", { name: "Delivery companies" }),
  ).toBeNull();
  expect(screen.queryByText("Ask the customer in LINE")).toBeNull();
});
