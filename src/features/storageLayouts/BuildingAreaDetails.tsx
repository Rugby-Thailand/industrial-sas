"use client";

import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useStorageBuilding } from "./useStorageBuilding";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Notice } from "@/components/ui/Notice";
import { Button } from "@/components/ui/button";
import { palletPath } from "@/lib/navigation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SelectControl } from "@/components/ui/SelectControl";
import { sceneColors } from "@/components/storageScene/sceneColors";
import {
  type StorageBuildingRow,
  type StorageBuildingDetail,
} from "@/lib/convex/storageLayoutApi";
import { storageFootprintUsage } from "../../../convex/model/storageLayout/areaUsage";
import { AreaOverview } from "./AreaOverview";
import {
  UnavailableAreaPattern,
  UnavailableAreaSwatch,
} from "./UnavailableAreaPattern";
import { PlacementStatusBadge } from "@/features/storageKit/PlacementStatusBadge";
import { placementStatusKey } from "@/lib/storageLayouts/storageKit";

export function BuildingAreaDetails({
  building,
}: {
  readonly building: StorageBuildingRow;
}) {
  const [open, setOpen] = useState(false);
  const locale = useLocale();
  const th = locale === "th";
  const result = useStorageBuilding(
    building.warehouseId,
    building.buildingId,
    open,
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="touch"
          type="button"
          className="relative z-10 h-auto w-full min-w-0 flex-col items-stretch justify-start gap-1 rounded-lg px-0 py-1 text-left whitespace-normal outline-none hover:bg-surface focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label={`${th ? "ดูรายละเอียดพื้นที่" : "View space details"} · ${building.name}`}
        >
          <AreaOverview {...building} />
          <span className="inline-flex items-center gap-1 text-xs font-medium text-link">
            {th ? "รายละเอียดพื้นที่" : "Space details"}
            <ChevronRight aria-hidden="true" className="size-4" />
          </span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-4xl" closeLabel={th ? "ปิด" : "Close"}>
        <DialogHeader>
          <DialogTitle>
            {th ? "รายละเอียดพื้นที่" : "Space breakdown"} · {building.name}
          </DialogTitle>
          <DialogDescription>
            {th
              ? "สัดส่วนพื้นที่และสินค้าที่จัดเก็บ แยกตามชั้นและจุดจัดเก็บ"
              : "Floor space and inventory by floor and storage area"}
          </DialogDescription>
        </DialogHeader>
        {result === undefined ? (
          <Notice tone="neutral" title={th ? "กำลังโหลด…" : "Loading…"} />
        ) : !result.ok ? (
          <Notice
            tone="danger"
            role="alert"
            title={
              th
                ? "โหลดรายละเอียดไม่สำเร็จ กรุณาลองใหม่"
                : "Unable to load details. Please try again."
            }
          />
        ) : !result.value.found ? (
          <Notice
            tone="warning"
            title={th ? "ไม่พบอาคาร" : "Building not found"}
          />
        ) : (
          <BuildingUsageContent detail={result.value} />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function BuildingUsageContent({
  detail,
}: {
  readonly detail: Extract<StorageBuildingDetail, { found: true }>;
}) {
  const locale = useLocale();
  const unavailablePatternId = useId();
  const th = locale === "th";
  const [filter, setFilter] = useState("ALL");
  const storageText = useTranslations("StorageLayouts");
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const area = (n: number) =>
    `${format.format(n / 1_000_000)} ${th ? "ตร.ม." : "m²"}`;
  const { building, floors } = detail;
  const usage = storageFootprintUsage(floors.flatMap((f) => f.storageZones));
  const gross = Math.max(0, building.grossAreaSqMm);
  const usable = Math.max(0, Math.min(gross, building.usableAreaSqMm));
  const stored = Math.min(usable, usage.storedFootprintAreaSqMm);
  const reserved = Math.min(usable - stored, usage.heldFootprintAreaSqMm);
  const locationOnly = floors.flatMap((floor) =>
    floor.storageZones.flatMap((zone) =>
      (zone.locationOnlyPlacements ?? []).map((placement) => ({
        floor,
        zone,
        placement,
      })),
    ),
  );
  const partial =
    locationOnly.length > 0 ||
    floors.some((floor) =>
      floor.storageZones.some((zone) => zone.measuredAreaPartial),
    );
  const segments = [
    {
      label: partial
        ? th
          ? "พื้นที่ส่วนที่ยังไม่ทราบการใช้"
          : "Unmeasured remainder"
        : th
          ? "ว่าง"
          : "Free",
      value: usable - stored - reserved,
      color: sceneColors.free,
    },
    {
      label: th ? "จัดเก็บแล้ว" : "Stored",
      value: stored,
      color: sceneColors.stored,
    },
    {
      label: th ? "จองแล้ว" : "Reserved",
      value: reserved,
      color: sceneColors.reserved,
    },
    {
      label: th ? "ใช้งานไม่ได้" : "Unavailable",
      value: gross - usable,
      color: sceneColors.unavailable,
      unavailable: true,
    },
  ];
  const description = segments
    .map((s) => `${s.label} ${area(s.value)}`)
    .join(" · ");
  let angle = -Math.PI / 2;
  const rows = floors.flatMap((floor) =>
    floor.storageZones.flatMap((zone) =>
      zone.placements.map((placement) => ({ floor, zone, placement })),
    ),
  );
  const visible = rows.filter(
    (row) => filter === "ALL" || (row.placement.status ?? "STORED") === filter,
  );
  return (
    <div className="min-w-0 space-y-5">
      {partial && (
        <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <p>
            {th
              ? "พื้นที่ว่างคงเหลือไม่ทราบแน่ชัด มีสินค้าที่บันทึกเฉพาะจุดจัดเก็บ"
              : "Remaining floor space is unknown. Some units have a location without measured coordinates."}
          </p>
          <ul>
            {locationOnly.map(({ floor, zone, placement }) => (
              <li key={placement.placementId}>
                <Link
                  className="text-link underline"
                  href={palletPath(placement.handlingUnitId)}
                >
                  {placement.lpn}
                </Link>{" "}
                · {floor.floorNumber} · {zone.label} · #{placement.sequence}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[200px_1fr] sm:gap-5">
        <svg
          viewBox="0 0 200 200"
          role="img"
          aria-label={description}
          className="mx-auto size-28 max-w-full sm:size-48"
        >
          <defs>
            <UnavailableAreaPattern id={unavailablePatternId} />
          </defs>
          <circle cx="100" cy="100" r="96" fill="var(--color-border)" />
          {segments
            .filter((s) => s.value > 0)
            .map((s) => {
              const span = gross > 0 ? (s.value / gross) * Math.PI * 2 : 0;
              const start = angle;
              angle += span;
              if (span >= Math.PI * 2 - 1e-9)
                return (
                  <circle
                    key={s.label}
                    data-area-kind={s.unavailable ? "unavailable" : undefined}
                    cx="100"
                    cy="100"
                    r="96"
                    fill={
                      s.unavailable ? `url(#${unavailablePatternId})` : s.color
                    }
                  />
                );
              const d = `M 100 100 L ${100 + 96 * Math.cos(start)} ${100 + 96 * Math.sin(start)} A 96 96 0 ${span > Math.PI ? 1 : 0} 1 ${100 + 96 * Math.cos(angle)} ${100 + 96 * Math.sin(angle)} Z`;
              return (
                <path
                  key={s.label}
                  data-area-kind={s.unavailable ? "unavailable" : undefined}
                  d={d}
                  fill={
                    s.unavailable ? `url(#${unavailablePatternId})` : s.color
                  }
                  stroke="var(--color-popover)"
                  strokeWidth="1"
                />
              );
            })}
        </svg>
        <dl className="space-y-3 text-sm">
          {segments.map((segment, index) => (
            <div
              key={`${segment.label}-${index}`}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <dt className="flex items-center gap-2">
                {segment.unavailable ? (
                  <UnavailableAreaSwatch />
                ) : (
                  <span
                    aria-hidden="true"
                    className="size-3 shrink-0 rounded-sm"
                    style={{ backgroundColor: segment.color }}
                  />
                )}
                {segment.label}
              </dt>
              <dd className="tabular-nums">
                {area(segment.value)} ·{" "}
                {new Intl.NumberFormat(locale, {
                  maximumFractionDigits: 2,
                }).format(gross > 0 ? (segment.value / gross) * 100 : 0)}
                %
              </dd>
            </div>
          ))}
          <div className="flex justify-between border-t border-border pt-3 font-semibold">
            <dt>{th ? "พื้นที่รวม" : "Total area"}</dt>
            <dd>{area(gross)}</dd>
          </div>
        </dl>
      </div>
      <p className="text-xs leading-relaxed text-muted">
        {th
          ? "คำนวณจากพื้นที่ฐาน พาเลตที่ซ้อนกันนับพื้นที่เพียงครั้งเดียว การย้ายที่ยังไม่เสร็จจะกันพื้นที่ทั้งต้นทางและปลายทาง"
          : "Calculated from floor footprints; stacked pallets count once. Pending moves hold space at both source and destination."}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">
          {th ? "สินค้าและตำแหน่งจัดเก็บ" : "Inventory and locations"} (
          {visible.length})
        </h3>
        <div className="flex items-center gap-2 text-sm">
          <span>{th ? "สถานะ" : "Status"}</span>
          <SelectControl
            label={th ? "สถานะ" : "Status"}
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: "ALL", label: th ? "ทั้งหมด" : "All" },
              { value: "STORED", label: th ? "จัดเก็บแล้ว" : "Stored" },
              { value: "RESERVED", label: th ? "จองแล้ว" : "Reserved" },
            ]}
            placeholder={th ? "ทั้งหมด" : "All"}
            emptyLabel={th ? "ไม่มีสถานะให้เลือก" : "No statuses available"}
            className="w-36"
          />
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="rounded-lg border border-border p-4 text-sm text-muted">
          {th ? "ไม่มีรายการสินค้าในสถานะนี้" : "No inventory in this status"}
        </p>
      ) : (
        <div className="max-h-80 overflow-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">
              {th
                ? "สินค้าแยกตามชั้นและจุดจัดเก็บ"
                : "Inventory by floor and storage area"}
            </caption>
            <thead className="sticky top-0 bg-popover">
              <tr>
                {[
                  th ? "สินค้า / พาเลต" : "Product / pallet",
                  th ? "จัดเก็บที่" : "Location",
                  th ? "วิธีวาง / สถานะ" : "Placement / status",
                ].map((label, index) => (
                  <th
                    key={label}
                    scope="col"
                    className={index === 2 ? "hidden p-3 sm:table-cell" : "p-3"}
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map(({ floor, zone, placement: p }) => {
                const placementFacts = (
                  <>
                    <PlacementStatusBadge
                      placement={p}
                      label={storageText(placementStatusKey(p))}
                    />
                    <p className="mt-1 text-xs">
                      {zone.mode === "RACK"
                        ? th
                          ? "ชั้นวาง"
                          : "Rack"
                        : zone.mode === "PLATFORM"
                          ? th
                            ? "แท่นวาง"
                            : "Platform"
                          : th
                            ? "พื้นที่จัดเก็บ"
                            : "Floor storage"}{" "}
                      · {th ? "ระดับฐาน" : "Base height"}{" "}
                      {format.format((p.zMm ?? 0) / 1000)} m
                    </p>
                    {p.moveRole && (
                      <p className="text-xs text-muted">
                        {p.moveRole === "SOURCE"
                          ? th
                            ? "ต้นทางการย้าย"
                            : "Move source"
                          : th
                            ? "ปลายทางการย้าย"
                            : "Move destination"}
                      </p>
                    )}
                  </>
                );
                return (
                  <tr
                    key={p.placementId}
                    className="border-t border-border align-top"
                  >
                    <td className="w-1/2 p-3 [overflow-wrap:anywhere] sm:w-auto sm:min-w-40 sm:[overflow-wrap:normal]">
                      <Link
                        className="text-link underline"
                        href={palletPath(p.handlingUnitId)}
                      >
                        {p.lpn}
                      </Link>
                      <p className="mt-1">
                        {p.productName ??
                          (th ? "ไม่พบข้อมูลสินค้า" : "Product unavailable")}
                      </p>
                      <p className="text-xs text-muted">
                        {p.productSku}
                        {p.quantity !== undefined
                          ? ` · ${format.format(p.quantity)} ${p.unit ?? ""}`
                          : ""}
                      </p>
                      <div
                        className="mt-2 sm:hidden"
                        data-inventory-placement="phone"
                      >
                        {placementFacts}
                      </div>
                    </td>
                    <td className="w-1/2 p-3 [overflow-wrap:anywhere] sm:w-auto sm:min-w-40 sm:[overflow-wrap:normal]">
                      <Link
                        className="text-link underline"
                        href={`/master-data/storage-layouts/${building.buildingId}/floors/${floor.floorNumber}`}
                      >
                        {th ? "ชั้น" : "Floor"} {floor.floorNumber} ·{" "}
                        {zone.label}
                      </Link>
                      <p className="mt-1 text-xs text-muted">
                        {zone.code} · {p.positionCode ?? "—"}
                      </p>
                      <p className="text-xs text-muted">
                        X {format.format((p.xMm ?? 0) / 1000)} · Y{" "}
                        {format.format((p.yMm ?? 0) / 1000)} m
                      </p>
                    </td>
                    <td
                      className="hidden min-w-36 p-3 sm:table-cell"
                      data-inventory-placement="desktop"
                    >
                      {placementFacts}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
