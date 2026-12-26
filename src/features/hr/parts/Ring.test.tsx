import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { Ring } from "./Ring";

const arc = (container: HTMLElement) =>
  container.querySelector("[data-share]")?.getAttribute("data-share");

it.each([
  ["en", "42 of 46 people finished"],
  ["th", "เสร็จแล้ว 42 จาก 46 คน"],
] as const)("says the picture in words (%s)", (locale, spoken) => {
  renderWithIntl(<Ring done={42} total={46} />, { locale });
  const ring = screen.getByRole("img", { name: spoken });
  expect(ring).toHaveTextContent("42");
});

it("never looks full while one person is left", () => {
  const { container, rerender } = renderWithIntl(
    <Ring done={499} total={500} />,
    { locale: "en", preserveProviders: true },
  );
  expect(arc(container)).toBe("97");
  rerender(<Ring done={500} total={500} />);
  expect(arc(container)).toBe("100");
});

it("draws only the track when nobody is finished or nobody is there", () => {
  const { container, rerender } = renderWithIntl(<Ring done={0} total={9} />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(arc(container)).toBeUndefined();
  rerender(<Ring done={0} total={0} />);
  expect(arc(container)).toBeUndefined();
  expect(
    screen.getByRole("img", { name: "0 of 0 people finished" }),
  ).toBeInTheDocument();
});

it("stays silent when the words beside it say the same", () => {
  renderWithIntl(<Ring done={9} total={9} label={null} />, { locale: "en" });
  expect(screen.queryByRole("img")).toBeNull();
});
