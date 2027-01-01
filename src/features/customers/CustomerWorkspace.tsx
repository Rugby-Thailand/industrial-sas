"use client";

import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { useAuth } from "@clerk/nextjs";
import { SectionCard } from "@/components/ui/SectionCard";
import { useQuery } from "@/lib/convex/react";
import { Images, List, PencilLine, Phone, Warehouse } from "lucide-react";
import { NextIntlClientProvider, useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { SelectControl } from "@/components/ui/SelectControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TabNav, tabClassName } from "@/components/ui/Tabs";
import { Link } from "@/i18n/navigation";
import {
  useGuardedUrl,
  useQueryParams,
  useUrlBackedState,
} from "@/lib/deepLink";
import {
  customerEditPath,
  customerJobScanPath,
  customerWorkspacePath,
  readCustomerWorkspaceUrl,
  ROUTES,
  type CustomerWorkspaceSection,
  type CustomerWorkspaceUrlState,
} from "@/lib/navigation";
import { formatBoundedCount } from "@/lib/boundedCount";
import { customerJobRecordsPath } from "@/lib/customerJobRecordsPath";
import { warehouseLabel } from "@/lib/workspace/workspace";
import { CustomerWriteSession, CustomerGate } from "./customerAccess";
import { CustomerAliasesCard, LifecycleAction } from "./CustomerDetail";
import { CustomerLineEntry } from "./CustomerLineEntry";
import { CustomerRegistration } from "./CustomerProfileCards";
import { ActivityCard } from "./CustomerActivity";
import { CustomerAddMenu } from "./CustomerAddMenu";
import { ComplaintsCard, useOpenComplaints } from "./CustomerComplaints";
import { ContainersCard } from "./CustomerContainers";
import { CustomerDirectory } from "./CustomerDirectory";
import { CustomerDocuments } from "./CustomerDocuments";
import { DefaultSiteCard, PlacesCards } from "./CustomerPlaces";
import { RequirementsAlert, RequirementsCard } from "./CustomerRequirements";
import {
  CustomerWarehouseSection,
  type Workspace,
} from "./CustomerWarehouseSection";
import { DueCard, KeptCard, ShippedOnTimeCard } from "./CustomerWorkCards";
import { answered } from "./customerRecords";
import type { CustomerDetailRow } from "./customerTypes";
import {
  RequirementsEditors,
  useRequirementsEditor,
} from "./RequirementsEditors";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useSheetsOff } from "@/hooks/useSheetsOff";

const SECTIONS = [
  "overview",
  "jobs",
  "products",
  "documents",
  "details",
] as const;
const PARAMS = ["section", "warehouse", "filter"] as const;

function workspaceHref(
  customerId: string,
  state: CustomerWorkspaceUrlState,
  query: string,
  hash: string,
) {
  const [path, search] = customerWorkspacePath(customerId, state).split("?");
  const current = new URLSearchParams(query);
  const next = new URLSearchParams(search);
  for (const param of PARAMS) {
    const value = next.get(param);
    if (value) current.set(param, value);
    else current.delete(param);
  }
  const serialized = current.toString();
  return `${path}${serialized ? `?${serialized}` : ""}${hash}`;
}

export function CustomerWorkspace({
  customerId,
  creditLimit,
}: {
  readonly customerId: string;
  /** Sales' card, which shows itself to the Price approver only. */
  readonly creditLimit?: ReactNode;
}) {
  const t = useTranslations("Customers");
  return (
    <CustomerGate
      loadingLabel={t("loadingCustomer")}
      frame={
        <PageHeader
          title={t("detailTitle")}
          backFallbackHref={ROUTES.customers}
        />
      }
    >
      <CustomerWriteSession>
        <CustomerWorkspaceQuery
          key={customerId}
          customerId={customerId}
          creditLimit={creditLimit}
        />
      </CustomerWriteSession>
    </CustomerGate>
  );
}

