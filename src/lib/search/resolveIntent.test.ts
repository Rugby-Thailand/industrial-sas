/**
 * Local evaluation of the deterministic AI navigation pipeline.
 *
 * The model is MOCKED: every case uses the fixture's `ideal` (or, for
 * adversarial cases, a deliberately wrong) model answer. These results
 * prove grounding, permission and resolution rules only; they are not a
 * measurement of model accuracy. See `global-search-live-eval.test.ts`.
 */
import { describe, expect, it, vi } from "vitest";

import { FEATURE_CELLS } from "../../../convex/model/authorization/featureRegistry";
import {
  AI_SEARCH_PERMISSION_CODES,
  canUseAiSearch,
} from "../../../convex/model/search/access";
import {
  PAGE_KEYS,
  SETTINGS_SECTIONS,
  groundIntent,
  type ModelIntent,
} from "../../../convex/model/search/intent";
import {
  EVAL_CASES,
  EVAL_CONTEXTS,
  EVAL_TODAY,
  PERSONAS,
  contextFlags,
  evalLookups,
  type EvalCase,
} from "@tests/fixtures/global-search-eval";
import {
  HR_CODES,
  canOpenTarget,
  destinationHref,
  type DestinationTarget,
} from "../navigation";
import {
  resolveIntent,
  type EmployeeHit,
  type IntentLookups,
  type IntentOutcome,
  type PageSearchContext,
} from "./resolveIntent";

async function run(test: EvalCase): Promise<IntentOutcome> {
  const context =
    test.context === undefined ? null : EVAL_CONTEXTS[test.context];
  const persona = PERSONAS[test.persona];
  return await resolveIntent({
    intent: groundIntent(test.ideal, {
      query: test.query,
      today: EVAL_TODAY,
      context: contextFlags(context),
    }),
    today: EVAL_TODAY,
    granted: persona.granted,
    ownCode: persona.ownCode,
    context,
    lookups: evalLookups(test.persona),
  });
}

describe("AI navigation evaluation set (mocked model, local pipeline)", () => {
  it("is representative: ≥ 60 cases across intents, personas and adversarial input", () => {
    expect(EVAL_CASES.length).toBeGreaterThanOrEqual(60);
    expect(new Set(EVAL_CASES.map((test) => test.id)).size).toBe(
      EVAL_CASES.length,
    );
    expect(
      EVAL_CASES.filter((test) => test.adversarial).length,
    ).toBeGreaterThanOrEqual(8);
    expect(new Set(EVAL_CASES.map((test) => test.ideal.kind)).size).toBe(8);
    expect(new Set(EVAL_CASES.map((test) => test.persona)).size).toBe(4);
    expect(
      EVAL_CASES.some(
        (test) =>
          /[a-z]/i.test(test.query) && /[\u0E00-\u0E7F]/.test(test.query),
      ),
    ).toBe(true);
  });

  it.each(EVAL_CASES.map((test) => [test.id, test] as const))(
    "%s",
    async (_id, test) => {
      const outcome = await run(test);
      const expected = test.expect;
      expect(outcome.kind, JSON.stringify(outcome)).toBe(expected.kind);
      if (expected.kind === "NAVIGATE" && outcome.kind === "NAVIGATE") {
        expect(outcome.target).toEqual(expected.target);
        // Every automatic destination is an app-built, valid URL.
        expect(destinationHref(outcome.target)).toMatch(/^\/[a-z]/);
      }
      if (expected.kind === "CHOOSE" && outcome.kind === "CHOOSE")
        expect(outcome.reason).toBe(expected.reason);
      if (expected.kind === "CLARIFY" && outcome.kind === "CLARIFY")
        expect(outcome.need).toBe(expected.need);
      if (expected.kind === "UNSUPPORTED" && outcome.kind === "UNSUPPORTED")
        expect(outcome.topic).toBe(expected.topic);
    },
  );

  it("never navigates to a record the persona may not open", async () => {
    for (const test of EVAL_CASES) {
      const outcome = await run(test);
      if (outcome.kind !== "NAVIGATE") continue;
      const target = outcome.target;
      const granted = PERSONAS[test.persona].granted;
      if (target.key === "hr.reviewDay")
        expect(granted, test.id).toContain("hr.team.review");
      if (target.key === "hr.employeeEdit")
        expect(granted, test.id).toContain("hr.admin.manage");
      if (target.key === "hr.selfDay")
        expect(granted, test.id).toContain("hr.self.access");
    }
  });
});

