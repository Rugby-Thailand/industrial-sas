import { describe, expect, it, vi } from "vitest";

import { clerkProblem, createInvitationHandler } from "./handler";

// The page asks, Convex decides, Clerk mails. Both are played here.

const URL = "https://app.example.com/api/hr/invitations";
const SEND = {
  action: "SEND",
  requestId: "request-0001",
  employeeId: "employee",
  email: "nok@example.com",
  locale: "th",
};
const refusal = (code: string) => ({
  ok: true as const,
  requestId: "r",
  value: { written: false, error: { code } },
});
const written = (extra: object = {}) => ({
  ok: true as const,
  requestId: "r",
  value: { written: true, documentId: "row", ...extra },
});
const clerkError = (status: number, code?: string) =>
  Object.assign(new Error("Clerk's own words"), {
    status,
    errors: code === undefined ? [] : [{ code, message: "Clerk's own words" }],
  });

function world() {
  const convex = {
    begin: vi.fn<(args: unknown) => Promise<unknown>>(async () =>
      written({
        clerkOrganizationId: "org",
        email: "nok@example.com",
        status: "SENDING",
      }),
    ),
    open: vi.fn<(args: unknown) => Promise<unknown>>(async () => ({
      ok: true,
      requestId: "r",
      value: {
        ok: true,
        status: "SENT",
        clerkInvitationId: "orginv",
        clerkOrganizationId: "org",
      },
    })),
    settle: vi.fn<(args: unknown) => Promise<unknown>>(async () => written()),
  };
  const clerk = {
    create: vi.fn(async (_: object) => ({ id: "orginv", expiresAt: 5 })),
    find: vi.fn(
      async (): Promise<{ id: string; expiresAt: number } | undefined> =>
        undefined,
    ),
    status: vi.fn(async (): Promise<string | undefined> => "pending"),
    revoke: vi.fn(async () => undefined),
  };
  const authenticate = vi.fn(async (): Promise<string | null> => "token");
  const handler = createInvitationHandler({
    authenticate,
    convex: () => convex as never,
    clerk,
    signInUrl: (_, locale) => `https://app.example.com/${locale}/sign-in`,
  });
  const ask = async (
    body: unknown,
    headers: Record<string, string> = { "sec-fetch-site": "same-origin" },
  ) => {
    const response = await handler(
      new Request(URL, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  return { convex, clerk, authenticate, ask };
}
const settledAs = (w: ReturnType<typeof world>) =>
  w.convex.settle.mock.calls.map(
    ([args]) => (args as { outcome: { kind: string } }).outcome,
  );

describe("sending", () => {
  it("keeps the row first, gives Clerk only its ID, then saves what Clerk said", async () => {
    const w = world();
    expect(await w.ask(SEND)).toEqual({ status: 200, body: { ok: true } });
    expect(w.convex.begin.mock.invocationCallOrder[0]).toBeLessThan(
      w.clerk.create.mock.invocationCallOrder[0]!,
    );
    expect(w.clerk.create).toHaveBeenCalledExactlyOnceWith({
      organizationId: "org",
      email: "nok@example.com",
      invitation: "row",
      redirectUrl: "https://app.example.com/th/sign-in",
    });
    expect(settledAs(w)).toEqual([
      { kind: "SENT", clerkInvitationId: "orginv", expiresAt: 5 },
    ]);
  });

  it("asks Clerk for nothing when Convex refuses or nobody is signed in", async () => {
    const w = world();
    w.convex.begin.mockResolvedValueOnce(refusal("INVITE_NOT_ALLOWED"));
    expect((await w.ask(SEND)).body).toEqual({
      ok: false,
      code: "INVITE_NOT_ALLOWED",
    });
    w.convex.begin.mockResolvedValueOnce({ ok: false, denial: {} });
    expect((await w.ask(SEND)).body).toEqual({ ok: false, code: "DENIED" });
    w.authenticate.mockResolvedValueOnce(null);
    expect((await w.ask(SEND)).status).toBe(401);
    expect(w.clerk.create).not.toHaveBeenCalled();
  });

  it("answers only our own pages, and only a complete request", async () => {
    const w = world();
    for (const headers of [
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      { origin: "https://evil.example" },
      {},
    ])
      expect((await w.ask(SEND, headers as never)).status).toBe(403);
    for (const body of [
      null,
      { ...SEND, locale: "//evil.example" },
      { ...SEND, email: "" },
      { ...SEND, requestId: "short" },
      { ...SEND, action: "OTHER" },
    ])
      expect((await w.ask(body)).status).toBe(422);
    expect(w.authenticate).not.toHaveBeenCalled();
    expect(
      (await w.ask(SEND, { origin: "https://app.example.com" })).status,
    ).toBe(200);
  });

  it("saves a refusal of Clerk in our words, never in Clerk's", async () => {
    const w = world();
    w.clerk.create.mockRejectedValueOnce(
      clerkError(403, "organization_membership_quota_exceeded"),
    );
    const { body } = await w.ask(SEND);
    expect(body).toEqual({ ok: false, code: "INVITE_LIMIT" });
    expect(settledAs(w)).toEqual([{ kind: "FAILED", problem: "INVITE_LIMIT" }]);
  });

  it("leaves it open when nobody knows, and the same request finds what was sent", async () => {
    const w = world();
    w.clerk.create.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect((await w.ask(SEND)).body).toEqual({
      ok: false,
      code: "INVITE_UNSURE",
    });
    expect(w.convex.settle).not.toHaveBeenCalled();

    w.clerk.create.mockRejectedValueOnce(clerkError(400, "duplicate_record"));
    w.clerk.find.mockResolvedValueOnce({ id: "orginv_first", expiresAt: 9 });
    expect((await w.ask(SEND)).body).toEqual({ ok: true });
    expect(settledAs(w)).toEqual([
      { kind: "SENT", clerkInvitationId: "orginv_first", expiresAt: 9 },
    ]);
  });

  it("ends at Clerk what was taken back while it was being sent", async () => {
    const w = world();
    w.convex.settle.mockResolvedValueOnce(refusal("INVITE_STALE"));
    expect((await w.ask(SEND)).body).toMatchObject({ code: "INVITE_STALE" });
    expect(w.clerk.revoke).toHaveBeenCalledExactlyOnceWith("org", "orginv");
  });

  it("takes the earlier one back before it sends again, or sends nothing", async () => {
    const w = world();
    const again = { ...SEND, replaces: "old" };
    expect((await w.ask(again)).body).toEqual({ ok: true });
    expect(w.clerk.revoke.mock.invocationCallOrder[0]).toBeLessThan(
      w.clerk.create.mock.invocationCallOrder[0]!,
    );
    expect(settledAs(w).map(({ kind }) => kind)).toEqual([
      "TAKEN_BACK",
      "SENT",
    ]);

    const joined = world();
    joined.clerk.revoke.mockRejectedValueOnce(clerkError(400));
    joined.clerk.status.mockResolvedValueOnce("accepted");
    expect((await joined.ask(again)).body).toEqual({
      ok: false,
      code: "INVITE_JOINED",
    });
    expect(joined.convex.begin).not.toHaveBeenCalled();
  });
});

describe("taking back", () => {
  const TAKE = {
    action: "TAKE_BACK",
    requestId: "request-0002",
    invitationId: "row",
  };

  it("counts one that Clerk no longer has as taken back", async () => {
    for (const status of [
      () => Promise.resolve("revoked"),
      () => Promise.resolve("expired"),
      () => Promise.reject(clerkError(404)),
    ]) {
      const w = world();
      w.clerk.revoke.mockRejectedValueOnce(clerkError(400));
      w.clerk.status.mockImplementationOnce(status as never);
      expect((await w.ask(TAKE)).body).toEqual({ ok: true });
      expect(settledAs(w)).toEqual([{ kind: "TAKEN_BACK" }]);
    }
  });

  it("says so when it still works, or somebody is in already", async () => {
    const w = world();
    w.clerk.revoke.mockRejectedValue(clerkError(500));
    expect((await w.ask(TAKE)).body).toMatchObject({ code: "INVITE_UNSURE" });
    w.clerk.status.mockResolvedValueOnce("accepted");
    expect((await w.ask(TAKE)).body).toMatchObject({ code: "INVITE_JOINED" });
    w.clerk.status.mockRejectedValueOnce(clerkError(503));
    expect((await w.ask(TAKE)).body).toMatchObject({ code: "INVITE_UNSURE" });
    expect(w.convex.settle).not.toHaveBeenCalled();
  });

  it("finds one whose number was never saved", async () => {
    const w = world();
    w.convex.open.mockResolvedValue({
      ok: true,
      value: { ok: true, status: "SENDING", clerkOrganizationId: "org" },
    });
    w.clerk.find.mockResolvedValueOnce({ id: "orginv_lost", expiresAt: 1 });
    await w.ask(TAKE);
    expect(w.clerk.revoke).toHaveBeenCalledWith("org", "orginv_lost");
    // Never sent at all: there is nothing to end at Clerk.
    await w.ask(TAKE);
    expect(w.clerk.revoke).toHaveBeenCalledTimes(1);
    expect(settledAs(w)).toHaveLength(2);
  });
});

it("tells a definite refusal from an answer that may have worked", () => {
  expect(
    clerkProblem(clerkError(400, "already_a_member_in_organization")),
  ).toBe("INVITE_ALREADY_MEMBER");
  expect(clerkProblem(clerkError(429))).toBe("INVITE_TOO_MANY");
  expect(clerkProblem(clerkError(422, "anything"))).toBe("INVITE_REFUSED");
  for (const unsure of [clerkError(500), clerkError(408), new Error("x"), null])
    expect(clerkProblem(unsure)).toBeUndefined();
});
