/**
 * One structured-text answer from OpenRouter: quota, deadline, usage record
 * and a parser that decides what may be used. The caller's text is untrusted
 * and only ever fills the fields its own parser accepts; nothing is written.
 */
import {
  requestImageProvider,
  strictOpenRouterChatAdapter,
  type ImageProviderOutcome,
  type ImageProviderPolicy,
} from "./imageProvider";
import { OPENROUTER_CHAT_URL } from "./searchProvider";
import type { TenantActionFunctionContext } from "./tenantActionContext";
import type { Feature } from "../model/aiUsage/usage";
import type { StructuredResult } from "../model/result";

type StructuredFailure<Fallback extends string> =
  | {
      readonly ok: false;
      readonly error: {
        readonly code: "UNSUPPORTED";
        readonly fallback: Fallback;
      };
    }
  | {
      readonly ok: false;
      readonly error: {
        readonly code:
          "PROMPT_INVALID" | "AI_UNAVAILABLE" | "AI_TIMEOUT" | "AI_UNREADABLE";
      };
    }
  | {
      readonly ok: false;
      readonly error: { readonly code: "RATE_LIMITED" };
      readonly retryAfterMs: number;
    };

export const STRUCTURED_AI_POLICY: ImageProviderPolicy = Object.freeze({
  attemptTimeoutMs: 12_000,
  totalDeadlineMs: 12_000,
  maxRetries: 0,
  minRetryBudgetMs: 0,
  maxResponseBytes: 64 * 1024,
});
const MAX_CONTENT_LENGTH = 4_000;

function openRouterTextConfig() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model =
    process.env.OPENROUTER_SEARCH_MODEL?.trim() ||
    process.env.OPENROUTER_MODEL?.trim() ||
    "openai/gpt-6-luna";
  return apiKey ? { apiKey, model } : null;
}

export async function runStructuredAi<T, Fallback extends string>(
  ctx: TenantActionFunctionContext,
  options: {
    readonly eventPrefix: string;
    readonly fallback: Fallback;
    readonly rateLimitWindowMs: number;
    readonly promptValid: boolean;
    readonly buildBody: (model: string) => object;
    readonly parse: (content: string) => StructuredResult<T>;
    readonly feature?: Feature;
    readonly policy?: ImageProviderPolicy;
    readonly maxContentLength?: number;
  },
): Promise<
  { readonly ok: true; readonly value: T } | StructuredFailure<Fallback>
> {
  if (!options.promptValid)
    return { ok: false as const, error: { code: "PROMPT_INVALID" as const } };
  if (ctx.quota === undefined || !ctx.quota.allowed)
    return {
      ok: false as const,
      error: { code: "RATE_LIMITED" as const },
      retryAfterMs: ctx.quota?.retryAfterMs ?? options.rateLimitWindowMs,
    };
  const config = openRouterTextConfig();
  if (!config)
    return { ok: false as const, error: { code: "AI_UNAVAILABLE" as const } };

  const body = JSON.stringify(options.buildBody(config.model));
  const send = (signal: AbortSignal) =>
    fetch(OPENROUTER_CHAT_URL, {
      method: "POST",
      signal,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body,
    });
  let outcome: ImageProviderOutcome;
  try {
    outcome = await requestImageProvider(send, {
      adapter: strictOpenRouterChatAdapter(
        options.maxContentLength ?? MAX_CONTENT_LENGTH,
      ),
      policy: options.policy ?? STRUCTURED_AI_POLICY,
      tracking: {
        port: ctx.aiUsage,
        feature: options.feature ?? "AI_SEARCH",
        model: config.model,
      },
      validateContent: (content) =>
        options.parse(content).kind !== "UNREADABLE",
    });
  } catch {
    return { ok: false as const, error: { code: "AI_UNAVAILABLE" as const } };
  }
  if (!outcome.ok) {
    // Static fields only: never the prompt, provider body, model text or key.
    console.warn(
      JSON.stringify({
        event: `${options.eventPrefix}.provider.failed`,
        reason: outcome.reason,
        ...(outcome.status === undefined ? {} : { status: outcome.status }),
        attempts: outcome.attempts,
        elapsedMs: outcome.elapsedMs,
      }),
    );
    const code =
      outcome.reason === "timeout"
        ? ("AI_TIMEOUT" as const)
        : outcome.reason === "too_large" || outcome.reason === "malformed"
          ? ("AI_UNREADABLE" as const)
          : ("AI_UNAVAILABLE" as const);
    return { ok: false as const, error: { code } };
  }
  const parsed = options.parse(outcome.content);
  if (parsed.kind === "OK") return { ok: true as const, value: parsed.value };
  if (parsed.kind === "UNSUPPORTED")
    return {
      ok: false as const,
      error: { code: "UNSUPPORTED" as const, fallback: options.fallback },
    };
  console.warn(
    JSON.stringify({
      event: `${options.eventPrefix}.provider.unreadable`,
      attempts: outcome.attempts,
      elapsedMs: outcome.elapsedMs,
    }),
  );
  return { ok: false as const, error: { code: "AI_UNREADABLE" as const } };
}
