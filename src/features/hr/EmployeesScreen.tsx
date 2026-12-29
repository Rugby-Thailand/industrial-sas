"use client";

import { CursorPagination } from "@/components/system/CursorPagination";
import { FilterRadios } from "@/components/system/FilterRadios";
import { useQuery } from "@/lib/convex/react";
import { FileUp, Funnel, ListChecks, Plus, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  lazy,
  Suspense,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { appHistoryIndex } from "@/lib/browser/appHistory";
import { updateHistoryMetadata } from "@/lib/browser/history";
import { traverseBack } from "@/lib/navigationGuard";
import { flushSync } from "react-dom";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import {
  AppliedFilterChip,
  ClearFilterButton,
} from "@/components/system/FilterActions";
import { SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { CountBadge } from "@/components/ui/CountBadge";
import { IconButton } from "@/components/ui/IconButton";
import { EmptyState } from "@/components/ui/EmptyState";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { SelectControl } from "@/components/ui/SelectControl";
import { Skeleton } from "@/components/ui/skeleton";
import { Toolbar } from "@/components/ui/Toolbar";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Segmented } from "@/components/ui/Segmented";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  useGuardedUrl,
  useQueryParams,
  useUrlBackedState,
} from "@/lib/deepLink";
import {
  HR_CODES,
  hrPersonPath,
  ROUTES,
  readEmployeesUrl,
} from "@/lib/navigation";

import { EmployeeEditor } from "./EmployeeEditor";
import {
  EmploymentStateBadge,
  LastDayBadge,
  type EmploymentState,
} from "./EmploymentStateBadge";
import { EmployeeSavedReceipt } from "./EmployeeSavedReceipt";
import { formatBusinessDate } from "./format";
import { HrGate, HrInlineError, useHrBack } from "./HrShared";
import {
  navigationKey,
  useCarriedListState,
  useHrListCriteria,
} from "./HrListCriteria";
import { HrPagedState, HrSearchField, useHrPagedQuery } from "./HrPagedList";
import { HrSiteSelect, siteLabel } from "./HrSiteSelect";
import { HrFilterSheet } from "./HrFilterSheet";
import { orgItems, type MasterRow } from "./HrOrgShared";
import { PeopleDownload } from "./people/PeopleDownload";
import type { EmployeeRow } from "./people/types";
import {
  MOST_SELECTED,
  usePeopleSelection,
  type PeopleSelection,
} from "./people/usePeopleSelection";

const ImportPeople = lazy(() =>
  import("./people/ImportPeople").then((module) => ({
    default: module.ImportPeople,
  })),
);
const ChangePeople = lazy(() =>
  import("./people/ChangePeople").then((module) => ({
    default: module.ChangePeople,
  })),
);

type Saved = { readonly employeeId: string };

