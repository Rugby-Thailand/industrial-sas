import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { startRowTravel, useRowArrival } from "./rowTravel";

function Destination() {
  const heading = useRowArrival("Siam");
  return (
    <header>
      <span data-slot="avatar" />
      <h1 ref={heading}>Siam</h1>
    </header>
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { motion: true, modified: false, expected: 2 },
  { motion: false, modified: false, expected: 0 },
  { motion: true, modified: true, expected: 0 },
])(
  "travels once for a matching row and picture with motion $motion and modified $modified",
  ({ motion, modified, expected }) => {
    vi.stubGlobal("matchMedia", () => ({ matches: motion }));
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 12, 90, 20),
    );
    const animate = vi.fn();
    const previous = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "animate",
    );
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: animate,
    });
    try {
      const { rerender } = render(
        <a
          href={location.href}
          onClick={(e) => {
            startRowTravel(e);
            e.preventDefault();
          }}
        >
          <span data-slot="avatar" />
          <span data-row-title="">Siam</span>
        </a>,
      );
      fireEvent.click(screen.getByRole("link"), { ctrlKey: modified });
      rerender(<Destination />);
      expect(animate).toHaveBeenCalledTimes(expected);
      rerender(<Destination key="revisit" />);
      expect(animate).toHaveBeenCalledTimes(expected);
    } finally {
      if (previous)
        Object.defineProperty(Element.prototype, "animate", previous);
      else Reflect.deleteProperty(Element.prototype, "animate");
    }
  },
);
