import { describe, expect, it } from "vitest";

import { DEFAULT_ROLES } from "../../lib/permissions";
import { CODE } from "../authorization/featureRegistry";
import { canUseChat, chatAccess, roleChatLevel } from "./locks";
import { CHAT_TOPIC_KEYS, CHAT_TOPICS, topicEnabled } from "./topics";

const enabled = { staffLine: true, procurement: true };
const warehouse = DEFAULT_ROLES.find(
  (role) => role.key === "WAREHOUSE_MANAGER",
)!;
const admin = DEFAULT_ROLES.find((role) => role.key === "ORG_ADMIN")!;
const supervisor = DEFAULT_ROLES.find((role) => role.key === "HR_SUPERVISOR")!;
const copy = {
  permissionCodes: supervisor.permissionCodes,
  levels: { teamLeave: "ask" },
} as const;

describe("Staff LINE topic locks", () => {
  it("allows a warehouse manager to ask Warehouse about stock over 90 days", () => {
    expect(roleChatLevel(warehouse, "stock")).toBe("ask");
    expect(chatAccess([warehouse], enabled, "stock", "ask", "ask")).toEqual({
      allowed: true,
      level: "ask",
      lock: null,
    });
  });

  it("stops a warehouse manager approving a PR at the web right", () => {
    expect(roleChatLevel(warehouse, "purchaseApprovals")).toBe("off");
    expect(
      chatAccess(
        [warehouse],
        enabled,
        "purchaseApprovals",
        "askAndDo",
        "askAndDo",
      ),
    ).toEqual({
      allowed: false,
      level: "off",
      lock: "webRight",
    });
  });

  it("lets the provisioned organization administrator reach the PR confirmation card", () => {
    const purchasingAdmin = {
      permissionCodes: [
        ...admin.permissionCodes,
        CODE.purchaseApprovals.approve,
      ],
    };
    expect(
      chatAccess(
        [purchasingAdmin],
        enabled,
        "purchaseApprovals",
        "askAndDo",
        "askAndDo",
      ),
    ).toEqual({
      allowed: true,
      level: "askAndDo",
      lock: null,
    });
  });

  it("stops a duplicated HR supervisor lowered to Ask from approving leave", () => {
    expect(
      chatAccess([copy], enabled, "teamLeave", "askAndDo", "askAndDo"),
    ).toEqual({
      allowed: false,
      level: "ask",
      lock: "chatLevel",
    });
  });

  it("takes the best complete role, never combining one role's right with another's level", () => {
    const stale = {
      permissionCodes: [],
      levels: { teamLeave: "askAndDo" },
    } as const;
    for (const roles of [
      [copy, stale],
      [stale, copy],
    ]) {
      expect(
        chatAccess(roles, enabled, "teamLeave", "askAndDo", "askAndDo").lock,
      ).toBe("chatLevel");
      expect(
        chatAccess(
          [...roles, supervisor],
          enabled,
          "teamLeave",
          "askAndDo",
          "askAndDo",
        ).allowed,
      ).toBe(true);
      expect(
        chatAccess(
          [...roles, supervisor],
          enabled,
          "teamLeave",
          "askAndDo",
          "ask",
        ),
      ).toEqual({
        allowed: false,
        level: "ask",
        lock: "agent",
      });
    }
  });

  it("requires one non-Off topic on any role and the organization entitlement", () => {
    const off = {
      ...warehouse,
      levels: { stock: "off", today: "off" },
    } as const;
    expect(canUseChat([], enabled)).toBe(false);
    expect(canUseChat([off], enabled)).toBe(false);
    expect(canUseChat([off, copy], enabled)).toBe(true);
    const disabled = { ...enabled, staffLine: false };
    expect(canUseChat([warehouse], disabled)).toBe(false);
    expect(chatAccess([warehouse], disabled, "stock", "ask", "ask").lock).toBe(
      "webRight",
    );
  });

  it("offers exactly seven topics and caps the four read-only topics at Ask", () => {
    const all = {
      permissionCodes: Object.values(CHAT_TOPICS).map(({ ask }) => ask),
    };
    expect(
      CHAT_TOPIC_KEYS.map((topic) => [
        topic,
        CHAT_TOPICS[topic].row,
        roleChatLevel(all, topic),
      ]),
    ).toEqual([
      ["today", "inventoryDashboard", "ask"],
      ["stock", "buildings", "ask"],
      ["myPurchaseRequests", "purchaseRequestsOwn", "ask"],
      ["purchaseApprovals", "purchaseApprovals", "askAndDo"],
      ["arrivingGoods", "purchaseReceiving", "ask"],
      ["myHr", "hrSelfService", "askAndDo"],
      ["teamLeave", "hrTeamReview", "askAndDo"],
    ]);
    expect(
      chatAccess([all], enabled, "arrivingGoods", "askAndDo", "askAndDo").lock,
    ).toBe("webRight");
  });

  it("does not expose Purchasing topics from retained grants while procurement is off", () => {
    const disabled = { ...enabled, procurement: false };
    expect(
      CHAT_TOPIC_KEYS.filter((topic) => topicEnabled(topic, disabled)),
    ).toEqual(["today", "stock", "myHr", "teamLeave"]);
    const buyer = { permissionCodes: [CODE.purchaseApprovals.approve] };
    expect(canUseChat([buyer], disabled)).toBe(false);
    expect(
      chatAccess([buyer], disabled, "purchaseApprovals", "ask", "askAndDo")
        .lock,
    ).toBe("webRight");
  });
});
