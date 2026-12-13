import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { api as publicApi, internal } from "../../convex/_generated/api";
import { ALL_MENU_KEYS, menuAliasId } from "../../convex/model/chat/menus";
import { menuImagePath } from "../../convex/model/chat/menuLayout";
import { replyBody, startLoading } from "../../convex/staffLine/reply";
import {
  ADMIN,
  LINE_A,
  LINE_B,
  MEMBER_B,
  ORIGIN,
  api,
  fixture,
  link,
  type Fixture,
} from "./staff-line-fixture";

// Only LINE's HTTP API and the app's artwork URL are mocked; nothing calls LINE.
interface LineMenus {
  menus: Map<string, { name: string; body: Record<string, unknown> }>;
  aliases: Map<string, string>;
  users: Map<string, string>;
  uploads: Map<string, string | null>;
  defaultMenu?: string;
  /** Status codes for the next create calls; 200 when empty. */
  createStatus: number[];
  writes: string[];
  loading: unknown[];
}

function stubMenus(): LineMenus {
  const base = globalThis.fetch;
  const state: LineMenus = {
    menus: new Map(),
    aliases: new Map(),
    users: new Map(),
    uploads: new Map(),
    createStatus: [],
    writes: [],
    loading: [],
  };
  let next = 0;
  const ok = (body: unknown = {}) => Response.json(body);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const path = url.pathname;
      if (url.origin === ORIGIN && path.startsWith("/line/rich-menu/")) {
        const png = readFileSync(
          resolve(process.cwd(), "public", path.slice(1)),
        );
        return new Response(png, { headers: { "content-type": "image/png" } });
      }
      const body = () =>
        JSON.parse(String(init?.body)) as Record<string, string>;
      if (url.origin === "https://api-data.line.me") {
        const id = /^\/v2\/bot\/richmenu\/([^/]+)\/content$/.exec(path)![1]!;
        state.writes.push(`upload ${id}`);
        if (!state.menus.has(id)) return new Response(null, { status: 404 });
        state.uploads.set(id, new Headers(init?.headers).get("content-type"));
        return ok();
      }
      if (path === "/v2/bot/chat/loading/start") {
        state.loading.push(body());
        return new Response("{}", { status: 202 });
      }
      if (!path.includes("richmenu")) return base(input, init);
      if (method !== "GET") state.writes.push(`${method} ${path}`);
      if (path === "/v2/bot/richmenu" && method === "POST") {
        const status = state.createStatus.shift() ?? 200;
        if (status !== 200) return new Response("{}", { status });
        const richMenuId = `richmenu-${(++next).toString(16).padStart(32, "0")}`;
        const menu = body();
        state.menus.set(richMenuId, { name: menu.name!, body: menu });
        return ok({ richMenuId });
      }
      if (path === "/v2/bot/richmenu/list")
        return ok({
          richmenus: [...state.menus].map(([richMenuId, menu]) => ({
            ...menu.body,
            richMenuId,
            name: menu.name,
          })),
        });
      if (path === "/v2/bot/richmenu/alias/list")
        return ok({
          aliases: [...state.aliases].map(([richMenuAliasId, richMenuId]) => ({
            richMenuAliasId,
            richMenuId,
          })),
        });
      if (path === "/v2/bot/richmenu/alias") {
        const { richMenuAliasId, richMenuId } = body();
        if (state.aliases.has(richMenuAliasId!))
          return Response.json({ message: "conflict" }, { status: 400 });
        state.aliases.set(richMenuAliasId!, richMenuId!);
        return ok();
      }
      let match = /^\/v2\/bot\/richmenu\/alias\/([^/]+)$/.exec(path);
      if (match) {
        if (!state.aliases.has(match[1]!))
          return new Response(null, { status: 404 });
        state.aliases.set(match[1]!, body().richMenuId!);
        return ok();
      }
      match = /^\/v2\/bot\/richmenu\/([^/]+)$/.exec(path);
      if (match && method === "DELETE")
        return new Response("{}", {
          status: state.menus.delete(match[1]!) ? 200 : 404,
        });
      match = /^\/v2\/bot\/user\/all\/richmenu\/([^/]+)$/.exec(path);
      if (match) {
        state.defaultMenu = match[1]!;
        return ok();
      }
      match = /^\/v2\/bot\/user\/(U[0-9a-f]{32})\/richmenu(?:\/([^/]+))?$/.exec(
        path,
      );
      if (match && method === "POST") {
        if (!state.menus.has(match[2]!))
          return new Response(null, { status: 400 });
        state.users.set(match[1]!, match[2]!);
        return ok();
      }
      if (match && method === "DELETE")
        return new Response("{}", {
          status: state.users.delete(match[1]!) ? 200 : 404,
        });
      throw new Error(`unexpected LINE call ${method} ${path}`);
    }),
  );
  return state;
}

const keyOf = (line: LineMenus, id: string | undefined) =>
  id && line.menus.get(id)?.name.split(":").at(-1);

