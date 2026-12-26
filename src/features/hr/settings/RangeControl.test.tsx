import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { RangeControl } from "./RangeControl";

const format = (value: number | null) =>
  value === null ? "Off" : `${value} min`;

it("keeps a saved value that is between two steps, in its place", () => {
  const change = vi.fn();
  render(
    <RangeControl<number | null>
      label="Late after"
      steps={[null, 5, 10]}
      value={7}
      format={format}
      onChange={change}
    />,
  );
  const slider = screen.getByRole("slider", { name: "Late after" });
  expect(slider).toHaveValue("2");
  expect(slider).toHaveAttribute("aria-valuetext", "7 min");
  fireEvent.change(slider, { target: { value: "3" } });
  expect(change).toHaveBeenLastCalledWith(10);
  fireEvent.change(slider, { target: { value: "0" } });
  expect(change).toHaveBeenLastCalledWith(null);
});
