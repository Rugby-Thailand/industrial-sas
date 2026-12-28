import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  layoutPlanRefs,
  stockSettingsRefs,
  summaryRefs,
} from "@/lib/convex/stockApi";
import { CODE } from "../../../../convex/model/authorization/featureRegistry";
import { DEFAULT_STOCK_SETTINGS } from "../../../../convex/model/stock/settings";
import {
  answered,
  command,
  now,
  OFFICE_RIGHTS,
  openOffice,
  query,
  refusal,
  setUpPlacing,
} from "../testing/office";
import { withFlow } from "../testing/withFlow";

setUpPlacing();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** The rules are folded, by what they are about. */
const unfold = (name: string) =>
  fireEvent.click(button(new RegExp(`^${name}`)));
const rules = withFlow({
  ...DEFAULT_STOCK_SETTINGS,
  fullPercent: 95,
  oldDays: 90,
});
beforeEach(() => {
  query(stockSettingsRefs.get, () => answered({ rules, version: 7 }));
  query(layoutPlanRefs.list, () => answered([]));
});

describe("settings", () => {
  it("shows changes on the map and sends only those", async () => {
    const save = command(stockSettingsRefs.save);
    openOffice("at=settings");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    unfold("Warnings");
    type("Stock is old after", "60");
    unfold("Counting");
    const approver = screen.getByRole("checkbox", {
      name: "Someone else approves",
    });
    fireEvent.click(approver);
    expect(now.layer().rules).toEqual({ oldDays: 60, secondApprover: false });
    fireEvent.click(approver);
    fireEvent.click(button("Save"));
    await waitFor(() => expect(now.message()).toBe("1 setting changed"));
    expect(save).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      expectedVersion: 7,
      set: { oldDays: 60 },
    });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(now.layer().rules).toBeUndefined();
    expect(now.page()).toBe("settings");
  });

  it("does not send a number outside its limits", () => {
    const save = command(stockSettingsRefs.save);
    openOffice("at=settings");
    unfold("Warnings");
    type("A spot is full at", "20");
    expect(screen.getByRole("alert")).toHaveTextContent("50");
    // A wrong number would paint the map wrongly.
    expect(now.layer().rules).toEqual({});
    fireEvent.click(button("Save"));
    type("A spot is full at", "");
    fireEvent.click(button("Save"));
    expect(screen.getByText("Enter a number.")).toBeVisible();
    expect(save).not.toHaveBeenCalled();
  });

  it("asks to look again when somebody else saved, then saves on top", async () => {
    const save = command(
      stockSettingsRefs.save,
      refusal("SETTINGS_CHANGED_MEANWHILE"),
    );
    let version = 7;
    query(stockSettingsRefs.get, () => answered({ rules, version }));
    openOffice("at=settings");
    unfold("Warnings");
    type("Stock is old after", "60");
    version = 8;
    fireEvent.click(button("Save"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Somebody changed the settings just now.",
    );
    now.change({});
    fireEvent.click(button("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls.map(([sent]) => sent.expectedVersion)).toEqual([
      7, 8,
    ]);
  });

  it("asks before Back throws changes away", async () => {
    openOffice("at=settings");
    unfold("Warnings");
    type("Stock is old after", "60");
    fireEvent.click(button("Back"));
    const question = await screen.findByRole("dialog");
    fireEvent.click(within(question).getAllByRole("button")[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(now.page()).toBe("settings");
    expect(screen.getByLabelText("Stock is old after")).toHaveValue("60");
    fireEvent.click(button("Discard"));
    fireEvent.click(button("Back"));
    await waitFor(() => expect(now.page()).toBe("todo"));
  });

  it("opens the limits of an area, and the labels", async () => {
    openOffice("at=settings");
    unfold("What fits in each place");
    fireEvent.click(button(/^A2 spots · 2 high/));
    await waitFor(() => expect(now.page()).toBe("limits"));
    expect([...now.desk().chosen]).toEqual(["id-A1", "id-A2"]);
    now.desk().back();
    fireEvent.click(await screen.findByRole("button", { name: /^Labels/ }));
    await waitFor(() => expect(now.page()).toBe("labels/spots"));
  });

  it("leads to the steps of the floor only who may change spots", () => {
    openOffice("at=settings");
    expect(screen.getByText("Steps").closest("a")).toHaveAttribute(
      "href",
      "/storage-map/settings",
    );
    cleanup();
    openOffice("at=settings", { grants: [CODE.stock.movePallets] });
    expect(screen.queryByText("Steps")).toBeNull();
  });

  it("only shows the rules to who may not change them", () => {
    openOffice("at=settings", { grants: [CODE.stock.movePallets] });
    expect(
      screen.getByText(/Only somebody who may change spots can change it/),
    ).toBeVisible();
    unfold("Warnings");
    expect(screen.getByLabelText("Stock is old after")).toBeDisabled();
    expect(screen.queryByText("People")).toBeNull();
    expect(screen.queryByText("Import")).toBeNull();
  });
});

describe("set-up check", () => {
  const checks = [
    { key: "CONDITIONS", ok: false, count: 2, placeIds: ["id-A1", "id-A2"] },
    { key: "DATES", ok: false, count: 5, names: ["L1", "L2", "L3", "L4"] },
    { key: "MINIMUMS", ok: true, count: 0 },
    { key: "FIRST_COUNT", ok: false, count: 1, placeIds: ["id-A1"] },
    { key: "APPROVERS", ok: false, count: 1 },
  ];
  beforeEach(() =>
    query(stockSettingsRefs.setup, () =>
      answered({ checks, ready: 1, more: false }),
    ),
  );

  it("says what is missing and goes where it can be filled in", async () => {
    openOffice("at=setup");
    expect(screen.getByText("1 of 5 ready")).toBeVisible();
    expect(
      screen.getByText("5 lots without a date · such as L1"),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Open Access" })).toHaveAttribute(
      "href",
      "/access",
    );
    fireEvent.click(button("Set them"));
    await waitFor(() => expect(now.page()).toBe("limits"));
    expect(now.desk().chosen.size).toBe(2);
  });

  it("has no button for what somebody may not do", () => {
    openOffice("at=setup", {
      grants: OFFICE_RIGHTS.filter(
        (code) =>
          code !== CODE.stock.countStock &&
          code !== CODE.accessAdministration.read,
      ),
    });
    expect(screen.queryByRole("button", { name: "Count them" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open Access" })).toBeNull();
  });
});

describe("morning summary", () => {
  beforeEach(() => {
    query(summaryRefs.mine, () =>
      answered({ time: "08:00", line: false, email: false }),
    );
    query(summaryRefs.preview, () =>
      answered({
        building: "Hall 1",
        day: "2027-01-10",
        lines: [{ key: "waiting", values: { count: 2 } }],
        more: false,
      }),
    );
  });

  it("shows today's text and keeps the choice", async () => {
    const subscribe = command(summaryRefs.subscribe);
    openOffice("at=summary");
    expect(screen.getByText("2 pallets have no spot yet")).toBeVisible();
    expect(screen.getByText(/Not switched on yet/)).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: "By email" }));
    type("Time", "07:15");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(subscribe).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      time: "07:15",
      line: false,
      email: true,
    });
    expect(now.message()).toBe("Morning summary saved");
  });

  it("can be switched off without a time", async () => {
    query(summaryRefs.mine, () =>
      answered({ time: "08:00", line: false, email: true }),
    );
    const subscribe = command(summaryRefs.subscribe);
    openOffice("at=summary");
    type("Time", "");
    fireEvent.click(button("Save"));
    expect(screen.getByText("Enter a time.")).toBeVisible();
    expect(subscribe).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: "By email" }));
    fireEvent.click(button("Save"));
    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1));
    expect(subscribe.mock.lastCall![0]).toMatchObject({
      time: "08:00",
      email: false,
    });
  });

  it("stays open when the time is refused", async () => {
    command(summaryRefs.subscribe, refusal("TIME_INVALID", {}, "time"));
    openOffice("at=summary");
    fireEvent.click(screen.getByRole("checkbox", { name: "By LINE" }));
    fireEvent.click(button("Save"));
    expect((await screen.findAllByText(/such as 08:00/)).length).toBe(2);
    expect(now.page()).toBe("summary");
  });
});
