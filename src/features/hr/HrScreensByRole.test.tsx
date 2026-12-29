/**
 * Opens every HR screen as each role, on the real server functions. A screen
 * may only ask what its reader may read: a refused query throws while
 * rendering, and the page falls to `error.tsx`.
 */
import { globSync } from "node:fs";

import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import {
  Component,
  Suspense,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  answered,
  asked,
  refused,
  send,
  signIn,
  told,
} from "../../../tests/fixtures/live-convex";

const place = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const at = {
    path: "/",
    search: "",
    listeners,
    /** Follows a link within the page; one that leaves it changes nothing. */
    go: (href: string) => {
      const url = new URL(href, "https://app.test");
      const path = url.pathname.replace(/^\/(th|en)(?=\/)/, "");
      if (path !== at.path) return;
      at.search = url.search;
      window.history.replaceState({}, "", `/th${path}${url.search}`);
      for (const listener of listeners) listener();
    },
  };
  return at;
});
const useSearch = () =>
  useSyncExternalStore(
    (listener) => {
      place.listeners.add(listener);
      return () => place.listeners.delete(listener);
    },
    () => place.search,
  );
const nothing = () => undefined;
const ROUTER = {
  push: place.go,
  replace: place.go,
  back: nothing,
  forward: nothing,
  refresh: nothing,
  prefetch: nothing,
};
vi.mock("next/navigation", () => ({
  usePathname: () => `/th${place.path}`,
  useParams: () => ({ locale: "th" }),
  useRouter: () => ROUTER,
  useSearchParams: () => new URLSearchParams(useSearch()),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ onClick, href = "", ...props }: ComponentProps<"a">) => (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        event.preventDefault();
        place.go(href);
      }}
    />
  ),
  usePathname: () => place.path,
  useRouter: () => ROUTER,
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    sessionId: "session",
    isSignedIn: true,
    getToken: async () => null,
  }),
  useReverification: (action: unknown) => action,
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { ConvexEffectiveGrantsProvider } from "@/components/providers/ConvexEffectiveGrantsProvider";
import { HrAccessProvider } from "@/components/providers/HrAccessProvider";
import { ApprovalsCount } from "@/components/shell/ApprovalsCount";
import type { HrMessageWorkflow } from "@/i18n/hrClientMessages";
import { messagesFor } from "@/i18n/messages";
import type { AppLocale } from "@/i18n/routing";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { SETTINGS_RULES } from "@/lib/hrSettingsSections";
import { canOpenTarget } from "@/lib/navigation";
import { HR_DESTINATIONS, PERSON_TABS } from "@/lib/navigationHr";
import { DEFAULT_ROLES } from "../../../convex/lib/permissions";
import { addDays } from "../../../convex/model/hr/calendar";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_DEMO_CONFIRMATION, seed } from "../../../convex/staging/hrDemo";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../../../tests/fixtures/convex-tenant-world";
import { ORG_A, HR_USER } from "../../../tests/fixtures/hr-backend";
import { registerTestMutation } from "../../../tests/fixtures/convex-mutation";
import {
  configuredEnvironment,
  renderWithIntl,
} from "../../../tests/fixtures/intl-render";
import { HrAnnouncementsScreen } from "./AnnouncementsScreen";
import { ApprovalsScreen } from "./approvals/ApprovalsScreen";
import { HrLeaveReviewScreen } from "./approvals/LeaveReview";
import { HrDayScreen } from "./DayScreen";
import { HrPayslipsScreen } from "./EmployeePayslipsScreen";
import { HrEmployeesScreen } from "./EmployeesScreen";
import {
  HrFrozenPeriodDetailScreen,
  HrFrozenPeriodsScreen,
} from "./FrozenPeriodsScreen";
import { HrHistoryScreen } from "./HistoryScreen";
import { HrHolidaysScreen } from "./HolidaysScreen";
import { HrNotificationsScreen } from "./NotificationsScreen";
import { HrPayrollScreen } from "./payroll/PayrollScreen";
import { HrPayrollSettingsScreen } from "./payroll/PayrollSettingsScreen";
import { HrSalariesScreen } from "./payroll/SalariesScreen";
import { HrPayslipImportScreen } from "./PayslipImportScreen";
import { HrPeriodDetailScreen } from "./PeriodDetailScreen";
import { HrPeriodsScreen } from "./PeriodsScreen";
import { HrPersonScreen } from "./person/PersonScreen";
import { HrProfileScreen } from "./ProfileScreen";
import { HrOneRequestScreen } from "./requests/OneRequest";
import { HrRequestsScreen } from "./requests/RequestsPage";
import { HrReviewScreen } from "./ReviewScreen";
import { HrSettingsScreen } from "./SettingsScreen";
import { HrShiftListScreen } from "./shifts/ShiftListScreen";
import { HrShiftsScreen } from "./shifts/ShiftsScreen";
import { TeamTodayScreen } from "./team/TeamTodayScreen";
import { HrTodayScreen } from "./TodayScreen";