/** Links LINE_B to member B (Fixture CHAT role: Inventory dashboard only). */
async function linkB(f: Fixture) {
  const { nonce } = await link(f, LINE_B, MEMBER_B);
  await f.post([
    f.event("accountLink", LINE_B, { link: { result: "ok", nonce } }),
  ]);
}

async function menuFixture({ writes = true } = {}) {
  const f = await fixture();
  const line = stubMenus();
  if (writes) vi.stubEnv("STAFF_LINE_MENU_WRITES", "on");
  return { f, line };
}

describe("Staff LINE rich menus", () => {
  it("builds every menu on enable and gives a linked person their role's tabs", async () => {
    const { f, line } = await menuFixture();
    await linkB(f);

    expect(line.menus.size).toBe(ALL_MENU_KEYS.length);
    const names = [...line.menus.values()].map((menu) => menu.name);
    expect(
      names.every((name) => name.startsWith(`yongkit:${f.connection._id}:`)),
    ).toBe(true);
    expect(new Set(line.uploads.values())).toEqual(new Set(["image/png"]));
    expect(line.uploads.size).toBe(ALL_MENU_KEYS.length);
    // Every tab menu is reachable by its alias, so tabs switch with no message.
    expect(line.aliases.size).toBe(ALL_MENU_KEYS.length - 1);
    for (const [alias, id] of line.aliases)
      expect(menuAliasId(keyOf(line, id)!)).toBe(alias);
    expect(keyOf(line, line.defaultMenu)).toBe("unlinked");

    // Inventory dashboard only: Today and Stock, starting on Today, in Thai.
    expect(keyOf(line, line.users.get(LINE_B))).toBe("th-1010-today");
    const today = line.menus.get(line.users.get(LINE_B)!)!.body as {
      areas: { action: Record<string, string> }[];
    };
    const switchTo = today.areas[0]!.action;
    expect(switchTo).toMatchObject({
      type: "richmenuswitch",
      richMenuAliasId: "yk-th-1010-stock",
    });
    expect(keyOf(line, line.aliases.get(switchTo.richMenuAliasId!))).toBe(
      "th-1010-stock",
    );
    const [binding] = await f.bindings();
    expect(binding).toMatchObject({
      menuPending: false,
      menuKey: "th-1010-today",
    });
  });

  it("syncs only the needed menus when nothing asks for a full build", async () => {
    const { f, line } = await menuFixture();
    await f.t.run(async (ctx) => {
      for (const row of await ctx.db.query("staffLineMenuState").collect())
        await ctx.db.patch("staffLineMenuState", row._id, {
          buildRequested: false,
          verifyRequested: false,
        });
    });
    await linkB(f);
    expect(
      [...line.menus.values()].map((menu) => menu.name.split(":").at(-1)),
    ).toEqual(["unlinked", "th-1010-today"]);
    expect(keyOf(line, line.users.get(LINE_B))).toBe("th-1010-today");
  });

  it("returns the default menu at unlink and when a Chat level removes the last topic", async () => {
    const { f, line } = await menuFixture();
    await linkB(f);
    await f.t.withIdentity(MEMBER_B).mutation(api.unlink, {});
    await f.drain();
    expect(line.users.has(LINE_B)).toBe(false);
    expect(line.writes.at(-1)).toBe(`DELETE /v2/bot/user/${LINE_B}/richmenu`);

    await linkB(f);
    expect(keyOf(line, line.users.get(LINE_B))).toBe("th-1010-today");
    await f.t
      .withIdentity(ADMIN)
      .mutation(publicApi.authorization.roles.updateRoleChatLevels, {
        level: "off",
        requestId: "chat-off",
        roleId: f.auth.rolesA.get("CHAT")!,
        topic: "today",
      });
    await f.drain();
    expect(await f.bindings()).toMatchObject([
      { state: "revoked" },
      { state: "revoked", revokedReason: "NO_CHAT_TOPICS" },
    ]);
    expect(line.users.has(LINE_B)).toBe(false);
  });

  it("retries after LINE fails or limits rich menu creation", async () => {
    const { f, line } = await menuFixture();
    line.createStatus = [500];
    await linkB(f);
    expect(line.users.has(LINE_B)).toBe(false);
    expect((await f.bindings())[0]).toMatchObject({ menuPending: true });
    await f.step(5_000);
    expect(keyOf(line, line.users.get(LINE_B))).toBe("th-1010-today");
    expect(line.menus.size).toBe(ALL_MENU_KEYS.length);

    // A rate limit waits 30 minutes; the menus already made are kept.
    await f.t.withIdentity(MEMBER_B).mutation(api.unlink, {});
    await f.drain();
    const lost = line.users.size;
    line.createStatus = [429];
    await f.t.run(async (ctx) => {
      const rows = await ctx.db.query("staffLineMenus").collect();
      await ctx.db.delete(
        "staffLineMenus",
        rows.find((row) => row.key === "th-1010-today")!._id,
      );
    });
    await linkB(f);
    expect(line.users.size).toBe(lost);
    await f.step(30 * 60_000);
    expect(keyOf(line, line.users.get(LINE_B))).toBe("th-1010-today");
  });

  it("nightly reconcile rebuilds what LINE lost and cleans up its own leftovers only", async () => {
    const { f, line } = await menuFixture();
    await linkB(f);
    const lostId = line.users.get(LINE_B)!;
    line.menus.delete(lostId);
    line.users.delete(LINE_B);
    line.aliases.delete("yk-th-1010-stock");
    line.menus.set(`richmenu-${"f".repeat(32)}`, {
      name: `yongkit:${f.connection._id}:th-1010-today`,
      body: {},
    });
    line.menus.set(`richmenu-${"e".repeat(32)}`, {
      name: "yongkit:another-deployment:th-1010-today",
      body: {},
    });
    await f.t.mutation(internal.staffLine.menus.reconcile, {});
    await f.drain();
    const relinked = line.users.get(LINE_B)!;
    expect(relinked).not.toBe(lostId);
    expect(keyOf(line, relinked)).toBe("th-1010-today");
    expect(line.aliases.get("yk-th-1010-today")).toBe(relinked);
    expect(keyOf(line, line.aliases.get("yk-th-1010-stock"))).toBe(
      "th-1010-stock",
    );
    expect(line.menus.has(`richmenu-${"f".repeat(32)}`)).toBe(false);
    expect(line.menus.has(`richmenu-${"e".repeat(32)}`)).toBe(true);
  });

  it("makes no menu write anywhere STAFF_LINE_MENU_WRITES isn't on", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { f, line } = await menuFixture({ writes: false });
    await linkB(f);
    await f.t.withIdentity(MEMBER_B).mutation(api.unlink, {});
    await f.drain();
    await f.t.mutation(internal.staffLine.menus.reconcile, {});
    await f.t.action(internal.staffLine.menus.sync, { orgId: f.world.orgA });
    await f.drain();
    expect(line.writes).toEqual([]);
    expect(line.menus.size).toBe(0);
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining("STAFF_LINE_MENU_WRITES"),
    );
    // The guard leaves the queue for a deployment that may write later.
    expect((await f.bindings())[0]).toMatchObject({ menuPending: true });
    info.mockRestore();
  });
});

