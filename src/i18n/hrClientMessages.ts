import { pickMessages, type MessageNamespace } from "./clientMessages";
import type { MessageCatalogue } from "./messages";

type HrMessageGroup = keyof MessageCatalogue["Hr"];

const calendar = ["range", "filterControls"] as const;
const siteFilters = ["filterControls", "sitePicker"] as const;
const timeFacts = ["duration", "noRecord", "status"] as const;

type WorkflowMessages = {
  readonly hr: readonly HrMessageGroup[];
  readonly shared?: readonly Exclude<MessageNamespace, "Hr">[];
  /** Names of permissions, without the rest of the Access screens. */
  readonly access?: readonly (keyof MessageCatalogue["Access"])[];
};

// Include groups used by the whole workflow, including its dialogs and
// conditional states. Keeping each group intact preserves dynamic and ICU keys.
const WORKFLOWS = {
  today: {
    hr: [
      "today",
      "news",
      "plan",
      "holidays",
      "status",
      "write",
      "homeUpdates",
      "shortcuts",
    ],
  },
  history: {
    hr: ["history", "historySummary", ...calendar, ...timeFacts, "plan"],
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
    hr: ["requests", "day", ...calendar, ...timeFacts],
    shared: ["FilterCalendar", "Pagination"],
  },
  approvals: {
    hr: ["approvals", "leave", "form", "filterControls", "pager", "write"],
    access: ["features", "actions", "approvals", "builtinRoles"],
  },
  review: {
    hr: [
      "review",
      "notifications",
      "pager",
      ...calendar,
      "sitePicker",
      ...timeFacts,
      "plan",
      "day",
      "form",
      "write",
    ],
    shared: ["FilterCalendar"],
  },
  employees: {
    hr: [
      "employees",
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
      "employees",
      "employeeProfile",
      ...siteFilters,
      "form",
      "pager",
      "write",
      "plan",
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
      "holidays",
      ...siteFilters,
      "pager",
      "form",
      "write",
      "policy",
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
  leave: {
    hr: ["leave", "write", "pager"],
  },
  payslips: {
    hr: ["payslips", "pager"],
  },
  payslipImport: {
    hr: ["payslips", "pager", "write"],
    shared: ["AuthorizationRefusal", "Table"],
  },
  holidays: { hr: ["holidays"], shared: ["AuthorizationRefusal"] },
  profile: { hr: ["profile", "plan"] },
  shortcuts: { hr: ["shortcuts", "write"] },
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
  }: WorkflowMessages = WORKFLOWS[workflow];
  // Errors are keyed by the server response. Keep the complete shared error
  // group so a known code never falls through to UNKNOWN due to route scoping.
  const groups = ["gate", "errors", ...hr] as const;
  const { Hr, Access } = pickMessages(catalogue, ["Hr", "Access"]);
  // Paged HR lists render the shared page controls.
  const paged = hr.includes("pager") ? (["Pagination"] as const) : [];
  return {
    ...pickMessages(catalogue, ["App", "Panel", ...paged, ...shared]),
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
