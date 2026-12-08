"use client";

import { CursorPagination } from "@/components/system/CursorPagination";
import { FilterRadios } from "@/components/system/FilterRadios";
import { useQuery } from "convex/react";
import { Pencil, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { appHistoryIndex } from "@/lib/browser/appHistory";
import { updateHistoryMetadata } from "@/lib/browser/history";
import { traverseBack } from "@/lib/navigationGuard";
import { flushSync } from "react-dom";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import {
  AppliedFilterChip,
  ClearFilterButton,
  FilterTrigger,
} from "@/components/system/FilterActions";
import { SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { SelectControl } from "@/components/ui/SelectControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import { usePageSearchContext } from "@/components/shell/search/pageContext";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  useDeepLinkFocus,
  useGuardedUrl,
  useQueryParams,
  useUrlBackedState,
} from "@/lib/deepLink";
import {
  FOCUS_TARGET_IDS,
  HR_CODES,
  ROUTES,
  destinationHref,
  readEmployeesUrl,
  type EmployeesUrlState,
} from "@/lib/navigation";

import type { EmployeeRecord } from "./EmployeeForm";
import {
  EmploymentStateBadge,
  type EmploymentState,
} from "./EmploymentStateBadge";
import { loadEmployeeEditingContent } from "./loadEmployeeEditingContent";
import { formatBusinessDate, workDaysLabel } from "./format";
import {
  HrGate,
  HrInlineError,
  HrQueryState,
  PlanText,
  useHrBack,
} from "./HrShared";
import {
  navigationKey,
  useCarriedListState,
  useHrListCriteria,
} from "./HrListCriteria";
import { HrPagedState, HrSearchField, useHrPagedQuery } from "./HrPagedList";
import { HrSiteSelect, siteLabel } from "./HrSiteSelect";
import { HrFilterSheet } from "./HrFilterSheet";
import { orgItems, type MasterRow } from "./HrOrgShared";
import { HrInitials, HrToolbar } from "./HrUi";

type EmployeeRow = {
  readonly id: string;
  readonly code: string;
  readonly displayName: string;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly employmentState?: EmploymentState | undefined;
  readonly separation?: { readonly lastWorkingDate: string } | undefined;
  readonly siteCode: string;
  readonly linkedUserId?: string | undefined;
  readonly linkedName?: string | undefined;
  readonly linkedActive: boolean;
  readonly linkedSelfAccess?: boolean | undefined;
  readonly supervisorName?: string | null | undefined;
  readonly supervisorReviewAccess?: boolean | undefined;
  readonly departmentName?: string | undefined;
  readonly positionName?: string | undefined;
  readonly schedule?: EmployeeRecord["schedule"];
};

type Editing = Exclude<EmployeesUrlState, { mode: "LIST" }>;
type Saved = { readonly employeeId: string };

export function HrEmployeesScreen() {
  const t = useTranslations("Hr.employees");
  const back = useHrBack();
  const canManage = useHrCan(HR_CODES.admin);
  const params = useQueryParams();
  const url = readEmployeesUrl(params);
  const navigate = useGuardedUrl();
  const openedFrom = useRef<{ url: string; index: number } | null>(null);
  // The open editor follows the URL (`?employee=<id>&mode=edit`), so a link
  // opens any employee by ID, beyond the bounded registry list.
  const [editing, setEditing] = useUrlBackedState<Editing | undefined>(
    navigationKey(params, LIST_KEYS),
    url.mode === "LIST" ? undefined : url,
  );
  // The list criteria travel with the editor URL, so closing or Back
  // returns to the same filtered list.
  const listCriteria = {
    q: params.get("q") ?? "",
    site: params.get("site") ?? "",
    status: params.get("status") ?? "",
    dept: params.get("dept") ?? "",
  };
  // The router starts each entry without the list's page metadata; carry
  // it into the editor entry and back into the list entry on Close, so a
  // reload of either keeps the list's page.
  const carry = useCarriedListState();
  const open = (next: Editing, criteria: ListCriteria = listCriteria) => {
    const href = withCriteria(
      next.mode === "NEW"
        ? `${ROUTES.hrEmployees}?mode=new`
        : (destinationHref({
            key: "hr.employeeEdit",
            employeeId: next.employeeId,
          }) ?? ROUTES.hrEmployees),
      criteria,
    );
    navigate(`${href}${window.location.hash}`, () => {
      const index = appHistoryIndex();
      openedFrom.current =
        index !== undefined &&
        readEmployeesUrl(new URLSearchParams(window.location.search)).mode ===
          "LIST"
          ? {
              url:
                window.location.pathname +
                window.location.search +
                window.location.hash,
              index: index + 1,
            }
          : null;
      carry(href);
      setEditing(next);
    });
  };
  useLayoutEffect(() => {
    const origin = openedFrom.current;
    if (
      origin &&
      appHistoryIndex() === origin.index &&
      new URLSearchParams(window.location.search).has("mode")
    ) {
      updateHistoryMetadata((state) => {
        state.hrEmployeeEditorOrigin = origin;
      });
      openedFrom.current = null;
    }
  });
  // Closing unmounts the form first (Cancel deliberately discards its draft;
  // a save has already persisted it), so leaving the editor URL afterwards
  // passes the unsaved-work guard without a prompt.
  const close = (criteria: ListCriteria = listCriteria) => {
    flushSync(() => setEditing(undefined));
    const origin: unknown = window.history.state?.hrEmployeeEditorOrigin;
    if (
      origin &&
      typeof origin === "object" &&
      "url" in origin &&
      typeof origin.url === "string" &&
      "index" in origin &&
      typeof origin.index === "number" &&
      Number.isSafeInteger(origin.index) &&
      origin.index > 0 &&
      origin.index === appHistoryIndex()
    ) {
      let source: URL | null = null;
      try {
        source = new URL(origin.url, window.location.href);
      } catch {
        /* Invalid provenance uses a direct list fallback. */
      }
      if (
        source &&
        source.origin === window.location.origin &&
        source.pathname.replace(/^\/(en|th)(?=\/|$)/, "") ===
          window.location.pathname.replace(/^\/(en|th)(?=\/|$)/, "") &&
        readEmployeesUrl(source.searchParams).mode === "LIST"
      ) {
        traverseBack();
        return;
      }
    }
    const href = `${listHref(criteria, window.location.search)}${window.location.hash}`;
    navigate(href, () => carry(href), "replace");
  };
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back}>
        {canManage ? (
          <Button
            type="button"
            onClick={() => open({ mode: "NEW" })}
            disabled={editing !== undefined}
            data-testid="hr-employee-add"
          >
            <Plus aria-hidden="true" />
            {t("add")}
          </Button>
        ) : null}
      </PageHeader>
      <HrGate code={HR_CODES.admin}>
        <EmployeesContent
          editing={editing}
          editorCommitted={editorUrlCommitted(editing, url)}
          invalidLink={url.mode === "LIST" && url.invalid}
          linkFocus={
            url.mode === "EDIT" && url.focus !== undefined ? url.focus : null
          }
          linkToken={navigationKey(params, LIST_KEYS)}
          onEdit={(employeeId, criteria) =>
            open({ mode: "EDIT", employeeId }, criteria)
          }
          onClose={close}
        />
      </HrGate>
    </>
  );
}

