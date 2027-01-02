"use client";

import { Truck } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useContext, type ReactNode } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import {
  EntryCounts,
  StandsInForTime,
  useEntryCount,
} from "@/components/shell/entryCounts";
import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { RollingText } from "@/components/ui/RollingText";
import { Skeleton } from "@/components/ui/skeleton";
import { useBusinessClock, useBusinessDate } from "@/hooks/useBusinessClock";
import { clientRef } from "@/lib/convex/clientRef";
import { useQuery_experimental } from "@/lib/convex/react";
import { floorRefs, roadRefs } from "@/lib/convex/stockApi";
import {
  canOpenTarget,
  customersDuePath,
  myCustomerProblemsPath,
  ROUTES,
  type StaticDestinationKey,
} from "@/lib/navigation";
import { navigationIcon } from "@/lib/navigationIcons";
import { cn } from "@/lib/utils";
import { api } from "../../../convex/_generated/api";
import {
  CUSTOMER_LINE_PERMISSION,
  NAVIGATION_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";
import type { QuickMenuKey } from "../../../convex/model/home/quickMenu";
import { isPast } from "../../../convex/model/stock/road";

const dueRef = clientRef(api.customers.due.listDueCustomers);
/** Pages that count what waits for the reader themselves. */
const COUNTED = {
  problems: {
    ref: clientRef(api.customers.problems.waitingCount),
    href: myCustomerProblemsPath(),
  },
  quotations: {
    ref: clientRef(api.sales.reads.waitingCount),
    href: ROUTES.quotations,
  },
  orders: {
    ref: clientRef(api.sales.ordersReads.waitingCount),
    href: ROUTES.orders,
  },
};
const namesRef = clientRef(api.customers.linking.reviewSummary);
const chatsRef = clientRef(api.customerLine.chats.counts);

type Line =
  | "pallets"
  | "jobs"
  | "road"
  | "customers"
  | "chats"
  | keyof typeof COUNTED
  | "approvals";
const PLACE = {
  pallets: "planner.palletFloor",
  jobs: "planner.palletJobs",
  road: "planner.palletJobs",
  customers: "planner.customers",
  chats: "planner.customerLine",
  problems: "planner.customerProblems",
  quotations: "sales.quotations",
  orders: "sales.orders",
  approvals: "hr.approvals",
} as const satisfies Record<Line, StaticDestinationKey>;

/** What a line says: nothing when nothing waits there. */
interface Waits {
  readonly href: string;
  readonly facts: readonly string[];
  readonly late?: string | undefined;
}

/**
 * What waits for the reader, one line per module and only where something
 * does. The pallet counts are the ones the pages behind the lines show. A line
 * the reader may get keeps its room until its count is known, so the tiles
 * under it only move up, once, when nothing waits there.
 */
export function DashboardWaiting({
  available,
  ready,
}: {
  /** The places the reader may open, known before their counts are. */
  readonly available: readonly QuickMenuKey[];
  /** False until the reads are known to be about the signed-in member. */
  readonly ready: boolean;
}) {
  const t = useTranslations("Home.waiting");
  const nav = useTranslations("Navigation");
  const places: readonly string[] = available;
  const stock = useStockWaits(available);
  const road = useRoadWaits(available);
  const customers = useCustomersWait(available);
  const chats = useChatsWait();
  const problems = useCountedWait("problems", available);
  const quotations = useCountedWait("quotations", available);
  const orders = useCountedWait("orders", available);
  const approvals = useApprovalsWait(available);
  const lines: readonly (readonly [Line, string, Waits | "PENDING" | null])[] =
    [
      ["pallets", nav("palletFloor"), stock.pallets],
      ["jobs", nav("palletJobs"), stock.jobs],
      ["road", t("road"), road],
      ["customers", nav("customers"), customers],
      ["chats", nav("customerLine"), chats],
      ["problems", nav("customerProblems"), problems],
      ["quotations", nav("quotations"), quotations],
      ["orders", nav("orders"), orders],
      ["approvals", nav("bar.hr.approvals"), approvals],
    ];
  const rows = lines.flatMap(([line, title, waits]): ReactNode[] => {
    if (waits === null) return [];
    if (waits === "PENDING" || !ready)
      return places.includes(PLACE[line]) ? [<Room key={line} />] : [];
    const { href, facts, late } = waits;
    if (facts.length === 0 && late === undefined) return [];
    const Icon = line === "road" ? Truck : navigationIcon(PLACE[line]);
    return [
      <ListRow
        key={line}
        href={href}
        className="min-h-18"
        leading={
          <Icon aria-hidden="true" className="size-6 shrink-0 text-link" />
        }
        title={<span className="text-lg">{title}</span>}
        facts={
          <span className="text-sm">
            {facts.length === 0 ? null : (
              <RollingText value={facts.join()}>
                {facts.join(" · ")}
              </RollingText>
            )}
            {late === undefined ? null : (
              <>
                {" "}
                <RollingText
                  value={late}
                  className={cn(
                    "font-semibold whitespace-nowrap text-danger",
                    facts.length > 0 && "ml-1",
                  )}
                >
                  {late}
                </RollingText>
              </>
            )}
          </span>
        }
      />,
    ];
  });
  if (rows.length === 0) return null;
  return (
    <section
      data-home-waiting=""
      aria-labelledby="home-waiting-heading"
      className="min-w-0"
    >
      <h2 id="home-waiting-heading" className="sr-only">
        {t("title")}
      </h2>
      <RowList flush>{rows}</RowList>
    </section>
  );
}

/** The room of a line whose count is not known yet. */
function Room() {
  return (
    <li
      aria-hidden="true"
      data-home-waiting-room=""
      className="box-content flex min-h-18 items-center gap-3 px-[var(--row-inset,0.75rem)]"
    >
      <Skeleton className="size-6 rounded-md" />
      <span className="grid flex-1 gap-2">
        <Skeleton className="h-4 w-24 rounded-sm" />
        <Skeleton className="h-3 w-44 rounded-sm" />
      </span>
    </li>
  );
}

/** The grants once they are known, the server's list of places before that. */
function useMayOpen(available: readonly QuickMenuKey[]) {
  const granted = useGrantedPermissions();
  return (key: QuickMenuKey & StaticDestinationKey) =>
    available.includes(key) || canOpenTarget({ key }, granted);
}

/** A count, and as shown: with a plus where the server stopped counting. */
function useCounted() {
  const format = useFormatter();
  return (count: number, more = false) => ({
    count,
    shown: `${format.number(count)}${more ? "+" : ""}`,
  });
}

/** What the start page of the floor and the jobs page count. */
function useStockWaits(available: readonly QuickMenuKey[]): {
  readonly pallets: Waits | "PENDING" | null;
  readonly jobs: Waits | "PENDING" | null;
} {
  const t = useTranslations("Home.waiting");
  const counted = useCounted();
  const { readiness, selectedWarehouseId, organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const may = useMayOpen(available)(PLACE.pallets);
  const loading = readiness.kind === "LOADING";
  const warehouseId =
    may && readiness.kind === "READY_TO_QUERY"
      ? selectedWarehouseId
      : undefined;
  const answer = useQuery_experimental({
    query: floorRefs.today,
    args:
      warehouseId === undefined || today === undefined
        ? "skip"
        : { warehouseId, today },
  });
  const both = (waits: "PENDING" | null) => ({ pallets: waits, jobs: waits });
  if (!may) return both(null);
  if (loading || (warehouseId !== undefined && answer.status === "pending"))
    return both("PENDING");
  if (warehouseId === undefined) return both(null);
  if (answer.status !== "success")
    return {
      pallets: { href: ROUTES.palletFloor, facts: [t("unknown")] },
      jobs: null,
    };
  if (!answer.data.ok) return both(null);
  const { pack, store, load, jobs } = answer.data.value;
  return {
    pallets: {
      href: ROUTES.palletFloor,
      facts: [
        pack.jobs > 0 && t("toPack", counted(pack.jobs, pack.more)),
        store !== null &&
          store.pallets > 0 &&
          t("toStore", counted(store.pallets, store.more)),
        load.pallets > 0 && t("toLoad", counted(load.pallets, load.more)),
      ].filter((fact) => fact !== false),
      late: load.late > 0 ? t("late", counted(load.late)) : undefined,
    },
    jobs: {
      href: ROUTES.palletJobs,
      facts:
        jobs.today > 0 ? [t("leaveToday", counted(jobs.today, jobs.more))] : [],
      // Late jobs are read first: with one of today, all of them were.
      late:
        jobs.late > 0
          ? t("late", counted(jobs.late, jobs.more && jobs.today === 0))
          : undefined,
    },
  };
}

/** What left and should have been at the customer by now. */
function useRoadWaits(
  available: readonly QuickMenuKey[],
): Waits | "PENDING" | null {
  const t = useTranslations("Home.waiting");
  const counted = useCounted();
  const { readiness, selectedWarehouseId, organization } = useWorkspace();
  const clock = useBusinessClock(organization?.timezone);
  const may = useMayOpen(available)(PLACE.road);
  const warehouseId =
    may && readiness.kind === "READY_TO_QUERY"
      ? selectedWarehouseId
      : undefined;
  const answer = useQuery_experimental({
    query: roadRefs.due,
    args:
      warehouseId === undefined || clock === undefined
        ? "skip"
        : { warehouseId, today: clock.today },
  });
  if (!may) return null;
  if (readiness.kind === "LOADING") return "PENDING";
  if (warehouseId === undefined) return null;
  if (answer.status === "pending" || !clock) return "PENDING";
  const href = ROUTES.palletArrival;
  if (answer.status === "error") return { href, facts: [t("unknown")] };
  if (!answer.data.ok) return null;
  const { times, moreAt } = answer.data.value;
  const isLate = (at: number) =>
    isPast(at, clock, organization?.timezone ?? "UTC");
  const late = times.filter(isLate).length;
  // Those that were not read only count when they are late too.
  const more = moreAt !== null && isLate(moreAt);
  return {
    href,
    facts: more && !late ? [t("unknown")] : [],
    late: late > 0 ? t("late", counted(late, more)) : undefined,
  };
}

/** Customers with jobs due, and names on job tickets nobody linked yet. */
function useCustomersWait(
  available: readonly QuickMenuKey[],
): Waits | "PENDING" | null {
  const t = useTranslations("Home.waiting");
  const counted = useCounted();
  const { readiness, organization } = useWorkspace();
  const granted = useGrantedPermissions();
  const today = useBusinessDate(organization?.timezone);
  const mayOpen = useMayOpen(available);
  // Both counts come from warehouse records.
  const may = mayOpen(PLACE.customers) && mayOpen(PLACE.pallets);
  const asks = may && readiness.kind === "READY_TO_QUERY";
  const links = granted.includes(NAVIGATION_PERMISSION.customerManage);
  const due = useQuery_experimental({
    query: dueRef,
    args:
      asks && today !== undefined
        ? { today, summaryOnly: true }
        : ("skip" as const),
  });
  const names = useQuery_experimental({
    query: namesRef,
    args: asks && links ? {} : "skip",
  });
  if (!may) return null;
  if (
    readiness.kind === "LOADING" ||
    (asks &&
      (due.status === "pending" || (links && names.status === "pending")))
  )
    return "PENDING";
  if (!asks) return null;
  if (due.status === "error" || (links && names.status === "error"))
    return { href: ROUTES.customers, facts: [t("unknown")] };
  const list = due.status === "success" && due.data.ok ? due.data.value : null;
  const review =
    names.status === "success" && names.data.ok && names.data.value.canReview
      ? names.data.value
      : null;
  const customers = list?.dueCustomerCount ?? 0;
  const toLink = review?.unresolvedNameCount ?? 0;
  return {
    href: customers > 0 ? customersDuePath() : ROUTES.customerReview,
    facts: [
      customers > 0 && t("due", counted(customers, !list?.complete)),
      toLink > 0 && t("names", counted(toLink, review?.hasMore)),
    ].filter((fact) => fact !== false),
  };
}

/** Customers who wait for an answer in LINE, for whoever may give one. */
function useChatsWait(): Waits | "PENDING" | null {
  const t = useTranslations("Home.waiting");
  const counted = useCounted();
  const granted = useGrantedPermissions();
  const may =
    canOpenTarget({ key: PLACE.chats }, granted) &&
    granted.includes(CUSTOMER_LINE_PERMISSION.send);
  const answer = useQuery_experimental({
    query: chatsRef,
    args: may ? {} : "skip",
  });
  // It is no tile, so the place is known only together with the right.
  if (!may || answer.status === "pending") return null;
  if (answer.status === "error")
    return { href: ROUTES.customerLine, facts: [t("unknown")] };
  if (!answer.data.ok) return null;
  const { count, more } = answer.data.value.needsYou;
  return {
    href: ROUTES.customerLine,
    facts: count > 0 ? [t("approvals", counted(count, more))] : [],
  };
}

/** Problems, quotations or orders that wait for the reader. */
function useCountedWait(
  line: keyof typeof COUNTED,
  available: readonly QuickMenuKey[],
): Waits | "PENDING" | null {
  const t = useTranslations("Home.waiting");
  const counted = useCounted();
  const { authenticated, readiness } = useWorkspace();
  const may = useMayOpen(available)(PLACE[line]);
  const asks = may && authenticated;
  const answer = useQuery_experimental({
    query: COUNTED[line].ref,
    args: asks ? {} : "skip",
  });
  if (!may) return null;
  if (!authenticated) return readiness.kind === "LOADING" ? "PENDING" : null;
  if (answer.status === "pending") return "PENDING";
  if (answer.status === "error")
    return { href: COUNTED[line].href, facts: [t("unknown")] };
  if (!answer.data.ok) return null;
  const { count, more } = answer.data.value;
  return {
    href: COUNTED[line].href,
    facts: count > 0 ? [t("approvals", counted(count, more))] : [],
  };
}

/** The same number as the menu shows beside Approvals. */
function useApprovalsWait(
  available: readonly QuickMenuKey[],
): Waits | "PENDING" | null {
  const t = useTranslations("Home.waiting");
  const hr = useHrAccess();
  const count = useContext(EntryCounts)[PLACE.approvals] ?? 0;
  const shown = useEntryCount(PLACE.approvals);
  // Undefined until the server said, together with the number.
  const asked = useContext(StandsInForTime) !== undefined;
  if (shown !== null)
    return {
      href: ROUTES.hrApprovals,
      facts: [t("approvals", { count, shown })],
    };
  return available.includes(PLACE.approvals) &&
    (hr.status === "LOADING" || !asked)
    ? "PENDING"
    : null;
}
