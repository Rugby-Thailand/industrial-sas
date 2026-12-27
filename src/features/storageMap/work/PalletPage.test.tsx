/** What the page of a pallet says of its way to the customer and back. */
import { answer, openPage, pallet, resetServer } from "../testing/work";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { PalletPage } from "@/lib/convex/stockApi";

beforeEach(resetServer);

const LEFT = Date.parse("2026-12-01T01:00:00Z");
const show = (page: object, locale: "en" | "th" = "en") => {
  answer("stock/handling:pallet", {
    pallet: pallet("one"),
    state: "gone",
    product: { name: "Film", condition: "ANY" },
    added: { at: LEFT, by: { name: "Nok" } },
    ...{ onTop: [], problems: [], packed: true },
    ended: { at: LEFT, kind: "SHIPPED" },
    ...page,
  } as unknown as PalletPage);
  openPage({ at: "pallet", id: "one" }, { locale });
};
const fact = (name: string) =>
  screen.getByText(name, { selector: "dt" }).closest("div")!;
const sent = (more: object = {}) => ({
  ...{ at: LEFT, to: "PROTERIAL", truckId: "truck", arrival: null },
  ...more,
});

describe("a pallet that left", () => {
  it("says what arrived, when and where", () => {
    show({
      sent: sent({
        arrival: {
          at: LEFT + 60_000,
          by: { name: "Nok" },
          pieces: 90,
          missing: 10,
        },
      }),
    });
    expect(fact("Arrived")).toHaveTextContent(
      /90 pcs.*PROTERIAL.*10 pcs missing/,
    );
    expect(screen.queryByText("Came back", { selector: "dt" })).toBeNull();
  });

  it("says nothing of it while nobody did", () => {
    show({ sent: sent() });
    expect(screen.queryByText("Arrived", { selector: "dt" })).toBeNull();
    expect(screen.queryByText("Made for", { selector: "dt" })).toBeNull();
  });

  it("still says for which job it was made after it came back", () => {
    show({
      ...{ state: "waiting", ended: undefined, buildingId: "house" },
      sent: sent({ cameBackAt: LEFT + 60_000 }),
      madeFor: [{ id: "job", number: "FO69120145", no: 3 }],
    });
    expect(fact("Came back")).toHaveTextContent("PROTERIAL");
    expect(fact("Made for")).toHaveTextContent("FO69120145, pallet 3");
    expect(screen.queryByText("Job", { selector: "dt" })).toBeNull();
  });

  it("says only that it came back when the customer did not take it", () => {
    const at = LEFT + 60_000;
    show({
      ...{ state: "waiting", ended: undefined, buildingId: "house" },
      sent: sent({
        arrival: { at, by: { name: "Nok" }, pieces: 0, missing: 0 },
        cameBackAt: at,
      }),
    });
    expect(fact("Came back")).toHaveTextContent("PROTERIAL");
    expect(screen.queryByText("Arrived", { selector: "dt" })).toBeNull();
  });

  it("says it in Thai too", () => {
    show(
      {
        sent: sent({
          arrival: { at: LEFT, by: { name: "Nok" }, pieces: 100, missing: 0 },
        }),
      },
      "th",
    );
    expect(fact("ถึงลูกค้า")).toHaveTextContent("PROTERIAL");
  });
});
