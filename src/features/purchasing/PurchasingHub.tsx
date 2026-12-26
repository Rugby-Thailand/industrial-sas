"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery_experimental, type UseQueryResult } from "@/lib/convex/react";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import { Plus, Settings } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { api } from "../../../convex/_generated/api";
import {
  AUTHORIZATION_DENIAL_CODE,
  TENANT_CONTEXT_DENIAL_CODES,
} from "../../../convex/model/authorization/denialCodes";
import { PROCUREMENT_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import {
  PURCHASING_QUEUES,
  PURCHASING_SETTINGS_PERMISSIONS,
  PURCHASING_VIEWS,
  selectedPurchasingView,
} from "../../../convex/model/procurement/queues";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Notice } from "@/components/ui/Notice";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { EmptyState } from "@/components/ui/EmptyState";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { failureCodeOf } from "@/lib/convex/ledgerState";
import { useGuardedUrl, useQueryParams } from "@/lib/deepLink";
import {
  purchaseRequestPath,
  purchasingViewPath,
  ROUTES,
  type PurchasingView,
} from "@/lib/navigation";
import { useCan } from "@/hooks/useCan";
import { useKeptResult } from "@/hooks/useKeptResult";
import { useQueuePage } from "./useQueuePage";
import { OrdersQueue } from "./OrdersQueue";
import {
  ExceptionsQueue,
  FinanceBook,
  ReceivingQueue,
} from "./ReceivingQueues";
import { RequestStatusBadge } from "./RequestStatusBadge";
import { moneyText } from "./purchaseDraft";

type Queue = FunctionReturnType<typeof api.procurement.requests.listMine>;

/*
 * On a phone the bottom bar has these places, so the page shows only the name
 * of the open one. The sizes are those of the bar's own row in `globals.css`.
 */
const NOT_WITH_BAR = "[@media(width<64rem)_and_(height>30rem)]:hidden";
const WITH_BAR = "hidden [@media(width<64rem)_and_(height>30rem)]:block";

export function PurchasingHub() {
  const { authenticated, readiness } = useWorkspace();
  const t = useTranslations("Purchasing");
  if (!authenticated && readiness.kind !== "LOADING")
    return (
      <LedgerPanelStatus
        state={
          readiness.kind === "READY_TO_QUERY"
            ? { kind: "SIGN_IN_REQUIRED" }
            : readiness
        }
        label={t("loading")}
      />
    );
  return <PurchasingIdentityScope authenticated={authenticated} />;
}

function PurchasingIdentityScope({
  authenticated,
}: {
  authenticated: boolean;
}) {
  const { isLoaded, orgId, userId, sessionId } = useAuth();
  if (!orgId || !userId || !sessionId)
    return (
      <LedgerPanelStatus
        state={{ kind: isLoaded ? "SIGN_IN_REQUIRED" : "LOADING" }}
      />
    );
  return (
    <HubContent
      key={JSON.stringify([orgId, userId, sessionId])}
      authenticated={authenticated}
    />
  );
}

function useQueueQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
) {
  const result = useQuery_experimental({ query, args });
  return args === "skip" ? undefined : result;
}

function queueNotice(
  result: UseQueryResult<{ ok: boolean; requestId: string }> | undefined,
  label: string,
) {
  if (result?.status === "pending")
    return <LedgerPanelStatus state={{ kind: "LOADING" }} label={label} />;
  if (result?.status === "error")
    return (
      <LedgerPanelStatus
        state={{ kind: "ERROR", code: failureCodeOf(result.error) }}
      />
    );
  if (result?.status === "success" && !result.data.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: result.data.requestId }}
      />
    );
  return null;
}

function isRevalidating<T extends { ok: boolean }>(
  result: UseQueryResult<T> | undefined,
) {
  if (result?.status === "pending") return true;
  if (result?.status !== "error") return false;
  const code = failureCodeOf(result.error);
  return (
    code !== AUTHORIZATION_DENIAL_CODE &&
    !(TENANT_CONTEXT_DENIAL_CODES as readonly string[]).includes(code)
  );
}

function queueOutcome<T>(result: UseQueryResult<T> | undefined) {
  return result?.status === "success" ? result.data : undefined;
}

