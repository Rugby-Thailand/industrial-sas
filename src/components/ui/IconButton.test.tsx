import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { IconButton } from "./IconButton";
import { ListRow, RowList } from "./ListRow";

vi.mock("@/i18n/navigation", () => ({ Link: "a" }));

describe("IconButton", () => {
  it("has no edge and no fill unless a caller asks for one", () => {
    render(
      <IconButton label="Print">
        <svg aria-hidden="true" />
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Print" });
    expect(button).toHaveAttribute("data-variant", "ghost");
    expect(button).toHaveClass("border-transparent");
    expect(button.className).not.toMatch(
      /(^|\s)(bg-surface|bg-primary)(\s|$)/u,
    );
    expect(button).toHaveAttribute("title", "Print");
  });

  it("stays bare while it is disabled", () => {
    render(
      <IconButton label="Print" disabled>
        <svg aria-hidden="true" />
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Print" });
    expect(button).toHaveClass("disabled:bg-transparent");
    expect(button).not.toHaveClass("disabled:bg-raised");
  });
});

describe("RowList", () => {
  it("draws only lines when it is flush", () => {
    render(
      <>
        <RowList aria-label="Flush" flush>
          <ListRow title="A" />
        </RowList>
        <RowList aria-label="Framed">
          <ListRow title="B" />
        </RowList>
      </>,
    );
    const flush = screen.getByRole("list", { name: "Flush" });
    expect(flush).toHaveClass("divide-y");
    expect(flush).not.toHaveClass("border");
    expect(flush).not.toHaveClass("-mx-3");
    expect(screen.getByRole("list", { name: "Framed" })).toHaveClass("border");
  });
});
