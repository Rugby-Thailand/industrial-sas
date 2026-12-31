import { readFileSync } from "node:fs";

import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

import { Sign, type SignProps } from "./Sign";

const company = { code: "TG", name: "Top Gold", colour: 11 };

const SIGNS: readonly (readonly [SignProps, string])[] = [
  [{ kind: "customer", colour: 8, company }, "Customer, Top Gold, Magenta"],
  [{ kind: "goods", company }, "Finished goods, Top Gold"],
  [{ kind: "raw", company }, "Raw material, Top Gold"],
  [{ kind: "print" }, "Print"],
  [{ kind: "cut" }, "Die cut"],
  [{ kind: "mix" }, "Mixed paper"],
  [{ kind: "ready" }, "Ready to ship"],
  [{ kind: "cancelled" }, "Cancelled"],
];

describe("Sign", () => {
  it.each(SIGNS)("has a spoken name: %s", (props, name) => {
    for (const black of [false, true]) {
      const { unmount } = renderWithIntl(<Sign {...props} black={black} />, {
        locale: "en",
      });
      expect(screen.getByRole("img", { name })).toBeInTheDocument();
      unmount();
    }
  });

  it.each([16, 40])("writes the company code at %i px", (size) => {
    renderWithIntl(
      <Sign kind="customer" colour={8} company={company} size={size} />,
      { locale: "en" },
    );
    expect(screen.getByRole("img")).toHaveTextContent("TG");
  });

  it("is silent when words beside it say the same", () => {
    renderWithIntl(<Sign kind="cut" decorative />, { locale: "en" });
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("gives only coloured customer stickers the cut-sticker layers, never black print or other shapes", () => {
    const first = renderWithIntl(
      <Sign kind="customer" colour={14} company={company} size={14} />,
      { locale: "en" },
    );
    expect(first.container.querySelector("svg.cut-sticker")).not.toBeNull();
    // One picture and the coloured circle: a list of jobs has hundreds.
    expect(first.container.querySelectorAll("svg.cut-sticker *")).toHaveLength(
      2,
    );
    expect(first.container.querySelector(".sticker-look")).not.toBeNull();
    first.unmount();

    const printed = renderWithIntl(
      <Sign kind="customer" colour={14} company={company} size={32} black />,
      { locale: "en" },
    );
    expect(printed.container.querySelector("svg.cut-sticker")).toBeNull();
    expect(printed.container.querySelector(".sticker-look")).toBeNull();
    printed.unmount();

    const heart = renderWithIntl(
      <Sign kind="goods" company={company} size={32} />,
      { locale: "en" },
    );
    expect(heart.container.querySelector("svg.cut-sticker")).toBeNull();
  });

  it("draws the edge of a sticker in the colour of the other signs", () => {
    const { container } = renderWithIntl(
      <Sign kind="customer" colour={8} company={company} />,
      { locale: "en" },
    );
    const picture = decodeURIComponent(
      container.querySelector(".sticker-look")!.getAttribute("href")!,
    );
    const edge = /--token-sign-edge: #(\w{6});/.exec(
      readFileSync("src/app/globals.css", "utf8"),
    )![1]!;
    const parts = edge.match(/../g)!.map((part) => parseInt(part, 16));
    expect(picture).toContain(`stroke="rgb(${parts.join(" ")})"`);
  });
});
