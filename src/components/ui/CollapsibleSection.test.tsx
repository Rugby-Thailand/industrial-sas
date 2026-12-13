import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollapsibleSection, useCollapsible } from "./CollapsibleSection";

afterEach(cleanup);

describe("CollapsibleSection", () => {
  it("starts closed, unmounts closed content and points its toggle at it", () => {
    render(
      <CollapsibleSection label="More">
        <p>Inside</p>
      </CollapsibleSection>,
    );
    const toggle = screen.getByRole("button", { name: "More" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Inside")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Inside").parentElement).toHaveAttribute(
      "id",
      toggle.getAttribute("aria-controls"),
    );
  });

  it("follows a controlled open and reports each toggle", () => {
    const onToggle = vi.fn();
    render(
      <CollapsibleSection label="More" open onToggle={onToggle}>
        <p>Inside</p>
      </CollapsibleSection>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(onToggle).toHaveBeenCalledWith(false);
    // The owner did not close it.
    expect(screen.getByText("Inside")).toBeVisible();
  });
});

function CardHeader() {
  const { open, panelId, toggle } = useCollapsible();
  return (
    <section>
      <h3>Title</h3>
      <button {...toggle} aria-label="Show Title" />
      {open ? <div id={panelId}>Body</div> : null}
    </section>
  );
}

describe("useCollapsible", () => {
  it("gives a header of its own the same disclosure", () => {
    render(<CardHeader />);
    const toggle = screen.getByRole("button", { name: "Show Title" });
    expect(toggle).toHaveAttribute("type", "button");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Body")).toHaveAttribute(
      "id",
      toggle.getAttribute("aria-controls"),
    );
  });
});
