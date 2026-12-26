/**
 * Pay screens on made-up answers. Live queries go through `query` and
 * ordinary writes through `registerTestMutation`; what a pay command answers
 * goes through `opened`, which the screen asks over a client of its own after
 * a recent sign-in.
 *
 * Import this file before the screen under test.
 */
import { webcrypto } from "node:crypto";

import { getFunctionName } from "convex/server";
import type { ComponentProps, ReactElement } from "react";
import { vi } from "vitest";

import type { HrMessageWorkflow } from "@/i18n/hrClientMessages";

import { getTestMutation } from "./convex-mutation";
import { configuredEnvironment, renderWithIntl } from "./intl-render";

type Reference = Parameters<typeof getFunctionName>[0];

const pay = vi.hoisted(() => ({
  /** Answers of live queries, by name; `undefined` is still loading. */
  query: vi.fn<(name: string, args: unknown) => unknown>(),
  /** Pay commands, over the client that keeps nothing. */
  opened: vi.fn<(name: string, args: unknown) => unknown>(),
  /** Clerk asked to sign in again. */
  signInAgain: vi.fn<(hint: unknown) => void>(),
  clearAuth: vi.fn(),
  push: vi.fn(),
  auth: { sessionId: "session-a", isSignedIn: true },
  access: {
    status: "READY",
    permissions: [] as string[],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-12-26",
    identityKey: "org:user",
    sites: [],
  },
  /** The sign-in dialog was closed. */
  cancel: false,
}));

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: (ref: Reference, args: unknown) =>
    args === "skip" ? undefined : pay.query(getFunctionName(ref), args),
  useMutation: getTestMutation,
}));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    setAuth() {}
    clearAuth() {
      pay.clearAuth();
    }
    query(ref: Reference, args: unknown) {
      return pay.query(getFunctionName(ref), args);
    }
    mutation(ref: Reference, args: unknown) {
      return pay.opened(getFunctionName(ref), args);
    }
  },
}));
vi.mock("@clerk/nextjs/errors", () => ({
  isReverificationCancelledError: (error: unknown) =>
    error instanceof Error && error.message === "cancelled",
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    ...pay.auth,
    getToken: async () => "fresh-provider-token",
  }),
  useReverification:
    (fetcher: (...args: unknown[]) => Promise<unknown>) =>
    async (...args: unknown[]) => {
      const result = await fetcher(...args);
      if (!result || typeof result !== "object" || !("clerk_error" in result))
        return result;
      pay.signInAgain(result);
      if (pay.cancel) throw new Error("cancelled");
      return await fetcher(...args);
    },
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => pay.access,
  useHrCan: (code: string) => pay.access.permissions.includes(code),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: pay.push, replace: pay.push, back: vi.fn() }),
  usePathname: () => "/hr/payroll",
}));

export { pay };

/** What a command answers when it wrote its record. */
export const written = (value: object) => ({
  ok: true,
  value: {
    written: true,
    documentId: "document",
    replayed: false,
    expiresAt: Date.now() + 600_000,
    ...value,
  },
});
export const refusedWith = (code: string, reason?: string) => ({
  ok: true,
  value: {
    written: false,
    error: { code, ...(reason === undefined ? {} : { reason }) },
  },
});
export const ready = (value: object) => ({
  ok: true,
  value: { ok: true, ...value },
});

/** Starts a case as a member with these permissions. */
export function signInWith(...permissions: string[]) {
  vi.stubGlobal("crypto", webcrypto);
  for (const mock of [pay.query, pay.opened, pay.signInAgain]) mock.mockReset();
  pay.clearAuth.mockReset();
  pay.push.mockReset();
  pay.cancel = false;
  pay.auth.sessionId = "session-a";
  pay.auth.isSignedIn = true;
  pay.access.permissions = permissions;
}

export const renderPay = (
  ui: ReactElement,
  locale: "en" | "th" = "en",
  hrWorkflow?: HrMessageWorkflow,
) =>
  renderWithIntl(ui, {
    locale,
    environment: configuredEnvironment,
    workspace: false,
    preserveProviders: true,
    ...(hrWorkflow === undefined ? {} : { hrWorkflow }),
  });

/** Draws with only the words this page sends, so a missing one fails here. */
export const renderPayOn =
  (hrWorkflow: HrMessageWorkflow) => (ui: ReactElement, locale?: "en" | "th") =>
    renderPay(ui, locale, hrWorkflow);

/** The tab is put away, or taken out again. */
export function setTabHidden(hidden: boolean) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: hidden ? "hidden" : "visible",
  });
  document.dispatchEvent(new Event("visibilitychange"));
}
