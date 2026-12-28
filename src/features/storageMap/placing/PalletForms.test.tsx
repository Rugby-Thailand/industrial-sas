import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  chooseOption,
  selectOptionLabels,
} from "@tests/fixtures/select-control";
import { describe, expect, it, vi } from "vitest";
import { historyRefs, lotRefs, palletRefs } from "@/lib/convex/stockApi";
import {
  command,
  now,
  on,
  openPage,
  pallet,
  place,
  query,
  refusal,
  setUpPlacing,
  written,
} from "../testing/placing";

setUpPlacing();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choose = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("radio", { name }));
/** The entry of the change, with the pallets it made. */
const made = (...ids: string[]) =>
  query(historyRefs.entry, () => ({
    ok: true,
    value: { pallets: ids.map((id) => ({ id, code: id })) },
  }));

describe("adding pallets", () => {
  const world = { places: [place("A1"), place("A2")] };

  it("adds goods with a lot and goes on to their spot", async () => {
    const add = command(palletRefs.addPallets);
    made("n1", "n2");
    openPage("addPallets/tea/id-A1", world);
    expect(screen.getByLabelText("Width (m)")).toHaveValue("1.1");
    type("Lot *", "L-7");
    type("Best before *", "2027-08-01");
    type("Pallets *", "2");
    type("On the last one", "30");
    type("Height (m)", "1.35");
    expect(screen.getByText("Together: 2 pallets, 110 boxes")).toBeVisible();
    fireEvent.click(button("Add and put on A1"));
    await waitFor(() => expect(now.page()).toBe("put/id-A1"));
    expect(add).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      productId: "tea",
      lot: { code: "L-7", expiresOn: "2027-08-01" },
      pieces: 110,
      piecesPerPallet: 80,
      size: { widthMm: 1_100, depthMm: 1_000, heightMm: 1_350 },
    });
    expect(now.message()).toBe("2 × Green tea added to the stock");
    now.change({ ...world, waiting: [pallet("n1"), pallet("n2")] });
    expect(now.desk().picked.size).toBe(2);
  });

  it("goes back when too many wait for the new ones to be listed", async () => {
    const add = command(palletRefs.addPallets);
    made("n1");
    openPage("addPallets/film/id-A1", { ...world, tooManyWait: true });
    type("Pallets *", "1");
    type("Height (m)", "1.35");
    fireEvent.click(button("Add and put on A1"));
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    await waitFor(() => expect(now.message()).toMatch(/added to the stock/));
    expect(now.page()).not.toMatch(/^put/);
  });

  it("stops at a number nobody can read, whichever button is pressed", async () => {
    const add = command(palletRefs.addPallets);
    openPage("addPallets/film/id-A1", world);
    type("Pallets *", "2");
    type("Height (m)", "1.35");
    type("On the last one", "3o");
    fireEvent.click(button("Add 2 to waiting list"));
    fireEvent.click(button("Add and put on A1"));
    expect(add).not.toHaveBeenCalled();
    type("On the last one", "30");
    fireEvent.click(button("Add 2 to waiting list"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(add.mock.calls[0]![0]).toMatchObject({ pieces: 70 });
  });

  it("marks what is missing and keeps what was typed", () => {
    openPage("addPallets", world);
    fireEvent.click(button("Add to waiting list"));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a product.");
    fireEvent.click(button(/Green tea/));
    expect(screen.getByLabelText("Depth (m)")).toHaveValue("0.8");
    expect(screen.getByText("This product needs a lot number.")).toBeVisible();
    expect(
      screen.getByText("This product needs a best-before date."),
    ).toBeVisible();
    type("Best before *", "2026-01-01");
    expect(screen.getByText(/This lot expired on/)).toBeVisible();
  });

  it("knows the date of a lot that is here, and waits without a height", async () => {
    const add = command(palletRefs.addPallets);
    openPage("addPallets/tea", {
      ...world,
      waiting: [
        pallet("1", { productId: "tea", lot: "L-7", expires: "2027-09-09" }),
      ],
    });
    type("Lot *", "l-7");
    expect(screen.getByLabelText("Best before *")).toHaveValue("2027-09-09");
    fireEvent.click(button("Add to waiting list"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(add.mock.calls[0]![0]).toMatchObject({ lot: { code: "l-7" } });
    expect(add.mock.calls[0]![0]).not.toHaveProperty("size");
  });

  it("says when they are too high for the spot", () => {
    openPage("addPallets/film/id-A1", world);
    type("Height (m)", "1.8");
    expect(
      screen.getByText("Too high for A1, where each level takes 1.5 m."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /put on A1/ })).toBeNull();
  });

  it("marks the field the server refuses, and asks before it is lost", async () => {
    command(
      palletRefs.addPallets,
      refusal("LOT_OTHER_PRODUCT", { lot: "X", product: "Salt" }, "lot"),
    );
    openPage("addPallets/film", world);
    type("Lot (optional)", "X");
    fireEvent.click(button("Add to waiting list"));
    await waitFor(() =>
      expect(
        screen.getByLabelText("Lot (optional)"),
      ).toHaveAccessibleDescription("Lot X belongs to Salt."),
    );
    fireEvent.click(button("Back"));
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(now.page()).toBe("addPallets/film");
  });

  it("needs the right to handle goods", () => {
    openPage("addPallets", world, {
      grants: ["stock.pallets.move"],
      locale: "th",
    });
    expect(screen.getByText("คุณไม่มีสิทธิ์ทำรายการนี้")).toBeVisible();
  });
});

describe("adding a size", () => {
  const world = {
    waiting: [pallet("1", { w: null, d: null, h: null }), pallet("2")],
  };

  it("measures those without one and goes on to a spot", async () => {
    const measure = command(palletRefs.setSize);
    openPage("size", world, { picked: ["1", "2"] });
    fireEvent.click(button("Save and choose spot"));
    expect(screen.getByLabelText("Height (m)")).toHaveAccessibleDescription(
      "Enter a number",
    );
    type("Height (m)", "1,45");
    fireEvent.click(button("Save and choose spot"));
    await waitFor(() => expect(now.page()).toBe("put"));
    expect(measure).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      palletIds: ["1"],
      widthMm: 1_200,
      depthMm: 1_000,
      heightMm: 1_450,
    });
    expect(now.desk().picked.size).toBe(2);
  });

  it("only saves, and has nothing to do without ticks", async () => {
    command(palletRefs.setSize);
    const view = openPage("size", world, { picked: ["1"] });
    type("Height (m)", "1.4");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(now.desk().picked.size).toBe(0);
    view.unmount();
    openPage("size", world, { locale: "th" });
    expect(screen.getByText("ไม่มีพาเลทที่เลือกซึ่งต้องใส่ขนาด")).toBeVisible();
  });
});

