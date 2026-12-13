import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_ROLES } from "../../lib/permissions";
import { CODE } from "../authorization/featureRegistry";
import { chatTopics } from "./locks";
import {
  MENU_SIZE,
  TAB_BUTTONS,
  UNLINKED_KEY,
  allTabMenus,
  menuImagePath,
  parseTabMenuKey,
  tabMenuKey,
} from "./menuLayout";
import {
  ALL_MENU_KEYS,
  ASK_PREFIX,
  LINK_POSTBACK,
  TAB_SWITCH_PREFIX,
  memberMenuKey,
  menuAliasId,
  menuLayoutHash,
  menuTabs,
  richMenuBody,
} from "./menus";

const enabled = { staffLine: true, procurement: true };
const role = (key: string) => DEFAULT_ROLES.find((r) => r.key === key)!;
const tabsOf = (...roles: { permissionCodes: readonly string[] }[]) =>
  menuTabs(chatTopics(roles, enabled));

type Area = {
  bounds: { x: number; y: number; width: number; height: number };
  action: Record<string, string>;
};
const areasOf = (key: string) =>
  (richMenuBody(key) as unknown as { areas: Area[] }).areas;

describe("Staff LINE menu sets by role", () => {
  it("gives each built-in role only the tabs of its chat topics", () => {
    expect(tabsOf(role("WAREHOUSE_MANAGER"))).toEqual(["today", "stock"]);
    expect(tabsOf(role("SUPERVISOR"))).toEqual(["today", "stock"]);
    expect(tabsOf(role("HR_EMPLOYEE"))).toEqual(["myHr"]);
    expect(tabsOf(role("HR_SUPERVISOR"))).toEqual(["waiting", "myHr"]);
    expect(tabsOf(role("HR_ADMIN"))).toEqual(["waiting", "myHr"]);
    expect(tabsOf(role("ORG_ADMIN"))).toEqual([
      "today",
      "waiting",
      "stock",
      "myHr",
    ]);
  });

  it("adds Waiting for me for purchase approvers and requesters", () => {
    expect(
      tabsOf({ permissionCodes: [CODE.purchaseApprovals.approve] }),
    ).toEqual(["waiting"]);
    expect(
      tabsOf({ permissionCodes: [CODE.purchaseRequestsOwn.read] }),
    ).toEqual(["waiting"]);
    expect(
      menuTabs(
        chatTopics([{ permissionCodes: [CODE.purchaseApprovals.approve] }], {
          staffLine: true,
          procurement: false,
        }),
      ),
    ).toEqual([]);
  });

  it("takes the highest across roles and starts on the first tab", () => {
    const topics = chatTopics(
      [role("WAREHOUSE_MANAGER"), role("HR_EMPLOYEE")],
      enabled,
    );
    expect(menuTabs(topics)).toEqual(["today", "stock", "myHr"]);
    expect(memberMenuKey(topics, "th")).toBe("th-1011-today");
    expect(memberMenuKey(topics, "en")).toBe("en-1011-today");
    expect(memberMenuKey([], "th")).toBeNull();
  });
});

describe("Staff LINE rich menus", () => {
  it("covers every tab set and language within LINE's account limits", () => {
    // 32 tab menus per language plus the not-linked default.
    expect(ALL_MENU_KEYS).toHaveLength(65);
    expect(new Set(ALL_MENU_KEYS).size).toBe(65);
    for (const menu of allTabMenus())
      expect(parseTabMenuKey(tabMenuKey(menu))).toEqual(menu);
    for (const key of ALL_MENU_KEYS)
      expect(menuAliasId(key)).toMatch(/^[a-z0-9_-]{1,32}$/);
  });

  it("switches tabs through aliases with no message, inside the image", () => {
    for (const key of ALL_MENU_KEYS) {
      const body = richMenuBody(key)!;
      expect(body.size).toEqual(MENU_SIZE);
      expect(body.chatBarText.length).toBeLessThanOrEqual(14);
      for (const { bounds, action } of areasOf(key)) {
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(MENU_SIZE.width);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(MENU_SIZE.height);
        expect((action.label ?? "").length).toBeLessThanOrEqual(20);
        if (action.type === "richmenuswitch") {
          expect(action.data!.startsWith(TAB_SWITCH_PREFIX)).toBe(true);
          expect(
            ALL_MENU_KEYS.map(menuAliasId).includes(action.richMenuAliasId!),
          ).toBe(true);
        }
      }
    }
    const today = areasOf("th-1011-today");
    expect(today.map((area) => area.action.type)).toEqual([
      "richmenuswitch",
      "richmenuswitch",
      "postback",
      "postback",
    ]);
    expect(today[0]!.action.richMenuAliasId).toBe(menuAliasId("th-1011-stock"));
    expect(today[1]!.action.richMenuAliasId).toBe(menuAliasId("th-1011-myHr"));
    expect(today[2]!.action).toMatchObject({
      data: `${ASK_PREFIX}${TAB_BUTTONS.today[0]!.id}`,
      displayText: "วันนี้มีอะไรต้องดูบ้าง",
    });
    expect(areasOf("en-0010-stock")[0]!.action).toMatchObject({
      inputOption: "openKeyboard",
      fillInText: "Stock: ",
    });
  });

  it("gives people who aren't linked 1 button that asks for a Link card", () => {
    expect(areasOf(UNLINKED_KEY)).toEqual([
      {
        bounds: { x: 0, y: 0, ...MENU_SIZE },
        action: expect.objectContaining({
          type: "postback",
          data: LINK_POSTBACK,
        }),
      },
    ]);
  });

  it("has committed artwork for every menu, a PNG of the menu's size under 1 MB", () => {
    for (const key of ALL_MENU_KEYS) {
      const file = resolve(
        process.cwd(),
        "public",
        menuImagePath(key).slice(1),
      );
      expect(existsSync(file), file).toBe(true);
      const png = readFileSync(file);
      expect(png.length).toBeLessThan(1024 * 1024);
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([
        MENU_SIZE.width,
        MENU_SIZE.height,
      ]);
    }
  });

  it("changes the layout hash only when the menu changes", () => {
    expect(menuLayoutHash("th-1011-today")).toBe(
      menuLayoutHash("th-1011-today"),
    );
    expect(menuLayoutHash("th-1011-today")).not.toBe(
      menuLayoutHash("en-1011-today"),
    );
    expect(richMenuBody("xx-1011-today")).toBeNull();
  });
});
