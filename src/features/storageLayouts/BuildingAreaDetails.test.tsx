import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import {
  BuildingAreaDetails,
  BuildingUsageContent,
} from "./BuildingAreaDetails";
import type {
  StorageBuildingDetail,
  StorageBuildingRow,
} from "@/lib/convex/storageLayoutApi";
import { chooseOption } from "@tests/fixtures/select-control";
import { messagesFor } from "@/i18n/messages";
import type { AppLocale } from "@/i18n/routing";
import { AreaOverview } from "./AreaOverview";

const query = vi.hoisted(() => vi.fn());
vi.mock("./useStorageBuilding", () => ({
  useStorageBuilding: (
    warehouseId: string,
    buildingId: string,
    enabled: boolean,
  ) => query(enabled ? { warehouseId, buildingId } : "skip"),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));
const building: StorageBuildingRow = {
  buildingId: "b1",
  warehouseId: "w1",
  code: "B1",
  name: "Building 1",
  widthMm: 10000,
  depthMm: 8000,
  defaultFloorHeightMm: 4000,
  floorCount: 1,
  totalHeightMm: 4000,
  grossAreaSqMm: 80000000,
  usableAreaSqMm: 64000000,
  reservedAreaSqMm: 16000000,
  status: "ACTIVE",
  version: 1,
};
const detail: Extract<StorageBuildingDetail, { found: true }> = {
  found: true,
  building,
  floors: [
    {
      floorId: "f1",
      floorNumber: 1,
      grossAreaSqMm: 80000000,
      usableAreaSqMm: 64000000,
      reservedAreaSqMm: 16000000,
      version: 1,
      reservedBlocks: [],
      storageZones: [
        {
          zoneId: "z1",
          locationId: "l1",
          code: "ZONE-A",
          label: "Area A",
          mode: "SIMPLE",
          qrValue: "z",
          xMm: 0,
          yMm: 0,
          widthMm: 8000,
          depthMm: 8000,
          maxStackHeightMm: 4000,
          positions: [],
          placements: [
            {
              placementId: "p1",
              handlingUnitId: "pallet1",
              lpn: "P-001",
              productName: "Cartons",
              productSku: "BOX",
              quantity: 10,
              unit: "PCS",
              levelIndex: 1,
              xMm: 0,
              yMm: 0,
              zMm: 0,
              widthMm: 8000,
              depthMm: 8000,
              heightMm: 1000,
              status: "STORED",
              orientation: "DEFAULT",
              placedAt: 0,
              positionCode: "POS-1",
            },
            {
              placementId: "p2",
              handlingUnitId: "pallet2",
              lpn: "P-002",
              productName: "Cartons",
              levelIndex: 2,
              xMm: 0,
              yMm: 0,
              zMm: 1000,
              widthMm: 1000,
              depthMm: 1000,
              heightMm: 1000,
              status: "RESERVED",
              orientation: "DEFAULT",
              placedAt: 0,
              moveRole: "TARGET",
            },
          ],
        },
      ],
    },
  ],
};

function wrap(children: React.ReactNode, locale: AppLocale = "en") {
  return (
    <NextIntlClientProvider locale={locale} messages={messagesFor(locale)}>
      {children}
    </NextIntlClientProvider>
  );
}
describe("building space drilldown", () => {
  it("loads only after opening, supports Escape and returns focus", async () => {
    query.mockImplementation((args) =>
      args === "skip" ? undefined : { ok: true, value: detail },
    );
    const user = userEvent.setup();
    render(wrap(<BuildingAreaDetails building={building} />));
    expect(query).toHaveBeenLastCalledWith("skip");
    const trigger = screen.getByRole("button", {
      name: "View space details · Building 1",
    });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(query).toHaveBeenLastCalledWith({
      warehouseId: "w1",
      buildingId: "b1",
    });
    expect(screen.getByRole("link", { name: "P-001" })).toHaveAttribute(
      "href",
      "/finished-goods/pallets/pallet1",
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
  it.each(["th", "en"] as const)(
    "shows full-space pie, locations and status filtering in %s",
    (locale) => {
      render(wrap(<BuildingUsageContent detail={detail} />, locale));
      expect(screen.getByRole("img")).toHaveAccessibleName(
        locale === "th"
          ? "ว่าง 0 ตร.ม. · จัดเก็บแล้ว 64 ตร.ม. · จองแล้ว 0 ตร.ม. · ใช้งานไม่ได้ 16 ตร.ม."
          : "Free 0 m² · Stored 64 m² · Reserved 0 m² · Unavailable 16 m²",
      );
      const table = screen.getByRole("table");
      expect(within(table).getAllByRole("row")).toHaveLength(3);
      expect(within(table).getByText("BOX · 10 PCS")).toBeVisible();
      chooseOption(
        locale === "th" ? "สถานะ" : "Status",
        locale === "th" ? "จองแล้ว" : "Reserved",
      );
      expect(within(table).queryByText("P-001")).not.toBeInTheDocument();
      expect(within(table).getByText("P-002")).toBeVisible();
    },
  );
  it.each(["th", "en"] as const)(
    "retains full inventory identity and placement facts in mutually exclusive phone and desktop cells (%s)",
    (locale) => {
      const firstFloor = detail.floors[0]!;
      const firstZone = firstFloor.storageZones[0]!;
      const longName = "อะไหล่อุตสาหกรรม-กล่องบรรจุภัณฑ์-IDENTITY-UNCHANGED";
      const view = render(
        wrap(
          <BuildingUsageContent
            detail={{
              ...detail,
              floors: [
                {
                  ...firstFloor,
                  storageZones: [
                    {
                      ...firstZone,
                      label: longName,
                      code: "FULL-LOCATION-CODE-UNCHANGED",
                      placements: firstZone.placements.map((p, index) => ({
                        ...p,
                        productName: longName,
                        moveRole: index === 0 ? "SOURCE" : "TARGET",
                        zMm: 1250,
                      })),
                    },
                  ],
                },
              ],
            }}
          />,
          locale,
        ),
      );
      const table = screen.getByRole("table");
      expect(screen.getAllByRole("table")).toHaveLength(1);
      for (const row of within(table).getAllByRole("row").slice(1)) {
        const phone = row.querySelector('[data-inventory-placement="phone"]')!;
        const desktop = row.querySelector(
          '[data-inventory-placement="desktop"]',
        )!;
        expect(phone).toHaveClass("sm:hidden");
        expect(desktop).toHaveClass("hidden", "sm:table-cell");
        expect(phone.textContent).toBe(desktop.textContent);
        expect(phone).toHaveTextContent(
          locale === "th"
            ? "พื้นที่จัดเก็บ · ระดับฐาน 1.25 m"
            : "Floor storage · Base height 1.25 m",
        );
        expect(row).toHaveTextContent(longName);
        expect(row).toHaveTextContent("FULL-LOCATION-CODE-UNCHANGED");
      }
      expect(
        view.container.querySelectorAll(
          '[data-inventory-placement="phone"]',
        )[0],
      ).toHaveTextContent(locale === "th" ? "ต้นทางการย้าย" : "Move source");
      expect(
        view.container.querySelectorAll(
          '[data-inventory-placement="phone"]',
        )[1],
      ).toHaveTextContent(
        locale === "th" ? "ปลายทางการย้าย" : "Move destination",
      );
      expect(
        within(table).getByRole("link", { name: "P-001" }),
      ).toHaveAttribute("href", "/finished-goods/pallets/pallet1");
      expect(
        within(table).getAllByRole("link", { name: new RegExp(longName) })[0],
      ).toHaveAttribute("href", "/master-data/storage-layouts/b1/floors/1");
      expect(table).toHaveTextContent("BOX · 10 PCS");
    },
  );

  it("handles buildings without inventory", () => {
    render(wrap(<BuildingUsageContent detail={{ ...detail, floors: [] }} />));
    expect(screen.getByText("No inventory in this status")).toBeVisible();
    expect(screen.getByRole("img")).toHaveAccessibleName(
      "Free 64 m² · Stored 0 m² · Reserved 0 m² · Unavailable 16 m²",
    );
  });

  it.each([0, 1, 80_000_000])(
    "renders unavailable %s mm² without expanding tiny segments or sharing chart IDs",
    (unavailable) => {
      const row = {
        ...building,
        usableAreaSqMm: building.grossAreaSqMm - unavailable,
      };
      const view = render(
        wrap(
          <>
            <AreaOverview {...row} />
            <BuildingUsageContent
              detail={{ ...detail, building: row, floors: [] }}
            />
          </>,
        ),
      );
      const patterns = [...view.container.querySelectorAll("pattern")];
      expect(patterns).toHaveLength(4);
      expect(new Set(patterns.map((p) => p.id)).size).toBe(4);
      for (const shape of view.container.querySelectorAll(
        '[fill^="url(#"], [stroke^="url(#"]',
      )) {
        const reference = shape.getAttribute("fill")?.startsWith("url(#")
          ? shape.getAttribute("fill")!
          : shape.getAttribute("stroke")!;
        const id = reference.slice(5, -1);
        expect(
          [...shape.closest("svg")!.querySelectorAll("pattern")].some(
            (p) => p.id === id,
          ),
        ).toBe(true);
      }
      const pie = screen.getAllByRole("img")[1]!;
      const segment = pie.querySelector('[data-area-kind="unavailable"]');
      if (unavailable === 0) expect(segment).toBeNull();
      else if (unavailable === building.grossAreaSqMm)
        expect(segment?.tagName).toBe("circle");
      else {
        expect(segment?.tagName).toBe("path");
        // A 1 mm² remainder is a tiny wedge ending at twelve o'clock, not a
        // forced minimum-angle slice. Its two perimeter endpoints nearly meet.
        const values = segment!
          .getAttribute("d")!
          .match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)!
          .map(Number);
        expect(
          Math.hypot(values[2]! - values[9]!, values[3]! - values[10]!),
        ).toBeLessThan(0.001);
      }
    },
  );
});