describe("adding a size to all that wait without one", () => {
  const unmeasured = (id: string) => pallet(id, { w: null, d: null, h: null });
  const world = {
    places: [place("A1"), place("A2")],
    waiting: [unmeasured("1"), pallet("2"), pallet("3", { productId: "tea" })],
  };

  it("leaves the list of spots as it was", async () => {
    openPage("batch", world);
    fireEvent.click(button("Add size"));
    expect(screen.getByRole("heading", { name: /size/ })).toBeVisible();
    fireEvent.click(button("Back"));
    await waitFor(() => expect(now.page()).toBe("batch"));
    expect(button("Reserve for 2 pallets")).toBeEnabled();
  });

  it("goes on with them, without one that came in meanwhile", async () => {
    const measure = command(palletRefs.setSize);
    openPage("size//all", world);
    now.change({ ...world, waiting: [...world.waiting, unmeasured("4")] });
    type("Height (m)", "1.4");
    fireEvent.click(button("Save and choose spot"));
    await waitFor(() => expect(now.page()).toBe("put"));
    expect(measure.mock.calls[0]![0].palletIds).toEqual(["1"]);
    expect([...now.desk().picked]).toEqual(["1"]);
  });
});

describe("taking pieces off", () => {
  const world = {
    standing: [
      on("A1", pallet("1", { lot: "L1" })),
      on("A2", pallet("2", { lot: "L1", pieces: 30 })),
      on("A2", pallet("3", { lot: "L2" }), { seat: { c: 1, l: 0 } }),
    ],
  };

  it("splits a pallet and opens the new one", async () => {
    const take = command(palletRefs.takePieces);
    made("1", "new");
    openPage("pieces/1", world);
    type(/Pieces to take off/, "100");
    expect(
      screen.getByText("That is every piece. There is nothing to split."),
    ).toBeVisible();
    type(/Pieces to take off/, "40");
    fireEvent.click(button("Split pallet"));
    await waitFor(() => expect(now.page()).toBe("pallet/new"));
    expect(take).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      palletId: "1",
      pieces: 40,
      to: { kind: "NEW" },
      rev: 1,
    });
  });

  /** Two jobs share it: 60 of FO-1 and 40 of FO-2. */
  const shared = {
    ...world,
    standing: [
      on("A1", pallet("1", { lot: "L1", ofJob: true })),
      ...world.standing.slice(1),
      on("A2", pallet("4", { lot: "L1", pieces: 20, ofJob: true }), {
        seat: { c: 2, l: 0 },
      }),
    ],
  };
  const shares = [
    { id: "j1", number: "FO-1", deliveryOn: "2026-12-28", no: 3, pieces: 60 },
    { id: "j2", number: "FO-2", deliveryOn: "2026-12-29", no: 1, pieces: 40 },
  ];

  const sharing = () =>
    query(palletRefs.pallet, () => ({ ok: true, value: { job: { shares } } }));

  it("asks of which job they are when jobs share the pallet", async () => {
    const take = command(palletRefs.takePieces);
    sharing();
    openPage("pieces/1", shared);
    expect(screen.queryByRole("group", { name: "Of which job?" })).toBeNull();
    type(/Pieces to take off/, "50");
    fireEvent.click(button("Split pallet"));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the job.");
    fireEvent.click(screen.getByRole("radio", { name: /FO-2/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "P-1 only has 40 of job FO-2.",
    );
    expect(take).not.toHaveBeenCalled();
    type(/Pieces to take off/, "40");
    fireEvent.click(button("Split pallet"));
    await waitFor(() => expect(take).toHaveBeenCalledOnce());
    expect(take.mock.calls[0]![0]).toMatchObject({
      ...{ pieces: 40, jobId: "j2", to: { kind: "NEW" } },
    });
  });

  it("does not ask when all of it goes on another pallet of a job", async () => {
    const take = command(palletRefs.takePieces);
    sharing();
    openPage("pieces/1", shared);
    type(/Pieces to take off/, "100");
    expect(screen.queryByRole("group", { name: "Of which job?" })).toBeNull();
    choose(/Another pallet/);
    // One without a job is no target for it.
    expect(selectOptionLabels("Which pallet?")).toEqual([
      "P-4 · A2 · 20 rolls",
    ]);
    chooseOption("Which pallet?", "P-4 · A2 · 20 rolls");
    fireEvent.click(button("Put together"));
    await waitFor(() => expect(take).toHaveBeenCalledOnce());
    expect(take.mock.calls[0]![0]).not.toHaveProperty("jobId");
  });

  it.each(["a height", "another pallet"])(
    "asks before %s is lost that was chosen first",
    async (what) => {
      openPage("pieces/1", world);
      if (what === "a height") type(/height/i, "1.2");
      else {
        choose(/Another pallet/);
        chooseOption("Which pallet?", "P-2 · A2 · 30 rolls");
      }
      fireEvent.click(button("Back"));
      expect(await screen.findByRole("dialog")).toBeVisible();
      expect(now.page()).toBe("pieces/1");
    },
  );

  it("does not open a new pallet that is not listed yet", async () => {
    const take = command(palletRefs.takePieces);
    made("1", "new");
    openPage("pieces/1", { ...world, tooManyWait: true });
    type(/Pieces to take off/, "40");
    fireEvent.click(button("Split pallet"));
    await waitFor(() => expect(take).toHaveBeenCalledOnce());
    await waitFor(() => expect(now.page()).not.toBe("pieces/1"));
    expect(now.page()).not.toBe("pallet/new");
  });

  it("does not offer the pallet of a job for them", () => {
    const ofJob = on(
      "A2",
      pallet("4", { lot: "L1", pieces: 20, ofJob: true }),
      { seat: { c: 2, l: 0 } },
    );
    openPage("pieces/1", { ...world, standing: [...world.standing, ofJob] });
    choose(/Another pallet/);
    expect(selectOptionLabels("Which pallet?")).toEqual([
      "P-2 · A2 · 30 rolls",
    ]);
  });

  it("puts them on another pallet of the lot", async () => {
    const take = command(palletRefs.takePieces);
    openPage("pieces/1", world);
    type(/Pieces to take off/, "10.5");
    choose(/Another pallet/);
    chooseOption("Which pallet?", "P-2 · A2 · 30 rolls");
    fireEvent.click(button("Put together"));
    await waitFor(() => expect(take).toHaveBeenCalledOnce());
    expect(take.mock.calls[0]![0]).toMatchObject({
      pieces: 10.5,
      to: { kind: "PALLET", palletId: "2" },
    });
    await waitFor(() =>
      expect(now.message()).toBe("10.5 rolls moved from P-1 onto P-2"),
    );
  });

  it("takes them out of stock with the reason", async () => {
    const take = command(palletRefs.takePieces);
    openPage("pieces/1", world);
    type(/Pieces to take off/, "5");
    choose(/Out of stock/);
    fireEvent.click(button("Take out of stock"));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a reason.");
    choose("Used inside");
    choose("Quality");
    type("Note (optional)", " Test ");
    fireEvent.click(button("Take out of stock"));
    await waitFor(() => expect(take).toHaveBeenCalledOnce());
    expect(take.mock.calls[0]![0].to).toEqual({
      kind: "OUT",
      reason: "USED_INSIDE",
      party: "TEAM_QUALITY",
      note: "Test",
    });
  });

  it("leaves that to a stock lead, and knows a pallet that is gone", () => {
    const view = openPage("pieces/3", world, {
      grants: ["stock.pallets.move"],
      locale: "th",
    });
    expect(
      screen.getByRole("radio", { name: /ตัดออกจากสต็อก/ }),
    ).toBeDisabled();
    expect(screen.getByRole("radio", { name: /พาเลทอื่น/ })).toBeDisabled();
    view.unmount();
    openPage("pieces/77", world);
    expect(
      screen.getByText("This pallet is not in this building"),
    ).toBeVisible();
  });
});

