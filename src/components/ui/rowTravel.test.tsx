import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useLayoutEffect, type MouseEvent, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rowIsShown, startRowTravel, useRowArrival } from "./rowTravel";

/** How far the page is scrolled, and where everything is on it. */
let scrolled = 0;
const TOPS: Record<string, number> = { row: 700, page: 40 };
let motion = true;
const animate = vi.fn();

beforeEach(() => {
  scrolled = 0;
  motion = true;
  animate.mockClear();
  vi.stubGlobal("matchMedia", () => ({ matches: motion }));
  Object.assign(Element.prototype, { animate });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const top =
        TOPS[this.closest("[data-at]")?.getAttribute("data-at") ?? ""];
      return new DOMRect(10, (top ?? 0) - scrolled, 90, 20);
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "animate");
});

const Row = ({ name = "Siam" }: { readonly name?: string }) => (
  <a
    ref={rowIsShown}
    data-at="row"
    href={location.href}
    onClick={(event: MouseEvent<HTMLAnchorElement>) => {
      startRowTravel(event);
      event.preventDefault();
    }}
  >
    <span data-slot="avatar" />
    <span data-row-title="">{name}</span>
  </a>
);
function Page({ title = "Siam" }: { readonly title?: string }) {
  const heading = useRowArrival(title);
  return (
    <header data-at="page">
      <span data-slot="avatar" />
      <h1 ref={heading}>{title}</h1>
    </header>
  );
}
/** As the router does it: in its own effect, after those of the page. */
function Router({ children }: { readonly children: ReactNode }) {
  useLayoutEffect(() => {
    scrolled = 0;
  });
  return children;
}
const settle = () => act(async () => {});
const moves = () =>
  animate.mock.calls.map(([[from]]) => (from as Keyframe).transform);

it("takes a name and its picture from the row to the page, once", async () => {
  const { rerender } = render(<Row />);
  fireEvent.click(screen.getByRole("link"));
  rerender(<Page />);
  await settle();
  expect(moves()).toEqual([
    "translate(0px,660px) scale(1)",
    // By the size of the letters: a heading has bigger ones than a row.
    "translate(0px,660px) scale(0.5)",
  ]);
  rerender(<Page key="again" />);
  await settle();
  expect(animate).toHaveBeenCalledTimes(2);
});

it("starts where the row was, also when the router scrolls afterwards", async () => {
  const { rerender } = render(<Row />, { wrapper: Router });
  scrolled = 400;
  fireEvent.click(screen.getByRole("link"));
  rerender(<Page />);
  await settle();
  // 300 on the screen, down from 40: not from the place it had while scrolled.
  expect(moves()[1]).toBe("translate(0px,260px) scale(0.5)");
});

it("waits for the name while the page says something else first", async () => {
  const { rerender } = render(<Row />);
  fireEvent.click(screen.getByRole("link"));
  rerender(<Page title="Customer details" />);
  await settle();
  expect(animate).not.toHaveBeenCalled();
  rerender(<Page />);
  await settle();
  expect(animate).toHaveBeenCalledTimes(2);
});

it("does not move a page that comes late, or another name", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  const { rerender } = render(<Row />);
  fireEvent.click(screen.getByRole("link"));
  now.mockReturnValue(1900);
  rerender(<Page />);
  await settle();
  expect(animate).not.toHaveBeenCalled();

  rerender(<Row name="Hana" />);
  fireEvent.click(screen.getByRole("link"));
  rerender(<Page />);
  await settle();
  expect(animate).not.toHaveBeenCalled();
});

it("goes back into its row, unless that is out of sight", async () => {
  const { rerender } = render(<Page />);
  rerender(<Row />);
  await settle();
  expect(moves()).toEqual([
    "translate(0px,-660px) scale(1)",
    "translate(0px,-660px) scale(2)",
  ]);

  rerender(<Page />);
  animate.mockClear();
  TOPS.row = 5000;
  rerender(<Row />);
  await settle();
  TOPS.row = 700;
  expect(animate).not.toHaveBeenCalled();
});

it("stays still for less motion, and for a link that opens elsewhere", async () => {
  const { rerender } = render(<Row />);
  fireEvent.click(screen.getByRole("link"), { ctrlKey: true });
  rerender(<Page />);
  await settle();
  motion = false;
  rerender(<Row />);
  fireEvent.click(screen.getByRole("link"));
  rerender(<Page />);
  await settle();
  expect(animate).not.toHaveBeenCalled();
});
