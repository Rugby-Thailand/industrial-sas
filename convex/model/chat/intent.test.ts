import { describe, expect, it } from "vitest";
import { readIntent, intentRequest } from "./intent";

const stock = {
  topic: "stock",
  tool: "stock.find",
  argument: "FG-10234",
  choices: [],
  date: false,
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
});
