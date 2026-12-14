import { describe, expect, it } from "vitest";
import { readIntent, intentRequest } from "./intent";

const stock = {
  topic: "stock",
  tool: "stock.find",
  argument: "FG-10234",
  choices: [],
  date: false,
  action: "none",
};
const classify = (fields: Record<string, unknown>) =>
  readIntent(
    {
      choices: [
        { message: { content: JSON.stringify({ ...stock, ...fields }) } },
      ],
    },
    "How many FG-10234 do we have?",
  );
describe("Staff LINE intent boundary", () => {
  it("requires a strict closed schema and returns only a grounded tool argument", () => {
    const request = intentRequest("search-model", "question");
    expect(request.response_format.json_schema).toMatchObject({
      strict: true,
      schema: { additionalProperties: false },
    });
    expect(classify({})).toEqual({
      ok: true,
      value: { tool: "stock.find", argument: "FG-10234" },
    });
  });
  it.each([
    { tool: "hr.payslips" },
    { topic: "myHr" },
    { argument: "invented" },
    { extra: "answer" },
    { choices: ["today.attention"] },
    { date: true },
  ])("rejects unsupported output %j", (fields) => {
    expect(classify(fields)).toEqual({ ok: false, error: "AI_UNREADABLE" });
  });
  it("accepts either a date or up to four known choices", () => {
    const clarify = { topic: "clarify", tool: "clarify", argument: "" };
    expect(classify({ ...clarify, date: true }).ok).toBe(true);
    expect(
      classify({ ...clarify, choices: ["today.attention", "myHr.leave"] }).ok,
    ).toBe(true);
    for (const choices of [[], ["unknown"], Array(5).fill("myHr.leave")])
      expect(classify({ ...clarify, choices }).ok).toBe(false);
    expect(
      classify({ ...clarify, choices: ["myHr.leave"], date: true }).ok,
    ).toBe(false);
  });
  it("carries a typed action only when the question says it and names a record", () => {
    const approvals = {
      topic: "purchaseApprovals",
      tool: "waiting.approvals",
      choices: [],
      date: false,
    };
    const typed = (fields: Record<string, unknown>, question: string) =>
      readIntent(
        {
          choices: [
            {
              message: {
                content: JSON.stringify({ ...approvals, ...fields }),
              },
            },
          ],
        },
        question,
      );
    expect(
      typed({ argument: "PR-000042", action: "approve" }, "approve PR-000042"),
    ).toEqual({
      ok: true,
      value: {
        tool: "waiting.approvals",
        argument: "PR-000042",
        action: "approve",
      },
    });
    expect(
      typed({ argument: "PR-000042", action: "reject" }, "ไม่อนุมัติ PR-000042")
        .ok,
    ).toBe(true);
    // Without a record the answer lists them instead.
    expect(typed({ argument: "", action: "approve" }, "approve all")).toEqual({
      ok: true,
      value: { tool: "waiting.approvals", argument: "" },
    });
    for (const [fields, question] of [
      [{ argument: "PR-000042", action: "approve" }, "show PR-000042"],
      [{ argument: "PR-000042", action: "approve" }, "ไม่อนุมัติ PR-000042"],
      [{ argument: "PR-000042", action: "delete" }, "delete PR-000042"],
      [{ argument: "PR-000042" }, "approve PR-000042"],
    ] as const)
      expect(typed(fields, question), question).toEqual({
        ok: false,
        error: "AI_UNREADABLE",
      });
    // A tool without action buttons keeps the read and drops the action.
    expect(
      typed(
        {
          topic: "stock",
          tool: "stock.find",
          argument: "FG-1",
          action: "approve",
        },
        "approve FG-1",
      ),
    ).toEqual({ ok: true, value: { tool: "stock.find", argument: "FG-1" } });
  });
  it("sends an open question to its topic's agent, or a brief", () => {
    const open = { tool: "open", argument: "" };
    expect(classify({ ...open, topic: "purchaseApprovals" })).toEqual({
      ok: true,
      value: { tool: "open", topic: "purchaseApprovals" },
    });
    expect(classify({ ...open, topic: "brief" })).toEqual({
      ok: true,
      value: { tool: "open", topic: "brief" },
    });
    for (const fields of [
      { ...open, topic: "clarify" },
      { ...open, topic: "payroll" },
      { ...open, topic: "stock", argument: "FG-10234" },
      { ...open, topic: "stock", choices: ["stock.find"] },
      { ...open, topic: "stock", date: true },
      { ...open, topic: "stock", action: "approve" },
    ])
      expect(classify(fields).ok).toBe(false);
  });
});
