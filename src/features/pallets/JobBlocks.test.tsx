import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { JobBlocks } from "./JobBlocks";
import { PalletMini } from "./PalletMini";

vi.mock("@/i18n/navigation", () => ({ Link: "a", useRouter: vi.fn() }));

const inCss = (path: string, selector: string) =>
  readFileSync(path, "utf8").split(`\n${selector} {`)[1]!.split("\n}")[0]!;
const token = (selector: string, name: string) =>
  new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(
    // A mode writes its tokens in more than one block.
    readFileSync("src/app/globals.css", "utf8")
      .split(`\n${selector} {`)
      .slice(1)
      .map((part) => part.split("\n}")[0]!)
      .join("\n"),
  )![1]!;

/** `color-mix` of the scene's shade, which is black, into a colour. */
const shaded = (hex: string, percent: number) =>
  `#${[1, 3, 5]
    .map((at) =>
      Math.round(parseInt(hex.slice(at, at + 2), 16) * (1 - percent / 100))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

describe("JobBlocks", () => {
  afterEach(() => vi.restoreAllMocks());

  it("draws each pallet as one element, as a list has thousands", () => {
    const view = renderWithIntl(
      <JobBlocks counts={{ left: 0, here: 4, make: 3 }} />,
      { locale: "en" },
    );
    expect(view.getByRole("img").querySelectorAll("*")).toHaveLength(7);
  });

  it.each([
    [":root", ".tiny-pallet", 1],
    [":root", ".tiny-pallet-make", 0],
    [".dark", ".dark .tiny-pallet", 1],
    [".dark", ".dark .tiny-pallet-make", 0],
  ])("looks in %s as `PalletMini` does: %s", (mode, selector, part) => {
    const drawn = decodeURIComponent(
      /url\("(.+)"\)/.exec(inCss("src/app/feedback.css", selector))![1]!,
    );
    const { container } = render(<PalletMini size="tiny" part={part} />);
    const svg = container.querySelector("svg")!;
    expect(drawn).toContain(`viewBox='${svg.getAttribute("viewBox")}'`);
    expect(token(":root", "scene-shade")).toBe("#000000");
    const faces = [...svg.querySelectorAll("polygon")].map((face) => {
      const [, percent, paint] = /\) (\d+)%, var\(--([a-z-]+)\)\)$/.exec(
        face.getAttribute("fill")!,
      )!;
      const fill = shaded(token(mode, paint!), Number(percent));
      return `fill='${fill}' d='M${face.getAttribute("points")}z'`;
    });
    expect(
      [...drawn.matchAll(/fill='[^']+' d='[^']+'/g)].map(([text]) => text),
    ).toEqual(faces);
    expect(drawn).toContain(`stroke='${token(mode, "plan-background")}'`);
    if (!part) expect(drawn).toContain(`stroke='${token(mode, "plan-muted")}'`);
  });

  it("lets a pallet finish its drop when the row renders again", () => {
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    Element.prototype.animate = animate as unknown as Element["animate"];
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({ matches: query.includes("no-preference") }) as MediaQueryList,
    );
    const at = (here: number) => (
      <JobBlocks counts={{ left: 0, here, make: 3 - here }} />
    );
    const view = renderWithIntl(at(1), {
      locale: "en",
      preserveProviders: true,
    });
    view.rerender(at(2));
    expect(animate).toHaveBeenCalledOnce();
    view.rerender(at(2));
    expect(animate).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  });
});