describe("correcting a pallet", () => {
  const world = { standing: [on("A1", pallet("1"))] };

  it("sends only what changed", async () => {
    const correct = command(palletRefs.correct);
    openPage("correct/1", world);
    fireEvent.click(button("Save"));
    expect(screen.getByText("Nothing changed yet.")).toBeVisible();
    type("Pieces on it now", "96");
    fireEvent.click(button("Save"));
    expect(screen.getByText("Choose or type a reason.")).toBeVisible();
    choose("Counted again");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(correct).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      palletId: "1",
      pieces: 96,
      reason: "COUNTED_AGAIN",
      rev: 1,
    });
    expect(now.message()).toBe("P-1 corrected from 100 to 96 rolls");
  });

  it("says of which job the difference is when jobs share it", () => {
    query(palletRefs.pallet, () => ({
      ok: true,
      value: {
        job: {
          shares: [
            { id: "j1", number: "FO-1", deliveryOn: "2026-12-29" },
            { id: "j2", number: "FO-2", deliveryOn: "2026-12-28" },
          ],
        },
      },
    }));
    openPage("correct/1", {
      standing: [on("A1", pallet("1", { ofJob: true }))],
    });
    const said = /The difference is of FO-1, which leaves last/;
    expect(screen.queryByText(said)).toBeNull();
    type("Pieces on it now", "96");
    expect(screen.getByText(said)).toBeVisible();
  });

  it("does not accept a size that does not fit where it stands", () => {
    openPage("correct/1", world);
    type("Height (m)", "1.9");
    expect(
      screen.getByText("Too high for A1, where each level takes 1.5 m."),
    ).toBeVisible();
    type("Height (m)", "1.4");
    type("Width (m)", "2");
    expect(
      screen.getByText("P-1 is wider than one position on A1."),
    ).toBeVisible();
  });

  it("notices that somebody else changed it", () => {
    openPage("correct/1", world);
    type("Pieces on it now", "96");
    fireEvent.blur(screen.getByLabelText("Pieces on it now"));
    now.change({ standing: [on("A1", pallet("1", { pieces: 80, rev: 2 }))] });
    expect(screen.getByText("Somebody changed P-1 meanwhile.")).toBeVisible();
    fireEvent.click(button("Show the new numbers"));
    expect(screen.getByLabelText("Pieces on it now")).toHaveValue("80");
  });

  it("shows where the pallet stands", () => {
    openPage("correct/1", world);
    expect(now.layer().selected).toEqual(["A1"]);
  });

  it("is for stock leads", () => {
    openPage("correct/1", world, { grants: ["stock.pallets.move"] });
    expect(screen.getByText("Ask a stock lead to do it.")).toBeVisible();
  });
});