describe("Staff LINE replies", () => {
  it("answers a linked person's sticker, photo or location with Text only and the menu", async () => {
    const { f } = await menuFixture({ writes: false });
    await linkB(f);
    const before = f.line.replies.length;
    await f.post([f.text(LINE_B, "สต็อกเหลือเท่าไร")]);
    expect(f.line.replies).toHaveLength(before);
    for (const message of [
      { id: "s", type: "sticker", packageId: "1", stickerId: "1" },
      { id: "i", type: "image" },
      { id: "l", type: "location", latitude: 1, longitude: 2 },
    ])
      await f.post([f.event("message", LINE_B, { message })]);
    const replies = f.line.replies.slice(before);
    expect(replies).toHaveLength(3);
    for (const reply of replies) {
      const text = JSON.stringify(reply);
      expect(text).toContain("ตอนนี้รับเฉพาะข้อความ");
      expect(text).toContain('"data":"menu"');
      expect(reply.messages).toMatchObject([
        { altText: "โยงกิจ: ข้อความใหม่", sender: { name: "โยงกิจ" } },
      ]);
    }
  });

  it("greets by name after linking and says No longer linked once after an unlink", async () => {
    const { f } = await menuFixture({ writes: false });
    await linkB(f);
    const greeting = JSON.stringify(f.line.replies.at(-1));
    expect(greeting).toContain("เชื่อมแล้ว");
    expect(greeting).toContain("Tenant A");
    await f.t.withIdentity(MEMBER_B).mutation(api.unlink, {});
    await f.post([f.text(LINE_B, "hello")]);
    expect(JSON.stringify(f.line.replies.at(-1))).toContain(
      "This LINE isn't linked anymore",
    );
    await f.post([f.text(LINE_B, "hello")]);
    expect(JSON.stringify(f.line.replies.at(-1))).toContain(
      "Link your Yongkit account",
    );
    // A sticker from someone not linked still gets Link your account (2.4).
    await f.post([
      f.event("message", LINE_A, {
        message: { id: "s", type: "sticker", packageId: "1", stickerId: "1" },
      }),
    ]);
    expect(JSON.stringify(f.line.replies.at(-1))).toContain(
      "เชื่อมบัญชีโยงกิจของคุณ",
    );
  });

  it("names the agent with its icon and starts LINE's loading animation", async () => {
    const { line } = await menuFixture({ writes: false });
    const body = JSON.parse(replyBody([{ type: "tryAgain" }], "en", "hr"));
    expect(body.messages[0].sender).toEqual({
      name: "HR · Yongkit",
      iconUrl: `${ORIGIN}/line/sender/hr.png`,
    });
    readFileSync(resolve(process.cwd(), "public/line/sender/hr.png"));
    expect(await startLoading("token", LINE_A, 45)).toBe(true);
    expect(await startLoading("token", "C123", 45)).toBe(false);
    expect(line.loading).toEqual([{ chatId: LINE_A, loadingSeconds: 45 }]);
    expect(menuImagePath("unlinked")).toBe("/line/rich-menu/unlinked.png");
  });
});
