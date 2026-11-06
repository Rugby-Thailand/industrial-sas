import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import { messagesFor } from "@/i18n/messages";
import { AreaOverview } from "./AreaOverview";

describe("AreaOverview", () => {
  it.each([
    [0, 0, "0%", "Free 0 m²"],
    [100, 100, "100%", "Free 100 m²"],
    [100, 99, "99%", "Free 99 m²"],
    [100, 1, "1%", "Free 1 m²"],
    [100, 0, "0%", "Free 0 m²"],
    [200, 150, "75%", "Free 150 m²"],
    // Regression: the former display clamp misstated these as 99.9% / 0.1%.
    [100, 99.99, "99.99%", "Free 99.99 m²"],
    [100, 0.01, "0.01%", "Free 0.01 m²"],
  ])(
    "describes gross %s and usable %s without relying on colour",
    (gross, usable, percent, summary) => {
      render(
        <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
          <AreaOverview
            grossAreaSqMm={gross * 1_000_000}
            usableAreaSqMm={usable * 1_000_000}
          />
        </NextIntlClientProvider>,
      );
      expect(screen.getByText(summary)).toBeVisible();
      expect(screen.getByText(`: ${percent}`)).toBeInTheDocument();
    },
  );
  it("provides Thai floor-footprint labels", () => {
    render(
      <NextIntlClientProvider locale="th" messages={messagesFor("th")}>
        <AreaOverview grossAreaSqMm={100_000_000} usableAreaSqMm={99_000_000} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("พื้นที่ว่างคงเหลือ")).toBeVisible();
    expect(screen.getByText("ว่าง 99 ตร.ม.")).toBeVisible();
  });

  it.each([
    [300, "0.01%"],
    [300 - Number.EPSILON * 300, "0.01%"],
    [301, "0.01%"],
    [2_999_700, "99.99%"],
    [2_999_700 + Number.EPSILON * 2_999_700, "99.99%"],
    [2_999_699, "99.99%"],
    [1_234_567, "41.15%"],
  ])(
    "formats %s mm² of 3000000 without classifying exact bounds as open ranges",
    (usable, percent) => {
      render(
        <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
          <AreaOverview grossAreaSqMm={3_000_000} usableAreaSqMm={usable} />
        </NextIntlClientProvider>,
      );
      expect(screen.getByText(percent)).toBeVisible();
      expect(screen.getByText(`: ${percent}`)).toBeInTheDocument();
    },
  );

  it.each(["en", "th"] as const)(
    "speaks tiny percentage bounds in %s without changing ring proportions",
    (locale) => {
      const view = render(
        <NextIntlClientProvider locale={locale} messages={messagesFor(locale)}>
          <AreaOverview grossAreaSqMm={3_000_000} usableAreaSqMm={299} />
          <AreaOverview grossAreaSqMm={3_000_000} usableAreaSqMm={2_999_701} />
        </NextIntlClientProvider>,
      );
      expect(screen.getByText("<0.01%")).toBeVisible();
      expect(
        screen.getByText(
          locale === "th" ? ": น้อยกว่า 0.01%" : ": less than 0.01%",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          locale === "th" ? ": มากกว่า 99.99%" : ": greater than 99.99%",
        ),
      ).toBeInTheDocument();
      const arcs = view.container.querySelectorAll(
        '[data-area-kind="unavailable"]',
      );
      expect(
        Number(arcs[1]!.getAttribute("stroke-dasharray")!.split(" ")[0]),
      ).toBeCloseTo((299 / 3_000_000) * 100, 10);
    },
  );

  it.each([
    [0, 100],
    [1, 99],
    [100, 0],
  ])(
    "keeps a %s percent unavailable ring exact with an independent legend pattern",
    (unavailable, usable) => {
      const view = render(
        <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
          <AreaOverview
            grossAreaSqMm={100_000_000}
            usableAreaSqMm={usable * 1_000_000}
          />
        </NextIntlClientProvider>,
      );
      expect(
        view.container.querySelector('[data-area-kind="unavailable"]'),
      ).toHaveAttribute("stroke-dasharray", `${unavailable} 100`);
      const patterns = [...view.container.querySelectorAll("pattern")];
      expect(patterns).toHaveLength(2);
      expect(new Set(patterns.map((p) => p.id)).size).toBe(2);
      expect(screen.getByText("Unavailable")).toBeVisible();
    },
  );
});

it("shows zero remaining on a full building and omits the detailed subtitle", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <AreaOverview
        grossAreaSqMm={80_000_000}
        usableAreaSqMm={64_000_000}
        storedFootprintAreaSqMm={60_000_000}
        heldFootprintAreaSqMm={4_000_000}
      />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("Free 0 m²")).toBeVisible();
  expect(screen.getByText(": 0%")).toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAccessibleName(
    "Free 0 m² · Stored 60 m² · Reserved 4 m² · Unavailable 16 m²",
  );
});

it("does not claim free area when a location-only unit occupies the building", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
      <AreaOverview
        grossAreaSqMm={100_000_000}
        usableAreaSqMm={100_000_000}
        measuredAreaPartial
        unmeasuredPalletCount={2}
      />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("Remaining floor space unknown")).toBeVisible();
  expect(screen.queryByText("Free 100 m²")).not.toBeInTheDocument();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});
