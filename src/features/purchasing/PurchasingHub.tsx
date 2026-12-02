"use client";

import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ChevronRight, Plus, Settings } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, type KeyboardEvent } from "react";

import { api } from "../../../convex/_generated/api";
import { PROCUREMENT_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import {
  PURCHASING_QUEUES,
  PURCHASING_SETTINGS_PERMISSIONS,
  PURCHASING_VIEWS,
  selectedPurchasingView,
} from "../../../convex/model/procurement/queues";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { Link } from "@/i18n/navigation";
import { useGuardedUrl, useQueryParams } from "@/lib/deepLink";
import {
  purchaseRequestPath,
  purchasingViewPath,
  ROUTES,
  type PurchasingView,
} from "@/lib/navigation";
import { QueuePagination, useQueuePage } from "./QueuePagination";
import { OrdersQueue } from "./OrdersQueue";
import { PurchasingGate, usePurchasingAccess } from "./PurchasingGate";
import {
  ExceptionsQueue,
  FinanceBook,
  ReceivingQueue,
} from "./ReceivingQueues";
import { RequestStatusBadge } from "./RequestStatusBadge";
import { moneyText } from "./purchaseDraft";

type Queue = FunctionReturnType<typeof api.procurement.requests.listMine>;
/** Keys that move focus between tabs; activation stays Enter or Space. */
const TAB_KEYS: Readonly<
  Record<string, (index: number, count: number) => number>
> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

/**
 * Roving focus within a tablist. Tabs are activated manually, because
 * choosing a queue replaces the URL and loads it.
 */
function moveTabFocus(event: KeyboardEvent<HTMLButtonElement>) {
  const move = TAB_KEYS[event.key];
  const tabs = Array.from(
    event.currentTarget
      .closest('[role="tablist"]')
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
  );
  if (move === undefined || tabs.length === 0) return;
  event.preventDefault();
  tabs[move(tabs.indexOf(event.currentTarget), tabs.length)]?.focus();
}

export function PurchasingHub() {
  return (
    <PurchasingGate>
      <HubContent />
    </PurchasingGate>
  );
}

function HubContent() {
  const t = useTranslations("Purchasing");
  const navigation = useTranslations("Navigation");
  const id = useId();
  const mine = useQuery(api.procurement.requests.listMine, {});
  const assigned = useQuery(api.procurement.approvals.listAssigned, {});
  const orderPage = useQueuePage<"ACTIONABLE" | "COMPLETED" | "ALL">(
    "ACTIONABLE",
  );
  const demandPage = useQueuePage<"ORDERABLE" | "BLOCKED" | "ALL">("ORDERABLE");
  const receivingPage = useQueuePage("receiving");
  const financePage = useQueuePage("finance");
  const orders = useQuery(api.procurement.orders.listQueue, {
    ordersFilter: orderPage.filter,
    ...(orderPage.cursor ? { ordersCursor: orderPage.cursor } : {}),
    demandFilter: demandPage.filter,
    ...(demandPage.cursor ? { demandCursor: demandPage.cursor } : {}),
  });
  // Receipt and Finance queues are read only with their grant.
  const access = usePurchasingAccess(true);
  const granted = (code: string) =>
    access?.ok === true && access.value.permissions.includes(code)
      ? {}
      : ("skip" as const);
  const receiving = useQuery(
    api.procurement.receipts.listReceiving,
    granted(PROCUREMENT_PERMISSION.receiptRecord) === "skip"
      ? "skip"
      : receivingPage.cursor
        ? { cursor: receivingPage.cursor }
        : {},
  );
  const exceptions = useQuery(
    api.procurement.receipts.listExceptions,
    granted(PROCUREMENT_PERMISSION.sourcingManage),
  );
  const sends = useQuery(
    api.procurement.dispatch.listExceptions,
    granted(PROCUREMENT_PERMISSION.orderRelease),
  );
  const book = useQuery(
    api.procurement.finance.list,
    granted(PROCUREMENT_PERMISSION.financeRead) === "skip"
      ? "skip"
      : financePage.cursor
        ? { cursor: financePage.cursor }
        : {},
  );
  const params = useQueryParams();
  const openUrl = useGuardedUrl();
  const optional = [
    [PROCUREMENT_PERMISSION.receiptRecord, receiving],
    [PROCUREMENT_PERMISSION.sourcingManage, exceptions],
    [PROCUREMENT_PERMISSION.orderRelease, sends],
    [PROCUREMENT_PERMISSION.financeRead, book],
  ] as const;
  if (
    mine === undefined ||
    assigned === undefined ||
    orders === undefined ||
    access === undefined ||
    optional.some(
      ([code, result]) => granted(code) !== "skip" && result === undefined,
    )
  )
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  // Each queue is shown only when the server authorizes it.
  const allowed = {
    mine: mine.ok,
    approvals: assigned.ok,
    orders: orders.ok,
    exceptions: exceptions?.ok === true || sends?.ok === true,
    receiving: receiving?.ok === true,
    finance: book?.ok === true,
  };
  const views = PURCHASING_VIEWS.filter((view) => allowed[view]);
  // Policy and release administrators reach their settings from here.
  const configures =
    access?.ok === true &&
    PURCHASING_SETTINGS_PERMISSIONS.some((code) =>
      access.value.permissions.includes(code),
    );
  const settingsLink = configures ? (
    <Link
      href={ROUTES.purchasingSettings}
      className={buttonVariants({ variant: "outline" })}
      data-testid="purchasing-settings-link"
    >
      <Settings aria-hidden="true" className="size-4" />
      {t("settingsLink")}
    </Link>
  ) : null;
  const view = selectedPurchasingView(views, params.get("view"));
  if (view === undefined)
    return configures ? (
      <div className="max-w-4xl space-y-3">
        <p className="text-sm text-muted">{t("settingsOnly")}</p>
        {settingsLink}
      </div>
    ) : (
      <Notice
        tone="muted"
        title={t("noAccessTitle")}
        body={t("noAccessBody")}
        testId="purchasing-no-access"
      />
    );
  // Switching queues replaces the hub entry, so Back still leaves the hub.
  const choose = (next: PurchasingView) =>
    openUrl(purchasingViewPath(next), undefined, "replace");
  const tabbed = views.length > 1;
  const tabId = (candidate: PurchasingView) => `${id}-tab-${candidate}`;
  const panelId = `${id}-panel`;
  const queue =
    view === "orders" && orders.ok ? (
      <OrdersQueue
        queue={orders.value}
        orderPage={orderPage}
        demandPage={demandPage}
      />
    ) : view === "exceptions" && (exceptions?.ok || sends?.ok) ? (
      <ExceptionsQueue
        {...(exceptions?.ok ? { queue: exceptions.value } : {})}
        {...(sends?.ok ? { sends: sends.value } : {})}
      />
    ) : view === "receiving" && receiving?.ok ? (
      <>
        <ReceivingQueue queue={receiving.value} />
        <QueuePagination
          page={receivingPage}
          complete={receiving.value.isDone}
          nextCursor={receiving.value.continueCursor}
        />
      </>
    ) : view === "finance" && book?.ok ? (
      <>
        <FinanceBook book={book.value} />
        <QueuePagination
          page={financePage}
          complete={book.value.isDone}
          nextCursor={book.value.continueCursor}
        />
      </>
    ) : view === "mine" && mine.ok ? (
      <QueueList view={view} queue={mine.value} />
    ) : view === "approvals" && assigned.ok ? (
      <QueueList view={view} queue={assigned.value} />
    ) : null;
  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {tabbed ? (
          // Tabs wrap to the content width rather than widen the page.
          <div
            role="tablist"
            aria-label={t("views")}
            className="flex max-w-full min-w-0 flex-wrap gap-1 rounded-lg border border-border bg-raised p-1"
          >
            {views.map((candidate) => (
              <button
                key={candidate}
                id={tabId(candidate)}
                type="button"
                role="tab"
                aria-selected={candidate === view}
                aria-controls={panelId}
                tabIndex={candidate === view ? 0 : -1}
                onKeyDown={moveTabFocus}
                onClick={() => {
                  if (candidate !== view) choose(candidate);
                }}
                className="min-h-touch rounded-md px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-ring aria-selected:bg-surface aria-selected:font-medium aria-selected:shadow-sm dense:min-h-control"
              >
                {navigation(PURCHASING_QUEUES[candidate].labelKey)}
              </button>
            ))}
          </div>
        ) : (
          <h2 className="text-base font-semibold text-text">
            {navigation(PURCHASING_QUEUES[view].labelKey)}
          </h2>
        )}
        <div className="flex flex-wrap gap-2">
          {settingsLink}
          {mine.ok ? (
            <Link
              href={ROUTES.purchasingNewRequest}
              className={buttonVariants()}
              data-testid="new-purchase-request"
            >
              <Plus aria-hidden="true" className="size-4" />
              {t("newRequest")}
            </Link>
          ) : null}
        </div>
      </div>
      {tabbed ? (
        <div
          role="tabpanel"
          id={panelId}
          aria-labelledby={tabId(view)}
          tabIndex={0}
          className="rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
        >
          {queue}
        </div>
      ) : (
        queue
      )}
    </div>
  );
}

function QueueList({
  view,
  queue,
}: {
  readonly view: "mine" | "approvals";
  readonly queue: Extract<Queue, { ok: true }>["value"];
}) {
  const t = useTranslations("Purchasing");
  const locale = useLocale();
  if (queue.items.length === 0)
    return (
      <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">
        {view === "mine" ? t("emptyMine") : t("emptyApprovals")}
      </p>
    );
  return (
    <>
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {queue.items.map((item) => (
          <li key={item.purchaseRequestId}>
            <Link
              href={purchaseRequestPath(item.purchaseRequestId)}
              className="flex min-h-touch items-center gap-3 p-3 hover:bg-raised focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium wrap-anywhere text-text">
                  {item.title}
                </span>
                <span className="mt-1 block text-xs text-muted">
                  <span className="font-mono">{item.number}</span>
                  {" · "}
                  {item.department}
                  {view === "approvals" ? ` · ${item.requesterName}` : null}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <RequestStatusBadge status={item.status} />
                <span className="text-sm text-text tabular-nums">
                  {moneyText(locale, item.totalMinor, item.currency)}
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
      {queue.isDone ? null : (
        <p className="text-xs text-muted">{t("recentOnly")}</p>
      )}
    </>
  );
}
