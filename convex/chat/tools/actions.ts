import { runAsMember } from "../../lib/tenantRunner";
import { hrReads, hrWrites } from "../../hr";
import { purchaseReads, purchaseWrites } from "../../procurement";
import type { ChatAction } from "../../model/chat/actions";
import type { RefusalDomain } from "../../model/chat/refusals";
import { timezoneOffsetMinutes } from "../../model/hr/calendar";
import { unwrap, type Input } from "./shared";

/**
 * Chat actions read and write through the web's own tenant functions, as
 * the linked member, so every permission, web rule and audit row applies.
 * A refusal is a value: those functions validate before their first write.
 */
type Scope = Pick<Input, "ctx" | "member" | "t">;

/** The record a confirm card names, as the web shows it now. */
export type Loaded =
  | { readonly ok: false; readonly code: string }
  | {
      readonly ok: true;
      readonly recordId: string;
      readonly revision?: number;
      readonly version: number;
      /** Names the record on the card: a PR number, a person or a title. */
      readonly subject: string;
      readonly lines: readonly string[];
      /** The web's refusal code when the action can't be taken now. */
      readonly blocked?: string;
      readonly path: string;
    };

export const domainOf = (action: ChatAction): RefusalDomain =>
  action.startsWith("pr.") ? "purchasing" : "hr";

