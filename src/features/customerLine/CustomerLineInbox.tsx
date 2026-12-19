"use client";

import { useQuery } from "@/lib/convex/react";
import { api } from "../../../convex/_generated/api";
import {
  ChevronRight,
  ExternalLink,
  MessageSquare,
  Settings2,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { choiceTargetClassName } from "@/components/ui/CheckboxControl";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { CustomerGate } from "@/features/customers/customerAccess";
import { Link } from "@/i18n/navigation";
import { updateBrowserQuery } from "@/lib/browser/history";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";
import { customerPath, ROUTES } from "@/lib/navigation";
import { useCursorStack } from "@/hooks/useCursorStack";
import {
  CUSTOMER_LINE_PATH,
  CUSTOMER_LINE_SETTINGS_PATH,
  customerLineGroupPath,
  customerLineRefs,
  formatBoundedCount,
  type LineBoundedCount,
  type LineGroup,
  type LineGroupFilter,
  type LinePrimaryConnectionSummary,
  type LineViewer,
} from "./lineApi";
import {
  ConnectionStateBadge,
  GroupStateBadge,
  InviteInstructions,
  lineProfileUrl,
  ProviderDepartureBadge,
  useLineViewer,
} from "./lineShared";

/** Direct entry returns to the customer the inbox was filtered to. */
const backFallback = (customerId?: string) =>
  customerId ? customerPath(customerId) : ROUTES.customers;

const FILTER_VALUES: readonly LineGroupFilter[] = ["needsReply", "pending"];
const filterOf = (value: string | null): LineGroupFilter | undefined =>
  FILTER_VALUES.find((item) => item === value);

export function CustomerLineInbox({
  customerId,
}: {
  readonly customerId?: string;
}) {
  const t = useTranslations("CustomerLine");
  const title = customerId ? t("inboxFilteredTitle") : t("inboxTitle");
  const summary = customerId ? t("inboxFilteredSummary") : t("inboxSummary");

  return (
    <CustomerGate
      loadingLabel={t("loading")}
      frame={
        <PageHeader
          title={title}
          helpText={summary}
          backFallbackHref={backFallback(customerId)}
        />
      }
    >
      <CustomerLineInboxBody
        {...(customerId === undefined ? {} : { customerId })}
      />
    </CustomerGate>
  );
}

function CustomerLineInboxBody({
  customerId,
}: {
  readonly customerId?: string;
}) {
  const t = useTranslations("CustomerLine");
  const { loading, deniedRequestId, viewer } = useLineViewer();
  const title = customerId ? t("inboxFilteredTitle") : t("inboxTitle");
  const summary = customerId ? t("inboxFilteredSummary") : t("inboxSummary");

  if (loading) {
    return (
      <>
        <PageHeader
          title={title}
          helpText={summary}
          backFallbackHref={backFallback(customerId)}
        />
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  }

  if (deniedRequestId !== null) {
    return (
      <>
        <PageHeader
          title={title}
          helpText={summary}
          backFallbackHref={backFallback(customerId)}
        />
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: deniedRequestId }}
        />
      </>
    );
  }

  if (!viewer?.canRead) {
    return (
      <>
        <PageHeader
          title={title}
          helpText={summary}
          backFallbackHref={backFallback(customerId)}
        />
        <Notice
          tone="danger"
          role="alert"
          title={t("accessDeniedTitle")}
          body={t("accessDeniedBody")}
          testId="customer-line-denied"
        />
      </>
    );
  }

  return (
    <CustomerLineInboxContent
      key={customerId ?? "all"}
      viewer={viewer}
      {...(customerId === undefined ? {} : { customerId })}
    />
  );
}

