/** The plan of the trucks on the real functions, as the office uses it. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
import { day } from "@tests/fixtures/truck-world";
import { JobsScreen, PlanScreen } from ".";

let own: PlanPageWorld;
beforeEach(async () => {
  own = await planPage({ plan: "skip", order: "skip" });
});
afterEach(async () => {
  own.stopHistory();
  await settled();
  expect(refused).toEqual([]);
});

const list = () => own.show(<PlanScreen />, "plan");
const openTruck = (truckId: string) =>
  own.show(<PlanScreen />, `plan?truck=${truckId}`);
/** "Siam 3 pallets, Hana 2 pallets", in the order of the page. */
const order = async () => {
  const stops = await screen.findByRole("list", { name: "Stops" });
  return within(stops)
    .getAllByText(/^Stop \d,$/)
    .map((stop) => stop.parentElement!.textContent.replace(/^Stop \d, /, ""))
    .join(", ");
};
const ordered = (text: string) =>
  waitFor(async () => expect(await order()).toBe(text));
const saved = (truckId: string, text: string) =>
  waitFor(async () => expect(await own.told(truckId)).toBe(text));
const tick = async (name: RegExp) =>
  fireEvent.click(await screen.findByRole("checkbox", { name }));

describe("the trucks that are planned", () => {
  it("begins with the jobs that go, in the order they were tapped", async () => {
    const { container } = list();
    expect(await screen.findByText("No truck is planned")).toBeVisible();
    await press("New truck");
    expect(address()).toBe("/plan?truck=new");
    expect(await button("Tap the jobs that go")).toBeDisabled();
    await tick(/Hana/);
    await tick(/Siam/);
    expect(screen.getByText("5 pallets chosen")).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
    await press("Put 2 jobs on the truck");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Truck 1" }),
    ).toBeVisible();
    await ordered("Hana, Siam");
    const [truck] = (await own.view()).trucks;
    expect(address()).toBe(`/plan?truck=${truck!.id}`);
    await saved(truck!.id, "Hana 2, Siam 3");
    // The smallest one that takes them.
    expect(screen.getByRole("radio", { name: "6" })).toBeChecked();
    expect((await axe(container)).violations).toEqual([]);

    await nativeBack();
    expect(address()).toBe("/plan");
    await press(/^Truck 1/);
    await ordered("Hana, Siam");
    await nativeBack();
    await nativeBack();
    expect(address()).toBe("/jobs");
  });

  it("asks before what was chosen is thrown away", async () => {
    const truck = await own.plan([[own.siam]]);
    openTruck(truck);
    await press("Add jobs");
    await tick(/Hana/);
    await nativeBack();
    expect(await screen.findByRole("dialog")).toBeVisible();
    await press(/discard/i);
    await ordered("Siam");
    await press("Add jobs");
    // What is on this truck already is not offered again.
    expect(screen.queryByRole("checkbox", { name: /Siam/ })).toBeNull();
    await tick(/Mali/);
    await press("Put 1 job on the truck");
    await ordered("Siam, Mali");
    await saved(truck, "Siam 3, Mali 3");
    expect(address()).toBe(`/plan?truck=${truck}`);
  });
});

