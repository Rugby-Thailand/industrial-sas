/** The code at the door and what its driver said, for our own people. */
import { screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";

import { refused } from "@tests/fixtures/live-convex";
import { atTheDoor } from "@tests/fixtures/driver-world";
import {
  address,
  button,
  nativeBack,
  planPage,
  press,
  settled,
} from "@tests/fixtures/plan-page";
import { day, type LoadId } from "@tests/fixtures/truck-world";
import { DRIVER_LIMITS } from "../../../../convex/model/stock/driver";
import type { ChosenFlow } from "../../../../convex/model/stock/flow";
import { EveningScreen, LoadScreen, TruckSettingsScreen } from "..";

/** The code as the camera of the driver reads it. */
const drawn = vi.hoisted(() => ({ value: "" }));
vi.mock("qrcode.react", () => ({
  QRCodeSVG: ({ value, title }: { value: string; title: string }) => {
    drawn.value = value;
    return <svg role="img" aria-label={title} />;
  },
}));

// The evening question reads its building from the address.
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

let own: Awaited<ReturnType<typeof atDoor>>;
const atDoor = async (flow?: ChosenFlow) => atTheDoor(await planPage(flow));
const open = async (flow?: ChosenFlow) => (own = await atDoor(flow));
afterEach(async () => {
  drawn.value = "";
  own.stopHistory();
  await settled();
  expect(refused).toEqual([]);
});

const load = (truckId?: LoadId) =>
  own.show(<LoadScreen />, truckId ? `load?truck=${truckId}` : "load");
const NEW = "Code for the driver's phone";
const YES = "Yes, truck leaves";
const secret = () => drawn.value.split("#")[1]!;
/** The picture of a code comes a moment after its frame. */
const picture = async () => {
  await screen.findByRole("img", { name: "Driver's own phone" });
  await waitFor(() => expect(drawn.value).not.toBe(""));
};
const note = (count: number) =>
  screen.findByRole("region", { name: `The driver took ${count}` });

describe("the code", () => {
  it("is not there until a business wants it", async () => {
    await open({});
    await own.rule(false);
    load();
    await button(/^Siam/);
    expect(screen.queryByRole("button", { name: NEW })).toBeNull();
    // Switched on in Settings, it is there at once.
    await own.meanwhile(() => own.rule(true));
    await button(NEW);
  });

  it("is made with one tap, opens the next truck, and is shown once", async () => {
    await open({});
    const { container } = load();
    await press(NEW);
    const dialog = await screen.findByRole("dialog", { name: "Next truck" });
    await picture();
    expect(drawn.value).toMatch(
      new RegExp(`^${window.location.origin}/driver/th#[\\w-]{43}$`),
    );
    const [code] = await own.codes();
    expect(within(dialog).getByText(`Code of ${code!.time}`)).toBeVisible();
    expect(await own.look(secret())).toMatchObject({ rev: 0, said: null });
    expect((await axe(container)).violations).toEqual([]);

    // Nobody can see it again: a second one is asked for, and ends the first.
    const first = secret();
    await press("Close");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await press(NEW);
    expect(
      await screen.findByText(/^A code of .+ is open, from .+ ends it\.$/),
    ).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
    await press("New code");
    await waitFor(() => expect(secret()).not.toBe(first));
    expect(await own.look(first)).toBeNull();
    expect(await own.look(secret())).not.toBeNull();
  });

  it("is taken away when it has ended", async () => {
    await open({});
    load();
    await press(NEW);
    await picture();
    await own.meanwhile(() => own.make());
    expect(await screen.findByText("This code has ended")).toBeVisible();
    expect(
      screen.queryByRole("img", { name: "Driver's own phone" }),
    ).toBeNull();
  });

  it("is of a planned truck, and there is none for one that is being filled", async () => {
    const { siam, s, plan, put } = await open({ plan: "skip" });
    const truck = await plan([[siam]]);
    const { unmount } = load(truck);
    await press(NEW);
    await screen.findByRole("dialog", { name: "Truck 1" });
    await picture();
    expect(await own.codes()).toMatchObject([{ truckId: truck, no: 1 }]);
    unmount();
    const other = await put([s[0]!], { anyway: ["ON_A_PLAN"] });
    load(other);
    await button(/Truck leaves with 1/);
    expect(screen.queryByRole("button", { name: NEW })).toBeNull();
  });

  it("is not there for a truck of a later day, nor where all is scanned", async () => {
    const { siam, hana } = await open({ plan: "skip" });
    const later = await own.plan([[siam]], { leavesOn: day(1) });
    const { unmount } = load(later);
    await button(/^Siam/);
    await waitFor(async () => expect((await own.offers()).on).toBe(true));
    expect(screen.queryByRole("button", { name: NEW })).toBeNull();
    // It goes today after all.
    await own.meanwhile(() => own.save({ leavesOn: day() }, later));
    await button(NEW);
    unmount();
    load(await own.plan([[hana]]));
    await button(NEW);
    await own.meanwhile(() => own.steps({ scan: "must" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: NEW })).toBeNull(),
    );
  });

  it("says why there is none", async () => {
    await open({ plan: "skip" });
    // As many as one person may have open, each for a planned truck.
    for (let i = 0; i < DRIVER_LIMITS.ofPerson; i++) {
      const job = await own.newJob(`FO-1${i}`, "Siam", { ordered: 400 });
      await own.make(await own.plan([[job]]));
    }
    load();
    await press(NEW);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^You have 10 open codes already/,
    );
    expect(await button("New code")).toBeEnabled();
  });
});