const messages = messagesFor("th");
const ROLES = [
  "HR_EMPLOYEE",
  "HR_SUPERVISOR",
  "HR_OFFICER",
  "HR_ADMIN",
  "PAYROLL_OFFICER",
  "PAYROLL_APPROVER",
  "ORG_ADMIN",
] as const;

const codesOf = (key: string): readonly string[] =>
  DEFAULT_ROLES.find((role) => role.key === key)!.permissionCodes;

interface Records {
  readonly self: string;
  readonly report: string;
  readonly period: string;
  readonly version: string;
  readonly leave: string;
  readonly reportLeave: string;
  readonly correction: string;
  readonly notice: string;
  readonly payslip: string;
  readonly letter: string;
  readonly day: string;
}
let world: ConvexTenantWorld;
let records: Records;
let changeRole: (role: string) => Promise<void>;

const EVERY_FILE = import.meta.glob("../../../convex/**/*.ts");
/** A page's address, or null when the file only sends the reader elsewhere. */
const PAGES: Readonly<
  Record<
    string,
    | null
    | readonly [
        workflow: HrMessageWorkflow,
        screen: (r: Records) => ReactNode,
        ...queries: ((r: Records) => string)[],
      ]
  >
> = {
  "": null,
  announcements: [
    "announcements",
    () => <HrAnnouncementsScreen />,
    () => "",
    (r) => `notice=${r.notice}`,
    () => "waiting=1",
  ],
  "announcements/[announcementId]": null,
  "announcements/manage": null,
  customize: null,
  employees: [
    "employees",
    () => <HrEmployeesScreen />,
    () => "",
    () => "mode=new",
  ],
  "employees/[employeeId]": [
    "person",
    (r) => <HrPersonScreen employeeId={r.report} />,
    () => "",
    ...PERSON_TABS.map((tab) => () => `tab=${tab}`),
  ],
  holidays: ["holidays", () => <HrHolidaysScreen />],
  leave: null,
  "leave/[requestId]": [
    "requests",
    (r) => <HrOneRequestScreen requestId={r.leave} />,
  ],
  "leave/review": null,
  "leave/review/[requestId]": [
    "approvals",
    (r) => <HrLeaveReviewScreen requestId={r.reportLeave} />,
  ],
  approvals: ["approvals", () => <ApprovalsScreen />],
  notifications: ["notifications", () => <HrNotificationsScreen />],
  payroll: ["payroll", () => <HrPayrollScreen />],
  "payroll/salaries": ["salaries", () => <HrSalariesScreen />],
  "payroll/settings": ["payrollSettings", () => <HrPayrollSettingsScreen />],
  payslips: ["payslips", () => <HrPayslipsScreen />],
  "payslips/[rowId]": [
    "payslips",
    (r) => <HrPayslipsScreen rowId={r.payslip} />,
  ],
  "payslips/import": ["payslipImport", () => <HrPayslipImportScreen />],
  periods: ["periods", () => <HrPeriodsScreen />],
  "periods/[periodId]": [
    "period",
    (r) => <HrPeriodDetailScreen periodId={r.period} />,
    () => "",
    () => "version=1",
    () => "version=1&focus=export",
  ],
  profile: [
    "profile",
    () => <HrProfileScreen />,
    () => "",
    () => "view=details",
    () => "view=documents",
    () => "view=letters",
    (r) => `view=letters&letter=${r.letter}`,
  ],
  requests: [
    "requests",
    () => <HrRequestsScreen />,
    () => "",
    () => "view=sent",
    () => "kind=leave",
    () => "kind=fix",
    () => "kind=ot",
    () => "kind=swap",
    () => "kind=shift",
    () => "kind=holiday",
    () => "kind=expense",
    () => "kind=advance",
  ],
  "requests/[requestId]": [
    "requests",
    (r) => <HrOneRequestScreen requestId={r.correction} />,
  ],
  review: [
    "review",
    () => <HrReviewScreen />,
    (r) => `employee=${r.report}&date=${r.day}`,
  ],
  roster: null,
  settings: [
    "settings",
    () => <HrSettingsScreen />,
    () => "",
    () => "section=policy",
  ],
  "settings/shifts": ["shifts", () => <HrShiftListScreen />],
  shifts: ["shifts", () => <HrShiftsScreen />],
  team: [
    "team",
    () => <TeamTodayScreen />,
    () => "",
    () => "view=month",
    () => "view=days",
  ],
  time: [
    "history",
    () => <HrHistoryScreen />,
    () => "",
    () => "month=2026-09",
    (r) => `day=${r.day}`,
    // The older list, for addresses made for it.
    () => "from=2026-10-01&to=2026-10-31",
  ],
  "time/[date]": ["day", (r) => <HrDayScreen businessDate={r.day} />],
  "time/periods": ["frozen", () => <HrFrozenPeriodsScreen />],
  "time/periods/[versionId]": [
    "frozen",
    (r) => <HrFrozenPeriodDetailScreen versionId={r.version} />,
  ],
  today: ["today", () => <HrTodayScreen />],
};
const VISITS = Object.entries(PAGES).flatMap(([route, page]) => {
  if (page === null) return [];
  const [workflow, render, ...queries] = page;
  return (queries.length === 0 ? [() => ""] : queries).map((query) => ({
    name: `/hr/${route}${query({} as Records) === "" ? "" : ` ?${query({} as Records).replace(/undefined/g, "…")}`}`,
    path: `/hr/${route}`,
    workflow,
    render,
    query,
  }));
});

