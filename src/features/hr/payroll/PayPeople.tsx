"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { LocalPagination } from "@/components/system/LocalPagination";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SearchField } from "@/components/ui/SearchField";
import { Skeleton } from "@/components/ui/skeleton";

import { AmountBars } from "../parts/AmountBars";
import { useChangeText } from "./ChangedPeople";
import { formatBaht } from "./money";
import { lineName, signedAmount, type PayRow } from "./payRun";

const PAGE = 25;

/** One person's amounts, each beside the one before it, down to the net. */
export function RowBars({ row }: { readonly row: PayRow }) {
  const t = useTranslations("Hr.payRun");
  const line = useTranslations("Hr.payRun.line");
  return (
    <AmountBars
      label={t("amounts", { name: row.employeeName })}
      amounts={row.lines.map((one, index) => ({
        key: `${index}:${one.code}`,
        name: lineName(one, line),
        satang: signedAmount(one),
      }))}
      total={{ name: t("net"), satang: row.net }}
    />
  );
}

/** A list of people with their net pay; a tap opens one person's amounts. */
export function PayPeople({
  rows,
  pending,
  total,
  statusOf,
  footerOf,
}: {
  /** Null until they are asked for. */
  readonly rows: readonly PayRow[] | null;
  readonly pending: boolean;
  /** How many there should be, when it is everybody. */
  readonly total: number | undefined;
  readonly statusOf?: (row: PayRow) => ReactNode;
  /** Under one person's amounts, such as what can be done with them. */
  readonly footerOf?: (row: PayRow) => ReactNode;
}) {
  const t = useTranslations("Hr.payRun");
  const pay = useTranslations("Hr.pay");
  const locale = useLocale();
  const change = useChangeText();
  const [text, setText] = useState("");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  if (rows === null)
    return pending ? (
      <div aria-hidden="true" className="space-y-2">
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    ) : null;
  const wanted = text.trim().toLocaleLowerCase();
  const found = rows.filter((row) =>
    `${row.employeeName} ${row.employeeCode}`
      .toLocaleLowerCase()
      .includes(wanted),
  );
  const at = Math.min(page, Math.max(0, Math.ceil(found.length / PAGE) - 1));
  return (
    <div className="space-y-2">
      {rows.length > PAGE ? (
        <SearchField
          label={pay("search")}
          clearLabel={pay("clearSearch")}
          value={text}
          onValueChange={(value) => {
            setText(value);
            setPage(0);
          }}
          className="sm:max-w-xs"
        />
      ) : null}
      <RowList flush aria-label={t("everyone")}>
        {found.slice(at * PAGE, (at + 1) * PAGE).map((row) => {
          const open = row.employeeId === openId;
          return (
            <ListRow
              key={row.employeeId}
              title={row.employeeName}
              facts={
                row.change === undefined
                  ? row.employeeCode
                  : `${row.employeeCode} · ${change(row).by} ${change(row).why}`
              }
              value={formatBaht(row.net, locale)}
              status={statusOf?.(row)}
              onOpen={() => setOpenId(open ? null : row.employeeId)}
              selected={open}
              expanded={open}
              testId="hr-pay-person"
              footer={
                open ? (
                  <div className="space-y-2 pb-2">
                    <RowBars row={row} />
                    {footerOf?.(row)}
                  </div>
                ) : null
              }
            />
          );
        })}
      </RowList>
      <LocalPagination
        page={at + 1}
        pageSize={PAGE}
        count={found.length}
        onPrevious={() => setPage(at - 1)}
        onNext={() => setPage(at + 1)}
      />
      {total !== undefined && rows.length < total ? (
        <p role="alert" className="text-sm leading-6 text-muted">
          {pay("more", { count: rows.length })}
        </p>
      ) : null}
    </div>
  );
}
