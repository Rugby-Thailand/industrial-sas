/**
 * The loading page as in the app, where the phone can keep scans: with a
 * signal every test of the page says the same, and nothing is left behind.
 */
import { afterEach, expect, vi } from "vitest";

const NOK = vi.hoisted(() => ({
  organizationId: "org-a",
  userId: "user-nok",
}));
vi.mock("@/components/system/keptScans", async (original) => ({
  ...(await original<object>()),
  useScanOwner: () => NOK,
}));

import "./LoadScreen.test";

import { keptScans } from "@/lib/browser/scanOutbox";

afterEach(() => {
  expect(keptScans(NOK)).toEqual([]);
  window.localStorage.clear();
});
