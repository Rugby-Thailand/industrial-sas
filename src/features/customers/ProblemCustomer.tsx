"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SearchField } from "@/components/ui/SearchField";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { useQuery } from "@/lib/convex/react";
import { answered } from "./customerRecords";
import type { ProblemCustomer } from "./problemDraft";
import { Required } from "./ProblemParts";

/** As many as fit over the keyboard; more are found by typing on. */
const SHOWN = 5;

/** Whose problem it is: the one chosen, or a search with the best matches. */
export function CustomerField({
  customer,
  hint,
  onChoose,
}: {
  readonly customer: ProblemCustomer | null;
  readonly hint?: ReactNode;
  readonly onChoose: (customer: ProblemCustomer | null) => void;
}) {
  const t = useTranslations("CustomerProblems.form");
  return (
    <div className="min-w-0">
      <p className="mb-label text-xs leading-[1.125rem] font-medium text-text">
        {t("customer")}
        <Required />
      </p>
      {customer ? (
        <div className="flex min-w-0 items-center gap-2.5 rounded-md border border-border py-1 pr-1 pl-2">
          <EntityAvatar
            name={customer.name}
            seed={customer.customerId}
            shape="company"
            size="sm"
          />
          <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">
            {customer.name}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChoose(null)}
          >
            {t("change")}
          </Button>
        </div>
      ) : (
        <CustomerSearch onChoose={onChoose} />
      )}
      {hint ? <div className="mt-field text-xs">{hint}</div> : null}
    </div>
  );
}

function CustomerSearch({
  onChoose,
}: {
  readonly onChoose: (customer: ProblemCustomer) => void;
}) {
  const t = useTranslations("CustomerProblems.form");
  const [text, setText] = useState("");
  const typed = text.trim();
  const settled = useDebouncedSearch(typed);
  const search = typed === "" ? "" : settled;
  const outcome = useQuery(
    api.customers.linking.searchCustomerOptions,
    search === "" ? {} : { search },
  );
  const found = answered(outcome);
  const waiting = outcome === undefined || search !== typed;
  const more =
    found !== undefined && (found.items.length > SHOWN || found.hasMore);
  // Before anything is typed, a few of many would only be in the way.
  const rows = typed === "" && more ? [] : (found?.items.slice(0, SHOWN) ?? []);
  return (
    <div className="grid gap-1">
      <SearchField
        label={t("findCustomer")}
        clearLabel={t("clear")}
        value={text}
        onValueChange={setText}
      />
      {typed !== "" && waiting ? (
        <Skeleton className="h-10 rounded-md" />
      ) : rows.length ? (
        <RowList
          flush
          aria-label={t("customers")}
          className="[--row-height:2.75rem] [--row-pad:0.25rem]"
        >
          {rows.map(({ customerId, name, code }) => (
            <ListRow
              key={customerId}
              arrow={false}
              onOpen={() => onChoose({ customerId, name })}
              leading={
                <EntityAvatar
                  name={name}
                  seed={customerId}
                  shape="company"
                  size="sm"
                />
              }
              title={name}
              facts={code}
            />
          ))}
        </RowList>
      ) : typed !== "" ? (
        <p role="status" className="text-xs text-muted">
          {t(found ? "noCustomer" : "customersNotRead")}
        </p>
      ) : null}
      {typed !== "" && !waiting && more ? (
        <p className="text-xs text-muted">{t("moreCustomers")}</p>
      ) : null}
    </div>
  );
}
