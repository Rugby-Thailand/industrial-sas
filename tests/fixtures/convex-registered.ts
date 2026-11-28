import { makeFunctionReference, type UserIdentity } from "convex/server";

import type {
  ConvexTenantWorld,
  ConvexTestModuleMap,
} from "./convex-tenant-world";

/**
 * Calls an exported Convex function through its registered path, as a client
 * would, so its argument and return validators run. `modules` maps each
 * module path (as in `api`, e.g. "hr/leave") to its imported exports; the
 * world must load the same modules (see `registeredModules`).
 */
export async function callRegistered(
  world: ConvexTenantWorld,
  modules: Readonly<Record<string, object>>,
  fn: unknown,
  args: unknown,
  identity: Partial<UserIdentity>,
): Promise<unknown> {
  const name = Object.entries(modules)
    .flatMap(([path, exports]) =>
      Object.entries(exports)
        .filter(([, value]) => value === fn)
        .map(([exported]) => `${path}:${exported}`),
    )
    .at(0);
  if (name === undefined)
    throw new Error("callRegistered: not an export of the given modules");
  const kind = fn as {
    readonly isQuery?: boolean;
    readonly isMutation?: boolean;
    readonly isAction?: boolean;
  };
  const harness = world.t.withIdentity(identity);
  const input = args as Record<string, never>;
  if (kind.isQuery)
    return await harness.query(makeFunctionReference<"query">(name), input);
  if (kind.isMutation)
    return await harness.mutation(
      makeFunctionReference<"mutation">(name),
      input,
    );
  if (kind.isAction)
    return await harness.action(makeFunctionReference<"action">(name), input);
  throw new Error(`callRegistered: ${name} is not a registered function`);
}

/** The convex-test module map for the given module paths. */
export function registeredModules(
  loaders: Readonly<Record<string, () => Promise<unknown>>>,
): ConvexTestModuleMap {
  return Object.fromEntries(
    Object.entries(loaders).map(([path, load]) => [
      `../convex/${path}.ts`,
      load,
    ]),
  );
}