const STATUS_FILTERS = [
  "ACTIVE",
  "PROBATION",
  "INACTIVE",
  "FORMER",
  "ALL",
] as const;

const LIST_DEFAULTS = { q: "", site: "", status: "", dept: "" } as const;
const LIST_KEYS = Object.keys(LIST_DEFAULTS);
type ListCriteria = Readonly<Record<keyof typeof LIST_DEFAULTS, string>>;

/**
 * Whether the router has committed the open editor's URL. Opening sets the
 * editor locally (locking the list) before its router push commits; the
 * editor renders only once its URL exists, so a foreground opened from it
 * builds on the editor entry instead of superseding the pending push.
 */
function editorUrlCommitted(
  editing: Editing | undefined,
  url: EmployeesUrlState,
): boolean {
  if (editing === undefined) return false;
  if (editing.mode === "NEW") return url.mode === "NEW";
  return url.mode === "EDIT" && url.employeeId === editing.employeeId;
}

/** The list URL with its criteria, without an open editor. */
function listHref(criteria: ListCriteria, search: string): string {
  const query = new URLSearchParams(search);
  for (const key of ["mode", "employee", "focus"]) query.delete(key);
  for (const [key, value] of Object.entries(criteria)) {
    if (value === "") query.delete(key);
    else query.set(key, value);
  }
  const text = query.toString();
  return text === "" ? ROUTES.hrEmployees : `${ROUTES.hrEmployees}?${text}`;
}