function HubContent({ authenticated }: { authenticated: boolean }) {
  const t = useTranslations("Purchasing");
  const navigation = useTranslations("Navigation");
  const id = useId();
  const accessRead = useQueueQuery(
    api.procurement.requests.access,
    authenticated ? {} : "skip",
  );
  const access = queueOutcome(accessRead);
  const params = useQueryParams();
  const openUrl = useGuardedUrl();
  const grants = access?.ok ? access.value.permissions : [];
  const hasGrant = (code: string) => grants.includes(code);
  const canCreateRequest = useCan("purchaseRequestsOwn", "create");
  const views = PURCHASING_VIEWS.filter((candidate) =>
    PURCHASING_QUEUES[candidate].permissions.some(hasGrant),
  );
  const requested = params.get("view");
  const [selection, setSelection] = useState<{
    requested: string | null;
    view: PurchasingView | undefined;
  }>();
  const previous =
    selection?.requested === requested ? selection.view : undefined;
  // Keep the URL-less default while it is still permitted. An explicit view wins.
  const view = selectedPurchasingView(views, requested ?? previous ?? null);
  const checkingAccess = !authenticated || isRevalidating(accessRead);
  if (
    !checkingAccess &&
    (selection?.requested !== requested || selection.view !== view)
  )
    setSelection({ requested, view });
  const configures = PURCHASING_SETTINGS_PERMISSIONS.some(hasGrant);

  // Keep paging state in the hub so leaving a queue only stops its subscription.
  const orderPage = useQueuePage<"ACTIONABLE" | "COMPLETED" | "ALL">(
    "ACTIONABLE",
  );
  const demandPage = useQueuePage<"ORDERABLE" | "BLOCKED" | "ALL">("ORDERABLE");
  const receivingPage = useQueuePage("receiving");
  const financePage = useQueuePage("finance");
  const mineRead = useQueueQuery(
    api.procurement.requests.listMine,
    view === "mine" ? {} : "skip",
  );
  const assignedRead = useQueueQuery(
    api.procurement.approvals.listAssigned,
    view === "approvals" ? {} : "skip",
  );
  const ordersRead = useQueueQuery(
    api.procurement.orders.listQueue,
    view === "orders"
      ? {
          includeSuppliers: false,
          ordersFilter: orderPage.filter,
          ...(orderPage.cursor ? { ordersCursor: orderPage.cursor } : {}),
          demandFilter: demandPage.filter,
          ...(demandPage.cursor ? { demandCursor: demandPage.cursor } : {}),
        }
      : "skip",
  );
  // While a filter or page loads, the buyer's queue keeps its last answer.
  const keptOrders = useKeptResult(
    ordersRead?.status === "success" && ordersRead.data.ok
      ? ordersRead.data.value
      : undefined,
    view !== "orders" ||
      !authenticated ||
      !access?.ok ||
      ordersRead?.status === "error" ||
      (ordersRead?.status === "success" && !ordersRead.data.ok)
      ? null
      : "orders",
    JSON.stringify([
      orderPage.filter,
      orderPage.cursor ?? null,
      demandPage.filter,
      demandPage.cursor ?? null,
    ]),
  );
  const receivingRead = useQueueQuery(
    api.procurement.receipts.listReceiving,
    view === "receiving"
      ? receivingPage.cursor
        ? { cursor: receivingPage.cursor }
        : {}
      : "skip",
  );
  const exceptionsRead = useQueueQuery(
    api.procurement.receipts.listExceptions,
    view === "exceptions" && hasGrant(PROCUREMENT_PERMISSION.sourcingManage)
      ? {}
      : "skip",
  );
  const sendsRead = useQueueQuery(
    api.procurement.dispatch.listExceptions,
    view === "exceptions" && hasGrant(PROCUREMENT_PERMISSION.orderRelease)
      ? {}
      : "skip",
  );
  const bookRead = useQueueQuery(
    api.procurement.finance.list,
    view === "finance"
      ? financePage.cursor
        ? { cursor: financePage.cursor }
        : {}
      : "skip",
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
  const keepOrders =
    view === "orders" || (checkingAccess && previous === "orders");
  const accessNotice = !authenticated ? (
    <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
  ) : checkingAccess ? (
    queueNotice(accessRead, t("loading"))
  ) : null;
  if (view === undefined && !keepOrders)
    return (
      accessNotice ??
      (configures ? (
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
      ))
    );
  // Switching queues replaces the hub entry, so Back still leaves the hub.
  const choose = (next: PurchasingView) =>
    openUrl(purchasingViewPath(next), undefined, "replace");
  const tabbed = views.length > 1;
  // The bar needs two places and leaves the exceptions to the menu.
  const barred = views.filter((name) => name !== "exceptions").length > 1;
  const mine = queueOutcome(mineRead);
  const assigned = queueOutcome(assignedRead);
  const orders = queueOutcome(ordersRead);
  const receiving = queueOutcome(receivingRead);
  const book = queueOutcome(bookRead);
  const exceptions = queueOutcome(exceptionsRead);
  const sends = queueOutcome(sendsRead);
  const loadingLabel = t("loading");
  const reads = {
    mine: mineRead,
    approvals: assignedRead,
    orders: ordersRead,
    receiving: receivingRead,
    finance: bookRead,
  };
  const queue =
    keepOrders &&
    (orders?.ok || checkingAccess || isRevalidating(ordersRead)) ? (
      <OrdersQueue
        queue={keptOrders.data}
        updating={keptOrders.stale}
        unavailable={accessNotice ?? queueNotice(ordersRead, loadingLabel)}
        orderPage={orderPage}
        demandPage={demandPage}
      />
    ) : view === "exceptions" ? (
      <div className="space-y-3">
        {queueNotice(exceptionsRead, loadingLabel)}
        {sendsRead?.status === "pending" && exceptionsRead?.status === "pending"
          ? null
          : queueNotice(sendsRead, loadingLabel)}
        {exceptions?.ok || sends?.ok ? (
          <ExceptionsQueue
            {...(exceptions?.ok ? { queue: exceptions.value } : {})}
            {...(sends?.ok ? { sends: sends.value } : {})}
          />
        ) : null}
      </div>
    ) : view === "receiving" && receiving?.ok ? (
      <>
        <ReceivingQueue queue={receiving.value} />
        <CursorPagination
          {...receivingPage.paginationProps(
            receiving.value.continueCursor,
            receiving.value.isDone,
          )}
        />
      </>
    ) : view === "finance" && book?.ok ? (
      <>
        <FinanceBook book={book.value} />
        <CursorPagination
          {...financePage.paginationProps(
            book.value.continueCursor,
            book.value.isDone,
          )}
        />
      </>
    ) : view === "mine" && mine?.ok ? (
      <QueueList view={view} queue={mine.value} />
    ) : view === "approvals" && assigned?.ok ? (
      <QueueList view={view} queue={assigned.value} />
    ) : view === undefined ? (
      accessNotice
    ) : (
      queueNotice(reads[view], loadingLabel)
    );
  return (
    <div className="max-w-4xl space-y-4">
      {view === undefined ? null : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {tabbed ? (
            <TabList
              id={id}
              label={t("views")}
              value={view}
              onValueChange={choose}
              onePanel
              {...(barred ? { className: NOT_WITH_BAR } : {})}
              tabs={views.map((candidate) => ({
                value: candidate,
                label: navigation(PURCHASING_QUEUES[candidate].labelKey),
              }))}
            />
          ) : null}
          {tabbed && !barred ? null : (
            <h2
              className={cn(
                "text-base font-semibold text-text",
                tabbed && WITH_BAR,
              )}
            >
              {navigation(PURCHASING_QUEUES[view].labelKey)}
            </h2>
          )}
          <div className="flex flex-wrap gap-2">
            {settingsLink}
            {canCreateRequest ? (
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
      )}
      <div
        {...(tabbed && view
          ? { ...tabPanelProps(id, view, { shared: true }), tabIndex: 0 }
          : {})}
        className="rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
      >
        {queue}
      </div>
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
      <EmptyState
        title={view === "mine" ? t("emptyMine") : t("emptyApprovals")}
      />
    );
  return (
    <>
      <RowList>
        {queue.items.map((item) => (
          <ListRow
            key={item.purchaseRequestId}
            href={purchaseRequestPath(item.purchaseRequestId)}
            title={item.title}
            facts={
              <>
                <span className="font-mono">{item.number}</span>
                {` · ${item.department}`}
                {view === "approvals" ? ` · ${item.requesterName}` : null}
              </>
            }
            value={moneyText(locale, item.totalMinor, item.currency)}
            status={<RequestStatusBadge status={item.status} />}
          />
        ))}
      </RowList>
      {queue.isDone ? null : (
        <p className="text-xs text-muted">{t("recentOnly")}</p>
      )}
    </>
  );
}
