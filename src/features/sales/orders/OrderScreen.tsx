"use client";

import {
  Check,
  FileText,
  History,
  ListChecks,
  Package,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { Tag } from "@/components/ui/Tag";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import { useQuery_experimental } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";
import type { OrderRights } from "../../../../convex/model/sales/orders";
import { LOW } from "../parts";
import { Agreed } from "./Agreed";
import { CheckTab } from "./CheckTab";
import {
  ConfirmTab,
  confirmedOf,
  OrderPaperDesk,
  PrintOrderPaper,
  SentByHand,
} from "./ConfirmTab";
import { DeliveriesTab } from "./DeliveriesTab";
import { FollowTab } from "./FollowTab";
import { OrderGate } from "./orderAccess";
import { orderRefs, type OrderDetail } from "./orderApi";
import { OrderBand } from "./OrderBand";
import { orderTag } from "./orderStatus";
import {
  asksToSend,
  isOpen,
  orderTabsOf,
  useOrderDesk,
  type OrderTab,
} from "./useOrderDesk";
import { useOrderFormat } from "./useOrderFormat";

export function OrderScreen({ orderId }: { readonly orderId: string }) {
  return (
    <OrderGate>
      {(rights) => <OneOrder orderId={orderId} rights={rights} />}
    </OrderGate>
  );
}

function OneOrder({
  orderId,
  rights,
}: {
  readonly orderId: string;
  readonly rights: OrderRights;
}) {
  const t = useTranslations("SalesOrders");
  const formatRefusal = useRefusalFormatter();
  const [versionNo, setVersionNo] = useState<number>();
  const answer = useQuery_experimental({
    query: orderRefs.get,
    args: { orderId },
  });
  const older = useQuery_experimental({
    query: orderRefs.get,
    args: versionNo === undefined ? "skip" : { orderId, versionNo },
  });
  const header = (
    <PageHeader title={t("title")} backFallbackHref={ROUTES.orders} />
  );
  if (answer.status === "pending")
    return (
      <>
        {header}
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  if (answer.status === "error")
    return (
      <>
        {header}
        <LedgerPanelStatus state={{ kind: "ERROR", code: "UNKNOWN" }} />
      </>
    );
  if (!answer.data.ok)
    return (
      <>
        {header}
        <Notice
          tone="danger"
          role="alert"
          title={formatRefusal({
            ...readAuthorizationRefusal(answer.data)!,
            actionLabel: t("open"),
            featureLabel: t("title"),
          })}
        />
      </>
    );
  const order = answer.data.value;
  if (order === null)
    return (
      <>
        {header}
        <Notice
          tone="muted"
          title={t("desk.notFound")}
          body={t("desk.notFoundBody")}
        />
      </>
    );
  const old =
    versionNo !== undefined &&
    versionNo !== order.versionNo &&
    older.status === "success" &&
    older.data.ok
      ? older.data.value
      : null;
  return (
    <>
      {old ? (
        <OldVersion
          key={old.versionNo}
          order={old}
          newest={order}
          onVersion={setVersionNo}
        />
      ) : null}
      {/* Stays, so typed work is there when somebody only looked back. */}
      <div hidden={old !== null}>
        <DeskView
          key={order.orderId}
          order={order}
          rights={rights}
          onVersion={setVersionNo}
        />
      </div>
    </>
  );
}

const ICONS: Readonly<Record<OrderTab, LucideIcon>> = {
  check: ListChecks,
  deliveries: Truck,
  confirm: FileText,
  follow: Package,
};
function isDone(tab: OrderTab, order: OrderDetail): boolean {
  switch (tab) {
    case "check":
      return (
        order.status !== "DROPPED" &&
        (order.status !== "CHECK" || order.open.length === 0) &&
        !order.questions.some((one) => isOpen(one) && !asksToSend(one))
      );
    case "deliveries":
      return order.status === "SENT" || isDone("confirm", order);
    case "confirm":
      return (
        order.status === "DEPOSIT" ||
        order.status === "RUNNING" ||
        order.status === "CLOSED"
      );
    case "follow":
      return false;
  }
}
function DeskView({
  order,
  rights,
  onVersion,
}: {
  readonly order: OrderDetail;
  readonly rights: OrderRights;
  readonly onVersion: (versionNo: number | undefined) => void;
}) {
  const t = useTranslations("SalesOrders");
  const id = useId();
  const desk = useOrderDesk(order, rights);
  const [prints, setPrints] = useState(false);
  const { tab } = desk;
  const tabs = orderTabsOf(rights);
  const tag = orderTag(order, rights);
  const print = () => setPrints(true);
  // Another tab, or the next step after mine, starts at its top.
  const top = useRef<HTMLDivElement>(null);
  const first = useRef(tab);
  useEffect(() => {
    if (first.current === tab) return;
    first.current = tab;
    top.current?.scrollIntoView({ block: "nearest" });
  }, [tab]);

  return (
    <>
      <div ref={top}>
        <PageHeader
          compact
          title={order.customer.name}
          meta={
            <>
              <span className="tabular-nums">
                {[
                  order.number,
                  ...(order.poNumber
                    ? [t("list.theirs", { number: order.poNumber })]
                    : []),
                  ...(order.versionNo > 1
                    ? [t("desk.version", { versionNo: order.versionNo })]
                    : []),
                ].join(" · ")}
              </span>
              <Tag tone={tag.tone}>
                {t(`status.${tag.key}`, {
                  count: tag.count,
                  name: tag.step ? desk.who(tag.step).name : "",
                })}
              </Tag>
            </>
          }
          backFallbackHref={ROUTES.orders}
          leading={
            <span className="mr-1 hidden sm:inline-flex">
              <EntityAvatar
                name={order.customer.name}
                seed={order.customer.customerId}
                shape="company"
              />
            </span>
          }
        >
          <Versions order={order} onVersion={onVersion} />
        </PageHeader>
      </div>
      <TabList
        id={id}
        low
        onePanel
        label={t("desk.tabs")}
        className="[&>button]:max-sm:flex-1 [&>button]:max-sm:justify-center [&>button]:max-sm:px-1"
        tabs={tabs.map((value) => {
          const done = value !== tab && isDone(value, order);
          const Icon = done ? Check : ICONS[value];
          return {
            value,
            label: (
              <>
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 max-sm:hidden"
                />
                {t(`tabs.${value}`)}
                {done ? (
                  <span className="sr-only">{t("desk.done")}</span>
                ) : null}
              </>
            ),
          };
        })}
        value={tab}
        onValueChange={(next) => {
          if (!desk.command.busy) desk.open(next);
        }}
      />
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-3">
        <OrderBand desk={desk} />
        {tab === "check" || tab === "deliveries" ? null : (
          <SentByHand
            desk={desk}
            onPrint={print}
            besidePaper={tab === "confirm"}
          />
        )}
        <div {...tabPanelProps(id, tab, { shared: true })} className="min-w-0">
          {tab === "check" ? <CheckTab desk={desk} /> : null}
          {tab === "deliveries" ? <DeliveriesTab desk={desk} /> : null}
          {tab === "confirm" ? (
            <ConfirmTab desk={desk} onPrint={print} />
          ) : null}
          {tab === "follow" ? <FollowTab desk={desk} /> : null}
        </div>
      </div>
      {prints && confirmedOf(order) ? (
        <PrintOrderPaper desk={desk} onDone={() => setPrints(false)} />
      ) : null}
    </>
  );
}

function Versions({
  order,
  onVersion,
  shown = order.versionNo,
}: {
  readonly order: OrderDetail;
  readonly onVersion: (versionNo: number | undefined) => void;
  readonly shown?: number;
}) {
  const t = useTranslations("SalesOrders.desk");
  const { versions } = order;
  if (versions.length < 2) return null;
  // The one it runs by, also while a newer one is worked on.
  const newest = order.versionNo;
  return (
    <ActionMenu
      actions={versions.map(({ versionNo }) => ({
        id: String(versionNo),
        label: t("version", { versionNo }),
        current: versionNo === shown,
        onSelect: () => onVersion(versionNo === newest ? undefined : versionNo),
      }))}
    >
      <Button type="button" variant="ghost" size="sm" className={LOW}>
        <History aria-hidden="true" />
        <span className="max-sm:sr-only">{t("versions")}</span>
      </Button>
    </ActionMenu>
  );
}

/** What the customer had before. Only to look at and to print. */
function OldVersion({
  order,
  newest,
  onVersion,
}: {
  readonly order: OrderDetail;
  readonly newest: OrderDetail;
  readonly onVersion: (versionNo: number | undefined) => void;
}) {
  const t = useTranslations("SalesOrders.desk");
  const format = useOrderFormat();
  const [prints, setPrints] = useState(false);
  const desk = { order, format };
  const { versionNo } = order;
  const givenUp = newest.versions.some(
    (one) => one.versionNo === versionNo && one.givenUp,
  );
  const changes = versionNo > newest.versionNo;
  return (
    <>
      <PageHeader
        compact
        title={order.customer.name}
        meta={
          <span className="tabular-nums">
            {`${order.number} · ${t("version", { versionNo: order.versionNo })}`}
          </span>
        }
        backFallbackHref={ROUTES.orders}
      >
        <Versions
          order={newest}
          shown={order.versionNo}
          onVersion={onVersion}
        />
      </PageHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <Notice
          tone="accent"
          title={t(
            givenUp
              ? "givenUpVersion"
              : changes
                ? "changeVersion"
                : "oldVersion",
            { versionNo },
          )}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={LOW}
              onClick={() => onVersion(undefined)}
            >
              {t(givenUp || changes ? "toRunning" : "toNewest")}
            </Button>
          }
        />
        {order.offer ? (
          <OrderPaperDesk desk={desk} onPrint={() => setPrints(true)} />
        ) : (
          <Agreed desk={desk} />
        )}
      </div>
      {prints ? (
        <PrintOrderPaper desk={desk} onDone={() => setPrints(false)} />
      ) : null}
    </>
  );
}