function PrimaryConnectionBanner({
  connection,
  canManageConnection,
}: {
  readonly connection: LinePrimaryConnectionSummary | null | undefined;
  readonly canManageConnection: boolean;
}) {
  const t = useTranslations("CustomerLine");
  if (connection === undefined) return null;

  const settingsAction = canManageConnection ? (
    <Button asChild size="sm" variant="outline">
      <Link href={CUSTOMER_LINE_SETTINGS_PATH}>{t("openSettings")}</Link>
    </Button>
  ) : undefined;

  if (connection === null) {
    return (
      <Notice
        tone="warning"
        title={t("oaMissingTitle")}
        body={t("oaMissingBody")}
        testId="line-oa-missing-notice"
        {...(settingsAction ? { action: settingsAction } : {})}
      />
    );
  }

  if (connection.state === "disconnected") {
    return (
      <Notice
        tone="warning"
        title={t("oaDisconnectedTitle")}
        body={t("oaDisconnectedBody")}
        testId="line-oa-disconnected-notice"
        {...(settingsAction ? { action: settingsAction } : {})}
      />
    );
  }

  if (connection.state === "setup") {
    const rotating = connection.intakeActiveDuringSetup === true;
    return (
      <Notice
        tone="warning"
        title={t(rotating ? "oaSetupRotationTitle" : "oaSetupTitle")}
        body={t(rotating ? "oaSetupRotationBody" : "oaSetupBody")}
        testId="line-oa-setup-notice"
        {...(settingsAction ? { action: settingsAction } : {})}
      />
    );
  }

  return (
    <Panel
      appearance="surface"
      padding="compact"
      className="flex flex-wrap items-center justify-between gap-2"
      data-testid="line-primary-oa-summary"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-text">{connection.name}</span>
          <StatusBadge tone="accent" label={t("primaryAccountBadge")} />
          <ConnectionStateBadge state={connection.state} />
        </div>
        <p className="mt-0.5 font-mono text-xs text-muted">
          {connection.basicId}
        </p>
      </div>
    </Panel>
  );
}

