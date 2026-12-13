import { CODE, type FeatureKey } from "../authorization/featureRegistry";
import { PROCUREMENT_ENTITLEMENT } from "../authorization/navigationPermissions";

interface Topic {
  readonly row: FeatureKey;
  readonly ask: string;
  readonly askAndDo: string | null;
  readonly entitlement?: typeof PROCUREMENT_ENTITLEMENT;
}

export const CHAT_TOPICS = {
  today: {
    row: "inventoryDashboard",
    ask: CODE.inventoryDashboard.read,
    askAndDo: null,
  },
  stock: { row: "buildings", ask: CODE.buildings.read, askAndDo: null },
  myPurchaseRequests: {
    row: "purchaseRequestsOwn",
    ask: CODE.purchaseRequestsOwn.read,
    askAndDo: null,
    entitlement: PROCUREMENT_ENTITLEMENT,
  },
  purchaseApprovals: {
    row: "purchaseApprovals",
    ask: CODE.purchaseApprovals.approve,
    askAndDo: CODE.purchaseApprovals.approve,
    entitlement: PROCUREMENT_ENTITLEMENT,
  },
  arrivingGoods: {
    row: "purchaseReceiving",
    ask: CODE.purchaseReceiving.recordReceipt,
    askAndDo: null,
    entitlement: PROCUREMENT_ENTITLEMENT,
  },
  // Never include payslip functions in a topic. hr/payslips.ts requires
  // ctx.identity.sid from the web session, which a LINE request lacks.
  myHr: {
    row: "hrSelfService",
    ask: CODE.hrSelfService.read,
    askAndDo: CODE.hrSelfService.read,
  },
  teamLeave: {
    row: "hrTeamReview",
    ask: CODE.hrTeamReview.reviewTeam,
    askAndDo: CODE.hrTeamReview.reviewTeam,
  },
} as const satisfies Record<string, Topic>;

export type ChatTopic = keyof typeof CHAT_TOPICS;
export const CHAT_TOPIC_KEYS = Object.keys(CHAT_TOPICS) as ChatTopic[];
export const CHAT_LEVELS = ["off", "ask", "askAndDo"] as const;
export type ChatLevel = (typeof CHAT_LEVELS)[number];

export interface ChatEntitlements {
  readonly staffLine: boolean;
  readonly procurement: boolean;
}

export function topicEnabled(key: ChatTopic, enabled: ChatEntitlements) {
  const topic: Topic = CHAT_TOPICS[key];
  return (
    enabled.staffLine && (!topic.entitlement || enabled[topic.entitlement])
  );
}

export function webLevel(key: ChatTopic, codes: readonly string[]): ChatLevel {
  const { ask, askAndDo } = CHAT_TOPICS[key];
  if (askAndDo && codes.includes(askAndDo)) return "askAndDo";
  return codes.includes(ask) ? "ask" : "off";
}
