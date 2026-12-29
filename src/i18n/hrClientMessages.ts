import { pickMessages, type MessageNamespace } from "./clientMessages";
import { barcodeScannerKeys } from "./finishedGoodsClientMessages";
import type { MessageCatalogue } from "./messages";

type HrMessageGroup = keyof MessageCatalogue["Hr"];

const calendar = ["range", "filterControls"] as const;
const siteFilters = ["filterControls", "sitePicker"] as const;
const timeFacts = ["duration", "noRecord", "status"] as const;

type WorkflowMessages = {
  readonly hr: readonly HrMessageGroup[];
  readonly shared?: readonly Exclude<MessageNamespace, "Hr">[];
  /** Opens the shared code scanner, which brings its own words. */
  readonly scanner?: true;
  /** Names of permissions, without the rest of the Access screens. */
  readonly access?: readonly (keyof MessageCatalogue["Access"])[];
};

// Include groups used by the whole workflow, including its dialogs and
// conditional states. Keeping each group intact preserves dynamic and ICU keys.
const WORKFLOWS = {
  today: {
    hr: [
      "today",
      "waiting",
      "start",
      "week",
      "myRequests",
      "groups",
      "dayLine",
      "ring",
      "payRun",
      "news",
      "leave",
      "status",
      "write",
    ],
    scanner: true,
  },
  history: {
    hr: [
      "month",
      "dayLine",
      "history",
      "historySummary",
      ...calendar,
      ...timeFacts,
      "plan",
    ],
    shared: ["FilterCalendar", "Table"],
  },
  day: {
    hr: ["day", ...timeFacts, "plan", "correction", "form", "write"],
    shared: ["Navigation"],
  },
  frozen: {
    hr: ["frozen", "pager", ...timeFacts],
    shared: ["AuthorizationRefusal", "Table"],
  },
  requests: {
    hr: [
      "oneRequest",
      "requestForm",
      "files",
      "myRequests",
      "leave",
      "write",
      "day",
      ...timeFacts,
    ],
  },
  approvals: {
    hr: [
      "approvals",
      "leaveReview",
      "oneRequest",
      "myRequests",
      "leave",
      "form",
      "filterControls",
      "pager",
      "write",
    ],
    access: ["features", "actions", "approvals", "builtinRoles"],
  },
  review: {
    hr: [
      "review",
      "pager",
      ...calendar,
      ...timeFacts,
      "plan",
      "day",
      "form",
      "write",
    ],
    shared: ["FilterCalendar"],
  },
  team: {
    hr: [
      "team",
      "timeSheet",
      "month",
      "groups",
      "dayLine",
      "leave",
      "pager",
      "sitePicker",
      "form",
      "write",
      ...calendar,
      ...timeFacts,
    ],
    shared: ["FilterCalendar"],
  },
  employees: {
    hr: [
      "employees",
      "leaving",
      "invite",
      "peopleFile",
      "employeeProfile",
      ...siteFilters,
      "form",
      "pager",
      "write",
    ],
    shared: ["AuthorizationRefusal"],
  },
  person: {
    hr: [
      "person",
      "leaving",
      "invite",
      "employees",
      "employeeProfile",
      ...siteFilters,
      "form",
      "pager",
      "write",
      "plan",
      "pay",
      "files",
    ],
    shared: ["AuthorizationRefusal"],
  },
  periods: {
    hr: [
      "monthEnd",
      "ring",
      "periods",
      "period",
      "duration",
      "form",
      ...siteFilters,
      "pager",
      "range",
      "write",
    ],
    shared: ["AuthorizationRefusal"],
  },
  period: {
    hr: ["period", ...timeFacts, "form", "pager", "write"],
    shared: ["Navigation", "Table"],
  },
  settings: {
    hr: [
      "settings",
      "settingsPages",
      "holidayYear",
      ...siteFilters,
      "pager",
      "form",
      "write",
      "policy",
      "leaveSettings",
      "leave",
      "org",
      "shifts",
    ],
    shared: ["AuthorizationRefusal", "Table"],
  },
  shifts: {
    hr: ["shifts", ...siteFilters, "pager", "form", "plan", "write"],
    shared: ["AuthorizationRefusal", "Table"],
  },
  announcements: {
    hr: ["news", "sitePicker", "pager", "write"],
  },
  notifications: {
    hr: ["notifications", "pager", "write"],
  },
  payslips: {
    hr: ["payslips", "pay", "payRun", "pager"],
  },
  salaries: { hr: ["pay", "write"] },
  payroll: { hr: ["pay", "payRun", "payFiles", "write"] },
  payrollSettings: { hr: ["payRules", "payRun", "write"] },
  payslipImport: {
    hr: ["payslips", "pay", "pager", "write"],
    shared: ["AuthorizationRefusal", "Table"],
  },
  holidays: {
    hr: ["holidayYear", ...siteFilters, "pager", "form", "write"],
    shared: ["AuthorizationRefusal"],
  },
  profile: { hr: ["profile", "plan", "myLetters", "write"] },
} as const satisfies Record<string, WorkflowMessages>;

export type HrMessageWorkflow = keyof typeof WORKFLOWS;

export function pickHrRouteMessages(
  catalogue: Readonly<Record<string, unknown>>,
  workflow: HrMessageWorkflow,
) {
  const {
    hr,
    shared = [],
    access = [],
    scanner,
  }: WorkflowMessages = WORKFLOWS[workflow];
  // Errors are keyed by the server response. Keep the complete shared error
  // group so a known code never falls through to UNKNOWN due to route scoping.
  const groups = ["gate", "errors", ...hr] as const;
  const { Hr, Access } = pickMessages(catalogue, ["Hr", "Access"]);
  // Paged HR lists render the shared page controls.
  const paged = hr.includes("pager") ? (["Pagination"] as const) : [];
  const { JobScan } = scanner ? pickMessages(catalogue, ["JobScan"]) : {};
  return {
    ...pickMessages(catalogue, ["App", "Panel", ...paged, ...shared]),
    ...(JobScan === undefined
      ? {}
      : {
          JobScan: Object.fromEntries(
            barcodeScannerKeys.map((key) => [key, JobScan[key]]),
          ),
        }),
    Hr: Object.fromEntries(groups.map((group) => [group, Hr[group]])),
    ...(access.length > 0
      ? {
          Access: Object.fromEntries(
            access.map((group) => [group, Access[group]]),
          ),
        }
      : {}),
  };
}
