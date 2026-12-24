import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../../tests/fixtures/intl-render";

import { TableScroller } from "./TableScroller";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";

function sample(options: { sticky?: boolean } = {}) {
  return (
    <Table containerClassName="max-h-80">
      <TableHeader sticky={options.sticky}>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead numeric>Qty</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell wrap>คำอธิบายภาษาไทยที่ยาว</TableCell>
          <TableCell numeric>12</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

describe("Table options", () => {
  it("keeps the default cells on one line and the header in flow", () => {
    const { container } = renderWithIntl(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Value</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByText("Name")).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("Value")).toHaveClass("whitespace-nowrap");
    expect(container.querySelector("thead")).not.toHaveClass("sticky");
  });

  it("applies sticky header, numeric, wrap and container options", () => {
    const { container } = renderWithIntl(sample({ sticky: true }));
    expect(container.querySelector("thead")).toHaveClass("sticky", "top-0");
    expect(screen.getByText("Qty")).toHaveClass("text-right", "tabular-nums");
    expect(screen.getByText("12")).toHaveClass("text-right", "tabular-nums");
    const thai = screen.getByText("คำอธิบายภาษาไทยที่ยาว");
    expect(thai).toHaveClass("whitespace-normal");
    expect(thai).not.toHaveClass("whitespace-nowrap");
    expect(container.querySelector("[data-slot=table-container]")).toHaveClass(
      "max-h-80",
    );
  });

  it("applies dense desktop sizing by default without overriding explicit caller density", () => {
    renderWithIntl(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Default Head</TableHead>
            <TableHead className="h-auto py-2.5">Custom Head</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Default Cell</TableCell>
            <TableCell className="h-auto p-0">Zero Pad Cell</TableCell>
          </TableRow>
          <TableRow>
            <TableCell colSpan={2} className="h-auto px-4 py-8">
              Empty State Cell
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByText("Default Head")).toHaveClass(
      "dense:h-8",
      "dense:px-3",
      "dense:py-1",
    );
    expect(screen.getByText("Default Cell")).toHaveClass(
      "dense:h-9",
      "dense:px-3",
      "dense:py-1",
    );
    const customHead = screen.getByText("Custom Head");
    expect(customHead).toHaveClass("h-auto", "py-2.5", "dense:px-3");
    expect(customHead).not.toHaveClass("dense:h-8", "dense:py-1");
    const zeroPad = screen.getByText("Zero Pad Cell");
    expect(zeroPad).toHaveClass("h-auto", "p-0");
    expect(zeroPad).not.toHaveClass("dense:h-9", "dense:px-3", "dense:py-1");
    const emptyCell = screen.getByText("Empty State Cell");
    expect(emptyCell).toHaveClass("h-auto", "px-4", "py-8");
    expect(emptyCell).not.toHaveClass("dense:h-9", "dense:px-3", "dense:py-1");
  });
});

describe("TableScroller options", () => {
  function setScrollMetrics(
    el: HTMLElement,
    metrics: { clientWidth: number; scrollWidth: number; scrollLeft: number },
  ) {
    Object.defineProperty(el, "clientWidth", {
      configurable: true,
      value: metrics.clientWidth,
    });
    Object.defineProperty(el, "scrollWidth", {
      configurable: true,
      value: metrics.scrollWidth,
    });
    Object.defineProperty(el, "scrollLeft", {
      configurable: true,
      writable: true,
      value: metrics.scrollLeft,
    });
  }

  it("omits visible overflow chrome and scroll description when the table fits", () => {
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        cb(0);
        return 1;
      });
    try {
      renderWithIntl(
        <TableScroller label="Rows" testId="scroller">
          <Table scroll={false} />
        </TableScroller>,
        { preserveProviders: true },
      );
      const root = screen.getByTestId("scroller");
      const region = screen.getByRole("region", { name: "Rows" });
      expect(region).toHaveAttribute("tabindex", "0");
      expect(root).not.toHaveAttribute("data-overflow-left");
      expect(root).not.toHaveAttribute("data-overflow-right");
      expect(region).not.toHaveAttribute("aria-describedby");
      expect(root.querySelector(".sr-only")).toBeNull();
    } finally {
      raf.mockRestore();
    }
  });

  it("tracks horizontal overflow edges on scroll and wires the screen-reader hint", () => {
    const callbacks: FrameRequestCallback[] = [];
    const raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        callbacks.push(cb);
        return callbacks.length;
      });
    try {
      renderWithIntl(
        <TableScroller label="Rows" testId="scroller">
          <Table scroll={false} />
        </TableScroller>,
        { preserveProviders: true },
      );
      const root = screen.getByTestId("scroller");
      const region = screen.getByRole("region", { name: "Rows" });
      setScrollMetrics(region, {
        clientWidth: 320,
        scrollWidth: 640,
        scrollLeft: 0,
      });

      const flushFrames = () => {
        act(() => {
          while (callbacks.length > 0) callbacks.shift()!(0);
        });
      };

      flushFrames();
      expect(root).not.toHaveAttribute("data-overflow-left");
      expect(root).toHaveAttribute("data-overflow-right", "true");
      const hintId = region.getAttribute("aria-describedby");
      expect(hintId).toBeTruthy();
      expect(document.getElementById(hintId!)).toHaveClass("sr-only");

      // Mid-scroll: multiple scroll events coalesce into one animation frame.
      act(() => {
        region.scrollLeft = 80;
        fireEvent.scroll(region);
        region.scrollLeft = 160;
        fireEvent.scroll(region);
      });
      expect(callbacks).toHaveLength(1);
      flushFrames();
      expect(root).toHaveAttribute("data-overflow-left", "true");
      expect(root).toHaveAttribute("data-overflow-right", "true");

      // End of scroll: left edge only.
      act(() => {
        region.scrollLeft = 320;
        fireEvent.scroll(region);
      });
      flushFrames();
      expect(root).toHaveAttribute("data-overflow-left", "true");
      expect(root).not.toHaveAttribute("data-overflow-right");
    } finally {
      raf.mockRestore();
    }
  });
});
