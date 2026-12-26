import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { NumberBox } from "./NumberBox";

function Box({ whole = true }: { readonly whole?: boolean }) {
  const [value, setValue] = useState<number | null>(3);
  return (
    <>
      <NumberBox
        label="Pallets"
        value={value}
        onChange={setValue}
        min={1}
        max={4}
        steps={whole}
        whole={whole}
      />
      <output>{String(value)}</output>
    </>
  );
}

describe("the number box", () => {
  it("steps within its limits and says when a number is outside them", () => {
    renderWithIntl(<Box />, { locale: "en" });
    const more = screen.getByRole("button", { name: "Pallets: one more" });
    fireEvent.click(more);
    expect(screen.getByRole("status")).toHaveTextContent("4");
    expect(more).toBeDisabled();
    const field = screen.getByRole("textbox", { name: "Pallets" });
    fireEvent.change(field, { target: { value: "9" } });
    expect(screen.getByRole("alert")).toHaveTextContent("1 to 4");
    expect(field).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(field, { target: { value: "" } });
    expect(screen.getByRole("status")).toHaveTextContent("null");
  });

  it("counts with the arrow keys", () => {
    renderWithIntl(<Box />, { locale: "en" });
    const field = screen.getByRole("textbox", { name: "Pallets" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(field).toHaveValue("1");
    fireEvent.keyDown(field, { key: "ArrowUp" });
    expect(field).toHaveValue("2");
  });

  it("keeps a text it cannot read, and says so when the box is left", () => {
    renderWithIntl(<Box whole={false} />, { locale: "en" });
    const field = screen.getByRole("textbox", { name: "Pallets" });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "1.2.3" } });
    // It may not be finished yet.
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(field);
    expect(field).toHaveValue("1.2.3");
    expect(screen.getByRole("alert")).toHaveTextContent("Type a number");
    expect(screen.getByRole("status")).toHaveTextContent("null");
    fireEvent.change(field, { target: { value: "1.2" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("1.2");
  });
});