describe("pallets on hold", () => {
  const world = {
    standing: [
      on("A1", pallet("1", { shipmentId: "s1" })),
      on("A2", pallet("2")),
    ],
  };

  it("holds them for a typed reason", async () => {
    const hold = command(palletRefs.hold);
    openPage("hold", world, { picked: ["1", "2"] });
    expect(
      screen.getByText("1 is booked to go out and will not go along."),
    ).toBeVisible();
    expect(screen.getByRole("radio", { name: "Quality check" })).toBeChecked();
    choose("Something else");
    fireEvent.click(button("Put 2 on hold"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose or type a reason.",
    );
    type("What is it?", "Smells odd");
    fireEvent.click(button("Put 2 on hold"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(hold).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      palletIds: ["1", "2"],
      reason: "Smells odd",
      on: true,
    });
  });

  it("releases a cancelled block only with a reason", async () => {
    const release = command(palletRefs.hold);
    const block = pallet("1", { hold: "CANCELLED_BLOCK" });
    openPage(
      "hold//release",
      { standing: [on("A1", block)] },
      { picked: ["1"] },
    );
    expect(
      screen.getByRole("heading", { name: "Release a cancelled block" }),
    ).toBeVisible();
    fireEvent.click(button("Release 1"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose or type a reason.",
    );
    expect(release).not.toHaveBeenCalled();
    type("Why may it leave?", "  The customer wants it after all ");
    fireEvent.click(button("Release 1"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(release).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      palletIds: ["1"],
      reason: "The customer wants it after all",
      on: false,
    });
  });

  it("takes the whole lot along, and lets go of it again", async () => {
    const hold = command(palletRefs.hold);
    const film = (id: string, lot: string) => pallet(id, { lot });
    openPage(
      "hold",
      {
        standing: [on("A1", film("1", "L1")), on("A2", film("2", "L1"))],
        waiting: [film("3", "L1"), film("4", "L2")],
      },
      { picked: ["1"] },
    );
    const whole = screen.getByRole("checkbox", { name: /The whole lot L1/ });
    expect(whole).not.toBeChecked();
    fireEvent.click(whole);
    expect(
      screen.getByRole("heading", { name: "Put 3 pallets on hold" }),
    ).toBeVisible();
    // The ticks stay as they were, for whoever cancels.
    expect([...now.desk().picked]).toEqual(["1"]);
    fireEvent.click(whole);
    expect(
      screen.getByRole("heading", { name: "Put 1 pallet on hold" }),
    ).toBeVisible();
    fireEvent.click(whole);
    fireEvent.click(button("Put 3 on hold"));
    await waitFor(() => expect(hold).toHaveBeenCalledTimes(1));
    expect(hold.mock.calls[0]![0]).toMatchObject({
      palletIds: ["1", "2", "3"],
      reason: "QUALITY_CHECK",
    });
  });

  it("holds what came in of the lot meanwhile, and goes on after a refusal", async () => {
    const lot = (n: number, held = 0) =>
      Array.from({ length: n }, (_, i) =>
        pallet(String(i), {
          lot: "L1",
          ...(i < held ? { hold: "QUALITY_CHECK" } : {}),
        }),
      );
    const hold = command(palletRefs.hold);
    hold.mockReturnValueOnce(written());
    hold.mockReturnValueOnce(refusal("PALLET_NOT_FOUND"));
    openPage("hold", { waiting: lot(61) }, { picked: ["0"] });
    fireEvent.click(screen.getByRole("checkbox", { name: /whole lot L1/ }));
    choose("Quality check");
    now.change({ waiting: lot(62) });
    fireEvent.click(button("Put 62 on hold"));
    await waitFor(() => expect(hold).toHaveBeenCalledTimes(2));
    expect(
      hold.mock.calls.map(([sent]) => (sent.palletIds as string[]).length),
    ).toEqual([50, 12]);
    // The first part is on hold now; the rest of the lot still has to be.
    await screen.findByRole("alert");
    now.change({ waiting: lot(62, 50) });
    fireEvent.click(button("Put 12 on hold"));
    await waitFor(() => expect(hold).toHaveBeenCalledTimes(3));
    expect(hold.mock.lastCall![0].palletIds).toHaveLength(12);
  });

  it("holds a lot from its own page, fifty pallets at a time", async () => {
    const hold = command(lotRefs.hold);
    const one = (i: number, more = {}) => ({
      id: `p${i}`,
      building: { id: "b1", name: "Hall 1" },
      hold: null,
      shipmentId: null,
      ...more,
    });
    const answer = {
      ok: true,
      value: {
        id: "lot1",
        code: "L1",
        product: { productId: "film", name: "Stretch film", sku: "F" },
        pallets: [
          ...Array.from({ length: 70 }, (_, i) => one(i)),
          one(70, { hold: "DAMAGED" }),
          one(71, { building: { id: "b2", name: "Hall 2" } }),
        ],
      },
    };
    query(lotRefs.get, () => answer);
    openPage("hold/lot1/lot", world);
    expect(
      screen.getByRole("heading", { name: "Put lot L1 on hold" }),
    ).toBeVisible();
    expect(
      screen.getByText("1 is on hold already and keeps its reason."),
    ).toBeVisible();
    choose("Damaged");
    fireEvent.click(button("Put 70 on hold"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(hold).toHaveBeenCalledTimes(2);
    expect(hold).toHaveBeenLastCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      lotId: "lot1",
      reason: "DAMAGED",
      on: true,
    });
    expect(now.message()).toBe("70 pallets of lot L1 put on hold");
  });

  it("says when nothing of the lot is left to hold", () => {
    const answer = {
      ok: true,
      value: { id: "lot1", code: "L1", product: {}, pallets: [] },
    };
    query(lotRefs.get, () => answer);
    openPage("hold/lot1/lot", world);
    expect(
      screen.getByText("Nothing of lot L1 is left to hold in this building."),
    ).toBeVisible();
  });

  it("brings what is wrong into view, and moves nothing but the page", async () => {
    // Every message is far below the 400 pixels that are seen of the page.
    const box = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        const [top, height] = this.matches("[role=alert]")
          ? [900 - this.closest("[data-panel-body]")!.scrollTop, 20]
          : [0, 400];
        return new DOMRect(0, top, 300, height);
      });
    command(palletRefs.hold, refusal("PALLET_NOT_FOUND"));
    openPage("hold", world, { picked: ["1"] });
    const page = document.querySelector("[data-panel-body]")!;
    fireEvent.click(button("Put 1 on hold"));
    await waitFor(() => expect(page.scrollTop).toBe(710));
    page.scrollTop = 0;
    choose("Damaged");
    fireEvent.click(button("Put 1 on hold"));
    await waitFor(() => expect(page.scrollTop).toBe(710));
    // Whatever is around it would push the search box off the screen.
    for (let up = page.parentElement; up; up = up.parentElement)
      expect(up.scrollTop).toBe(0);
    box.mockRestore();
  });

  it("needs ticked pallets", () => {
    openPage("hold", world, { locale: "th" });
    fireEvent.click(button("ไปหน้าสต็อก"));
    expect(now.page()).toBe("stock");
  });
});

