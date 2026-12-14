import { render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { messagesFor } from "@/i18n/messages";

import { EnvironmentProvider } from "./EnvironmentProvider";
import { IdentityProvider } from "./IdentityProvider";

const state = vi.hoisted(() => ({
  clerkProps: [] as {
    publishableKey?: string;
    localization?: Record<string, unknown>;
  }[],
  loadedEn: 0,
  loadedTh: 0,
}));

vi.mock("@clerk/nextjs", () => ({
  ClerkProvider: ({
    children,
    publishableKey,
    localization,
  }: {
    children: ReactNode;
    publishableKey?: string;
    localization?: Record<string, unknown>;
  }) => {
    state.clerkProps.push({
      ...(publishableKey === undefined ? {} : { publishableKey }),
      ...(localization === undefined ? {} : { localization }),
    });
    return <div data-testid="clerk-provider">{children}</div>;
  },
}));

vi.mock("@clerk/localizations/en-US", () => ({
  get enUS() {
    state.loadedEn += 1;
    return {
      locale: "en-US",
      signIn: { start: { title: "Sign in (EN)" } },
      userButton: { action__signOut: "Sign out" },
    };
  },
}));

vi.mock("@clerk/localizations/th-TH", () => ({
  get thTH() {
    state.loadedTh += 1;
    return {
      locale: "th-TH",
      signIn: { start: { title: "เข้าสู่ระบบ" } },
      userButton: { action__signOut: "ออกจากระบบ" },
    };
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

function renderTree(locale: "th" | "en", identityConfigured = true) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messagesFor(locale)}>
      <EnvironmentProvider
        environment={{
          backendConfigured: true,
          identityConfigured,
        }}
      >
        <IdentityProvider>
          <span>content</span>
        </IdentityProvider>
      </EnvironmentProvider>
    </NextIntlClientProvider>,
  );
}

it("loads only the Thai Clerk catalogue for the th locale and keeps custom menu labels", async () => {
  renderTree("th");

  const initial = state.clerkProps[0]?.localization as
    { locale?: string; userButton?: Record<string, string> } | undefined;
  expect(initial?.locale).toBeUndefined();
  expect(initial?.userButton?.action__openUserMenu).toBe(
    messagesFor("th").Navigation.openAccountMenu,
  );
  expect(initial?.userButton?.action__closeUserMenu).toBe(
    messagesFor("th").Navigation.closeAccountMenu,
  );

  await waitFor(() =>
    expect(state.clerkProps.at(-1)?.localization?.locale).toBe("th-TH"),
  );

  expect(state.loadedTh).toBeGreaterThan(0);
  expect(state.loadedEn).toBe(0);
  const finalLocalization = state.clerkProps.at(-1)?.localization as {
    locale?: string;
    userButton?: Record<string, string>;
  };
  expect(finalLocalization.userButton).toMatchObject({
    action__signOut: "ออกจากระบบ",
    action__openUserMenu: messagesFor("th").Navigation.openAccountMenu,
    action__closeUserMenu: messagesFor("th").Navigation.closeAccountMenu,
  });
});

it("loads only the English Clerk catalogue for the en locale", async () => {
  renderTree("en");

  await waitFor(() =>
    expect(state.clerkProps.at(-1)?.localization?.locale).toBe("en-US"),
  );

  expect(state.loadedEn).toBeGreaterThan(0);
  expect(state.loadedTh).toBe(0);
  const finalLocalization = state.clerkProps.at(-1)?.localization as {
    userButton?: Record<string, string>;
  };
  expect(finalLocalization.userButton).toMatchObject({
    action__signOut: "Sign out",
    action__openUserMenu: messagesFor("en").Navigation.openAccountMenu,
    action__closeUserMenu: messagesFor("en").Navigation.closeAccountMenu,
  });
});

it("skips mounting ClerkProvider and loading catalogues when identity is unconfigured", () => {
  renderTree("th", false);

  expect(screen.getByText("content")).toBeInTheDocument();
  expect(screen.queryByTestId("clerk-provider")).not.toBeInTheDocument();
  expect(state.loadedEn).toBe(0);
  expect(state.loadedTh).toBe(0);
});