beforeAll(async () => {
  vi.stubEnv("ALLOW_LOCAL_TEST_SEED", "true");
  world = await createConvexTenantWorld(
    Object.fromEntries(
      Object.entries(EVERY_FILE).map(([path, load]) => [
        path.replace("../../../", "../"),
        load,
      ]),
    ),
  );
  const authorization = await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
  });
  const membershipId = authorization.identities.membershipA;
  await world.t.run((ctx) =>
    ctx.db.patch("memberships", membershipId, { scopeMode: "ORG_WIDE" }),
  );
  changeRole = async (role) => {
    await world.t.run(async (ctx) => {
      for (const held of await ctx.db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", membershipId),
        )
        .collect())
        await ctx.db.delete("membershipRoles", held._id);
      await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId,
        roleId: authorization.rolesA.get(role)!,
        grantedAt: 0,
      });
    });
  };
  records = await seedRecords();
}, 60_000);

/** A little of everything, so the parts inside a page open too. */
async function seedRecords(): Promise<Records> {
  const demo = (await world.t.run((ctx) =>
    (
      seed as unknown as {
        _handler: (ctx: unknown, args: unknown) => Promise<unknown>;
      }
    )._handler(ctx, {
      warehouseId: world.warehouses.alphaA,
      actorUserId: world.userA,
      confirmation: HR_DEMO_CONFIRMATION,
    }),
  )) as { periodId: string; closedVersionId: string; today: string };
  const orgId = world.orgA;
  const own = await world.t.run(async (ctx) => {
    // Without Staff LINE the profile's link to it is refused for everybody.
    await ctx.db.insert("entitlements", {
      orgId,
      key: "staffLine",
      enabled: true,
    });
    let payslips;
    for (const capability of ["LEAVE", "ANNOUNCEMENTS", "PAYSLIPS"] as const)
      payslips = await ctx.db.insert("hrPolicyVersions", {
        orgId,
        capability,
        config: thailandDefaults(),
        effectiveDate: "2020-01-01",
        version: 1,
        draftVersion: 1,
        preset: "TH_TEST",
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: 1,
        activatedByUserId: world.userA,
      });
    const people = await ctx.db.query("hrEmployees").collect();
    const [me, , night] = people;
    const month = { from: "2026-01-01", to: "2026-01-31" };
    const importId = await ctx.db.insert("hrPayslipImports", {
      orgId,
      ...month,
      sourceName: "payroll",
      sourceCsv: "code",
      sourceHash: "hash",
      policyVersionId: payslips!,
      status: "PUBLISHED",
      rowCount: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      publishedAt: 2,
      publishedByUserId: world.userA,
    });
    const payslip = await ctx.db.insert("hrPayslipRows", {
      orgId,
      importId,
      ...month,
      employeeId: me!._id,
      warehouseId: me!.warehouseId,
      employeeCode: me!.code,
      employeeName: me!.displayName,
      paymentDate: "2026-01-31",
      gross: 100,
      deductions: 10,
      net: 90,
      sourceHash: "hash",
      version: 1,
      publishedAt: 2,
    });
    const by = {
      version: 1,
      createdAt: 1,
      createdByUserId: world.userA,
      updatedAt: 1,
      updatedByUserId: world.userA,
    };
    const warned = {
      orgId,
      employeeId: night!._id,
      warehouseId: night!.warehouseId,
      attachmentIds: [],
      ...by,
    };
    const letter = {
      ...warned,
      number: "W-1",
      level: "WRITTEN",
      incidentDate: "2026-01-05",
      subject: "Written warning about a helmet",
      details: "No helmet",
      issuedDate: "2026-01-06",
      validUntil: "2027-01-05",
      status: "ISSUED",
    } as const;
    await ctx.db.insert("hrWarningLetters", letter);
    const ownLetter = await ctx.db.insert("hrWarningLetters", {
      ...letter,
      employeeId: me!._id,
      number: "W-2",
      subject: "Letter to the reader",
    });
    await ctx.db.insert("hrEmployeeDocuments", {
      ...warned,
      type: "EMPLOYMENT_CONTRACT",
      title: "สัญญาจ้าง",
      visibleToEmployee: false,
      status: "ACTIVE",
    });
    const corrections = await ctx.db.query("hrCorrectionRequests").collect();
    const correction = corrections.find((row) => row.employeeId === me!._id)!;
    return {
      self: me!._id,
      report: night!._id,
      payslip,
      letter: ownLetter,
      correction: correction._id,
      day: correction.businessDate,
    };
  });
  await changeRole("ORG_ADMIN");
  let request = 0;
  const requestId = () => `screens-by-role-${(request += 1)}`;
  const notice = await send(
    world,
    HR_USER,
    "mutation",
    "hr/announcements:saveDraft",
    {
      requestId: requestId(),
      expectedVersion: 0,
      title: "Fire drill",
      body: "Meet at the gate at ten.",
      audience: { mode: "ORGANIZATION", warehouseIds: [] },
      acknowledgmentRequired: true,
    },
  );
  await send(world, HR_USER, "mutation", "hr/announcements:publish", {
    requestId: requestId(),
    announcementId: notice.documentId,
    expectedVersion: 1,
  });
  const leaveOf = async (subject: string, employeeId: string, from: string) => {
    await send(world, HR_USER, "mutation", "hr/policies:reconcileOpening", {
      requestId: requestId(),
      employeeId,
      type: "ANNUAL",
      asOf: demo.today,
      granted: 6,
      used: 0,
      reserved: 0,
      paidUsed: 0,
      paidReserved: 0,
      sourceReference: "Signed register",
      expectedVersion: 0,
    });
    const draft = { type: "ANNUAL", from, to: from, reason: "Family day" };
    const preview = await send(
      world,
      subject,
      "query",
      "hr/leave:preview",
      draft,
    );
    const sent = await send(world, subject, "mutation", "hr/leave:submit", {
      requestId: requestId(),
      expectedPreviewHash: preview.previewHash,
      ...draft,
    });
    return sent.documentId as string;
  };
  // A working day of both people, soon.
  let from = addDays(demo.today, 7);
  while ([0, 6].includes(new Date(`${from}T00:00:00Z`).getUTCDay()))
    from = addDays(from, 1);
  return {
    ...own,
    period: demo.periodId,
    version: demo.closedVersionId,
    notice: notice.documentId as string,
    leave: await leaveOf(HR_USER, own.self, from),
    reportLeave: await leaveOf("local_hr_staff", own.report, from),
  };
}

