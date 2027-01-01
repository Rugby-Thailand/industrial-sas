"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchField } from "@/components/ui/SearchField";
import { Tag } from "@/components/ui/Tag";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { Link } from "@/i18n/navigation";
import { useQuery_experimental } from "@/lib/convex/react";
import { orderPath, ROUTES } from "@/lib/navigation";
import type {
  OrderGroup,
  OrderRights,
} from "../../../../convex/model/sales/orders";
import { Group, NotRead, Pages, Rooms, type ListPage } from "../listParts";
import { quantityText, satangText } from "../numbers";
import { LOW } from "../parts";
import { OrderGate, useOrderPeople } from "./orderAccess";
import { orderRefs, type OrderRow } from "./orderApi";
import { orderTag } from "./orderStatus";
import { useOrderFormat } from "./useOrderFormat";

export function OrderList() {
  return <OrderGate>{(rights) => <Lists rights={rights} />}</OrderGate>;
}

const PAGE = 20;

function Lists({ rights }: { readonly rights: OrderRights }) {
  const t = useTranslations("SalesOrders.list");
  const waiting = useQuery_experimental({
    query: orderRefs.waiting,
    args: {},
  });
  const [text, setText] = useState("");
  const settled = useDebouncedSearch(text.trim());
  const mine =
    waiting.status === "success" && waiting.data.ok ? waiting.data.value : null;
  const rows = mine?.orders ?? [];
  const shown = mine?.more
    ? new Set<string>(rows.map(({ orderId }) => orderId))
    : null;
  return (
    <>
      <PageHeader
        compact
        title={t("title")}
        {...(rows.length > 0
          ? {
              meta: t("waitForYou", {
                count: rows.length,
                shown: `${rows.length}${mine?.more ? "+" : ""}`,
              }),
            }
          : {})}
      >
        {rights.has("CONTACT") ? (
          <Button asChild className={LOW}>
            <Link href={ROUTES.orderNew}>
              <Plus aria-hidden="true" />
              {t("new")}
            </Link>
          </Button>
        ) : null}
      </PageHeader>
      <SearchField
        label={t("find")}
        clearLabel={t("clear")}
        value={text}
        onValueChange={setText}
      />
      {text.trim() !== "" ? (
        <Found
          text={settled}
          settled={settled === text.trim()}
          rights={rights}
        />
      ) : (
        <>
          <Group title={t("waiting")}>
            {waiting.status === "pending" ? (
              <Rooms />
            ) : mine === null ? (
              <NotRead />
            ) : rows.length === 0 ? (
              <EmptyState
                compact
                title={t("nothingWaits")}
                body={t("nothingWaitsBody")}
              />
            ) : (
              <Rows rows={rows} rights={rights} />
            )}
          </Group>
          <Rest
            title={t("withOthers")}
            group="OPEN"
            rights={rights}
            shown={shown}
          />
          {/* Bought, and nothing of it is worked on until they call. */}
          <Rest
            title={t("waitsForThem")}
            group="RUNNING"
            onlyWaits
            rights={rights}
            shown={shown}
          />
          <Rest
            title={t("running")}
            group="RUNNING"
            onlyWaits={false}
            rights={rights}
            shown={shown}
          />
          <Rest title={t("done")} group="DONE" rights={rights} shown={shown} />
        </>
      )}
    </>
  );
}

function Found({
  text,
  settled,
  rights,
}: {
  readonly text: string;
  readonly settled: boolean;
  readonly rights: OrderRights;
}) {
  const t = useTranslations("SalesOrders.list");
  const found = useQuery_experimental({
    query: orderRefs.find,
    args: text === "" ? "skip" : { text },
  });
  if (
    found.status === "error" ||
    (found.status === "success" && !found.data.ok)
  )
    return <NotRead />;
  if (!settled || found.status !== "success" || !found.data.ok)
    return <Rooms />;
  return found.data.value.length === 0 ? (
    <EmptyState title={t("nothingFound")} body={t("nothingFoundBody")} />
  ) : (
    <Rows rows={found.data.value} rights={rights} />
  );
}

interface RestProps {
  readonly title: string;
  readonly group: OrderGroup;
  /** Only with `RUNNING`: which part of it. */
  readonly onlyWaits?: boolean;
  readonly rights: OrderRights;
  /**
   * More waits for me than the first list has room for, so the others are
   * here. These are in it already.
   */
  readonly shown: ReadonlySet<string> | null;
}
const Rest = ({ title, ...rest }: RestProps) => (
  <Pages>
    {({ first, ...page }) => (
      <RestPage title={first ? title : null} {...rest} {...page} />
    )}
  </Pages>
);

function RestPage({
  title,
  group,
  onlyWaits,
  cursor,
  rights,
  shown,
  onMore,
}: Omit<RestProps, "title"> &
  Omit<ListPage, "first"> & { readonly title: string | null }) {
  const t = useTranslations("SalesOrders.list");
  const page = useQuery_experimental({
    query: orderRefs.list,
    args: {
      group,
      pageSize: PAGE,
      ...(onlyWaits === undefined ? {} : { onlyWaits }),
      ...(shown ? { withMine: true } : {}),
      ...(cursor === undefined ? {} : { cursor }),
    },
  });
  if (page.status === "pending") return title === null ? <Rooms /> : null;
  if (page.status === "error" || !page.data.ok)
    return <Notice tone="warning" title={t("notRead")} />;
  const { cursor: next } = page.data.value;
  const orders = page.data.value.orders.filter(
    ({ orderId }) => !shown?.has(orderId),
  );
  // A page of only what waits for me has nothing to add but may have more.
  if (orders.length === 0 && !next) return null;
  const body = (
    <>
      {orders.length > 0 ? <Rows rows={orders} rights={rights} /> : null}
      {next && onMore ? (
        <Button
          type="button"
          variant="ghost"
          className={LOW}
          onClick={() => onMore(next)}
        >
          {t("more")}
        </Button>
      ) : null}
    </>
  );
  return title === null ? body : <Group title={title}>{body}</Group>;
}

function Rows({
  rows,
  rights,
}: {
  readonly rows: readonly (OrderRow & { readonly waitsSince?: number })[];
  readonly rights: OrderRights;
}) {
  const t = useTranslations("SalesOrders");
  const who = useOrderPeople();
  const { when } = useOrderFormat();
  return (
    <RowList flush>
      {rows.map((row) => {
        const tag = orderTag(row, rights);
        const time = when(row.waitsSince ?? row.updatedAt);
        return (
          <ListRow
            key={row.orderId}
            href={orderPath(row.orderId)}
            leading={
              <EntityAvatar
                name={row.customer.name}
                seed={row.customer.customerId}
                shape="company"
              />
            }
            title={row.customer.name}
            facts={
              <>
                <span className="tabular-nums">{row.number}</span>
                {row.poNumber
                  ? ` · ${t("list.theirs", { number: row.poNumber })}`
                  : null}
                {" · "}
                {row.items
                  .map(
                    ({ text, unit, quantity }) =>
                      `${text} ${quantityText(quantity)} ${unit}`,
                  )
                  .join(", ")}
                {row.moreItems > 0
                  ? ` ${t("list.moreItems", { count: row.moreItems })}`
                  : null}
              </>
            }
            status={
              <Tag tone={tag.tone}>
                {t(`status.${tag.key}`, {
                  count: tag.count,
                  name: tag.step ? who(tag.step).name : "",
                })}
              </Tag>
            }
            value={row.totalSatang ? satangText(row.totalSatang) : time}
          />
        );
      })}
    </RowList>
  );
}
