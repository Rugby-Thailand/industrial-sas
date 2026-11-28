import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { chooseOption, selectedLabel } from "@tests/fixtures/select-control";

const state = vi.hoisted(() => ({
  access: { status: "READY", permissions: ["aiUsage.read"] } as {
    status: string;
    permissions: string[];
    clerkScope?: { clerkOrgId: string; clerkUserId: string };
    timezone?: string;
  },
  summary: undefined as unknown,
  summaryArgs: [] as unknown[],
  /** Answer of aiUsage/views:get; an Error answers as a failed read. */
  view: undefined as unknown,
  viewArgs: [] as unknown[],
  createView: vi.fn(),
  /** Answers the paged filter option and label queries. */
  dimension: (_name: string, _args: Record<string, unknown>): unknown =>
    undefined,
  query: vi.fn(),
  refresh: vi.fn(),
  client: null as unknown,
}));
// The real client is stable across renders.
state.client = { query: (...args: unknown[]) => state.query(...args) };

vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (reference: Parameters<typeof name>[0], args: unknown) => {
      if (args === "skip") return undefined;
      if (name(reference).startsWith("aiUsage/dimensions:"))
        return state.dimension(
          name(reference),
          args as Record<string, unknown>,
        );
      return undefined;
    },
    useQuery_experimental: ({
      query,
      args,
    }: {
      query: Parameters<typeof name>[0];
      args: unknown;
    }) => {
      if (args !== "skip" && name(query) === "aiUsage/views:get") {
        state.viewArgs.push(args);
        if (state.view instanceof Error)
          return { status: "error", error: state.view };
        return state.view === undefined
          ? { status: "pending" }
          : { status: "success", data: state.view };
      }
      if (args === "skip" || name(query) !== "aiUsage/reports:summary")
        return { status: "pending" };
      state.summaryArgs.push(args);
      if (state.summary instanceof Error)
        return { status: "error", error: state.summary };
      return state.summary === undefined
        ? { status: "pending" }
        : { status: "success", data: state.summary };
    },
    useMutation: (reference: Parameters<typeof name>[0]) =>
      name(reference) === "aiUsage/views:create" ? state.createView : vi.fn(),
    useConvex: () => state.client,
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: state.refresh }),
}));
vi.mock("@/components/providers/AiUsageAccessProvider", () => ({
  useAiUsageAccess: () => state.access,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: unknown }) => (
    <a href={href}>{children as never}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ai-usage",
}));
// The report must not depend on storage access: a denied workspace is irrelevant.
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    denied: true,
    permissionsReady: false,
    navigationPermissions: [],
  }),
}));

import { AiUsageScreen as Screen } from "./AiUsageScreen";
import { RecentActivity } from "./RecentActivity";
import { UsageBreakdown } from "./UsageBreakdown";
import type { UsageEstimate } from "@/lib/aiUsage/estimateSources";

const LOADED = Date.parse("2026-10-11T07:00:00Z");
const estimateOf = (
  rate: number | null,
  percent: number | null,
): UsageEstimate => ({
  version: 1,
  loadedAt: LOADED,
  fx:
    rate === null
      ? { status: "UNAVAILABLE" }
      : {
          status: "READY",
          value: { rate, date: "2026-10-11", fetchedAt: LOADED },
        },
  funding:
    percent === null
      ? { status: "UNAVAILABLE" }
      : {
          status: "READY",
          value: { percent, minimumUsd: 0.8, fetchedAt: LOADED },
        },
});
const NO_ESTIMATE = estimateOf(null, null);
/** The export trigger names the CSV's real scope: range and timezone. */
const EXPORT_NAME = "Export CSV, 2026-10-01 – 2026-10-15 (Asia/Bangkok)";
/** The report with an already-resolved server snapshot. */
function AiUsageScreen({
  estimate = NO_ESTIMATE,
}: {
  readonly estimate?: UsageEstimate | Promise<UsageEstimate>;
}) {
  return <Screen estimate={Promise.resolve(estimate)} />;
}

