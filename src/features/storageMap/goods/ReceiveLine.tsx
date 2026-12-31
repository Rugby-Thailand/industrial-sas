"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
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
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { REFUSED_REASONS } from "../../../../convex/model/stock/reasons";
import { useDesk } from "../desk/DeskContext";
import { useWords } from "../parts/useWords";
import { PalletSlider } from "./PalletSlider";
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
  const whole = countsWhole(unit ?? "");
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
          pieces !== null &&
          pieces >= 0 &&
          pieces <= due &&
          due > 0 &&
          due <= MOST ? (
            <PalletSlider
              pieces={pieces}
              due={due}
              perPallet={line.perPallet ?? 0}
              whole={whole}
              label={`${t("pieces")} · ${product.name}`}
              valueText={amount(pieces)}
              disabled={busy}
              // Everything that is due is no number of its own: what is refused
              // later still comes off.
              onChange={(next) =>
                set({ pieces: next === due ? undefined : next })
              }
            />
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
              whole={whole}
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
              whole={whole}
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
                whole={whole}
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