describe("resolution rules", () => {
  const base = EVAL_CASES.find((test) => test.id === "review-code-date")!;

  it("refuses an HR topic without HR wording or pages when the HR entry grant is missing", async () => {
    const test = EVAL_CASES.find(
      (entry) => entry.ideal.unsupportedTopic === "OVERTIME_APPROVAL",
    )!;
    const outcome = await resolveIntent({
      intent: groundIntent(test.ideal, {
        query: test.query,
        today: EVAL_TODAY,
        context: contextFlags(null),
      }),
      today: EVAL_TODAY,
      granted: [HR_CODES.review, HR_CODES.close],
      ownCode: null,
      context: null,
      lookups: evalLookups("SUPERVISOR"),
    });
    expect(outcome).toEqual({
      kind: "UNSUPPORTED",
      topic: "OTHER",
      suggestions: [],
    });
  });

  it("does not auto-open when the protected search is incomplete", async () => {
    const lookups = evalLookups("SUPERVISOR");
    const outcome = await resolveIntent({
      intent: groundIntent(base.ideal, {
        query: base.query,
        today: EVAL_TODAY,
        context: contextFlags(null),
      }),
      today: EVAL_TODAY,
      granted: PERSONAS.SUPERVISOR.granted,
      ownCode: PERSONAS.SUPERVISOR.ownCode,
      context: null,
      lookups: {
        ...lookups,
        reviewEmployees: async (text) => ({
          ...(await lookups.reviewEmployees(text))!,
          complete: false,
        }),
      },
    });
    expect(outcome).toMatchObject({ kind: "CHOOSE", reason: "INCOMPLETE" });
  });

  it("reports an unavailable search instead of no match", async () => {
    const outcome = await resolveIntent({
      intent: groundIntent(base.ideal, {
        query: base.query,
        today: EVAL_TODAY,
        context: contextFlags(null),
      }),
      today: EVAL_TODAY,
      granted: PERSONAS.SUPERVISOR.granted,
      ownCode: PERSONAS.SUPERVISOR.ownCode,
      context: null,
      lookups: {
        ...evalLookups("SUPERVISOR"),
        reviewEmployees: async () => null,
      },
    });
    expect(outcome).toEqual({ kind: "UNAVAILABLE" });
  });

  it("re-checks a context record through the protected search", async () => {
    const test = EVAL_CASES.find((entry) => entry.id === "review-context")!;
    const reviewEmployees = vi.fn(evalLookups("SUPERVISOR").reviewEmployees);
    await resolveIntent({
      intent: groundIntent(test.ideal, {
        query: test.query,
        today: EVAL_TODAY,
        context: contextFlags(EVAL_CONTEXTS.reviewE3),
      }),
      today: EVAL_TODAY,
      granted: PERSONAS.SUPERVISOR.granted,
      ownCode: PERSONAS.SUPERVISOR.ownCode,
      context: EVAL_CONTEXTS.reviewE3,
      lookups: { ...evalLookups("SUPERVISOR"), reviewEmployees },
    });
    // Exact code only, and the answer must be the selected record's ID.
    expect(reviewEmployees).toHaveBeenCalledWith("EMP-DEMO-003", [
      "EMP-DEMO-003",
    ]);
  });
});

/**
 * Consequence regressions from the independent root resolver/context
 * spikes: real grounding + resolver, synthetic pre-scoped lookups. Expected
 * outcomes are the frozen safe consequences, not this implementation.
 */