describe("setting the lot of pallets", () => {
  const tea = (id: string, over = {}) =>
    pallet(id, { productId: "tea", ...over });

  it("gives them the lot and the date from the label", async () => {
    const give = command(lotRefs.give);
    openPage(
      "setLot",
      { standing: [on("A1", tea("1"))], waiting: [tea("2", { since: 1 })] },
      { picked: ["1", "2"] },
    );
    fireEvent.click(button("Save"));
    expect(screen.getByText("Enter the lot.")).toBeVisible();
    expect(
      screen.getByText("This product needs a best-before date."),
    ).toBeVisible();
    type("Lot", " GT-9 ");
    type("Best before", "2027-01-09");
    expect(
      screen.getByText(
        "This date has passed, so these pallets cannot be shipped.",
      ),
    ).toBeVisible();
    fireEvent.click(button("Save"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    // The one that came first is sent first: the lot takes its day.
    expect(give).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      palletIds: ["2", "1"],
      lot: { code: "GT-9", expiresOn: "2027-01-09" },
    });
    expect(now.message()).toBe("2 × Green tea: lot set to GT-9");
  });

  it("keeps an old lot, takes the rest of it along and goes on after a refusal", async () => {
    const old = (n: number) =>
      Array.from({ length: n }, (_, i) => pallet(String(i), { lot: "old-1" }));
    const give = command(lotRefs.give);
    give.mockReturnValueOnce(written());
    give.mockReturnValueOnce(refusal("PALLET_NOT_FOUND"));
    openPage("setLot", { waiting: old(61) }, { picked: ["0"] });
    expect(screen.getByLabelText("Lot")).toHaveValue("old-1");
    // Its product has no best-before date, so nobody is asked for one.
    expect(screen.queryByLabelText("Best before")).toBeNull();
    expect(
      screen.getByText("60 more pallets of lot old-1 are in this building."),
    ).toBeVisible();
    fireEvent.click(button("Pick the whole lot"));
    expect(
      screen.getByRole("heading", { name: "Set the lot of 61 pallets" }),
    ).toBeVisible();
    fireEvent.click(button("Save"));
    await screen.findByRole("alert");
    expect(
      give.mock.calls.map(([sent]) => (sent.palletIds as string[]).length),
    ).toEqual([50, 11]);
    // Only the ones that are left are sent again.
    fireEvent.click(button("Save"));
    await waitFor(() => expect(give).toHaveBeenCalledTimes(3));
    expect(give.mock.lastCall![0]).toMatchObject({
      palletIds: Array.from({ length: 11 }, (_, i) => String(50 + i)),
      lot: { code: "old-1" },
    });
  });

  it("lists what has no lot, to pick the ones with the same label", async () => {
    const give = command(lotRefs.give);
    const known = tea("9", { lot: "GT-1", expires: "2027-06-01" });
    openPage(
      "setLot/tea",
      {
        standing: [on("A1", tea("1")), on("A2", known)],
        waiting: [tea("2"), tea("3"), pallet("4")],
      },
      // Ticked before, and not on the list: they keep their lot.
      { picked: ["9", "4"] },
    );
    expect(screen.getByRole("heading", { name: "Set the lot" })).toBeVisible();
    expect(button("Save")).toBeDisabled();
    // Not the one with a lot, nor another product.
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.click(button("Pick all"));
    expect(
      screen.getByRole("heading", { name: "Set the lot of 3 pallets" }),
    ).toBeVisible();
    fireEvent.click(button("Clear"));
    expect(button("Save")).toBeDisabled();
    fireEvent.click(screen.getAllByRole("checkbox")[0]!);
    fireEvent.click(screen.getAllByRole("checkbox")[2]!);
    fireEvent.click(screen.getAllByRole("checkbox")[2]!);
    type("Lot", "GT-1");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(give).toHaveBeenCalledOnce());
    expect(give.mock.lastCall![0]).toMatchObject({ palletIds: ["1"] });
  });

  it("knows the date of a lot that is here", async () => {
    const give = command(lotRefs.give);
    const known = tea("9", { lot: "GT-1", expires: "2027-06-01" });
    openPage(
      "setLot",
      { standing: [on("A1", tea("1")), on("A2", known)] },
      { picked: ["1"] },
    );
    type("Lot", "gt-1");
    expect(screen.getByLabelText("Best before")).toHaveValue("2027-06-01");
    expect(screen.getByLabelText("Best before")).toBeDisabled();
    fireEvent.click(button("Save"));
    await waitFor(() => expect(give).toHaveBeenCalledOnce());
    expect(give.mock.lastCall![0]).toMatchObject({ lot: { code: "gt-1" } });
  });

  it("is for one product, ticked pallets and stock leads", () => {
    const world = { waiting: [pallet("1"), tea("2")] };
    const several = openPage("setLot", world, { picked: ["1", "2"] });
    expect(
      screen.getByText("These pallets are of different products"),
    ).toBeVisible();
    several.unmount();
    const none = openPage("setLot", world);
    expect(screen.getByText("Set the lot")).toBeVisible();
    none.unmount();
    openPage("setLot", world, {
      picked: ["1"],
      grants: ["stock.pallets.move"],
    });
    expect(screen.getByText("Ask a stock lead to do it.")).toBeVisible();
  });
});