const metrics = (overrides: Record<string, number> = {}) => ({
  operationCount: 0,
  attemptCount: 0,
  successCount: 0,
  pendingCount: 0,
  knownCostUsdNano: 0,
  unknownAttemptCount: 0,
  incompleteOperationCount: 0,
  completeOperationCount: 0,
  completeCostUsdNano: 0,
  totalDurationMs: 0,
  finishedOperationCount: 0,
  ...overrides,
});
const report = {
  range: {
    from: "2026-10-01",
    to: "2026-10-15",
    start: Date.parse("2026-09-30T17:00:00Z"),
    end: Date.parse("2026-10-15T17:00:00Z"),
    utcDays: [20361],
    timezone: "Asia/Bangkok",
  },
  complete: true,
  byFeature: {
    JOB_TICKET_SCAN: metrics({ operationCount: 2, attemptCount: 3 }),
    LOCATION_LABEL_SCAN: metrics({
      operationCount: 1,
      attemptCount: 1,
      knownCostUsdNano: 120_000,
      completeOperationCount: 1,
      completeCostUsdNano: 120_000,
    }),
    AI_SEARCH: metrics(),
  },
  models: [],
  environments: [],
  breakdown: [],
  trackingStartedAt: null,
  users: [],
  warehouses: [],
};
const item = (id: string, overrides: Record<string, unknown> = {}) => ({
  operationId: id,
  startedAt: Date.parse("2026-10-15T05:00:00Z"),
  feature: "JOB_TICKET_SCAN",
  environment: "local",
  actorUserId: "user-a",
  actorName: `Actor ${id}`,
  warehouseId: "wh-a",
  warehouseName: "Warehouse ALPHA",
  requestedModel: "openai/gpt-6-luna",
  actualModels: ["openai/gpt-6-luna"],
  status: "SUCCEEDED",
  attemptCount: 1,
  knownCostUsdNano: 200_000,
  unknownAttemptCount: 0,
  durationMs: 1_000,
  ...overrides,
});
const page = (items: unknown[], continueCursor: string | null = null) => ({
  ok: true,
  requestId: "q",
  value: { timezone: "Asia/Bangkok", items, continueCursor },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function openEstimate() {
  const section = within(screen.getByTestId("usage-estimate"));
  fireEvent.click(section.getByText("Estimate details"));
  await section.findByRole("link", { name: /Frankfurter/ });
  return section;
}

beforeEach(() => {
  // Each case starts from the standard entry; link state is per case.
  window.history.replaceState(null, "", "/en/ai-usage");
  // Keep the READY source fixtures fresh regardless of when CI runs. Individual
  // stale-source cases still supply their older timestamp and STALE status.
  vi.spyOn(Date, "now").mockReturnValue(LOADED);
  state.access = { status: "READY", permissions: ["aiUsage.read"] };
  state.summary = { ok: true, requestId: "q", value: report };
  state.summaryArgs = [];
  state.view = undefined;
  state.viewArgs = [];
  state.createView = vi.fn();
  state.query.mockReset().mockResolvedValue(page([]));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AiUsageScreen access", () => {
  it("opens the report for a usage-only reader with the automatic estimate and no settings form", async () => {
    renderWithIntl(<AiUsageScreen estimate={estimateOf(33.5, 5.5)} />, {
      locale: "en",
    });
    expect(
      await screen.findByRole("button", { name: /Location label photos/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Recent activity" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Estimate details" }),
    ).toBeInTheDocument();
    const details = screen
      .getByTestId("usage-estimate")
      .querySelector("details")!;
    const toggle = details.querySelector("summary")!;
    expect(details).not.toHaveAttribute("open");
    expect(
      within(details).queryByRole("link", { name: /Frankfurter/ }),
    ).toBeNull();
    fireEvent.click(toggle);
    const sourceLink = await within(details).findByRole("link", {
      name: /Frankfurter/,
    });
    expect(details).toHaveAttribute("open");
    expect(sourceLink).toBeVisible();
    fireEvent.click(toggle);
    await waitFor(() => expect(sourceLink).not.toBeInTheDocument());
    expect(details).not.toHaveAttribute("open");
    expect(screen.queryByText("Baht estimate settings")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
    await waitFor(() => expect(state.query).toHaveBeenCalled());
  });

  it("loads expanded details from the latest snapshot and skips closed content", async () => {
    const pending = deferred<UsageEstimate>();
    const view = renderWithIntl(<AiUsageScreen estimate={pending.promise} />, {
      locale: "en",
      preserveProviders: true,
    });
    await screen.findByText("Estimate details");
    const section = await openEstimate();
    expect(section.getAllByText("Loading today's rate…")).toHaveLength(3);
    await act(async () => pending.resolve(estimateOf(33.5, 5.5)));
    expect(await section.findByText("33.5000")).toBeVisible();
    fireEvent.click(section.getByText("Estimate details"));
    await waitFor(() => expect(section.queryByText("33.5000")).toBeNull());
    view.rerender(<AiUsageScreen estimate={estimateOf(40, 5)} />);
    await openEstimate();
    expect(await section.findByText("40.0000")).toBeVisible();
  });

  it.each([
    ["NONE", [], "You need AI usage report permission to view this page."],
    [
      "READY",
      ["aiUsage.configure"],
      "You need AI usage report permission to view this page.",
    ],
    ["LOADING", [], "Loading AI usage…"],
  ])(
    "answers %s %j without reading the report",
    (status, permissions, text) => {
      state.access = { status, permissions };
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.queryByText("Job ticket photos")).toBeNull();
    },
  );
});

const statement = () => screen.getByRole("region", { name: "Period total" });

describe("AiUsageScreen statement and feature strip", () => {
  const withReport = (value: Record<string, unknown>) => {
    state.summary = {
      ok: true,
      requestId: "q",
      value: { ...report, ...value },
    };
  };
  const entry = (kind: string) => screen.getByTestId(`usage-feature-${kind}`);
  const breakdown = () =>
    within(
      screen.getByRole("region", {
        name: "Usage breakdown (scrollable table)",
      }),
    );
  /** Group rows only; the footer repeats the totals. */
  const groupRows = () =>
    within(
      screen
        .getByRole("region", { name: "Usage breakdown (scrollable table)" })
        .querySelector("tbody")!,
    );

  it("totals confirmed USD and estimates baht only from the automatic rate and published fee", async () => {
    withReport({
      byFeature: {
        JOB_TICKET_SCAN: metrics({
          operationCount: 2,
          attemptCount: 3,
          knownCostUsdNano: 1_000_000_000,
          completeOperationCount: 1,
          completeCostUsdNano: 400_000_000,
        }),
        LOCATION_LABEL_SCAN: metrics({
          operationCount: 1,
          attemptCount: 1,
          knownCostUsdNano: 500_000_000,
          completeOperationCount: 1,
          completeCostUsdNano: 500_000_000,
        }),
        AI_SEARCH: metrics(),
      },
    });
    renderWithIntl(<AiUsageScreen estimate={estimateOf(40, 5)} />, {
      locale: "en",
    });
    const total = within(statement());
    expect(total.getByText("US$1.50")).toBeInTheDocument();
    expect(total.getByText("All features, users and warehouses")).toBeVisible();
    // 1.5 USD × 40 = ฿60 inference; a 5% funding fee estimate adds ฿3.
    expect(await total.findByText("≈ ฿63.0000")).toBeInTheDocument();
    expect(total.getByText("≈ ฿60.0000")).toBeInTheDocument();
    expect(
      total.getByText(
        "Inference ฿60.0000 + funding fee estimate 5.00% ฿3.0000",
      ),
    ).toBeInTheDocument();
    const photos = within(entry("JOB_TICKET_SCAN"));
    // Retries add provider calls, never photos.
    expect(photos.getByText("2")).toBeInTheDocument();
    expect(photos.getByText(/3 calls · 1 retry · US\$1\.00/)).toBeVisible();
    // The average uses only fully priced operations: 0.4 USD, not 1.0 / 2.
    expect(
      photos.getByText(/Average per photo US\$0\.40 · 1 fully priced/),
    ).toBeVisible();
    expect(
      within(entry("AI_SEARCH")).getByText("No usage in this period."),
    ).toBeInTheDocument();
    const settings = await openEstimate();
    expect(settings.getByText("40.0000")).toBeInTheDocument();
    expect(settings.getByText("5.0%")).toBeInTheDocument();
    expect(
      settings.getByText(/Minimum US\$0\.80 per purchase/),
    ).toBeInTheDocument();
    expect(
      settings.getByText(/Reference rate for 2026-10-11/),
    ).toBeInTheDocument();
  });

  it("shows unavailable sources honestly and never substitutes a rate or zero fee", async () => {
    withReport({
      byFeature: {
        ...report.byFeature,
        JOB_TICKET_SCAN: metrics({
          operationCount: 1,
          attemptCount: 1,
          knownCostUsdNano: 1_000_000_000,
        }),
      },
    });
    const view = renderWithIntl(<AiUsageScreen />, { locale: "en" });
    const total = within(statement());
    expect(await total.findByText("THB rate unavailable")).toBeVisible();
    expect(total.getByText("Not estimated")).toBeVisible();
    expect(total.getByText("US$1.00012")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("฿");
    const sources = await openEstimate();
    expect(
      sources.getAllByText("Unavailable · not used in estimates"),
    ).toHaveLength(2);
    view.unmount();
    // A rate without a published fee estimates inference only.
    renderWithIntl(<AiUsageScreen estimate={estimateOf(30, null)} />, {
      locale: "en",
    });
    const partial = within(statement());
    // The baht equivalent stays; no total is claimed without the fee policy.
    expect(await partial.findAllByText("≈ ฿30.0036")).toHaveLength(1);
    expect(partial.getByText("Not estimated")).toBeVisible();
    expect(partial.getByText("Funding fee policy unavailable")).toBeVisible();
    expect(partial.queryByText(/funding fee estimate 0/)).toBeNull();
  });

  it("labels a source stale when its refresh window passed", async () => {
    const old = LOADED - 3 * 86_400_000;
    renderWithIntl(
      <AiUsageScreen
        estimate={{
          ...estimateOf(33.5, 5.5),
          fx: {
            status: "STALE",
            value: { rate: 33.5, date: "2026-10-08", fetchedAt: old },
          },
        }}
      />,
      { locale: "en" },
    );
    expect(
      await within(statement()).findByText("Rate or fee is out of date"),
    ).toBeVisible();
    expect(
      screen.getByTestId("usage-estimate").querySelector("details"),
    ).not.toHaveAttribute("open");
    await openEstimate();
    expect(await screen.findByText(/^Stale · checked/)).toBeInTheDocument();
    expect(screen.getByText(/Reference rate for 2026-10-08/)).toBeVisible();
  });

  it("keeps unknown cost distinct from a confirmed zero", async () => {
    withReport({
      byFeature: {
        JOB_TICKET_SCAN: metrics({
          operationCount: 1,
          attemptCount: 2,
          unknownAttemptCount: 2,
          pendingCount: 1,
        }),
        LOCATION_LABEL_SCAN: metrics(),
        AI_SEARCH: metrics({
          operationCount: 1,
          attemptCount: 1,
          completeOperationCount: 1,
        }),
      },
    });
    renderWithIntl(<AiUsageScreen estimate={estimateOf(40, 5)} />, {
      locale: "en",
    });
    const photos = within(entry("JOB_TICKET_SCAN"));
    expect(photos.getByText("Cost unavailable")).toBeInTheDocument();
    expect(photos.queryByText(/US\$0\.00/)).toBeNull();
    expect(photos.getByText("2 calls without cost data")).toBeInTheDocument();
    expect(photos.getByText("1 operation pending")).toBeInTheDocument();
    expect(photos.getByText(/no fully priced operations yet/)).toBeVisible();
    expect(
      within(entry("AI_SEARCH")).getByText(/1 call · 0 retries · US\$0\.00/),
    ).toBeVisible();
    // The total is a lower bound and says so.
    const total = within(statement());
    expect(total.getByText("US$0.00")).toBeInTheDocument();
    expect(total.getByText("2 calls without cost data")).toBeInTheDocument();
    expect(total.getByText("1 operation pending")).toBeInTheDocument();
    expect(await total.findAllByText("≈ ฿0.0000")).toHaveLength(2);
  });

  it("pages a long breakdown without dropping or recomputing groups", async () => {
    withReport({
      users: Array.from({ length: 60 }, (_, n) => ({
        id: `user-${n}`,
        name: `Operator ${String(n).padStart(2, "0")}`,
      })),
      breakdown: Array.from({ length: 60 }, (_, n) => ({
        feature: "JOB_TICKET_SCAN",
        actorUserId: `user-${n}`,
        requestedModel: "fixture-model",
        environment: "local",
        metrics: metrics({ operationCount: 1, attemptCount: 1 }),
      })),
    });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    const rows = () => groupRows().getAllByRole("rowheader");
    expect(rows()).toHaveLength(25);
    expect(screen.getByText("1–25 of 60 groups")).toBeInTheDocument();
    const pager = screen.getByRole("navigation", {
      name: "Usage breakdown pages",
    });
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    expect(screen.getByText("51–60 of 60 groups")).toBeInTheDocument();
    expect(rows()).toHaveLength(10);
    expect(rows()[9]).toHaveTextContent("Operator 59");
    expect(
      within(pager).getByRole("button", { name: "Next page" }),
    ).toBeDisabled();
  });

  it("keeps the open mobile disclosure on the same group after a live insertion", async () => {
    const first = {
      feature: "JOB_TICKET_SCAN",
      actorUserId: "operator-a",
      requestedModel: "model-a",
      environment: "local",
      metrics: metrics({ operationCount: 1, attemptCount: 1 }),
    };
    const users = [
      { id: "operator-a", name: "Operator A" },
      { id: "operator-b", name: "Operator B" },
    ];
    withReport({ users, breakdown: [first] });
    const view = renderWithIntl(<AiUsageScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    await screen.findByTestId("usage-estimate");
    const region = screen.getByRole("region", {
      name: "Usage breakdown (scrollable table)",
    });
    const details = region.querySelector("details")!;
    details.open = true;
    withReport({
      users,
      breakdown: [{ ...first, actorUserId: "operator-b" }, first],
    });
    view.rerender(<AiUsageScreen />);
    const reordered = region.querySelectorAll("details");
    expect(reordered).toHaveLength(2);
    expect(reordered[0]).not.toHaveAttribute("open");
    expect(reordered[1]).toBe(details);
    expect(details).toHaveAttribute("open");
    expect(details.querySelector("summary")).toHaveAccessibleName(/Operator A/);
  });

  it.each([[null], [estimateOf(40, 5)]])(
    "shows an unknown-only breakdown without a numeric cost or baht estimate (%#)",
    async (estimate) => {
      withReport({
        breakdown: [
          {
            feature: "JOB_TICKET_SCAN",
            actorUserId: "user-a",
            requestedModel: "fixture-model",
            environment: "local",
            metrics: metrics({
              operationCount: 1,
              attemptCount: 1,
              unknownAttemptCount: 1,
              incompleteOperationCount: 1,
            }),
          },
        ],
      });
      renderWithIntl(<AiUsageScreen estimate={estimate ?? NO_ESTIMATE} />, {
        locale: "en",
      });
      await screen.findByTestId("usage-estimate");
      expect(groupRows().getByText("Cost unavailable")).toBeInTheDocument();
      expect(
        groupRows().getByText("1 call without cost data"),
      ).toBeInTheDocument();
      expect(breakdown().queryByText(/^US\$/)).toBeNull();
      expect(breakdown().queryByText(/฿/)).toBeNull();
    },
  );

  it.each([
    [1, 0, 0, "US$0.00", "≈ ฿0.0000"],
    [2, 1, 0, "US$0.00", "≈ ฿0.0000"],
    [2, 1, 200_000, "US$0.0002", "≈ ฿0.0080"],
  ])(
    "keeps reported zero and confirmed partial cost in the breakdown (%s calls, %s unknown)",
    async (attemptCount, unknownAttemptCount, knownCostUsdNano, usd, baht) => {
      withReport({
        breakdown: [
          {
            feature: "JOB_TICKET_SCAN",
            actorUserId: "user-a",
            requestedModel: "fixture-model",
            environment: "local",
            metrics: metrics({
              operationCount: 1,
              attemptCount,
              unknownAttemptCount,
              knownCostUsdNano,
            }),
          },
        ],
      });
      renderWithIntl(<AiUsageScreen estimate={estimateOf(40, 5)} />, {
        locale: "en",
      });
      expect(await groupRows().findAllByText(baht)).toHaveLength(2);
      expect(groupRows().getByText(usd)).toBeInTheDocument();
      expect(breakdown().queryByText("Cost unavailable")).toBeNull();
      const unknown = groupRows().queryByText("1 call without cost data");
      if (unknownAttemptCount) expect(unknown).toBeInTheDocument();
      else expect(unknown).toBeNull();
    },
  );

  it("keeps column headers and an empty message in empty tables", async () => {
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    for (const name of ["User", "Warehouse", "Model", "Calls", "Cost (US$)"])
      expect(
        breakdown().getByRole("columnheader", { name }),
      ).toBeInTheDocument();
    expect(breakdown().getByText("No usage in this period.")).toBeVisible();
    const recent = within(
      screen.getByRole("region", {
        name: "Recent activity (scrollable table)",
      }),
    );
    expect(recent.getByRole("columnheader", { name: /Time/ })).toBeVisible();
    expect(recent.getByRole("columnheader", { name: "Action" })).toBeVisible();
    expect(
      await recent.findByText("No activity in this period."),
    ).toBeVisible();
  });

  it("filters by feature from the strip and the filter sheet", async () => {
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    expect(within(statement()).getByText("US$0.00012")).toBeInTheDocument();
    fireEvent.click(entry("AI_SEARCH"));
    expect(state.summaryArgs.at(-1)).toMatchObject({ feature: "AI_SEARCH" });
    expect(entry("AI_SEARCH")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("usage-feature-JOB_TICKET_SCAN")).toBeNull();
    expect(within(statement()).getByText("US$0.00")).toBeInTheDocument();
    expect(
      within(statement()).getByText("Filtered total · 1 filter"),
    ).toBeVisible();
    // Pressing the selected entry shows every feature again.
    fireEvent.click(entry("AI_SEARCH"));
    expect(state.summaryArgs.at(-1)).not.toHaveProperty("feature");
    await screen.findByTestId("usage-estimate");
    const callsBeforeOpen = state.summaryArgs.length;
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("radio", { name: "Location label photos" }),
    );
    // Draft changes do not update the report until Apply.
    expect(state.summaryArgs.slice(callsBeforeOpen)).not.toContainEqual(
      expect.objectContaining({ feature: "LOCATION_LABEL_SCAN" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.summaryArgs.at(-1)).toMatchObject({
      feature: "LOCATION_LABEL_SCAN",
    });
    expect(screen.getByRole("button", { name: "Filters (1)" })).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Edit Feature: Location label photos",
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Remove Feature" }));
    expect(entry("JOB_TICKET_SCAN")).toBeInTheDocument();
  });

  it("places one export in the report controls and names its filtered scope", async () => {
    renderWithIntl(<AiUsageScreen estimate={estimateOf(10, 5.5)} />, {
      locale: "en",
    });
    const controls = within(
      screen.getByRole("group", { name: "Report controls" }),
    );
    const button = controls.getByRole("button", { name: EXPORT_NAME });
    expect(button).toHaveTextContent("Export");
    expect(screen.getAllByRole("button", { name: /^Export/ })).toEqual([
      button,
    ]);
    fireEvent.click(entry("AI_SEARCH"));
    expect(
      controls.getByRole("button", {
        name: "Export CSV (filtered), 2026-10-01 – 2026-10-15 (Asia/Bangkok)",
      }),
    ).toBeVisible();
  });

  it("retries the same filtered report after a query failure and hides denied scope", async () => {
    const view = renderWithIntl(<AiUsageScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    fireEvent.click(entry("AI_SEARCH"));
    const requested = state.summaryArgs.at(-1);
    state.summary = Error("arbitrary error detail");
    view.rerender(<AiUsageScreen />);
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      "arbitrary error detail",
    );
    expect(screen.queryByRole("region", { name: "Period total" })).toBeNull();
    state.summary = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Retry report" }));
    expect(state.summaryArgs.at(-1)).toEqual(
      expect.objectContaining({ ...(requested as object), retryKey: 1 }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    withReport({});
    view.rerender(<AiUsageScreen />);
    expect(entry("AI_SEARCH")).toHaveAttribute("aria-pressed", "true");
    state.summary = { ok: false, requestId: "denied", denial: {} };
    view.rerender(<AiUsageScreen />);
    expect(screen.getByRole("alert")).toHaveTextContent(/permission/);
    expect(screen.queryByRole("button", { name: "Retry report" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Report controls" })).toBeNull();
  });

  it("keeps the incomplete-summary warning, tracking start, range and timezone visible", () => {
    withReport({
      complete: false,
      trackingStartedAt: Date.parse("2026-10-02T03:00:00Z"),
    });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    expect(screen.getByText(/These totals are incomplete/)).toBeInTheDocument();
    expect(screen.getByText(/^Tracking began Oct 2, 2026/)).toBeInTheDocument();
    expect(screen.getByTestId("usage-range")).toHaveTextContent(
      "Oct 1, 2026 – Oct 15, 2026·Asia/Bangkok",
    );
  });

  it.each([
    [
      { ok: false, requestId: "q", denial: {} },
      "You need AI usage report permission to view this page.",
    ],
    [
      {
        ok: true,
        requestId: "q",
        value: { error: "DATE_RANGE_OR_TIMEZONE_INVALID" },
      },
      "Could not load this report. Check the dates and organization timezone, then try again.",
    ],
  ])("explains a refused or failed report", (outcome, text) => {
    state.summary = outcome;
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.queryByRole("region", { name: "Period total" })).toBeNull();
    // An unanswered report has no export scope.
    expect(screen.queryByRole("button", { name: /^Export/ })).toBeNull();
  });
});

const props = {
  signature: "s1",
  timezone: "Asia/Bangkok",
  featureLabel: (feature: string) => `label:${feature}`,
  usd: (nano: number) => `usd:${nano}`,
  thb: (nano: number) => `thb:${nano}`,
};

describe("RecentActivity", () => {
  it("opens a failed operation from its status and copies only its operation ID", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    try {
      state.query.mockResolvedValueOnce(
        page([item("opaque-ref", { status: "TIMEOUT", attemptCount: 3 })]),
      );
      renderWithIntl(<RecentActivity {...props} args={{ period: "month" }} />, {
        locale: "en",
      });
      const failed = await screen.findByRole("button", {
        name: /Timed out.*show call details/i,
      });
      expect(failed).toHaveAttribute("aria-expanded", "false");
      failed.focus();
      fireEvent.click(failed);
      expect(failed).toHaveAttribute("aria-expanded", "true");
      expect(failed).toHaveFocus();
      const details = document.getElementById(
        failed.getAttribute("aria-controls") ?? "",
      );
      expect(details).toHaveTextContent(/Retries 2/i);
      fireEvent.click(
        screen.getByRole("button", { name: "Copy operation ID" }),
      );
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledExactlyOnceWith("opaque-ref"),
      );
      expect(
        await screen.findByText("Operation ID copied"),
      ).toBeInTheDocument();
      fireEvent.click(failed);
      expect(failed).toHaveAttribute("aria-expanded", "false");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["en", "Includes estimated cost"],
    ["th", "รวมค่าใช้จ่ายโดยประมาณ"],
  ] as const)("labels the recorded estimate in %s", async (locale, label) => {
    state.query.mockResolvedValueOnce(
      page([item("estimated", { hasEstimatedCost: true })]),
    );
    renderWithIntl(<RecentActivity {...props} args={{ period: "month" }} />, {
      locale,
    });
    expect(await screen.findByText(label)).toBeVisible();
    expect(screen.getByText("usd:200000")).toBeVisible();
  });

  it("shows operation details in the organization timezone", async () => {
    state.query.mockResolvedValueOnce(
      page([
        item("a", {
          attemptCount: 2,
          unknownAttemptCount: 1,
          status: "UNREADABLE",
          actualModels: ["openai/gpt-6-luna-2026"],
        }),
        item("b", {
          status: "PENDING",
          unknownAttemptCount: 1,
          knownCostUsdNano: 0,
          warehouseId: null,
          warehouseName: null,
          feature: "LOCATION_LABEL_SCAN",
        }),
      ]),
    );
    renderWithIntl(<RecentActivity {...props} args={{ period: "month" }} />, {
      locale: "en",
    });
    expect(await screen.findAllByText("Actor a")).not.toHaveLength(0);
    // 05:00 UTC is 12:00 in Bangkok, whatever the browser zone.
    expect(screen.getAllByText(/12:00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("label:LOCATION_LABEL_SCAN")).not.toHaveLength(
      0,
    );
    expect(screen.getAllByText("Unreadable result")).not.toHaveLength(0);
    expect(screen.getAllByText("2 calls")).not.toHaveLength(0);
    expect(screen.getAllByText("usd:200000")).not.toHaveLength(0);
    expect(screen.getAllByText("thb:200000")).not.toHaveLength(0);
    // Attempt details expand per row.
    expect(screen.queryByText(/openai\/gpt-6-luna-2026/)).toBeNull();
    const [first] = screen.getAllByRole("button", {
      name: /Show call details/,
    });
    fireEvent.click(first!);
    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("openai/gpt-6-luna-2026")).toBeVisible();
    expect(screen.getByText("Retries", { exact: false })).toBeVisible();
    expect(screen.getAllByText("1 call without cost data")).not.toHaveLength(0);
    expect(screen.getAllByText("In progress")).not.toHaveLength(0);
    expect(screen.getAllByText("Organization")).not.toHaveLength(0);
    expect(state.query).toHaveBeenCalledWith(expect.anything(), {
      period: "month",
    });
  });

  it("loads more with the server cursor and appends without duplicates", async () => {
    state.query
      .mockResolvedValueOnce(page([item("a")], "cursor-1"))
      .mockResolvedValueOnce(page([item("a"), item("b")], null));
    renderWithIntl(<RecentActivity {...props} args={{ period: "month" }} />, {
      locale: "en",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findAllByText("Actor b")).not.toHaveLength(0);
    expect(state.query).toHaveBeenLastCalledWith(expect.anything(), {
      period: "month",
      cursor: "cursor-1",
    });
    // One table on every width: no duplicate row.
    expect(screen.getAllByText(/^Actor a/)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("discards a late answer for a previous period or filter", async () => {
    const old = deferred<unknown>();
    state.query
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(page([item("new")]));
    const view = renderWithIntl(
      <RecentActivity {...props} args={{ period: "month" }} />,
      { locale: "en", preserveProviders: true },
    );
    view.rerender(
      <RecentActivity
        {...props}
        args={{ period: "today", feature: "AI_SEARCH" }}
      />,
    );
    expect(await screen.findAllByText("Actor new")).not.toHaveLength(0);
    await act(async () => old.resolve(page([item("old")])));
    expect(screen.queryByText("Actor old")).toBeNull();
    expect(state.query).toHaveBeenLastCalledWith(expect.anything(), {
      period: "today",
      feature: "AI_SEARCH",
    });
  });

  it("ignores a load-more answer that arrives after the filters changed", async () => {
    const more = deferred<unknown>();
    state.query
      .mockResolvedValueOnce(page([item("a")], "cursor-1"))
      .mockReturnValueOnce(more.promise)
      .mockResolvedValueOnce(page([item("filtered")]));
    const view = renderWithIntl(
      <RecentActivity {...props} args={{ period: "month" }} />,
      { locale: "en", preserveProviders: true },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    view.rerender(
      <RecentActivity
        {...props}
        args={{ period: "month", feature: "AI_SEARCH" }}
      />,
    );
    expect(await screen.findAllByText("Actor filtered")).not.toHaveLength(0);
    await act(async () => more.resolve(page([item("stale")])));
    expect(screen.queryByText("Actor stale")).toBeNull();
    expect(screen.queryByText("Actor a")).toBeNull();
  });

  it("announces newer activity instead of reshuffling, and reloads on request", async () => {
    state.query
      .mockResolvedValueOnce(page([item("a")]))
      .mockResolvedValueOnce(page([item("newer"), item("a")]));
    const view = renderWithIntl(
      <RecentActivity {...props} args={{ period: "month" }} />,
      { locale: "en", preserveProviders: true },
    );
    await screen.findAllByText("Actor a");
    view.rerender(
      <RecentActivity {...props} signature="s2" args={{ period: "month" }} />,
    );
    const notice = await screen.findByText(
      "There is newer activity since this list loaded.",
    );
    expect(notice).toBeInTheDocument();
    expect(screen.queryByText("Actor newer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show latest" }));
    expect(await screen.findAllByText("Actor newer")).not.toHaveLength(0);
    expect(
      screen.queryByText("There is newer activity since this list loaded."),
    ).toBeNull();
    expect(state.query).toHaveBeenCalledTimes(2);
  });

  it("shows an empty period, and a retry after a failure", async () => {
    state.query
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(page([]));
    renderWithIntl(<RecentActivity {...props} args={{ period: "today" }} />, {
      locale: "th",
    });
    fireEvent.click(await screen.findByRole("button", { name: "ลองอีกครั้ง" }));
    expect(
      await screen.findByText("ไม่มีกิจกรรมในช่วงนี้"),
    ).toBeInTheDocument();
  });
});

describe("AiUsageScreen CSV export lifecycle", () => {
  it("waits for the estimate snapshot before allowing export", async () => {
    let resolve!: (value: UsageEstimate) => void;
    const pending = new Promise<UsageEstimate>((done) => {
      resolve = done;
    });
    renderWithIntl(<AiUsageScreen estimate={pending} />, { locale: "en" });
    expect(screen.getByRole("button", { name: EXPORT_NAME })).toBeDisabled();
    expect(
      within(screen.getByRole("region", { name: "Period total" })).getByText(
        "Loading today's rate…",
      ),
    ).toBeVisible();
    await act(async () => resolve(estimateOf(33.5, 5.5)));
    expect(screen.getByRole("button", { name: EXPORT_NAME })).toBeEnabled();
  });

  const exportOp = (id: string) => ({
    operationId: id,
    feature: "JOB_TICKET_SCAN",
    environment: "local",
    actorUserId: "user-a",
    requestedModel: "openai/gpt-6-luna",
    startedAt: Date.parse("2026-10-15T05:00:00Z"),
    status: "SUCCEEDED",
    attemptCount: 1,
  });
  const exportAttempt = {
    attemptNo: 1,
    startedAt: Date.parse("2026-10-15T05:00:00Z"),
    status: "SUCCEEDED",
    provider: "OPENROUTER",
    billingAccountRef: "default",
    billingStatus: "REPORTED",
    usageSource: "RESPONSE",
    costUsdNano: 1_000_000_000,
    durationMs: 1,
  };
  const opsPage = (rows: unknown[], cursor: string | null = null) => ({
    ok: true,
    value: {
      page: rows,
      isDone: cursor === null,
      continueCursor: cursor ?? "",
    },
  });
  const objectUrls = {
    create: URL.createObjectURL,
    revoke: URL.revokeObjectURL,
  };
  let blobs: Blob[];
  let clicks: string[];
  beforeEach(() => {
    blobs = [];
    clicks = [];
    state.summary = {
      ok: true,
      requestId: "q",
      value: {
        ...report,
        users: [{ id: "user-a", name: "Name A" }],
      },
    };
    // jsdom has no object URLs; record the Blob instead.
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return "blob:usage";
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push(this.download);
    });
  });
  afterEach(() => {
    URL.createObjectURL = objectUrls.create;
    URL.revokeObjectURL = objectUrls.revoke;
    vi.restoreAllMocks();
  });
  /** Route the stable client's queries by function name. */
  const route = (handlers: Record<string, (args: unknown) => unknown>) =>
    state.query.mockImplementation(
      (reference: Parameters<typeof getFunctionName>[0], args: unknown) =>
        (handlers[getFunctionName(reference)] ?? (async () => page([])))(args),
    );
  const exportCalls = () =>
    state.query.mock.calls
      .map(([reference]) =>
        getFunctionName(reference as Parameters<typeof getFunctionName>[0]),
      )
      .filter((name) => name !== "aiUsage/reports:recent");

  it("stops an export whose organization timezone changed and offers a rerun, never the old file", async () => {
    const seen: unknown[] = [];
    route({
      "aiUsage/reports:operations": async (args) => {
        seen.push(args);
        return { ok: true, value: { error: "TIMEZONE_CHANGED" } };
      },
    });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    const exportButton = screen.getByRole("button", { name: EXPORT_NAME });
    await waitFor(() => expect(exportButton).toBeEnabled());
    fireEvent.click(exportButton);
    const message = await screen.findByText(
      "The organization timezone changed during the export, so no file was downloaded. Retry the report, then export again.",
    );
    expect(message.closest("[role=alert]")).not.toBeNull();
    expect(seen[0]).toMatchObject({ expectedTimezone: "Asia/Bangkok" });
    expect(clicks).toEqual([]);
    expect(blobs).toEqual([]);
    // Export again is not offered: the dates must be read again first.
    expect(screen.queryByRole("button", { name: "Retry export" })).toBeNull();
    const before = state.summaryArgs.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry report" }));
    await waitFor(() =>
      expect(state.summaryArgs.slice(before).at(-1)).toMatchObject({
        retryKey: 1,
      }),
    );
  });

  it("downloads one CSV for the organization and estimate snapshot it started with", async () => {
    route({
      "aiUsage/reports:operations": async () => opsPage([exportOp("op-a")]),
      "aiUsage/reports:attempts": async () => ({
        ok: true,
        value: [exportAttempt],
      }),
    });
    renderWithIntl(<AiUsageScreen estimate={estimateOf(10, 5.5)} />, {
      locale: "en",
    });
    const button = await screen.findByRole("button", { name: EXPORT_NAME });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(clicks).toEqual(["ai-usage-2026-10-01-2026-10-15.csv"]),
    );
    const csv = await blobs[0]!.text();
    expect(csv).toContain('"op-a"');
    expect(csv).toContain('"Name A"');
    expect(csv).toContain('"https://api.frankfurter.dev/v2/rate/usd/thb"');
    expect(csv).toContain('"2026-10-11"');
    expect(csv).toContain('"5.5"');
    expect(csv).toContain('"Asia/Bangkok"');
    expect(screen.getByRole("button", { name: EXPORT_NAME })).toBeEnabled();
  });

  it("allows a new export after a report failure and retry of the same scope", async () => {
    const previous = deferred<unknown>();
    route({ "aiUsage/reports:operations": () => previous.promise });
    const view = renderWithIntl(<AiUsageScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    const button = screen.getByRole("button", { name: EXPORT_NAME });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Cancel export" })).toBeEnabled();
    const answered = state.summary;
    state.summary = Error("temporary report failure");
    view.rerender(<AiUsageScreen />);
    state.summary = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Retry report" }));
    state.summary = answered;
    view.rerender(<AiUsageScreen />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: EXPORT_NAME })).toBeEnabled(),
    );
    await act(async () => previous.resolve(opsPage([exportOp("obsolete")])));
    expect(clicks).toHaveLength(0);
  });

  it("discards an older export when the operator changes report filters", async () => {
    const previous = deferred<unknown>();
    route({
      "aiUsage/reports:operations": (args) =>
        (args as { feature?: string }).feature === "AI_SEARCH"
          ? Promise.resolve(opsPage([exportOp("current")]))
          : previous.promise,
      "aiUsage/reports:attempts": async () => ({
        ok: true,
        value: [exportAttempt],
      }),
    });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    const button = screen.getByRole("button", { name: EXPORT_NAME });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(exportCalls()).toContain("aiUsage/reports:operations"),
    );
    fireEvent.click(screen.getByTestId("usage-feature-AI_SEARCH"));
    const narrowed = screen.getByRole("button", {
      name: /^Export CSV \(filtered\)/,
    });
    expect(narrowed).toBeEnabled();
    await act(async () => previous.resolve(opsPage([exportOp("obsolete")])));
    expect(blobs).toHaveLength(0);
    expect(clicks).toHaveLength(0);
    fireEvent.click(narrowed);
    await waitFor(() => expect(clicks).toHaveLength(1));
    const csv = await blobs[0]!.text();
    expect(csv).toContain('"current"');
    expect(csv).not.toContain('"obsolete"');
  });

  it.each([
    ["an operation page", "aiUsage/reports:operations"],
    ["an operation's attempts", "aiUsage/reports:attempts"],
  ])("stops when the Clerk scope changes during %s", async (_label, paused) => {
    const first = { clerkOrgId: "org_a", clerkUserId: "user_a" };
    const second = { clerkOrgId: "org_b", clerkUserId: "user_a" };
    state.access = { ...state.access, clerkScope: first };
    const reply = deferred<unknown>();
    route({
      "aiUsage/reports:operations": async () =>
        opsPage([exportOp("op-a")], "cursor-1"),
      "aiUsage/reports:attempts": async () => ({
        ok: true,
        value: [exportAttempt],
      }),
      [paused]: () => reply.promise,
    });
    const view = renderWithIntl(<AiUsageScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    const button = await screen.findByRole("button", { name: EXPORT_NAME });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(exportCalls()).toContain(paused));
    expect(state.query.mock.calls).toEqual(
      expect.arrayContaining([
        [
          expect.anything(),
          expect.objectContaining({ expectedClerkScope: first }),
        ],
      ]),
    );
    expect(screen.getByRole("button", { name: "Cancel export" })).toBeEnabled();
    const before = exportCalls().length;
    // Convex may still report authenticated while it exchanges JWTs.
    state.summary = undefined;
    state.access = { ...state.access, clerkScope: second };
    view.rerender(<AiUsageScreen />);
    expect(screen.queryByRole("button", { name: EXPORT_NAME })).toBeNull();
    expect(state.summaryArgs.at(-1)).toMatchObject({
      expectedClerkScope: second,
    });
    await act(async () =>
      reply.resolve(
        paused === "aiUsage/reports:operations"
          ? opsPage([exportOp("op-b")])
          : { ok: true, value: [exportAttempt] },
      ),
    );

    await act(async () => new Promise((done) => setTimeout(done, 0)));
    expect(exportCalls()).toHaveLength(before);
    expect(blobs).toHaveLength(0);
    expect(clicks).toHaveLength(0);
  });

  it("cancels a slow export immediately and keeps focus for another attempt", async () => {
    const previous = deferred<unknown>();
    route({ "aiUsage/reports:operations": () => previous.promise });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    const exportButton = screen.getByRole("button", { name: EXPORT_NAME });
    await waitFor(() => expect(exportButton).toBeEnabled());
    exportButton.focus();
    fireEvent.click(exportButton);
    const cancelButton = screen.getByRole("button", { name: "Cancel export" });
    expect(cancelButton).toHaveFocus();
    // Visible progress names the exact scope being exported.
    expect(
      screen.getByText(
        "Preparing CSV · 2026-10-01 – 2026-10-15 (Asia/Bangkok) · no filters. Cancel export to stop.",
      ),
    ).toBeVisible();
    fireEvent.click(cancelButton);
    expect(screen.queryByText(/Preparing CSV/)).toBeNull();
    expect(screen.getByRole("button", { name: EXPORT_NAME })).toHaveFocus();
    await act(async () => previous.resolve(opsPage([exportOp("cancelled")])));
    expect(clicks).toHaveLength(0);
    expect(exportCalls()).toEqual(["aiUsage/reports:operations"]);
  });
});

// Keep the reference used by the mock in sync with the registered name.
it("queries the registered recent-history function", async () => {
  const { recentRef } = await import("./RecentActivity");
  expect(getFunctionName(recentRef)).toBe("aiUsage/reports:recent");
});

describe("AI usage dimensions beyond the report's label lookup", () => {
  const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
  const operators = (from: number, count: number) =>
    Array.from({ length: count }, (_, n) => ({
      id: `user-${from + n}`,
      name: `Operator ${from + n}`,
    }));
  beforeEach(() => {
    state.summaryArgs = [];
    state.summary = ok(report);
    state.dimension = () => undefined;
  });
  afterEach(() => {
    state.dimension = () => undefined;
  });

  it("pages and searches every member as a user filter and keeps the chosen name", async () => {
    const calls: Record<string, unknown>[] = [];
    state.dimension = (name, args) => {
      if (name.endsWith(":labels"))
        return ok({
          users: (args["actorIds"] as string[]).map((id) => ({
            id,
            name: `Operator ${id.slice(5)}`,
          })),
          warehouses: [],
        });
      if (!name.endsWith(":actorOptions"))
        return ok({
          status: "ready",
          items: [],
          isDone: true,
          continueCursor: "",
          scanned: 0,
        });
      calls.push(args);
      const second = args["cursor"] === "users-2";
      return ok({
        status: "ready",
        items: args["search"]
          ? operators(240, 1)
          : second
            ? operators(220, 20)
            : operators(200, 20),
        isDone: second || Boolean(args["search"]),
        continueCursor: second || args["search"] ? "" : "users-2",
        scanned: 20,
      });
    };
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    const dialog = await screen.findByRole("dialog");
    const users = within(within(dialog).getByRole("group", { name: "User" }));
    // One combobox: no separate search box, select or page footer.
    expect(within(dialog).queryByRole("navigation")).toBeNull();
    expect(within(dialog).queryByRole("searchbox")).toBeNull();
    fireEvent.click(await users.findByRole("button", { name: "More results" }));
    expect(calls.at(-1)).toMatchObject({ cursor: "users-2" });
    // The second page is appended after the first, not substituted.
    expect(
      await users.findByRole("option", { name: "Operator 235" }),
    ).toBeVisible();
    expect(users.getByRole("option", { name: "Operator 200" })).toBeVisible();
    const argsBeforePick = state.summaryArgs.length;
    // Touch/pointer choice.
    fireEvent.click(users.getByRole("option", { name: "Operator 235" }));
    // Selection stays in draft until Apply.
    expect(state.summaryArgs).toHaveLength(argsBeforePick);
    expect(users.getByRole("option", { name: "Operator 235" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // Searching for another user narrows the list and keeps the choice labeled.
    const box = users.getByRole("combobox", { name: "User" });
    fireEvent.change(box, { target: { value: "240" } });
    await waitFor(() =>
      expect(calls.at(-1)).toMatchObject({ search: "240", cursor: null }),
    );
    expect(
      await users.findByRole("option", { name: "Operator 240" }),
    ).toBeVisible();
    expect(users.queryByRole("option", { name: "Operator 200" })).toBeNull();
    expect(users.getByRole("option", { name: "Operator 235" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(box).toHaveAccessibleDescription("Selected: Operator 235");
    // Escape clears the typed search without closing the sheet.
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box).toHaveValue("");
    expect(screen.getByRole("dialog")).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({
        actorUserId: "user-235",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Edit User: Operator 235" }),
    ).toBeVisible();
  });

  it("chooses a warehouse with arrow keys and Enter and ignores an earlier search's results", async () => {
    const warehouses = (prefix: string) =>
      ["1", "2"].map((n) => ({
        id: `wh-${prefix}${n}`,
        name: `${prefix} ${n}`,
        code: `W${n}`,
      }));
    state.dimension = (name, args) => {
      if (name.endsWith(":labels")) return ok({ users: [], warehouses: [] });
      if (!name.endsWith(":warehouseOptions"))
        return ok({
          status: "ready",
          items: [],
          isDone: true,
          continueCursor: "",
          scanned: 0,
        });
      // The newer search is still loading; only the older answer exists.
      if (args["search"] === "beta") return undefined;
      return ok({
        status: "ready",
        items: warehouses(args["search"] ? "Alpha" : "North"),
        isDone: true,
        continueCursor: "",
        scanned: 2,
      });
    };
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    const dialog = await screen.findByRole("dialog");
    const group = within(
      within(dialog).getByRole("group", { name: "Warehouse" }),
    );
    const box = group.getByRole("combobox", { name: "Warehouse" });
    expect(box).toHaveAttribute("aria-expanded", "true");
    expect(
      await group.findByRole("option", { name: "North 2 · W2" }),
    ).toBeVisible();
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    const active = box.getAttribute("aria-activedescendant");
    expect(active && document.getElementById(active)).toHaveTextContent(
      "North 2 · W2",
    );
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(group.getByRole("option", { name: "North 1 · W1" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.change(box, { target: { value: "beta" } });
    // While the newer search loads, the older list is not presented as its answer.
    await waitFor(() =>
      expect(group.getByRole("status")).toHaveTextContent("Loading choices…"),
    );
    expect(group.queryByRole("option", { name: "North 2 · W2" })).toBeNull();
    expect(group.queryByRole("option", { name: "Alpha 1 · W1" })).toBeNull();
    expect(group.getByRole("option", { name: "North 1 · W1" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({
        warehouseId: "wh-North1",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Edit Warehouse: North 1 · W1" }),
    ).toBeVisible();
  });

  it("stops appending choices after the page bound and asks for a narrower search", async () => {
    state.dimension = (name, args) => {
      if (name.endsWith(":labels")) return ok({ users: [], warehouses: [] });
      if (!name.endsWith(":actorOptions"))
        return ok({
          status: "ready",
          items: [],
          isDone: true,
          continueCursor: "",
          scanned: 0,
        });
      const index = Number(String(args["cursor"] ?? "p0").slice(1));
      return ok({
        status: "ready",
        items: operators(index * 20, 20),
        isDone: false,
        continueCursor: `p${index + 1}`,
        scanned: 20,
      });
    };
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    const users = within(
      within(await screen.findByRole("dialog")).getByRole("group", {
        name: "User",
      }),
    );
    for (let n = 1; n < 5; n++)
      fireEvent.click(
        await users.findByRole("button", { name: "More results" }),
      );
    expect(
      await users.findByText(
        "Showing the first 100 choices. Type to narrow the list.",
      ),
    ).toBeVisible();
    expect(users.queryByRole("button", { name: "More results" })).toBeNull();
    expect(users.getAllByRole("option")).toHaveLength(101);
  });

  it("names breakdown actors the report did not label", () => {
    state.dimension = (name, args) =>
      name.endsWith(":labels")
        ? ok({
            users: (args["actorIds"] as string[]).map((id) => ({
              id,
              name: "Operator 260",
            })),
            warehouses: [],
          })
        : undefined;
    renderWithIntl(
      <UsageBreakdown
        report={
          {
            ...report,
            breakdown: [
              {
                feature: "JOB_TICKET_SCAN",
                actorUserId: "user-260",
                requestedModel: "fixture-model",
                environment: "local",
                metrics: metrics({ operationCount: 1, attemptCount: 1 }),
              },
            ],
          } as never
        }
        featureLabel={(kind) => kind}
        format={{ num: String, usd: String, thb: () => null } as never}
      />,
      { locale: "en" },
    );
    expect(screen.getByText("Operator 260")).toBeInTheDocument();
  });

  it("starts at page one whenever criteria change, including a return to earlier criteria", () => {
    const long = {
      ...report,
      users: operators(0, 30),
      breakdown: operators(0, 30).map((user) => ({
        feature: "JOB_TICKET_SCAN",
        actorUserId: user.id,
        requestedModel: "fixture-model",
        environment: "local",
        metrics: metrics({ operationCount: 1, attemptCount: 1 }),
      })),
    } as never;
    const props = {
      report: long,
      featureLabel: (kind: string) => kind,
      format: { num: String, usd: String, thb: () => null } as never,
    };
    const view = renderWithIntl(<UsageBreakdown {...props} criteria="A" />, {
      locale: "en",
      preserveProviders: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("26–30 of 30 groups")).toBeInTheDocument();
    view.rerender(<UsageBreakdown {...props} criteria="B" />);
    expect(screen.getByText("1–25 of 30 groups")).toBeInTheDocument();
    view.rerender(<UsageBreakdown {...props} criteria="A" />);
    expect(screen.getByText("1–25 of 30 groups")).toBeInTheDocument();
  });

  it("retries refused filter choices with a new subscription identity", async () => {
    const calls: Record<string, unknown>[] = [];
    state.dimension = (name, args) => {
      if (name.endsWith(":labels")) return ok({ users: [], warehouses: [] });
      if (!name.endsWith(":warehouseOptions"))
        return ok({
          status: "ready",
          items: [],
          isDone: true,
          continueCursor: "",
          scanned: 0,
        });
      calls.push(args);
      return args["attempt"] === 1
        ? ok({
            status: "ready",
            items: [{ id: "wh-late", name: "Warehouse Late", code: "W999" }],
            isDone: true,
            continueCursor: "",
            scanned: 1,
          })
        : ok({
            status: "reset",
            items: [],
            isDone: true,
            continueCursor: "",
            scanned: 0,
          });
    };
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Choices could not be loaded.");
    expect(new Set(calls.map((args) => JSON.stringify(args))).size).toBe(1);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ attempt: 1 }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(
      await within(dialog).findByRole("option", {
        name: "Warehouse Late · W999",
      }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({
        warehouseId: "wh-late",
      }),
    );
    expect(
      screen.getByRole("button", {
        name: "Edit Warehouse: Warehouse Late · W999",
      }),
    ).toBeVisible();
  });
});

describe("AiUsageScreen filter workflows", () => {
  const ok = (value: unknown) => ({ ok: true, requestId: "q", value });

  it("drafts compound edits until Apply and discards on Cancel, Escape, and browser Back", async () => {
    window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/home");
    const stop = trackAppHistory();
    window.history.pushState({}, "", "/en/ai-usage?tab=overview#top");
    try {
      state.summary = ok({
        ...report,
        models: ["openai/gpt-6-luna", "anthropic/claude-4"],
        environments: ["production", "local"],
      });
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      await screen.findByTestId("usage-estimate");
      const expectUnchanged = () => {
        expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
        expect(state.summaryArgs.at(-1)).not.toHaveProperty("feature");
        expect(state.summaryArgs.at(-1)).not.toHaveProperty("requestedModel");
        expect(state.summaryArgs.at(-1)).not.toHaveProperty("from");
      };

      // Edit multiple fields, then Cancel: nothing commits.
      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      let dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("radio", { name: "Today" }));
      fireEvent.click(
        within(dialog).getByRole("radio", { name: "Location label photos" }),
      );
      fireEvent.click(
        within(dialog).getByRole("radio", { name: "openai/gpt-6-luna" }),
      );
      expectUnchanged();
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe("/en/ai-usage?tab=overview#top"),
      );
      expectUnchanged();
      expect(screen.getByRole("button", { name: "Filters" })).toBeVisible();

      // Reopen, edit, then press Escape: nothing commits and draft resets.
      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      dialog = await screen.findByRole("dialog");
      expect(
        within(dialog).getByRole("radio", { name: "This month" }),
      ).toBeChecked();
      fireEvent.click(within(dialog).getByRole("radio", { name: "AI Search" }));
      fireEvent.keyDown(dialog, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe("/en/ai-usage?tab=overview#top"),
      );
      expectUnchanged();

      // Reopen, edit, then trigger browser Back: closes Sheet and discards draft.
      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      dialog = await screen.findByRole("dialog");
      fireEvent.click(
        within(dialog).getByRole("radio", { name: "Last 7 days" }),
      );
      act(() => window.history.back());
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() =>
        expect(
          window.location.pathname +
            window.location.search +
            window.location.hash,
        ).toBe("/en/ai-usage?tab=overview#top"),
      );
      expectUnchanged();

      // The next browser Back leaves the page instead of hitting a dead step.
      act(() => window.history.back());
      await waitFor(() => expect(window.location.pathname).toBe("/en/home"));
    } finally {
      stop();
    }
  });

  it("counts one condition per non-default filter, edits and removes chips individually, and shows clear-all only above one", async () => {
    state.summary = ok({
      ...report,
      models: ["openai/gpt-6-luna", "anthropic/claude-4"],
      environments: ["production", "local"],
    });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });

    // Default period is visible explicitly and counts as 0 active conditions.
    expect(
      screen.getByRole("button", { name: "Report period · This month" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Filters" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Clear all filters" }),
    ).toBeNull();
    expect(screen.queryByRole("group", { name: "Active filters" })).toBeNull();

    // Override only period -> count 1, one chip, no clear-all X.
    fireEvent.click(
      screen.getByRole("button", { name: "Report period · This month" }),
    );
    let dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Today" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.summaryArgs.at(-1)).toMatchObject({ period: "today" });
    expect(screen.getByRole("button", { name: "Filters (1)" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Edit Report period: Today" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Clear all filters" }),
    ).toBeNull();

    // Add Feature and Requested model -> count 3, clear-all X appears.
    fireEvent.click(screen.getByRole("button", { name: "Filters (1)" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("radio", { name: "Location label photos" }),
    );
    fireEvent.click(
      within(dialog).getByRole("radio", { name: "openai/gpt-6-luna" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.summaryArgs.at(-1)).toMatchObject({
      period: "today",
      feature: "LOCATION_LABEL_SCAN",
      requestedModel: "openai/gpt-6-luna",
    });
    expect(screen.getByRole("button", { name: "Filters (3)" })).toBeVisible();
    expect(
      within(statement()).getByText("Filtered total · 3 filters"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Clear all filters" }),
    ).toBeVisible();

    // Edit one chip directly -> scoped dialog updates only Feature, keeping Period and Model.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit Feature: Location label photos",
      }),
    );
    dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Feature" }),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("radio", { name: "AI Search" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.summaryArgs.at(-1)).toMatchObject({
      period: "today",
      feature: "AI_SEARCH",
      requestedModel: "openai/gpt-6-luna",
    });

    // Remove one chip -> removes only Feature; count drops to 2 and clear-all stays visible.
    fireEvent.click(screen.getByRole("button", { name: "Remove Feature" }));
    expect(state.summaryArgs.at(-1)).toMatchObject({
      period: "today",
      requestedModel: "openai/gpt-6-luna",
    });
    expect(state.summaryArgs.at(-1)).not.toHaveProperty("feature");
    expect(screen.getByRole("button", { name: "Filters (2)" })).toBeVisible();

    // Clear all -> resets Period back to default month and clears all dimensions.
    fireEvent.click(screen.getByRole("button", { name: "Clear all filters" }));
    expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
    expect(state.summaryArgs.at(-1)).not.toHaveProperty("requestedModel");
    expect(screen.getByRole("button", { name: "Filters" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Clear all filters" }),
    ).toBeNull();
  });

  it("uses direct period shortcut with Last 7 days and custom dates in the organization timezone", async () => {
    // 2026-10-11 18:00 UTC is 2026-10-12 01:00 in Asia/Bangkok (+07:00).
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-10-11T18:00:00Z"));
    renderWithIntl(<AiUsageScreen />, { locale: "en" });

    fireEvent.click(
      screen.getByRole("button", { name: "Report period · This month" }),
    );
    let dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Report period" }),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Last 7 days" }));
    expect(within(dialog).getByLabelText("From")).toHaveValue("2026-10-06");
    expect(within(dialog).getByLabelText("To")).toHaveValue("2026-10-12");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.summaryArgs.at(-1)).toMatchObject({
      from: "2026-10-06",
      to: "2026-10-12",
    });
    expect(
      screen.getByRole("button", { name: "Edit Report period: Last 7 days" }),
    ).toBeVisible();

    // Open direct shortcut again, test validation + manual input + calendar picker.
    fireEvent.click(
      screen.getByRole("button", { name: "Edit Report period: Last 7 days" }),
    );
    dialog = await screen.findByRole("dialog");
    const fromInput = within(dialog).getByLabelText("From");
    const toInput = within(dialog).getByLabelText("To");
    const apply = within(dialog).getByRole("button", { name: "Apply" });

    // Reversed dates show inline alert and disable Apply.
    fireEvent.change(fromInput, { target: { value: "2026-10-20" } });
    expect(
      within(dialog).getByRole("radio", { name: "Custom dates" }),
    ).toBeChecked();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "End date must be on or after the start date.",
    );
    expect(apply).toBeDisabled();

    // >93 inclusive calendar days is rejected.
    fireEvent.change(fromInput, { target: { value: "2026-07-01" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Choose up to 93 calendar days, including both dates.",
    );
    expect(apply).toBeDisabled();

    // Invalid calendar date is rejected.
    fireEvent.change(fromInput, { target: { value: "2026-02-30" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter a valid date as YYYY-MM-DD.",
    );
    expect(apply).toBeDisabled();

    // Valid manual range + calendar dialog selection for To.
    fireEvent.change(fromInput, { target: { value: "2026-10-01" } });
    fireEvent.change(toInput, { target: { value: "2026-10-10" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Choose date for To" }),
    );
    const calendarDialog = await screen.findByRole("dialog", { name: "To" });
    fireEvent.click(
      within(calendarDialog).getByRole("button", { name: /October 8, 2026/ }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "To" })).toBeNull(),
    );
    await waitFor(() => expect(toInput).toHaveValue("2026-10-08"));
    expect(apply).toBeEnabled();

    fireEvent.click(apply);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(state.summaryArgs.at(-1)).toMatchObject({
      from: "2026-10-01",
      to: "2026-10-08",
    });
    expect(screen.getByRole("button", { name: "Filters (1)" })).toBeVisible();
    expect(screen.getAllByText("Oct 1, 2026 – Oct 8, 2026")).toHaveLength(1);
    expect(
      screen.getByRole("button", {
        name: "Edit Report period: Oct 1, 2026 – Oct 8, 2026",
      }),
    ).toBeVisible();
  });

  it("keeps Last 7 days unavailable until the organization timezone is known", async () => {
    state.summary = undefined;
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(
      screen.getByRole("button", { name: "Report period · This month" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("radio", { name: "Last 7 days" }),
    ).toBeDisabled();
    // Period never commits a wrong month as Last 7 days before timezone loads.
    expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
  });

  it("searches long model lists inline while keeping the selected model visible", async () => {
    state.summary = ok({
      ...report,
      models: Array.from({ length: 8 }, (_, n) => `model/v${n + 1}`),
      environments: ["production", "local"],
    });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const dialog = await screen.findByRole("dialog");

    // Short environment list has radios and no searchbox.
    expect(
      within(dialog).queryByRole("searchbox", { name: "Search environments" }),
    ).toBeNull();
    expect(
      within(dialog).getByRole("radio", { name: "production" }),
    ).toBeVisible();

    // Long model list has searchbox + inline radio matches.
    const modelSearch = within(dialog).getByRole("searchbox", {
      name: "Search models",
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: "model/v2" }));
    fireEvent.change(modelSearch, { target: { value: "v7" } });
    expect(
      within(dialog).getByRole("radio", { name: "model/v7" }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("radio", { name: "model/v2" }),
    ).toBeChecked();
    fireEvent.change(modelSearch, { target: { value: "missing-model" } });
    expect(
      within(dialog).getByText("No matches. Try another name."),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({
        requestedModel: "model/v2",
      }),
    );
  });

  it("renders reporting filter workflows in Thai", async () => {
    renderWithIntl(<AiUsageScreen />, { locale: "th" });
    fireEvent.click(
      screen.getByRole("button", { name: "ช่วงรายงาน · เดือนนี้" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("radio", { name: "7 วันที่ผ่านมา" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "ใช้ตัวกรอง" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.getByRole("button", { name: "แก้ไขช่วงรายงาน: 7 วันที่ผ่านมา" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "ตัวกรอง (1)" })).toBeVisible();
  });
});

describe("AI usage grouping and reproducible links", () => {
  const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
  const row = (
    actorUserId: string,
    warehouseId: string | undefined,
    requestedModel: string,
    overrides: Record<string, number>,
  ) => ({
    feature: "JOB_TICKET_SCAN",
    actorUserId,
    ...(warehouseId ? { warehouseId } : {}),
    requestedModel,
    environment: "local",
    metrics: metrics({ operationCount: 1, ...overrides }),
  });
  // Synthetic only: two warehouses, the organization, two models, and one
  // group with no cost data at all.
  const breakdown = [
    row("user-a", "wh-n", "model-x", {
      attemptCount: 2,
      knownCostUsdNano: 300_000_000,
    }),
    row("user-b", "wh-n", "model-y", {
      attemptCount: 3,
      knownCostUsdNano: 100_000_000,
      unknownAttemptCount: 1,
    }),
    row("user-a", "wh-s", "model-y", {
      attemptCount: 4,
      knownCostUsdNano: 50_000_000,
    }),
    row("user-b", undefined, "model-z", {
      attemptCount: 5,
      unknownAttemptCount: 5,
    }),
  ];
  const grouped = {
    ...report,
    byFeature: {
      JOB_TICKET_SCAN: metrics({
        operationCount: 4,
        attemptCount: 14,
        knownCostUsdNano: 450_000_000,
        unknownAttemptCount: 6,
      }),
      LOCATION_LABEL_SCAN: metrics(),
      AI_SEARCH: metrics(),
    },
    breakdown,
    users: [
      { id: "user-a", name: "Operator A" },
      { id: "user-b", name: "Operator B" },
    ],
    warehouses: [
      { id: "wh-n", name: "North" },
      { id: "wh-s", name: "South" },
    ],
  };
  const table = () =>
    screen.getByRole("region", { name: "Usage breakdown (scrollable table)" });
  const groupNames = () =>
    within(table().querySelector("tbody")!)
      .getAllByRole("rowheader")
      .map((cell) => cell.textContent);
  const footer = () => within(table().querySelector("tfoot")!);

  it("groups by warehouse or model before paging and totals every group to the report", async () => {
    state.summary = ok(grouped);
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    // A complete report carries no lower-bound warning.
    expect(screen.queryByText(/stopped at its read limit/)).toBeNull();
    // The footer equals the report total of the shown features.
    expect(footer().getByText("US$0.45")).toBeInTheDocument();
    expect(footer().getByText("14")).toBeInTheDocument();
    expect(footer().getByText("Cost data for 8 of 14 calls")).toBeVisible();
    expect(footer().getByText("6 calls without cost data")).toBeVisible();

    chooseOption("Group by", "Warehouse");
    expect(selectedLabel("Group by")).toBe("Warehouse");
    // Highest confirmed US$ first; the group without any cost data is last.
    expect(groupNames()).toEqual(["North", "South", "Organization"]);
    expect(
      within(table().querySelector("tbody")!).getByText("Cost unavailable"),
    ).toBeVisible();
    expect(footer().getByText("US$0.45")).toBeInTheDocument();
    expect(window.location.search).toBe("?group=warehouse");

    chooseOption("Group by", "Requested model");
    expect(groupNames()).toEqual(["model-x", "model-y", "model-z"]);
    expect(footer().getByText("14")).toBeInTheDocument();

    // Sort by calls; the active column states its sort order.
    fireEvent.click(within(table()).getByRole("button", { name: /Calls/ }));
    expect(groupNames()).toEqual(["model-y", "model-z", "model-x"]);
    expect(
      within(table()).getByRole("columnheader", { name: /Calls/ }),
    ).toHaveAttribute("aria-sort", "descending");
    expect(
      within(table()).getByRole("columnheader", { name: /Cost \(US\$\)/ }),
    ).toHaveAttribute("aria-sort", "none");
    expect(window.location.search).toBe("?group=model&sort=calls");
  });

  it("restores period, feature and grouping from a link and keeps member filters out of it", async () => {
    window.history.replaceState(
      { keep: true },
      "",
      "/en/ai-usage?tab=x&period=custom&from=2026-10-02&to=2026-10-05&feature=JOB_TICKET_SCAN&group=user#top",
    );
    const before = window.history.length;
    state.summary = ok(grouped);
    state.dimension = (name) =>
      name.endsWith(":labels")
        ? ok({ users: [], warehouses: [] })
        : ok({
            status: "ready",
            items: name.endsWith(":actorOptions")
              ? [{ id: "user-secret", name: "Private Person" }]
              : [],
            isDone: true,
            continueCursor: "",
            scanned: 1,
          });
    try {
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      await screen.findByTestId("usage-estimate");
      expect(state.summaryArgs.at(-1)).toMatchObject({
        from: "2026-10-02",
        to: "2026-10-05",
        feature: "JOB_TICKET_SCAN",
      });
      expect(state.summaryArgs.at(-1)).not.toHaveProperty("period");
      expect(selectedLabel("Group by")).toBe("User");
      expect(groupNames()).toEqual(["Operator A", "Operator B"]);
      expect(screen.queryByText(/were not valid/)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(
        await within(dialog).findByRole("option", { name: "Private Person" }),
      );
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() =>
        expect(state.summaryArgs.at(-1)).toMatchObject({
          actorUserId: "user-secret",
          from: "2026-10-02",
        }),
      );
      // The member choice never enters the URL; other parameters and the hash stay.
      expect(window.location.href).not.toMatch(/user-secret|Private/);
      expect(window.location.search).toBe(
        "?tab=x&period=custom&from=2026-10-02&to=2026-10-05&feature=JOB_TICKET_SCAN&group=user",
      );
      expect(window.location.hash).toBe("#top");
      expect(
        screen.getByText(
          /User, warehouse, model and environment filters are not included/,
        ),
      ).toBeVisible();

      // Removing the feature rewrites the same entry: Back is not a filter step.
      fireEvent.click(screen.getByRole("button", { name: "Remove Feature" }));
      expect(window.location.search).toBe(
        "?tab=x&period=custom&from=2026-10-02&to=2026-10-05&group=user",
      );
      expect(window.history.length).toBe(before);
      expect(window.history.state).toMatchObject({ keep: true });
    } finally {
      state.dimension = () => undefined;
    }
  });

  it.each([
    "?period=custom&from=2026-10-09&to=2026-10-01",
    "?period=custom",
    "?period=year",
    "?feature=user-secret",
    "?from=2026-10-01&to=2026-10-02",
    "?group=actorUserId",
  ])(
    "explains an invalid link %s and shows This month instead",
    async (search) => {
      window.history.replaceState(null, "", `/en/ai-usage${search}`);
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      expect(
        await screen.findByText(
          "Some report settings in this link were not valid, so This month or the default view is shown.",
        ),
      ).toBeVisible();
      expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
      expect(state.summaryArgs.at(-1)).not.toHaveProperty("feature");
      expect(state.summaryArgs.at(-1)).not.toHaveProperty("actorUserId");
    },
  );

  it("writes an applied period into the page entry so the next Back leaves the report", async () => {
    window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/home");
    const stop = trackAppHistory();
    window.history.pushState({}, "", "/en/ai-usage?tab=overview#top");
    try {
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      await screen.findByTestId("usage-estimate");
      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("radio", { name: "Today" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await waitFor(() =>
        expect(window.location.search).toBe("?tab=overview&period=today"),
      );
      expect(window.location.hash).toBe("#top");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(state.summaryArgs.at(-1)).toMatchObject({ period: "today" });
      // The filter sheet consumed its own entry: no dead Back step remains.
      act(() => window.history.back());
      await waitFor(() => expect(window.location.pathname).toBe("/en/home"));
    } finally {
      stop();
    }
  });

  it("keeps the standard entry at This month without a link notice", async () => {
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
    expect(screen.queryByText(/were not valid/)).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("groups and explains links in Thai", async () => {
    window.history.replaceState(null, "", "/th/ai-usage?group=warehouse");
    state.summary = ok(grouped);
    renderWithIntl(<AiUsageScreen />, { locale: "th" });
    await screen.findByTestId("usage-estimate");
    expect(selectedLabel("จัดกลุ่มตาม")).toBe("คลังสินค้า");
    expect(
      screen.getByText(
        "เรียงตามค่าใช้จ่าย US$ ที่ยืนยันแล้ว จากมากไปน้อย กลุ่มที่ไม่มีข้อมูลค่าใช้จ่ายเลยอยู่ท้ายสุด",
      ),
    ).toBeVisible();
    expect(
      within(document.querySelector("tfoot")!).getByText(
        "มีข้อมูลค่าใช้จ่าย 8 จาก 14 การเรียก",
      ),
    ).toBeVisible();
  });
});

describe("AI usage link and combobox release checks", () => {
  const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
  afterEach(() => {
    state.dimension = () => undefined;
  });

  it("queries a fresh Last 7 days link in the organization timezone from access", async () => {
    state.access = { ...state.access, timezone: "Asia/Bangkok" };
    window.history.replaceState(null, "", "/en/ai-usage?period=week");
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    // LOADED is 2026-10-11 14:00 in Bangkok: the six days before plus today.
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({
        from: "2026-10-05",
        to: "2026-10-11",
      }),
    );
    expect(state.summaryArgs).not.toContainEqual(
      expect.objectContaining({ period: "month" }),
    );
  });

  it("learns the timezone for a week link without showing the month answer", async () => {
    window.history.replaceState(null, "", "/en/ai-usage?period=week");
    state.summary = undefined;
    const view = renderWithIntl(<AiUsageScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    // Only the bootstrap read is issued while no timezone is known.
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" }),
    );
    expect(screen.queryByTestId("usage-estimate")).toBeNull();
    state.summary = ok(report);
    view.rerender(<AiUsageScreen />);
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({
        from: "2026-10-05",
        to: "2026-10-11",
      }),
    );
  });

  it("queries fresh week deep link", async () => {
    window.history.replaceState(null, "", "/en/ai-usage?period=week");
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await waitFor(() => expect(state.summaryArgs).not.toHaveLength(0), {
      timeout: 250,
    });
  });

  it("drops prior accumulated pages during debounce", async () => {
    state.dimension = (name, args) => {
      if (name.endsWith(":labels")) return ok({ users: [], warehouses: [] });
      return args["search"]
        ? undefined
        : ok({
            status: "ready",
            items: [
              {
                id: args["cursor"] ? "second" : "first",
                name: args["cursor"] ? "Second warehouse" : "First warehouse",
              },
            ],
            isDone: Boolean(args["cursor"]),
            continueCursor: "page-2",
            scanned: 1,
          });
    };
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    const dialog = await screen.findByRole("dialog");
    const group = within(
      within(dialog).getByRole("group", { name: "Warehouse" }),
    );
    const box = group.getByRole("combobox", { name: "Warehouse" });
    fireEvent.click(group.getByRole("button", { name: "More results" }));
    expect(
      group.getByRole("option", { name: "Second warehouse" }),
    ).toBeVisible();
    fireEvent.click(group.getByRole("option", { name: "Second warehouse" }));
    fireEvent.change(box, { target: { value: "brand new" } });
    // Immediately, before the debounce settles: only All and the selection.
    expect(group.queryByRole("option", { name: "First warehouse" })).toBeNull();
    expect(
      group.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["All", "Second warehouse"]);
    expect(
      group.getByRole("option", { name: "Second warehouse" }),
    ).toHaveAttribute("aria-selected", "true");
    const active = box.getAttribute("aria-activedescendant");
    expect(active && document.getElementById(active)).toHaveTextContent("All");
    // Arrow keys cannot reach a withdrawn result.
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(
      group.getByRole("option", { name: "Second warehouse" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it.each([
    "?period=custom&from=%202026-10-02&to=2026-10-05",
    "?period=custom&from=2026-10-02&to=2026-10-05%20",
    "?period=custom&from=2026-1-02&to=2026-10-05",
  ])("rejects non-canonical custom dates %s", async (search) => {
    window.history.replaceState(null, "", `/en/ai-usage${search}`);
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByText(/were not valid/, {}, { timeout: 250 });
    expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
    expect(state.summaryArgs.at(-1)).not.toHaveProperty("from");
  });

  it.each([
    "?period=today&period=not-a-period",
    "?period=today&period=today",
    "?group=user&group=model",
    "?period=custom&from=2026-10-02&from=2026-10-03&to=2026-10-05",
  ])("rejects duplicate report settings %s", async (search) => {
    window.history.replaceState(null, "", `/en/ai-usage${search}`);
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByText(/were not valid/, {}, { timeout: 250 });
    expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
  });

  it("does not use composing Enter to clear a previously selected value", async () => {
    state.dimension = (name) => {
      if (name.endsWith(":labels")) return ok({ users: [], warehouses: [] });
      return ok({
        status: "ready",
        items: [{ id: "thai", name: "Thailand warehouse" }],
        isDone: true,
        continueCursor: "",
        scanned: 1,
      });
    };
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    const dialog = await screen.findByRole("dialog");
    const group = within(
      within(dialog).getByRole("group", { name: "Warehouse" }),
    );
    const box = group.getByRole("combobox", { name: "Warehouse" });
    fireEvent.click(group.getByRole("option", { name: "Thailand warehouse" }));
    fireEvent.change(box, { target: { value: "New edited text" } });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    expect(
      group.getByRole("option", { name: "Thailand warehouse" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("copies a link with only the allowlisted view keys", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    window.history.replaceState(
      null,
      "",
      "/en/ai-usage?tab=x&session=abc&group=warehouse&feature=AI_SEARCH#private",
    );
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Copy link to this period, feature and grouping",
      }),
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/en/ai-usage?feature=AI_SEARCH&group=warehouse`,
      ),
    );
    expect(
      await screen.findByText(
        "Link copied. It includes the period, feature and grouping only.",
      ),
    ).toBeVisible();
    // The address bar itself is untouched.
    expect(window.location.hash).toBe("#private");
  });

  it("shows the link to copy by hand when the clipboard is refused", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    window.history.replaceState(null, "", "/en/ai-usage?period=today");
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Copy link to this period, feature and grouping",
      }),
    );
    expect(
      await screen.findByText(
        `Copy is unavailable. Select and copy this link: ${window.location.origin}/en/ai-usage?period=today`,
      ),
    ).toBeVisible();
  });

  it("keeps the filter sheet open when Escape ends an input-method composition", async () => {
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    const dialog = await screen.findByRole("dialog");
    const box = within(dialog).getByRole("combobox", { name: "Warehouse" });
    fireEvent.compositionStart(box);
    fireEvent.keyDown(box, { key: "Escape", isComposing: true });
    fireEvent.keyDown(box, { key: "Escape", keyCode: 229 });
    expect(screen.getByRole("dialog")).toBeVisible();
    // Plain Escape dismissal is covered with tracked history in the filter
    // workflow case; dismissing here would leave an async Back for the next.
  });

  it("removes copy feedback once the applied view changes", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("no")) },
    });
    window.history.replaceState(
      null,
      "",
      "/en/ai-usage?period=today&feature=JOB_TICKET_SCAN",
    );
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Copy link to this period, feature and grouping",
      }),
    );
    const stale = await screen.findByText(/Copy is unavailable/);
    expect(stale).toHaveTextContent("feature=JOB_TICKET_SCAN");
    fireEvent.click(screen.getByRole("button", { name: "Remove Feature" }));
    expect(window.location.search).toBe("?period=today");
    expect(stale).not.toBeInTheDocument();
    expect(screen.queryByText(/Copy is unavailable/)).toBeNull();
  });

  it("reports only the latest copy when copies settle out of order", async () => {
    const pending: {
      href: string;
      settle: (ok: boolean) => void;
    }[] = [];
    const writeText = vi.fn(
      (href: string) =>
        new Promise<void>((resolve, reject) =>
          pending.push({
            href,
            settle: (ok) => (ok ? resolve() : reject(new Error("denied"))),
          }),
        ),
    );
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    window.history.replaceState(
      null,
      "",
      "/en/ai-usage?period=today&feature=JOB_TICKET_SCAN",
    );
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    const copy = () =>
      fireEvent.click(
        screen.getByRole("button", {
          name: "Copy link to this period, feature and grouping",
        }),
      );
    await screen.findByTestId("usage-estimate");
    copy(); // A: today + feature
    fireEvent.click(screen.getByRole("button", { name: "Remove Feature" }));
    copy(); // B: today only
    expect(pending.map((p) => new URL(p.href).search)).toEqual([
      "?period=today&feature=JOB_TICKET_SCAN",
      "?period=today",
    ]);
    await act(async () => pending[1]!.settle(false));
    expect(
      screen.getByText(
        /Copy is unavailable. Select and copy this link: .*\?period=today$/,
      ),
    ).toBeVisible();
    // A settles late, successfully: B's feedback stays.
    await act(async () => pending[0]!.settle(true));
    expect(screen.queryByText(/^Link copied/)).toBeNull();
    expect(screen.getByText(/Copy is unavailable/)).toBeVisible();

    // The same URL copied twice: the later action reports.
    copy(); // C
    copy(); // D
    await act(async () => pending[3]!.settle(true));
    await act(async () => pending[2]!.settle(false));
    expect(
      screen.getByText(
        "Link copied. It includes the period, feature and grouping only.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Copy is unavailable/)).toBeNull();
  });

  it("pages grouped rows with a constant total and labels a capped report", async () => {
    const users = Array.from({ length: 30 }, (_, n) => ({
      id: `user-${n}`,
      name: `Operator ${String(n).padStart(2, "0")}`,
    }));
    state.summary = ok({
      ...report,
      complete: false,
      users,
      breakdown: users.flatMap((user, n) =>
        ["model-a", "model-b"].map((requestedModel) => ({
          feature: "JOB_TICKET_SCAN",
          actorUserId: user.id,
          requestedModel,
          environment: "local",
          metrics: metrics({
            operationCount: 1,
            attemptCount: 1,
            knownCostUsdNano: (n + 1) * 10_000_000,
          }),
        })),
      ),
    });
    window.history.replaceState(null, "", "/en/ai-usage?group=user");
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    const foot = () => within(document.querySelector("tfoot")!);
    expect(screen.getByText("1–25 of 30 groups")).toBeInTheDocument();
    expect(
      foot().getByText("Total of rows read · report incomplete"),
    ).toBeVisible();
    // The groups themselves are never presented as exact.
    expect(
      screen.getByText(
        "This report stopped at its read limit, so groups may be missing or ranked differently than for the full period. For each group shown, the confirmed US$ and the counts are lower bounds; averages cover only the rows read. Try a shorter period. Filters do not reduce the rows read, and a single day can also exceed the limit.",
      ),
    ).toBeVisible();
    expect(foot().getByText("60")).toBeInTheDocument();
    const pager = screen.getByRole("navigation", {
      name: "Usage breakdown pages",
    });
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    expect(screen.getByText("26–30 of 30 groups")).toBeInTheDocument();
    expect(foot().getByText("60")).toBeInTheDocument();
    // Highest confirmed cost first across pages: the last page ends lowest.
    const rows = within(document.querySelector("tbody")!).getAllByRole(
      "rowheader",
    );
    expect(rows.at(-1)).toHaveTextContent("Operator 00");
  });
});

describe("saved AI usage views", () => {
  const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
  const KEY = "0123456789abcdef0123456789abcdef";
  const savedView = {
    timezone: "Asia/Bangkok",
    from: "2026-10-02",
    to: "2026-10-09",
    feature: "JOB_TICKET_SCAN",
    actorUserId: "user-secret",
    warehouseId: "wh-secret",
    requestedModel: "openai/gpt-6-luna",
    environment: "production",
    group: "warehouse",
    sort: "calls",
  };
  beforeEach(() => {
    state.summary = ok({
      ...report,
      users: [{ id: "user-secret", name: "Private Person" }],
      warehouses: [{ id: "wh-secret", name: "Private Warehouse" }],
    });
  });
  afterEach(() => {
    state.dimension = () => undefined;
  });

  it("restores every saved filter, dates and grouping after a reload of the view link", async () => {
    window.history.replaceState(null, "", `/en/ai-usage?view=${KEY}#h`);
    state.access = {
      ...state.access,
      clerkScope: { clerkOrgId: "org_a", clerkUserId: "user_a" },
    };
    state.view = ok({ ok: true, view: savedView });
    const view = renderWithIntl(<AiUsageScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    await screen.findByTestId("usage-estimate");
    expect(state.viewArgs.at(-1)).toEqual({
      viewKey: KEY,
      expectedClerkScope: { clerkOrgId: "org_a", clerkUserId: "user_a" },
    });
    // No report is read before the view answers; then exactly its scope.
    expect(state.summaryArgs[0]).toMatchObject({
      from: "2026-10-02",
      to: "2026-10-09",
      feature: "JOB_TICKET_SCAN",
      actorUserId: "user-secret",
      warehouseId: "wh-secret",
      requestedModel: "openai/gpt-6-luna",
      environment: "production",
      expectedClerkScope: { clerkOrgId: "org_a", clerkUserId: "user_a" },
    });
    const table = within(
      screen.getByRole("region", {
        name: "Usage breakdown (scrollable table)",
      }),
    );
    // Grouped by warehouse (no User column) and sorted by calls.
    expect(table.queryByRole("columnheader", { name: "User" })).toBeNull();
    expect(table.getByRole("columnheader", { name: /Calls/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    expect(
      screen.getByRole("button", { name: "Edit User: Private Person" }),
    ).toBeVisible();
    expect(
      screen.getByText(/Saved view · dates pinned in Asia\/Bangkok/),
    ).toBeVisible();
    // Reload: the same link restores the same scope.
    const before = state.summaryArgs.length;
    view.unmount();
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    expect(state.summaryArgs.slice(before)[0]).toMatchObject({
      actorUserId: "user-secret",
      from: "2026-10-02",
    });
    expect(window.location.search).toBe(`?view=${KEY}`);
  });

  it("waits for the view before reading any report", () => {
    window.history.replaceState(null, "", `/en/ai-usage?view=${KEY}`);
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    expect(state.viewArgs).toHaveLength(1);
    expect(state.summaryArgs).toHaveLength(0);
  });

  it.each([
    ["missing or foreign", ok({ ok: false, code: "VIEW_UNAVAILABLE" })],
    ["denied", { ok: false, requestId: "q", code: "FORBIDDEN" }],
    ["failed", new Error("TENANT_SCOPE_MISMATCH")],
  ])(
    "explains a %s view and shows the clean default report",
    async (_case, answer) => {
      window.history.replaceState(null, "", `/en/ai-usage?view=${KEY}`);
      state.view = answer;
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      expect(
        await screen.findByText(/This saved view is not available/),
      ).toBeVisible();
      await screen.findByTestId("usage-estimate");
      expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
      for (const key of [
        "actorUserId",
        "warehouseId",
        "feature",
        "requestedModel",
        "environment",
      ])
        expect(state.summaryArgs.at(-1)).not.toHaveProperty(key);
      expect(screen.queryByText(/Private/)).toBeNull();
    },
  );

  it("explains a view whose organization timezone changed", async () => {
    window.history.replaceState(null, "", `/en/ai-usage?view=${KEY}`);
    state.view = ok({ ok: false, code: "VIEW_TIMEZONE_CHANGED" });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    expect(
      await screen.findByText(/used a different organization timezone/),
    ).toBeVisible();
    expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
  });

  it.each([
    `?view=${KEY}&period=today`,
    `?view=${KEY}&view=${KEY}`,
    "?view=not-a-key",
    `?view=${KEY.toUpperCase()}`,
  ])("refuses an ambiguous or malformed view link %s", async (search) => {
    window.history.replaceState(null, "", `/en/ai-usage${search}`);
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByText(/were not valid/);
    expect(state.viewArgs).toHaveLength(0);
    expect(state.summaryArgs.at(-1)).toMatchObject({ period: "month" });
  });

  it("saves only on explicit request, pins the answered dates and replaces the link with the view key", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    state.createView.mockResolvedValue(ok({ ok: true, viewKey: KEY }));
    state.dimension = (name) =>
      name.endsWith(":labels")
        ? ok({ users: [], warehouses: [] })
        : ok({
            status: "ready",
            items: name.endsWith(":actorOptions")
              ? [{ id: "user-secret", name: "Private Person" }]
              : [],
            isDone: true,
            continueCursor: "",
            scanned: 1,
          });
    window.history.replaceState(null, "", "/en/ai-usage?tab=x&group=model#h");
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    // Nothing to save until a private filter is chosen.
    expect(screen.queryByRole("button", { name: "Save view" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      await within(dialog).findByRole("option", { name: "Private Person" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({
        actorUserId: "user-secret",
      }),
    );
    expect(state.createView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    await screen.findByText(/Saved view link copied/);
    expect(state.createView).toHaveBeenCalledWith({
      expectedTimezone: "Asia/Bangkok",
      from: report.range.from,
      to: report.range.to,
      actorUserId: "user-secret",
      group: "model",
      sort: "usd",
    });
    expect(window.location.search).toBe(`?tab=x&view=${KEY}`);
    expect(window.location.hash).toBe("#h");
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/en/ai-usage?view=${KEY}`,
    );
  });

  it("keeps Copy link public while a saved view is open and leaves the view on any change", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    window.history.replaceState(null, "", `/en/ai-usage?view=${KEY}`);
    state.view = ok({ ok: true, view: savedView });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Copy link to this period, feature and grouping",
      }),
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/en/ai-usage?period=custom&from=2026-10-02&to=2026-10-09&feature=JOB_TICKET_SCAN&group=warehouse&sort=calls`,
      ),
    );
    expect(String(writeText.mock.calls[0])).not.toMatch(/secret|view=/);
    // Removing a filter leaves the saved view; its other filters stay applied.
    fireEvent.click(screen.getByRole("button", { name: "Remove Feature" }));
    expect(window.location.search).toBe(
      "?period=custom&from=2026-10-02&to=2026-10-09&group=warehouse&sort=calls",
    );
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({
        actorUserId: "user-secret",
        warehouseId: "wh-secret",
        from: "2026-10-02",
      }),
    );
    expect(state.summaryArgs.at(-1)).not.toHaveProperty("feature");
  });

  it("reports a refused save without changing the link", async () => {
    state.createView.mockResolvedValue(
      ok({ ok: false, code: "VIEW_FILTER_INVALID" }),
    );
    window.history.replaceState(null, "", `/en/ai-usage?view=${KEY}`);
    state.view = ok({ ok: true, view: savedView });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    fireEvent.click(screen.getByRole("button", { name: "Remove Feature" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save view" }));
    expect(
      await screen.findByText(
        "The view could not be saved. Check the filters and try again.",
      ),
    ).toBeVisible();
    expect(window.location.search).not.toContain("view=");
  });

  describe("save races", () => {
    const pickPrivate = async () => {
      state.dimension = (name) =>
        name.endsWith(":labels")
          ? ok({ users: [], warehouses: [] })
          : ok({
              status: "ready",
              items: name.endsWith(":actorOptions")
                ? [{ id: "user-secret", name: "Private Person" }]
                : [],
              isDone: true,
              continueCursor: "",
              scanned: 1,
            });
      await screen.findByTestId("usage-estimate");
      fireEvent.click(screen.getByRole("button", { name: "Filters" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(
        await within(dialog).findByRole("option", { name: "Private Person" }),
      );
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      return await screen.findByRole("button", { name: "Save view" });
    };
    let writeText: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      writeText = vi.fn(async () => undefined);
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      window.history.replaceState(null, "", "/en/ai-usage?tab=x");
    });

    it("ignores a save that finishes after the report unmounts", async () => {
      const pending = deferred<unknown>();
      state.createView.mockReturnValue(pending.promise);
      const view = renderWithIntl(<AiUsageScreen />, { locale: "en" });
      fireEvent.click(await pickPrivate());
      view.unmount();
      await act(async () => pending.resolve(ok({ ok: true, viewKey: KEY })));
      expect(window.location.search).toBe("?tab=x");
      expect(writeText).not.toHaveBeenCalled();
    });

    it.each([
      ["organization", { clerkOrgId: "org_b", clerkUserId: "user_a" }],
      ["member", { clerkOrgId: "org_a", clerkUserId: "user_b" }],
    ])(
      "ignores a save that finishes after a switch of %s",
      async (_case, nextScope) => {
        state.access = {
          ...state.access,
          clerkScope: { clerkOrgId: "org_a", clerkUserId: "user_a" },
        };
        const pending = deferred<unknown>();
        state.createView.mockReturnValue(pending.promise);
        const view = renderWithIntl(<AiUsageScreen />, {
          locale: "en",
          preserveProviders: true,
        });
        fireEvent.click(await pickPrivate());
        expect(state.createView).toHaveBeenCalledWith(
          expect.objectContaining({
            expectedClerkScope: { clerkOrgId: "org_a", clerkUserId: "user_a" },
          }),
        );
        state.access = { ...state.access, clerkScope: nextScope };
        view.rerender(<AiUsageScreen />);
        await act(async () => pending.resolve(ok({ ok: true, viewKey: KEY })));
        expect(window.location.search).toBe("?tab=x");
        expect(writeText).not.toHaveBeenCalled();
        expect(screen.queryByText(/Saved view link/)).toBeNull();
      },
    );

    it("ignores a save that finishes after the route changed, and Back returns to the unchanged report", async () => {
      const pending = deferred<unknown>();
      state.createView.mockReturnValue(pending.promise);
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      fireEvent.click(await pickPrivate());
      window.history.pushState(null, "", "/en/dashboard");
      await act(async () => pending.resolve(ok({ ok: true, viewKey: KEY })));
      expect(window.location.pathname).toBe("/en/dashboard");
      expect(window.location.search).toBe("");
      expect(writeText).not.toHaveBeenCalled();
      await act(async () => {
        window.history.back();
        await new Promise((done) =>
          window.addEventListener("popstate", done, { once: true }),
        );
      });
      expect(window.location.search).toBe("?tab=x");
    });

    it("ignores a save that finishes after the report was denied while access stayed ready", async () => {
      const pending = deferred<unknown>();
      state.createView.mockReturnValue(pending.promise);
      const view = renderWithIntl(<AiUsageScreen />, {
        locale: "en",
        preserveProviders: true,
      });
      fireEvent.click(await pickPrivate());
      // The access provider still says READY; only the report is refused.
      expect(state.access.status).toBe("READY");
      state.summary = {
        ok: false,
        requestId: "q",
        code: "AUTHORIZATION_DENIED",
      };
      view.rerender(<AiUsageScreen />);
      expect(
        screen.getByText(
          "You need AI usage report permission to view this page.",
        ),
      ).toBeVisible();
      await act(async () => pending.resolve(ok({ ok: true, viewKey: KEY })));
      expect(window.location.search).toBe("?tab=x");
      expect(writeText).not.toHaveBeenCalled();
      expect(screen.queryByText(/Saved view link/)).toBeNull();
      expect(screen.queryByText(/could not be saved/)).toBeNull();
    });

    it("ignores a save after the view changed and came back (A to B to A)", async () => {
      const pending = deferred<unknown>();
      state.createView.mockReturnValue(pending.promise);
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      fireEvent.click(await pickPrivate());
      fireEvent.click(screen.getByRole("button", { name: /Report period/ }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("radio", { name: "Today" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await waitFor(() =>
        expect(window.location.search).toBe("?tab=x&period=today"),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Remove Report period" }),
      );
      await waitFor(() => expect(window.location.search).toBe("?tab=x"));
      // Same view and URL as at dispatch, but a later epoch.
      await act(async () => pending.resolve(ok({ ok: true, viewKey: KEY })));
      expect(window.location.search).toBe("?tab=x");
      expect(writeText).not.toHaveBeenCalled();
    });

    it("ignores a save after a same-path history change it was not told about", async () => {
      const pending = deferred<unknown>();
      state.createView.mockReturnValue(pending.promise);
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      fireEvent.click(await pickPrivate());
      window.history.replaceState(null, "", "/en/ai-usage?tab=y");
      await act(async () => pending.resolve(ok({ ok: true, viewKey: KEY })));
      expect(window.location.search).toBe("?tab=y");
      expect(writeText).not.toHaveBeenCalled();
    });

    it("ignores a save superseded by a change of view", async () => {
      const pending = deferred<unknown>();
      state.createView.mockReturnValue(pending.promise);
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      fireEvent.click(await pickPrivate());
      fireEvent.click(screen.getByRole("button", { name: /Report period/ }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("radio", { name: "Today" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
      await waitFor(() =>
        expect(window.location.search).toBe("?tab=x&period=today"),
      );
      await act(async () => pending.resolve(ok({ ok: true, viewKey: KEY })));
      expect(window.location.search).toBe("?tab=x&period=today");
      expect(writeText).not.toHaveBeenCalled();
    });

    it("saves once while a save is in flight and replaces the entry", async () => {
      const pending = deferred<unknown>();
      state.createView.mockReturnValue(pending.promise);
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      const button = await pickPrivate();
      const length = window.history.length;
      fireEvent.click(button);
      fireEvent.click(screen.getByRole("button", { name: "Saving view…" }));
      expect(state.createView).toHaveBeenCalledTimes(1);
      await act(async () => pending.resolve(ok({ ok: true, viewKey: KEY })));
      expect(window.location.search).toBe(`?tab=x&view=${KEY}`);
      expect(window.history.length).toBe(length);
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    it("offers a rerun when the organization timezone changed before the save", async () => {
      state.createView.mockResolvedValue(
        ok({ ok: false, code: "VIEW_TIMEZONE_CHANGED" }),
      );
      renderWithIntl(<AiUsageScreen />, { locale: "en" });
      fireEvent.click(await pickPrivate());
      const alert = await screen.findByText(
        /organization timezone changed since this report loaded/,
      );
      expect(window.location.search).toBe("?tab=x");
      expect(writeText).not.toHaveBeenCalled();
      const before = state.summaryArgs.length;
      fireEvent.click(
        within(alert.closest("[role=alert]") as HTMLElement).getByRole(
          "button",
          { name: "Retry report" },
        ),
      );
      await waitFor(() =>
        expect(state.summaryArgs.slice(before).at(-1)).toMatchObject({
          retryKey: 1,
          actorUserId: "user-secret",
        }),
      );
      expect(screen.queryByText(/organization timezone changed/)).toBeNull();
    });
  });

  it("explains saved views in Thai", async () => {
    window.history.replaceState(null, "", `/th/ai-usage?view=${KEY}`);
    state.view = ok({ ok: false, code: "VIEW_UNAVAILABLE" });
    renderWithIntl(<AiUsageScreen />, { locale: "th" });
    expect(
      await screen.findByText(/มุมมองที่บันทึกไว้นี้ใช้ไม่ได้/),
    ).toBeVisible();
  });
});

describe("exact breakdown beyond the report cap", () => {
  const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
  const row = (actorUserId: string, nano: number) => ({
    feature: "JOB_TICKET_SCAN",
    actorUserId,
    requestedModel: "m",
    environment: "local",
    metrics: metrics({
      operationCount: 1,
      attemptCount: 1,
      knownCostUsdNano: nano,
    }),
  });
  const capped = {
    ...report,
    complete: false,
    range: { ...report.range, utcDays: [20361, 20362] },
    users: [
      { id: "user-a", name: "Operator A" },
      { id: "user-b", name: "Operator B" },
    ],
    // Rows read before the cap: B is missing entirely.
    breakdown: [row("user-a", 100_000_000)],
  };
  const name = (reference: unknown) =>
    getFunctionName(reference as Parameters<typeof getFunctionName>[0]);
  /** Day 0 has A, day 1 has A and B; revisions come from `revisions()`. */
  const serve = (revisions: () => number[]) =>
    state.query.mockImplementation(async (reference, args) => {
      const call = args as { dayIndex: number };
      if (name(reference) === "aiUsage/reports:breakdownPage")
        return ok({
          timezone: "Asia/Bangkok",
          utcDay: 20361 + call.dayIndex,
          revision: revisions()[call.dayIndex],
          rows:
            call.dayIndex === 0
              ? [row("user-a", 100_000_000)]
              : [row("user-a", 50_000_000), row("user-b", 400_000_000)],
          continueCursor: null,
        });
      if (name(reference) === "aiUsage/reports:breakdownRevisions")
        return ok({ revisions: revisions(), verifiedAt: LOADED });
      return page([]);
    });
  const groupNames = () =>
    within(
      screen
        .getByRole("region", { name: "Usage breakdown (scrollable table)" })
        .querySelector("tbody")!,
    )
      .getAllByRole("rowheader")
      .map((cell) => cell.firstChild?.textContent);

  it("replaces capped groups with a verified exact read of every row", async () => {
    state.summary = ok(capped);
    serve(() => [3, 7]);
    window.history.replaceState(null, "", "/en/ai-usage?group=user");
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    expect(
      await screen.findByText(/include every recorded row for the full period/),
    ).toBeVisible();
    // B, missing from the capped rows, is present and ranked first.
    expect(groupNames()).toEqual(["Operator B", "Operator A"]);
    const foot = within(document.querySelector("tfoot")!);
    expect(foot.getByText("Total")).toBeVisible();
    expect(foot.getByText("US$0.55")).toBeInTheDocument();
    expect(
      screen.queryByText(/stopped at its read limit, so groups/),
    ).toBeNull();
    // The summary above is still the capped answer and says so.
    expect(screen.getByText(/totals are incomplete/i)).toBeVisible();
    const pageArgs = state.query.mock.calls
      .filter(
        ([reference]) => name(reference) === "aiUsage/reports:breakdownPage",
      )
      .map(([, args]) => args);
    expect(pageArgs).toEqual([
      expect.objectContaining({
        from: "2026-10-01",
        to: "2026-10-15",
        expectedTimezone: "Asia/Bangkok",
        dayIndex: 0,
      }),
      expect.objectContaining({ dayIndex: 1 }),
    ]);
  });

  it("keeps the capped groups labelled partial while usage keeps changing, and retries on request", async () => {
    state.summary = ok(capped);
    let revision = 0;
    // Every final check sees a newer revision than the pages did.
    state.query.mockImplementation(async (reference, args) => {
      const call = args as { dayIndex: number };
      if (name(reference) === "aiUsage/reports:breakdownPage")
        return ok({
          timezone: "Asia/Bangkok",
          utcDay: 20361 + call.dayIndex,
          revision,
          rows: [row("user-b", 1)],
          continueCursor: null,
        });
      if (name(reference) === "aiUsage/reports:breakdownRevisions") {
        revision += 1;
        return ok({ revisions: [revision, revision], verifiedAt: LOADED });
      }
      return page([]);
    });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    const alert = await screen.findByText(
      "Usage kept changing while every row was read, so the groups below stay partial.",
    );
    expect(
      screen.getByText(/stopped at its read limit, so groups/),
    ).toBeVisible();
    expect(screen.queryByText("Operator B")).toBeNull();
    expect(
      screen.queryByText(/include every recorded row for the full period/),
    ).toBeNull();
    serve(() => [9, 9]);
    expect(alert).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Read exact groups again" }),
    );
    expect(
      await screen.findByText(/include every recorded row for the full period/),
    ).toBeVisible();
  });

  /** Pages wait until `open()`; every new read starts closed. */
  function gated() {
    let release: (() => void) | null = null;
    let gate = new Promise<void>((done) => (release = done));
    state.query.mockImplementation(async (reference, args) => {
      const call = args as { dayIndex: number };
      if (name(reference) === "aiUsage/reports:breakdownPage") {
        await gate;
        return ok({
          timezone: "Asia/Bangkok",
          utcDay: 20361 + call.dayIndex,
          revision: 1,
          rows: [row("user-b", 400_000_000)],
          continueCursor: null,
        });
      }
      if (name(reference) === "aiUsage/reports:breakdownRevisions")
        return ok({ revisions: [1, 1], verifiedAt: LOADED });
      return page([]);
    });
    return {
      open: async () => {
        await act(async () => release?.());
      },
      close: () => {
        gate = new Promise<void>((done) => (release = done));
      },
    };
  }
  const exactShown = () =>
    screen.queryByText(/include every recorded row for the full period/);

  it("states what an exact result covers and when the server verified it", async () => {
    state.summary = ok(capped);
    serve(() => [3, 7]);
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    expect(
      await screen.findByText(
        /include every recorded row for the full period, verified by the server at .*\. Confirmed US\$ and counts are exact as recorded then; calls without cost data stay unpriced, and later usage is not included\./,
      ),
    ).toBeVisible();
  });

  it("hides an exact result at once when the live access timezone no longer matches the report", async () => {
    state.summary = ok(capped);
    state.access = { ...state.access, timezone: "Asia/Bangkok" };
    serve(() => [3, 7]);
    const view = renderWithIntl(<AiUsageScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    await screen.findByText(/include every recorded row/);
    const reads = state.query.mock.calls.length;
    state.access = { ...state.access, timezone: "UTC" };
    view.rerender(<AiUsageScreen />);
    expect(exactShown()).toBeNull();
    expect(screen.queryByText("Operator B")).toBeNull();
    expect(
      screen.getByText(/stopped at its read limit, so groups/),
    ).toBeVisible();
    // No read runs against a timezone the report did not answer in.
    expect(
      state.query.mock.calls
        .slice(reads)
        .filter(([reference]) =>
          name(reference).startsWith("aiUsage/reports:breakdown"),
        ),
    ).toEqual([]);
  });

  it("never shows an earlier exact result when the view goes A to B to A before the new read validates", async () => {
    state.summary = ok(capped);
    const pages = gated();
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await pages.open();
    expect(await screen.findByText(/include every recorded row/)).toBeVisible();
    pages.close();
    // B: Today, whose first page stays pending.
    fireEvent.click(screen.getByRole("button", { name: /Report period/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Today" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(window.location.search).toBe("?period=today"));
    expect(exactShown()).toBeNull();
    // Back to A: the earlier exact result for A must not reappear.
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Report period" }),
    );
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(exactShown()).toBeNull();
    expect(
      screen.getByText(/Reading every usage row for exact groups/),
    ).toBeVisible();
    // Only A's own fresh, validated read shows it again.
    await pages.open();
    expect(await screen.findByText(/include every recorded row/)).toBeVisible();
  });

  it("never shows an earlier exact result after the report was complete in between", async () => {
    state.summary = ok(capped);
    const pages = gated();
    const view = renderWithIntl(<AiUsageScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    await pages.open();
    await screen.findByText(/include every recorded row/);
    pages.close();
    state.summary = ok({ ...capped, complete: true });
    view.rerender(<AiUsageScreen />);
    expect(exactShown()).toBeNull();
    state.summary = ok(capped);
    view.rerender(<AiUsageScreen />);
    expect(exactShown()).toBeNull();
    expect(
      screen.getByText(/Reading every usage row for exact groups/),
    ).toBeVisible();
    await pages.open();
    expect(await screen.findByText(/include every recorded row/)).toBeVisible();
  });

  it("never reads again for a complete report", async () => {
    state.summary = ok({ ...capped, complete: true });
    serve(() => [1, 1]);
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByTestId("usage-estimate");
    expect(
      state.query.mock.calls.filter(([reference]) =>
        name(reference).startsWith("aiUsage/reports:breakdown"),
      ),
    ).toEqual([]);
    expect(
      screen.queryByText(/include every recorded row for the full period/),
    ).toBeNull();
  });

  it("shows no exact result from a read that the report scope left behind", async () => {
    state.summary = ok(capped);
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    state.query.mockImplementation(async (reference, args) => {
      if (name(reference) === "aiUsage/reports:breakdownPage") {
        await gate;
        const call = args as { dayIndex: number };
        return ok({
          timezone: "Asia/Bangkok",
          utcDay: 20361 + call.dayIndex,
          revision: 1,
          rows: [row("user-b", 1)],
          continueCursor: null,
        });
      }
      if (name(reference) === "aiUsage/reports:breakdownRevisions")
        return ok({ revisions: [1, 1], verifiedAt: LOADED });
      return page([]);
    });
    renderWithIntl(<AiUsageScreen />, { locale: "en" });
    await screen.findByText(/Reading every usage row for exact groups/);
    // The report becomes complete for the new criteria before the old read ends.
    fireEvent.click(screen.getByRole("button", { name: /Report period/ }));
    const dialog = await screen.findByRole("dialog");
    state.summary = ok({ ...capped, complete: true });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Today" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(state.summaryArgs.at(-1)).toMatchObject({ period: "today" }),
    );
    await act(async () => release());
    expect(
      screen.queryByText(/include every recorded row for the full period/),
    ).toBeNull();
    expect(screen.queryByText("Operator B")).toBeNull();
  });
});
