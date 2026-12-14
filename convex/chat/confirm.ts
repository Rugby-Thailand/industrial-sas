import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalMutation, type MutationCtx } from "../_generated/server";
import type { askAccess, doAccess } from "../authorization";
import { tenantWriter, type Tdb } from "../lib/staffLineBindings";
import {
  CANCEL_PREFIX,
  CHAT_ACTIONS,
  CONFIRM_PREFIX,
  CONFIRM_TTL_MS,
  REASON_PREFIX,
  parseAct,
  reasonOf,
  type ChatAction,
} from "../model/chat/actions";
import {
  intentAction,
  type Intent,
  type IntentAction,
} from "../model/chat/intent";
import type { ChatLock, MessageInput } from "../model/chat/messages";
import { refusalWords } from "../model/chat/refusals";
import type { ChatTopic } from "../model/chat/topics";
import { domainOf, load, perform, type Loaded } from "./tools/actions";
import { answer } from "./tools/answer";
import { Denied } from "./tools/shared";

/**
 * Confirm cards (4.1–4.6). A card is a `chatConfirmTokens` row for one LINE
 * binding: Confirm or Cancel deletes it, so it works once; it expires after
 * 10 minutes. Its token is never stored: see `revealCards` and `sealTap`. The Confirm tap checks the chat action level and the record
 * again, then calls the web's mutation with the version the card showed.
 */

type Token = Doc<"chatConfirmTokens">;
type Binding = Doc<"staffLineBindings">;
type Agent = "purchasing" | "hr" | "yongkit";
export interface ActReply {
  readonly agent: Agent;
  readonly messages: MessageInput[];
}

const hash = async (value: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

/** 128 bits, base64url: 22 characters. */
const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

/**
 * A card's buttons carry a token only LINE and the person ever hold. The
 * database keeps its hash on the card row; the work row's prepared reply
 * keeps a random seed in its place, and `revealCards` derives the token from
 * the seed with LINE_SECRETS_KEY just before each send attempt.
 */
const SEED = "~";
async function cardToken(seed: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(process.env.LINE_SECRETS_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode("staff-line:card:" + seed),
  );
  return base64url(new Uint8Array(signed, 0, 16));
}

const SEEDED = new RegExp(
  `(${CONFIRM_PREFIX}|${CANCEL_PREFIX})${SEED}([A-Za-z0-9_-]{22})`,
  "g",
);

/** A prepared reply body with each card's seed replaced by its token. */
export async function revealCards(body: string) {
  const tokens = new Map<string, string>();
  for (const [, , seed] of body.matchAll(SEEDED))
    tokens.set(seed!, await cardToken(seed!));
  return body.replace(
    SEEDED,
    (_match, prefix: string, seed: string) => prefix + tokens.get(seed),
  );
}

/**
 * Confirm and Cancel taps are stored with the token's hash, never the token.
 * Anything else that isn't a valid tap is stored inert, so a hash can only
 * come from here.
 */
export async function sealTap(data: string) {
  const parsed = parseAct(data);
  if (!parsed) return "invalid";
  if (parsed.kind === "do") return data;
  return (
    (parsed.kind === "confirm" ? CONFIRM_PREFIX : CANCEL_PREFIX) +
    "#" +
    (await hash(parsed.token))
  );
}
const SEALED = new RegExp(
  `^(${CONFIRM_PREFIX}|${CANCEL_PREFIX})#([0-9a-f]{64})$`,
);

const live = (row: Token, binding: Binding, now: number) =>
  row.expiresAt > now &&
  row.bindingId === binding._id &&
  row.bindingGeneration === binding.generation;

async function insert(
  ctx: MutationCtx,
  tdb: Tdb,
  binding: Binding,
  fields: Pick<Token, "action" | "target"> & {
    [Key in "cardHash" | "recordId" | "revision" | "version" | "reason"]?:
      Token[Key] | undefined;
  },
) {
  const expiresAt = Date.now() + CONFIRM_TTL_MS;
  const tokenId = await tdb.insert("chatConfirmTokens", {
    ...Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    ),
    bindingId: binding._id,
    bindingGeneration: binding.generation,
    expiresAt,
  } as Omit<Token, "_id" | "_creationTime" | "orgId">);
  await ctx.scheduler.runAt(expiresAt, internal.chat.confirm.expire, {
    orgId: binding.orgId,
    tokenId,
  });
}

/** Return or Reject was tapped: the next "Reason: …" message is for it. */
export async function awaitReason(
  ctx: MutationCtx,
  tdb: Tdb,
  binding: Binding,
  card: { action: ChatAction; target: string },
  now: number,
) {
  const previous = await pendingReason(tdb, binding, now);
  if (previous) await tdb.delete("chatConfirmTokens", previous._id);
  await insert(ctx, tdb, binding, { action: card.action, target: card.target });
}

