import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { historyRefs } from "@/lib/convex/stockApi";
import {
  answered,
  command,
  now,
  openOffice,
  query,
  refusal,
  setUpPlacing,
} from "../testing/office";

setUpPlacing();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const entry = (over: object = {}) => ({
  id: "h1",
  buildingId: "b1",
  at: Date.parse("2027-01-10T02:05:00Z"),
  by: { id: "u1", name: "Noi" },
  kind: "WRITTEN_OFF",
  text: { key: "pallets.moved", values: { pallets: 1, place: "A2" } },
  reason: "DAMAGED",
  lines: [
    {
      productId: "tea",
      name: "Green tea",
      sku: "T-1",
      unit: "boxes",
      lot: "L1",
      pieces: -80,
      pallets: -1,
      value: -4_000,
    },
  ],
  pallets: [{ id: "p1", code: "P-p1" }],
  places: [{ id: "id-A1", code: "A1" }],
  undo: null,
  ...over,
});

describe("one change", () => {
  it("says what it did, lights its spots and takes it back", async () => {
    let shown = entry();
    query(historyRefs.entry, () => answered(shown));
    const undo = command(historyRefs.undo, () => undefined);
    undo.mockImplementation(() => {
      shown = entry({
        undone: {
          by: { id: "u2", name: "Lek" },
          at: Date.parse("2027-01-10T03:00:00Z"),
        },
      });
      return answered({ written: true, documentId: "h1" });
    });
    openOffice("at=entry&id=h1");
    expect(screen.getByRole("heading", { name: "Written off" })).toBeVisible();
    expect(screen.getByText("Damaged")).toBeVisible();
    expect(screen.getByText("-80 boxes")).toBeVisible();
    expect(screen.getByText(/Less stock value: .*4,000/)).toBeVisible();
    expect(now.layer().selected).toEqual(["A1"]);
    fireEvent.click(button("Undo this change"));
    expect(await screen.findByText("Undone by Lek, 10:00")).toBeVisible();
    expect(undo).toHaveBeenCalledWith({ warehouseId: "w1", historyId: "h1" });
    expect(now.message()).toBe("Change undone");
    expect(
      screen.queryByRole("button", { name: "Undo this change" }),
    ).toBeNull();
    fireEvent.click(button("Back"));
    await waitFor(() => expect(now.page()).toBe("todo"));
  });

  it.each([
    [[40, -40], ["tea", "tea"], true],
    // Pieces of two products do not make up for each other.
    [[40, -40], ["tea", "film"], false],
  ])("knows whether the stock stayed the same: %s of %s", (sums, ids, same) => {
    query(historyRefs.entry, () =>
      answered(
        entry({
          lines: sums.map((pieces, i) => ({
            ...entry().lines[0],
            productId: ids[i],
            pieces,
          })),
        }),
      ),
    );
    openOffice("at=entry&id=h1");
    expect(
      screen.queryAllByText("The number of pieces in stock did not change."),
    ).toHaveLength(same ? 1 : 0);
  });

  it("shows what has to be undone first, also in another building", async () => {
    query(historyRefs.entry, ({ historyId }) =>
      answered(
        historyId === "h1"
          ? entry({
              undo: {
                code: "CHANGED_SINCE",
                later: {
                  id: "h9",
                  buildingId: "b2",
                  at: Date.parse("2027-01-10T02:30:00Z"),
                  text: {
                    key: "pallets.moved",
                    values: { pallets: 1, place: "A2" },
                  },
                },
              },
            })
          : entry({ id: "h9", buildingId: "b2" }),
      ),
    );
    openOffice("at=entry&id=h1");
    expect(
      screen.getByText("Something changed after this. Undo that first."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Undo this change" }),
    ).toBeNull();
    fireEvent.click(button("Open that change"));
    await waitFor(() => expect(now.page()).toBe("entry/h9"));
    expect(now.desk().building.id).toBe("b2");
  });

  it("hides the button from who may not use it", () => {
    query(historyRefs.entry, () =>
      answered(entry({ undo: { code: "NOT_ALLOWED" } })),
    );
    openOffice("at=entry&id=h1");
    expect(
      screen.queryByRole("button", { name: "Undo this change" }),
    ).toBeNull();
  });

  it("says why the server refused", async () => {
    query(historyRefs.entry, () => answered(entry()));
    command(historyRefs.undo, refusal("CHANGED_SINCE"));
    openOffice("at=entry&id=h1");
    fireEvent.click(button("Undo this change"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something changed after this. Undo that first.",
    );
  });

  it("says when the change is not there", () => {
    query(historyRefs.entry, () => answered(null));
    openOffice("at=entry&id=zz");
    expect(screen.getByText("This change is not here.")).toBeVisible();
  });
});
