/** Where checking the count is a must, the map leads to the storing page. */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { palletRefs } from "@/lib/convex/stockApi";
import { DEFAULT_STOCK_SETTINGS } from "../../../../convex/model/stock/settings";
import {
  command,
  DeskProbe,
  left,
  now,
  on,
  openDesk,
  openPage,
  pallet,
  place,
  query,
  refusal,
  setUpPlacing,
} from "../testing/placing";
import { withFlow } from "../testing/withFlow";

setUpPlacing();
beforeEach(() => left.mockClear());

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const rules = withFlow({
  ...DEFAULT_STOCK_SETTINGS,
  flow: { count: "must" },
});
const places = [place("A1"), place("A2")];
/** The server says of these that they still have to be counted. */
const uncounted = (...ids: string[]) =>
  query(palletRefs.pallet, ({ palletId }) => ({
    ok: true,
    value: { uncounted: ids.includes(palletId as string) },
  }));

describe("one pallet that has to be counted", () => {
  it("is put away on its storing page, and Back finds it ticked", async () => {
    uncounted("1");
    const put = command(palletRefs.putAway);
    const world = { places, waiting: [pallet("1")], rules };
    const view = openPage("put", world, { picked: ["1"] });
    fireEvent.click(button("Mark 1 as placed"));
    expect(left).toHaveBeenCalledWith(
      expect.stringMatching(/^\/storage-map\/store\?pallet=1&spot=id-A[12]$/),
    );
    expect(put).not.toHaveBeenCalled();
    // The map is opened again at the address it was left from.
    const address = window.location.search;
    view.unmount();
    expect(address).toContain("at=put");
    openDesk(<DeskProbe />, world, { search: address });
    expect([...now.desk().picked]).toEqual(["1"]);
  });

  it("is confirmed on its storing page", async () => {
    uncounted("1");
    const confirm = command(palletRefs.confirm);
    openPage("place/id-A1", {
      places,
      standing: [on("A1", pallet("1"), { state: "reserved" })],
      rules,
    });
    fireEvent.click(button(/^Mark 1/));
    expect(left).toHaveBeenCalledWith("/storage-map/store?pallet=1&spot=id-A1");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("is put away here when it was counted", async () => {
    uncounted();
    const put = command(palletRefs.putAway);
    openPage(
      "put",
      { places, waiting: [pallet("1")], rules },
      { picked: ["1"] },
    );
    fireEvent.click(button("Mark 1 as placed"));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(left).not.toHaveBeenCalled();
  });
});

describe("several pallets, one of which has to be counted", () => {
  it("names it, leads to it, and stores the others without it", async () => {
    const put = command(
      palletRefs.putAway,
      refusal("COUNT_FIRST", { pallet: "P-2" }),
    );
    openPage(
      "put",
      { places, waiting: [pallet("1"), pallet("2")], rules },
      { picked: ["1", "2"] },
    );
    fireEvent.click(button("Mark 2 as placed"));
    fireEvent.click(await screen.findByRole("button", { name: "Count P-2" }));
    await waitFor(() =>
      expect(left).toHaveBeenCalledWith(
        expect.stringMatching(/^\/storage-map\/store\?pallet=2&spot=/),
      ),
    );
    await act(async () => {
      fireEvent.click(button("Store the others"));
    });
    fireEvent.click(button("Mark 1 as placed"));
    await waitFor(() =>
      expect(put).toHaveBeenLastCalledWith(
        expect.objectContaining({ palletIds: ["1"] }),
      ),
    );
    expect(now.page()).not.toBeNull();
  });
});
