import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import { createUnitsCardsDocuments } from "./document-budget.mjs";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";
import { installSdkBindingObserver } from "./auth-capabilities.mjs";
import { installSetupRouteObserver } from "./setup-route-proof.mjs";
import { installSetupForegroundObserver } from "./setup-foreground-proof.mjs";

// Execute the actual document policy and browser observers. Only the frame,
// DOM, history and SDK data are synthetic; no network or browser is launched.
async function fixture(kind, purpose) {
  const base = "http://localhost:3173";
  const plan = loadSetupBatch(kind === "route" ? 10 : 1);
  const shot = plan.shots[0];
  const token = "11111111-1111-1111-1111-111111111111";
  const auth = {
    origin: "https://fake.clerk.accounts.dev",
    sessionId: "fake-session",
    durableSessionId: "fake-session",
    orgId: "fake-org",
  };
  const opener = { isConnected: true, disabled: false };
  let click,
    visible = false,
    title = shot.entry.foreground?.title[shot.locale];
  const location = { href: base + shot.path };
  const history = {
    state: { appNavigationIndex: 0 },
    pushState(state, unused, url) {
      this.state = state;
      location.href = new URL(url, location.href).href;
    },
  };
  const dialog = {
    getClientRects: () => [{}],
    getAttribute: (key) =>
      key === "data-slot" ? shot.entry.foreground.slot : "title",
  };
  const box = vm.createContext({
    URL,
    location,
    history,
    getComputedStyle: () => ({ visibility: "visible" }),
    document: {
      hasFocus: () => true,
      visibilityState: "visible",
      querySelectorAll: () => (visible ? [dialog] : []),
      getElementById: () => ({ textContent: title }),
      addEventListener: (type, fn) => {
        if (type === "click") click = fn;
      },
    },
  });
  vm.runInContext(
    `
    Object.defineProperty(globalThis, '__s3DocumentToken', {value: '${token}'});
    globalThis.__s3DocumentReady = true;
    const session = {id: 'fake-session', lastActiveOrganizationId: 'fake-org',
      lastActiveToken: {getRawString: () => 'FAKE_TOKEN'}};
    globalThis.Clerk = {session, client: {sessions: [session]},
      __internal_environment: {authConfig: {sessionMinter: true}}};
  `,
    box,
  );
  for (const fn of [
    installSdkBindingObserver,
    kind === "route"
      ? installSetupRouteObserver
      : installSetupForegroundObserver,
  ]) {
    vm.runInContext(`(${fn.toString()})()`, box);
  }
  let admit, navigate, change;
  const frame = {
    url: () => location.href,
    evaluate: async (fn, args) => {
      if (fn.name === "observeOwnedSdk" && !args.bindSdk && change) {
        const mutate = change;
        change = undefined;
        mutate();
      }
      box.args = args;
      return vm.runInContext(`(${fn.toString()})(args)`, box);
    },
  };
  const locator = {
    count: async () => 1,
    evaluate: async (fn, args) => {
      box.args = args;
      box.opener = opener;
      return vm.runInContext(`(${fn.toString()})(opener, args)`, box);
    },
  };
  const page = {
    mainFrame: () => frame,
    isClosed: () => false,
    on: (_, fn) => {
      navigate = fn;
    },
    getByRole: () => locator,
  };
  const accounting = createAccounting();
  const policy = createUnitsCardsDocuments(
    base,
    accounting,
    auth,
    plan,
    shot.role,
  );
  policy.own(page);
  await policy.install({
    addInitScript: async () => {},
    exposeBinding: async (_, fn) => {
      admit = fn;
    },
  });
  assert.equal(
    admit({ page, frame }, token, {
      origin: base,
      pathname: new URL(location.href).pathname,
    }),
    true,
  );
  if (kind === "route") {
    await policy.armSetupTransition();
    location.href = base + shot.finalPath;
    navigate(frame);
    await policy.finishSetupTransition();
  } else {
    await policy.armSetupForeground(shot.entry.foreground.openingStep);
    click({ isTrusted: true, composedPath: () => [opener] });
    history.pushState(
      {
        appNavigationIndex: 1,
        overlay_R_test_Origin: "foreground:_R_test_",
        overlay_R_test_OriginIndex: 0,
      },
      "",
      location.href + "?overlay_R_test_=1",
    );
    visible = true;
    navigate(frame);
    await policy.finishSetupForeground();
  }
  const capability = await policy.capture(
    { frame: () => frame },
    {
      purpose,
      sessionId: auth.sessionId,
      orgId: auth.orgId,
      suppliedToken: purpose === "tokens" ? "FAKE_TOKEN" : undefined,
    },
  );
  assert.ok(capability);
  assert.equal(await policy.verify(capability), true);
  return {
    verify: () => policy.verify(capability),
    async deliverThroughInstalledHandler() {
      let handler;
      const counts = { fetch: 0, fulfill: 0, abort: 0 };
      await installContextFence(
        {
          addInitScript: async () => {},
          exposeBinding: async () => {},
          route: async (_, fn) => {
            handler = fn;
          },
          routeWebSocket: async () => {},
        },
        {
          base,
          auth,
          accounting,
          documents: policy,
          nextSocketId: () => assert.fail("No socket"),
        },
      );
      const endpoint = purpose === "tokens" ? "tokens" : "touch";
      const body =
        purpose === "tokens"
          ? "organization_id=fake-org&token=FAKE_TOKEN"
          : "active_organization_id=fake-org";
      await handler({
        request: () => ({
          url: () =>
            `${auth.origin}/v1/client/sessions/${auth.sessionId}/${endpoint}?__clerk_api_version=2026-08-20&_clerk_js_version=6.41.0`,
          method: () => "POST",
          postData: () => body,
          headers: () => ({
            "content-type": "application/x-www-form-urlencoded",
          }),
          frame: () => frame,
        }),
        fetch: async (options) => {
          counts.fetch++;
          assert.equal(options.maxRedirects, 0);
          assert.equal(options.maxRetries, 0);
          return { status: () => 200, body: async () => Buffer.from("{}") };
        },
        fulfill: async () => {
          counts.fulfill++;
        },
        abort: async () => {
          counts.abort++;
        },
      });
      return { counts, accounting: accounting.state };
    },
    changeAtFinalSdk(type) {
      change = () => {
        if (type === "active-reference")
          vm.runInContext("Clerk.session = {...Clerk.session}", box);
        else if (type === "title") title = "Different dialog";
        else if (type === "history") history.state.appNavigationIndex++;
        else if (type === "dialog-closed") visible = false;
        else throw Error("Unplanned test change");
      };
    },
  };
}

