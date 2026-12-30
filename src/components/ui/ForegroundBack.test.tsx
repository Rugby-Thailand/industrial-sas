import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useState, type ComponentProps } from "react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { PageHeader } from "./PageHeader";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./sheet";

const router = vi.hoisted(() => ({
  back: () => window.history.back(),
  replace: vi.fn(),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => router,
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
let stop: () => void;
beforeEach(() => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/hr/profile");
  stop = trackAppHistory();
  window.history.pushState(
    {},
    "",
    "/en/finished-goods/scan?other=keep#question",
  );
});
afterEach(() => stop());
it("browser Back dismisses PageHeader help before leaving the current page", async () => {
  renderWithIntl(
    <PageHeader title="Job tickets" helpText="Where is the stock?" />,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "About this page" }));
  expect(screen.getByRole("dialog")).toBeVisible();
  act(() => window.history.back());
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe("/en/finished-goods/scan?other=keep#question");
});
it("browser Back dismisses the controlled Sheet before leaving its caller", async () => {
  function Caller() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Details</button>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent>
            <SheetTitle>Location details</SheetTitle>
          </SheetContent>
        </Sheet>
      </>
    );
  }
  renderWithIntl(<Caller />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  act(() => window.history.back());
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(window.location.pathname).toBe("/en/finished-goods/scan");
});

it("returns a short or cancelled pull and consumes exactly one Back entry on a long pull", async () => {
  renderWithIntl(
    <Sheet defaultOpen>
      <SheetContent side="bottom" aria-describedby={undefined}>
        <SheetTitle>List</SheetTitle>
      </SheetContent>
    </Sheet>,
    { locale: "en" },
  );
  const sheet = screen.getByRole("dialog");
  const grip = sheet.querySelector<HTMLElement>('[data-slot="sheet-grip"]')!;
  grip.setPointerCapture = vi.fn();
  const pull = (distance: number, cancel = false) => {
    for (const [type, y] of [
      ["pointerdown", 0],
      ["pointermove", distance],
      [cancel ? "pointercancel" : "pointerup", distance],
    ] as const) {
      fireEvent(
        grip,
        Object.assign(
          new MouseEvent(type, { bubbles: true, button: 0, clientY: y }),
          { pointerId: 1, isPrimary: true },
        ),
      );
      if (type === "pointermove")
        expect(sheet.style.getPropertyValue("--sheet-pull")).toBe(
          distance + "px",
        );
    }
  };
  pull(10);
  expect(sheet).toBeVisible();
  expect(sheet.style.getPropertyValue("--sheet-pull")).toBe("");
  pull(130, true);
  expect(sheet).not.toHaveAttribute("data-pulling");
  expect(sheet.style.getPropertyValue("--sheet-pull")).toBe("");
  pull(130);
  // It leaves from there, and does not jump back up first.
  expect(sheet.style.getPropertyValue("--sheet-pull")).toBe("130px");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(location.hash).toBe("#question"));
  act(() => window.history.back());
  await waitFor(() => expect(location.pathname).toBe("/en/hr/profile"));
});

it("keeps a sheet with a pending write open on a long pull", async () => {
  renderWithIntl(
    <Sheet defaultOpen backPending>
      <SheetContent side="bottom" aria-describedby={undefined}>
        <SheetTitle>Saving</SheetTitle>
      </SheetContent>
    </Sheet>,
    { locale: "en" },
  );
  const sheet = screen.getByRole("dialog");
  const grip = sheet.querySelector<HTMLElement>('[data-slot="sheet-grip"]')!;
  grip.setPointerCapture = vi.fn();
  for (const [type, clientY] of [
    ["pointerdown", 0],
    ["pointermove", 150],
    ["pointerup", 150],
  ] as const)
    fireEvent(
      grip,
      Object.assign(
        new MouseEvent(type, { bubbles: true, button: 0, clientY }),
        { pointerId: 1, isPrimary: true },
      ),
    );
  expect(sheet).toBeVisible();
  expect(sheet).not.toHaveAttribute("data-pulling");
  await waitFor(() =>
    expect(sheet.style.getPropertyValue("--sheet-pull")).toBe(""),
  );
  expect(sheet).toBeVisible();
});

it("closes on a flick of its head, and leaves what can be tapped alone", async () => {
  renderWithIntl(
    <Sheet defaultOpen>
      <SheetContent side="bottom" aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>List</SheetTitle>
          <button type="button">Sort</button>
        </SheetHeader>
      </SheetContent>
    </Sheet>,
    { locale: "en" },
  );
  const sheet = screen.getByRole("dialog");
  const flick = (target: Element, restMs = 0) => {
    for (const [type, clientY, timeStamp] of [
      ["pointerdown", 0, 1000],
      ["pointermove", 10, 1010],
      ["pointermove", 30, 1020],
      ["pointerup", 30, 1022 + restMs],
    ] as const) {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientY });
      Object.defineProperty(event, "timeStamp", { value: timeStamp });
      fireEvent(
        target,
        Object.assign(event, { pointerId: 1, isPrimary: true }),
      );
    }
  };
  flick(screen.getByRole("button", { name: "Sort" }));
  expect(sheet.style.getPropertyValue("--sheet-pull")).toBe("");
  // Held still before it was let go.
  flick(screen.getByText("List"), 500);
  expect(sheet).not.toHaveAttribute("data-pulled");
  flick(screen.getByText("List"));
  expect(sheet).toHaveAttribute("data-pulled");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
