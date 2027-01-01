import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { QrCode } from "./QrCode";

it("holds the code's box while the encoder loads, then draws the named code", async () => {
  render(<QrCode value="LOC-A1" label="QR for A1" size={56} padding={4} />);

  const placeholder = screen.getByTestId("qr-code-loading");
  expect(placeholder).toHaveStyle({ width: "56px", height: "56px" });
  expect(placeholder).toHaveAccessibleName("QR for A1");

  const code = await screen.findByTitle("QR for A1");
  expect(code.closest("svg")).toHaveAttribute("height", "56");
  expect(screen.queryByTestId("qr-code-loading")).toBeNull();
  expect(screen.getByRole("img", { name: "QR for A1" })).toBe(
    code.closest("svg"),
  );
});
