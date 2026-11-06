// Actual offline Chromium: fake SDK data only, no app/backend/Clerk requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import {
  installSdkBindingObserver,
  ownedSdkTokenProof,
  ownedSdkTouchProof,
} from "./auth-capabilities.mjs";
import { observeOwnedSdk } from "./document-diagnostics.mjs";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";
test(
  "actual offline Chromium keeps SDK reference proof private and invalidates replaced owned session",
  { timeout: 60000 },
  async () => {
    const browser = await chromium.launch({ timeout: 15000 });
    let context;
    const accounting = createAccounting();
    let requests = 0;
    try {
      context = await createFencedContext(browser, { offline: true }, [], {
        base: "http://localhost:3173",
        auth: { origin: "https://fake.clerk.accounts.dev" },
        accounting,
        nextSocketId: () => 1,
      });
      await context.addInitScript(installSdkBindingObserver);
      context.on("request", () => requests++);
      const page = await context.newPage();
      await page.goto("data:text/html,<title>Offline SDK proof</title>");
      const state = await page.evaluate(() => {
        Object.defineProperty(globalThis, "__s3DocumentToken", {
          value: "fake-document",
        });
        globalThis.Clerk = {
          session: null,
          client: {
            sessions: [
              {
                id: "sess_owned",
                lastActiveOrganizationId: "FAKE_ORG",
                lastActiveToken: { getRawString: () => "FAKE_JWT" },
              },
            ],
          },
          __internal_environment: { authConfig: { sessionMinter: true } },
        };
        const descriptor = Object.getOwnPropertyDescriptor(
          globalThis,
          "__s3MatchOwnedSdkBinding",
        );
        return {
          tab: document.hasFocus() ? "focused" : document.visibilityState,
          immutable: !descriptor.writable && !descriptor.configurable,
        };
      });
      assert.equal(state.immutable, true);
      const args = {
        documentToken: "fake-document",
        sessionId: "sess_owned",
        orgId: "FAKE_ORG",
        suppliedToken: "FAKE_JWT",
        expectedUrl: page.url(),
        expectedTabState: state.tab,
        bindingKey: "fake-binding",
      };
      const initial = await page.evaluate(observeOwnedSdk, {
        ...args,
        bindSdk: true,
      });
      assert.equal(initial.activeSessionMatches, false);
      assert.equal(ownedSdkTokenProof(initial), true);
      assert.equal(
        ownedSdkTokenProof(await page.evaluate(observeOwnedSdk, args)),
        true,
      );
      await page.evaluate(() => {
        Clerk.client.sessions[0] = { ...Clerk.client.sessions[0] };
      });
      const changed = await page.evaluate(observeOwnedSdk, args);
      assert.equal(changed.suppliedTokenMatches, true);
      assert.equal(changed.sdkBindingMatches, false);
      assert.equal(ownedSdkTokenProof(changed), false);
      await page.evaluate(() => {
        delete Clerk.client.sessions[0].lastActiveToken;
        Clerk.__internal_environment.authConfig.sessionMinter = false;
      });
      const touchArgs = {
        ...args,
        suppliedToken: undefined,
        bindingKey: "fake-touch-binding",
        bindingPurpose: "touch",
      };
      const touchProof = await page.evaluate(observeOwnedSdk, {
        ...touchArgs,
        bindSdk: true,
      });
      assert.equal(ownedSdkTouchProof(touchProof), true);
      await page.evaluate(() => {
        Clerk.client.sessions[0].lastActiveOrganizationId = "FAKE_OTHER_ORG";
      });
      assert.equal(
        ownedSdkTouchProof(await page.evaluate(observeOwnedSdk, touchArgs)),
        false,
      );
      assert.doesNotMatch(
        JSON.stringify([initial, changed]),
        /FAKE_JWT|sess_owned|FAKE_ORG/,
      );
      assert.equal(requests, 0);
      assert.equal(accounting.state.authDeliveries.length, 0);
      assert.equal(accounting.state.deliveries.length, 0);
      console.log(
        JSON.stringify({
          fakeSdkOnly: true,
          requests,
          initialProof: true,
          replacedSessionProof: false,
          immutable: true,
        }),
      );
    } finally {
      await context?.close();
      await browser.close();
    }
  },
);