function CustomerWorkspaceQuery({
  customerId,
  creditLimit,
}: {
  readonly customerId: string;
  readonly creditLimit: ReactNode;
}) {
  const t = useTranslations("Customers");
  const params = useQueryParams();
  const query = params.toString();
  const requested = readCustomerWorkspaceUrl(params, {
    canViewWarehouseData: true,
  });
  const [selection] = useUrlBackedState(query, requested);
  const outcome = useQuery(api.customers.catalogue.getCustomer, { customerId });
  const customerMissing =
    outcome !== undefined && (!outcome.ok || !outcome.value);
  const shellOutcome = useQuery(
    api.customers.workspace.getCustomerWorkspace,
    customerMissing
      ? "skip"
      : {
          customerId,
          includePendingReview: false,
          ...(selection.warehouse === "all"
            ? {}
            : { warehouseId: selection.warehouse }),
          // Documents only needs the linked-jobs count, not the full overview rollup.
          ...(selection.section === "overview"
            ? {}
            : selection.section === "documents"
              ? { includeOverview: false, includeLinkedJobsCount: true }
              : { includeOverview: false }),
        },
  );
  if (outcome?.ok && outcome.value)
    return (
      <WorkspaceContent
        customer={outcome.value}
        selection={selection}
        shellOutcome={shellOutcome}
        creditLimit={creditLimit}
      />
    );
  return (
    <>
      <PageHeader
        title={outcome?.ok ? t("notFoundTitle") : t("detailTitle")}
        backFallbackHref={ROUTES.customers}
      />
      {outcome === undefined ? (
        <LedgerPanelStatus
          state={{ kind: "LOADING" }}
          label={t("loadingCustomer")}
        />
      ) : outcome.ok ? (
        <Notice
          tone="warning"
          title={t("notFoundTitle")}
          body={t("notFoundBody")}
          testId="customer-not-found"
        />
      ) : (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
        />
      )}
    </>
  );
}

