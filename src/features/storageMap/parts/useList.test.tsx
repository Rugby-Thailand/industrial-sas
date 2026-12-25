import { screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { renderWithIntl } from "../../../../tests/fixtures/intl-render";
import { useList } from "./useList";

function Names() {
  return <output>{useList()(["Tray insert", "Corner guard"])}</output>;
}
it.each([
  ["en", "Tray insert and Corner guard"],
  // Thai writes no spaces between words, but Latin names need them.
  ["th", "Tray insert และ Corner guard"],
] as const)("puts names after each other in %s", (locale, text) => {
  renderWithIntl(<Names />, { locale });
  expect(screen.getByRole("status").textContent).toBe(text);
});