describe("taking pallets out of stock", () => {
  const world = {
    standing: [
      on("A1", pallet("1", { productId: "tea", expires: "2027-01-01" })),
      on("A1", pallet("2", { productId: "tea", expires: "2027-01-01" }), {
        seat: { c: 0, l: 1 },
      }),
    ],
  };
  const costs = () =>
    query(palletRefs.pallet, () => ({ ok: true, value: { unitCost: 25 } }));

  it("starts with Expired for expired goods and shows the money", async () => {
    costs();
    const out = command(palletRefs.takeOut);
    openPage("takeOut", world, { picked: ["1", "2"] });
    expect(screen.getByRole("radio", { name: "Expired" })).toBeChecked();
    expect(
      screen.getByText(/200 boxes leave the stock, worth .*5,000/),
    ).toBeVisible();
    fireEvent.click(button("Take out 2 pallets"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(out).toHaveBeenCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
      palletIds: ["2", "1"],
      reason: "EXPIRED",
    });
    expect(now.message()).toBe("2 × Green tea taken out of stock");
  });

  it("knows the supplier, and hides the money from others", async () => {
    costs();
    const out = command(palletRefs.takeOut);
    openPage("takeOut", world, {
      picked: ["2"],
      grants: ["stock.approve"],
    });
    expect(screen.queryByText(/worth/)).toBeNull();
    choose("Sent back to the supplier");
    expect(screen.getByLabelText("Supplier")).toHaveValue("Doi Tea");
    fireEvent.click(button("Take out 1 pallet"));
    await waitFor(() => expect(out).toHaveBeenCalledOnce());
    expect(out.mock.calls[0]![0]).toMatchObject({
      reason: "SENT_BACK",
      party: "Doi Tea",
    });
  });

  it("does not take the pallet below another one", () => {
    openPage("takeOut", world, { picked: ["1"], grants: ["stock.approve"] });
    expect(screen.getByText("P-2 stands on P-1. Move it first.")).toBeVisible();
    expect(button("Take out 1 pallet")).toBeDisabled();
  });
});

