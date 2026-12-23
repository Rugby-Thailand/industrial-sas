import { renderWithIntl } from "@tests/fixtures/intl-render";
import { act, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  useBusinessClock,
  useBusinessDate,
  useBusinessDateText,
} from "./useBusinessClock";

function Clock({ onRender }: { readonly onRender: () => void }) {
  const clock = useBusinessClock("Asia/Bangkok");
  useEffect(() => {
    onRender();
  });
  return <p>{`${clock.today} ${clock.weekday} ${clock.time}`}</p>;
}
function Today({ onRender }: { readonly onRender?: () => void }) {
  const today = useBusinessDate("Asia/Bangkok");
  const text = useBusinessDateText();
  useEffect(() => {
    onRender?.();
  });
  return <p>{`Today ${text(today)}`}</p>;
}
let visibility: DocumentVisibilityState;
beforeEach(() => {
  vi.useFakeTimers();
  // 23:58:30 in Bangkok, whatever this machine's timezone is.
  vi.setSystemTime("2026-06-01T16:58:30Z");
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const look = (next: DocumentVisibilityState) =>
  act(() => {
    visibility = next;
    document.dispatchEvent(new Event("visibilitychange"));
  });

it("follows the organisation's clock, and its date only once a day", () => {
  const clockRender = vi.fn();
  const dateRender = vi.fn();
  renderWithIntl(
    <>
      <Clock onRender={clockRender} />
      <Today onRender={dateRender} />
    </>,
    { locale: "en", workspace: false },
  );
  expect(screen.getByText("2026-06-01 1 23:58")).toBeVisible();
  expect(screen.getByText("Today Jun 1, 2026")).toBeVisible();
  const clockBefore = clockRender.mock.calls.length;
  const dateBefore = dateRender.mock.calls.length;
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  // The same minute: nothing to show again.
  expect(clockRender).toHaveBeenCalledTimes(clockBefore);
  expect(dateRender).toHaveBeenCalledTimes(dateBefore);
  act(() => void vi.advanceTimersByTime(60_000));
  expect(screen.getByText("2026-06-01 1 23:59")).toBeVisible();
  expect(dateRender).toHaveBeenCalledTimes(dateBefore);
  act(() => void vi.advanceTimersByTime(60_000));
  expect(screen.getByText("2026-06-02 2 00:00")).toBeVisible();
  expect(screen.getByText("Today Jun 2, 2026")).toBeVisible();
});

it("catches up when a page left in the background is looked at again", () => {
  renderWithIntl(<Today />, { locale: "en", workspace: false });
  vi.setSystemTime("2026-06-03T02:00:00Z");
  look("hidden");
  expect(screen.getByText("Today Jun 1, 2026")).toBeVisible();
  look("visible");
  expect(screen.getByText("Today Jun 3, 2026")).toBeVisible();
});