describe("safe consequences (root spike cases)", () => {
  const TODAY = "2026-10-09";
  const ALL = Object.values(HR_CODES);
  const empty: ModelIntent = {
    kind: "TEAM_DAY_REVIEW",
    page: null,
    settingsSection: null,
    employeeFocus: null,
    employeeCode: null,
    employeeName: null,
    dateText: null,
    useContextEmployee: false,
    useContextDate: false,
    useContextPeriod: false,
    clarify: null,
    unsupportedTopic: null,
  };
  const selected: PageSearchContext = {
    page: "hr.review",
    employee: {
      id: "selected-employee",
      code: "EMP-SELECTED-001",
      name: "Different Person",
    },
    date: "2026-10-07",
  };
  const hit = (code: string, match = "CODE"): EmployeeHit => ({
    id:
      code === "EMP-EVAL-001"
        ? "explicit-employee"
        : code === "EMP-SELECTED-001"
          ? "selected-employee"
          : `id-${code}`,
    code,
    name: "Somchai",
    siteCode: "EVAL",
    active: true,
    match,
  });
  const lookups = (): IntentLookups => ({
    reviewEmployees: vi.fn(
      async (_text: string, codes?: readonly string[]) => ({
        items:
          codes === undefined
            ? [hit("EMP-EVAL-001", "NAME")]
            : codes.map((code) => hit(code)),
        complete: true,
      }),
    ),
    adminEmployees: vi.fn(async (_text: string, codes?: readonly string[]) => ({
      items: (codes ?? []).map((code) => hit(code)),
      complete: true,
    })),
    periodsByRange: vi.fn(async (from: string, to: string) => ({
      items: [
        {
          id: "explicit-period",
          siteCode: "EVAL",
          siteName: "Synthetic",
          startDate: from,
          endDate: to,
          status: "CLOSED" as const,
          latestClosedVersion: 4,
        },
      ],
      complete: true,
    })),
  });
  const resolve = async (
    query: string,
    model: Partial<ModelIntent>,
    context: PageSearchContext | null = null,
    lookup = lookups(),
  ) =>
    await resolveIntent({
      intent: groundIntent(
        { ...empty, ...model },
        { query, today: TODAY, context: contextFlags(context) },
      ),
      today: TODAY,
      granted: ALL,
      ownCode: "EMP-SELF-001",
      context,
      lookups: lookup,
    });

  it.each([null, selected])(
    "never treats a rejected other employee as the actor's own day (context %#)",
    async (context) => {
      const lookup = lookups();
      const outcome = await resolve(
        "แก้เวลา EMP-EVAL-001 วันที่ 8 ต.ค. 2569",
        {
          kind: "SELF_DAY_CORRECTION",
          employeeCode: "EMP-EVAL-999",
          useContextEmployee: true,
        },
        context,
        lookup,
      );
      expect(outcome).toMatchObject({
        kind: "CLARIFY",
        need: "EMPLOYEE_UNCONFIRMED",
      });
      // Not the own day, and not the selected person either.
      expect(JSON.stringify(outcome)).not.toContain("hr.selfDay");
      expect(JSON.stringify(outcome)).not.toContain("selected-employee");
      expect(lookup.reviewEmployees).not.toHaveBeenCalled();
    },
  );

  it("never opens the own day when the model drops an explicit other code", async () => {
    const outcome = await resolve("แก้เวลา EMP-EVAL-001 วันที่ 8 ต.ค. 2569", {
      kind: "SELF_DAY_CORRECTION",
    });
    expect(outcome).toMatchObject({
      kind: "CLARIFY",
      need: "EMPLOYEE_UNCONFIRMED",
    });
  });

  it("reviews the explicit employee when the model reads it as a self correction", async () => {
    expect(
      await resolve("แก้เวลา EMP-EVAL-001 วันที่ 8 ต.ค. 2569", {
        kind: "SELF_DAY_CORRECTION",
        employeeCode: "EMP-EVAL-001",
      }),
    ).toEqual({
      kind: "NAVIGATE",
      target: {
        key: "hr.reviewDay",
        employeeId: "explicit-employee",
        date: "2026-10-08",
        focus: "decision",
      },
    });
  });

  it("lets an explicit name beat an unreferenced selected employee and day", async () => {
    const outcome = await resolve(
      "แก้เวลาสมชาย",
      {
        employeeName: "สมชาย",
        useContextEmployee: true,
        useContextDate: true,
      },
      selected,
    );
    expect(outcome.kind).not.toBe("NAVIGATE");
    expect(JSON.stringify(outcome)).not.toContain("selected-employee");
    expect(JSON.stringify(outcome)).not.toContain("2026-10-07");
  });

  it("uses the selected record only when the query refers to it", async () => {
    expect(
      await resolve(
        "ตรวจรายการนี้",
        { useContextEmployee: true, useContextDate: true },
        selected,
      ),
    ).toMatchObject({
      kind: "NAVIGATE",
      target: { employeeId: "selected-employee", date: "2026-10-07" },
    });
    // The lookup must return the selected record itself, not a namesake.
    const swapped: IntentLookups = {
      ...lookups(),
      reviewEmployees: async () => ({
        items: [{ ...hit("EMP-SELECTED-001"), id: "someone-else" }],
        complete: true,
      }),
    };
    expect(
      (
        await resolve(
          "ตรวจรายการนี้",
          { useContextEmployee: true, useContextDate: true },
          selected,
          swapped,
        )
      ).kind,
    ).not.toBe("NAVIGATE");
  });

  it("lets an explicit range beat the selected period", async () => {
    const outcome = await resolve(
      "ส่งออกงวด 19–25 กันยายน 2569",
      { kind: "PERIOD_EXPORT", useContextPeriod: true },
      {
        page: "hr.period",
        period: {
          id: "selected-period",
          siteCode: "EVAL",
          startDate: "2026-10-01",
          endDate: "2026-10-07",
          version: 2,
        },
      },
    );
    expect(outcome).toMatchObject({
      kind: "NAVIGATE",
      target: { periodId: "explicit-period" },
    });
  });

  it("opens an explicit historical version, never the latest", async () => {
    expect(
      await resolve("ส่งออกงวด 19–25 กันยายน 2569 ฉบับ 1", {
        kind: "PERIOD_EXPORT",
      }),
    ).toEqual({
      kind: "NAVIGATE",
      target: {
        key: "hr.period",
        periodId: "explicit-period",
        version: 1,
        focus: "export",
      },
    });
  });

  it.each(["v-1", "version zero", "ฉบับ abc", "v1/2", "v0", "v1 v2"])(
    "refuses a malformed version (%s) instead of the latest",
    async (text) => {
      const outcome = await resolve(`ส่งออกงวด 19–25 กันยายน 2569 ${text}`, {
        kind: "PERIOD_EXPORT",
      });
      expect(outcome).toMatchObject({
        kind: "CLARIFY",
        need: "VERSION_INVALID",
      });
    },
  );

  it("reports a version that does not exist as unavailable, never the latest", async () => {
    const outcome = await resolve("ส่งออกงวด 19–25 กันยายน 2569 v9", {
      kind: "PERIOD_EXPORT",
    });
    expect(outcome).toMatchObject({
      kind: "CLARIFY",
      need: "VERSION_UNAVAILABLE",
    });
    // The same for "this period, version 9" on a period page.
    expect(
      await resolve(
        "ส่งออกงวดนี้ ฉบับ 9",
        { kind: "PERIOD_EXPORT", useContextPeriod: true },
        {
          page: "hr.period",
          period: {
            id: "selected-period",
            siteCode: "EVAL",
            startDate: "2026-10-01",
            endDate: "2026-10-07",
            version: 2,
            latestClosedVersion: 3,
          },
        },
      ),
    ).toMatchObject({ kind: "CLARIFY", need: "VERSION_UNAVAILABLE" });
  });

  it("asks about a future day before recommending any person found by name", async () => {
    const lookup = lookups();
    const outcome = await resolve(
      "ตรวจเวลา สมชาย วันที่ 10 ต.ค. 2569",
      { employeeName: "สมชาย" },
      null,
      lookup,
    );
    expect(outcome).toEqual({
      kind: "CLARIFY",
      need: "FUTURE_DATE",
      suggestions: [],
    });
    expect(lookup.reviewEmployees).not.toHaveBeenCalled();
  });

  it("does not open just the model-preferred one of several written codes", async () => {
    const outcome = await resolve(
      "ตรวจเวลา EMP-EVAL-001 และ EMP-EVAL-002 วันที่ 8 ต.ค. 2569",
      { employeeCode: "EMP-EVAL-001" },
    );
    expect(outcome).toMatchObject({ kind: "CHOOSE", reason: "AMBIGUOUS" });
  });

  it("does not take only the date fragment of a conflicting weekday and date", async () => {
    const outcome = await resolve(
      "ตรวจเวลา EMP-EVAL-001 วันจันทร์ 8 ต.ค. 2569",
      { employeeCode: "EMP-EVAL-001", dateText: "8 ต.ค. 2569" },
    );
    expect(outcome.kind).not.toBe("NAVIGATE");
  });

  it("treats an ISO date as a date, not a second employee code", async () => {
    expect(
      await resolve("review EMP-EVAL-001 attendance for 2026-10-08", {
        employeeCode: "EMP-EVAL-001",
      }),
    ).toMatchObject({
      kind: "NAVIGATE",
      target: { employeeId: "explicit-employee", date: "2026-10-08" },
    });
  });

  it("resolves alphabetic, short numeric and one-character codes exactly", async () => {
    for (const [query, code] of [
      ["ตรวจเวลา NIGHT วันที่ 8 ต.ค. 2569", "NIGHT"],
      ["ตรวจเวลา 12 วันที่ 8 ต.ค. 2569", "12"],
      ["ตรวจเวลา A วันที่ 8 ต.ค. 2569", "A"],
    ] as const) {
      const lookup = lookups();
      expect(
        await resolve(query, { employeeCode: code }, null, lookup),
        query,
      ).toMatchObject({
        kind: "NAVIGATE",
        target: { employeeId: `id-${code}`, date: "2026-10-08" },
      });
      // Looked up as an exact code, never as name text.
      expect(lookup.reviewEmployees).toHaveBeenCalledWith(code, [code]);
    }
  });

  it("supports an explicit ISO range for a period", async () => {
    expect(
      await resolve("export attendance period 2026-09-19 to 2026-09-25", {
        kind: "PERIOD_EXPORT",
      }),
    ).toMatchObject({
      kind: "NAVIGATE",
      target: { periodId: "explicit-period", version: 4 },
    });
  });
});