export async function pendingReason(tdb: Tdb, binding: Binding, now: number) {
  const rows = await tdb
    .byIndex<Token>("chatConfirmTokens", "by_orgId_bindingId_cardHash", [
      { field: "bindingId", value: binding._id },
      { field: "cardHash", value: undefined, missing: true },
    ])
    .take(10, "desc");
  return rows.find((row) => live(row, binding, now)) ?? null;
}

/** Deletes a card at its expiry, used or not. */
export const expire = internalMutation({
  args: { orgId: v.string(), tokenId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const orgId = ctx.db.normalizeId("organizations", args.orgId);
    const tokenId = ctx.db.normalizeId("chatConfirmTokens", args.tokenId);
    if (orgId === null || tokenId === null) return null;
    const tdb = tenantWriter(ctx.db, orgId);
    const row = await tdb
      .get<Token>("chatConfirmTokens", tokenId)
      .catch(() => null);
    if (row) await tdb.delete("chatConfirmTokens", tokenId);
    return null;
  },
});

const TOPIC_LABELS: Record<ChatTopic, Record<"en" | "th", string>> = {
  today: { en: "Today", th: "วันนี้" },
  stock: { en: "Stock", th: "สต็อก" },
  myPurchaseRequests: { en: "My purchase requests", th: "คำขอซื้อของฉัน" },
  purchaseApprovals: { en: "Purchase approvals", th: "อนุมัติคำขอซื้อ" },
  arrivingGoods: { en: "Receiving", th: "รับสินค้า" },
  myHr: { en: "HR self-service", th: "บริการตนเอง HR" },
  teamLeave: { en: "HR team review", th: "ตรวจทานทีม HR" },
};

export interface ActScope {
  readonly ctx: MutationCtx;
  readonly tdb: Tdb;
  readonly binding: Binding;
  readonly origin: string;
  readonly language: "en" | "th";
  /** The person's display name, for "History: … via LINE". */
  readonly actor: string;
  readonly member: { clerkUserId: string; clerkOrgId: string };
  /** Postback data; absent for a typed reason. */
  readonly data?: string | undefined;
  /**
   * A typed action standing for a tap (4.11): Return and Reject start
   * waiting for the reason here. A tapped button started it at the webhook,
   * in arrival order, so the latest tap wins.
   */
  readonly typed?: boolean;
  readonly question?: string | undefined;
  readonly access: Awaited<ReturnType<typeof doAccess>>;
}

