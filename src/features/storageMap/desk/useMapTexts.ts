"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import type { StockRules } from "../../../../convex/model/stock/settings";
import { labelIn } from "../../../../convex/model/storageMap/rows";
import type { MapControlLabels, MapLegendLabels } from "../engine";
import { daysInStock, daysLeft } from "../engine";
import type { MapCardLine, MapLabels, MapPlaceLook } from "../engine/types";
import type { Desk } from "./DeskContext";
import type { MapLayer } from "./mapLayers";

/** Areas that say what they are when the layout gives them no name. */
const NAMED = new Set([
  "closed",
  "platform",
  "stairs",
  "lift",
  "desk",
  "water",
  "board",
  "door",
]);
const PRODUCTS_ON_CARD = 3;

/** Every word on and around the map. */
export function useMapTexts(
  desk: Pick<Desk, "board" | "now" | "today">,
  looks: ReadonlyMap<string, MapPlaceLook>,
  dragText: MapLayer["dragText"],
  rules: StockRules,
) {
  const t = useTranslations("StockMap");
  const locale = useLocale();
  const format = useFormatter();
  const { board, now, today } = desk;
  const { stock, products, productsLoading } = board;

  const labels = useMemo<MapLabels>(() => {
    const card = (codes: readonly string[]): readonly MapCardLine[] =>
      codes.length === 1
        ? placeCard(codes[0]!)
        : codes.map((code) => {
            const look = looks.get(code);
            if (!look) return { text: code };
            return {
              text: look.hidden
                ? t("card.levelHidden", { spot: look.name })
                : t("card.level", {
                    spot: look.name,
                    stored: look.stored,
                    room: look.capacity,
                  }),
            };
          });
    const placeCard = (code: string): readonly MapCardLine[] => {
      const state = stock.byCode.get(code);
      const look = looks.get(code);
      if (!state || !look) return [{ text: code, strong: true }];
      const lines: MapCardLine[] = [{ text: look.name, strong: true }];
      if (!look.hidden)
        lines.push({
          text: t("card.pallets", {
            stored: look.stored,
            room: look.capacity,
          }),
        });
      if (state.settings.closed !== undefined)
        lines.push({ text: t("card.closed", { why: state.settings.closed }) });
      if (look.hidden) {
        lines.push({ text: t("card.notCounted"), quiet: true });
        return lines;
      }
      const here = state.seats.filter((seat) => seat.state === "stored");
      const counts = new Map<string, number>();
      for (const { pallet } of here)
        counts.set(pallet.productId, (counts.get(pallet.productId) ?? 0) + 1);
      const most = [...counts].sort((a, b) => b[1] - a[1]);
      for (const [productId, count] of most.slice(0, PRODUCTS_ON_CARD))
        lines.push({
          text: t("card.product", {
            count,
            name:
              products.get(productId)?.name ??
              t(
                productsLoading
                  ? "words.productLoading"
                  : "words.unknownProduct",
              ),
          }),
        });
      if (most.length > PRODUCTS_ON_CARD)
        lines.push({
          text: t("card.moreProducts", {
            count: most.length - PRODUCTS_ON_CARD,
          }),
          quiet: true,
        });
      if (here.length)
        lines.push({
          text: t("card.oldest", {
            days: Math.max(
              ...here.map(({ pallet }) => daysInStock(pallet.since, now)),
            ),
          }),
          quiet: true,
        });
      const left = here.flatMap(
        ({ pallet }) => daysLeft(pallet.expires, today) ?? [],
      );
      const expired = left.filter((days) => days < 0).length;
      const soon = left.filter(
        (days) => days >= 0 && days <= rules.expirySoonDays,
      ).length;
      if (expired) lines.push({ text: t("card.expired", { count: expired }) });
      if (soon) lines.push({ text: t("card.soon", { count: soon }) });
      if (state.counting) lines.push({ text: t("card.counting") });
      return lines;
    };
    return {
      area: ({ label, kind }) =>
        label !== undefined
          ? labelIn(label, locale)
          : NAMED.has(kind)
            ? t(`areas.${kind as "lift"}`)
            : null,
      metres: (value, digits) =>
        t("metres", {
          value: format.number(value, {
            minimumFractionDigits: digits,
            maximumFractionDigits: digits,
          }),
        }),
      closed: (name) => t("closedSpot", { spot: name }),
      room: (count) => `+${count}`,
      card,
      drag: (palletId, toCode) =>
        dragText?.(palletId, toCode) ?? { text: "", refused: true },
    };
  }, [
    t,
    locale,
    format,
    stock,
    products,
    productsLoading,
    rules.expirySoonDays,
    looks,
    now,
    today,
    dragText,
  ]);

  const controls = useMemo<MapControlLabels>(
    () => ({
      view: t("controls.view"),
      flat: "2D",
      solid: "3D",
      floor: t("controls.floor"),
      allFloors: t("controls.allFloors"),
      camera: t("controls.camera"),
      zoomIn: t("controls.zoomIn"),
      zoomOut: t("controls.zoomOut"),
      rotate: t("controls.rotate"),
      fit: t("controls.fit"),
      tools: t("controls.tools"),
      select: t("controls.select"),
      measure: t("controls.measure"),
    }),
    [t],
  );
  const legend = useMemo<MapLegendLabels>(() => {
    const third = Math.round(rules.oldDays / 3);
    const twoThirds = Math.round((rules.oldDays * 2) / 3);
    return {
      mode: t("legend.mode"),
      modes: {
        stock: t("legend.stock"),
        fullness: t("legend.fullness"),
        age: t("legend.age"),
        expiry: t("legend.expiry"),
      },
      only: t("legend.only"),
      count: (count) => format.number(count),
      entry(key) {
        switch (key) {
          case "full-4":
            return t("legend.full-4", { percent: rules.fullPercent });
          case "age-0":
            return t("legend.age-0", { days: third });
          case "age-1":
            return t("legend.age-1", { from: third, to: twoThirds - 1 });
          case "age-2":
            return t("legend.age-1", {
              from: twoThirds,
              to: rules.oldDays - 1,
            });
          case "age-3":
            return t("legend.age-3", { days: rules.oldDays });
          case "expiry-2":
            return t("legend.expiry-2", { days: rules.expirySoonDays });
          default:
            return t(`legend.${key}`);
        }
      },
    };
  }, [t, format, rules.oldDays, rules.fullPercent, rules.expirySoonDays]);

  return { labels, controls, legend };
}