describe("the order of the stops", () => {
  it("changes by one arrow, at once, also while it saves", async () => {
    const { siam, hana, mali } = own;
    const truck = await own.plan([[siam], [hana], [mali]]);
    openTruck(truck);
    await ordered("Siam, Hana, Mali");
    // The first stop cannot be earlier.
    expect(
      screen.queryByRole("button", { name: "Siam one stop earlier" }),
    ).toBeNull();
    const letThrough = own.holdWrites();
    const arrow = await button("Mali one stop earlier");
    arrow.focus();
    fireEvent.click(arrow);
    expect(await order()).toBe("Siam, Mali, Hana");
    expect(screen.getByText("Mali, Stop 2")).toBeInTheDocument();
    // Whoever uses the keyboard goes on with the same stop.
    expect(await button("Mali one stop earlier")).toHaveFocus();
    await press("Mali one stop earlier");
    expect(await order()).toBe("Mali, Siam, Hana");
    expect(document.activeElement).toHaveTextContent(/Mali/);
    await letThrough();
    await saved(truck, "Mali 3, Siam 3, Hana 2");
    await ordered("Mali, Siam, Hana");
  });

  it("keeps the jobs that were put on a moment before", async () => {
    const { siam, hana } = own;
    const truck = await own.plan([[siam], [hana]]);
    openTruck(truck);
    await ordered("Siam, Hana");
    const letThrough = own.holdWrites();
    await press("Add jobs");
    await tick(/Mali/);
    await press("Put 1 job on the truck");
    await press("Hana one stop earlier");
    await letThrough();
    await ordered("Hana, Siam, Mali");
    await saved(truck, "Hana 2, Siam 3, Mali 3");
  });

  it("loses nothing when a tap comes the moment the stops are back", async () => {
    const { siam, hana } = own;
    const truck = await own.plan([[siam], [hana]]);
    openTruck(truck);
    await ordered("Siam, Hana");
    await press("Add jobs");
    await tick(/Mali/);
    const watch = new MutationObserver(() => {
      const earlier = screen.queryByRole("button", {
        name: "Hana one stop earlier",
      });
      if (!earlier) return;
      watch.disconnect();
      fireEvent.click(earlier);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await press("Put 1 job on the truck");
    await saved(truck, "Hana 2, Siam 3, Mali 3");
    await ordered("Hana, Siam, Mali");
  });

  it("says so when somebody else changed the truck first", async () => {
    const { siam, hana, mali } = own;
    const truck = await own.plan([[siam], [hana]]);
    openTruck(truck);
    await ordered("Siam, Hana");
    const letThrough = own.holdWrites();
    await press("Hana one stop earlier");
    await own.save({ stops: [[siam], [hana], [mali]] }, truck);
    await letThrough();
    expect(await screen.findByRole("alert")).toHaveTextContent(/changed/i);
    await own.meanwhile(async () => {});
    // The other change stands, and the next tap is about it.
    await ordered("Siam, Hana, Mali");
    await press("Hana one stop earlier");
    await saved(truck, "Hana 2, Siam 3, Mali 3");
  });
});

describe("what goes along", () => {
  it("says by how many it does not fit, and what helps", async () => {
    const { siam, hana, mali } = own;
    const truck = await own.plan([[siam], [hana], [mali]], { sizeId: "10" });
    openTruck(truck);
    expect(await screen.findByText("8 / 10")).toBeVisible();
    fireEvent.click(await screen.findByRole("radio", { name: "4" }));
    expect(await screen.findByText("5 pallets do not fit")).toBeVisible();
    await press("Take 6 wheels");
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "6" })).toBeChecked(),
    );
    await waitFor(() => expect(screen.queryByText(/do not fit/)).toBeNull());
    fireEvent.click(await screen.findByRole("radio", { name: "4" }));
    await press("Leave 5 out");
    await ordered("Siam");
    await saved(truck, "Siam 3");
    expect(screen.queryByText(/do not fit/)).toBeNull();
  });

  it("takes some pallets of a job, or takes the job off", async () => {
    const { siam, hana } = own;
    const truck = await own.plan([[siam], [hana]]);
    openTruck(truck);
    await press(/Stop 1, Siam/);
    const pallets = await screen.findByRole("textbox", { name: /^FO-1/ });
    expect(pallets).toHaveValue("3");
    fireEvent.change(pallets, { target: { value: "2" } });
    await saved(truck, "Siam 2, Hana 2");
    expect(await screen.findByText(/2 of 3/)).toBeVisible();
    // All of it is "the rest" again, also when more is ordered.
    fireEvent.change(pallets, { target: { value: "3" } });
    await saved(truck, "Siam 3, Hana 2");
    expect((await own.truckOf(truck)).stops[0]!.jobs[0]!.fixed).toBeNull();
    await press("Take FO-1 off this truck");
    await ordered("Hana");
    await saved(truck, "Hana 2");
  });

  it("says once that a job left because its day moved", async () => {
    const { siam, hana } = own;
    const truck = await own.plan([[siam], [hana]]);
    openTruck(truck);
    await ordered("Siam, Hana");
    await own.meanwhile(() => own.changeJob(siam, { deliveryOn: day(3) }));
    await ordered("Hana");
    expect(screen.getByText(/^FO-1, Siam left this truck/)).toBeVisible();
    await press("OK");
    await waitFor(() =>
      expect(screen.queryByText(/left this truck/)).toBeNull(),
    );
    expect((await own.truckOf(truck)).moved).toEqual([]);
  });

  it("is cancelled after a question, and the jobs are free again", async () => {
    const truck = await own.plan([[own.siam]]);
    list();
    await press(/^Truck 1/);
    await press("Cancel this truck");
    expect(
      await screen.findByRole("heading", { name: "Cancel Truck 1?" }),
    ).toHaveFocus();
    await press("Cancel the truck");
    expect(await screen.findByText("No truck is planned")).toBeVisible();
    expect((await own.world.get(truck))!.status).toBe("CANCELLED");
    await waitFor(() => expect(address()).toBe("/plan"));
    // Nobody is told about the truck they cancelled themselves.
    expect(screen.queryByText("This truck is cancelled")).toBeNull();
    await nativeBack();
    expect(address()).toBe("/jobs");
  });

  it("tells that a truck has left meanwhile", async () => {
    const truck = await own.plan([[own.hana]]);
    openTruck(truck);
    await ordered("Hana");
    await own.meanwhile(async () => {
      await own.put(own.h, { shipmentId: truck });
      await own.goes(truck);
    });
    expect(await screen.findByText("This truck has left")).toBeVisible();
    expect(screen.getByRole("link", { name: "Look at it" })).toHaveAttribute(
      "href",
      `/storage-map/load?truck=${truck}`,
    );
  });
});

describe("who may not, and where nobody plans", () => {
  it("is only read without the right to plan", async () => {
    own.mayDo("handleGoods");
    const truck = await own.plan([[own.siam], [own.hana]]);
    const { container } = openTruck(truck);
    await ordered("Siam, Hana");
    for (const name of [/earlier$/, "Add jobs", "Cancel this truck"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("link", { name: "Load it" })).toBeVisible();
    await press(/Stop 1, Siam/);
    expect(await screen.findByText(/FO-1/)).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("has its row on the jobs page only while trucks are planned", async () => {
    const { unmount } = own.show(<JobsScreen />, "jobs");
    expect(
      await screen.findByRole("link", { name: /Plan trucks/ }),
    ).toHaveAttribute("href", "/storage-map/plan");
    unmount();
    await own.steps({ plan: "off", order: "off" });
    await own.meanwhile(async () => {});
    const jobs = own.show(<JobsScreen />, "jobs");
    await screen.findAllByText(/Siam/);
    expect(screen.queryByRole("link", { name: /Plan trucks/ })).toBeNull();
    jobs.unmount();
    list();
    expect(
      await screen.findByText("Trucks are not planned here"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "New truck" })).toBeNull();
  });
});
