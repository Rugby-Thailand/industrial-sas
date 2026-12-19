import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { messagesFor } from "./messages";

const state = vi.hoisted(() => ({
  pending: false,
  pathname: "/en/hr/employees",
  prefetch: vi.fn(),
}));

vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: state.pending }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ prefetch: state.prefetch }),
}));
vi.mock("@/i18n/navigationBase", () => ({
  Link: ({
    children,
    href,
    prefetch,
    locale: _locale,
    onNavigate: _onNavigate,
    ...props
  }: ComponentProps<typeof Link>) => (
    <a
      {...props}
      href={typeof href === "string" ? href : (href.pathname ?? "")}
      data-prefetch={String(prefetch)}
    >
      {children}
    </a>
  ),
  // The installed next-intl implementation was independently verified with
  // this app's localePrefix: "always": it prefixes absolute local paths,
  // including ones already bearing /en, and preserves query/fragment strings.
  getPathname: ({ href, locale }: { href: string; locale: string }) =>
    href.startsWith("/") ? `/${locale}${href}` : href,
}));

import {
  NavigationContent,
  NavigationProgressProvider,
} from "@/components/system/NavigationProgress";
import { IntentPrefetchProvider, Link } from "./navigationClient";

function shell(children: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <NavigationProgressProvider>{children}</NavigationProgressProvider>
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  state.prefetch.mockReset();
  state.pending = false;
  state.pathname = "/en/hr/employees";
  window.history.replaceState({}, "", state.pathname);
});

it.each([
  "/hr/employees?mode=new",
  "?mode=new",
  "#details",
  { pathname: "/hr/employees", query: { mode: "new" } },
  { query: { mode: "new" } },
  { hash: "details" },
])(
  "keeps the current editor visible while the same-page link %j is pending",
  (href) => {
    const content = () => (
      <>
        <Link href={href}>Open editor</Link>
        <NavigationContent>
          <input aria-label="Employee draft" defaultValue="unsaved" />
        </NavigationContent>
      </>
    );
    const view = render(shell(content()));
    const draft = screen.getByRole("textbox", { name: "Employee draft" });
    state.pending = true;
    view.rerender(shell(content()));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(draft).toBeVisible();
    expect(draft).toHaveValue("unsaved");
  },
);

it("shows route loading when a link changes the locale", async () => {
  const content = () => (
    <>
      <Link href={{ pathname: "/hr/employees" }} locale="th">
        Thai employees
      </Link>
      <NavigationContent>
        <input aria-label="Employee draft" defaultValue="unsaved" />
      </NavigationContent>
    </>
  );
  const view = render(shell(content()));
  const draft = screen.getByRole("textbox", { name: "Employee draft" });
  state.pending = true;
  view.rerender(shell(content()));
  expect(await screen.findByRole("status")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  expect(draft).not.toBeVisible();
});

function intent(children: ReactNode) {
  return shell(<IntentPrefetchProvider>{children}</IntentPrefetchProvider>);
}

function showIntent(link: HTMLElement) {
  fireEvent.pointerEnter(link);
  fireEvent.focus(link);
  fireEvent.touchStart(link);
}

it("prefetches a link's localized route once, on pointer, focus, or touch intent", () => {
  const view = render(intent(<Link href="/hr/today">Today</Link>));
  const link = screen.getByRole("link", { name: "Today" });
  // Entering the viewport alone never costs a server call.
  expect(link).toHaveAttribute("data-prefetch", "false");
  expect(state.prefetch).not.toHaveBeenCalled();

  showIntent(link);
  expect(state.prefetch).toHaveBeenCalledOnce();
  expect(state.prefetch).toHaveBeenCalledWith("/en/hr/today");

  view.rerender(intent(<Link href="/hr/leave">Today</Link>));
  showIntent(screen.getByRole("link", { name: "Today" }));
  expect(state.prefetch).toHaveBeenCalledTimes(2);
  expect(state.prefetch).toHaveBeenLastCalledWith("/en/hr/leave");
});

it("warms another locale's route without switching the locale", () => {
  render(
    intent(
      <Link href="/hr/today" locale="th">
        Thai today
      </Link>,
    ),
  );
  showIntent(screen.getByRole("link", { name: "Thai today" }));
  expect(state.prefetch).toHaveBeenCalledExactlyOnceWith("/th/hr/today");
});

it("keeps the caller's own intent handlers", () => {
  const onPointerEnter = vi.fn();
  const onFocus = vi.fn();
  const onTouchStart = vi.fn();
  render(
    intent(
      <Link
        href="/hr/today"
        onPointerEnter={onPointerEnter}
        onFocus={onFocus}
        onTouchStart={onTouchStart}
      >
        Today
      </Link>,
    ),
  );
  showIntent(screen.getByRole("link", { name: "Today" }));
  expect(onPointerEnter).toHaveBeenCalledOnce();
  expect(onFocus).toHaveBeenCalledOnce();
  expect(onTouchStart).toHaveBeenCalledOnce();
});

it.each([false, true, null] as const)(
  "leaves an explicit prefetch={%s} in the caller's control",
  (prefetch) => {
    render(
      intent(
        <Link href="/hr/profile" prefetch={prefetch}>
          Profile
        </Link>,
      ),
    );
    const link = screen.getByRole("link", { name: "Profile" });
    expect(link).toHaveAttribute("data-prefetch", String(prefetch));
    showIntent(link);
    expect(state.prefetch).not.toHaveBeenCalled();
  },
);

it.each([
  "?mode=new",
  "#details",
  "https://example.org/help",
  { pathname: "/hr/employees", query: { mode: "new" } },
])("never warms the same-page, external or object href %j", (href) => {
  render(intent(<Link href={href}>Elsewhere</Link>));
  showIntent(screen.getByRole("link", { name: "Elsewhere" }));
  expect(state.prefetch).not.toHaveBeenCalled();
});

it("does not prefetch outside the app router's provider", () => {
  render(shell(<Link href="/hr/today">Today</Link>));
  const link = screen.getByRole("link", { name: "Today" });
  expect(link).toHaveAttribute("data-prefetch", "false");
  showIntent(link);
  expect(state.prefetch).not.toHaveBeenCalled();
});
