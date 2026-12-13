import { describe, it, expect } from "vitest";
import {
  fixture,
  ADMIN,
  LINE_A,
  LINE_B,
  api,
  success,
} from "./staff-line-fixture";
const confirm = (
  f: Awaited<ReturnType<typeof fixture>>,
  args: { link: string; replace: boolean; replacementRef?: string | undefined },
) =>
  f.t
    .withIdentity(ADMIN)
    .mutation(api.confirmLink, {
      link: args.link,
      replace: args.replace,
      ...(args.replacementRef === undefined
        ? {}
        : { replacementRef: args.replacementRef }),
    })
    .then(success);
const preview = async (f: Awaited<ReturnType<typeof fixture>>, link: string) =>
  success(await f.t.withIdentity(ADMIN).query(api.context, { link })).value;
const consent = async (f: Awaited<ReturnType<typeof fixture>>, ref: string) =>
  success((await preview(f, ref)).link!).replacementRef!;

describe("Staff LINE replace consent", () => {
  it("replace requires the exact replacementRef the user saw", async () => {
    const f = await fixture();
    await f.linkA();
    await f.post([f.text(LINE_B)]);
    const ref = f.lastLinkRef();
    const seen = await preview(f, ref);
    expect(seen.link).toMatchObject({ ok: true, replacesOther: true });
    expect(success(seen.link!).replacementRef!).toMatch(/^[0-9a-f]{64}$/);

    expect((await confirm(f, { link: ref, replace: false })).value).toEqual({
      ok: false,
      code: "LINKED_ELSEWHERE",
    });
    for (const replacementRef of [undefined, "0".repeat(64)])
      expect(
        (await confirm(f, { link: ref, replace: true, replacementRef })).value,
      ).toEqual({ ok: false, code: "REPLACEMENT_CHANGED" });
    const accepted = await confirm(f, {
      link: ref,
      replace: true,
      replacementRef: success(seen.link!).replacementRef!,
    });
    expect(accepted.value.ok).toBe(true);
  });

  it("consent goes stale when the conflicting binding is replaced by a newer one", async () => {
    const f = await fixture();
    await f.linkA();
    await f.post([f.text(LINE_B)]);
    const ref = f.lastLinkRef();
    const before = await consent(f, ref);
    // A's LINE is unlinked and linked again: same LINE, new binding/generation.
    await f.t.withIdentity(ADMIN).mutation(api.unlink, {});
    await f.linkA();
    expect(
      (await confirm(f, { link: ref, replace: true, replacementRef: before }))
        .value,
    ).toEqual({ ok: false, code: "REPLACEMENT_CHANGED" });
    const after = await consent(f, ref);
    expect(after).not.toBe(before);
    expect(
      (await confirm(f, { link: ref, replace: true, replacementRef: after }))
        .value.ok,
    ).toBe(true);
  });

  it("stale consent is refused even after the conflict disappeared", async () => {
    const f = await fixture();
    await f.linkA();
    await f.post([f.text(LINE_B)]);
    const ref = f.lastLinkRef();
    const seen = await consent(f, ref);
    await f.t.withIdentity(ADMIN).mutation(api.unlink, {});
    expect((await preview(f, ref)).link).toEqual({
      ok: true,

      organizationName: "Tenant A",
      replacesOther: false,
    });
    expect(
      (await confirm(f, { link: ref, replace: true, replacementRef: seen }))
        .value,
    ).toEqual({ ok: false, code: "REPLACEMENT_CHANGED" });
    expect((await confirm(f, { link: ref, replace: false })).value.ok).toBe(
      true,
    );
  });

  it("a confirmed ref cannot be re-confirmed under a moved fence and its nonce links nothing", async () => {
    const f = await fixture();
    await f.post([f.text(LINE_A)]);
    const ref = f.lastLinkRef();
    const first = await confirm(f, { link: ref, replace: false });
    const nonce = new URL(success(first.value).redirectUrl).searchParams.get(
      "nonce",
    );
    expect(
      success(await f.t.withIdentity(ADMIN).query(api.context, {})).value
        .status,
    ).toBe("linking");
    // Lifecycle (offboard → restore, membership loss → restore) moves the fence.
    await f.t.run((ctx) =>
      ctx.db.insert("staffLineFences", {
        orgId: f.world.orgA,
        membershipId: f.membershipA,
        generation: 1,
      }),
    );
    expect((await preview(f, ref)).link).toEqual({ ok: false });
    expect((await preview(f, ref)).status).not.toBe("linking");
    expect((await confirm(f, { link: ref, replace: false })).value).toEqual({
      ok: false,
      code: "LINK_UNAVAILABLE",
    });
    await f.post([
      f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
    expect(await f.bindings()).toEqual([]);
  });
});

describe("Staff LINE delivery recovery", () => {
  it("a worker dying under a lease extended past the sweep is still closed", async () => {
    const f = await fixture();
    await f.deliver([f.text(LINE_A)]);
    const [queued] = await f.work();
    const ref = { orgId: f.world.orgA, workId: queued!._id };
    const claim = await f.t.mutation(api.claimWork, ref);
    const issue = await f.t.mutation(api.authorizeLinkIssue, {
      ...ref,
      leaseId: success(claim).leaseId,
    });
    expect(issue).toEqual({ ok: true, issue: true, lineUserId: LINE_A });
    await f.t.mutation(api.prepareWork, {
      ...ref,
      leaseId: success(claim).leaseId,
      linkHandle: "LinkHandle123",
    });
    // A slow worker keeps extending the lease, then dies holding it past the
    // fixed sweep at 55s; nothing is sent from this test.
    for (const at of [14_000, 14_000, 14_000]) {
      await f.step(at);
      const authorized = await f.t.mutation(api.authorizeDispatch, {
        ...ref,
        leaseId: success(claim).leaseId,
      });
      expect(authorized.ok).toBe(true);
    }
    await f.step(14_000); // 56s: the sweep finds the lease still held.
    expect((await f.work())[0]!.state).toBe("dispatching");
    await f.step(5_000); // Recovery scheduled with the last lease.
    expect(await f.work()).toMatchObject([{ state: "uncertain", attempts: 3 }]);
    expect(f.line.replies).toHaveLength(0);
  });

  it("the attempt budget is total across worker runs", async () => {
    const f = await fixture();
    f.line.replyStatus.push(500, 500, 500);
    await f.deliver([f.text(LINE_A)]);
    const [queued] = await f.work();
    const ref = { orgId: f.world.orgA, workId: queued!._id };
    const claim = await f.t.mutation(api.claimWork, ref);
    await f.t.mutation(api.prepareWork, {
      ...ref,
      leaseId: success(claim).leaseId,
      linkHandle: "LinkHandle123",
    });
    // Two earlier attempts were authorized; the worker crashed each time.
    for (let i = 0; i < 2; i += 1)
      await f.t.mutation(api.authorizeDispatch, {
        ...ref,
        leaseId: success(claim).leaseId,
      });
    await f.drain();
    expect(f.line.replies).toHaveLength(1);
    expect(await f.work()).toMatchObject([{ state: "uncertain", attempts: 3 }]);
  });

  it("issues no link token once the sender is bound before the call", async () => {
    const f = await fixture();
    await f.deliver([f.text(LINE_B)]);
    await f.bindDirectly(LINE_B, f.membershipB);
    await f.drain();
    expect(f.line.linkTokens).toBe(0);
    expect(f.line.replies).toHaveLength(0);
    expect((await f.work()).map((row) => row.state)).toEqual(["cancelled"]);
  });

  it("issues no link token while the flag is off", async () => {
    const f = await fixture();
    await f.deliver([f.text(LINE_B)]);
    await f.t.withIdentity(ADMIN).mutation(api.setEnabled, { enabled: false });
    await f.drain();
    expect(f.line.linkTokens).toBe(0);
    expect(f.line.replies).toHaveLength(0);
  });

  it("revalidates after the link token call and records no attempt for a sender bound meanwhile", async () => {
    const f = await fixture();
    f.line.duringLinkToken = async () => {
      await f.bindDirectly(LINE_B, f.membershipB);
    };
    await f.post([f.text(LINE_B)]);
    expect(f.line.linkTokens).toBe(1);
    expect(f.line.replies).toHaveLength(0);
    expect((await f.work()).map((row) => row.state)).toEqual(["cancelled"]);
    expect(
      await f.t.run((ctx) => ctx.db.query("staffLineLinkAttempts").collect()),
    ).toEqual([]);
  });
});
