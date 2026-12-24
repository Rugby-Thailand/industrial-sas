import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { countRefs } from "@/lib/convex/stockApi";
import { downloadCsv } from "@/lib/csv";
import type * as Csv from "@/lib/csv";
import {
  answerCount,
  command,
  count,
  COUNTER,
  line,
  marked,
  now,
  openPage,
  refusal,
  serve,
  setUpCounting,
  written,
} from "../testing/counting";

vi.mock("@/lib/csv", async (original) => ({
  ...(await original<typeof Csv>()),
  downloadCsv: vi.fn(),
}));
setUpCounting();

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => userEvent.click(button(name));
const isAt = (page: string) => waitFor(() => expect(now.page()).toBe(page));
async function choose(name: string | RegExp, reason: string) {
  await userEvent.click(screen.getByRole("combobox", { name }));
  await userEvent.click(await screen.findByRole("option", { name: reason }));
}

const counted = {
  status: "COUNTED",
  by: { id: "u1", name: "Nok" },
  listed: 2,
} as const;
const DIFFERS = [
  line("A1", { ...counted, missing: [marked("2")] }),
  line("A2", {
    ...counted,
    listed: 1,
    found: [marked("5", { at: "B1", productId: "tea", product: "Green tea" })],
  }),
];
const waiting = (over: Parameters<typeof count>[0] = {}) =>
  count({
    status: "REVIEW",
    places: 3,
    counted: 3,
    missing: 1,
    found: 1,
    lines: [...DIFFERS, line("B1", { ...counted, done: true })],
    approval: { own: false, allowed: true },
    ...over,
  });
const show = (value: ReturnType<typeof count>) =>
  serve(countRefs.get, answerCount(value));

