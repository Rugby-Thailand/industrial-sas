"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { FormSelect } from "@/components/ui/FormSelect";
import { IconButton } from "@/components/ui/IconButton";
import {
  DayField,
  NumberBox,
  TextLine,
  useStockTexts,
} from "@/features/storageKit";
import { PalletMini } from "@/features/pallets";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { REFUSED_REASONS } from "../../../../convex/model/stock/reasons";
import { useDesk } from "../desk/DeskContext";
import { useWords } from "../parts/useWords";
import {
  piecesOf,
  refusedOf,
  type CameLine,
  type CameSum,
  type DueLine,
} from "./receiveDraft";

const MOST = 9_999_999;

/** One product, or one more lot of it: what came, on what, and which lot. */
export function ReceiveLine({
  line,
  about,
  more,
  sum,
  problem,
  tried,
  busy,
  isSavedDate,
  onChange,
  onAnotherLot,
  onRemove,
}: {
  readonly line: CameLine;
  readonly about: DueLine;
  /** Another lot of the product above. */
  readonly more: boolean;
  readonly sum: CameSum | undefined;
  readonly problem: {
    readonly code: string;
    readonly values?: Readonly<Record<string, string | number>>;
  } | null;
  /** Somebody tried to save: what is missing is marked. */
  readonly tried: boolean;
  readonly busy: boolean;
  /** Its lot is in the stock already, with this date. */
  readonly isSavedDate: boolean;
  readonly onChange: (line: CameLine) => void;
  readonly onAnotherLot: (() => void) | undefined;
  readonly onRemove: () => void;
}) {
  const t = useTranslations("StockGoods.receive");
  const id = useId();
  const words = useWords();
  const { errorText, reasonText } = useStockTexts();
  const { board } = useDesk();
  const { product, due, suggested } = about;
  const set = (part: Partial<CameLine>) => onChange({ ...line, ...part });
  const amount = (pieces: number) => words.pieces(pieces, product.productId);
  const unit = board.products.get(product.productId)?.unit;
  const pieces = piecesOf(line, due);
  const each = line.perPallet ?? 0;
  // Group large deliveries so the control stays usable on a phone. The
  // last group only fills up to the quantity actually due, even for a part load.
  const pallets = each > 0 ? Math.ceil(due / each) : 0;
  const group = Math.max(1, Math.ceil(pallets / 8));
  const slots = Math.ceil(pallets / group);
  const capacity = group * each;
  const whole = countsWhole(unit ?? "");
  const drag = useRef<{
    id: number;
    startX: number;
    startY: number;
    mode: "pending" | "slide" | "scroll";
  } | null>(null);
  const valueAt = (clientX: number, rect: DOMRect) => {
    if (rect.width <= 0) return pieces ?? 0;
    const raw = (clientX - rect.left) / rect.width;
    const ratio = raw <= 0.02 ? 0 : raw >= 0.98 ? 1 : raw;
    const scaled = ratio * due;
    return whole ? Math.round(scaled) : Math.round(scaled * 1000) / 1000;
  };
  const onTrackDown = (event: PointerEvent<HTMLDivElement>) => {
    if (busy || event.button !== 0) return;
    if (event.pointerType === "mouse") {
      drag.current = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        mode: "slide",
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      set({
        pieces: valueAt(
          event.clientX,
          event.currentTarget.getBoundingClientRect(),
        ),
      });
      return;
    }
    // Touch and pen wait for clear horizontal motion so scrolling never alters stock.
    drag.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      mode: "pending",
    };
  };
  const onTrackMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (busy || !active || active.id !== event.pointerId) return;
    if (active.mode === "scroll") return;
    if (active.mode === "pending") {
      const dx = Math.abs(event.clientX - active.startX);
      const dy = Math.abs(event.clientY - active.startY);
      if (dy >= 8 && dy > dx) {
        active.mode = "scroll";
        return;
      }
      if (dx < 12 || dx <= dy * 1.5) return;
      active.mode = "slide";
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    set({
      pieces: valueAt(
        event.clientX,
        event.currentTarget.getBoundingClientRect(),
      ),
    });
  };
  const onTrackEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };
  const said = problem && errorText(problem.code, problem.values);
  const missing =
    problem?.code === "LOT_MISSING" || problem?.code === "DATE_MISSING";
  const shown = missing && !tried ? null : said;
  const ofDate = problem?.code.startsWith("DATE_") ?? false;
  const dated = suggested.expiresOn !== null;
  const left =
    line.expiresOn && !problem ? words.daysTo(line.expiresOn) : undefined;
  const asksDate =
    dated || problem?.code === "LOT_OTHER_DATE" || line.expiresOn !== "";
  const soon = left !== undefined && left <= board.rules.expirySoonDays;

  return (
    <section
      aria-labelledby={id}
      className="space-y-2.5 py-3 first:pt-0 last:pb-0"
    >
      {more ? (
        <div className="flex items-center justify-between gap-2 [--button-height:2.25rem]">
          <h3 id={id} className="text-sm font-medium">
            {t("moreOf", { product: product.name })}
          </h3>
          <IconButton
            variant="ghost"
            label={t("removeLot", { product: product.name })}
            className="text-muted"
            disabled={busy}
            onClick={onRemove}
          >
            <X aria-hidden="true" />
          </IconButton>
        </div>
      ) : (
        <CheckboxField
          label={<span id={id}>{product.name}</span>}
          description={
            due > 0 ? t("due", { amount: amount(due) }) : t("allHere")
          }
          checked={line.on}
          disabled={busy}
          onChange={(event) => set({ on: event.target.checked })}
          className="py-0"
        />
      )}
      {line.on ? (
        <>
          {!more &&
          !line.refuse &&
          slots > 0 &&
          pieces !== null &&
          pieces <= due &&
          pieces >= 0 &&
          due <= MOST ? (
            <div
              onPointerDown={onTrackDown}
              onPointerMove={onTrackMove}
              onPointerUp={onTrackEnd}
              onPointerCancel={onTrackEnd}
              className="relative flex min-h-11 cursor-ew-resize touch-pan-y items-end justify-between rounded-md pb-4 select-none focus-within:ring-2 focus-within:ring-link"
            >
              {Array.from({ length: slots }, (_, i) => {
                const start = i * capacity;
                const share =
                  (pieces - start) / Math.min(capacity, due - start);
                return (
                  <span
                    aria-hidden="true"
                    key={i}
                    className="grid min-w-0 flex-1 justify-items-center text-xs text-muted tabular-nums"
                  >
                    <PalletMini
                      size={slots > 6 ? "tiny" : "small"}
                      part={Math.min(1, Math.max(0, share))}
                    />
                    {group > 1
                      ? `×${Math.min(group, pallets - i * group)}`
                      : null}
                  </span>
                );
              })}
              <span
                aria-hidden="true"
                className="absolute inset-x-1 bottom-1 h-1 rounded-full bg-data-track"
              >
                <span
                  className="relative block h-full rounded-full bg-link"
                  style={{ width: `${(100 * pieces) / due}%` }}
                >
                  <span className="absolute top-1/2 right-0 size-3 translate-x-1/2 -translate-y-1/2 rounded-full bg-link" />
                </span>
              </span>
              <input
                type="range"
                min={0}
                max={due}
                step={whole ? 1 : 0.001}
                value={pieces}
                aria-label={`${t("pieces")} · ${product.name}`}
                aria-valuetext={amount(pieces)}
                disabled={busy}
                onChange={(event) =>
                  set({ pieces: event.currentTarget.valueAsNumber })
                }
                className="pointer-events-none absolute inset-0 size-full opacity-0"
              />
            </div>
          ) : null}
          <div
            className={
              asksDate
                ? "grid grid-cols-2 items-start gap-3"
                : "grid grid-cols-3 items-start gap-2"
            }
          >
            <NumberBox
              label={t("pieces")}
              value={pieces}
              whole={countsWhole(unit ?? "")}
              max={MOST}
              {...(unit ? { unit } : {})}
              {...(line.refuse ? { hint: t("withoutRefused") } : {})}
              onChange={(next) => set({ pieces: next })}
              error={tried && pieces === null ? t("enterNumber") : undefined}
              disabled={busy}
            />
            <NumberBox
              label={t("perPallet")}
              value={line.perPallet}
              whole={countsWhole(unit ?? "")}
              max={MOST}
              {...(unit ? { unit } : {})}
              onChange={(perPallet) => set({ perPallet })}
              error={
                tried && pieces !== null && pieces > 0 && !line.perPallet
                  ? t("enterNumber")
                  : undefined
              }
              disabled={busy}
            />
            <TextLine
              label={t("lot")}
              value={line.lot}
              code
              onValueChange={(lot) => set({ lot: lot.toUpperCase() })}
              error={shown && !ofDate ? shown : undefined}
            />
            {asksDate ? (
              <DayField
                label={t("bestBefore")}
                value={line.expiresOn}
                onValueChange={(expiresOn) =>
                  set({ expiresOn, dateTyped: true })
                }
                hint={
                  isSavedDate
                    ? t("savedDate")
                    : dated && line.expiresOn && !line.dateTyped && !problem
                      ? t("usualDate")
                      : undefined
                }
                error={shown && ofDate ? shown : undefined}
              />
            ) : null}
          </div>
          {soon ? (
            <p role="status" className="text-xs leading-4 text-warning">
              {t("soon", { days: left })}
            </p>
          ) : null}
          {line.refuse ? (
            <div className="grid grid-cols-2 items-start gap-3">
              <NumberBox
                label={t("refused")}
                value={line.refused}
                whole={countsWhole(unit ?? "")}
                max={MOST}
                {...(unit ? { unit } : {})}
                onChange={(refused) => set({ refused })}
                disabled={busy}
              />
              <FormSelect
                label={t("why")}
                value={line.refusedReason}
                options={REFUSED_REASONS.map((value) => ({
                  value,
                  label: reasonText(value),
                }))}
                placeholder={t("choose")}
                emptyLabel={t("choose")}
                size="compact"
                className="min-h-9 py-1"
                onValueChange={(refusedReason) => set({ refusedReason })}
                error={
                  tried && refusedOf(line) > 0 && !line.refusedReason
                    ? errorText("REFUSED_REASON_NEEDED", {
                        product: product.name,
                      })
                    : undefined
                }
                disabled={busy}
              />
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-1 [--button-height:2.25rem] empty:hidden">
            {sum && sum.pieces > 0 ? (
              <Outcome sum={sum} amount={amount} />
            ) : null}
            {line.refuse ? null : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label={t("refuseOf", { product: product.name })}
                onClick={() => set({ refuse: true })}
              >
                {t("refuse")}
              </Button>
            )}
            {onAnotherLot ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label={t("anotherLotOf", { product: product.name })}
                onClick={onAnotherLot}
              >
                {t("anotherLot")}
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

/** What this becomes: pallets, what is kept apart and what stays due. */
function Outcome({
  sum: { pallets, last, extra, stays },
  amount,
}: {
  readonly sum: CameSum;
  readonly amount: (pieces: number) => string;
}) {
  const t = useTranslations("StockGoods.receive");
  return (
    <div
      role="status"
      className="mr-auto space-y-0.5 text-xs leading-4 text-muted"
    >
      {pallets > 0 ? (
        <p>
          {last === null
            ? t("onPallets", { count: pallets })
            : t("onPalletsLast", { count: pallets, amount: amount(last) })}
        </p>
      ) : null}
      {extra > 0 ? (
        <p className="text-warning">{t("extra", { amount: amount(extra) })}</p>
      ) : null}
      {stays > 0 ? <p>{t("stays", { amount: amount(stays) })}</p> : null}
    </div>
  );
}