function WorkspaceContent({
  customer,
  selection,
  shellOutcome,
  creditLimit,
}: {
  readonly creditLimit: ReactNode;
  readonly customer: CustomerDetailRow;
  readonly selection: CustomerWorkspaceUrlState;
  readonly shellOutcome: ReturnType<
    typeof useQuery<typeof api.customers.workspace.getCustomerWorkspace>
  >;
}) {
  const t = useTranslations("Customers");
  const profileText = useTranslations("CustomerProfile");
  const { orgId, userId } = useAuth();
  const allowUpdate = useCan("customers", "update");
  const allowArchive = useCan("customers", "delete");
  const canReadRecords = useCan("scanRecords", "read");
  const workspace = useWorkspace();
  const params = useQueryParams();
  const query = params.toString();
  const customerId = customer.customerId;
  // Keep the current view in place until Next commits its browser entry.
  // A control rendered ahead of a push could replace the still-current entry
  // or push a destination before the new section becomes a Back step.
  const [changingUrl, setChangingUrl] = useUrlBackedState(query, false);
  const shell = shellOutcome?.ok ? shellOutcome.value : undefined;
  const access = shell?.access;
  const showWarehouse = access?.canViewWarehouseData === true;
  const canViewWarehouseHint =
    access?.canViewWarehouseData ??
    workspace.navigationPermissions.includes(
      NAVIGATION_PERMISSION.storageLayouts,
    );
  const normalized = readCustomerWorkspaceUrl(params, {
    canViewWarehouseData: access?.canViewWarehouseData !== false,
  });
  const state = access?.canViewWarehouseData === false ? normalized : selection;
  const section = state.section;
  // The scan page opens in the warehouse shown here, or else in the chosen one.
  const sheetsOff = useSheetsOff(
    workspace.warehouses.some(({ id }) => id === state.warehouse)
      ? state.warehouse
      : undefined,
  );
  const navigate = useGuardedUrl();
  const canonicalHref = workspaceHref(customerId, normalized, query, "");
  const canonicalQuery = canonicalHref.split("?")[1] ?? "";
  const directorySearch = useRef<HTMLInputElement>(null);
  const contact = useSectionTarget(section);
  const rules = useSectionTarget(section);

  const archived = customer.status === "ARCHIVED";
  const canEdit = allowUpdate && !archived;
  // Dates and hours are the organisation's, not the device's.
  const locale = useLocale();
  const timezone =
    shell?.timezone ?? workspace.organization?.timezone ?? undefined;
  const today = useBusinessDate(timezone);
  // What each card shows is read with the tab it is on.
  const profile = section === "overview" || section === "details";
  const record = { customerId };
  const onProfile = profile ? record : "skip";
  // Undefined while a list is not known; an empty one is empty for sure.
  const requirementsOutcome = useQuery(
    api.customers.requirements.getCustomerRequirements,
    record,
  );
  const requirements = answered(requirementsOutcome);
  const places = answered(
    useQuery(api.customers.places.getCustomerPlaces, onProfile),
  );
  const complaintsOutcome = useQuery(
    api.customers.records.listCustomerComplaints,
    onProfile,
  );
  const complaints = answered(complaintsOutcome);
  const containersOutcome = useQuery(
    api.customers.records.listCustomerContainers,
    onProfile,
  );
  const containers = answered(containersOutcome);
  const scope =
    state.warehouse === "all"
      ? record
      : { ...record, warehouseId: state.warehouse };
  const work = answered(
    useQuery(
      api.customers.due.getCustomerWork,
      section === "overview" && canViewWarehouseHint && today
        ? { ...scope, today }
        : "skip",
    ),
  );
  const activity = answered(
    useQuery(
      api.customers.activity.getCustomerActivity,
      section === "overview" ? scope : "skip",
    ),
  );
  const linkedJobs = shell?.rollup?.linkedJobs ?? shell?.linkedJobsCount;
  const editor = useRequirementsEditor();
  const openComplaints = useOpenComplaints({
    customerId,
    complaints,
    canEdit,
    today,
  });

  useEffect(() => {
    if (access && !changingUrl && canonicalQuery !== query)
      navigate(
        `${canonicalHref}${window.location.hash}`,
        () => setChangingUrl(true),
        "replace",
      );
  }, [
    access,
    canonicalHref,
    canonicalQuery,
    changingUrl,
    navigate,
    query,
    setChangingUrl,
  ]);

  function chooseSection(
    next: CustomerWorkspaceSection,
    filter: CustomerWorkspaceUrlState["filter"] = "all",
    after?: () => void,
  ) {
    contact.stopWaiting();
    rules.stopWaiting();
    const value = { section: next, filter, warehouse: state.warehouse };
    if (changingUrl || (next === section && filter === state.filter)) return;
    navigate(
      workspaceHref(customerId, value, query, window.location.hash),
      () => {
        after?.();
        setChangingUrl(true);
      },
    );
  }

  function chooseWarehouse(warehouse: string) {
    if (changingUrl || warehouse === state.warehouse) return;
    const value = { ...state, section, warehouse };
    navigate(
      workspaceHref(customerId, value, query, window.location.hash),
      () => setChangingUrl(true),
      "replace",
    );
  }

  function chooseFilter(filter: CustomerWorkspaceUrlState["filter"]) {
    if (changingUrl || filter === state.filter) return;
    const value = { ...state, section: "jobs" as const, filter };
    navigate(
      workspaceHref(customerId, value, query, window.location.hash),
      () => setChangingUrl(true),
    );
  }

  /** Moves to a card that Overview shows, from whichever tab is open. */
  function reveal(target: ReturnType<typeof useSectionTarget>) {
    if (!target.focus())
      chooseSection("overview", "all", () => target.focusOnceShown("overview"));
  }

  const warehouseSection = (
    <CustomerWarehouseSection
      key={JSON.stringify([customerId, state.warehouse, state.filter, section])}
      customerId={customerId}
      shell={shell}
      loading={shellOutcome === undefined}
      section={section}
      warehouse={state.warehouse}
      filter={state.filter}
      onSection={chooseSection}
      onFilter={chooseFilter}
      stock={work?.stock}
      complaints={openComplaints.rows}
    />
  );
  const requirementsCard = requirements !== undefined && (
    <RequirementsCard
      requirements={requirements}
      canEdit={canEdit}
      onEdit={editor.edit}
      onAssist={() => editor.assist()}
      onCompare={editor.assist}
      cardRef={rules.ref}
    />
  );
  const page = (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(12rem,16rem)_minmax(0,1fr)]">
      <CustomerDirectory
        key={`${orgId}:${userId}`}
        scope={`customers:${orgId ?? "null"}:${userId ?? "anonymous"}`}
        currentId={customerId}
        warehouse={state.warehouse}
        searchRef={directorySearch}
        navigating={changingUrl}
      />
      <div className="min-w-0 space-y-4">
        <div className="rounded-lg border border-border bg-surface px-4 pt-4">
          <PageHeader
            title={customer.name}
            leading={
              <EntityAvatar
                shape="company"
                name={customer.name}
                seed={customer.code}
              />
            }
            backFallbackHref={ROUTES.customers}
            meta={
              <>
                <span className="font-mono">{customer.code}</span>
                <StatusBadge
                  tone={archived ? "muted" : "success"}
                  label={t(archived ? "statusArchived" : "statusActive")}
                />
                <span>{customer.deliveryAddress?.province}</span>
              </>
            }
          >
            <div inert={changingUrl} className="contents">
              <CustomerLineEntry customerId={customerId} />
              {showWarehouse && access?.canScan && !archived && !sheetsOff ? (
                <Button asChild>
                  <Link
                    href={customerJobScanPath(
                      customerId,
                      workspace.warehouses.some(
                        ({ id }) => id === state.warehouse,
                      )
                        ? state.warehouse
                        : undefined,
                    )}
                    onNavigate={() => {
                      if (
                        workspace.warehouses.some(
                          ({ id }) => id === state.warehouse,
                        )
                      )
                        workspace.selectWarehouse(state.warehouse);
                    }}
                  >
                    <ScanIcon aria-hidden="true" className="size-4" />
                    {t("workspace.scan")}
                  </Link>
                </Button>
              ) : null}
              {customer.contact ? (
                <Button variant="outline" onClick={() => reveal(contact)}>
                  <Phone aria-hidden="true" className="size-4" />
                  {t("workspace.contact")}
                </Button>
              ) : null}
              {canEdit ? (
                <CustomerAddMenu
                  customerId={customerId}
                  today={today}
                  onAddRequirements={
                    requirements === null ? editor.edit : undefined
                  }
                />
              ) : null}
              <Button
                variant="outline"
                className="hidden lg:inline-flex"
                onClick={() => directorySearch.current?.focus()}
              >
                <List aria-hidden="true" className="size-4" />
                {t("workspace.allCustomers")}
              </Button>
              <Button asChild variant="outline" className="lg:hidden">
                <Link href={ROUTES.customers}>
                  {t("workspace.allCustomers")}
                </Link>
              </Button>
              {canEdit ? (
                <Button asChild variant="outline">
                  <Link href={customerEditPath(customerId)}>
                    <PencilLine aria-hidden="true" className="size-4" />
                    {t("edit")}
                  </Link>
                </Button>
              ) : null}
              {allowArchive ? <LifecycleAction customer={customer} /> : null}
            </div>
          </PageHeader>
        </div>

        {archived ? (
          <Notice
            tone="muted"
            title={t("archivedNotice")}
            {...(allowArchive ? { body: t("archivedNoticeBody") } : {})}
          />
        ) : null}
        {requirements ? (
          <RequirementsAlert
            requirements={requirements}
            onSeeAll={() => reveal(rules)}
          />
        ) : null}

        <div inert={changingUrl} aria-busy={changingUrl} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <TabNav
              value={section}
              // Too narrow for tabs and picker together: the picker wraps
              // below instead of squeezing the tabs out of view.
              className="flex-[1_0_auto]"
              aria-label={t("workspace.sections")}
            >
              {(showWarehouse
                ? SECTIONS
                : (["overview", "documents", "details"] as const)
              ).map((item) => {
                const selected =
                  item === section ||
                  (section === "stock" && item === "products");
                return (
                  <button
                    key={item}
                    type="button"
                    className={tabClassName(selected)}
                    aria-current={selected ? "page" : undefined}
                    onClick={() => chooseSection(item)}
                  >
                    {t(`workspace.${item}`)}
                  </button>
                );
              })}
            </TabNav>
            {showWarehouse && shell ? (
              <WarehouseScope
                shell={shell}
                warehouse={state.warehouse}
                onChange={chooseWarehouse}
              />
            ) : null}
          </div>

          {shellOutcome && !shellOutcome.ok ? (
            <LedgerPanelStatus
              state={{
                kind: "DENIED",
                requestId: shellOutcome.denial.requestId,
              }}
            />
          ) : null}
          {showWarehouse && shell && !shell.scopeAvailable ? (
            <Notice
              tone="warning"
              title={t("workspace.scopeUnavailable")}
              body={t("workspace.scopeUnavailableBody")}
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => chooseWarehouse("all")}
                >
                  {t("workspace.allWarehouses")}
                </Button>
              }
            />
          ) : null}
          {section === "overview" ? (
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <div className="min-w-0 space-y-4">
                {work?.stock && today ? (
                  <DueCard
                    stock={work.stock}
                    complete={work.complete}
                    customerId={customerId}
                    today={today}
                  />
                ) : null}
                {work?.stock ? <KeptCard kept={work.stock.kept} /> : null}
                {warehouseSection}
                {activity ? (
                  <ActivityCard
                    events={activity}
                    customerId={customerId}
                    canEdit={canEdit}
                  />
                ) : null}
              </div>
              <div className="min-w-0 space-y-4">
                {requirements ? requirementsCard : null}
                {creditLimit}
                {places ? (
                  <DefaultSiteCard
                    places={places}
                    timezone={timezone}
                    instructions={customer.notes}
                    onSeeAll={() => chooseSection("details")}
                    contactRef={contact.ref}
                  />
                ) : null}
                {work?.shipped ? (
                  <ShippedOnTimeCard shipped={work.shipped} />
                ) : null}
                {containers ? (
                  <ContainersCard
                    hideEmpty
                    customerId={customerId}
                    containers={containers}
                    canEdit={canEdit}
                  />
                ) : null}
              </div>
              {openComplaints.sheet}
            </div>
          ) : section === "details" ? (
            <div className="grid items-start gap-4 xl:grid-cols-2">
              <div className="min-w-0 space-y-4">
                {requirementsCard}
                <CardLoading outcome={requirementsOutcome} />
                {places ? (
                  <PlacesCards
                    customerId={customerId}
                    places={places}
                    timezone={timezone}
                    canEdit={canEdit}
                    contactRef={contact.ref}
                  />
                ) : null}
                {customer.notes ? (
                  <SectionCard title={t("workspace.deliveryInstructions")}>
                    <p className="text-sm wrap-anywhere whitespace-pre-line">
                      {customer.notes}
                    </p>
                  </SectionCard>
                ) : null}
              </div>
              <div className="min-w-0 space-y-4">
                <CustomerRegistration
                  customer={customer}
                  canManage={allowUpdate}
                />
                {showWarehouse ? (
                  <CustomerAliasesCard
                    customerId={customerId}
                    canEdit={canEdit}
                  />
                ) : null}
                {complaints ? (
                  <ComplaintsCard
                    customerId={customerId}
                    complaints={complaints}
                    canEdit={canEdit}
                    today={today}
                  />
                ) : null}
                <CardLoading outcome={complaintsOutcome} />
                {containers ? (
                  <ContainersCard
                    customerId={customerId}
                    containers={containers}
                    canEdit={canEdit}
                  />
                ) : null}
                <CardLoading outcome={containersOutcome} />
              </div>
            </div>
          ) : section === "documents" ? (
            <CustomerDocuments
              customerId={customerId}
              canEdit={canEdit}
              onReadRequirements={editor.assist}
              ticketPhotos={
                canReadRecords && linkedJobs?.count ? (
                  <Button asChild variant="ghost">
                    <Link
                      href={customerJobRecordsPath({
                        customerId,
                        warehouseId:
                          state.warehouse === "all"
                            ? undefined
                            : state.warehouse,
                      })}
                      prefetch={false}
                    >
                      <Images aria-hidden="true" />
                      {profileText("documents.ticketPhotos", {
                        total: formatBoundedCount({
                          count: linkedJobs.count,
                          more: !linkedJobs.complete,
                        }),
                      })}
                    </Link>
                  </Button>
                ) : null
              }
            />
          ) : (
            warehouseSection
          )}
        </div>
        {canEdit && requirements !== undefined ? (
          <RequirementsEditors
            editor={editor}
            customerId={customerId}
            requirements={requirements}
          />
        ) : null}
      </div>
    </div>
  );
  return (
    <NextIntlClientProvider
      locale={locale}
      {...(timezone === undefined ? {} : { timeZone: timezone })}
    >
      {page}
    </NextIntlClientProvider>
  );
}