const money = (minor: number, currency: string) =>
  `${currency} ${(minor / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

function clock(at: number | undefined, timezone: string) {
  if (at === undefined) return "—";
  const offset = timezoneOffsetMinutes(timezone);
  return new Date(at + (offset.ok ? offset.value : 0) * 60_000)
    .toISOString()
    .slice(11, 16);
}

export async function load(
  scope: Scope,
  action: ChatAction,
  target: string,
): Promise<Loaded> {
  const { ctx, member, t } = scope;
  if (action.startsWith("pr.")) {
    const found = unwrap(
      await runAsMember(
        ctx,
        purchaseReads.getAssigned,
        { purchaseRequestId: target },
        member,
      ),
    );
    if (!found) return { ok: false, code: "NOT_FOUND" };
    const { request } = found;
    return {
      ok: true,
      recordId: request.purchaseRequestId,
      revision: request.revision,
      version: request.version,
      subject: request.number,
      lines: [
        request.title,
        money(request.totalMinor, request.currency),
        t("Requested by ", "ผู้ขอ ") + request.requester.name,
      ],
      ...(found.canDecide ? {} : { blocked: found.blockedBy ?? "NOT_PENDING" }),
      path: "/purchasing/requests/" + request.purchaseRequestId,
    };
  }
  if (action.startsWith("leave.")) {
    const found = unwrap(
      await runAsMember(
        ctx,
        hrReads.leaveDetail,
        { leaveRequestId: target },
        member,
      ),
    );
    if (!found.ok) return { ok: false, code: found.code };
    const { request, employeeName, conflict } = found;
    const blocked =
      request.status !== "PENDING"
        ? "LEAVE_STALE"
        : action === "leave.approve"
          ? (conflict ?? undefined)
          : undefined;
    return {
      ok: true,
      recordId: request._id,
      version: request.version,
      subject: t("leave for ", "การลาของ ") + employeeName,
      lines: [
        request.from + " – " + request.to,
        request.days + t(" days", " วัน"),
      ],
      ...(blocked ? { blocked } : {}),
      path: "/hr/leave/review/" + request._id,
    };
  }
  if (action.startsWith("correction.")) {
    const [employeeId = "", businessDate = ""] = target.split("~");
    const found = unwrap(
      await runAsMember(
        ctx,
        hrReads.dayDetail,
        { employeeId, businessDate },
        member,
      ),
    );
    if (!found.ok) return { ok: false, code: found.code };
    const pending = found.detail.pendingCorrectionId as string | undefined;
    const correction = (
      found.detail.corrections as {
        id: string;
        version: number;
        proposedStartAt?: number;
        proposedEndAt?: number;
      }[]
    ).find((c) => c.id === pending);
    const base = {
      ok: true as const,
      subject:
        t("time correction for ", "การแก้ไขเวลาของ ") +
        found.employee.displayName,
      path: "/hr/review?employee=" + employeeId + "&date=" + businessDate,
    };
    if (!correction)
      return {
        ...base,
        recordId: "",
        version: -1,
        lines: [businessDate],
        blocked: "DECISION_STALE",
      };
    return {
      ...base,
      recordId: correction.id,
      version: correction.version,
      lines: [
        businessDate,
        t("Proposed ", "เวลาที่ขอ ") +
          clock(correction.proposedStartAt, found.timezone) +
          " – " +
          clock(correction.proposedEndAt, found.timezone),
      ],
    };
  }
  const found = unwrap(
    await runAsMember(ctx, hrReads.announcements, { limit: 30 }, member),
  );
  if (!found.ok) return { ok: false, code: found.code };
  const item = (
    found.items as {
      announcement: {
        _id: string;
        title: string;
        status: string;
        acknowledgmentRequired: boolean;
      };
      receipt: { contentVersion: number };
    }[]
  ).find((i) => i.announcement._id === target);
  if (!item) return { ok: false, code: "NOT_FOUND" };
  const { announcement, receipt } = item;
  return {
    ok: true,
    recordId: announcement._id,
    version: receipt.contentVersion,
    subject: announcement.title,
    lines: [],
    ...(announcement.acknowledgmentRequired &&
    announcement.status === "PUBLISHED"
      ? {}
      : { blocked: "ANNOUNCEMENT_ACKNOWLEDGMENT_UNAVAILABLE" }),
    path: "/hr/announcements/" + announcement._id,
  };
}

const PR_OUTCOME = {
  "pr.approve": "APPROVED",
  "pr.return": "RETURNED",
  "pr.reject": "REJECTED",
} as const;

/**
 * Calls the web's mutation with the stored revision and version: a refusal
 * code, or null when saved. Throws `Denied` when the web right is gone.
 */
export async function perform(
  scope: Scope,
  action: ChatAction,
  card: {
    readonly requestId: string;
    readonly recordId: string;
    readonly revision?: number;
    readonly version: number;
    readonly reason?: string;
  },
): Promise<string | null> {
  const { ctx, member } = scope;
  const { requestId, recordId, version, reason } = card;
  const withReason = reason ? { reason } : {};
  if (
    action === "pr.approve" ||
    action === "pr.return" ||
    action === "pr.reject"
  ) {
    const result = unwrap(
      await runAsMember(
        ctx,
        purchaseWrites.decide,
        {
          requestId,
          purchaseRequestId: recordId,
          expectedRevision: card.revision ?? -1,
          expectedVersion: version,
          outcome: PR_OUTCOME[action],
          ...withReason,
        },
        member,
      ),
    );
    return result.ok ? null : result.code;
  }
  const result: { written: boolean; error?: { code: string } } = unwrap(
    action === "leave.approve" || action === "leave.return"
      ? await runAsMember(
          ctx,
          hrWrites.decideLeave,
          {
            requestId,
            leaveRequestId: recordId,
            expectedVersion: version,
            decision: action === "leave.approve" ? "APPROVE" : "RETURN",
            ...withReason,
          },
          member,
        )
      : action === "correction.certify" || action === "correction.return"
        ? await runAsMember(
            ctx,
            hrWrites.decideCorrection,
            {
              requestId,
              correctionId: ctx.db.normalizeId(
                "hrCorrectionRequests",
                recordId,
              )!,
              expectedVersion: version,
              decision: action === "correction.certify" ? "CERTIFY" : "RETURN",
              ...withReason,
            },
            member,
          )
        : await runAsMember(
            ctx,
            hrWrites.recordReceipt,
            {
              requestId,
              announcementId: recordId,
              contentVersion: version,
              action: "ACKNOWLEDGE",
            },
            member,
          ),
  );
  return result.written ? null : (result.error?.code ?? "NOT_SAVED");
}