/** The people one works with, to search; each row opens that person's page. */
export function HrEmployeesScreen() {
  const t = useTranslations("Hr.employees");
  const file = useTranslations("Hr.peopleFile");
  const back = useHrBack();
  const [downloadProblem, setDownloadProblem] = useState<string | null>(null);
  const canManage = useHrCan(HR_CODES.peopleManage);
  const params = useQueryParams();
  const url = readEmployeesUrl(params);
  const navigate = useGuardedUrl();
  const openedFrom = useRef<{ url: string; index: number } | null>(null);
  // The form for a new person follows the URL (`?mode=new`).
  const [adding, setAdding] = useUrlBackedState(
    navigationKey(params, LIST_KEYS),
    url.mode === "NEW",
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
  const open = (mode: "new" | "file") => {
    const href = withCriteria(
      `${ROUTES.hrEmployees}?mode=${mode}`,
      listCriteria,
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
      setAdding(mode === "new");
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
    flushSync(() => setAdding(false));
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
  if (url.mode === "FILE")
    return (
      <>
        <PageHeader compact title={file("fromFileTitle")} {...back} />
        <HrGate code={HR_CODES.peopleManage}>
          <Suspense fallback={<Skeleton className="h-40 w-full max-w-xl" />}>
            <ImportPeople onDone={() => close()} />
          </Suspense>
        </HrGate>
      </>
    );
  return (
    <>
      <PageHeader compact title={t("title")} helpText={t("summary")} {...back}>
        <HeaderActions
          disabled={adding}
          canManage={canManage}
          onOpen={open}
          onFailure={setDownloadProblem}
        />
      </PageHeader>
      {downloadProblem === null ? null : (
        <Notice
          tone="danger"
          role="alert"
          className="mb-3"
          title={file("downloadFailed")}
        />
      )}
      <HrGate code={HR_CODES.peopleRead}>
        <EmployeesContent
          adding={adding}
          // The form renders only once its URL exists, so a foreground opened
          // from it builds on that entry instead of superseding the push.
          formReady={adding && url.mode === "NEW"}
          invalidLink={url.mode === "LIST" && url.invalid}
          onClose={close}
          onFile={() => open("file")}
        />
      </HrGate>
    </>
  );
}

/** Icons alone on a phone; the usual way to add somebody keeps its colour. */
function HeaderActions({
  disabled,
  canManage,
  onOpen,
  onFailure,
}: {
  readonly disabled: boolean;
  readonly canManage: boolean;
  readonly onOpen: (mode: "new" | "file") => void;
  readonly onFailure: (code: string | null) => void;
}) {
  const t = useTranslations("Hr.employees");
  const file = useTranslations("Hr.peopleFile");
  const canRead = useHrCan(HR_CODES.peopleRead);
  return (
    <>
      {canRead ? <PeopleDownload onFailure={onFailure} /> : null}
      {canManage ? (
        <>
          <Button
            type="button"
            variant="ghost"
            className="max-sm:min-w-button max-sm:px-0"
            aria-label={file("fromFile")}
            title={file("fromFile")}
            onClick={() => onOpen("file")}
            disabled={disabled}
          >
            <FileUp aria-hidden="true" />
            <span className="max-sm:hidden">{file("fromFile")}</span>
          </Button>
          <Button
            type="button"
            className="max-sm:min-w-button max-sm:px-0"
            aria-label={t("add")}
            title={t("add")}
            onClick={() => onOpen("new")}
            disabled={disabled}
            data-testid="hr-employee-add"
          >
            <Plus aria-hidden="true" />
            <span className="max-sm:hidden">{t("add")}</span>
          </Button>
        </>
      ) : null}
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
  adding,
  formReady,
  invalidLink,
  onClose,
  onFile,
}: {
  readonly adding: boolean;
  readonly formReady: boolean;
  readonly invalidLink: boolean;
  readonly onClose: (criteria: ListCriteria) => void;
  readonly onFile: () => void;
}) {
  const t = useTranslations("Hr.employees");
  const people = useTranslations("Hr.peopleFile");
  const filterText = useTranslations("Hr.filterControls");
  const access = useHrAccess();
  const [criteria, setCriteria, entry] = useHrListCriteria(
    LIST_DEFAULTS,
    "employees",
  );
  // Empty lists current employees (everyone not offboarded).
  const status = STATUS_FILTERS.find((value) => value === criteria.status);
  const departmentsOutcome = useQuery(hrRefs.departmentOptions, {
    includeInactive: true,
  });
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
  const canManage = useHrCan(HR_CODES.peopleManage);
  const selection = usePeopleSelection();
  if (adding && selection.on) selection.stop();
  // The last save's receipt on the list it returns to. It is not a history
  // entry: opening the form (or Forward to it) replaces it.
  const [receipt, setReceipt] = useState<Saved | null>(null);
  if (adding && receipt !== null) setReceipt(null);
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
      {formReady ? <EmployeeEditor onDone={done} /> : null}
      {access.sites.length === 0 ? (
        <Notice tone="warning" title={t("noSites")} body={t("noSitesHint")} />
      ) : (
        <section aria-label={t("tableLabel")} className="space-y-3">
          <EmployeeFilters
            criteria={criteria}
            setCriteria={setCriteria}
            departments={departments}
            disabled={adding}
          />
          {selection.on ? (
            <Suspense fallback={null}>
              <ChangePeople
                selection={selection}
                page={view.kind === "ready" ? view.rows : []}
              />
            </Suspense>
          ) : null}
          {departmentProblem === null ? null : (
            <HrInlineError code={departmentProblem} />
          )}
          <HrPagedState
            view={view}
            refused={(code) => <HrInlineError code={code} />}
          >
            {(value, items, { busy }) => {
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
                      <EmptyState
                        title={t("empty")}
                        body={t("emptyHint")}
                        action={
                          canManage ? (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={onFile}
                            >
                              <FileUp aria-hidden="true" />
                              {people("fromFile")}
                            </Button>
                          ) : undefined
                        }
                      />
                    )
                  ) : (
                    <div
                      // Rows wait while the form is open or a page loads.
                      inert={adding || busy}
                    >
                      <div className="flex min-h-control items-center justify-between gap-2">
                        <p
                          className="text-sm text-muted tabular-nums"
                          role="status"
                        >
                          {people("people", {
                            count:
                              (paging.page - 1) * (paging.pageSize ?? 0) +
                              items.length,
                            more: paging.canNext ? "+" : "",
                          })}
                          {selection.changed === null
                            ? null
                            : ` · ${people("bulk.saved", { count: selection.changed })}`}
                        </p>
                        {canManage ? (
                          <IconButton
                            label={people(
                              selection.on ? "selectDone" : "select",
                            )}
                            aria-pressed={selection.on}
                            onClick={
                              selection.on ? selection.stop : selection.start
                            }
                          >
                            {selection.on ? (
                              <X aria-hidden="true" />
                            ) : (
                              <ListChecks aria-hidden="true" />
                            )}
                          </IconButton>
                        ) : null}
                      </div>
                      <RowList flush aria-label={t("tableLabel")}>
                        {items.map((employee) => (
                          <PersonRow
                            key={employee.id}
                            employee={employee}
                            selection={selection}
                          />
                        ))}
                      </RowList>
                    </div>
                  )}
                </div>
              );
            }}
          </HrPagedState>
          <CursorPagination {...paging} label={t("pagination")} />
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
    ["", "INACTIVE", criteria.status].includes(option.value),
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
      <Toolbar label={t("filters")}>
        <HrSearchField
          id={`${id}-search`}
          label={t("search")}
          placeholder={t("searchHint")}
          pause={filtersOpen || disabled}
          value={criteria.q}
          onSettled={(q) => setCriteria({ q }, q !== "")}
          className="min-w-48 flex-1 sm:max-w-72"
        />
        <div className="flex items-center gap-1">
          <HrFilterSheet
            open={filtersOpen}
            onOpenChange={changeOpen}
            title={t("filters")}
            focus={focus}
            trigger={
              <SheetTrigger asChild>
                <IconButton
                  label={
                    applied.length > 0
                      ? `${t("filters")} (${applied.length})`
                      : t("filters")
                  }
                  className="relative"
                  onClick={() => {
                    focus.current = `${id}-status`;
                  }}
                >
                  <Funnel aria-hidden="true" />
                  {applied.length > 0 ? (
                    <CountBadge
                      count={applied.length}
                      tone="accent"
                      className="pointer-events-none absolute -top-1 -right-1"
                    />
                  ) : null}
                </IconButton>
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
        <Segmented
          // Two words to tap; the chosen one is filled, without a frame.
          className="border-0 bg-transparent [&>label]:rounded-md [&>label]:border-l-0"
          label={t("status")}
          value={status?.value ?? ""}
          options={quickStatuses}
          onValueChange={(status) => setCriteria({ status })}
        />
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
      </Toolbar>
    </div>
  );
}

/** One person; the row opens their page, or is ticked while selecting. */
function PersonRow({
  employee,
  selection,
}: {
  readonly employee: EmployeeRow;
  readonly selection: PeopleSelection;
}) {
  const t = useTranslations("Hr.employees");
  const people = useTranslations("Hr.peopleFile");
  const id = useId();
  const access = useHrAccess();
  const state = employee.employmentState ?? employee.status;
  const ticked = selection.chosen.has(employee.id);
  return (
    <ListRow
      {...(selection.on
        ? { selected: ticked }
        : { href: hrPersonPath(employee.id), prefetch: false as const })}
      leading={
        selection.on ? (
          <span className="grid size-8 shrink-0 place-items-center">
            <CheckboxControl
              id={id}
              aria-label={people("selectOne", { name: employee.displayName })}
              checked={ticked}
              disabled={!ticked && selection.chosen.size >= MOST_SELECTED}
              onChange={() => selection.toggle(employee)}
            />
          </span>
        ) : (
          <EntityAvatar name={employee.displayName} size="sm" />
        )
      }
      title={
        selection.on ? (
          // The whole row ticks it.
          <label
            htmlFor={id}
            className="cursor-pointer after:absolute after:inset-0"
          >
            {employee.displayName}
          </label>
        ) : (
          employee.displayName
        )
      }
      {...(selection.on ? { className: "relative" } : {})}
      facts={[
        employee.code,
        employee.positionName,
        employee.departmentName,
        // With one workplace it would say the same on every row.
        access.sites.length > 1 || access.sitesComplete === false
          ? employee.siteCode
          : undefined,
        employee.linkedUserId
          ? undefined
          : t(employee.invited ? "invited" : "unlinked"),
      ]
        .filter(Boolean)
        .join(" · ")}
      // Working is the normal case, so only another state is named.
      status={
        employee.leaving !== undefined ? (
          <LastDayBadge leaving={employee.leaving} />
        ) : state === "ACTIVE" && !employee.separation ? undefined : (
          <PersonStatus state={state} lastDay={employee.separation} />
        )
      }
    >
      <PersonProblems employee={employee} />
    </ListRow>
  );
}

/** The employment state, with the last working day of somebody who left. */
function PersonStatus({
  state,
  lastDay,
}: {
  readonly state: EmploymentState;
  readonly lastDay: EmployeeRow["separation"];
}) {
  const t = useTranslations("Hr.employees");
  const locale = useLocale();
  return (
    <>
      <EmploymentStateBadge state={state} />
      {lastDay === undefined ? null : (
        <span className="text-xs text-muted">
          {t("lastDay", {
            date: formatBusinessDate(lastDay.lastWorkingDate, locale, {
              short: true,
            }),
          })}
        </span>
      )}
    </>
  );
}

/** What keeps the person, or their supervisor, from using their account. */
function PersonProblems({ employee }: { readonly employee: EmployeeRow }) {
  const t = useTranslations("Hr.employees");
  const own = !employee.linkedUserId
    ? null
    : !employee.linkedActive
      ? t("memberInactive")
      : employee.linkedSelfAccess === false
        ? t("noSelfAccess")
        : null;
  const supervisor =
    employee.supervisorReviewAccess === false && employee.supervisorName
      ? `${employee.supervisorName} · ${t("noReviewAccess")}`
      : null;
  return [own, supervisor].map((problem) =>
    problem === null ? null : (
      <span
        key={problem}
        className="block text-xs leading-5 wrap-anywhere text-warning"
      >
        {problem}
      </span>
    ),
  );
}
