import { describe, expect, it, vi } from "vitest";

import type { AssistantProviderInput } from "../model/assistant/intent";
import {
  assistantProviderBody,
  parseAssistantChoice,
  requestAssistantCategory,
} from "./hrAssistantProvider";

const signals: AssistantProviderInput = {
  v: 1,
  categories: ["HOLIDAYS", "LEAVE"],
  leaveTypeMentioned: true,
  roleDates: 2,
  rangeMarker: true,
  negation: false,
};

describe("assistant category provider boundary", () => {
  it("serializes only stable allowlisted signals even when handed a larger object", () => {
    const body = assistantProviderBody("mock-model", {
      ...signals,
      categories: ["LEAVE", "HOLIDAYS", "LEAVE"],
      ...{
        rawText: "private note",
        today: "2026-11-30",
        sender: "employee-001",
      },
    });
    expect(body.messages[1]?.content).toBe(
      '{"v":1,"categories":["HOLIDAYS","LEAVE"],"leaveTypeMentioned":true,"roleDates":2,"rangeMarker":true,"negation":false}',
    );
    expect(
      body.response_format.json_schema.schema.properties.category.anyOf,
    ).toEqual([{ type: "string", enum: signals.categories }, { type: "null" }]);
  });

  it.each([
    { category: "REQUESTS" },
    { category: "LEAVE", date: "2026-11-30" },
    { category: "LEAVE", unsupported: true },
    { unsupported: false },
    { clarify: [] },
    { clarify: ["LEAVE", "LEAVE"] },
    { clarify: ["LEAVE", "REQUESTS"] },
    { clarify: ["LEAVE", "HOLIDAYS", "REQUESTS", "PAYSLIP"] },
  ])("rejects unsafe or malformed provider choices %j", (answer) => {
    expect(parseAssistantChoice(answer, signals.categories)).toBeUndefined();
  });

  it("normalizes the nullable structured provider response", () => {
    expect(
      parseAssistantChoice(
        { category: null, clarify: ["HOLIDAYS", "LEAVE"], unsupported: null },
        signals.categories,
      ),
    ).toEqual({ clarify: ["HOLIDAYS", "LEAVE"] });
    expect(
      parseAssistantChoice({ unsupported: true }, signals.categories),
    ).toEqual({
      unsupported: true,
    });
  });

  it("aborts a slow transport and records a usage timeout", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );
    const usage = {
      begin: vi.fn().mockResolvedValue(undefined),
      finish: vi.fn().mockResolvedValue(undefined),
      abandon: vi.fn().mockResolvedValue(undefined),
      responseUsage: vi.fn(),
    };
    expect(
      await requestAssistantCategory({
        apiKey: "mock",
        model: "mock-model",
        signals,
        fetcher,
        timeoutMs: 5,
        usage,
      }),
    ).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(usage.finish).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ status: "TIMEOUT" }),
    );
  });
});
