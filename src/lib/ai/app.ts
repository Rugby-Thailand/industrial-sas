import type { FunctionArgs, FunctionReturnType } from "convex/server";

import type { searchRefs } from "@/lib/convex/searchApi";

import {
  parseSearchDenied,
  parseSearchRequest,
  parseSearchResponse,
  type SearchHttpError,
} from "./searchContract";

export type SearchRequest = FunctionArgs<typeof searchRefs.interpretAi>;
export type SearchOutcome = FunctionReturnType<typeof searchRefs.interpretAi>;

export interface AiDependencies {
  readonly authenticate: (request: Request) => Promise<string | null>;
  readonly interpret: (
    args: SearchRequest,
    token: string,
  ) => Promise<SearchOutcome>;
}

const elapsed = (from: number) => (performance.now() - from).toFixed(2);

/** HTTP handling only. Convex owns authorization, quotas, grounding and provider calls. */
export function createAiSearchHandler(dependencies: AiDependencies) {
  return async (request: Request): Promise<Response> => {
    // Error bodies are fixed codes: never the submitted query, token or provider text.
    const reply = (
      status: number,
      body: SearchOutcome | SearchHttpError,
      timing?: string,
    ) =>
      Response.json(body, {
        status,
        headers: {
          "cache-control": "no-store",
          ...(timing ? { "server-timing": timing } : {}),
        },
      });

    const mediaType = request.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase();
    if (mediaType !== "application/json")
      return reply(422, { code: "QUERY_INVALID" });
    let json: unknown;
    try {
      json = await request.json();
    } catch {
      return reply(422, { code: "QUERY_INVALID" });
    }
    // The contract refuses unknown keys, so only declared fields reach Convex.
    const body = parseSearchRequest<SearchRequest>(json);
    if (body === undefined) return reply(422, { code: "QUERY_INVALID" });

    const started = performance.now();
    let token: string | null;
    try {
      token = await dependencies.authenticate(request);
    } catch {
      return reply(500, { code: "FAILED" });
    }
    const authenticated = performance.now();
    // Durations only: never expose the token, query, tenant or provider text.
    const auth = `auth;dur=${elapsed(started)}`;
    if (token === null) return reply(401, { code: "DENIED" }, auth);

    let outcome: SearchOutcome | undefined;
    try {
      outcome = await dependencies.interpret(body, token);
    } catch {
      // Reported below as FAILED.
    }
    const timing = `${auth}, convex;dur=${elapsed(authenticated)}`;
    // Responses are projected onto their declared fields before leaving.
    const success = parseSearchResponse<SearchOutcome>(outcome);
    if (success !== undefined) return reply(200, success, timing);
    const denied = parseSearchDenied<SearchOutcome>(outcome);
    if (denied !== undefined) return reply(403, denied, timing);
    return reply(500, { code: "FAILED" }, timing);
  };
}