/** Holds a card's place until what it shows is known. */
function CardLoading({ outcome }: { readonly outcome: unknown }) {
  return outcome === undefined ? (
    <LedgerPanelStatus state={{ kind: "LOADING" }} />
  ) : null;
}

/** A card to move focus to, now or once the tab it is on has loaded it. */
function useSectionTarget(section: CustomerWorkspaceSection) {
  const node = useRef<HTMLDivElement | null>(null);
  const waiting = useRef<CustomerWorkspaceSection | null>(null);
  const ref = useCallback(
    (next: HTMLDivElement | null) => {
      node.current = next;
      if (!next || waiting.current !== section) return;
      waiting.current = null;
      next.focus();
    },
    [section],
  );
  // The tab was left before it had the card: another tab's card, or this one
  // much later, must not take the focus.
  useEffect(
    () => () => {
      if (waiting.current === section) waiting.current = null;
    },
    [section],
  );
  return {
    ref,
    /** False when the card is not on this tab. */
    focus: () => {
      node.current?.focus();
      return node.current !== null;
    },
    focusOnceShown: (on: CustomerWorkspaceSection) => {
      waiting.current = on;
    },
    /** The person went somewhere else instead. */
    stopWaiting: () => {
      waiting.current = null;
    },
  };
}

function WarehouseScope({
  shell,
  warehouse,
  onChange,
}: {
  readonly shell: Workspace;
  readonly warehouse: string;
  readonly onChange: (warehouse: string) => void;
}) {
  const t = useTranslations("Customers.workspace");
  return (
    <div className="my-1 w-60 max-md:w-full">
      <SelectControl
        label={t("warehouse")}
        placeholder={t("warehouse")}
        emptyLabel={t("allWarehouses")}
        value={warehouse}
        onValueChange={onChange}
        leadingIcon={<Warehouse className="size-4" />}
        className="w-full"
        options={[
          { value: "all", label: t("allWarehouses") },
          ...(warehouse !== "all" &&
          !shell.warehouses.some(({ warehouseId }) => warehouseId === warehouse)
            ? [{ value: warehouse, label: t("selectedWarehouse") }]
            : []),
          ...shell.warehouses.map(({ warehouseId, code, name }) => ({
            value: warehouseId,
            label: warehouseLabel({ id: warehouseId, code, name }),
          })),
        ]}
      />
      {shell.warehousesComplete ? null : (
        <p className="mt-1 text-xs text-muted">{t("warehouseListPartial")}</p>
      )}
    </div>
  );
}