/** Stands where `error.tsx` does. */
class PageError extends Component<
  { readonly children: ReactNode },
  { readonly error?: Error }
> {
  override state: { readonly error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error === undefined ? (
      this.props.children
    ) : (
      <p data-testid="page-error">{this.state.error.message}</p>
    );
  }
}

async function open(
  path: string,
  query: string,
  ui: ReactNode,
  hrWorkflow?: HrMessageWorkflow,
  locale: AppLocale = "th",
) {
  signIn(world, { subject: HR_USER, org_id: ORG_A });
  place.path = path;
  place.search = query === "" ? "" : `?${query}`;
  window.history.replaceState({}, "", `/th${path}${place.search}`);
  renderWithIntl(
    <PageError>
      <HrAccessProvider>
        <ConvexEffectiveGrantsProvider>
          <NavigationGuardProvider>
            <Suspense fallback="loading">{ui}</Suspense>
          </NavigationGuardProvider>
        </ConvexEffectiveGrantsProvider>
      </HrAccessProvider>
    </PageError>,
    {
      environment: configuredEnvironment,
      locale,
      ...(hrWorkflow === undefined ? {} : { hrWorkflow }),
    },
  );
  await answered();
}

/** Opens what is folded away on the page: tabs, details and side panels. */
async function openEveryPart() {
  const seen = new Set<string>();
  for (let step = 0; step < 40; step += 1) {
    const next = [
      ...document.querySelectorAll<HTMLElement>(
        `button:not(:disabled), summary, a[href*="${place.path}?"]`,
      ),
    ].find((part) => !seen.has(nameOf(part)));
    if (next === undefined) return;
    seen.add(nameOf(next));
    act(() => {
      fireEvent.mouseDown(next);
      fireEvent.click(next);
    });
    await answered();
  }
}
const nameOf = (part: HTMLElement) =>
  `${part.tagName} ${part.getAttribute("aria-label") ?? part.textContent}`;

