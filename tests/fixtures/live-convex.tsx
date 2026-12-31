/**
 * Screens on a real server: `useQuery` asks the Convex functions of this
 * repository in a test database, as the member who is signed in. A query the
 * server refuses throws while rendering, as it does in the browser, and is
 * kept in `refused`, so a screen that hides the failure is found too.
 *
 * Import this file before the screen under test. Writes still go through
 * `registerTestMutation`.
 */
import { act } from "@testing-library/react";
import { makeFunctionReference, type FunctionReference } from "convex/server";
import { vi } from "vitest";

import type { ConvexTenantWorld } from "./convex-tenant-world";

type Args = Record<string, unknown>;
type Answer =
  | { readonly state: "PENDING" }
  | { readonly state: "READY"; readonly value: unknown }
  | { readonly state: "FAILED"; readonly error: Error };

const live = vi.hoisted(() => ({
  version: 0,
  listeners: new Set<() => void>(),
  read: (_name: string, _args: unknown): unknown => ({ state: "PENDING" }),
  once: async (_name: string, _args: unknown): Promise<unknown> => undefined,
  offline: (): boolean => false,
}));

let ask: (name: string, args: Args) => Promise<unknown>;
let answers = new Map<string, Answer>();
let waiting = new Set<Promise<void>>();
/** Every function a screen asked since `signIn`, and those that said no. */
export const asked = new Set<string>();
export const refused: string[] = [];
/**
 * Queries whose refusal reaches the screen as it does in the browser, for a
 * test of what the screen then says. Every other refusal throws.
 */
export const shownRefusals = new Set<string>();
/** Everything the server told the screens since `signIn`. */
export const told = (): unknown[] =>
  [...answers.values()].map((known) =>
    known.state === "READY" ? known.value : null,
  );

let line: Promise<void> | undefined;
let connect = () => {};
/** Without a signal nothing is answered; what was asked is, once it is back. */
export function setSignal(on: boolean): void {
  connect();
  line = on ? undefined : new Promise((resolve) => (connect = resolve));
}
live.offline = () => line !== undefined;
/** For the writes of a test: they too wait for the signal. */
export const signal = async (): Promise<void> => line;

/** Queries, by name, that are answered only once their promise is. */
export const late = new Map<string, Promise<void>>();

const isRefusal = (value: unknown) =>
  typeof value === "object" && value !== null && "denial" in value;

async function answer(name: string, args: Args): Promise<unknown> {
  asked.add(name);
  await line;
  await late.get(name);
  try {
    const value = await ask(name, args);
    if (!isRefusal(value) || shownRefusals.has(name)) return value;
    throw new Error(`REFUSED ${name}`);
  } catch (error) {
    refused.push(`${name} ${error instanceof Error ? error.message : ""}`);
    throw error;
  }
}

live.read = (name, args) => {
  const key = `${name} ${JSON.stringify(args)}`;
  const known = answers.get(key);
  if (known !== undefined) return known;
  const mine = answers;
  const settle = (next: Answer) => {
    mine.set(key, next);
    waiting.delete(work);
    live.version += 1;
    for (const listener of live.listeners) listener();
  };
  mine.set(key, { state: "PENDING" });
  const work: Promise<void> = answer(name, args as Args).then(
    (value) => settle({ state: "READY", value }),
    (error: Error) => settle({ state: "FAILED", error }),
  );
  waiting.add(work);
  return mine.get(key);
};

// A question asked once is waited for too, so none runs on as the next person.
live.once = async (name, args) => {
  const mine = waiting;
  const asking = answer(name, args as Args);
  const settled = asking.then(
    () => undefined,
    () => undefined,
  );
  mine.add(settled);
  try {
    return await asking;
  } finally {
    mine.delete(settled);
  }
};

