"use client";

import { Printer } from "lucide-react";
import { useTranslations, useFormatter } from "next-intl";
import { useState } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { valueOf } from "@/features/storageKit";
import { useQuery } from "@/lib/convex/react";
import { packingRefs } from "@/lib/convex/stockApi";
import { PackHeader } from "./PackHeader";
import { useStickerPrint } from "./useStickerPrint";

/** A sticker is torn off: type a part of the number, tap the pallet. */
export function FindSticker({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.find");
  const format = useFormatter();
  const [text, setText] = useState("");
  const answer = valueOf(
    useQuery(
      packingRefs.find,
      /\d/.test(text) ? { warehouseId, text } : "skip",
    ),
  );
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
      {answer && !answer.items.length ? (
        <EmptyState title={t("none")} />
      ) : (
        <RowList flush aria-label={t("list")} className="mt-2">
          {answer?.items.map((pallet) => (
            <ListRow
              key={pallet.id}
              arrow={false}
              onOpen={() => print(pallet.id)}
              leading={<Printer aria-hidden="true" className="size-5" />}
              title={<span className="tabular-nums">{pallet.code}</span>}
              facts={[
                pallet.product.name,
                pallet.job &&
                  `${pallet.job.customer.name} ${pallet.job.number}`,
              ]
                .filter(Boolean)
                .join(" · ")}
              value={format.number(pallet.pieces)}
              status={
                asked?.palletId === pallet.id && asked.state === "sent" ? (
                  <span className="text-xs text-success">{t("sent")}</span>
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
