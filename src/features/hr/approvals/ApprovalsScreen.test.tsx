import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  accessChange,
  at,
  correction,
  expense,
  leave,
  NOW,
  openApprovals,
  overtime,
  pass,
  request,
  startApprovals,
  type ApprovalsServer,
} from "@tests/fixtures/hr-approvals";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { chooseOption } from "@tests/fixtures/select-control";

import { hrRefs } from "@/lib/convex/hrApi";

import type { Outcome } from "./items";
import { UnsavedAnswers } from "./UnsavedAnswers";
import { HOLD_MS } from "./useRowDecision";

let server: ApprovalsServer;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  server = startApprovals();
});
afterEach(() => vi.useRealTimers());

/** As a person reads it: the drawing joins dates with characters nobody sees. */
const read = (element: Element) =>
  (element.textContent ?? "")
    .replaceAll("\u2060", "")
    .replaceAll("\u00a0", " ");
const rows = () =>
  within(screen.getByRole("list", { name: "Waiting for you" }))
    .getAllByRole("listitem")
    .filter((row) => row.hasAttribute("data-row"));
const rowOf = (name: string) => rows().find((row) => read(row).includes(name))!;
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();
const reason = () => screen.getByRole("textbox", { name: "Reason" });
const why = (text: string) =>
  fireEvent.change(reason(), { target: { value: text } });
/** The list gives the focus back a moment after it closes. */
const choose = async (label: string, option: string) => {
  chooseOption(label, option);
  await pass(0);
};
const LEAVE = "Annual leave 28 – 30 Dec, Mali Suk";
const OT = "Overtime Sat 26 Dec, Somchai Kaew";

