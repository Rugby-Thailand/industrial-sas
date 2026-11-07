import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { FloorMap } from "./FloorMap";
import { floorMapDemo } from "./storageFloorDemoData";

vi.mock("@/hooks/useCanManage", () => ({ useCanManage: () => false }));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, "", "/planner?floor=1#retained");
});

it.each(["en", "th"] as const)(
  "names full persisted codes for human, equal and empty names across full and suffix %s map labels without changing keyboard selection",
  (locale) => {
    const demo = floorMapDemo(false, locale === "th");
    const prefix = locale === "th" ? "เลือกจุดจัดเก็บ " : "Select location ";
    const human = locale === "th" ? "ช่องวัสดุ" : "Material bay";
    const otherHuman = locale === "th" ? "ช่องด้านล่าง" : "Lower bay";
    const codes = [
      "ANNEX-F01-Z11",
      "OTHER-F01-Z11",
      "ANNEX-F01-Z12",
      "ANNEX-F01-Z13",
    ];
    const labels = [human, codes[1]!, otherHuman, "   "];
    const zones = codes.map((code, index) => ({
      ...demo.zones[0]!,
      zoneId: code,
      locationId: code,
      code,
      label: labels[index]!,
      xMm: index % 2 ? 5000 : 0,
      yMm: index < 2 ? 0 : 5000,
      widthMm: 4000,
      depthMm: 4000,
      positions: [],
      placements: [],
    }));
    renderWithIntl(
      <FloorMap
        {...demo}
        widthMm={10000}
        depthMm={10000}
        baseWidthMm={10000}
        baseDepthMm={10000}
        blocks={[]}
        zones={zones}
      />,
      { locale, workspace: false },
    );
    const controls = [
      screen.getByRole("button", {
        name: `${prefix}${codes[0]} · ${human}`,
      }),
      screen.getByRole("button", { name: `${prefix}${codes[1]}` }),
      screen.getByRole("button", {
        name: `${prefix}${codes[2]} · ${otherHuman}`,
      }),
      screen.getByRole("button", { name: `${prefix}${codes[3]}` }),
    ];
    // Duplicate suffixes retain complete visible codes; the unique suffix stays short.
    expect(
      within(controls[0]!).getByText(codes[0]!, {
        selector: "text",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      within(controls[1]!).getByText(codes[1]!, {
        selector: "text",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      within(controls[2]!).getByText("F01-Z12", {
        selector: "text",
        exact: true,
      }),
    ).toBeVisible();
    expect(controls[0]!.querySelector("title")).toHaveTextContent(
      `${human} · ${codes[0]}`,
    );
    expect(controls[0]).toHaveAccessibleDescription(
      new RegExp(`^${codes[0]} · `),
    );
    expect(
      screen.queryByRole("button", { name: `${prefix}${human}` }),
    ).toBeNull();
    expect(controls[0]).toHaveAttribute("tabindex", "0");
    expect(controls[1]).toHaveAttribute("tabindex", "-1");
    fireEvent.keyDown(controls[0]!, { key: "Enter" });
    expect(controls[0]).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(controls[0]!, { key: "ArrowRight" });
    expect(controls[1]).toHaveAttribute("aria-pressed", "true");
    expect(controls[1]).toHaveFocus();
    controls[2]!.focus();
    fireEvent.keyDown(controls[2]!, { key: " " });
    expect(controls[2]).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(controls[3]!);
    expect(controls[3]).toHaveAttribute("aria-pressed", "true");
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "no such location" } });
    const outside =
      locale === "th"
        ? "ไม่ตรงกับคำค้นหาหรือตัวกรองปัจจุบัน"
        : "Outside the current search or filters";
    for (const control of controls) {
      expect(control).not.toHaveAttribute("opacity");
      expect(control).toHaveAccessibleDescription(new RegExp(outside));
      expect(control.querySelector("desc")).toHaveTextContent(
        control.getAttribute("data-map-zone-id")!,
      );
    }
    controls[0]!.focus();
    fireEvent.keyDown(controls[0]!, { key: "Enter" });
    expect(controls[0]).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(controls[0]!, { key: "ArrowRight" });
    expect(controls[1]).toHaveFocus();
    expect(controls[1]).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(controls[2]!, { key: " " });
    expect(controls[2]).toHaveAttribute("aria-pressed", "true");
    expect(search).toHaveValue("no such location");
    fireEvent.change(search, { target: { value: "" } });
    for (const control of controls)
      expect(control).not.toHaveAccessibleDescription(new RegExp(outside));
    expect(window.location.search + window.location.hash).toBe(
      "?floor=1#retained",
    );
  },
);
