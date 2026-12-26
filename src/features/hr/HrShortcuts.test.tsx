import { cleanup, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { HrShortcutCards, type HrShortcutPreference } from "./HrShortcuts";

const allShortcuts: readonly HrShortcutPreference[] = [
  { key: "hr.today", visible: true },
  { key: "hr.time", visible: true },
  { key: "hr.requests", visible: true },
  { key: "hr.holidays", visible: true },
  { key: "hr.profile", visible: true },
];

afterEach(() => cleanup());

describe("HrShortcutCards", () => {
  it("applies visibility and order to the exact destinations", () => {
    const view = renderWithIntl(<HrShortcutCards shortcuts={allShortcuts} />, {
      locale: "en",
      preserveProviders: true,
    });
    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual([
      "/hr/today",
      "/hr/time",
      "/hr/requests",
      "/hr/holidays",
      "/hr/profile",
    ]);

    view.rerender(
      <HrShortcutCards
        shortcuts={[
          { key: "hr.profile", visible: true },
          { key: "hr.holidays", visible: true },
          { key: "hr.today", visible: false },
          { key: "hr.requests", visible: true },
          { key: "hr.time", visible: false },
        ]}
      />,
    );
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/hr/profile",
      "/hr/holidays",
      "/hr/requests",
    ]);
    expect(links.map((link) => link.textContent)).toEqual([
      "ProfileYour employee details and work schedule.",
      "HolidaysSee the company holiday calendar.",
      "My requestsTrack your attendance correction requests.",
    ]);
  });

  it("says so when every shortcut is hidden", () => {
    renderWithIntl(
      <HrShortcutCards
        shortcuts={allShortcuts.map((item) => ({ ...item, visible: false }))}
      />,
      { locale: "en" },
    );
    expect(screen.getByText(/^All shortcuts are hidden/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("reuses the visible card presentation in preview without navigable destinations", () => {
    const shortcuts = [
      { key: "hr.holidays", visible: true },
      { key: "hr.today", visible: false },
      { key: "hr.requests", visible: true },
    ];
    const view = renderWithIntl(<HrShortcutCards shortcuts={shortcuts} />, {
      locale: "en",
      preserveProviders: true,
    });
    const cards = screen.getAllByRole("link");
    const presentation = cards.map((card) =>
      Array.from(card.children)
        .slice(0, 2)
        .map((child) => child.outerHTML),
    );
    expect(cards.map((card) => card.getAttribute("href"))).toEqual([
      "/hr/holidays",
      "/hr/requests",
    ]);

    view.rerender(<HrShortcutCards shortcuts={shortcuts} preview />);

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(view.container.querySelector("[href]")).toBeNull();
    expect(screen.queryByText("Today")).not.toBeInTheDocument();
    const previewCards = Array.from(view.container.firstElementChild!.children);
    expect(
      previewCards.map((card) =>
        Array.from(card.children).map((child) => child.outerHTML),
      ),
    ).toEqual(presentation);
    expect(
      within(previewCards[0] as HTMLElement).getByText("Holidays"),
    ).toBeInTheDocument();
    expect(
      within(previewCards[1] as HTMLElement).getByText("My requests"),
    ).toBeInTheDocument();
  });
});
