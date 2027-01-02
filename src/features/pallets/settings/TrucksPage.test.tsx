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
import { CODE } from "../../../../convex/model/authorization/featureRegistry";
import { TruckSettingsScreen } from "..";

/** To answer customers in LINE. */
const ANSWERS = [CODE.customerLine.read, CODE.customerLine.sendReply];
let own: PlanPageWorld;
const open = async (...[flow, grants]: Parameters<typeof planPage>) => {
  own = await planPage(flow, grants);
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
  const { container } = await open({ plan: "skip" }, ANSWERS);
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

it("just closes a truck of which nothing changed", async () => {
  await open({ plan: "skip" });
  await press(/^6 wheels/);
  await press("Save");
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull(),
  );
  await settled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(await sizes()).toBeUndefined();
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
  // Nothing of it changed, which is no mistake: it just closes.
  await press(/^Chai Express/);
  await press("Save");
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull(),
  );
  await settled();
  expect(screen.queryByRole("alert")).toBeNull();
  await press(/^Chai Express/);
  await press("Remove Chai Express");
  await waitFor(async () => expect(await carriers()).toHaveLength(1));
  expect(screen.queryByText("Chai Express")).toBeNull();
});

it("says that there are as many companies as it takes", async () => {
  own = await planPage({ plan: "skip" });
  const some = (count: number) =>
    own.world.t.run(async (ctx) => {
      const settings = (await ctx.db.query("stockSettings").first())!;
      const carriers = Array.from({ length: count }, (_, i) => ({
        ...{ id: `c-${i}`, name: `Company ${i}` },
      }));
      const trucks = { ...settings.trucks, carriers };
      await ctx.db.patch(settings._id, { trucks });
    });
  await some(19);
  own.show(<TruckSettingsScreen />, "settings/trucks");
  expect(await button("Add a company")).toBeVisible();
  expect(screen.queryByText("20 companies at most")).toBeNull();
  await own.meanwhile(() => some(20));
  expect(await screen.findByText("20 companies at most")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Add a company" })).toBeNull();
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

const since = async () => {
  const [settings] = (await own.world.rows(
    "stockSettings",
  )) as Doc<"stockSettings">[];
  return settings?.trucks?.askSince;
};
const WHO = "Only people who may answer customers in LINE can turn it on";

it("asks customers in LINE only once somebody switched it on", async () => {
  await open({}, ANSWERS);
  expect(await asks()).not.toBeChecked();
  expect(screen.queryByText(WHO)).toBeNull();
  const before = Date.now();
  fireEvent.click(await asks());
  await waitFor(async () =>
    expect(await since()).toBeGreaterThanOrEqual(before),
  );
  expect(await asks()).toBeChecked();
});

it("is switched on by who may answer customers, and off by anybody here", async () => {
  await open({ plan: "skip" });
  expect(await asks()).toBeDisabled();
  expect(screen.getByText(WHO)).toBeVisible();
  await own.meanwhile(() =>
    own.world.t.run(async (ctx) => {
      const settings = (await ctx.db.query("stockSettings").first())!;
      const trucks = { ...settings.trucks, askSince: 1 };
      await ctx.db.patch(settings._id, { trucks });
    }),
  );
  await waitFor(async () => expect(await asks()).toBeChecked());
  expect(screen.getByText(WHO)).toBeVisible();
  fireEvent.click(await asks());
  await waitFor(async () => expect(await since()).toBeUndefined());
  expect(await asks()).not.toBeChecked();
  expect(await asks()).toBeDisabled();
});

it("has the companies and the question also where the step is off", async () => {
  // One customer can have it on, and the page of a delivery leads here.
  await open({ arrive: "off" }, ANSWERS);
  expect(
    await screen.findByRole("heading", { name: "Delivery companies" }),
  ).toBeVisible();
  expect(await button("Add a company")).toBeEnabled();
  expect(await asks()).toBeEnabled();
});
