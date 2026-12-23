import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Disclosure, useDisclosure } from "./Disclosure";

afterEach(cleanup);

describe("Disclosure", () => {
  it("starts closed, unmounts closed content and points its toggle at it", () => {
    render(
      <Disclosure label="More">
        <p>Inside</p>
      </Disclosure>,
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
      <Disclosure label="More" open onToggle={onToggle}>
        <p>Inside</p>
      </Disclosure>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(onToggle).toHaveBeenCalledWith(false);
    // The owner did not close it.
    expect(screen.getByText("Inside")).toBeVisible();
  });

  it.each([2, 3] as const)("makes its label a level %d heading", (level) => {
    render(
      <Disclosure label="More" level={level}>
        <p>Inside</p>
      </Disclosure>,
    );
    const heading = screen.getByRole("heading", { level, name: "More" });
    const toggle = screen.getByRole("button", { name: "More" });
    expect(heading).toContainElement(toggle);
    fireEvent.click(toggle);
    expect(screen.getByText("Inside")).toBeVisible();
    expect(heading).not.toContainElement(screen.getByText("Inside"));
  });

  it("is no heading without a level", () => {
    render(<Disclosure label="More">Inside</Disclosure>);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("keeps closed content mounted, hidden and named when asked", () => {
    render(
      <Disclosure label="More" plain keepMounted>
        <input aria-label="Draft" defaultValue="kept" />
      </Disclosure>,
    );
    const draft = screen.getByLabelText("Draft");
    expect(draft).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("group", { name: "More" })).toContainElement(draft);
    expect(draft).toBeVisible();
  });
});

function CardHeader() {
  const { open, panelId, toggle } = useDisclosure();
  return (
    <section>
      <h3>Title</h3>
      <button {...toggle} aria-label="Show Title" />
      {open ? <div id={panelId}>Body</div> : null}
    </section>
  );
}

describe("useDisclosure", () => {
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