describe("a decision", () => {
  beforeEach(() => {
    server.items = [
      overtime("r1", "Somchai Kaew"),
      leave("l1", "Mali Suk"),
      correction("c1", "Nok Dee"),
    ];
  });

  it("waits five seconds, is sent once, says so and leaves", async () => {
    openApprovals();
    press(`Approve: ${OT}`);
    expect(button(`Undo: ${OT}`)).toHaveFocus();
    await pass(HOLD_MS - 1);
    expect(server.sent()).toEqual([]);
    await pass(1);
    expect(server.sent()).toEqual([
      ["request", { id: "r1", outcome: "APPROVED", expectedVersion: 1 }],
    ]);
    expect(read(rowOf("Somchai"))).toContain("Approved");
    // The next row, never another decision.
    expect(document.activeElement).toHaveAccessibleName(
      "Mali Suk Annual leave 28 – 30 Dec",
    );
    await pass(3_000);
    expect(rows()).toHaveLength(2);
    expect(server.calls).toHaveLength(1);
  });

  it("hands focus to the next row if keyboard focus returned to a decided row before it leaves", async () => {
    openApprovals();
    press(`Approve: ${OT}`);
    await pass(HOLD_MS);
    const decided = rowOf("Somchai");
    expect(decided).toHaveAttribute("data-decided", "true");
    within(decided)
      .getByRole("button", { name: /^Somchai/u })
      .focus();
    expect(
      within(decided).getByRole("button", { name: /^Somchai/u }),
    ).toHaveFocus();
    await pass(3_000);
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toHaveAccessibleName(
      "Mali Suk Annual leave 28 – 30 Dec",
    );
  });

  it("Undo sends nothing and gives the row back", async () => {
    openApprovals();
    press(`Approve: ${OT}`);
    await pass(2_000);
    press(`Undo: ${OT}`);
    await pass(60_000);
    expect(server.calls).toEqual([]);
    expect(button(`Approve: ${OT}`)).toBeEnabled();
    expect(
      within(rowOf("Somchai")).getByRole("button", { name: /^Somchai/u }),
    ).toHaveFocus();
  });

  it("leaving the page sends what still waited", async () => {
    const page = openApprovals();
    press(`Approve: ${OT}`);
    page.unmount();
    await pass(0);
    expect(server.sent()).toEqual([
      ["request", { id: "r1", outcome: "APPROVED", expectedVersion: 1 }],
    ]);
  });

  it("says on the next page when an answer sent on leaving was refused", async () => {
    server.refusals.set("r1", "PERIOD_CLOSED");
    const page = openApprovals();
    press(`Approve: ${OT}`);
    page.unmount();
    await pass(0);
    renderWithIntl(<UnsavedAnswers />, { locale: "en" });
    expect(read(screen.getByRole("alert"))).toContain(
      "Overtime Sat 26 Dec · Somchai Kaew",
    );
    press("Close");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing on the next page when it was saved", async () => {
    const page = openApprovals();
    press(`Approve: ${OT}`);
    page.unmount();
    await pass(0);
    renderWithIntl(<UnsavedAnswers />, { locale: "en" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing when the page is left while a saved answer is on its way", async () => {
    let answer = () => {};
    server.accept(
      "request",
      hrRefs.decideRequest,
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ written: true });
        }),
    );
    const page = openApprovals();
    press(`Approve: ${OT}`);
    await pass(HOLD_MS);
    expect(server.calls).toHaveLength(1);
    page.unmount();
    answer();
    await pass(0);
    renderWithIntl(<UnsavedAnswers />, { locale: "en" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells only the person who answered, in that company", async () => {
    server.refusals.set("r1", "PERIOD_CLOSED");
    const page = openApprovals();
    press(`Approve: ${OT}`);
    page.unmount();
    await pass(0);
    startApprovals();
    renderWithIntl(<UnsavedAnswers />, { locale: "en" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("two rows can wait at the same time", async () => {
    openApprovals();
    press(`Approve: ${OT}`);
    await pass(1_000);
    press(`Approve: ${LEAVE}`);
    press(`Undo: ${OT}`);
    await pass(HOLD_MS);
    expect(server.sent()).toEqual([
      [
        "leave",
        { leaveRequestId: "l1", expectedVersion: 1, decision: "APPROVE" },
      ],
    ]);
  });

  it("a refused command says why in its row, which can be decided again", async () => {
    server.refusals.set("r1", "PERIOD_CLOSED");
    openApprovals();
    press(`Approve: ${OT}`);
    await pass(HOLD_MS);
    expect(within(rowOf("Somchai")).getByRole("alert")).toBeVisible();
    press(`Approve: ${OT}`);
    await pass(HOLD_MS);
    expect(server.calls).toHaveLength(2);
    expect(read(rowOf("Somchai"))).toContain("Approved");
  });
});

describe("saying no", () => {
  it("asks for a reason before anything is sent, and offers two ways", async () => {
    server.items = [leave("l1", "Mali Suk")];
    openApprovals();
    press(`Send back: ${LEAVE}`);
    expect(reason()).toHaveFocus();
    press("Send back to fix");
    expect(screen.getByRole("alert")).toBeVisible();
    expect(reason()).toBeInvalid();
    await pass(HOLD_MS);
    expect(server.calls).toEqual([]);

    why("Too many away");
    press("Do not approve");
    await pass(HOLD_MS);
    expect(server.sent()).toEqual([
      [
        "leave",
        {
          leaveRequestId: "l1",
          expectedVersion: 1,
          decision: "REJECT",
          reason: "Too many away",
        },
      ],
    ]);
  });

  it("Undo goes back to the form with its reason", async () => {
    server.items = [leave("l1", "Mali Suk")];
    openApprovals();
    press(`Send back: ${LEAVE}`);
    why("Too many away");
    press("Send back to fix");
    press(`Undo: ${LEAVE}`);
    expect(reason()).toHaveValue("Too many away");
    fireEvent.keyDown(reason(), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Reason" })).toBeNull();
    await pass(60_000);
    expect(server.calls).toEqual([]);
  });

  it("offers one way for a time correction, which can only go back", async () => {
    server.items = [correction("c1", "Nok Dee")];
    openApprovals();
    press(/^Send back: Fix time/u);
    noButton("Do not approve");
    why("Wrong day");
    press("Send back to fix");
    await pass(HOLD_MS);
    expect(server.sent()).toEqual([
      [
        "correction",
        {
          correctionId: "c1",
          expectedVersion: 1,
          decision: "RETURN",
          reason: "Wrong day",
        },
      ],
    ]);
  });

  it("offers none for leave the law gives, until it no longer fits", async () => {
    server.items = [
      leave("l1", "Mali Suk", { type: "SICK", canDecline: false }),
    ];
    server.refusals.set("l1", "LEAVE_PLAN_CHANGED");
    openApprovals();
    noButton(/^Send back/u);
    press(/^Approve/u);
    await pass(HOLD_MS);
    expect(button(/^Send back/u)).toBeEnabled();
  });

  it("answers a cancellation in its own words and with its own commands", async () => {
    server.items = [
      overtime("r1", "Somchai Kaew", { purpose: "CANCELLATION" }),
      leave("l1", "Mali Suk", { purpose: "CANCELLATION", hasSteps: true }),
    ];
    openApprovals();
    press(/^Let them cancel: .*Somchai Kaew$/u);
    press(/^Let them cancel: .*Mali Suk$/u);
    await pass(HOLD_MS);
    expect(server.sent()).toEqual([
      ["cancellation", { id: "r1", confirm: true, expectedVersion: 1 }],
      [
        "leaveStep",
        {
          leaveRequestId: "l1",
          expectedVersion: 1,
          decision: "CONFIRM_CANCEL",
        },
      ],
    ]);
  });
});

describe("money and access", () => {
  it("money opens before it can be approved, with its lines and files", async () => {
    server.items = [expense("r1", "Somchai Kaew")];
    openApprovals();
    expect(read(rowOf("Somchai"))).toContain("฿1,234.50");
    noButton(/^Approve/u);
    press(/^Somchai Kaew Expense/u);
    expect(read(rowOf("Somchai"))).toMatch(/Fuel.*Toll · Motorway 7/u);
    await pass(0);
    expect(screen.getByRole("link", { name: "Open fuel.jpg" })).toHaveAttribute(
      "href",
      "https://files.test/f1",
    );
    press(/^Approve/u);
    await pass(HOLD_MS);
    expect(server.sent()).toEqual([
      ["request", { id: "r1", outcome: "APPROVED", expectedVersion: 1 }],
    ]);
  });

  it("says beside a file that it cannot be opened, until it can", async () => {
    const file = (id: string) => ({
      id,
      fileName: `${id}.jpg`,
      contentType: "image/jpeg",
      size: 9,
    });
    server.items = [
      leave("l1", "Somchai Kaew", {
        attachments: [file("fine"), file("gone"), file("broken")],
      }),
    ];
    server.closedFiles.set("gone", "REFUSED").set("broken", "BROKEN");
    openApprovals();
    press(/^Somchai Kaew/u);
    // Nothing is wrong yet: the links are on their way.
    expect(screen.queryByText("Cannot be opened")).toBeNull();
    await pass(0);
    // One file that fails leaves the others as they are.
    expect(screen.getByRole("link", { name: "Open fine.jpg" })).toBeVisible();
    for (const name of ["Open gone.jpg", "Open broken.jpg"]) {
      expect(button(name)).toBeDisabled();
      expect(button(name)).toHaveAccessibleDescription("Cannot be opened");
    }
    expect(screen.getAllByText("Cannot be opened")).toHaveLength(2);
    // It is asked for again a minute later.
    server.closedFiles.delete("broken");
    await pass(60_000);
    expect(screen.getByRole("link", { name: "Open broken.jpg" })).toBeVisible();
    expect(screen.getAllByText("Cannot be opened")).toHaveLength(1);
  });

  it("says when the days used before the app counted are not in the number", () => {
    server.items = [
      leave("l1", "Mali Suk", { left: 5, uncountedBefore: "2026-12-22" }),
      leave("l2", "Nok Dee", { left: 5, uncountedBefore: null }),
    ];
    openApprovals();
    expect(read(rowOf("Mali"))).toContain(
      "5 days left · days before 22 Dec not counted",
    );
    expect(read(rowOf("Nok"))).not.toContain("not counted");
  });

  it("an access change says who asked and how long is left, is sent at once and has no Undo", async () => {
    server.items = [accessChange("a1")];
    openApprovals();
    expect(read(rowOf("Nok"))).toMatch(/Wipa J\. asked · 5 hours left/u);
    noButton(/^Approve/u);
    press(/^Nok Dee/u);
    expect(read(rowOf("Nok"))).toContain("Payroll officer");
    press(/^Approve/u);
    noButton(/^Undo/u);
    await pass(0);
    expect(server.sent()).toEqual([
      ["access", { approvalId: "a1", decision: "APPROVE" }],
    ]);
    expect(read(rowOf("Nok"))).toContain("Approved");
    noButton(/^Undo/u);
  });

  it("names a built-in role in the reader's language and a role of their own as it is called", async () => {
    server.items = [
      accessChange("a1", { targetName: null }),
      accessChange("a2", {
        targetName: null,
        role: { key: "CUSTOM_1", name: "Night desk", seeded: false },
      }),
    ];
    openApprovals("th");
    const [builtIn, custom] = [/^เจ้าหน้าที่เงินเดือน/u, /^Night desk/u].map(
      (name) => read(button(name).closest("li")!),
    );
    // As the row's name, and beside the picture.
    expect(builtIn!.split("เจ้าหน้าที่เงินเดือน")).toHaveLength(3);
    expect(builtIn).not.toMatch(/Payroll/iu);
    expect(custom!.split("Night desk")).toHaveLength(3);
  });

  it("an access change is turned down without a reason", async () => {
    server.items = [accessChange("a1")];
    openApprovals();
    press(/^Nok Dee/u);
    fireEvent.click(
      within(rowOf("Nok")).getByRole("button", {
        name: /^Do not approve|^Send/u,
      }),
    );
    await pass(0);
    expect(server.sent()).toEqual([
      ["access", { approvalId: "a1", decision: "REJECT" }],
    ]);
  });

  it("an access change the reader may not approve says why and can be turned down", async () => {
    server.items = [accessChange("a1", { blockedBy: "SELF_ESCALATION" })];
    openApprovals();
    press(/^Nok Dee/u);
    expect(button(/^Approve/u)).toHaveAccessibleDescription(
      "This changes your own permissions. Another administrator must approve it.",
    );
    press(/^Approve/u);
    await pass(0);
    expect(server.calls).toEqual([]);
    press(/^Send back|^Do not approve/u);
    await pass(0);
    expect(server.sent()).toEqual([
      ["access", { approvalId: "a1", decision: "REJECT" }],
    ]);
  });

  it("an access change leaves when its 48 hours are over", async () => {
    server.items = [accessChange("a1", { expiresAt: NOW + 90_000 })];
    openApprovals();
    expect(rows()).toHaveLength(1);
    await pass(120_000);
    expect(screen.getByText("Nothing is waiting")).toBeVisible();
  });
});

describe("somebody else was first", () => {
  const approved: Outcome = {
    ok: true,
    result: "APPROVED",
    by: "Arthit Wong",
    at: at("2026-12-23", "10:41"),
  };

  it("the row says who and when, then leaves, and is no error", async () => {
    server.items = [overtime("r1", "Somchai Kaew"), leave("l1", "Mali Suk")];
    openApprovals();
    press(/^Somchai Kaew Overtime/u);
    server.outcomes.set("r1", approved);
    await server.publish(() => {
      server.items = server.items.slice(1);
    });
    expect(read(rowOf("Somchai"))).toMatch(
      /Arthit W\. approved this · 10:41/iu,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    noButton(`Approve: ${OT}`);
    await pass(6_000);
    expect(rows()).toHaveLength(1);
    expect(server.calls).toEqual([]);
  });

  it("a decision already on its way ends the same way", async () => {
    server.items = [overtime("r1", "Somchai Kaew")];
    server.outcomes.set("r1", approved);
    server.refusals.set("r1", "REQUEST_NOT_PENDING");
    openApprovals();
    press(`Approve: ${OT}`);
    await pass(HOLD_MS);
    expect(read(rowOf("Somchai"))).toMatch(/Arthit W\./u);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a row nobody works on just goes", async () => {
    server.items = [overtime("r1", "Somchai Kaew"), leave("l1", "Mali Suk")];
    openApprovals();
    await server.publish(() => {
      server.items = server.items.slice(1);
    });
    expect(rows()).toHaveLength(1);
  });

  it("a request that changed cannot be approved as it was", async () => {
    server.items = [overtime("r1", "Somchai Kaew")];
    openApprovals();
    press(`Approve: ${OT}`);
    await server.publish(() => {
      server.items = [overtime("r1", "Somchai Kaew", { version: 2 })];
    });
    await pass(HOLD_MS);
    expect(server.calls).toEqual([]);
  });
});

describe("handing over", () => {
  const HR = ["hr.self.access", "hr.requests.manage"];

  it("a reviewer sees neither the move nor other people's requests", () => {
    server.items = [overtime("r1", "Somchai Kaew")];
    openApprovals();
    press(/^Somchai Kaew Overtime/u);
    noButton(/^Move/u);
    noButton("Waiting for others");
  });

  it("HR moves a request that waits for somebody else, and is told so", async () => {
    server = startApprovals(HR);
    const waiting = overtime("r9", "Mali Suk", { version: 4 });
    server.elsewhere = [
      {
        ...waiting,
        purpose: "DECISION",
        standsInFor: null,
        waitsFor: ["Somsri Dee"],
      },
    ];
    openApprovals();
    press("Waiting for others");
    expect(
      read(screen.getByRole("list", { name: "Waiting for others" })),
    ).toContain("Somsri D.");
    press(/^Move Overtime/u);
    press("Move");
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    await choose("Who should approve", "Ann Wong");
    why("On leave");
    press("Move");
    await pass(0);
    expect(server.sent()).toEqual([
      [
        "move",
        { id: "r9", userId: "u-ann", reason: "On leave", expectedVersion: 4 },
      ],
    ]);
    expect(screen.getByText("Moved to Ann W.")).toBeInTheDocument();
  });

  it("a colleague's own agreement cannot be moved", () => {
    server = startApprovals(HR);
    server.items = [
      request(
        "r1",
        "Somchai Kaew",
        { kind: "SHIFT_SWAP", date: "2026-12-26" },
        {
          agrees: true,
          colleague: { displayName: "Me Too", code: "E9", agreed: false },
        },
      ),
    ];
    openApprovals();
    expect(button(/^Agree/u)).toBeVisible();
    press(/^Somchai Kaew/u);
    noButton(/^Move/u);
  });
});

describe("a stand-in", () => {
  it("is set with a person, days and a reason, and ended again", async () => {
    openApprovals();
    press("Set a stand-in");
    press("Save");
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(server.calls).toEqual([]);
    await choose("Who stands in", "Boon Sak");
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-12-28" },
    });
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-28");
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-12-30" },
    });
    why("Holiday");
    press("Save");
    await pass(0);
    expect(server.sent()).toEqual([
      [
        "standIn",
        {
          delegateUserId: "u-boon",
          fromDate: "2026-12-28",
          toDate: "2026-12-30",
          reason: "Holiday",
        },
      ],
    ]);
    expect(button("Set a stand-in")).toHaveFocus();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText(/28 – 30 Dec/u)).toBeVisible();

    // One tap asks first, so a slip ends nothing.
    press("Stop Boon Sak standing in");
    press("Keep");
    expect(server.calls.at(-1)?.command).not.toBe("endStandIn");
    press("Stop Boon Sak standing in");
    press("Yes, stop");
    await pass(0);
    expect(server.calls.at(-1)?.command).toBe("endStandIn");
    expect(screen.queryByText(/28 – 30 Dec/u)).toBeNull();
    expect(button("Set a stand-in")).toHaveFocus();
  });

  it("is not offered to somebody whose own work is not to decide", () => {
    server = startApprovals(["hr.self.access"]);
    server.received = [
      {
        id: "d2",
        name: "Wipa Jai",
        fromDate: "2026-12-20",
        toDate: "2026-12-31",
        kinds: ["LEAVE"],
      },
    ];
    server.items = [
      leave("l1", "Mali Suk", {
        standsInFor: { name: "Wipa Jai", until: "2026-12-31" },
      }),
    ];
    openApprovals();
    noButton("Set a stand-in");
    expect(screen.getByText(/Wipa Jai/u)).toBeVisible();
    expect(read(rowOf("Mali"))).toMatch(/Wipa J\..*31 Dec/u);
    expect(button(`Approve: ${LEAVE}`)).toBeVisible();
  });
});

describe("the page itself", () => {
  it("says when nothing waits", () => {
    openApprovals();
    expect(screen.getByText("Nothing is waiting")).toBeVisible();
  });

  it("is closed without HR access", () => {
    server = startApprovals([]);
    openApprovals();
    expect(screen.getByTestId("hr-denied")).toBeVisible();
  });

  it("says why the list cannot be shown", () => {
    server.page = { ok: false, code: "LIMIT_EXCEEDED" };
    openApprovals();
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByText("Nothing is waiting")).toBeNull();
  });

  it("reads in Thai", () => {
    server.items = [
      leave("l1", "มาลี สุขใจ"),
      correction("c1", "นก ดีมาก"),
      overtime("r1", "สมชาย แก้ว"),
    ];
    openApprovals("th");
    const [first, second, third] = within(
      screen.getByRole("list", { name: "รายการที่รอคุณ" }),
    )
      .getAllByRole("listitem")
      .map(read);
    expect(first).toMatch(/28 – 30 ธ\.ค\..*เหลือ 4\.5 วัน/u);
    expect(second).toMatch(/แก้เวลา.*ออก 17:30 “Forgot to clock out”/u);
    expect(third).toMatch(
      /โอที (?:ส\.|เสาร์) 26 ธ\.ค\..*6 \+ 3 จาก 36 ชม\. สัปดาห์นี้/u,
    );
    expect(button(/^อนุมัติ โอที .*26 ธ\.ค\. ของสมชาย แก้ว$/u)).toBeVisible();
    expect(
      screen.getByRole("img", { name: "ขอ 3 วัน 28 – 30 ธ.ค." }),
    ).toBeVisible();
  });
});
