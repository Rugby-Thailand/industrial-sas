import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  installSdkBindingObserver,
  ownedSdkTokenProof,
} from "./auth-capabilities.mjs";
import { observeOwnedSdk } from "./document-diagnostics.mjs";
function fixture() {
  let raw = "FAKE_JWT";
  const owned = {
    id: "sess_owned",
    lastActiveOrganizationId: "FAKE_ORG",
    lastActiveToken: { getRawString: () => raw },
  };
  const sandbox = vm.createContext({
    Clerk: {
      session: owned,
      client: { sessions: [owned] },
      __internal_environment: { authConfig: { sessionMinter: true } },
    },
    location: { href: "http://localhost:3173/th/finished-goods" },
    document: { hasFocus: () => true },
    __s3DocumentToken: "fake-document",
  });
  vm.runInContext("(" + installSdkBindingObserver.toString() + ")()", sandbox);
  const args = {
    sessionId: "sess_owned",
    orgId: "FAKE_ORG",
    documentToken: "fake-document",
    suppliedToken: "FAKE_JWT",
    expectedUrl: sandbox.location.href,
    expectedTabState: "focused",
  };
  const observe = (extra = {}) => {
    sandbox.args = { ...args, ...extra };
    return vm.runInContext(
      "(" + observeOwnedSdk.toString() + ")(args)",
      sandbox,
    );
  };
  return {
    sandbox,
    owned,
    observe,
    setRaw: (value) => {
      raw = value;
    },
  };
}
test("missing diagnostic key differs from no snapshot; diagnostic observation never creates a binding", () => {
  const f = fixture();
  assert.equal(f.observe().sdkBindingReason, "binding-key-absent");
  assert.equal(
    f.observe({ bindingKey: "never-bound" }).sdkBindingReason,
    "binding-not-found",
  );
  assert.equal(
    f.observe({ bindingKey: "bound", bindSdk: true }).sdkBindingMatches,
    true,
  );
  assert.equal(f.observe().sdkBindingReason, "binding-key-absent");
  assert.equal(f.observe().sdkBindingMatches, false);
  assert.equal(ownedSdkTokenProof(f.observe({ bindingKey: "bound" })), true);
  assert.equal(
    f.observe({ bindingKey: "bound", bindSdk: true }).sdkBindingMatches,
    false,
  );
});
test("each changed reference has a safe reason while original strict boolean proof still refuses", () => {
  const changes = {
    "clerk-reference-changed": (f) => {
      f.sandbox.Clerk = { ...f.sandbox.Clerk };
    },
    "client-reference-changed": (f) => {
      f.sandbox.Clerk.client = { ...f.sandbox.Clerk.client };
    },
    "session-reference-changed": (f) => {
      f.sandbox.Clerk.client.sessions = [{ ...f.owned }];
    },
    "collection-reference-changed": (f) => {
      f.sandbox.Clerk.client.sessions = [f.owned];
    },
    "token-reference-changed": (f) => {
      f.owned.lastActiveToken = { getRawString: () => "FAKE_JWT" };
    },
    "getter-reference-changed": (f) => {
      f.owned.lastActiveToken.getRawString = () => "FAKE_JWT";
    },
    "environment-reference-changed": (f) => {
      f.sandbox.Clerk.__internal_environment = {
        ...f.sandbox.Clerk.__internal_environment,
      };
    },
    "config-reference-changed": (f) => {
      f.sandbox.Clerk.__internal_environment.authConfig = {
        sessionMinter: true,
      };
    },
  };
  for (const [reason, change] of Object.entries(changes)) {
    const f = fixture();
    f.observe({ bindingKey: "old", bindSdk: true });
    change(f);
    const result = f.observe({ bindingKey: "old" });
    assert.equal(result.sdkBindingReason, reason);
    assert.equal(result.sdkBindingMatches, false);
    assert.equal(ownedSdkTokenProof(result), false);
    assert.doesNotMatch(
      JSON.stringify(result),
      /FAKE_JWT|sess_owned|FAKE_ORG|localhost|fake-document/,
    );
  }
});
test("value rotation and token object rotation invalidate stale proof; a fresh exact request can bind current token", () => {
  for (const replaceObject of [false, true]) {
    const f = fixture();
    assert.equal(
      ownedSdkTokenProof(f.observe({ bindingKey: "old", bindSdk: true })),
      true,
    );
    if (replaceObject)
      f.owned.lastActiveToken = { getRawString: () => "ROTATED_FAKE" };
    else f.setRaw("ROTATED_FAKE");
    const stale = f.observe({ bindingKey: "old" });
    assert.equal(
      stale.sdkBindingReason,
      replaceObject ? "token-reference-changed" : "matched",
    );
    assert.equal(stale.suppliedTokenMatches, false);
    assert.equal(ownedSdkTokenProof(stale), false);
    assert.equal(
      ownedSdkTokenProof(
        f.observe({
          bindingKey: "fresh",
          bindSdk: true,
          suppliedToken: "ROTATED_FAKE",
        }),
      ),
      true,
    );
    assert.equal(
      ownedSdkTokenProof(
        f.observe({ bindingKey: "old", suppliedToken: "ROTATED_FAKE" }),
      ),
      !replaceObject,
    );
  }
});