function CustomerLineInboxContent({
  viewer,
  customerId,
}: {
  readonly viewer: LineViewer;
  readonly customerId?: string;
}) {
  const t = useTranslations("CustomerLine");
  // Filters apply to the all-groups list; a customer's list is short.
  // `?filter=` survives Back and refresh; replace mode keeps Back leaving the page.
  const queryParams = useQueryParams();
  const fromUrl = customerId ? undefined : filterOf(queryParams.get("filter"));
  const [filter, setFilter] = useUrlBackedState(fromUrl ?? "", fromUrl);
  const [cursorFilter, setCursorFilter] = useState(filter);
  const pages = useCursorStack();
  if (cursorFilter !== filter) {
    setCursorFilter(filter);
    pages.reset();
  }
  const activeCursor = pages.cursor;
  const activeFilter = customerId ? undefined : filter;

  const connectionOutcome = useQuery(
    customerLineRefs.getPrimaryConnectionSummary,
    {},
  );
  const customerOutcome = useQuery(
    api.customers.catalogue.getCustomer,
    customerId ? { customerId } : "skip",
  );
  const groupsOutcome = useQuery(customerLineRefs.listGroups, {
    ...(customerId ? { customerId } : {}),
    ...(activeFilter ? { filter: activeFilter } : {}),
    ...(activeCursor ? { cursor: activeCursor } : {}),
  });
  const pendingCountOutcome = useQuery(
    customerLineRefs.countPendingGroups,
    customerId ? "skip" : {},
  );

  const connection = connectionOutcome?.ok
    ? connectionOutcome.value
    : undefined;
  const activeCustomer =
    customerOutcome?.ok && customerOutcome.value?.status === "ACTIVE"
      ? customerOutcome.value
      : null;
  const customerUnavailable =
    Boolean(customerId) &&
    customerOutcome !== undefined &&
    activeCustomer === null;
  const loadingGroups = groupsOutcome === undefined;
  const groupsDenied = groupsOutcome !== undefined && !groupsOutcome.ok;
  const groupsPage = groupsOutcome?.ok ? groupsOutcome.value : null;
  const groups = groupsPage?.page ?? [];

  const pendingCount = pendingCountOutcome?.ok
    ? pendingCountOutcome.value
    : undefined;
  const connectionActive = connection?.state === "active";

  const title = customerId ? t("inboxFilteredTitle") : t("inboxTitle");
  const summary = customerId ? t("inboxFilteredSummary") : t("inboxSummary");

  function changeFilter(next: LineGroupFilter | undefined) {
    if (next === filter) return;
    // Cursors belong to one index; a new filter starts on its first page.
    pages.reset();
    setCursorFilter(next);
    setFilter(next);
    updateBrowserQuery(
      (query) => (next ? query.set("filter", next) : query.delete("filter")),
      { mode: "replace" },
    );
  }

  const paginationControls = pages.controls(
    groupsPage?.continueCursor,
    loadingGroups,
  );
  const hasMoreAfterEmptyNeedsReply =
    activeFilter === "needsReply" && Boolean(groupsPage?.continueCursor);

  const emptyAction = hasMoreAfterEmptyNeedsReply ? (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button
        type="button"
        onClick={paginationControls.onNext}
        data-testid="line-groups-check-older"
      >
        {t("needsReplyCheckOlder")}
      </Button>
      <Button
        type="button"
        variant="outline"
        onClick={() => changeFilter(undefined)}
        data-testid="line-groups-show-all"
      >
        {t("filterShowAll")}
      </Button>
    </div>
  ) : activeFilter ? (
    <Button
      type="button"
      variant="outline"
      onClick={() => changeFilter(undefined)}
      data-testid="line-groups-show-all"
    >
      {t("filterShowAll")}
    </Button>
  ) : viewer.canManageGroups && connectionActive && connection.basicId ? (
    <Button asChild variant="outline">
      <a
        href={lineProfileUrl(connection.basicId)}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="line-groups-empty-invite"
      >
        <ExternalLink aria-hidden="true" className="size-4" />
        {t("openBotInLine")}
      </a>
    </Button>
  ) : viewer.canManageConnection && connection !== undefined ? (
    <Button asChild variant="outline">
      <Link
        href={CUSTOMER_LINE_SETTINGS_PATH}
        data-testid="line-groups-empty-settings"
      >
        <Settings2 aria-hidden="true" className="size-4" />
        {t("openSettings")}
      </Link>
    </Button>
  ) : undefined;
  const emptyCopy = hasMoreAfterEmptyNeedsReply
    ? {
        title: t("needsReplyPageEmptyTitle"),
        body: t("needsReplyPageEmptyBody"),
      }
    : activeFilter === "needsReply"
      ? { title: t("needsReplyEmptyTitle"), body: t("needsReplyEmptyBody") }
      : activeFilter === "pending"
        ? { title: t("pendingEmptyTitle"), body: t("pendingEmptyBody") }
        : customerId
          ? { title: t("filteredEmptyTitle"), body: t("filteredEmptyBody") }
          : { title: t("emptyTitle"), body: t("emptyBody") };

  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        helpText={summary}
        backFallbackHref={backFallback(customerId)}
        {...(activeCustomer
          ? {
              meta: (
                <span data-testid="line-inbox-customer-meta">
                  {activeCustomer.code
                    ? `${activeCustomer.code} · ${activeCustomer.name}`
                    : activeCustomer.name}
                </span>
              ),
            }
          : {})}
      >
        {customerId ? (
          <>
            <Button asChild variant="outline">
              <Link
                href={CUSTOMER_LINE_PATH}
                data-testid="line-view-all-groups"
              >
                <MessageSquare aria-hidden="true" className="size-4" />
                {t("viewAllGroups")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={customerPath(customerId)}>{t("viewCustomer")}</Link>
            </Button>
          </>
        ) : null}
        {viewer.canManageConnection ? (
          <Button asChild variant="outline">
            <Link
              href={CUSTOMER_LINE_SETTINGS_PATH}
              data-testid="line-open-settings"
            >
              <Settings2 aria-hidden="true" className="size-4" />
              {t("openSettings")}
            </Link>
          </Button>
        ) : null}
      </PageHeader>

      <PrimaryConnectionBanner
        connection={connection}
        canManageConnection={viewer.canManageConnection}
      />

      {customerUnavailable ? (
        <Notice
          tone="warning"
          title={t("customerSelectionUnavailable")}
          testId="line-customer-unavailable-notice"
        />
      ) : null}

      {!customerUnavailable &&
      viewer.canManageGroups &&
      connectionActive &&
      connection.basicId ? (
        <InviteInstructions
          basicId={connection.basicId}
          showExpanded={Boolean(customerId)}
        />
      ) : null}

      {customerId &&
      !customerUnavailable &&
      viewer.canManageGroups &&
      connectionActive ? (
        <PendingJoins key={customerId} customerId={customerId} />
      ) : null}

      <Notice
        tone="warning"
        title={t("audienceBannerTitle")}
        body={t("audienceBannerBody")}
        testId="line-audience-notice"
      />

      {customerId ? (
        <h2 className="text-base font-semibold text-text">
          {t("customerGroupsTitle")}
        </h2>
      ) : (
        <GroupFilter
          value={filter}
          pendingCount={pendingCount}
          onChange={changeFilter}
        />
      )}

      {loadingGroups ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      ) : groupsDenied ? (
        <LedgerPanelStatus
          state={{
            kind: "DENIED",
            requestId: groupsOutcome.denial.requestId,
          }}
        />
      ) : groups.length === 0 ? (
        <EmptyState
          title={emptyCopy.title}
          body={emptyCopy.body}
          testId="line-groups-empty"
          {...(emptyAction ? { action: emptyAction } : {})}
        />
      ) : (
        <GroupRows
          groups={groups}
          testId="line-groups-list"
          {...(customerId ? { customerId } : {})}
        />
      )}

      <CursorPagination
        {...paginationControls}
        label={title}
        testIdPrefix="line-groups"
      />
    </div>
  );
}

const FILTERS = [
  { value: undefined, label: "filterAll" },
  { value: "needsReply", label: "filterNeedsReply" },
  { value: "pending", label: "filterPending" },
] as const;

