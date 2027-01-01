"use client";

import { Check, MapPin, Printer, Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import type { StockFailure } from "@/features/storageKit";
import { Link } from "@/i18n/navigation";
import type { OldSheets } from "@/lib/convex/stockApi";
import {
  mapPalletPath,
  palletJobPath,
  palletStorePath,
} from "@/lib/storageMapPaths";
import { cn } from "@/lib/utils";
import { CustomerSign, hasSign } from "./CustomerSign";
import { paintOf } from "./paintOf";
import { PalletMini } from "./PalletMini";
import { SheetsFacts } from "./SheetsFacts";
import { useDayWords } from "./useDayWords";
import { StickerSaid, type StickerAsked } from "./useStickerPrint";

/**
 * The pallets that the sheets of a job became, in the order somebody walks
 * to them: print the stickers, stick each on, then store them.
 */
export function OldSheetsPallets({
  job,
  storing,
  asked,
  onPrint,
  undo,
  onUndo,
}: {
  readonly job: NonNullable<OldSheets["job"]>;
  /** Pallets get a spot here at all. */
  readonly storing: boolean;
  readonly asked: StickerAsked | null;
  readonly onPrint: (first: string, ...others: readonly string[]) => void;
  readonly undo: {
    readonly busy: boolean;
    readonly failure: StockFailure | undefined;
  };
  readonly onUndo: (historyId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.sheets");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const ofSticker = useTranslations("PalletsFloor.sticker");
  const format = useFormatter();
  const { full } = useDayWords();
  const { customer, product, pallets } = job;
  const amount = (pieces: number) =>
    `${format.number(pieces)} ${product.unit || t("unit")}`;
  const [first, ...others] = pallets.flatMap(({ id, gone }) =>
    gone ? [] : [id],
  );
  const next = storing ? pallets.find(({ waits }) => waits) : undefined;
  const storePath = ({ id, spotId }: (typeof pallets)[number]) =>
    palletStorePath({ palletId: id, spot: spotId ?? undefined });
  // A browser does not say whether paper came out, so a second look at this
  // page offers the stickers again until one of the pallets is stored.
  const begun =
    asked?.state === "sent" ||
    pallets.some(({ waits, gone }) => !waits && !gone);
  const buildings = new Set(pallets.map(({ building }) => building));
  const print = () => {
    if (first !== undefined) onPrint(first, ...others);
  };
  return (
    <>
      <SheetsFacts
        customer={customer}
        product={product.name}
        facts={[
          [
            job.deliveryOn === null
              ? tJobs("noDay")
              : t("leaves", { day: full(job.deliveryOn) }),
            amount(job.ordered),
          ].join(" · "),
        ]}
      />
      {begun ? null : (
        <p className="flex items-center gap-2 text-sm">
          {t("made.stick")}
          {hasSign(customer) ? (
            <>
              {" · "}
              {ofSticker("stickDot")}
              <CustomerSign customer={customer} size={24} />
            </>
          ) : null}
        </p>
      )}
      <RowList flush aria-label={t("made.list")}>
        {pallets.map((pallet) => (
          <ListRow
            key={pallet.id}
            href={
              storing && pallet.waits
                ? storePath(pallet)
                : mapPalletPath(pallet.id)
            }
            prefetch={false}
            leading={
              <PalletMini
                paint={paintOf(customer)}
                mark={pallet.waits || pallet.gone ? undefined : "scanned"}
                pale={pallet.gone}
              />
            }
            title={
              <span
                className={cn(
                  "text-lg font-bold tabular-nums",
                  pallet.gone && "text-muted",
                )}
              >
                {pallet.code}
              </span>
            }
            facts={
              <span className="text-base font-medium text-text">
                {[
                  buildings.size > 1 && pallet.building,
                  pallet.spot || pallet.place || t("noPlace"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            }
            value={amount(pallet.pieces)}
          />
        ))}
      </RowList>
      <StickyActionBar placement="responsive">
        <ErrorNotice message={undo.failure?.message ?? null} />
        <StickerSaid asked={asked} className="text-center text-sm" />
        <div className="grid gap-2">
          {!begun && first !== undefined ? (
            <Button
              className="h-14 text-lg"
              pending={asked?.state === "sending"}
              onClick={print}
            >
              <Printer aria-hidden="true" />
              {t("made.print", { count: others.length + 1 })}
            </Button>
          ) : (
            <Button asChild className="h-14 text-lg">
              {next ? (
                <Link href={storePath(next)}>
                  <MapPin aria-hidden="true" />
                  {next.spot
                    ? t("made.storeAt", { pallet: next.code, place: next.spot })
                    : t("made.store", { pallet: next.code })}
                </Link>
              ) : (
                <Link href={palletJobPath(job.id)}>
                  <Check aria-hidden="true" />
                  {t("made.openJob")}
                </Link>
              )}
            </Button>
          )}
          <div className="flex justify-between gap-2 empty:hidden">
            {job.undo ? (
              <Button
                variant="ghost"
                pending={undo.busy}
                onClick={() => onUndo(job.undo!)}
              >
                <Undo2 aria-hidden="true" />
                {t("made.undo")}
              </Button>
            ) : (
              <span />
            )}
            {begun && first !== undefined ? (
              <Button
                variant="ghost"
                disabled={asked?.state === "sending"}
                onClick={print}
              >
                <Printer aria-hidden="true" />
                {t("made.again")}
              </Button>
            ) : null}
          </div>
        </div>
      </StickyActionBar>
    </>
  );
}
