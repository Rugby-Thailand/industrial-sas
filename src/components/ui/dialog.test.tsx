import { useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./dialog";

it("returns keyboard focus to the opener for a programmatic dialog", async () => {
  function Example() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Review</button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>Review destination</DialogTitle>
            <DialogDescription>Check before reserving.</DialogDescription>
            <button onClick={() => setOpen(false)}>Back to edit</button>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  const user = userEvent.setup();
  render(<Example />);
  const opener = screen.getByRole("button", { name: "Review" });
  await user.click(opener);
  expect(screen.getByRole("dialog")).toBeVisible();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(opener).toHaveFocus());
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("button", { name: "Back to edit" }));
  await waitFor(() => expect(opener).toHaveFocus());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reveals a control Tab wraps to and fits the dialog above an on-screen keyboard", async () => {
  const listeners = new Map<string, () => void>();
  const viewport = {
    height: window.innerHeight,
    offsetTop: 0,
    scale: 1,
    addEventListener: (type: string, listener: () => void) =>
      listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  vi.stubGlobal("visualViewport", viewport);
  const reveal = vi.spyOn(Element.prototype, "scrollIntoView");
  const root = document.documentElement.style;
  const user = userEvent.setup();
  const view = render(
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent closeLabel="Close">
        <DialogTitle>Edit product</DialogTitle>
        <DialogDescription>Long translated form.</DialogDescription>
        <input aria-label="First" />
        <input aria-label="Last" />
      </DialogContent>
    </Dialog>,
  );
  expect(root.getPropertyValue("--visual-height")).toBe("");
  // Radix focuses the wrapped control with preventScroll.
  await user.click(screen.getByRole("textbox", { name: "Last" }));
  reveal.mockClear();
  await user.tab();
  await user.tab();
  expect(screen.getByRole("textbox", { name: "First" })).toHaveFocus();
  expect(reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });

  act(() => {
    viewport.height = window.innerHeight - 300;
    listeners.get("resize")?.();
  });
  expect(root.getPropertyValue("--visual-height")).toBe(
    `${window.innerHeight - 300}px`,
  );
  expect(root.getPropertyValue("--visual-top")).toBe("0px");
  // Pinch zoom shrinks the visual viewport too; leave zoom to the browser.
  act(() => {
    viewport.scale = 2;
    listeners.get("resize")?.();
  });
  expect(root.getPropertyValue("--visual-height")).toBe("");
  act(() => {
    viewport.scale = 1;
    listeners.get("resize")?.();
  });
  view.unmount();
  expect(root.getPropertyValue("--visual-height")).toBe("");
  expect(listeners.size).toBe(0);
});
