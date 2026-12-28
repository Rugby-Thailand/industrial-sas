import { act, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { messagesFor } from "@/i18n/messages";

import { EnvironmentProvider } from "./EnvironmentProvider";
import {
  ClerkUiNeeded,
  IdentityProvider,
  usePrepareClerkUi,
} from "./IdentityProvider";

const state = vi.hoisted(() => ({
  clerkProps: [] as {
    publishableKey?: string;
    prefetchUI?: boolean;
    ui?: { ClerkUI?: unknown };
    localization?: Record<string, unknown>;
  }[],
  loadedEn: 0,
  loadedTh: 0,
}));

vi.mock("@clerk/nextjs", () => ({
  ClerkProvider: ({
    children,
    ...props
  }: {
    children: ReactNode;
    publishableKey?: string;
    prefetchUI?: boolean;
    ui?: { ClerkUI?: unknown };
    localization?: Record<string, unknown>;
  }) => {
    state.clerkProps.push(props);
    return <div data-testid="clerk-provider">{children}</div>;
  },
  useClerk: () => ({ session: null, addListener: () => () => {} }),
}));

vi.mock("@clerk/localizations/en-US", () => ({
  get enUS() {
    state.loadedEn += 1;
    return { locale: "en-US", userButton: { action__signOut: "Sign out" } };
  },
}));

vi.mock("@clerk/localizations/th-TH", () => ({
  get thTH() {
    state.loadedTh += 1;
    return { locale: "th-TH", userButton: { action__signOut: "ออกจากระบบ" } };
  },
}));

const VALID_TEST_KEY = `pk_test_${btoa("closing-panda-42.clerk.accounts.dev$").replace(/=+$/, "")}`;

const originalKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

beforeEach(() => {
  state.clerkProps.length = 0;
  state.loadedEn = 0;
  state.loadedTh = 0;
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = VALID_TEST_KEY;
});

afterEach(() => {
  if (originalKey === undefined)
    delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  else process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = originalKey;
});

function renderTree(
  locale: "th" | "en",
  children: ReactNode = <span>content</span>,
  identityConfigured = true,
) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messagesFor(locale)}>
      <EnvironmentProvider
        environment={{ backendConfigured: true, identityConfigured }}
      >
        <IdentityProvider>{children}</IdentityProvider>
      </EnvironmentProvider>
    </NextIntlClientProvider>,
  );
}

const lastLocalization = () =>
  state.clerkProps.at(-1)?.localization as
    { locale?: string; userButton?: Record<string, string> } | undefined;

it("lets Clerk load its UI and defers the translation catalogue", async () => {
  renderTree("th");

  // `prefetchUI: false` leaves Clerk with no UI, so sign-in throws on mount.
  expect(state.clerkProps[0]).toEqual({ publishableKey: VALID_TEST_KEY });
  // Give a stray load the chance to land.
  await act(() => Promise.resolve());
  expect(state.loadedTh + state.loadedEn).toBe(0);
  expect(lastLocalization()).toBeUndefined();
});

it("loads only the Thai catalogue once a Clerk screen asks", async () => {
  renderTree("th", <ClerkUiNeeded />);

  await waitFor(() => expect(lastLocalization()?.locale).toBe("th-TH"));
  expect(lastLocalization()?.userButton).toEqual({
    action__signOut: "ออกจากระบบ",
  });
  expect(state.loadedEn).toBe(0);
  expect(state.clerkProps.every((props) => props.ui === undefined)).toBe(true);
});

it("loads only the English catalogue for the en locale, on intent", async () => {
  function Intent() {
    const prepare = usePrepareClerkUi();
    return <button onClick={prepare}>Account</button>;
  }
  renderTree("en", <Intent />);
  expect(lastLocalization()).toBeUndefined();

  act(() => screen.getByRole("button", { name: "Account" }).click());

  await waitFor(() => expect(lastLocalization()?.locale).toBe("en-US"));
  expect(state.loadedTh).toBe(0);
});

it("skips mounting ClerkProvider and loading catalogues when identity is unconfigured", async () => {
  renderTree("th", <ClerkUiNeeded />, false);

  expect(screen.queryByTestId("clerk-provider")).not.toBeInTheDocument();
  await act(() => Promise.resolve());
  expect(state.loadedEn + state.loadedTh).toBe(0);
});