afterEach(() => vi.restoreAllMocks());

it("has a line for every page of the HR module", () => {
  const files = globSync("**/page.tsx", {
    cwd: "src/app/[locale]/(desktop)/hr",
  }).map((file) => file.replace(/\/?page\.tsx$/, ""));
  expect(files.length).toBeGreaterThan(0);
  expect(Object.keys(PAGES).sort()).toEqual(files.sort());
});

it("finds a screen that asks what its reader may not open", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await changeRole("HR_EMPLOYEE");
  const Curious = () => <p>{String(useQuery(hrRefs.departmentOptions, {}))}</p>;
  await open("/hr/today", "", <Curious />);
  expect(screen.getByTestId("page-error")).toBeInTheDocument();
  expect(refused).toEqual([
    expect.stringContaining("hr/org:departmentOptions"),
  ]);
});

it("a payroll officer finds closed periods to download, and nothing to close", async () => {
  await changeRole("PAYROLL_OFFICER");
  await open("/hr/periods", "", <HrPeriodsScreen />, "periods");
  expect(screen.getByTestId("hr-period-export")).toBeEnabled();
  expect(screen.queryByTestId("hr-period-new")).toBeNull();
  expect(screen.queryByTestId("hr-month-close")).toBeNull();
  expect(screen.queryByTestId("hr-period-revise")).toBeNull();
  await changeRole("HR_ADMIN");
  await open("/hr/periods", "", <HrPeriodsScreen />, "periods");
  expect(screen.getAllByTestId("hr-period-new")).not.toEqual([]);
});