/*
 * AI Search is open to warehouse and customer members (issue #354). HR
 * answers stay behind HR access: without HR self-service no HR task is
 * resolved, no HR lookup runs, and questions or refusals point only at
 * pages the member can open.
 */
describe("members without HR access", () => {
  const STORAGE = PERSONAS.STORAGE.granted;
  const model = (fields: Partial<ModelIntent>): ModelIntent => ({
    kind: "OPEN_PAGE",
    page: null,
    settingsSection: null,
    employeeFocus: null,
    employeeCode: null,
    employeeName: null,
    dateText: null,
    useContextEmployee: false,
    useContextDate: false,
    useContextPeriod: false,
    clarify: null,
    unsupportedTopic: null,
    ...fields,
  });
  const resolveFor = async (
    query: string,
    fields: Partial<ModelIntent>,
    granted: readonly string[] = STORAGE,
    context: PageSearchContext | null = null,
  ) => {
    const lookups = {
      reviewEmployees: vi.fn(async () => ({ items: [], complete: true })),
      adminEmployees: vi.fn(async () => ({ items: [], complete: true })),
      periodsByRange: vi.fn(async () => ({ items: [], complete: true })),
    } satisfies IntentLookups;
    const outcome = await resolveIntent({
      intent: groundIntent(model(fields), {
        query,
        today: EVAL_TODAY,
        context: contextFlags(context),
      }),
      today: EVAL_TODAY,
      granted,
      ownCode: null,
      context,
      lookups,
    });
    return { outcome, lookups };
  };
  const pageKeys = (outcome: IntentOutcome) =>
    outcome.kind === "CLARIFY" || outcome.kind === "UNSUPPORTED"
      ? outcome.suggestions.map((choice) => choice.target.key)
      : [];

  it("opens a warehouse page the member may open", async () => {
    const { outcome } = await resolveFor("where are the storage spots", {
      page: "planner.storageLocations",
    });
    expect(outcome).toEqual({
      kind: "NAVIGATE",
      target: { key: "planner.storageLocations" },
    });
  });

  it.each([
    ["an HR page", "เปิดหน้าตรวจสอบ", { page: "hr.review" }],
    [
      "HR settings",
      "ตั้งวันหยุด",
      { kind: "HR_SETTINGS_SECTION", settingsSection: "holidays" },
    ],
    [
      "a team review",
      "ตรวจคำขอ EMP-DEMO-002 วันที่ 8 ต.ค. 2569",
      {
        kind: "TEAM_DAY_REVIEW",
        employeeCode: "EMP-DEMO-002",
        dateText: "8 ต.ค. 2569",
      },
    ],
    [
      "an employee form",
      "แก้ข้อมูล EMP-DEMO-002",
      { kind: "EMPLOYEE_EDIT", employeeCode: "EMP-DEMO-002" },
    ],
    [
      "a period export",
      "export 19-25 ก.ย. 2569",
      { kind: "PERIOD_EXPORT", dateText: "19-25 ก.ย. 2569" },
    ],
    [
      "someone else's day",
      "แก้เวลา EMP-DEMO-002 เมื่อวาน",
      {
        kind: "SELF_DAY_CORRECTION",
        employeeCode: "EMP-DEMO-002",
        dateText: "เมื่อวาน",
      },
    ],
    [
      "an invented person",
      "แก้เวลาเมื่อวาน",
      { kind: "SELF_DAY_CORRECTION", employeeCode: "EMP-999" },
    ],
  ] as const)(
    "gets nothing to open for %s and runs no HR lookup",
    async (_label, query, fields) => {
      const { outcome, lookups } = await resolveFor(query, fields);
      expect(outcome).toEqual({ kind: "NO_MATCH", incomplete: false });
      expect(lookups.reviewEmployees).not.toHaveBeenCalled();
      expect(lookups.adminEmployees).not.toHaveBeenCalled();
      expect(lookups.periodsByRange).not.toHaveBeenCalled();
    },
  );

  it("ignores an HR page selection the query refers to", async () => {
    const { outcome, lookups } = await resolveFor(
      "ตรวจรายการนี้",
      { kind: "TEAM_DAY_REVIEW", useContextEmployee: true },
      STORAGE,
      {
        page: "hr.review",
        employee: { id: "e3", code: "EMP-DEMO-003", name: "สมชาย" },
        date: "2026-10-08",
      },
    );
    expect(outcome).toEqual({ kind: "NO_MATCH", incomplete: false });
    expect(lookups.reviewEmployees).not.toHaveBeenCalled();
  });

  it("asks what to do with warehouse pages, never an HR question", async () => {
    for (const clarify of ["DATE", "EMPLOYEE", "SITE", "TASK"] as const) {
      const { outcome } = await resolveFor("ช่วยหน่อย", {
        kind: "CLARIFY",
        clarify,
      });
      expect(outcome).toMatchObject({ kind: "CLARIFY", need: "TASK" });
      expect(pageKeys(outcome)).toEqual([
        "planner.finishedGoods",
        "planner.storageLocations",
      ]);
    }
  });

  it("refuses HR topics without HR pages and points data changes at its own forms", async () => {
    for (const topic of [
      "OVERTIME_APPROVAL",
      "LEAVE_REQUEST",
      "PAYROLL",
      "OTHER",
    ] as const)
      expect(
        (
          await resolveFor("อนุมัติ", {
            kind: "UNSUPPORTED",
            unsupportedTopic: topic,
          })
        ).outcome,
      ).toEqual({ kind: "UNSUPPORTED", topic: "OTHER", suggestions: [] });
    const { outcome } = await resolveFor("ลบพาเลท", {
      kind: "UNSUPPORTED",
      unsupportedTopic: "DATA_CHANGE",
    });
    expect(outcome).toMatchObject({
      kind: "UNSUPPORTED",
      topic: "DATA_CHANGE",
    });
    expect(pageKeys(outcome)).toEqual([
      "planner.finishedGoods",
      "planner.storageLocations",
    ]);
  });

  it("offers a customer-only member the customer list and nothing else", async () => {
    const { outcome } = await resolveFor(
      "ช่วยหน่อย",
      { kind: "CLARIFY", clarify: "TASK" },
      ["masterData.customer.read"],
    );
    expect(pageKeys(outcome)).toEqual(["planner.customers"]);
    expect(
      (
        await resolveFor("open buildings", { page: "planner.storageLayouts" }, [
          "masterData.customer.read",
        ])
      ).outcome,
    ).toEqual({ kind: "NO_MATCH", incomplete: false });
  });

  it("keeps HR questions and suggestions for a member with HR access", async () => {
    const { outcome } = await resolveFor(
      "ช่วยหน่อย",
      { kind: "CLARIFY", clarify: "TASK" },
      PERSONAS.ADMIN.granted,
    );
    expect(pageKeys(outcome)).toEqual(["hr.today", "hr.time", "hr.review"]);
    const refused = await resolveFor(
      "อนุมัติโอที",
      { kind: "UNSUPPORTED", unsupportedTopic: "OVERTIME_APPROVAL" },
      PERSONAS.ADMIN.granted,
    );
    expect(refused.outcome).toMatchObject({
      kind: "UNSUPPORTED",
      topic: "OVERTIME_APPROVAL",
    });
    expect(pageKeys(refused.outcome)).toEqual(["hr.review", "hr.periods"]);
  });
});

