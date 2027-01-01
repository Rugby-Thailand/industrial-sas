"use client";

import { useMutation } from "convex/react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { SearchField } from "@/components/ui/SearchField";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/hooks/useCan";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { typedClientRef } from "@/lib/convex/clientRef";
import { useQuery_experimental } from "@/lib/convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { refused, type SalesAnswer } from "./useSalesCommand";

/** A customer of the app, or a new name that is saved with the record. */
export interface Chosen {
  readonly customerId?: Id<"customers">;
  readonly name: string;
}

/**
 * The ID of who was chosen, saved first when the name is new. A new customer
 * that was saved stays saved when the record after it is refused.
 */
export function useCustomerFor() {
  const create = useMutation(api.customers.writes.createCustomer);
  const made = useRef<{ name: string; customerId: Id<"customers"> }>(undefined);
  return async (
    { customerId, name }: Chosen,
    requestId: string,
  ): Promise<
    | { readonly ok: true; readonly customerId: Id<"customers"> }
    | { readonly ok: false; readonly answer: SalesAnswer<never> }
  > => {
    if (customerId !== undefined) return { ok: true, customerId };
    if (made.current?.name !== name) {
      const answer = await create({ requestId: `${requestId}-customer`, name });
      if (!answer.ok) return { ok: false, answer };
      if (!answer.value.ok)
        return { ok: false, answer: refused("CUSTOMER_NOT_SAVED") };
      made.current = {
        name,
        customerId: answer.value.customerId as Id<"customers">,
      };
    }
    return { ok: true, customerId: made.current.customerId };
  };
}

const customersRef = typedClientRef(
  api.customers.linking.searchCustomerOptions,
);

/** Who it is for: a customer of the app, or a new name. */
export function ChooseCustomer({
  onChoose,
}: {
  readonly onChoose: (customer: Chosen) => void;
}) {
  const t = useTranslations("Sales.new");
  const mayCreate = useCan("customers", "create");
  const [text, setText] = useState("");
  const typed = text.trim();
  const settled = useDebouncedSearch(typed);
  const search = typed === "" ? "" : settled;
  const answer = useQuery_experimental({
    query: customersRef,
    args: search === "" ? {} : { search },
  });
  const found =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  const waiting = answer.status === "pending" || search !== typed;
  const same = (name: string) =>
    name.trim().toLowerCase() === typed.toLowerCase();
  const known = found?.items.some(({ name }) => same(name)) ?? false;
  return (
    <div className="grid gap-3">
      <SearchField
        autoFocus
        label={t("find")}
        clearLabel={t("clear")}
        value={text}
        onValueChange={setText}
      />
      {waiting ? (
        <div role="status" className="grid gap-2">
          <Skeleton className="h-10 rounded-md" />
          <Skeleton className="h-10 rounded-md" />
        </div>
      ) : found === null ? (
        <Notice tone="danger" role="alert" title={t("customersNotRead")} />
      ) : (
        <>
          {found.items.length > 0 ? (
            <RowList flush>
              {found.items.map(({ customerId, name, code }) => (
                <ListRow
                  key={customerId}
                  onOpen={() => onChoose({ customerId, name })}
                  leading={
                    <EntityAvatar
                      name={name}
                      seed={customerId}
                      shape="company"
                    />
                  }
                  title={name}
                  facts={code}
                />
              ))}
            </RowList>
          ) : typed === "" ? (
            <EmptyState title={t("noCustomers")} />
          ) : null}
          {found.hasMore ? (
            <p className="text-xs text-muted">{t("moreCustomers")}</p>
          ) : null}
          {typed !== "" && !known ? (
            mayCreate ? (
              <Button
                type="button"
                variant="outline"
                className="justify-start whitespace-normal"
                onClick={() => onChoose({ name: typed })}
              >
                <Plus aria-hidden="true" />
                {t("newCustomer", { name: typed })}
              </Button>
            ) : found.items.length === 0 ? (
              <EmptyState title={t("notFound")} />
            ) : null
          ) : null}
        </>
      )}
    </div>
  );
}