describe.each(ROLES)("as %s", (role) => {
  beforeAll(() => changeRole(role));
  it.each(VISITS)(
    "opens $name",
    async ({ path, query, render, workflow }) => {
      // Commands are not the subject here: each stays unanswered.
      for (const reference of Object.values(hrRefs))
        registerTestMutation(reference, () => new Promise(() => undefined));
      await open(path, query(records), render(records), workflow);
      // The menu and search offer a page to exactly those it opens for.
      const address = [path, query(records)].filter(Boolean).join("?");
      const offered = HR_DESTINATIONS.filter(
        ({ kind, href }) => kind !== "SECTION" && href === address,
      );
      const opens = screen.queryByTestId("hr-denied") === null;
      const isOffered = offered.some(({ key }) =>
        canOpenTarget({ key }, codesOf(role)),
      );
      // Approvals opens for all staff. Without a permission of their own they
      // get it in the menu while something waits (`useVisibleNavigation`).
      if (path === "/hr/approvals" && !isOffered) expect(opens).toBe(true);
      // Team today and its days open for a stand-in too; see the last test.
      else if (offered.length > 0) expect(opens).toBe(isOffered);
      await openEveryPart();
      expect(refused).toEqual([]);
      expect(screen.queryByTestId("page-error")).toBeNull();
      expect(asked.size).toBeGreaterThan(0);
    },
    30_000,
  );
});

const REST_ROWS =
  "company organization holidays shifts leave notices payslips reminders documents devices";
it.each([
  ["HR_OFFICER", "holidays shifts policy"],
  ["HR_ADMIN", `${REST_ROWS} policy`],
  // Only who may see roles gets the row that opens the Access page.
  ["ORG_ADMIN", `${REST_ROWS} access policy`],
])("%s finds only their own rows in HR settings", async (role, own) => {
  await changeRole(role);
  await open("/hr/settings", "section=rest", <HrSettingsScreen />, "settings");
  expect(
    screen
      .getAllByTestId(/^hr-settings-row-/)
      .map((row) => row.dataset.testid?.replace("hr-settings-row-", ""))
      .join(" "),
  ).toBe(own);
});

const SETTINGS_PAGES = [
  ...SETTINGS_RULES,
  "company",
  "organization",
  "holidays",
  "leave",
  "notices",
  "payslips",
  "reminders",
  "documents",
  "devices",
  "policy",
] as const;
it.each([
  ["HR_EMPLOYEE", []],
  ["HR_OFFICER", ["holidays", "policy"]],
  ["HR_ADMIN", SETTINGS_PAGES],
  ["PAYROLL_OFFICER", []],
] as const)(
  "%s opens only their own settings pages, and none asks for more",
  async (role, own) => {
    await changeRole(role);
    const opened: string[] = [];
    for (const section of SETTINGS_PAGES) {
      await open(
        "/hr/settings",
        `section=${section}`,
        <HrSettingsScreen />,
        "settings",
      );
      if (screen.queryByTestId("hr-denied") === null) opened.push(section);
      expect(screen.queryByTestId("page-error")).toBeNull();
      cleanup();
    }
    expect(refused).toEqual([]);
    expect(opened).toEqual(own);
  },
  30_000,
);

it.each([
  ["PAYROLL_APPROVER", ["job", "shift", "pay"], false],
  ["PAYROLL_OFFICER", ["job", "shift", "private", "files", "pay"], false],
  ["HR_OFFICER", ["job", "shift", "private", "files", "access"], true],
  [
    "HR_ADMIN",
    ["job", "shift", "private", "files", "warnings", "access"],
    true,
  ],
] as const)(
  "%s finds only these parts of an employee: %j",
  async (role, parts, changes) => {
    await changeRole(role);
    const page = () => <HrPersonScreen employeeId={records.report} />;
    for (const tab of PERSON_TABS) {
      const path = `/hr/employees/${records.report}`;
      await open(path, `tab=${tab}`, page(), "person");
      const tabs = screen.getAllByRole("tab");
      expect(tabs.map((one) => one.textContent)).toEqual(
        parts.map((part) => messages.Hr.person.tab[part]),
      );
      // A link to a part that is not theirs opens the first one instead.
      const open_ = (parts as readonly string[]).includes(tab) ? tab : "job";
      expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
        messages.Hr.person.tab[open_],
      );
      // Readers change nothing, in no part of the record.
      if (!changes)
        for (const button of screen.queryAllByRole("button"))
          expect(button).toHaveAccessibleName(
            /^(ย้อนกลับ|เปิด|แสดง|ประวัติ|สัญญาจ้าง|เข้าสู่ระบบ)/,
          );
      expect(refused).toEqual([]);
      cleanup();
    }
  },
  30_000,
);

