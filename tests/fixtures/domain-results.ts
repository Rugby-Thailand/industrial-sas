import type { GenericMutationCtx } from "convex/server";
import { expect } from "vitest";
import type { DataModel } from "../../convex/schema";
import type { ConvexTenantWorld } from "./convex-tenant-world";
import type { Result } from "../../convex/model/result";

export function expectOk<T, E>(result: Result<T, E>): T {
  if (!result.ok) {
    throw new Error(
      `expected a successful result, got error ${JSON.stringify(result.error)}`,
    );
  }
  return result.value;
}

export function expectError<T, E>(result: Result<T, E>): E {
  if (result.ok) {
    throw new Error(
      `expected a failed result, got value ${JSON.stringify(result.value)}`,
    );
  }
  return result.error;
}

type Payload = Record<string, unknown>;

/** The tenant wrapper can deny access before the command runs. */
export function expectAllowed(outcome: unknown) {
  expect(outcome).toMatchObject({ ok: true });
  return (outcome as { value: Payload }).value;
}

export function expectDenied(outcome: unknown) {
  expect(outcome).toMatchObject({
    ok: false,
    denial: { code: "AUTHORIZATION_DENIED" },
  });
}

export function expectWritten(outcome: unknown) {
  const body = expectAllowed(outcome);
  expect(body, JSON.stringify(body)).toMatchObject({
    written: true,
    documentId: expect.any(String),
  });
  return body.documentId as string;
}

export function expectRefused(outcome: unknown, code: string) {
  expect(expectAllowed(outcome)).toMatchObject({
    written: false,
    error: { code },
  });
}

type Handler = {
  _handler(ctx: GenericMutationCtx<DataModel>, args: unknown): Promise<unknown>;
};

/** Run a registered handler in a transaction, including its tenant wrapper. */
export function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  subject = "user_fixture_a",
) {
  return world.t
    .withIdentity({ subject, org_id: "org_fixture_a" })
    .run((ctx) =>
      (fn as Handler)._handler(ctx as GenericMutationCtx<DataModel>, args),
    );
}
