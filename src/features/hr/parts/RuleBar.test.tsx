import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

import { RuleBar } from "./RuleBar";

const parts = () =>
  [...screen.getByRole("img").querySelectorAll("[data-part]")].map((part) =>
    part.getAttribute("data-part"),
  );

describe("the rule bar", () => {
  it("says the rule in words and draws its three parts with their times", () => {
    renderWithIntl(<RuleBar lateAfter={5} absentAfter={240} />, {
      locale: "en",
      workspace: false,
    });
    const bar = screen.getByRole("img", {
      name: "Late after 5 minutes and absent after 4 hours",
    });
    expect(parts()).toEqual(["onTime", "late", "absent"]);
    expect(bar).toHaveTextContent("on time08:00late08:05absent12:00");
  });

  it("says it in Thai", () => {
    renderWithIntl(<RuleBar lateAfter={5} absentAfter={90} />, {
      locale: "th",
      workspace: false,
    });
    expect(
      screen.getByRole("img", {
        name: "สายเมื่อเกิน 5 นาทีและขาดงานเมื่อเกิน 1 ชั่วโมง 30 นาที",
      }),
    ).toBeVisible();
  });

  it("draws no on-time part when late starts at once, and no absent part without that rule", () => {
    renderWithIntl(<RuleBar lateAfter={0} absentAfter={null} />, {
      locale: "en",
      workspace: false,
    });
    expect(
      screen.getByRole("img", { name: "Late after 0 minutes" }),
    ).toBeVisible();
    expect(parts()).toEqual(["late"]);
  });

  it("draws very late as a fourth part, between late and absent", () => {
    renderWithIntl(
      <RuleBar lateAfter={5} veryLateAfter={30} absentAfter={240} />,
      { locale: "en", workspace: false },
    );
    expect(
      screen.getByRole("img", {
        name: "Late after 5 minutes, very late after 30 minutes, and absent after 4 hours",
      }),
    ).toBeVisible();
    expect(parts()).toEqual(["onTime", "late", "veryLate", "absent"]);
  });
});
