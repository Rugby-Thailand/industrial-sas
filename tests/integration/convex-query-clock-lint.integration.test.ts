import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const RULE = "convex/no-clock-in-query";
const eslint = new ESLint();

/** `line:what` for each finding of the rule and each unused exception. */
async function findings(text: string, filePath = "convex/hr/probe.ts") {
  const [result] = await eslint.lintText(text, { filePath });
  expect(result!.fatalErrorCount).toBe(0);
  return result!.messages.flatMap(({ ruleId, messageId, message, line }) =>
    ruleId === RULE
      ? [`${line}:${messageId}`]
      : message.startsWith("Unused eslint-disable")
        ? [`${line}:unused`]
        : [],
  );
}

const inHandler = (body: string, builder = "queryWithOrg") =>
  `export const probe = ${builder}({\n  handler: async () => {\n    ${body}\n  },\n});\n`;

describe("the clock in Convex queries", () => {
  it.each([
    "return Date.now();",
    "return new Date();",
    "return Date();",
    "return Math.random();",
    "return crypto.randomUUID();",
    "return crypto.getRandomValues(new Uint8Array(4));",
    "return performance.now();",
    "return [1].map(() => Date.now());",
  ])("reports %s", async (body) => {
    expect(await findings(inHandler(body))).toEqual(["3:read"]);
  });

  it.each([
    "return new Date(1).getTime();",
    "return Date.parse('2026-12-31');",
    "return Math.floor(1.5);",
    "return crypto.subtle;",
  ])("allows %s", async (body) => {
    expect(await findings(inHandler(body))).toEqual([]);
  });

  it.each([
    "query",
    "publicQuery",
    "internalQuery",
    "queryGeneric",
    "internalQueryGeneric",
    "queryWithOrg",
    "timeReviewQuery",
  ])("covers %s", async (builder) => {
    expect(await findings(inHandler("return Date.now();", builder))).toEqual([
      "3:read",
    ]);
  });

  it.each([
    "mutationWithOrg",
    "internalMutation",
    "actionWithOrg",
    "internalAction",
    "httpAction",
  ])("leaves %s alone", async (builder) => {
    expect(await findings(inHandler("return Date.now();", builder))).toEqual(
      [],
    );
  });

  it("follows a handler that is a method or a named function", async () => {
    expect(
      await findings("query({ async handler() { return Date.now(); } });"),
    ).toEqual(["1:read"]);
    expect(
      await findings(
        "query({ handler: later });\nfunction later() { return Date.now(); }\nconst unrelated = () => Date.now();\nvoid unrelated;",
      ),
    ).toEqual(["2:read"]);
    expect(
      await findings(
        "const before = async () => Date.now();\nquery({ handler: before });",
      ),
    ).toEqual(["1:read"]);
  });

  it("reads only Convex functions, not their tests", async () => {
    const text = inHandler("return Date.now();");
    expect(await findings(text, "convex/hr/probe.test.ts")).toEqual([]);
    expect(await findings(text, "src/lib/probe.ts")).toEqual([]);
  });

  it("takes an exception with a reason, and refuses one without or unused", async () => {
    const except = (comment: string, body = "return Date.now();") =>
      findings(
        inHandler(`// eslint-disable-next-line ${comment}\n    ${body}`),
      );
    expect(await except(`${RULE} -- The lease decides.`)).toEqual([]);
    expect(await except(RULE)).toEqual(["3:reason"]);
    expect(await except(`${RULE} -- The lease decides.`, "return 1;")).toEqual([
      "3:unused",
    ]);
  });
});