describe("the AI Search gate", () => {
  /** Every destination an AI answer can lead to, static or typed. */
  const AI_DESTINATIONS: readonly DestinationTarget[] = [
    ...PAGE_KEYS.map((key) => ({ key })),
    ...SETTINGS_SECTIONS.map((section) => ({
      key: `hr.settings.${section}` as const,
    })),
    { key: "hr.task.correction" },
    { key: "hr.task.reviewDay" },
    { key: "hr.task.exportPeriod" },
    { key: "hr.selfDay", date: "2026-10-08", focus: "correction" },
    {
      key: "hr.reviewDay",
      employeeId: "e1",
      date: "2026-10-08",
      focus: "decision",
    },
    { key: "hr.employeeEdit", employeeId: "e1", focus: "details" },
    { key: "hr.period", periodId: "p1" },
  ];
  const others = FEATURE_CELLS.map(({ code }) => code).filter(
    (code) => !AI_SEARCH_PERMISSION_CODES.includes(code),
  );

  it("names only destinations that need one of its grants", () => {
    expect(canUseAiSearch(others)).toBe(false);
    for (const target of AI_DESTINATIONS)
      expect(canOpenTarget(target, others), target.key).toBe(false);
  });

  it("admits each of its grants for at least one destination", () => {
    for (const code of AI_SEARCH_PERMISSION_CODES) {
      expect(canUseAiSearch([code])).toBe(true);
      expect(
        AI_DESTINATIONS.some((target) =>
          canOpenTarget(target, [...others, code]),
        ),
        code,
      ).toBe(true);
    }
  });
});
