import { OPENROUTER_CHAT_URL } from "./searchProvider";
import {
  UNKNOWN_USAGE,
  type AiUsageRecorder,
  type UsageFinish,
} from "../model/aiUsage/usage";
import { isRecord } from "../model/guards";
import type {
  AssistantCategory,
  AssistantProviderChoice,
  AssistantProviderInput,
} from "../model/assistant/intent";

const PROVIDER_CATEGORIES = [
  "ANNOUNCEMENTS",
  "CORRECTION",
  "HOLIDAYS",
  "LEAVE",
  "PAYSLIP",
  "POLICY_QUESTION",
  "PROFILE",
  "REQUESTS",
  "TASKS",
  "TEAM_OR_ADMIN",
] as const satisfies readonly AssistantCategory[];
const isCategory = (value: unknown): value is AssistantCategory =>
  PROVIDER_CATEGORIES.some((category) => category === value);

export const ASSISTANT_CATEGORY_PROMPT = [
  "Route an employee's own HR request using only the provided structured flags.",
  "The categories field lists the categories found locally; choose only from that list.",
  "When multiple self-service categories are plausible or negation is true, ask the employee to pick by returning those categories in clarify.",
  "Use unsupported for team administration or policy questions rather than selecting an unrelated destination.",
  "Set only one of category, clarify (one to three distinct categories), and unsupported (true), and leave the other two null.",
].join("\n");

export function assistantProviderBody(
  model: string,
  input: AssistantProviderInput,
) {
  const categories = [...new Set(input.categories.filter(isCategory))].sort();
  // Reconstruct every field so an extra property on a runtime object is
  // never forwarded across the provider boundary.
  const signals: AssistantProviderInput = {
    v: 1,
    categories,
    leaveTypeMentioned: input.leaveTypeMentioned === true,
    roleDates:
      input.roleDates === 1 || input.roleDates === 2 ? input.roleDates : 0,
    rangeMarker: input.rangeMarker === true,
    negation: input.negation === true,
  };
  const category = { type: "string", enum: categories };
  return {
    model,
    reasoning: { effort: "low" },
    max_completion_tokens: 600,
    provider: { require_parameters: true },
    messages: [
      { role: "system", content: ASSISTANT_CATEGORY_PROMPT },
      { role: "user", content: JSON.stringify(signals) },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "hr_assistant_category",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["category", "clarify", "unsupported"],
          properties: {
            category: { anyOf: [category, { type: "null" }] },
            clarify: {
              anyOf: [
                { type: "array", items: category, minItems: 1, maxItems: 3 },
                { type: "null" },
              ],
            },
            unsupported: {
              anyOf: [{ type: "boolean", enum: [true] }, { type: "null" }],
            },
          },
        },
      },
    },
  };
}

export function parseAssistantChoice(
  answer: unknown,
  allowed: readonly AssistantCategory[],
): AssistantProviderChoice | undefined {
  if (!isRecord(answer)) return undefined;
  if (
    Object.keys(answer).some(
      (key) => !["category", "clarify", "unsupported"].includes(key),
    )
  )
    return undefined;
  const present = Object.entries(answer).filter(([, value]) => value !== null);
  if (present.length !== 1) return undefined;
  const [field, value] = present[0]!;
  const isAllowed = (candidate: unknown): candidate is AssistantCategory =>
    isCategory(candidate) && allowed.includes(candidate);
  if (field === "category" && isAllowed(value)) return { category: value };
  if (field === "unsupported" && value === true) return { unsupported: true };
  if (
    field === "clarify" &&
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 3 &&
    new Set(value).size === value.length &&
    value.every(isAllowed)
  )
    return { clarify: value };
  return undefined;
}

/** One bounded provider attempt. Raw input and provider replies stay unlogged. */
export async function requestAssistantCategory(input: {
  readonly apiKey: string;
  readonly model: string;
  readonly signals: AssistantProviderInput;
  readonly fetcher?: typeof fetch;
  readonly timeoutMs?: number;
  readonly usage?: AiUsageRecorder;
}): Promise<AssistantProviderChoice | undefined> {
  if (new Set(input.signals.categories.filter(isCategory)).size < 2)
    return undefined;
  const body = assistantProviderBody(input.model, input.signals);
  const controller = new AbortController();
  let usage: UsageFinish = { ...UNKNOWN_USAGE, status: "NETWORK_ERROR" };
  await input.usage?.begin("AI_SEARCH", input.model, 1);
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 5_000);
  try {
    const response = await (input.fetcher ?? fetch)(OPENROUTER_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: "error",
    });
    usage = {
      ...UNKNOWN_USAGE,
      httpStatus: response.status,
      status: response.ok ? "UNREADABLE" : "PROVIDER_ERROR",
    };
    // On failure the accounting port can still recover provider usage.
    const json: unknown = await response.json();
    usage = {
      ...(input.usage?.responseUsage(json) ?? UNKNOWN_USAGE),
      status: usage.status,
      httpStatus: response.status,
    };
    if (!response.ok || !isRecord(json) || !Array.isArray(json.choices))
      return undefined;
    const choice: unknown = json.choices[0];
    const content =
      isRecord(choice) && isRecord(choice.message)
        ? choice.message.content
        : undefined;
    if (typeof content !== "string" || content.length > 1000) return undefined;
    const answer = parseAssistantChoice(
      JSON.parse(content),
      input.signals.categories,
    );
    if (answer) usage = { ...usage, status: "SUCCEEDED" };
    return answer;
  } catch {
    if (controller.signal.aborted) usage = { ...usage, status: "TIMEOUT" };
    return undefined;
  } finally {
    clearTimeout(timer);
    await input.usage?.finish(1, usage);
  }
}
