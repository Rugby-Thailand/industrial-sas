import { describe, expect, it } from "vitest";

import { CHAT_ACTION_KEYS, doData, parseAct, reasonOf } from "./actions";
import { buildMessage } from "./messages";

const TOKEN = "A".repeat(22);

describe("chat actions", () => {
  it("round-trips every action button and the confirm card buttons", () => {
    for (const action of CHAT_ACTION_KEYS)
      expect(parseAct(doData(action, "abc~2026-11-27"))).toEqual({
        kind: "do",
        action,
        target: "abc~2026-11-27",
      });
    expect(parseAct("confirm=" + TOKEN)).toEqual({
      kind: "confirm",
      token: TOKEN,
    });
    expect(parseAct("cancel=" + TOKEN)).toEqual({
      kind: "cancel",
      token: TOKEN,
    });
  });

  it("refuses unknown actions, odd targets and short tokens", () => {
    for (const data of [
      "do=pr.delete:abc",
      "do=pr.approve:",
      "do=pr.approve:a b",
      "confirm=short",
      "cancel=" + TOKEN + "x",
    ])
      expect(parseAct(data), data).toBeNull();
  });

  it("reads a reason after either language's prefix", () => {
    expect(reasonOf("Reason: Over budget ")).toBe("Over budget");
    expect(reasonOf("เหตุผล: เกินงบ")).toBe("เกินงบ");
    expect(reasonOf("Reason:")).toBe("");
    expect(reasonOf("approve it")).toBeNull();
  });

  it("opens the keyboard with the reason prefix on Return and Reject", () => {
    const message = buildMessage(
      {
        type: "answer",
        headline: "Waiting for my approval",
        title: "PR-000042",
        lines: [],
        time: "09:02",
        url: "https://app.example.test/en/x",
        actions: [
          { label: "Approve", data: "do=pr.approve:1" },
          { label: "Reject", data: "do=pr.reject:1", fillIn: "Reason: " },
        ],
      },
      "en",
    );
    const actions = JSON.stringify(message);
    expect(actions).toContain(
      '"data":"do=pr.reject:1","inputOption":"openKeyboard","fillInText":"Reason: "',
    );
    expect(actions).toContain(
      '"data":"do=pr.approve:1","displayText":"Approve"',
    );
    expect(actions).toContain('"label":"Open in Yongkit"');
  });
});