it.each(["th", "en"] as const)(
  "an HR officer's page of a warned employee says nothing about warnings or pay (%s)",
  async (locale) => {
    await changeRole("HR_OFFICER");
    for (const tab of PERSON_TABS) {
      await open(
        `/hr/employees/${records.report}`,
        `tab=${tab}`,
        <HrPersonScreen employeeId={records.report} />,
        "person",
        locale,
      );
      const words = [
        document.body.textContent,
        ...[...document.querySelectorAll("[aria-label], [title]")].flatMap(
          (part) => [
            part.getAttribute("aria-label"),
            part.getAttribute("title"),
          ],
        ),
      ].join(" ");
      expect(words).toContain("EMP-DEMO");
      expect(words).not.toMatch(/warning|salar|\bpay\b|เตือน|เงินเดือน/i);
      expect(JSON.stringify(told())).not.toMatch(/warning|salar|เตือน/i);
      expect(
        [...asked].filter((name) => /warning|payroll|salary/i.test(name)),
      ).toEqual([]);
      expect(refused).toEqual([]);
      cleanup();
    }
  },
  30_000,
);

/** Somebody with a team who is away; the reader, with no role of theirs, stands in. */
const leaveTeamToReader = () =>
  world.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      clerkUserId: "user_away",
      displayName: "Away",
      status: "ACTIVE",
    });
    const membershipId = await ctx.db.insert("memberships", {
      orgId: world.orgA,
      userId,
      clerkMembershipId: "orgmem_away",
      status: "ACTIVE",
      scopeMode: "ORG_WIDE",
      effectiveFrom: 0,
    });
    const roles = await ctx.db.query("roles").collect();
    await ctx.db.insert("membershipRoles", {
      orgId: world.orgA,
      membershipId,
      roleId: roles.find(
        ({ orgId, key }) => orgId === world.orgA && key === "HR_SUPERVISOR",
      )!._id,
      grantedAt: 0,
    });
    await ctx.db.patch("hrEmployees", records.report as never, {
      supervisorUserId: userId,
    });
    await ctx.db.insert("hrApprovalDelegations", {
      orgId: world.orgA,
      delegatorUserId: userId,
      delegateUserId: world.userA,
      fromDate: "2020-01-01",
      toDate: "2099-12-31",
      kinds: ["TIME"],
      reason: "Away",
      createdAt: 0,
      createdByUserId: userId,
    });
  });

it("a stand-in finds the team of whoever is away, its month and one day, and nothing more", async () => {
  for (const reference of Object.values(hrRefs))
    registerTestMutation(reference, () => new Promise(() => undefined));
  await changeRole("HR_EMPLOYEE");
  const team = async (query: string) => {
    await open(
      "/hr/team",
      query,
      <ApprovalsCount>
        <TeamTodayScreen />
      </ApprovalsCount>,
      "team",
    );
  };
  await team("");
  expect(screen.getByTestId("hr-denied")).toBeVisible();
  cleanup();

  await leaveTeamToReader();
  await team("");
  expect(screen.queryByTestId("hr-denied")).toBeNull();
  expect(screen.getAllByTestId("team-line")).not.toEqual([]);
  await openEveryPart();
  cleanup();
  await team("view=month");
  expect(screen.queryByTestId("hr-denied")).toBeNull();
  expect(screen.queryByTestId("hr-error")).toBeNull();
  await openEveryPart();
  cleanup();
  await open(
    "/hr/review",
    `employee=${records.report}&date=${records.day}`,
    <ApprovalsCount>
      <HrReviewScreen />
    </ApprovalsCount>,
    "review",
  );
  expect(screen.queryByTestId("hr-denied")).toBeNull();
  expect(screen.queryByTestId("hr-error")).toBeNull();
  await openEveryPart();
  expect(refused).toEqual([]);
  expect(screen.queryByTestId("page-error")).toBeNull();
}, 30_000);
