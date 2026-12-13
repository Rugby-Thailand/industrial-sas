import type { FxQuote } from "../aiUsage/fxQuote";
import type { ChatLevel, ChatTopic } from "./topics";

/**
 * Staff LINE agents (5.3–5.14): who answers an open question, over which
 * topics, up to which level, and their starting budgets. Pure.
 */
export const AGENT_PROVIDERS = ["openrouter", "openai"] as const;
export type AgentProvider = (typeof AGENT_PROVIDERS)[number];

interface AgentSpec {
  readonly topics: readonly ChatTopic[];
  /** The agent's top level: it never reads or prepares above it (5.4). */
  readonly level: Exclude<ChatLevel, "off">;
  /** Only members whose role has Access administration (5.6). */
  readonly adminOnly: boolean;
  readonly budgetThb: number;
  readonly name: Readonly<Record<"en" | "th", string>>;
}

export const CHAT_AGENTS = {
  ownerBrief: {
    topics: ["today", "purchaseApprovals", "teamLeave"],
    level: "ask",
    adminOnly: true,
    budgetThb: 1500,
    name: { en: "Owner brief", th: "ภาพรวมเจ้าของ" },
  },
  warehouse: {
    topics: ["today", "stock", "arrivingGoods"],
    level: "ask",
    adminOnly: false,
    budgetThb: 800,
    name: { en: "Warehouse", th: "คลังสินค้า" },
  },
  purchasing: {
    topics: ["myPurchaseRequests", "purchaseApprovals"],
    level: "askAndDo",
    adminOnly: false,
    budgetThb: 800,
    name: { en: "Purchasing", th: "จัดซื้อ" },
  },
  hr: {
    topics: ["myHr", "teamLeave"],
    level: "askAndDo",
    adminOnly: false,
    budgetThb: 800,
    name: { en: "HR", th: "HR" },
  },
} as const satisfies Record<string, AgentSpec>;

export type ChatAgentKey = keyof typeof CHAT_AGENTS;
export const CHAT_AGENT_KEYS = Object.keys(CHAT_AGENTS) as ChatAgentKey[];
export const isChatAgentKey = (value: unknown): value is ChatAgentKey =>
  typeof value === "string" && Object.hasOwn(CHAT_AGENTS, value);

export const DEFAULT_AGENT_MODEL: Readonly<Record<AgentProvider, string>> = {
  openrouter: "openai/gpt-6-luna",
  openai: "gpt-6-luna",
};

export const AGENT_LIMITS = Object.freeze({
  /** Model requests in one run: tool rounds plus the answer. */
  maxSteps: 4,
  /** One run never outlasts this, then the person gets Try again. */
  runMs: 45_000,
  budgetMaxThb: 1_000_000,
  modelMax: 120,
  /** Context: the person's messages of the last 30 minutes (5.9). */
  contextMs: 30 * 60_000,
  /** Context characters sent with each request, newest messages first. */
  contextChars: 8_000,
});

/** Model ids as providers spell them; checked before saving or sending. */
export const isModelId = (value: string) =>
  /^[A-Za-z0-9][\w./:-]{0,119}$/.test(value);

export const validBudget = (thb: number) =>
  Number.isSafeInteger(thb) && thb >= 0 && thb <= AGENT_LIMITS.budgetMaxThb;

/** Spend is kept per Bangkok calendar month, `YYYY-MM`. */
const BANGKOK_MS = 7 * 3_600_000;
export function spendMonth(now: number): string {
  return new Date(now + BANGKOK_MS).toISOString().slice(0, 7);
}

/** The first day of the next Bangkok month, `YYYY-MM-DD` (5.12). */
export function resetDate(now: number): string {
  const date = new Date(now + BANGKOK_MS);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
}

/** THB satang for a nano-USD cost at a USD/THB rate, rounded up. */
export function satangOf(costUsdNano: number, usdThbRate: number): number {
  if (!(costUsdNano > 0) || !(usdThbRate > 0)) return 0;
  return Math.ceil((costUsdNano * usdThbRate) / 10_000_000);
}

/** A stored daily rate older than this no longer prices spend. */
export const RATE_MAX_AGE_MS = 7 * 86_400_000;

export interface SpendRate {
  /** THB per 1 USD. */
  readonly rate: number;
  /** The daily rate's publisher date; null when the fallback rate applies. */
  readonly date: string | null;
}

/**
 * The USD/THB rate spend is priced at: the stored daily rate, or `fallback`
 * when none was ever fetched or it was fetched more than 7 days ago.
 */
export function spendRate(
  stored: FxQuote | null,
  now: number,
  fallback: number,
): SpendRate {
  return stored && now - stored.fetchedAt <= RATE_MAX_AGE_MS
    ? { rate: stored.rate, date: stored.date }
    : { rate: fallback, date: null };
}

export type BudgetState = "ok" | "warning" | "reached";
/** 80% raises the admin notice; 100% stops the agent (5.12, 5.13). */
export function budgetState(
  spentSatang: number,
  budgetThb: number,
): BudgetState {
  const budget = budgetThb * 100;
  if (spentSatang >= budget) return "reached";
  return spentSatang * 100 >= budget * 80 ? "warning" : "ok";
}
