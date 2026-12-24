import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { NumberBox, readNumber } from "./NumberBox";

describe("reading a typed number", () => {
  it.each([
    ["1,200", 1200],
    ["๑๒", 12],
    [" 7 ", 7],
    ["2.6", 3],
    ["", null],
    ["-4", null],
    ["12a", null],
  ])("%s as a whole number", (text, value) =>
    expect(readNumber(text, true)).toBe(value),
  );
  it("takes a decimal comma for sizes", () => {
    expect(readNumber("1,2", false)).toBe(1.2);
    expect(readNumber("1,250.5", false)).toBe(1250.5);
  });
});

function Box() {
  const [value, setValue] = useState<number | null>(3);
  return (
    <>
      <NumberBox
        label="Pallets"
        value={value}
        onChange={setValue}
        min={1}
        max={4}
        steps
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
});
