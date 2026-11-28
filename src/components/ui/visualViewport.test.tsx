import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useState, type ComponentProps } from "react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { trackAppHistory } from "@/lib/browser/appHistory";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./sheet";
import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
  useSidebar,
} from "./sidebar";

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ back: () => window.history.back(), replace: vi.fn() }),
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

const root = document.documentElement;
let listeners: Map<string, () => void>;
let viewport: { height: number; offsetTop: number; scale: number };
let frames: Map<number, FrameRequestCallback>;
let nextFrame = 0;
let stopHistory: () => void;

beforeEach(() => {
  listeners = new Map();
  viewport = { height: window.innerHeight, offsetTop: 0, scale: 1 };
  frames = new Map();
  vi.stubGlobal("visualViewport", {
    get height() {
      return viewport.height;
    },
    get offsetTop() {
      return viewport.offsetTop;
    },
    get scale() {
      return viewport.scale;
    },
    addEventListener: (type: string, listener: () => void) =>
      listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/products");
  stopHistory = trackAppHistory();
  window.history.pushState({}, "", "/en/products/edit?tab=a#notes");
});
afterEach(() => {
  stopHistory();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const resize = (next: Partial<typeof viewport>) =>
  act(() => {
    Object.assign(viewport, next);
    listeners.get("resize")?.();
  });
const runFrames = () =>
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    for (const frame of pending) frame(0);
  });
const subscribed = () => listeners.has("resize");

function Caller() {
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  return (
    <>
      <button onClick={() => setSheet(true)}>Filters</button>
      <button onClick={() => setDialog(true)}>Edit</button>
      {/* Both wrappers stay mounted while closed, as callers usually keep them. */}
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent closeLabel="Close filters">
          <SheetTitle>Filters</SheetTitle>
          <SheetDescription>Narrow the list.</SheetDescription>
          <input aria-label="Search" />
          <button onClick={() => setDialog(true)}>Confirm reset</button>
        </SheetContent>
      </Sheet>
      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent closeLabel="Close editor">
          <DialogTitle>Edit product</DialogTitle>
          <DialogDescription>Long translated form.</DialogDescription>
          <input aria-label="Name" />
        </DialogContent>
      </Dialog>
    </>
  );
}

it("subscribes only while foreground content is present and stops on Close with the wrapper mounted", async () => {
  renderWithIntl(<Caller />, { locale: "en" });
  expect(subscribed()).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(subscribed()).toBe(true);
  resize({ height: window.innerHeight - 300 });
  expect(root.style.getPropertyValue("--visual-height")).toBe(
    `${window.innerHeight - 300}px`,
  );
  expect(root.style.getPropertyValue("--visual-bottom")).toBe("300px");
  expect(root).toHaveAttribute("data-visual-keyboard");

  fireEvent.click(screen.getByRole("button", { name: "Close editor" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(subscribed()).toBe(false);
  expect(root.style.getPropertyValue("--visual-height")).toBe("");
  expect(root).not.toHaveAttribute("data-visual-keyboard");
});

it("unsubscribes when native Back dismisses a Sheet whose wrapper stays mounted", async () => {
  renderWithIntl(<Caller />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  expect(subscribed()).toBe(true);
  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(window.location.pathname).toBe("/en/products/edit");
  expect(subscribed()).toBe(false);
});

it("keeps one subscription across nested surfaces until the last one closes", async () => {
  renderWithIntl(<Caller />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm reset" }));
  expect(screen.getByRole("dialog", { name: "Edit product" })).toBeVisible();
  resize({ height: window.innerHeight - 280 });

  act(() => window.history.back());
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Edit product" })).toBeNull(),
  );
  expect(screen.getByRole("dialog", { name: "Filters" })).toBeVisible();
  expect(subscribed()).toBe(true);
  expect(root.style.getPropertyValue("--visual-height")).toBe(
    `${window.innerHeight - 280}px`,
  );

  fireEvent.click(screen.getByRole("button", { name: "Close filters" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(subscribed()).toBe(false);
  expect(root.style.getPropertyValue("--visual-height")).toBe("");
});

it("leaves pinch zoom to the browser and drops a reveal scheduled before zooming", () => {
  const reveal = vi.spyOn(Element.prototype, "scrollIntoView");
  renderWithIntl(<Caller />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const name = screen.getByRole("textbox", { name: "Name" });
  act(() => name.focus());
  reveal.mockClear();

  // Keyboard opens: the scheduled frame reveals the focused field.
  resize({ height: window.innerHeight - 300 });
  runFrames();
  expect(reveal).toHaveBeenCalledTimes(1);

  // A resize schedules a reveal, then the user pinch-zooms before it runs.
  reveal.mockClear();
  resize({ height: window.innerHeight - 320 });
  viewport.scale = 2;
  runFrames();
  expect(reveal).not.toHaveBeenCalled();

  // Zoomed: nothing is published and nothing scrolls, including on reset.
  resize({ scale: 2, height: window.innerHeight / 2 });
  expect(root.style.getPropertyValue("--visual-height")).toBe("");
  expect(root).not.toHaveAttribute("data-visual-keyboard");
  runFrames();
  resize({ scale: 1, height: window.innerHeight });
  runFrames();
  expect(reveal).not.toHaveBeenCalled();
  expect(root.style.getPropertyValue("--visual-height")).toBe("");
});

function MobileNavigation() {
  const { setOpenMobile } = useSidebar();
  return (
    <>
      <button onClick={() => setOpenMobile(true)}>Menu</button>
      <Sidebar mobileTitle="Navigation" mobileCloseLabel="Close navigation">
        <SidebarContent>
          <input aria-label="Search menu" />
        </SidebarContent>
      </Sidebar>
    </>
  );
}

it("reveals focus in the mobile sidebar even though it overrides the content data-slot", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const reveal = vi.spyOn(Element.prototype, "scrollIntoView");
  renderWithIntl(
    <SidebarProvider>
      <MobileNavigation />
    </SidebarProvider>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Menu" }));
  const surface = screen.getByRole("dialog", { name: "Navigation" });
  // The caller's override stays; the foreground marker cannot be replaced.
  expect(surface).toHaveAttribute("data-slot", "sidebar");
  expect(surface).toHaveAttribute("data-foreground-content");
  expect(subscribed()).toBe(true);

  const search = screen.getByRole("textbox", { name: "Search menu" });
  // Radix may have auto-focused it on open; focus it afresh.
  act(() => search.blur());
  reveal.mockClear();
  act(() => search.focus());
  expect(reveal).toHaveBeenCalledTimes(1);
  expect(reveal.mock.contexts[0]).toBe(search);

  // The keyboard resize path finds the sidebar from the focused control.
  reveal.mockClear();
  resize({ height: window.innerHeight - 300 });
  runFrames();
  expect(reveal).toHaveBeenCalledTimes(1);
  expect(reveal.mock.contexts[0]).toBe(search);
  expect(root.style.getPropertyValue("--visual-height")).toBe(
    `${window.innerHeight - 300}px`,
  );

  act(() => window.history.back());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(window.location.pathname).toBe("/en/products/edit");
  expect(subscribed()).toBe(false);
  expect(root.style.getPropertyValue("--visual-height")).toBe("");
});

it("reveals again when the surface's own transition settles, only while the keyboard covers", () => {
  const reveal = vi.spyOn(Element.prototype, "scrollIntoView");
  renderWithIntl(<Caller />, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const surface = screen.getByRole("dialog", { name: "Edit product" });
  const name = screen.getByRole("textbox", { name: "Name" });
  act(() => name.focus());
  // No keyboard: a settling surface leaves scrolling to the browser.
  // (jsdom has no AnimationEvent, so React's animationend wiring is covered
  // in the browser; transitionend shares the same handler.)
  reveal.mockClear();
  fireEvent.transitionEnd(surface);
  expect(reveal).not.toHaveBeenCalled();

  resize({ height: window.innerHeight - 300 });
  reveal.mockClear();
  // A child's animation is not the surface settling.
  fireEvent.transitionEnd(name);
  expect(reveal).not.toHaveBeenCalled();
  fireEvent.transitionEnd(surface);
  expect(reveal).toHaveBeenCalledTimes(1);
  expect(reveal.mock.contexts[0]).toBe(name);

  // Pinch zoom clears the keyboard state, so a later end does not scroll.
  resize({ scale: 2 });
  reveal.mockClear();
  fireEvent.transitionEnd(surface);
  expect(reveal).not.toHaveBeenCalled();
});
