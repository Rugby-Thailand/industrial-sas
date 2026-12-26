"use client";

import { useLocale, useTranslations } from "next-intl";

import { CELL_BY_CODE } from "../../../../convex/model/authorization/featureRegistry";
import { keepDates } from "../parts/keepWords";
import { ItemFiles } from "./ItemFiles";
import type { InboxItem, ItemOf } from "./items";
import { quote, type ItemWords } from "./useItemWords";

/** What an opened row adds: the reason, the exact facts, lines and files. */
export function ItemDetails({
  item,
  words,
}: {
  readonly item: InboxItem;
  readonly words: ItemWords;
}) {
  return (
    <div className="space-y-1.5 text-sm leading-6">
      {item.source === "ACCESS" ? (
        <AddedAccess codes={item.addedCodes} />
      ) : null}
      {item.source === "REQUEST" && item.lines.length > 0 ? (
        <ExpenseLines lines={item.lines} words={words} />
      ) : null}
      {item.source === "REQUEST" || item.source === "LEAVE" ? (
        <>
          {item.reason ? (
            <p className="wrap-anywhere text-text">{quote(item.reason)}</p>
          ) : null}
          <ItemFiles item={item} />
        </>
      ) : null}
      <p className="text-[0.8125rem] wrap-anywhere text-muted tabular-nums">
        {keepDates(words.exact(item).join(" · "))}
      </p>
    </div>
  );
}

function ExpenseLines({
  lines,
  words,
}: {
  readonly lines: ItemOf<"REQUEST">["lines"];
  readonly words: ItemWords;
}) {
  const locale = useLocale();
  return (
    <ul className="max-w-md">
      {lines.map((line, index) => (
        <li
          key={`${index}-${line.name}`}
          className="flex items-baseline justify-between gap-3"
        >
          <span className="min-w-0 wrap-anywhere">
            {[
              locale === "en" ? (line.nameEn ?? line.name) : line.name,
              ...(line.description ? [line.description] : []),
            ].join(" · ")}
          </span>
          <span className="shrink-0 font-medium tabular-nums">
            {words.money(line.amountSatang)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The sensitive permissions a change adds, by the name a role shows them. */
function AddedAccess({ codes }: { readonly codes: readonly string[] }) {
  const t = useTranslations("Hr.approvals");
  const access = useTranslations("Access");
  if (codes.length === 0) return null;
  return (
    <div>
      <p className="font-medium text-text">{t("access.adds")}</p>
      <ul className="list-disc pl-5 text-text">
        {codes.map((code) => {
          const cell = CELL_BY_CODE.get(code);
          return (
            <li key={code} className="wrap-anywhere">
              {cell === undefined
                ? code
                : [
                    access(`features.${cell.featureKey}`),
                    access(`actions.${cell.action}`),
                  ].join(" · ")}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
