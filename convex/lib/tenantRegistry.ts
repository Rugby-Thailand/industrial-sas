import type { Auth } from "convex/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export interface TenantIdentitySource {
  readonly auth: Auth;
  readonly channel?: "LINE";
}

type Invocation<Args extends readonly unknown[]> = (
  ctx: QueryCtx | MutationCtx,
  source: TenantIdentitySource,
  ...args: Args
) => Promise<unknown>;

// Use the named server export itself as the key (e.g. delivery.late). Convex
// assigns module paths after definition. Importing that export also guarantees
// registration in a cold isolate, unlike looking up a string from api.*.
// Each closure captures the checked spec and the original handler together.
const registry = new WeakMap<object, Invocation<never>>();

export function registerTenantHandler<Args extends readonly unknown[]>(
  ref: object,
  run: Invocation<Args>,
) {
  registry.set(ref, run);
}

export function tenantHandler(ref: object) {
  const run = registry.get(ref);
  if (!run) throw new Error("Expected a tenant query or mutation");
  // Each key has its own argument tuple; the lookup erases it. runAsMember's
  // overloads type the args against the same export. Convex argument
  // validators do not run on this path, so callers validate their input.
  return run as Invocation<[unknown]>;
}
