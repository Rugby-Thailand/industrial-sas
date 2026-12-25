import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { layoutPlanRefs } from "@/lib/convex/stockApi";
import {
  answered,
  command,
  now,
  openOffice,
  query,
  setUpPlacing,
} from "../testing/office";
import { changedSizes } from "./measures";

setUpPlacing();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const measure = (id: string, over: object = {}) => ({
  id,
  label: { en: `Wall ${id}`, th: `ผนัง ${id}` },
  value: 10,
  from: { en: "the 2025 survey", th: "การสำรวจปี 2025" },
  no: 1,
  ...over,
});
const plan = (over: object = {}) => ({
  key: "hall",
  buildingCode: "H1",
  name: { en: "Main hall", th: "อาคารหลัก" },
  buildingId: "b1",
  inApp: true,
  upToDate: false,
  revision: "r2",
  places: 80,
  added: 2,
  changed: 1,
  details: 0,
  removed: 0,
  blocks: [],
  blockCount: 0,
  measures: [measure("a"), measure("b", { measured: 5, no: 2 })],
  ...over,
});
/** Answers one after the other, and keeps what was asked. */
function steps(...answers: readonly unknown[]) {
  const heard = vi.fn<(args: Record<string, unknown>) => void>();
  let i = 0;
  registerTestMutation(
    layoutPlanRefs.apply,
    async (args: Record<string, unknown>) => {
      heard(args);
      const answer = answers[Math.min(i++, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return answered(answer);
    },
  );
  return heard;
}

describe("layouts", () => {
  it("applies a layout step by step until it is done", async () => {
    query(layoutPlanRefs.list, () => answered([plan()]));
    const apply = steps(
      { written: true, done: false, left: 3 },
      { written: true, done: true, left: 0 },
    );
    openOffice("at=layouts");
    expect(
      screen.getByText("2 new spots · 1 spot moves or changes size"),
    ).toBeVisible();
    fireEvent.click(button("Use this layout"));
    await waitFor(() =>
      expect(now.message()).toBe("Main hall now has its newest layout"),
    );
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith({
      warehouseId: "w1",
      key: "hall",
      revision: "r2",
    });
  });

  it("goes on with the rest after the connection was lost", async () => {
    query(layoutPlanRefs.list, () => answered([plan()]));
    steps({ written: true, done: false, left: 3 }, new Error("offline"), {
      written: true,
      done: true,
      left: 0,
    });
    openOffice("at=layouts");
    fireEvent.click(button("Use this layout"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "It stopped half way.",
    );
    fireEvent.click(button("Continue"));
    await waitFor(() =>
      expect(now.message()).toBe("Main hall now has its newest layout"),
    );
  });

  it("does not start while stock is in the way", async () => {
    query(layoutPlanRefs.list, () =>
      answered([
        plan({
          blocks: [{ kind: "HOLDS_PALLETS", code: "A1", pallets: 2 }],
          blockCount: 1,
        }),
      ]),
    );
    openOffice("at=layouts");
    expect(
      screen.queryByRole("button", { name: "Use this layout" }),
    ).toBeNull();
    fireEvent.click(button(/A1 goes, but 2 pallets stand there/));
    await waitFor(() => expect(now.page()).toBe("spot/id-A1"));
  });

  it("asks before it renames spots of another building", async () => {
    query(layoutPlanRefs.list, () =>
      answered([
        plan({
          blocks: [
            {
              kind: "CODE_USED",
              code: "A1",
              building: "Old",
              newCode: "A1-OLD",
            },
          ],
          blockCount: 1,
        }),
      ]),
    );
    const apply = steps({ written: true, done: true, left: 0 });
    openOffice("at=layouts");
    expect(
      screen.queryByRole("button", { name: "Use this layout" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /new names/ }));
    fireEvent.click(button("Use this layout"));
    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(apply.mock.calls[0]![0].renameOld).toBe(true);
  });

  it("is not for everybody", () => {
    openOffice("at=layouts", { grants: [] });
    expect(screen.getByText("You may not change layouts.")).toBeVisible();
  });
});

describe("building measurements", () => {
  const layout = {
    w: 1,
    d: 1,
    h: 1,
    floors: [],
    places: [],
    areas: [],
    racks: [],
    signs: [],
  };
  const drawn = (over: object = {}) => ({
    drawn: true,
    layout,
    canSave: true,
    added: 0,
    changed: 4,
    details: 0,
    removed: 0,
    blocks: [],
    blockCount: 0,
    problems: [],
    problemCount: 0,
    ...over,
  });
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("draws a typed size, saves it and redraws the building", async () => {
    query(layoutPlanRefs.list, () => answered([plan({ upToDate: true })]));
    const tried = vi.fn((_: Record<string, unknown>) => answered(drawn()));
    query(layoutPlanRefs.tryMeasures, tried);
    const set = command(
      layoutPlanRefs.setMeasures,
      answered({ written: true, replayed: false }),
    );
    const apply = steps({ written: true, done: true, left: 0 });
    openOffice("at=measures");
    expect(screen.getByText("1 of 2 still to check on site")).toBeVisible();
    type("No. 1: Wall a", "9.6");
    expect(
      await screen.findByText("4 spots move or change size"),
    ).toBeVisible();
    // The page tells the map just after it is drawn itself.
    await waitFor(() => expect(now.layer().layout).toBe(layout));
    fireEvent.click(button("Save 1 size"));
    await waitFor(() =>
      expect(now.message()).toBe("The map has the new sizes"),
    );
    const values = [{ measureId: "a", value: 9.6 }];
    expect(tried.mock.lastCall![0].values).toEqual(values);
    expect(set).toHaveBeenCalledWith({
      warehouseId: "w1",
      key: "hall",
      values,
    });
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("does not save what the stock has no room for", async () => {
    query(layoutPlanRefs.list, () => answered([plan({ upToDate: true })]));
    query(layoutPlanRefs.tryMeasures, () =>
      answered(
        drawn({
          canSave: false,
          blocks: [
            {
              kind: "PALLETS_DO_NOT_FIT",
              code: "A1",
              pallets: 2,
              reason: { code: "STACKS_TOO_HIGH", high: 2 },
            },
          ],
          blockCount: 1,
        }),
      ),
    );
    openOffice("at=measures&id=hall");
    type("No. 1: Wall a", "2");
    expect(
      await screen.findByText(
        "A1: the pallets do not fit any more. They stand 2 high there now.",
      ),
    ).toBeVisible();
    expect(button("Save 1 size")).toBeDisabled();
  });

  it("leaves a newer layout to who looks at it", async () => {
    query(layoutPlanRefs.list, () => answered([plan()]));
    query(layoutPlanRefs.tryMeasures, () => answered(drawn()));
    command(
      layoutPlanRefs.setMeasures,
      answered({ written: true, replayed: false }),
    );
    const apply = steps({ written: true, done: true, left: 0 });
    openOffice("at=measures");
    fireEvent.click(button("Use the plan’s size for Wall b"));
    await waitFor(() => expect(button("Save 1 size")).toBeEnabled());
    fireEvent.click(button("Save 1 size"));
    await waitFor(() =>
      expect(now.message()).toBe(
        "Sizes saved. The map changes once the layout is put to use.",
      ),
    );
    expect(apply).not.toHaveBeenCalled();
  });

  it("says which box is empty instead of saving the others", async () => {
    query(layoutPlanRefs.list, () => answered([plan({ upToDate: true })]));
    query(layoutPlanRefs.tryMeasures, () => answered(drawn()));
    const set = command(
      layoutPlanRefs.setMeasures,
      answered({ written: true, replayed: false }),
    );
    steps({ written: true, done: true, left: 0 });
    openOffice("at=measures");
    type("No. 1: Wall a", "9.6");
    const [, second] = screen.getAllByRole("textbox");
    fireEvent.change(second!, { target: { value: "" } });
    await screen.findByText("4 spots move or change size");
    fireEvent.click(button("Save 1 size"));
    expect(screen.getByText("Enter a size from 0.05 to 500 m.")).toBeVisible();
    expect(second).toHaveFocus();
    expect(set).not.toHaveBeenCalled();
  });

  it("asks before Back throws a size away", async () => {
    query(layoutPlanRefs.list, () => answered([plan()]));
    query(layoutPlanRefs.tryMeasures, () => answered(drawn()));
    openOffice("at=measures");
    type("No. 1: Wall a", "9.6");
    fireEvent.click(button("Back"));
    const question = await screen.findByRole("dialog");
    fireEvent.click(within(question).getAllByRole("button")[0]!);
    expect(now.page()).toBe("measures");
  });

  it("sends a size that was checked, also when it is the plan's", () => {
    const sizes = [measure("a"), measure("b", { measured: 5 })] as never;
    expect(
      changedSizes(sizes, {
        a: { value: 10, plan: false },
        b: { value: 5, plan: false },
      }),
    ).toEqual({ values: [{ measureId: "a", value: 10 }], unclear: false });
    expect(
      changedSizes(sizes, {
        a: { value: null, plan: false },
        b: { value: 10, plan: true },
      }),
    ).toEqual({ values: [{ measureId: "b", value: null }], unclear: true });
  });
});
