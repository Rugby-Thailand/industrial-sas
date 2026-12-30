/** Scans that wait on this phone, and how somebody sees that they were sent. */
import { act, cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { messagesFor } from "@/i18n/messages";
import type { KeptScan } from "@/lib/browser/scanOutbox";

vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ organization: { timezone: "Asia/Bangkok" } }),
}));
vi.mock("@/i18n/navigation", () => ({}));

import { forgetSent, tellSent } from "./justSent";
import { KeptLines } from "./KeptLines";
import type { Outbox } from "./useOutbox";

const scanOf = (n: number, kind: KeptScan["kind"] = "put"): KeptScan => ({
  ...{ id: `s${n}`, order: n, at: Date.now(), tab: "t", requestId: `r${n}` },
  ...{ kind, warehouseId: "w", kept: true, tried: false, content: {} },
  pallet: `P-00000${n}`,
});
const view = (all: readonly KeptScan[]) => (
  <NextIntlClientProvider
    locale="en"
    messages={messagesFor("en")}
    timeZone="Asia/Bangkok"
  >
    <KeptLines
      loading
      outbox={
        { all, scans: all, noSignal: false, others: false } as unknown as Outbox
      }
    />
  </NextIntlClientProvider>
);

let calm = false;
beforeEach(() => {
  vi.useFakeTimers();
  calm = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("no-preference") ? !calm : calm,
  }));
});
afterEach(() => {
  cleanup();
  forgetSent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const passes = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const leaving = () =>
  [...document.querySelectorAll(".queue-sent")].map((line) => line.textContent);

it("sees each one go in its turn, and then that all are sent", () => {
  const [one, two] = [scanOf(1), scanOf(2)];
  const { rerender } = render(view([one, two]));
  act(() => tellSent(one));
  // Not twice, while the phone has not forgotten it yet.
  expect(leaving()).toEqual([]);
  rerender(view([two]));
  expect(leaving()).toEqual(["P-000001"]);
  expect(screen.getByText("P-000002")).toBeVisible();
  passes(300);
  expect(leaving()).toEqual([]);
  expect(screen.queryByText("All sent")).toBeNull();

  act(() => tellSent(two));
  rerender(view([]));
  expect(leaving()).toEqual(["P-000002"]);
  passes(300);
  expect(screen.getByRole("status")).toHaveTextContent("All sent");
  passes(5000);
  expect(screen.queryByText("All sent")).toBeNull();
});

it("does not say so of one that was thrown away, or of the other page", () => {
  const { rerender } = render(view([scanOf(1)]));
  rerender(view([]));
  expect(leaving()).toEqual([]);
  expect(screen.queryByText("All sent")).toBeNull();
  act(() => tellSent(scanOf(2, "putAway")));
  expect(screen.queryByText("All sent")).toBeNull();
});

it("says it at once to who wants less motion", () => {
  calm = true;
  const one = scanOf(1);
  const { rerender } = render(view([one]));
  act(() => tellSent(one));
  rerender(view([]));
  expect(leaving()).toEqual([]);
  expect(screen.getByText("All sent")).toBeVisible();
});
