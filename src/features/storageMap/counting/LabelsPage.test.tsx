import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as Kit from "@/features/storageKit";
import { describe, expect, it, vi } from "vitest";
import {
  now,
  openPage,
  pallet,
  place,
  setUpCounting,
} from "../testing/counting";

vi.mock("@/features/storageKit", async (original) => ({
  ...(await original<typeof Kit>()),
  QrCode: ({ value, label }: { value: string; label: string }) => (
    <span role="img" aria-label={label} data-value={value} />
  ),
}));
setUpCounting();

const labels = (within_: HTMLElement = document.body) =>
  within(within_)
    .queryAllByRole("img")
    .map((label) => label.dataset.value ?? label.getAttribute("aria-label"));
async function choose(name: string, option: string | RegExp) {
  await userEvent.click(screen.getByRole("combobox", { name }));
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

describe("labels", () => {
  it("prints the spots of one area, with codes a scanner knows", () => {
    openPage("labels");
    expect(labels()).toEqual([
      "ISAS:LOCATION:1:id-A1",
      "ISAS:LOCATION:1:id-A2",
      "ISAS:LOCATION:1:id-A3",
    ]);
    expect(
      screen.getByRole("button", { name: "Print 3 labels" }),
    ).toBeVisible();
    expect(now.layer().filter?.places).toEqual(new Set(["A1", "A2", "A3"]));
  });

  it("starts with the spots that were picked, and changes them on the map", async () => {
    openPage("labels", { chosen: ["B1"] });
    expect(labels()).toEqual(["ISAS:LOCATION:1:id-B1"]);
    act(() => void now.layer().onPick?.("A2", { codes: ["A2"] } as never));
    expect(labels()).toEqual([
      "ISAS:LOCATION:1:id-A2",
      "ISAS:LOCATION:1:id-B1",
    ]);
    act(() => void now.layer().onPick?.("B1", { codes: ["B1"] } as never));
    expect(labels()).toEqual(["ISAS:LOCATION:1:id-A2"]);
    act(() => void now.layer().onSelectArea?.(["A1", "A2"]));
    expect(labels()).toHaveLength(2);
    await choose("Which spots", "All 4 spots");
    expect(labels()).toHaveLength(4);
  });

  it("does not print before every pallet and product is read", () => {
    const world = { waiting: [pallet("9")], unplacedLoading: true };
    openPage("labels//pallets", { world });
    expect(labels()).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Print/ })).toBeNull();
    now.change({ ...world, unplacedLoading: false });
    expect(labels()).toEqual(["ISAS:PALLET:1:9"]);
    expect(screen.getByRole("button", { name: /^Print/ })).toBeEnabled();
  });

  it("makes strips for the floor", async () => {
    openPage("labels");
    await userEvent.click(screen.getByRole("radio", { name: "Floor strips" }));
    expect(now.page()).toBe("b1/labels/strips");
    const strip = screen.getByRole("img", { name: "Floor strip of A1" });
    expect(strip).toHaveTextContent("A1");
    expect(strip.querySelectorAll("rect").length).toBeGreaterThan(10);
  });

  it("prints pallets that wait, or the ones that were ticked", async () => {
    const world = { waiting: [pallet("9", { lot: "L7" })] };
    openPage("labels//pallets", { world });
    expect(labels()).toEqual(["ISAS:PALLET:1:9"]);
    expect(screen.getByText("Lot L7")).toBeVisible();
    await choose("Which pallets", "Every pallet in this building (6)");
    expect(labels()).toHaveLength(6);
  });
  it("starts with the ticked pallets", () => {
    openPage("labels//pallets", { picked: ["1", "4"] });
    expect(labels()).toEqual(["ISAS:PALLET:1:1", "ISAS:PALLET:1:4"]);
  });
  it("says where to find pallets when none waits", async () => {
    openPage("labels//pallets", { world: { standing: [] } });
    expect(
      screen.getByText(/No pallet waits for a spot|Tick pallets/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Print/ })).toBeNull();
  });

  it("shows some of many, and prints all of them", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const places = Array.from({ length: 70 }, (_, i) =>
      place(`C${i + 1}`, i * 2_000),
    );
    openPage("labels", { world: { places, standing: [] }, locale: "th" });
    expect(labels()).toHaveLength(60);
    expect(screen.getByText(/60.*70/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /พิมพ์.*70/ }));
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(labels()).toHaveLength(130);
  });
});
