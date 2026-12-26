import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { GroupNumbers, StatusBar } from "./StatusBar";

const COUNTS = { FIX: 3, LATE: 1, IN: 1, AWAY: 0, LATER: 1, OFF: 2 };

it.each([
  ["en", "To fix: 3 people, Late: 1 person, In: 1 person, Later: 1 person"],
  ["th", "ต้องแก้ 3 คน, มาสาย 1 คน, เข้างาน 1 คน, รอเข้ากะ 1 คน"],
] as const)("says the bar in words (%s)", (locale, spoken) => {
  const { container } = renderWithIntl(<StatusBar counts={COUNTS} />, {
    locale,
  });
  expect(screen.getByRole("img", { name: spoken })).toBeInTheDocument();
  // An empty group has no part, and a day off is no group of its own.
  expect(
    [...container.querySelectorAll("[data-group]")].map((part) =>
      part.getAttribute("data-group"),
    ),
  ).toEqual(["FIX", "LATE", "IN", "LATER"]);
});

it("is an empty track when nobody has a shift", () => {
  renderWithIntl(
    <StatusBar
      counts={{ FIX: 0, LATE: 0, IN: 0, AWAY: 0, LATER: 0, OFF: 4 }}
    />,
    { locale: "en" },
  );
  expect(screen.getByRole("img", { name: "Nobody" })).toBeInTheDocument();
});

it("filters by a group, and says which one is chosen", () => {
  const choose = vi.fn();
  renderWithIntl(
    <GroupNumbers counts={COUNTS} total={8} selected="FIX" onSelect={choose} />,
    { locale: "en" },
  );
  expect(screen.getByRole("button", { name: "3 To fix" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: "8 All" }));
  expect(choose).toHaveBeenCalledWith("ALL");
});

it("keeps the choices without a number that is not known", () => {
  renderWithIntl(<GroupNumbers counts={null} selected="ALL" />, {
    locale: "en",
  });
  expect(screen.getByRole("button", { name: "To fix" })).toBeInTheDocument();
});