describe("a missing pallet", () => {
  const world = {
    places: [place("A1"), place("A2")],
    missing: [{ ...pallet("1"), lastPlaceId: "id-A2" }],
  };

  it("is found where it was last seen, or somewhere else", async () => {
    const found = command(palletRefs.found, written());
    openPage("found/1", world);
    expect(
      screen.getByText("Stretch film · 100 rolls · Last seen on A2"),
    ).toBeVisible();
    choose(/^A1/);
    fireEvent.click(button("Found it on A1"));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(found).toHaveBeenCalledWith({
      warehouseId: "w1",
      palletId: "1",
      locationId: "id-A1",
    });
  });

  it("is given up by a stock lead only", async () => {
    const remove = command(palletRefs.writeOffMissing);
    const view = openPage("found/1", world, { grants: ["stock.pallets.move"] });
    expect(
      screen.queryByRole("button", { name: "Remove from stock" }),
    ).toBeNull();
    view.unmount();
    openPage("found/1", world);
    fireEvent.click(button("Remove from stock"));
    const dialog = within(await screen.findByRole("dialog"));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Remove from stock" }));
    await waitFor(() => expect(now.page()).toBe("todo"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(remove).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith({
      warehouseId: "w1",
      palletIds: ["1"],
      reason: "MISSING_AT_COUNT",
    });
  });

  it("is not found twice", () => {
    openPage("found/2", world, { locale: "th" });
    expect(screen.getByText("พาเลทนี้ไม่ได้อยู่ในอาคารนี้")).toBeVisible();
  });
});
