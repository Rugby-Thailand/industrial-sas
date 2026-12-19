"use client";

import { useQuery_experimental } from "convex/react";
import {
  Bell,
  ChevronRight,
  Package,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import {
  newCatalogueState,
  serializeCatalogueState,
} from "@/features/finishedGoods/catalogueFilters";
import { Link } from "@/i18n/navigation";
import { clientRef } from "@/lib/convex/clientRef";
import { ROUTES } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import {
  sameClerkScope,
  unreadBadgeText,
  type HrUnreadSummary,
  type QuickMenuClerkScope,
} from "../../../convex/model/home/quickMenu";

const queueRef = clientRef(api.finishedGoods.catalogue.homeQueue);

function palletsHref(statuses: string[]) {
  const state = newCatalogueState();
  state.tab = "pallets";
  state.pallets.statuses = statuses;
  return (
    ROUTES.finishedGoods +
    "?fg=" +
    encodeURIComponent(serializeCatalogueState(state))
  );
}
const awaitingHref = palletsHref(["AWAITING_PLACEMENT", "RESERVED"]);
const movingHref = palletsHref(["IN_TRANSIT"]);

function QueueRow({
  href,
  label,
  count,
  Icon,
}: {
  readonly href: string;
  readonly label: string;
  readonly count: string | number;
  readonly Icon: LucideIcon;
}) {
  return (
    <li>
      <Link
        href={href}
        aria-label={[label, count].join(" ")}
        className="flex min-h-touch items-center gap-2.5 rounded-md py-2 text-sm font-medium text-text focus-ring hover:text-link dense:min-h-9 dense:py-1.5"
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1">{label}</span>
        <span className="rounded-full border border-border-strong/45 bg-raised px-2 py-0.5 text-xs font-semibold text-text tabular-nums">
          {count}
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
      </Link>
    </li>
  );
}

export function DashboardWorkQueue({
  clerkScope,
  unreadSummary,
}: {
  readonly clerkScope: QuickMenuClerkScope | null;
  readonly unreadSummary: HrUnreadSummary | null;
}) {
  const t = useTranslations("Home.workQueue");
  const workspace = useWorkspace();
  const warehouse =
    workspace.readiness.kind === "READY_TO_QUERY" &&
    workspace.navigationPermissions.includes(
      NAVIGATION_PERMISSION.storageLayouts,
    )
      ? workspace.warehouses.find((w) => w.id === workspace.selectedWarehouseId)
      : undefined;
  // While the workspace read is pending, subscribe with this tab's stored
  // warehouse so the queue loads alongside it; totals show only once the
  // workspace confirms that warehouse (see the check below).
  const queryWarehouseId =
    workspace.readiness.kind === "READY_TO_QUERY"
      ? warehouse?.id
      : workspace.queryWarehouseId;
  const result = useQuery_experimental({
    query: queueRef,
    args:
      queryWarehouseId && clerkScope
        ? { warehouseId: queryWarehouseId, expectedClerkScope: clerkScope }
        : "skip",
  });
  const value =
    result.status === "success" && result.data.ok ? result.data.value : null;
  const totals =
    warehouse &&
    clerkScope &&
    value?.warehouseId === warehouse.id &&
    sameClerkScope(value.clerkScope, clerkScope)
      ? value
      : null;
  const unread =
    clerkScope &&
    unreadSummary?.linked &&
    sameClerkScope(unreadSummary.clerkScope, clerkScope)
      ? unreadBadgeText(unreadSummary.total)
      : null;
  const warehouseHasWork =
    totals && (totals.awaitingStorage > 0 || totals.moving > 0);
  if (!warehouseHasWork && !unread) return null;
  return (
    <section
      data-home-work-queue=""
      aria-labelledby="home-queue-heading"
      className="min-w-0 self-start rounded-2xl border border-border bg-surface p-3.5 sm:p-4"
    >
      <h2 id="home-queue-heading" className="text-base font-semibold text-text">
        {t("title")}
      </h2>
      {warehouseHasWork && warehouse && (
        <div className="mt-3">
          <h3 className="text-[11px] font-semibold tracking-wider text-muted uppercase">
            {t("warehouse", { name: warehouse.name || warehouse.code })}
          </h3>
          <ul className="divide-y divide-border">
            {totals.awaitingStorage > 0 && (
              <QueueRow
                href={awaitingHref}
                label={t("awaitingStorage")}
                count={totals.awaitingStorage}
                Icon={Package}
              />
            )}
            {totals.moving > 0 && (
              <QueueRow
                href={movingHref}
                label={t("moving")}
                count={totals.moving}
                Icon={Truck}
              />
            )}
          </ul>
        </div>
      )}
      {unread && (
        <div className="mt-3">
          <h3 className="text-[11px] font-semibold tracking-wider text-muted uppercase">
            {t("personal")}
          </h3>
          <ul>
            <QueueRow
              href={ROUTES.hrNotifications}
              label={t("unread")}
              count={unread}
              Icon={Bell}
            />
          </ul>
        </div>
      )}
    </section>
  );
}