/** Another HR URL carrying the list criteria, so reload and Back keep them. */
function withCriteria(href: string, criteria: ListCriteria): string {
  const [path, search = ""] = href.split("?");
  const query = new URLSearchParams(search);
  for (const [key, value] of Object.entries(criteria))
    if (value !== "") query.set(key, value);
  const text = query.toString();
  return text === "" ? path! : `${path}?${text}`;
}

function EmployeesContent({
  editing,
  editorCommitted,
  invalidLink,
  linkFocus,
  linkToken,
  onEdit,
  onClose,
}: {
  readonly editing: Editing | undefined;
  readonly editorCommitted: boolean;
  readonly invalidLink: boolean;
  readonly linkFocus: "schedule" | "details" | null;
  readonly linkToken: string;
  readonly onEdit: (employeeId: string, criteria: ListCriteria) => void;
  readonly onClose: (criteria: ListCriteria) => void;
}) {
  const t = useTranslations("Hr.employees");
  const filterText = useTranslations("Hr.filterControls");
  const access = useHrAccess();
  const [criteria, setCriteria, entry] = useHrListCriteria(
    LIST_DEFAULTS,
    "employees",
  );
  // Empty lists current employees (everyone not offboarded).
  const status = STATUS_FILTERS.find((value) => value === criteria.status);
  const departmentsOutcome = useQuery(hrRefs.listDepartments, {});
  const departments = orgItems<MasterRow>(departmentsOutcome);
  const department = criteria.dept === "" ? undefined : criteria.dept;
  // A department filter waits for the department list, so the page never
  // flashes unfiltered rows; a refused list or an unknown department is
  // shown rather than silently dropped.
  const departmentProblem =
    department !== undefined &&
    ((departmentsOutcome !== undefined && departmentsOutcome.ok !== true) ||
      (departments !== undefined &&
        !departments.some((row) => row.id === department)))
      ? "NOT_FOUND"
      : null;
  const departmentPending =
    department !== undefined && departments === undefined;
  const { view, paging } = useHrPagedQuery(
    hrRefs.employeesPage,
    departmentPending || departmentProblem !== null
      ? "skip"
      : {
          ...(criteria.q === "" ? {} : { search: criteria.q }),
          ...(criteria.site === "" ? {} : { warehouseId: criteria.site }),
          ...(status === undefined ? {} : { status }),
          ...(department === undefined ? {} : { departmentId: department }),
        },
    "employees",
    entry,
  );
  const filtered =
    criteria.q !== "" ||
    criteria.site !== "" ||
    status !== undefined ||
    department !== undefined;
  const filterCount =
    Number(status !== undefined) +
    Number(criteria.site !== "") +
    Number(department !== undefined);
  const clearFilters = () => setCriteria({ status: "", site: "", dept: "" });
  const clearSearch = () => setCriteria({ q: "" });
  // The last save's receipt on the list it returns to. It is not a history
  // entry: opening an editor (or Forward to one) replaces it.
  const [receipt, setReceipt] = useState<Saved | null>(null);
  if (editing !== undefined && receipt !== null) setReceipt(null);
  const done = (saved?: Saved) => {
    if (saved !== undefined) setReceipt(saved);
    onClose(criteria);
  };

  return (
    <div className="space-y-6">
      {invalidLink ? <HrInlineError code="NOT_FOUND" /> : null}
      {receipt === null ? null : (
        <EmployeeSavedReceipt
          key={receipt.employeeId}
          employeeId={receipt.employeeId}
          onDismiss={() => setReceipt(null)}
        />
      )}
      {editing === undefined || !editorCommitted ? null : (
        <EmployeeEditor
          key={editing.mode === "NEW" ? "new" : `edit:${editing.employeeId}`}
          editing={editing}
          focus={linkFocus}
          token={linkToken}
          onDone={done}
        />
      )}
      {access.sites.length === 0 ? (
        <Notice tone="warning" title={t("noSites")} body={t("noSitesHint")} />
      ) : (
        <section aria-label={t("tableLabel")} className="space-y-3">
          <EmployeeFilters
            criteria={criteria}
            setCriteria={setCriteria}
            departments={departments}
            disabled={editing !== undefined}
          />
          {departmentProblem === null ? null : (
            <HrInlineError code={departmentProblem} />
          )}
          <HrPagedState
            view={view}
            refused={(code) => <HrInlineError code={code} />}
          >
            {(value, items, { busy }) => {
              const edit = (employee: EmployeeRow) =>
                onEdit(employee.id, criteria);
              // Rows of the previous page are inert while the next loads.
              const locked = editing !== undefined || busy;
              return (
                <div className="space-y-3">
                  {value.sitesComplete ? null : (
                    <Notice
                      tone="warning"
                      role="alert"
                      title={t("sitesIncomplete")}
                    />
                  )}
                  {items.length === 0 ? (
                    filtered ? (
                      <EmptyState
                        title={t("noMatches")}
                        body={t(
                          filterCount > 0
                            ? "noMatchesHint"
                            : "noSearchMatchesHint",
                        )}
                        action={
                          <Button
                            type="button"
                            variant="outline"
                            onClick={
                              filterCount > 0 ? clearFilters : clearSearch
                            }
                          >
                            {filterCount > 0
                              ? t("clearFilters")
                              : filterText("clearSearch")}
                          </Button>
                        }
                      />
                    ) : (
                      <EmptyState title={t("empty")} body={t("emptyHint")} />
                    )
                  ) : (
                    <>
                      <p className="text-sm text-muted" role="status">
                        {t("pageCount", { count: items.length })}
                      </p>
                      <div className="hidden lg:block">
                        <EmployeeTable
                          items={items}
                          onEdit={edit}
                          disabled={locked}
                        />
                      </div>
                      <ul
                        className="space-y-3 lg:hidden"
                        aria-label={t("tableLabel")}
                      >
                        {items.map((employee) => (
                          <EmployeeCard
                            key={employee.id}
                            employee={employee}
                            onEdit={edit}
                            disabled={locked}
                          />
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              );
            }}
          </HrPagedState>
          <CursorPagination {...paging.controls} label={t("pagination")} />
        </section>
      )}
    </div>
  );
}

function EmployeeFilters({
  criteria,
  setCriteria,
  departments,
  disabled,
}: {
  readonly criteria: ListCriteria;
  readonly setCriteria: (
    patch: Partial<ListCriteria>,
    typing?: boolean,
  ) => void;
  readonly departments: readonly MasterRow[] | undefined;
  readonly disabled: boolean;
}) {
  const t = useTranslations("Hr.employees");
  const filterText = useTranslations("Hr.filterControls");
  const siteText = useTranslations("Hr.sitePicker");
  const access = useHrAccess();
  const id = useId();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const sheetOpen = useRef(false);
  const [draft, setDraft] = useState({ status: "", site: "", dept: "" });
  const [chosenSites, setChosenSites] = useUrlBackedState<
    Readonly<Record<string, string>>
  >(access.identityKey ?? "", {});
  const focus = useRef(`${id}-status`);
  const site = access.sites.find((option) => option.id === criteria.site);
  const localSiteName = site ? siteLabel(site) : chosenSites[criteria.site];
  const selectedSite = useQuery(
    hrRefs.sitesPage,
    criteria.site !== "" &&
      localSiteName === undefined &&
      access.sitesComplete === false
      ? { pageSize: 20, selectedId: criteria.site }
      : "skip",
  );
  const exactSite =
    selectedSite?.ok && "selected" in selectedSite.value
      ? selectedSite.value.selected
      : undefined;
  const siteName =
    localSiteName ?? (exactSite ? siteLabel(exactSite) : siteText("selected"));
  const statuses = [
    { value: "", label: t("currentEmployees") },
    ...STATUS_FILTERS.map((value) => ({
      value,
      label: t(`statusFilter.${value}`),
    })),
  ];
  const status = statuses.find((option) => option.value === criteria.status);
  const departmentOptions = [
    { value: "", label: t("allDepartments") },
    ...(departments ?? []).map((row) => ({
      value: row.id,
      label:
        row.status === "ACTIVE"
          ? row.name
          : t("inactiveOption", { name: row.name }),
    })),
  ];
  const department = departmentOptions.find(
    (option) => option.value === criteria.dept,
  );
  const quickStatuses = statuses.filter((option) =>
    ["", "ACTIVE", "INACTIVE", criteria.status].includes(option.value),
  );
  const fields = [
    {
      key: "status",
      label: status?.label ?? t("status"),
      active: status !== undefined && criteria.status !== "",
    },
    { key: "site", label: siteName, active: criteria.site !== "" },
    {
      key: "dept",
      label: department?.label ?? t("department"),
      active: criteria.dept !== "",
    },
  ] as const;
  const applied = fields.filter((field) => field.active);
  const changeOpen = (next: boolean) => {
    if (sheetOpen.current === next) return;
    sheetOpen.current = next;
    if (next) {
      setDraft({
        status: status?.value ?? "",
        site: criteria.site,
        dept: criteria.dept,
      });
    }
    setFiltersOpen(next);
  };
  return (
    <div inert={disabled}>
      <HrToolbar label={t("filters")} className="items-start">
        <HrSearchField
          id={`${id}-search`}
          label={t("search")}
          placeholder={t("searchHint")}
          clearLabel={filterText("clearSearch")}
          pause={filtersOpen || disabled}
          value={criteria.q}
          onSettled={(q) => setCriteria({ q }, q !== "")}
          className="grid min-w-0 flex-1 gap-2 sm:max-w-72"
        />
        <div className="flex items-center gap-1 self-end">
          <HrFilterSheet
            open={filtersOpen}
            onOpenChange={changeOpen}
            title={t("filters")}
            focus={focus}
            trigger={
              <SheetTrigger asChild>
                <FilterTrigger
                  label={t("filters")}
                  count={applied.length}
                  onClick={() => {
                    focus.current = `${id}-status`;
                  }}
                />
              </SheetTrigger>
            }
            onApply={() => setCriteria(draft)}
          >
            <section className="space-y-2">
              <h3 className="font-semibold text-text">{t("status")}</h3>
              <FilterRadios
                id={`${id}-status`}
                label={t("status")}
                options={statuses}
                value={draft.status}
                onChange={(status) =>
                  setDraft((current) => ({ ...current, status }))
                }
              />
            </section>
            {access.sites.length > 1 ||
            access.sitesComplete === false ||
            criteria.site !== "" ? (
              <section className="space-y-2">
                <Label htmlFor={`${id}-site`}>{t("site")}</Label>
                <HrSiteSelect
                  id={`${id}-site`}
                  surface="employees-filter"
                  filter
                  value={draft.site}
                  onChange={(site, label) => {
                    if (label !== undefined && site !== "")
                      setChosenSites({ ...chosenSites, [site]: label });
                    setDraft((current) => ({ ...current, site }));
                  }}
                  placeholder={t("allSites")}
                  emptyLabel={t("allSites")}
                  allLabel={t("allSites")}
                />
              </section>
            ) : null}
            {(departments?.length ?? 0) > 0 || criteria.dept !== "" ? (
              <section className="space-y-2">
                <Label htmlFor={`${id}-dept`}>{t("department")}</Label>
                <SelectControl
                  id={`${id}-dept`}
                  value={draft.dept}
                  onValueChange={(dept) =>
                    setDraft((current) => ({ ...current, dept }))
                  }
                  placeholder={t("allDepartments")}
                  emptyLabel={t("allDepartments")}
                  options={departmentOptions}
                />
              </section>
            ) : null}
          </HrFilterSheet>
          {applied.length > 1 ? (
            <ClearFilterButton
              label={t("clearFilters")}
              onClick={() => setCriteria({ status: "", site: "", dept: "" })}
            />
          ) : null}
        </div>
        <div className="w-full">
          <FilterRadios
            id={`${id}-quick-status`}
            label={t("status")}
            value={status?.value ?? ""}
            options={quickStatuses}
            onChange={(status) => setCriteria({ status })}
            wrap
          />
        </div>
        {applied.length > 0 ? (
          <ul className="flex w-full flex-wrap items-center gap-2">
            {applied.map(({ key, label }) => (
              <li key={key} className="max-w-full">
                <AppliedFilterChip
                  label={label}
                  editLabel={filterText("edit", { label })}
                  removeLabel={filterText("remove", { label })}
                  onEdit={() => {
                    focus.current = `${id}-${key}`;
                    changeOpen(true);
                  }}
                  onRemove={() => setCriteria({ [key]: "" })}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </HrToolbar>
    </div>
  );
}

function EmployeeCard({
  employee,
  onEdit,
  disabled,
}: {
  readonly employee: EmployeeRow;
  readonly onEdit: (employee: EmployeeRow) => void;
  readonly disabled: boolean;
}) {
  const t = useTranslations("Hr.employees");
  return (
    <li className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex items-start gap-3">
        <HrInitials name={employee.displayName} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold break-words text-text">
            {employee.displayName}
          </p>
          <p className="text-xs text-muted">
            {employee.code} · {employee.siteCode}
          </p>
        </div>
        <EmployeeStatus employee={employee} />
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted">{t("department")}</dt>
          <dd className="break-words text-text">
            {employee.departmentName ?? "—"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t("position")}</dt>
          <dd className="break-words text-text">
            {employee.positionName ?? "—"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t("account")}</dt>
          <dd>
            <AccountCell employee={employee} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t("supervisor")}</dt>
          <dd>
            <SupervisorCell employee={employee} />
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs text-muted">{t("schedule")}</dt>
          <dd>
            <ScheduleCell employee={employee} />
          </dd>
        </div>
      </dl>
      <EditButton
        employee={employee}
        onEdit={onEdit}
        disabled={disabled}
        className="w-full sm:w-auto"
      />
    </li>
  );
}

/** The editor for one employee, loaded by ID rather than from the list. */
function EmployeeEditor({
  editing,
  focus,
  token,
  onDone,
}: {
  readonly editing: Editing;
  readonly focus: "schedule" | "details" | null;
  readonly token: string;
  readonly onDone: (saved?: Saved) => void;
}) {
  const t = useTranslations("Hr.employees");
  const panel = useTranslations("Panel");
  const access = useHrAccess();
  const outcome = useQuery(
    hrRefs.employee,
    editing.mode === "EDIT" ? { employeeId: editing.employeeId } : "skip",
  );
  const loaded =
    outcome?.ok === true && outcome.value.ok ? outcome.value.employee : null;
  // Start the chunk alongside the record read. A known refusal needs no editor.
  const canLoad = outcome === undefined || loaded !== null;
  const [content, setContent] = useState<
    Awaited<ReturnType<typeof loadEmployeeEditingContent>> | "failed" | null
  >(null);

  useEffect(() => {
    if (!canLoad) return;
    let active = true;
    void loadEmployeeEditingContent().then(
      (module) => {
        if (active) setContent(module);
      },
      () => {
        if (active) setContent("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [canLoad]);

  useDeepLinkFocus(
    focus === null ? null : FOCUS_TARGET_IDS[focus],
    loaded !== null && content !== null && content !== "failed",
    token,
  );
  usePageSearchContext(
    loaded === null
      ? null
      : {
          page: "hr.employees",
          employee: {
            id: loaded.id,
            code: loaded.code,
            name: loaded.displayName,
          },
        },
  );

  const backToList = (
    <Button type="button" variant="outline" onClick={() => onDone()}>
      {t("backToList")}
    </Button>
  );
  const renderContent = () => {
    if (content === null || content === "failed")
      return (
        <div className="space-y-3">
          {content === "failed" ? (
            <Notice tone="danger" role="alert" title={panel("error")} />
          ) : (
            <p role="status">{panel("loading")}</p>
          )}
          {backToList}
        </div>
      );
    const { EmployeeEditingContent } = content;
    return (
      <EmployeeEditingContent
        key={access.identityKey}
        employee={loaded === null ? null : (loaded as EmployeeRecord)}
        sites={access.sites}
        today={access.today ?? ""}
        onDone={onDone}
      />
    );
  };

  if (editing.mode === "NEW") return renderContent();
  return (
    <HrQueryState outcome={outcome}>
      {() => {
        if (!outcome?.ok) return null;
        const result = outcome.value;
        if (!result.ok)
          return (
            <div className="space-y-3">
              <HrInlineError code={result.code} />
              {backToList}
            </div>
          );
        return renderContent();
      }}
    </HrQueryState>
  );
}

function EmployeeTable({
  items,
  onEdit,
  disabled,
}: {
  readonly items: readonly EmployeeRow[];
  readonly onEdit: (employee: EmployeeRow) => void;
  readonly disabled: boolean;
}) {
  const t = useTranslations("Hr.employees");
  return (
    <TableScroller label={t("tableLabel")}>
      <Table scroll={false} className="table-fixed">
        <colgroup>
          <col className="w-[22%]" />
          <col className="w-[12%]" />
          <col className="w-[12%]" />
          <col className="w-[13%]" />
          <col className="w-[12%]" />
          <col className="w-[13%]" />
          <col className="w-[8%]" />
          <col className="w-[8%]" />
        </colgroup>
        <TableHeader>
          <TableRow>
            <TableHead>{t("employee")}</TableHead>
            <TableHead>{t("department")}</TableHead>
            <TableHead>{t("position")}</TableHead>
            <TableHead>{t("account")}</TableHead>
            <TableHead>{t("supervisor")}</TableHead>
            <TableHead>{t("schedule")}</TableHead>
            <TableHead>{t("status")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((employee) => (
            <TableRow key={employee.id}>
              <TableCell>
                <div className="flex min-w-0 items-center gap-3">
                  <HrInitials name={employee.displayName} size="sm" />
                  <div className="min-w-0">
                    <span className="block truncate font-semibold text-text">
                      {employee.displayName}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {employee.code} · {employee.siteCode}
                    </span>
                  </div>
                </div>
              </TableCell>
              <TableCell className="break-words whitespace-normal">
                {employee.departmentName ?? "—"}
              </TableCell>
              <TableCell className="break-words whitespace-normal">
                {employee.positionName ?? "—"}
              </TableCell>
              <TableCell className="break-words whitespace-normal">
                <AccountCell employee={employee} />
              </TableCell>
              <TableCell className="break-words whitespace-normal">
                <SupervisorCell employee={employee} />
              </TableCell>
              <TableCell className="whitespace-normal">
                <ScheduleCell employee={employee} />
              </TableCell>
              <TableCell>
                <EmployeeStatus employee={employee} />
              </TableCell>
              <TableCell className="px-2 text-right">
                <EditButton
                  employee={employee}
                  onEdit={onEdit}
                  disabled={disabled}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroller>
  );
}

/** The derived employment state, with the last working day once offboarded. */
function EmployeeStatus({ employee }: { readonly employee: EmployeeRow }) {
  const t = useTranslations("Hr.employees");
  const locale = useLocale();
  return (
    <span className="inline-grid justify-items-start gap-1">
      <EmploymentStateBadge
        state={employee.employmentState ?? employee.status}
      />
      {employee.separation ? (
        <span className="text-xs text-muted">
          {t("lastDay", {
            date: formatBusinessDate(
              employee.separation.lastWorkingDate,
              locale,
            ),
          })}
        </span>
      ) : null}
    </span>
  );
}

function AccountCell({ employee }: { readonly employee: EmployeeRow }) {
  const t = useTranslations("Hr.employees");
  if (!employee.linkedUserId)
    return <StatusBadge tone="muted" label={t("unlinked")} />;
  return (
    <span className="text-text">
      {employee.linkedName ?? t("unknownMember")}
      {!employee.linkedActive ? (
        <span className="block text-xs text-warning">
          {t("memberInactive")}
        </span>
      ) : employee.linkedSelfAccess === false ? (
        <span className="block text-xs text-warning">{t("noSelfAccess")}</span>
      ) : null}
    </span>
  );
}

function SupervisorCell({ employee }: { readonly employee: EmployeeRow }) {
  const t = useTranslations("Hr.employees");
  return (
    <span className="text-text">
      {employee.supervisorName ?? "—"}
      {employee.supervisorReviewAccess === false ? (
        <span className="block text-xs text-warning">
          {t("noReviewAccess")}
        </span>
      ) : null}
    </span>
  );
}

/** The HR access step a member still needs, as a link to Settings. */
function accessHref(name: string): string {
  const query = new URLSearchParams({ section: "access", mq: name });
  return `${ROUTES.hrSettings}?${query.toString()}`;
}

/**
 * The saved employee, read again so the receipt names the record and any
 * linked member who still lacks HR access. Linking never grants a role; the
 * administrator grants it explicitly in Settings > HR access.
 */
function EmployeeSavedReceipt({
  employeeId,
  onDismiss,
}: {
  readonly employeeId: string;
  readonly onDismiss: () => void;
}) {
  const t = useTranslations("Hr.employees");
  const outcome = useQuery(hrRefs.employee, { employeeId });
  const saved =
    outcome?.ok === true && outcome.value.ok
      ? (outcome.value.employee as EmployeeRecord)
      : null;
  // Linked members who still need the role this link depends on.
  const missing: { key: string; name: string; text: string }[] = [];
  if (saved?.linkedSelfAccess === false && saved.linkedName)
    missing.push({
      key: "self",
      name: saved.linkedName,
      text: t("accessMissingSelf", { name: saved.linkedName }),
    });
  if (saved?.supervisorReviewAccess === false && saved.supervisorName)
    missing.push({
      key: "review",
      name: saved.supervisorName,
      text: t("accessMissingReview", { name: saved.supervisorName }),
    });
  return (
    <div className="space-y-3" data-testid="hr-employee-saved">
      <Notice
        tone="success"
        title={t("savedTitle")}
        {...(saved === null
          ? {}
          : { body: `${saved.displayName} · ${saved.code}` })}
        action={
          <Button type="button" variant="outline" onClick={onDismiss}>
            {t("dismiss")}
          </Button>
        }
      />
      {missing.length === 0 ? null : (
        <Notice
          layout="panel"
          tone="warning"
          title={t("accessMissingTitle")}
          testId="hr-employee-access-missing"
        >
          <ul className="space-y-3 text-sm">
            {missing.map((entry) => (
              <li key={entry.key} className="space-y-1">
                <p className="text-text">{entry.text}</p>
                <Link
                  href={accessHref(entry.name)}
                  className="inline-flex min-h-touch items-center font-medium text-link underline-offset-4 focus-ring hover:underline"
                >
                  {t("grantAccess", { name: entry.name })}
                </Link>
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}

function ScheduleCell({ employee }: { readonly employee: EmployeeRow }) {
  const t = useTranslations("Hr.employees");
  const locale = useLocale();
  if (!employee.schedule)
    return <span className="text-muted">{t("noSchedule")}</span>;
  return (
    <span className="block text-sm">
      <span className="block font-medium text-text">
        {workDaysLabel(employee.schedule.workDays, locale, t("everyDay"))}
      </span>
      <span className="block text-xs text-muted">
        <PlanText plan={{ kind: "SCHEDULED", ...employee.schedule }} />
      </span>
    </span>
  );
}

function EditButton({
  employee,
  onEdit,
  disabled,
  className,
}: {
  readonly employee: EmployeeRow;
  readonly onEdit: (employee: EmployeeRow) => void;
  readonly disabled: boolean;
  readonly className?: string;
}) {
  const t = useTranslations("Hr.employees");
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => onEdit(employee)}
      disabled={disabled}
      aria-label={t("editLabel", { name: employee.displayName })}
      className={className}
    >
      <Pencil aria-hidden="true" />
      {t("edit")}
    </Button>
  );
}
