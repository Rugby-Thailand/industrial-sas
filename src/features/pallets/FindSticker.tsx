"use client";

import { Printer } from "lucide-react";
import { useTranslations, useFormatter } from "next-intl";
import { useState } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useQuery } from "@/lib/convex/react";
import { packingRefs } from "@/lib/convex/stockApi";
import { palletDigits } from "../../../convex/model/stock/palletDigits";
import { PackHeader } from "./PackHeader";
import { StickerSaid, useStickerPrint } from "./useStickerPrint";

/** A sticker is torn off: type a part of the number, tap the pallet. */
export function FindSticker({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.find");
  const format = useFormatter();
  const [text, setText] = useState("");
  const asks = palletDigits(text) !== "";
  const answer = useQuery(
    packingRefs.find,
    asks ? { warehouseId, text } : "skip",
  );
  const found = answer?.ok ? answer.value.items : undefined;
  const { asked, sheet, print } = useStickerPrint(warehouseId);
  return (
    <>
      <PackHeader title={t("title")} />
      <Input
        autoFocus
        inputMode="numeric"
        aria-label={t("number")}
        placeholder={t("number")}
        className="h-14 text-center text-2xl tabular-nums"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {!asks ? (
        <p className="py-3 text-center text-sm text-muted">{t("hint")}</p>
      ) : answer && !answer.ok ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: answer.requestId }}
        />
      ) : !found ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("looking")} />
      ) : !found.length ? (
        <EmptyState title={t("none")} />
      ) : (
        <RowList flush aria-label={t("list")} className="mt-2">
          {found.map((pallet) => (
            <ListRow
              key={pallet.id}
              arrow={false}
              onOpen={() => print(pallet.id)}
              leading={<Printer aria-hidden="true" className="size-5" />}
              title={<span className="tabular-nums">{pallet.code}</span>}
              facts={[
                pallet.product.name,
                pallet.job &&
                  `${pallet.job.customer.name} ${pallet.job.number}${
                    pallet.job.more ? ` +${pallet.job.more}` : ""
                  }`,
              ]
                .filter(Boolean)
                .join(" · ")}
              value={format.number(pallet.pieces)}
              status={
                asked?.palletId === pallet.id ? (
                  <StickerSaid asked={asked} />
                ) : null
              }
            />
          ))}
        </RowList>
      )}
      {sheet}
    </>
  );
}