function GroupFilter({
  value,
  pendingCount,
  onChange,
}: {
  readonly value: LineGroupFilter | undefined;
  readonly pendingCount: LineBoundedCount | undefined;
  readonly onChange: (next: LineGroupFilter | undefined) => void;
}) {
  const t = useTranslations("CustomerLine");
  const name = useId();
  return (
    <fieldset
      className="flex flex-wrap items-center gap-x-4"
      data-testid="line-groups-filter"
    >
      <legend className="sr-only">{t("filterLabel")}</legend>
      {FILTERS.map((option) => (
        <label key={option.label} className={choiceTargetClassName}>
          <input
            type="radio"
            name={name}
            value={option.value ?? "all"}
            className="size-4 accent-link focus-ring"
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          {t(option.label)}
          {option.value === "pending" && pendingCount?.count ? (
            <span
              className="rounded-full border border-border-strong/45 bg-raised px-2 py-0.5 text-xs font-semibold text-text tabular-nums"
              data-testid="line-pending-count"
            >
              {formatBoundedCount(pendingCount)}
            </span>
          ) : null}
        </label>
      ))}
    </fieldset>
  );
}

function PendingJoins({ customerId }: { readonly customerId: string }) {
  const t = useTranslations("CustomerLine");
  const pages = useCursorStack();
  const cursor = pages.cursor;
  const outcome = useQuery(
    customerLineRefs.listPendingGroups,
    cursor ? { cursor } : {},
  );
  const page = outcome?.ok ? outcome.value : null;

  return (
    <section
      className="space-y-2.5"
      aria-label={t("pendingJoinsTitle")}
      data-testid="line-pending-joins"
    >
      <h2 className="text-base font-semibold text-text">
        {t("pendingJoinsTitle")}
      </h2>
      {outcome === undefined ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      ) : !outcome.ok ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
        />
      ) : page?.page.length ? (
        <>
          <p className="text-sm text-muted">{t("pendingJoinsHint")}</p>
          <GroupRows
            groups={page.page}
            customerId={customerId}
            showReviewJoin
            testId="line-pending-group-list"
          />
        </>
      ) : (
        <p className="text-sm text-muted">{t("pendingJoinsEmpty")}</p>
      )}
      <CursorPagination
        {...pages.controls(page?.continueCursor, outcome === undefined)}
        label={t("pendingJoinsTitle")}
        testIdPrefix="line-pending-joins"
      />
    </section>
  );
}

function GroupRows({
  groups,
  customerId,
  showReviewJoin = false,
  testId,
}: {
  readonly groups: readonly LineGroup[];
  /** Carried into each group link so its Back returns to this customer. */
  readonly customerId?: string;
  readonly showReviewJoin?: boolean;
  readonly testId: string;
}) {
  const t = useTranslations("CustomerLine");
  const format = useFormatter();
  return (
    <ul
      aria-label={t("groupListLabel")}
      data-testid={testId}
      className="divide-y divide-border rounded-lg border border-border bg-surface"
    >
      {groups.map((group) => {
        const edgeClass = group.openQuestions
          ? "border-l-[3px] border-l-link"
          : group.state === "pending"
            ? "border-l-[3px] border-l-badge-pending"
            : "";
        return (
          <li key={group._id}>
            <Link
              href={customerLineGroupPath(group._id, customerId)}
              data-testid={`line-group-link-${group._id}`}
              className={`flex min-h-touch items-center gap-3 px-3.5 py-2.5 hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-link dense:min-h-11 dense:py-2 ${edgeClass}`}
            >
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold wrap-anywhere text-text">
                    {group.name}
                  </span>
                  <GroupStateBadge
                    state={group.state}
                    ignored={
                      group.state === "disconnected" &&
                      !group.customerId &&
                      !group.providerDeparture
                    }
                  />
                  {group.providerDeparture ? (
                    <ProviderDepartureBadge
                      departure={group.providerDeparture}
                    />
                  ) : null}
                  {group.openQuestions ? (
                    <StatusBadge
                      compact
                      tone="accent"
                      label={t("needsReplyCount", {
                        total: formatBoundedCount(group.openQuestions),
                      })}
                    />
                  ) : null}
                </span>
                <span className="block text-xs wrap-anywhere text-muted">
                  {showReviewJoin
                    ? t("reviewJoin")
                    : (group.customerName ?? t("unlinkedCustomer"))}
                  {" · "}
                  <span className="tabular-nums">
                    {t(
                      group.state === "pending" ? "joinedAt" : "lastActivity",
                      {
                        time: format.dateTime(group.lastActivityAt, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }),
                      },
                    )}
                  </span>
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted"
              />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
