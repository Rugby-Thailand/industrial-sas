"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { firstName } from "./salesAccess";
import type { QuotationDetail } from "./salesApi";

/** The note of somebody else that came with the cost, if there is one. */
export const noteToRead = ({ costNote }: QuotationDetail) =>
  costNote && !costNote.mine ? costNote : null;

/** What the Cost maker says about the cost, above the price made from it. */
export function CostNote({
  quotation,
  action,
}: {
  readonly quotation: QuotationDetail;
  readonly action?: ReactNode;
}) {
  const t = useTranslations("Sales.cost");
  const note = noteToRead(quotation);
  if (!note) return null;
  return (
    <div
      role="note"
      aria-label={t("note")}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-r-lg border-l-[3px] border-l-link bg-selected px-3 py-2 text-sm"
    >
      <p className="min-w-0 flex-[1_1_10rem] wrap-anywhere whitespace-pre-line">
        <b className="font-semibold">{`${firstName(note.by)}:`}</b> {note.text}
      </p>
      {action}
    </div>
  );
}
