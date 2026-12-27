import { ACCOUNT_TYPES, thailandDefaults } from "../../convex/model/hr/policy";
import { describe, it, expect, vi } from "vitest";
import {
  fixture,
  ADMIN,
  NOW,
  LINE_A,
  LINE_B,
  ORIGIN,
  type Fixture,
} from "./staff-line-fixture";
import {
  TAB_BUTTONS,
  MENU_LANGUAGES,
} from "../../convex/model/chat/menuLayout";
import { FX_SOURCE_URL } from "../../convex/model/aiUsage/fxQuote";
import { CHAT_TOPICS } from "../../convex/model/chat/topics";
import { tools, isTool } from "../../convex/model/chat/intent";
import { dashboardRows } from "../fixtures/dashboard-world";
import { insertPackJob } from "../fixtures/pack-jobs";
import { answer } from "../../convex/chat";
import { chatAccess } from "../../convex/model/chat/locks";
import { api, internal } from "../../convex/_generated/api";
import { menuIntent } from "../../convex/chat/router";

const buttons = Object.values(TAB_BUTTONS).flat();
async function enabled() {
  const f = await fixture();
  await f.t.mutation(internal.procurement.provision.enableForOrganization, {
    orgId: f.world.orgA,
    policyOwnerUserId: f.world.userA,
  });
  await f.linkA();
  return f;
}
async function seed(f: Fixture) {
  const { world, t } = f,
    orgId = world.orgA,
    warehouseId = world.warehouses.alphaA;
  const stamps = {
    createdAt: 1,
    updatedAt: 1,
    createdByUserId: world.userA,
    updatedByUserId: world.userA,
  };
  await t.run(async (ctx) => {
    const { scan, zone, building, ready, occupancy } = dashboardRows(
      ctx,
      world,
    );
    const area = await zone(await building("Main"), "A");
    await occupancy(area, 1000000);
    await ready();
    for (const [warehouse, order] of [
      [warehouseId, "VISIBLE"],
      [world.warehouses.bravoA, "HIDDEN"],
    ] as const) {
      await scan(order, "2026-07-01", {
        deliveryOn: "2026-11-27",
        deliveryDateStatus: "OK",
        warehouseId: warehouse,
      });
      const productId = await ctx.db.insert("finishedGoodsProducts", {
        orgId,
        warehouseId: warehouse,
        sku: "FG-10234",
        name: order,
        unit: "box",
        storageFormat: "PALLET",
        storageCondition: "ANY",
        status: "ACTIVE",
        ...stamps,
      });
      await ctx.db.insert("finishedGoodsPallets", {
        orgId,
        warehouseId: warehouse,
        productId,
        code: order,
        quantity: warehouse === warehouseId ? 37 : 9999,
        lot: "one",
        status: "AWAITING_MEASUREMENT",
        ...stamps,
      });
    }
    const employeeId = await ctx.db.insert("hrEmployees", {
      orgId,
      warehouseId,
      userId: world.userA,
      code: "OWN",
      displayName: "Own",
      employmentStartDate: "2020-01-01",
      status: "ACTIVE",
      version: 1,
      ...stamps,
    });
    const announcementId = await ctx.db.insert("hrAnnouncements", {
      orgId,
      title: "Shift notice",
      body: "Staff",
      pinned: false,
      audience: { mode: "ORGANIZATION", warehouseIds: [] },
      acknowledgmentRequired: false,
      status: "PUBLISHED",
      version: 1,
      publishedAt: 1,
      publishedVersion: 1,
      ...stamps,
    });
    await ctx.db.insert("hrAnnouncementRecipients", {
      orgId,
      announcementId,
      employeeId,
      employeeName: "Own",
      employeeCode: "OWN",
      contentVersion: 1,
      pinned: false,
      publishedAt: 1,
      warehouseId,
    });
    const config = thailandDefaults();
    const policyVersionId = await ctx.db.insert("hrPolicyVersions", {
      orgId,
      capability: "LEAVE",
      config,
      effectiveDate: "2020-01-01",
      version: 1,
      draftVersion: 1,
      preset: "TH_TEST",
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
      activatedAt: 1,
      activatedByUserId: world.userA,
    });
    for (const type of ACCOUNT_TYPES)
      await ctx.db.insert("hrLeaveAccounts", {
        orgId,
        warehouseId,
        employeeId,
        type,
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        granted: type === "ANNUAL" ? 14 : 100,
        used: 2,
        reserved: 0,
        paidUsed: 2,
        paidReserved: 0,
        asOf: "2026-01-01",
        sourceReference: "Test",
        version: 1,
        reconciledByUserId: world.userA,
        reconciledAt: 1,
      });
    const colleague = await ctx.db.insert("hrEmployees", {
      orgId,
      warehouseId,
      userId: f.b.userId,
      supervisorUserId: world.userA,
      code: "TEAM",
      displayName: "Team member",
      employmentStartDate: "2020-01-01",
      status: "ACTIVE",
      version: 1,
      ...stamps,
    });
    for (const id of [employeeId, colleague])
      await ctx.db.insert("hrLeaveRequests", {
        orgId,
        warehouseId,
        employeeId: id,
        type: "ANNUAL",
        from: "2026-12-08",
        to: "2026-12-08",
        dates: ["2026-12-08"],
        days: 1,
        paidDays: 1,
        payPercent: 100,
        reason: "Test",
        policyVersionId,
        policyConfig: config,
        daySnapshots: [],
        status: "PENDING",
        version: 1,
        history: [],
        submittedAt: 1,
        updatedAt: 1,
      });
    const supplierId = await ctx.db.insert("procurementSuppliers", {
      orgId,
      name: "Supplier",
      normalizedName: "supplier",
      status: "ACTIVE",
      currency: "THB",
      version: 1,
      ...stamps,
    });
    const orderId = await ctx.db.insert("procurementOrders", {
      orgId,
      number: "PO-123",
      sequence: 123,
      status: "ACTIVE",
      supplierId,
      supplierName: "Supplier",
      currency: "THB",
      destinationWarehouseId: warehouseId,
      destination: "Warehouse ALPHA",
      revision: 1,
      issuedRevision: 1,
      revisionStatus: "AUTHORIZED",
      dispatchStatus: "ISSUED",
      receivingStatus: "AWAITING",
      totalMinor: 0,
      nextLineNumber: 1,
      buyerUserId: world.userA,
      ...stamps,
    });
    await ctx.db.insert("procurementOrderRevisions", {
      orgId,
      orderId,
      revision: 1,
      supplier: { name: "Supplier" },
      currency: "THB",
      destination: "Warehouse ALPHA",
      terms: { deliveryDate: "2026-12-03" },
      rounding: "HALF_UP_PER_LINE",
      lines: [],
      subtotalMinor: 0,
      taxMinor: 0,
      totalMinor: 0,
      preparedAt: 1,
      preparedByUserId: world.userA,
    });
    await ctx.db.insert("hrAttendanceDays", {
      orgId,
      warehouseId,
      employeeId,
      businessDate: "2026-11-30",
      plan: {
        kind: "SCHEDULED",
        startAt: NOW - 3600000,
        endAt: NOW + 28800000,
        breakMinutes: 60,
      },
      clockInAt: NOW - 3600000,
      open: true,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
    });
  });
  const actor = t.withIdentity(ADMIN);
  for (let i = 0; i < 5; i++) {
    const result = await actor.mutation(
      api.finishedGoods.summaryMaintenance.prepare,
      { warehouseId },
    );
    if (result.ok && result.value.ready) break;
  }
  const draft = await actor.mutation(api.procurement.requests.createDraft, {
    requestId: "draft-1",
    title: "Safety stock",
    department: "Production",
    category: "PPE",
    currency: "THB",
    destinationWarehouseId: warehouseId,
    lines: [
      {
        description: "Nitrile gloves",
        quantityUnits: 2500,
        quantityScale: 3,
        unit: "box",
        unitPriceMinor: 1999,
      },
    ],
  });
  expect(draft).toMatchObject({ ok: true, value: { ok: true } });
}
async function send(f: Fixture, text: string, id = LINE_A) {
  const before = f.line.replies.length;
  await f.post([f.text(id, text)]);
  expect(f.line.replies).toHaveLength(before + 1);
  return JSON.stringify(f.line.replies.at(-1));
}
describe("Staff LINE Ask", () => {
  for (const language of MENU_LANGUAGES) {
    it(
      "answers the twelve menu questions in " + language + " without inference",
      async () => {
        const f = await enabled();
        await f.t.run((ctx) =>
          ctx.db.patch("users", f.world.userA, { preferredLocale: language }),
        );
        await seed(f);
        expect(buttons).toHaveLength(12);
        for (const button of buttons) {
          const text = button.fillIn
            ? button.fillIn[language] + "FG-10234"
            : button.question[language];
          expect(menuIntent(text)?.tool).toBe(button.id);
          const body = await send(f, text);
          expect(body, button.id).toContain(ORIGIN + "/" + language + "/");
          expect(body).toContain(language === "en" ? "As of" : "ข้อมูล ณ");
          expect(body).not.toMatch(/BRAVO|HIDDEN|9999/);
          const expected: Record<string, string> = {
            "today.attention": language === "en" ? "Late 1" : "ล่าช้า 1",
            "today.deliveries": "VISIBLE",
            "stock.find": "37",
            "stock.space": "75%",
            "stock.aging": "VISIBLE",
            "waiting.myRequest": "Safety stock",
            "myHr.announcements": "Shift notice",
            "myHr.requests": "2026-12-08",
            "myHr.leave": language === "en" ? "12 days" : "12 วัน",
            "waiting.approvals": "Team member",
            "waiting.arriving": "PO-123",
            "myHr.clock": language === "en" ? "clocked in" : "ลงเวลาเข้าแล้ว",
          };
          expect(body, button.id).toContain(expected[button.id]);
        }
        expect(
          vi.mocked(fetch).mock.calls.every(
            ([url]) =>
              new URL(String(url)).origin === "https://api.line.me" ||
              // The first USD/THB rate fetch scheduled at enable.
              String(url) === FX_SOURCE_URL,
          ),
        ).toBe(true);
        expect(
          (await f.work()).every(
            (w) => !w.question && !w.quoteHandle && !w.selection && !w.intent,
          ),
        ).toBe(true);
      },
    );
  }
  it("counts jobs on pallets as late and due, and says how much of one still has to leave", async () => {
    const f = await enabled();
    await seed(f);
    // Five pallets, three of them left; and one job nobody packed yet.
    await insertPackJob(f.world, "ON-PALLETS", {
      deliveryOn: "2026-11-29",
      ordered: 5_000,
      here: 1_000,
      palletsHere: 1,
      left: 3_000,
      palletsLeft: 3,
    });
    await insertPackJob(f.world, "NOT-PACKED", { deliveryOn: "2026-12-02" });
    const ask = (tool: string, language: "en" | "th") =>
      send(f, buttons.find(({ id }) => id === tool)!.question[language]);

    expect(await ask("today.attention", "en")).toMatch(
      /Late 2.*Due soon 1.*Old stock 1/,
    );
    const deliveries = await ask("today.deliveries", "en");
    expect(deliveries).toMatch(/Late 2.*Due this week 1/);
    expect(deliveries).toMatch(
      /VISIBLE · 2026-11-27.*ON-PALLETS · 2026-11-29.*Pallets still due 2 of 5/,
    );
    expect(deliveries).toContain("2026-12-02 · 1");
    expect(await ask("today.deliveries", "th")).toMatch(
      /ล่าช้า 2.*เหลือส่ง 2 จาก 5 พาเลท/,
    );
  });
  it("names each lock for every question before reading business data", async () => {
    const f = await enabled();
    await f.t.run(async (ctx) => {
      for (const button of buttons) {
        const intent = menuIntent(button.question.en)!;
        for (const lock of ["agent", "chatLevel", "webRight"] as const) {
          const result = await answer({
            ctx,
            member: { clerkOrgId: ADMIN.org_id, clerkUserId: ADMIN.subject },
            language: "en",
            origin: ORIGIN,
            timezone: "Asia/Bangkok",
            intent,
            access: (topic) =>
              chatAccess(
                [
                  {
                    permissionCodes:
                      lock === "webRight" ? [] : [CHAT_TOPICS[topic].ask],
                    levels: lock === "chatLevel" ? { [topic]: "off" } : {},
                  },
                ],
                { staffLine: true, procurement: true },
                topic,
                "ask",
                lock === "agent" ? "off" : "ask",
              ),
          });
          expect(result.messages).toMatchObject([{ type: "noAccess", lock }]);
        }
      }
    });
  });
  it("distinguishes web and chat refusals and checks procurement entitlement", async () => {
    const f = await fixture();
    await f.bindDirectly(LINE_B, f.membershipB);
    const orgId = f.world.orgA,
      roleId = f.auth.rolesA.get("CHAT")!;
    await f.t.run(async (ctx) => {
      await ctx.db.patch("users", f.b.userId, { preferredLocale: "en" });
      await ctx.db.insert("rolePermissions", {
        orgId,
        roleId,
        permissionCode: CHAT_TOPICS.stock.ask,
      });
      await ctx.db.insert("roleChatLevels", {
        orgId,
        roleId,
        topic: "today",
        level: "off",
      });
    });
    for (const b of buttons) {
      if (!isTool(b.id) || tools[b.id] === "stock") continue;
      const body = await send(f, b.question.en, LINE_B);
      expect(body, b.id).toContain("No access");
      expect(body.includes(" in chat.")).toBe(tools[b.id] === "today");
    }
  });
  it("handles real rich menu postbacks, the fill-in keyboard and a date picker without AI", async () => {
    const f = await enabled();
    const before = f.line.replies.length;
    await f.post([
      f.postback(LINE_A, "tab=stock"),
      f.postback(LINE_A, "ask=stock.find"),
    ]);
    expect(f.line.replies).toHaveLength(before);
    for (const button of buttons.filter((b) => !b.fillIn)) {
      await f.post([f.postback(LINE_A, "ask=" + button.id)]);
      expect(JSON.stringify(f.line.replies.at(-1))).toContain(ORIGIN + "/th/");
    }
    expect(f.line.replies.length).toBe(before + 11);
    await f.post([
      f.event("postback", LINE_A, {
        postback: {
          data: "choose=today.deliveries",
          params: { date: "2026-11-30" },
        },
      }),
    ]);
    expect(JSON.stringify(f.line.replies.at(-1))).toContain(
      "finished-goods/dashboard",
    );
    expect(
      await f.t.run((ctx) => ctx.db.query("aiUsageEvents").collect()),
    ).toEqual([]);
  });
  it("clears a pending question on revocation before a worker claims it", async () => {
    const f = await enabled();
    await f.deliver([f.text(LINE_A, "private question")]);
    expect((await f.work()).at(-1)?.question).toBe("private question");
    const [binding] = await f.bindings();
    await f.t.run((ctx) =>
      ctx.db.patch("staffLineBindings", binding!._id, {
        generation: 2 + binding!.generation,
      }),
    );
    const before = f.line.replies.length;
    await f.drain();
    expect(f.line.replies.length).toBe(before);
    expect((await f.work()).at(-1)?.state).toBe("cancelled");
    expect(JSON.stringify(await f.work())).not.toContain("private question");
  });
  it("accounts for free text, quotes the question and clears transient fields", async () => {
    const f = await enabled();
    const line = fetch;
    vi.stubEnv("OPENROUTER_API_KEY", "mock");
    vi.stubEnv("OPENROUTER_SEARCH_MODEL", "mock-model");
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        if (!url.startsWith("https://openrouter.ai/")) return line(url, init);
        calls.push(String(init.body));
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  tool: "stock.find",
                  topic: "stock",
                  argument: "FG-10234",
                  choices: [],
                  date: false,
                  action: "none",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 8, completion_tokens: 4, cost: 0.001 },
        });
      }),
    );
    const text = "How many FG-10234 do we have?";
    await f.post([
      f.event("message", LINE_A, {
        message: { type: "text", text, quoteToken: "quoted" },
      }),
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(text);
    expect(calls[0]).not.toContain(LINE_A);
    expect(JSON.stringify(f.line.replies.at(-1))).toContain("quoted");
    expect(
      await f.t.run((ctx) => ctx.db.query("aiUsageEvents").collect()),
    ).toMatchObject([{ feature: "AI_SEARCH", status: "SUCCEEDED" }]);
    expect(JSON.stringify(await f.work())).not.toContain(text);
  });
});
