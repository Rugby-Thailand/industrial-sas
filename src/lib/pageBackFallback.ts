import { LOCALES } from "@/i18n/routing";
import {
  readSettingsSection,
  SETTINGS_LIST_DEFAULTS,
  settingsParent,
} from "./hrSettingsSections";
import {
  movedReviewList,
  readEmployeesUrl,
  readMeView,
  isTeamMonth,
  ROUTES,
  TEAM_MONTH_KEYS,
} from "./navigation";

const internalOrigin = "https://page-back.invalid";

function internalUrl(href: string): URL | null {
  if (
    !href.startsWith("/") ||
    href.startsWith("//") ||
    /[\\\s\u0000-\u001f\u007f]/.test(href)
  )
    return null;
  try {
    const url = new URL(href, internalOrigin);
    if (url.origin !== internalOrigin || url.pathname.includes("//"))
      return null;
    if (/[\\\u0000-\u001f\u007f]/.test(decodeURIComponent(url.pathname)))
      return null;
    // A locale is routing context, not a different parent module.
    const locale = LOCALES.find(
      (value) =>
        url.pathname === `/${value}` || url.pathname.startsWith(`/${value}/`),
    );
    if (locale) url.pathname = url.pathname.slice(locale.length + 1) || "/";
    return url;
  } catch {
    return null;
  }
}

function moduleFor(pathname: string): string | null {
  return (
    [
      ROUTES.customers,
      ROUTES.finishedGoods,
      ROUTES.purchasing,
      ROUTES.storageMap,
      ROUTES.sales,
      "/hr",
    ].find((root) => pathname === root || pathname.startsWith(`${root}/`)) ??
    null
  );
}

function relativeHref(url: URL): string {
  return url.pathname + url.search + url.hash;
}

/** A settings page is one row of its list; the list drops the row's own state. */
function settingsListParent(url: URL): string | null {
  const section = readSettingsSection(url.searchParams);
  if (section === null) return null;
  const parent = new URL(url);
  for (const key of ["section", ...Object.keys(SETTINGS_LIST_DEFAULTS)])
    parent.searchParams.delete(key);
  const list = settingsParent(section);
  if (list !== null) parent.searchParams.set("section", list);
  return relativeHref(parent);
}

function selectedListParent(url: URL): string | null {
  if (url.pathname === ROUTES.hrSettings) return settingsListParent(url);
  let owned: readonly string[];
  // What a scan found is a view of the start screen of the floor.
  if (url.pathname === ROUTES.palletFloor && url.searchParams.has("seen"))
    owned = ["seen"];
  // On a phone the open chat lies over the list of chats.
  else if (url.pathname === ROUTES.customerLine && url.searchParams.has("chat"))
    owned = ["chat"];
  else if (
    url.pathname === ROUTES.hrEmployees &&
    readEmployeesUrl(url.searchParams).mode !== "LIST"
  )
    owned = ["mode"];
  else if (
    url.pathname === ROUTES.hrTeam &&
    isTeamMonth(url.searchParams.get("view"))
  )
    // `tab` belonged to the list of past days.
    owned = ["view", "tab", ...TEAM_MONTH_KEYS];
  else if (
    url.pathname === ROUTES.hrProfile &&
    readMeView(url.searchParams) !== null
  )
    owned = url.searchParams.has("letter") ? ["letter"] : ["view"];
  else return null;
  const parent = new URL(url);
  for (const key of owned) parent.searchParams.delete(key);
  return relativeHref(parent);
}

/** Audited module parents; hubs have no synthetic previous page. */
export function moduleBackFallback(currentHref: string): string | null {
  const current = internalUrl(currentHref);
  if (!current) return null;
  const selectedParent = selectedListParent(current);
  if (selectedParent) return selectedParent;
  const path = current.pathname;
  if (path === ROUTES.hrReview) {
    const list = new URL(current);
    list.pathname = movedReviewList(list.searchParams);
    return relativeHref(list);
  }
  for (const [child, parent] of [
    [ROUTES.hrAnnouncementsManage, ROUTES.hrAnnouncements],
    [ROUTES.palletJobImport, ROUTES.palletJobs],
    [ROUTES.hrTime, ROUTES.hrProfile],
    [ROUTES.hrHolidays, ROUTES.hrProfile],
    [ROUTES.hrFrozenPeriods, ROUTES.hrTime],
    [ROUTES.hrRoster, ROUTES.hrShifts],
    [ROUTES.hrPayslipImport, ROUTES.hrPayroll],
    [ROUTES.hrSalaries, ROUTES.hrPayroll],
    [ROUTES.hrPayrollSettings, ROUTES.hrPayroll],
  ])
    if (path === child) return parent!;
  if (path.startsWith(`${ROUTES.hrLeaveReview}/`)) return ROUTES.hrApprovals;
  if (/^\/hr\/(leave|requests)\/[^/]+$/.test(path))
    return `${ROUTES.hrRequests}?view=sent`;
  for (const parent of [
    ROUTES.hrAnnouncements,
    ROUTES.hrPayslips,
    ROUTES.hrFrozenPeriods,
  ])
    if (path.startsWith(`${parent}/`)) return parent;
  if (/^\/hr\/employees\/[^/]+$/.test(path)) return ROUTES.hrEmployees;
  if (/^\/hr\/periods\/[^/]+$/.test(path)) return ROUTES.hrPeriods;
  if (/^\/hr\/time\/[^/]+$/.test(path)) return ROUTES.hrTime;
  if (path === ROUTES.customerLineSettings) return ROUTES.customerLine;
  if (path.startsWith(`${ROUTES.customers}/`)) {
    const suffix = path.slice(ROUTES.customers.length + 1).split("/");
    if (suffix.length === 2 && suffix[1] === "edit")
      return `${ROUTES.customers}/${suffix[0]}`;
    return ROUTES.customers;
  }
  // Every Purchasing child (new request, request and order detail, settings) returns to the hub.
  if (path.startsWith(`${ROUTES.purchasing}/`)) return ROUTES.purchasing;
  if (path.startsWith(`${ROUTES.storageMap}/`)) return ROUTES.storageMap;
  if (path.startsWith(`${ROUTES.quotations}/`)) return ROUTES.quotations;
  if (path.startsWith(`${ROUTES.orders}/`)) return ROUTES.orders;
  if (path.startsWith(`${ROUTES.finishedGoods}/`)) {
    const suffix = path.slice(ROUTES.finishedGoods.length + 1).split("/");
    if (suffix[0] === "products" && suffix.length > 2)
      return `${ROUTES.finishedGoods}/${suffix[0]}/${suffix[1]}`;
    return ROUTES.finishedGoods;
  }
  return null;
}

/** Validate a supplied parent without accepting external, cross-module or self destinations. */
export function resolvePageBackFallback(
  currentHref: string,
  requested: string | null | undefined,
): string | null {
  if (requested == null) return null;
  const current = internalUrl(currentHref);
  const parent = internalUrl(requested);
  if (
    !current ||
    !parent ||
    !moduleFor(current.pathname) ||
    moduleFor(current.pathname) !== moduleFor(parent.pathname)
  )
    return null;
  if (current.pathname === parent.pathname) {
    // Only validated editor/record intent can have a parent on this same route.
    const localParent = selectedListParent(current);
    if (!localParent) return null;
    const local = new URL(localParent, internalOrigin);
    local.searchParams.sort();
    const comparable = new URL(parent);
    comparable.searchParams.sort();
    if (relativeHref(local) !== relativeHref(comparable)) return null;
  }
  return relativeHref(parent);
}
