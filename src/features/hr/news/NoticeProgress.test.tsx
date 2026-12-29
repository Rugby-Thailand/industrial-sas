import { fireEvent, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { NoticeProgress, type ProgressCount } from "./NoticeProgress";

const count = (over: Partial<ProgressCount> = {}): ProgressCount => ({
  acknowledgmentRequired: true,
  total: 3,
  noAccount: 0,
  read: 2,
  confirmed: 1,
  waiting: [
    { id: "r1", name: "Somchai Jaidee" },
    { id: "r2", name: "Malee Suksan" },
  ],
  ...over,
});
const show = (value: ProgressCount | undefined, failed = false) => {
  const retry = vi.fn();
  const view = renderWithIntl(
    <NoticeProgress count={value} failed={failed} onRetry={retry} />,
    { locale: "en" },
  );
  return { ...view, retry };
};

it("says the count in words, because the bar is only a picture", async () => {
  const { container } = show(count());
  expect(screen.getByText("1 of 3 confirmed")).toBeVisible();
  const names = screen.getByRole("button", { name: "2 not yet" });
  expect(names).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(names);
  expect(screen.getByText("Malee Suksan")).toBeInTheDocument();
  expect(screen.queryByText(/more/)).toBeNull();
  expect(await axe(container)).toHaveNoViolations();
});

it("asks nobody when everybody confirmed, or when the notice asks for nothing", () => {
  show(count({ confirmed: 3, waiting: [] })).unmount();
  expect(screen.queryByRole("button")).toBeNull();
  show(count({ acknowledgmentRequired: false, waiting: [] }));
  expect(screen.getByText("2 of 3 read")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
});

it("a notice that reached nobody shows an empty bar, not a broken one", () => {
  const { container } = show(
    count({ total: 0, read: 0, confirmed: 0, waiting: [] }),
  );
  expect(screen.getByText("0 of 0 confirmed")).toBeVisible();
  expect(container.innerHTML).not.toContain("NaN");
});

it("keeps its place while loading, and a failure can be asked again", () => {
  show(undefined).unmount();
  const { retry } = show(undefined, true);
  expect(screen.getByRole("alert")).toHaveTextContent("The count did not load");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();
});

it("says who cannot open the app yet beside the count, not inside it", () => {
  show(count({ noAccount: 4 }));
  expect(
    screen.getByText("1 of 3 confirmed · 4 people cannot open the app yet"),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "2 not yet" })).toBeVisible();
});
