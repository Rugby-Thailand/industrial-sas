/** The only movement that takes longer. Nobody waits for it. */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DepartingTruck } from "./DepartingTruck";

let calm = false;
beforeEach(() => {
  calm = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("no-preference") ? !calm : calm,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const next = vi.fn();
const show = () => {
  next.mockClear();
  const { container } = render(
    <>
      <DepartingTruck
        truck={{
          pallets: 8,
          numbered: false,
          stops: [
            { customer: { colour: null }, pallets: 1, on: 0 },
            { customer: { colour: 1 }, pallets: 1, on: 1, ids: ["a"] },
          ],
        }}
      />
      <button type="button" onClick={next}>
        Next truck
      </button>
    </>,
  );
  return {
    drives: () => container.querySelector(".departing-truck") !== null,
    ticks: () => container.querySelector(".sent-tick") !== null,
    /** What the page below stands under: it is there until the end. */
    room: () => container.querySelectorAll("svg[viewBox]")[0],
    button: container.querySelector("button")!,
    pallets: () => container.querySelectorAll("[data-on]").length,
  };
};

it("ends with the next tap anywhere, which does what it does", () => {
  const { drives, ticks, room, button, pallets } = show();
  expect([drives(), ticks()]).toEqual([true, false]);
  expect(pallets()).toBe(1);
  const before = room();
  fireEvent.pointerDown(button);
  expect([drives(), ticks()]).toEqual([false, true]);
  expect(room()).toBe(before);
  fireEvent.click(button);
  expect(next).toHaveBeenCalledOnce();
});

it("ends with a key, and by itself once it is out of sight", () => {
  const first = show();
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(first.ticks()).toBe(true);
  cleanup();

  const { room, ticks } = show();
  // React listens to the second one in jsdom.
  const end = (animationName: string) =>
    act(() => {
      for (const name of ["animationend", "webkitAnimationEnd"])
        room()!.dispatchEvent(
          Object.assign(new Event(name, { bubbles: true }), { animationName }),
        );
    });
  end("shut");
  expect(ticks()).toBe(false);
  end("drive-away");
  expect(ticks()).toBe(true);
});

it("has left at once for who wants less motion", () => {
  calm = true;
  const { drives, ticks } = show();
  expect([drives(), ticks()]).toEqual([false, true]);
});