vi.mock("convex/react", async (importOriginal) => {
  const { getFunctionName } = await import("convex/server");
  const { useSyncExternalStore } = await import("react");
  const { getTestMutation } = await import("./convex-mutation");
  type Reference = Parameters<typeof getFunctionName>[0];
  const subscribe = (listener: () => void) => {
    live.listeners.add(listener);
    return () => live.listeners.delete(listener);
  };
  const useAnswer = (reference: Reference, args: unknown): Answer => {
    useSyncExternalStore(subscribe, () => live.version);
    return args === "skip"
      ? { state: "PENDING" }
      : (live.read(getFunctionName(reference), args ?? {}) as Answer);
  };
  const client = {
    query: (reference: Reference, args: Args) =>
      live.once(getFunctionName(reference), args ?? {}),
    mutation: (reference: Reference, args: Args) =>
      getTestMutation(reference)(args),
  };
  return {
    ...(await importOriginal<object>()),
    useConvex: () => client,
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
    // As it is when a screen draws again after `setSignal`.
    useConvexConnectionState: () => ({ isWebSocketConnected: !live.offline() }),
    useMutation: getTestMutation,
    useAction: getTestMutation,
    useQuery: (reference: Reference, args: unknown) => {
      const known = useAnswer(reference, args);
      if (known.state === "FAILED") throw known.error;
      return known.state === "READY" ? known.value : undefined;
    },
    useQueries: (
      requests: Record<string, { query: Reference; args: unknown }>,
    ) => {
      useSyncExternalStore(subscribe, () => live.version);
      return Object.fromEntries(
        Object.entries(requests).map(([key, { query, args }]) => {
          const known = live.read(getFunctionName(query), args) as Answer;
          return [
            key,
            known.state === "READY"
              ? known.value
              : known.state === "FAILED"
                ? known.error
                : undefined,
          ];
        }),
      );
    },
    useQuery_experimental: (options: { query: Reference; args: unknown }) => {
      const known = useAnswer(options.query, options.args);
      if (known.state === "FAILED")
        return { status: "error", error: known.error };
      return known.state === "READY"
        ? { status: "success", data: known.value }
        : { status: "pending" };
    },
  };
});

/** Sends one command as a member and gives its value, however it is wrapped. */
export async function send(
  world: ConvexTenantWorld,
  subject: string,
  kind: "query" | "mutation",
  name: string,
  args: Args,
): Promise<Record<string, unknown>> {
  const client = world.t.withIdentity({ subject, org_id: "org_fixture_a" });
  const outcome = (
    kind === "query"
      ? await client.query(makeFunctionReference<"query">(name), args)
      : await client.mutation(makeFunctionReference<"mutation">(name), args)
  ) as { ok: boolean; value?: Record<string, unknown> };
  const { value } = outcome;
  if (!outcome.ok || value?.ok === false || value?.written === false)
    throw new Error(`${name}: ${JSON.stringify(outcome)}`);
  return value!;
}

/**
 * Answers the screens as this person from now on, and forgets the last one.
 * Null is a phone that nobody signed in on.
 */
export function signIn(
  world: ConvexTenantWorld,
  identity: { readonly subject: string; readonly org_id: string } | null,
): void {
  const client = identity ? world.t.withIdentity(identity) : world.t;
  answers = new Map();
  waiting = new Set();
  asked.clear();
  refused.length = 0;
  shownRefusals.clear();
  late.clear();
  ask = async (name, args) =>
    (await client.query(
      makeFunctionReference<"query">(name) as FunctionReference<"query">,
      args,
    )) as unknown;
}

/**
 * Asks everything again after a write, as Convex does before it answers the
 * write. The screens keep the last answers until the new ones are here.
 */
export async function refresh(): Promise<void> {
  const mine = answers;
  await Promise.all(
    [...mine.keys()].map(async (key) => {
      const space = key.indexOf(" ");
      mine.set(
        key,
        await answer(
          key.slice(0, space),
          JSON.parse(key.slice(space + 1)) as Args,
        ).then(
          (value) => ({ state: "READY", value }) as const,
          (error: Error) => ({ state: "FAILED", error }) as const,
        ),
      );
    }),
  );
  live.version += 1;
  for (const listener of live.listeners) listener();
}

/** Waits until no screen has a question open, however many follow each other. */
export async function answered(): Promise<void> {
  do await act(async () => void (await Promise.all(waiting)));
  while (waiting.size > 0);
}