for (const purpose of ["tokens", "session-touch"]) {
  for (const kind of ["route", "foreground"]) {
    const changes =
      kind === "route"
        ? ["active-reference"]
        : ["active-reference", "title", "history", "dialog-closed"];
    for (const change of changes) {
      test(`${kind} ${purpose} rejects ${change} changed after route verification at final SDK observation`, async () => {
        const f = await fixture(kind, purpose);
        f.changeAtFinalSdk(change);
        assert.equal(await f.verify(), false);
      });
    }
  }
}

for (const purpose of ["tokens", "session-touch"]) {
  for (const kind of ["route", "foreground"]) {
    test(`installed handler ${kind} ${purpose}: valid control delivers, final setup proof replacement sends zero`, async () => {
      const control = await fixture(kind, purpose);
      const sent = await control.deliverThroughInstalledHandler();
      assert.deepEqual(sent.counts, { fetch: 1, fulfill: 1, abort: 0 });
      assert.equal(sent.accounting.authDeliveries.length, 1);
      assert.equal(sent.accounting.authDeliveries[0].status, "responded");
      assert.equal(sent.accounting.refusals.length, 0);
      assert.equal(sent.accounting.uncertainties.length, 0);
      assert.equal(sent.accounting.deliveries.length, 0);
      const changed = await fixture(kind, purpose);
      changed.changeAtFinalSdk("active-reference");
      const denied = await changed.deliverThroughInstalledHandler();
      assert.deepEqual(denied.counts, { fetch: 0, fulfill: 0, abort: 1 });
      assert.equal(denied.accounting.authDeliveries.length, 0);
      assert.equal(denied.accounting.deliveries.length, 0);
      assert.ok(denied.accounting.refusals.length > 0);
      // Existing installed-handler uncertainty remains sticky; no reclassification.
      assert.ok(denied.accounting.uncertainties.length > 0);
    });
  }
}