describe("what the driver said", () => {
  it("is on top of the page, and leaves with one yes", async () => {
    const { s, h } = await open({});
    const code = await own.make();
    const { container } = load();
    await button(/^Siam/);
    expect(screen.queryByRole("button", { name: YES })).toBeNull();
    await own.meanwhile(() => own.says(code, [...s, h[0]!]));
    const panel = await note(4);
    expect(panel).toHaveTextContent(/code of \d\d:\d\d/);
    await press("Show which");
    const [first] = await own.numbers(s);
    expect(within(panel).getByText(first!)).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
    expect(await own.sendings()).toEqual([]);

    await press(YES);
    await screen.findByRole("heading", { name: "Truck left" });
    const left = await own.sendings();
    expect(
      left.map(({ to, pallets }) => `${to} ${pallets.length}`).sort(),
    ).toEqual(["Hana 1", "Siam 3"]);
    expect(await own.look(code)).toBeNull();
    const [sent] = await own.world.rows("stockShipments");
    expect(address()).toBe(`/load?truck=${sent!._id}`);
    // Back is the page where somebody said yes.
    await nativeBack();
    expect(address()).toBe("/load");
    await button(/^Hana/);
    expect(screen.queryByRole("button", { name: YES })).toBeNull();
  });

  it("stays when a pallet may not leave, and says which and why", async () => {
    const { s } = await open({});
    const code = await own.make();
    await own.says(code, s);
    load();
    await note(3);
    await own.hold([s[1]!]);
    await press(YES);
    const [held] = await own.numbers([s[1]!]);
    expect(await screen.findByRole("alert")).toHaveTextContent(held!);
    expect(await own.sendings()).toEqual([]);
    expect(await own.world.rows("stockShipments")).toEqual([]);
    // The driver leaves it here, and what was wrong is no longer said.
    await own.meanwhile(() => own.says(code, [s[0]!, s[2]!]));
    await note(2);
    expect(screen.queryByRole("alert")).toBeNull();
    await press(YES);
    await screen.findByRole("heading", { name: "Truck left" });
  });

  it("asks once about what may be right, and takes it along", async () => {
    const { world, siam, hana, s, h } = await open({});
    for (const id of [siam, hana]) {
      const { customerId } = (await world.get(id))!;
      await world.t.run((ctx) => ctx.db.patch(customerId, { signColour: 3 }));
    }
    await own.says(await own.make(), [s[0]!, h[0]!]);
    load();
    await press(YES);
    await press("Take it along, truck leaves");
    await screen.findByRole("heading", { name: "Truck left" });
    expect(await own.sendings()).toHaveLength(2);
  });

  it("says of goods for another day which day, folded up as well, and asks", async () => {
    const { siam, s, h } = await open({});
    await own.says(await own.make(), [s[0]!, s[1]!, h[0]!]);
    load();
    const panel = await note(3);
    const later = day(9);
    const text = new Intl.DateTimeFormat("en", {
      ...{ weekday: "short", day: "numeric", month: "short", timeZone: "UTC" },
    }).format(new Date(later));
    expect(panel).not.toHaveTextContent(/ for /);
    await own.meanwhile(() => own.changeJob(siam, { deliveryOn: later }));
    await waitFor(() => expect(panel).toHaveTextContent(`2 for ${text}`));
    await press("Show which");
    const [first, other] = await own.numbers([s[0]!, h[0]!]);
    const row = (number: string) => within(panel).getByText(number).parentNode;
    expect(row(first!)).toHaveTextContent(`· ${text}`);
    expect(row(other!)).toHaveTextContent(new RegExp(`^${other}$`));
    await press(YES);
    expect(await screen.findByRole("alert")).toHaveTextContent("is for Siam, ");
    expect(await own.sendings()).toEqual([]);
    await press("Take it along, truck leaves");
    await screen.findByRole("heading", { name: "Truck left" });
  });

  it("is only told what is wrong when the loading order is a must", async () => {
    const { siam, hana, s, h, plan } = await open({
      ...{ plan: "skip", order: "must" },
    });
    // Siam is the last stop and goes in first.
    const truck = await plan([[hana], [siam]]);
    const code = await own.make(truck);
    await own.says(code, [h[0]!]);
    load(truck);
    await press(YES);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /goes in later\. 3 pallets for Siam first$/,
    );
    expect(
      screen.queryByRole("button", { name: "Take it along, truck leaves" }),
    ).toBeNull();
    // It was so: the driver says them as well, and nothing is wrong any more.
    await own.meanwhile(() => own.says(code, [...s, h[0]!]));
    await note(4);
    await press(YES);
    await screen.findByRole("heading", { name: "Truck left" });
  });

  it("is too many for the plan: which one, no way around it, and no puts it right", async () => {
    const { siam, s, plan } = await open({ plan: "skip" });
    const truck = await plan([[[siam, 1]]]);
    const code = await own.make(truck);
    // The phone waits with so many. Another one sent them all the same.
    await own.says(code, [s[0]!, s[2]!]);
    load(truck);
    await note(2);
    await press(YES);
    const [, , third] = await own.numbers(s);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `${third} is too many: only 1 pallet of FO-1 goes with this truck`,
    );
    expect(
      screen.queryByRole("button", { name: "Take it along, truck leaves" }),
    ).toBeNull();
    expect(await own.sendings()).toEqual([]);
    await press("No, that is wrong");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: YES })).toBeNull(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    await own.meanwhile(() => own.says(code, [s[2]!]));
    await note(1);
    await press(YES);
    await screen.findByRole("heading", { name: "Truck left" });
    expect(await own.sendings()).toMatchObject([{ pallets: [s[2]] }]);
  });

  it("is thrown away with no, and can be said again", async () => {
    const { s } = await open({});
    const code = await own.make();
    await own.says(code, s);
    load();
    await note(3);
    await press("No, that is wrong");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: YES })).toBeNull(),
    );
    expect(await own.look(code)).toMatchObject({ said: null });
    await own.meanwhile(() => own.says(code, [s[0]!]));
    await note(1);
  });

  it("changed while somebody said yes: nothing leaves before it is read again", async () => {
    const { s } = await open({});
    const code = await own.make();
    await own.says(code, s);
    load();
    await note(3);
    await own.says(code, [s[0]!]);
    await press(YES);
    expect(
      await screen.findByText(
        "The driver has just changed this. Look at it again",
      ),
    ).toBeVisible();
    await note(1);
    expect(await own.sendings()).toEqual([]);
  });

  it("of a planned truck shows on every truck of the building, with its number", async () => {
    const { siam, hana, s, h, plan, put } = await open({ plan: "skip" });
    const truck = await plan([[siam]]);
    const other = await plan([[hana]]);
    await put([s[0]!], { shipmentId: truck });
    await own.says(await own.make(truck), [s[1]!, s[2]!]);
    load(other);
    const panel = await note(2);
    expect(panel).toHaveTextContent("Truck 1");
    expect(panel).toHaveTextContent(
      "1 more is on the truck already, and leaves with it",
    );
    await press(YES);
    await screen.findByRole("heading", { name: "Truck left" });
    expect(address()).toBe(`/load?truck=${truck}`);
    expect(await own.sendings()).toMatchObject([{ pallets: { length: 3 } }]);
    await nativeBack();
    expect(address()).toBe(`/load?truck=${other}`);
    expect(h).toHaveLength(2);
  });

  it("is looked at again when the truck was filled meanwhile", async () => {
    const { siam, hana, s, h, plan, put } = await open({ plan: "skip" });
    const truck = await plan([[siam], [hana]]);
    await own.says(await own.make(truck), [s[0]!]);
    load(truck);
    await note(1);
    // The page does not know it yet.
    await put([h[0]!], { shipmentId: truck });
    await put([s[0]!], { shipmentId: truck, pieces: 100 });
    await press(YES);
    expect(
      await screen.findByText(
        "What is on the truck has just changed. Look at it again",
      ),
    ).toBeVisible();
    expect(await own.sendings()).toEqual([]);
    await own.meanwhile(async () => {});
    const panel = await note(1);
    expect(panel).toHaveTextContent("1 more is on the truck already");
    expect(panel).toHaveTextContent("1 of them goes only in part");
    await press("Show which");
    expect(panel).toHaveTextContent("only 100 of it");
    await press(YES);
    await screen.findByRole("heading", { name: "Truck left" });
    expect(await own.sums(siam)).toMatchObject({ left: 100 });
  });

  it("can be read by somebody who may not load, and not answered", async () => {
    await open({});
    await own.says(await own.make(), own.s);
    own.mayDo();
    load();
    await note(3);
    expect(screen.queryByRole("button", { name: YES })).toBeNull();
    expect(screen.queryByRole("button", { name: NEW })).toBeNull();
  });

  it("is on top of the evening question too, and the answer stays there", async () => {
    const { s } = await open({});
    await own.says(await own.make(), s);
    own.show(<EveningScreen />, `evening?building=${own.buildingId}`);
    await note(3);
    await press(YES);
    expect(
      await screen.findByText("The truck left with 3 pallets"),
    ).toBeVisible();
    const [sent] = await own.world.rows("stockShipments");
    expect(
      screen.getByRole("link", { name: "Show the truck" }),
    ).toHaveAttribute("href", `/storage-map/load?truck=${sent!._id}`);
  });
});

it("is switched on and off in the settings of the trucks", async () => {
  await open({});
  await own.rule(false);
  own.show(<TruckSettingsScreen />, "settings/trucks");
  const toggle = await screen.findByRole("switch", {
    name: "Drivers use their own phone",
  });
  expect(toggle).not.toBeChecked();
  expect(
    screen.getByText(
      "A code at the door, no login. The driver sees the names of the customers of that truck. Without a planned truck: of everybody whose goods are due",
    ),
  ).toBeVisible();
  toggle.click();
  await waitFor(async () => {
    const [settings] = await own.world.rows("stockSettings");
    expect(settings).toMatchObject({ trucks: { driver: true } });
  });
  // Where all is scanned it does nothing, and says why.
  await own.meanwhile(() => own.steps({ scan: "must" }));
  expect(
    await screen.findByText(
      "Does nothing now: here every pallet has to be scanned, and a driver cannot do that",
    ),
  ).toBeVisible();
});