describe("what a count found", () => {
  it("shows the differences and corrects the stock with a reason for each", async () => {
    show(waiting());
    const approve = command(countRefs.approve, () => {
      // The count is closed before the answer is here.
      show(
        waiting({
          status: "DONE",
          approvedBy: { id: "u2", name: "Lek" },
          lines: DIFFERS.map((one) => ({
            ...one,
            done: true,
            reason: "THROWN_AWAY",
          })),
        }),
      );
      return written({ historyId: "h1", left: 0, skipped: 1, waiting: 2 });
    });
    openPage("countReview/c1");
    expect(
      screen.getByText("Spots as listed").closest("div"),
    ).toHaveTextContent("1");
    expect(screen.getByText("1 counted, 2 in the system")).toBeVisible();
    expect(
      screen.getByText(
        "Green tea · 40 boxes · listed on B1, will be moved here",
        {
          exact: false,
        },
      ),
    ).toBeVisible();
    expect(now.layer().filter?.places).toEqual(new Set(["A1", "A2"]));

    await press("Approve and correct");
    expect(approve).not.toHaveBeenCalled();
    expect(screen.getByText("2 spots still need a reason.")).toBeVisible();
    const row = (spot: string) =>
      within(document.querySelector<HTMLElement>(`[data-spot="id-${spot}"]`)!);
    await userEvent.click(row("A1").getByRole("combobox"));
    await userEvent.click(
      await screen.findByRole("option", { name: "Damaged and thrown away" }),
    );
    await userEvent.click(row("A2").getByRole("combobox"));
    await userEvent.click(
      await screen.findByRole("option", { name: "Put in the wrong spot" }),
    );
    await press("Approve and correct");
    expect(approve).toHaveBeenCalledWith({
      warehouseId: "w1",
      countId: "c1",
      reasons: [
        { locationId: "id-A1", reason: "THROWN_AWAY" },
        { locationId: "id-A2", reason: "PUT_ELSEWHERE" },
      ],
    });
    // What could not be done is said on the page that stays.
    expect(
      await screen.findByText(
        "2 pallets that were found have no free position and wait for a spot.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "1 pallet was moved or left after the count, so it was not changed.",
      ),
    ).toBeVisible();
    expect(now.message()).toBe("Count C-000007 approved: 2 spots corrected");
    await press("Put them away");
    expect(now.page()).toBe("b1/todo/in");
  });

  it("goes on until nothing is left, and adds up what was skipped", async () => {
    show(waiting());
    const lefts = [3, 1, 0];
    const approve = command(countRefs.approve, () =>
      written({ historyId: "h1", left: lefts.shift(), skipped: 1, waiting: 0 }),
    );
    openPage("countReview/c1");
    for (const spot of ["A1", "A2"]) {
      const box = document
        .querySelector<HTMLElement>(`[data-spot="id-${spot}"]`)!
        .querySelector<HTMLElement>('[role="combobox"]')!;
      await userEvent.click(box);
      await userEvent.click(
        await screen.findByRole("option", { name: "Not known yet" }),
      );
    }
    await press("Approve and correct");
    await waitFor(() => expect(approve).toHaveBeenCalledTimes(3));
    // Each part is a request of its own.
    expect(new Set(approve.requests).size).toBe(3);
    show(waiting({ status: "DONE" }));
    expect(
      await screen.findByText(
        "3 pallets were moved or left after the count, so they were not changed.",
      ),
    ).toBeVisible();
  });

  it("counts a part against the spots that differ, in both places", async () => {
    const third = line("B1", { ...counted, missing: [marked("4")] });
    show(waiting({ places: 200, lines: [...DIFFERS, third] }));
    const answers = [written({ left: 1, skipped: 0, waiting: 0 })];
    // The second part is still on its way.
    command(countRefs.approve, () => answers.shift() ?? new Promise(() => {}));
    openPage("countReview/c1");
    await choose("The same reason for all", "Not known yet");
    await press("Approve and correct");
    const said = "2 of 3 spots corrected";
    expect(await screen.findAllByText(said)).toHaveLength(2);
  });

  it("goes on after a part was refused", async () => {
    show(waiting({ lines: [DIFFERS[0]!] }));
    const answers = [
      written({ left: 2, skipped: 1, waiting: 0 }),
      refusal("PLACE_FULL", { place: "A1" }),
      written({ left: 0, skipped: 1, waiting: 0 }),
    ];
    const approve = command(countRefs.approve, () => answers.shift());
    openPage("countReview/c1");
    await choose("Why?", "Not known yet");
    await press("Approve and correct");
    expect(await screen.findByRole("alert")).toBeVisible();
    await press("Approve and correct");
    await waitFor(() => expect(approve).toHaveBeenCalledTimes(3));
    show(waiting({ status: "DONE" }));
    expect(
      await screen.findByText(/^2 pallets were moved or left/),
    ).toBeVisible();
  });

  it("gives all of them one reason, and shows a refusal", async () => {
    show(
      waiting({
        lines: [...DIFFERS, line("B1", { ...counted, missing: [marked("4")] })],
      }),
    );
    const approve = command(
      countRefs.approve,
      refusal("COUNT_CLOSED", { number: "C-000007" }),
    );
    openPage("countReview/c1");
    await choose("The same reason for all", "Used inside");
    await press("Approve and correct");
    expect(approve).toHaveBeenCalledWith(
      expect.objectContaining({
        reasons: ["A1", "A2", "B1"].map((code) => ({
          locationId: `id-${code}`,
          reason: "USED_INSIDE",
        })),
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Count C-000007 is closed.",
    );
    expect(button("Approve and correct")).toBeEnabled();
  });

  it("sends one spot back, and goes there", async () => {
    show(waiting());
    const again = command(countRefs.again, () => {
      show(waiting({ status: "OPEN", counted: 2 }));
      return written();
    });
    openPage("countReview/c1", { world: { counting: { A2: "AGAIN" } } });
    await press("Count A2 again");
    await isAt("b1/count/c1/id-A2");
    expect(again).toHaveBeenCalledWith({
      warehouseId: "w1",
      countId: "c1",
      locationIds: ["id-A2"],
    });
    expect(now.message()).toBe("1 spot sent back to be counted again");
  });

  it("says who may not approve, and why", () => {
    show(waiting({ approval: { own: true, allowed: false } }));
    openPage("countReview/c1");
    expect(
      screen.getByText(
        "You counted some of these spots yourself. Somebody else has to approve them.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
  });
  it("is only read by somebody who counts", () => {
    show(waiting({ approval: { own: false, allowed: false } }));
    openPage("countReview/c1", { rights: COUNTER });
    expect(
      screen.getByText("Someone who approves counts looks at this next."),
    ).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
  it("marks an owner who approves their own count", () => {
    show(waiting({ approval: { own: true, allowed: true } }));
    openPage("countReview/c1", { locale: "th" });
    expect(
      screen.getByText("คุณเป็นคนนับบางช่องเอง ประวัติจะบันทึกไว้"),
    ).toBeVisible();
    expect(button("อนุมัติและแก้สต็อก")).toBeVisible();
  });
});

describe("a count that runs", () => {
  it("shows how far it is, and hides the numbers of a blind one", async () => {
    show(
      count({
        blind: true,
        counted: 1,
        lines: [
          line("A1", { ...counted, countedAt: 0 }),
          line("A2", { expected: [marked("3")] }),
        ],
      }),
    );
    openPage("countReview/c1");
    expect(
      screen.getByRole("meter", { name: "1 of 2 spots counted" }),
    ).toBeVisible();
    expect(now.layer().hidden).toEqual(new Set(["A2"]));
    await press("Download for Excel");
    const [name, file] = vi.mocked(downloadCsv).mock.lastCall!;
    expect(name).toBe("C-000007.csv");
    expect(file).toContain('"A1","2","2"');
    expect(file).toContain('"A2","",""');
    await press("Continue counting");
    expect(now.page()).toMatch(/^b1\/count\/c1/);
  });

  it("is cancelled after a question", async () => {
    show(count());
    const cancel = command(countRefs.cancel, () => {
      show(count({ status: "CANCELLED" }));
      return written();
    });
    openPage("countReview/c1");
    await press("Cancel the count");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Nothing was counted yet.");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel the count" }),
    );
    expect(cancel).toHaveBeenCalledWith({ warehouseId: "w1", countId: "c1" });
    expect(
      await screen.findByText(
        "This count was cancelled. The stock was not changed.",
      ),
    ).toBeVisible();
    await waitFor(() => expect(now.message()).toBe("Count C-000007 cancelled"));
  });

  it("opens in the building it belongs to", async () => {
    show(count({ buildingId: "b2" as never }));
    openPage("countReview/c1");
    expect(screen.getByText("This count is in Hall 2.")).toBeVisible();
    await press("Open it there");
    expect(now.page()).toBe("b2/countReview/c1");
  });

  it("says when it is not there", () => {
    serve(countRefs.get, null);
    openPage("countReview/c9");
    expect(screen.getByText(/This count is not here/)).toBeVisible();
  });
});