/** One action button, Confirm, Cancel or typed reason; the reply to send. */
export async function act(scope: ActScope): Promise<ActReply> {
  const { ctx, tdb, binding, language, origin } = scope;
  const t = (en: string, th: string) => (language === "th" ? th : en);
  const now = Date.now();
  const expired: ActReply = {
    agent: "yongkit",
    messages: [{ type: "cardExpired" }],
  };

  let action: ChatAction, target: string, reason: string | undefined;
  let token: Token | null = null;
  const sealed = SEALED.exec(scope.data ?? "");
  const parsed = sealed
    ? ({
        kind: sealed[1] === CONFIRM_PREFIX ? "confirm" : "cancel",
        cardHash: sealed[2]!,
      } as const)
    : scope.data
      ? parseAct(scope.data)
      : null;
  if (parsed?.kind === "do") ({ action, target } = parsed);
  else if (parsed) {
    const row = await tdb
      .byIndex<Token>("chatConfirmTokens", "by_orgId_cardHash", [
        {
          field: "cardHash",
          value:
            "cardHash" in parsed ? parsed.cardHash : await hash(parsed.token),
        },
      ])
      .unique();
    // A late, used, cancelled or forwarded card: nothing changes (4.2).
    if (!row || !live(row, binding, now)) return expired;
    await tdb.delete("chatConfirmTokens", row._id);
    if (parsed.kind === "cancel")
      return {
        agent: CHAT_ACTIONS[row.action].agent,
        messages: [{ type: "cancelled" }],
      };
    token = row;
    ({ action, target, reason } = row);
  } else if (!scope.data) {
    const pending = await pendingReason(tdb, binding, now);
    if (!pending) return expired;
    reason = reasonOf(scope.question ?? "") ?? "";
    if (!reason)
      return {
        agent: CHAT_ACTIONS[pending.action].agent,
        messages: [
          {
            type: "clarify",
            question: t(
              `A reason is required. Type it after "${REASON_PREFIX.en.trim()}"`,
              `ต้องระบุเหตุผล พิมพ์ต่อจาก "${REASON_PREFIX.th.trim()}"`,
            ),
          },
        ],
      };
    await tdb.delete("chatConfirmTokens", pending._id);
    ({ action, target } = pending);
  } else return expired;

  const spec = CHAT_ACTIONS[action];
  const agent = spec.agent;
  const noAccess = (lock: ChatLock): ActReply => ({
    agent,
    messages: [
      {
        type: "noAccess",
        lock,
        topic: TOPIC_LABELS[spec.topic][language],
        agent: agent === "hr" ? "HR" : t("Purchasing", "จัดซื้อ"),
      },
    ],
  });
  // Rights are checked when the card is made and again at the tap (4.4).
  const gate = scope.access(spec.topic);
  if (!gate.allowed) return noAccess(gate.lock);

  const url = (path: string) => origin + "/" + language + path;
  const verb = spec.verb[language];
  const lowerVerb = language === "en" ? verb.toLowerCase() : verb;
  const notSaved = (code: string, subject: string, path: string): ActReply => ({
    agent,
    messages: [
      {
        type: "notSaved",
        action: subject ? lowerVerb + " " + subject : lowerVerb,
        reason: refusalWords(domainOf(action), code, language),
        url: url(path),
      },
    ],
  });
  const reasonLine = reason ? [REASON_PREFIX[language] + reason] : [];
  const issue = async (record: Extract<Loaded, { ok: true }>) => {
    const seed = base64url(crypto.getRandomValues(new Uint8Array(16)));
    await insert(ctx, tdb, binding, {
      cardHash: await hash(await cardToken(seed)),
      action,
      target,
      recordId: record.recordId,
      revision: record.revision,
      version: record.version,
      reason,
    });
    return {
      confirmData: CONFIRM_PREFIX + SEED + seed,
      cancelData: CANCEL_PREFIX + SEED + seed,
    };
  };

  const input = { ctx, member: scope.member, t };
  try {
    const record = await load(input, action, target);
    if (!record.ok) return notSaved(record.code, "", "/");
    if (!token) {
      if (record.blocked)
        return notSaved(record.blocked, record.subject, record.path);
      // Return and Reject ask for the reason; it gets the card (4.10).
      if (spec.reason && !reason) {
        if (scope.typed)
          await awaitReason(ctx, tdb, binding, { action, target }, now);
        return {
          agent,
          messages: [
            {
              type: "typeReason",
              action:
                (language === "en" ? lowerVerb + "ing" : verb) +
                " " +
                record.subject,
            },
          ],
        };
      }
      return {
        agent,
        messages: [
          {
            type: "confirm",
            action: verb + " " + record.subject,
            lines: [...record.lines, ...reasonLine],
            ...(await issue(record)),
          },
        ],
      };
    }
    if (
      record.recordId !== token.recordId ||
      record.version !== token.version ||
      record.revision !== token.revision
    ) {
      // Never save a stale decision; offer a fresh card when still possible (4.5).
      const summary = record.blocked
        ? record.subject +
          ": " +
          refusalWords(domainOf(action), record.blocked, language)
        : [record.subject, ...record.lines].join(" · ");
      return {
        agent,
        messages: [
          {
            type: "changedSince",
            summary,
            ...(record.blocked ? {} : { confirm: await issue(record) }),
          },
        ],
      };
    }
    const refusal = await perform(input, action, {
      requestId: "line_" + token._id,
      recordId: token.recordId!,
      ...(token.revision === undefined ? {} : { revision: token.revision }),
      version: token.version!,
      ...(reason ? { reason } : {}),
    });
    if (refusal) return notSaved(refusal, record.subject, record.path);
    return {
      agent,
      messages: [
        {
          type: "done",
          headline: spec.done[language],
          summary: record.subject,
          actor: scope.actor,
          url: url(record.path),
        },
      ],
    };
  } catch (error) {
    if (error instanceof Denied) return noAccess("webRight");
    throw error;
  }
}

/** The buttons a typed action may stand for. */
const TYPED: Record<IntentAction, readonly ChatAction[]> = {
  approve: ["pr.approve", "leave.approve", "correction.certify"],
  return: ["pr.return", "leave.return", "correction.return"],
  reject: ["pr.reject"],
};

/**
 * A typed approve, return or reject (4.11). The read path answers the
 * question; when exactly one record offers that button, the reply is the
 * tap's: a confirm card, or the reason prompt. Otherwise null, and the
 * answer lists the records with their buttons.
 */
export async function typedAct(
  scope: Omit<ActScope, "data" | "question"> & {
    readonly intent: Intent;
    readonly timezone: string;
    readonly askAccess: Awaited<ReturnType<typeof askAccess>>;
  },
): Promise<ActReply | null> {
  const verb = intentAction(scope.intent);
  if (!verb) return null;
  const listed = await answer({
    ctx: scope.ctx,
    member: scope.member,
    language: scope.language,
    origin: scope.origin,
    timezone: scope.timezone,
    intent: scope.intent,
    access: scope.askAccess,
    // Every button the record allows; act() checks the chat level (4.4).
    canDo: () => ({ allowed: true }),
  });
  const buttons = listed.messages.flatMap((message) =>
    message.type === "answer" ? (message.actions ?? []) : [],
  );
  const matches = buttons.filter((button) => {
    const parsed = parseAct(button.data);
    return parsed?.kind === "do" && TYPED[verb].includes(parsed.action);
  });
  return matches.length === 1
    ? act({ ...scope, data: matches[0]!.data, typed: true })
    : null;
}
