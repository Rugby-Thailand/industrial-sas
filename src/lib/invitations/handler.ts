import type { FunctionArgs, FunctionReturnType } from "convex/server";

import type { invitationRefs } from "@/lib/convex/invitationApi";

import {
  parseInvitationRequest,
  type InvitationAnswer,
  type InvitationRequest,
} from "./contract";

type Outcome = FunctionArgs<typeof invitationRefs.settle>["outcome"];
type Problem = Extract<Outcome, { kind: "FAILED" }>["problem"];
/** What a tenant function answers. */
type Answer = FunctionReturnType<typeof invitationRefs.begin>;

export interface SentInvitation {
  readonly id: string;
  readonly expiresAt: number;
}

/** The parts of Clerk's Backend API used here. Each throws Clerk's own error. */
export interface ClerkInvitations {
  readonly create: (input: {
    readonly organizationId: string;
    readonly email: string;
    /** Our row: all that travels with the invitation. */
    readonly invitation: string;
    readonly redirectUrl: string;
  }) => Promise<SentInvitation>;
  /** The pending or accepted one that carries our row, if any. */
  readonly find: (
    organizationId: string,
    invitation: string,
  ) => Promise<SentInvitation | undefined>;
  readonly status: (
    organizationId: string,
    id: string,
  ) => Promise<string | undefined>;
  readonly revoke: (organizationId: string, id: string) => Promise<void>;
}

export interface InvitationConvex {
  readonly begin: (
    args: FunctionArgs<typeof invitationRefs.begin>,
  ) => Promise<Answer>;
  readonly open: (
    args: FunctionArgs<typeof invitationRefs.open>,
  ) => Promise<FunctionReturnType<typeof invitationRefs.open>>;
  readonly settle: (
    args: FunctionArgs<typeof invitationRefs.settle>,
  ) => Promise<FunctionReturnType<typeof invitationRefs.settle>>;
}

export interface InvitationDependencies {
  readonly authenticate: () => Promise<string | null>;
  readonly convex: (token: string) => InvitationConvex;
  readonly clerk: ClerkInvitations;
  /** Where the link in the email opens the app. */
  readonly signInUrl: (request: Request, locale: string) => string;
}

const DENIED = { ok: false, code: "DENIED" } as const;
/** Clerk or Convex did not say whether it happened. */
const UNSURE = { ok: false, code: "INVITE_UNSURE" } as const;

/** Clerk's definite refusal in our words; undefined when it may have worked. */
export function clerkProblem(error: unknown): Problem | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { status, errors } = error as {
    status?: unknown;
    errors?: readonly { code?: unknown }[];
  };
  if (typeof status !== "number" || status < 400 || status >= 500)
    return undefined;
  if (status === 408) return undefined;
  if (status === 429) return "INVITE_TOO_MANY";
  switch (Array.isArray(errors) ? errors[0]?.code : undefined) {
    case "already_a_member_in_organization":
      return "INVITE_ALREADY_MEMBER";
    case "organization_membership_quota_exceeded":
      return "INVITE_LIMIT";
    case "duplicate_record":
      return "INVITE_EMAIL_USED";
    case "form_param_format_invalid":
      return "INVITE_EMAIL_INVALID";
    default:
      return "INVITE_REFUSED";
  }
}

const gone = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  (error as { status?: unknown }).status === 404;

/** The refusal in a tenant answer, or undefined when it was saved. */
function refusal(outcome: Answer): InvitationAnswer | undefined {
  if (!outcome.ok) return DENIED;
  if (outcome.value.written === true) return undefined;
  const { code, field } = outcome.value.error as {
    code: string;
    field?: string;
  };
  return { ok: false, code, ...(field === undefined ? {} : { field }) };
}

/**
 * Invites through Clerk for whoever is signed in. Convex decides who may
 * invite whom and keeps the row; this only carries its decision to Clerk and
 * the result back. Answers are fixed codes, never Clerk's own text.
 */
export function createInvitationHandler(dependencies: InvitationDependencies) {
  const { clerk } = dependencies;

  async function takeBack(
    convex: InvitationConvex,
    invitationId: string,
    requestId: string,
  ): Promise<InvitationAnswer> {
    const outcome = await convex.open({ invitationId });
    if (!outcome.ok) return DENIED;
    const row = outcome.value as
      | { ok: false; code: string }
      | {
          ok: true;
          status: string;
          clerkInvitationId?: string;
          clerkOrganizationId: string;
        };
    if (!row.ok) return { ok: false, code: row.code };
    if (row.status === "JOINED" || row.status === "UNLINKED")
      return { ok: false, code: "INVITE_JOINED" };
    if (row.status !== "SENDING" && row.status !== "SENT") return { ok: true };
    const organization = row.clerkOrganizationId;
    const id =
      row.clerkInvitationId ??
      (await clerk.find(organization, invitationId))?.id;
    if (id !== undefined)
      try {
        await clerk.revoke(organization, id);
      } catch {
        // Used, already taken back, expired or gone: Clerk says which.
        const status = await clerk.status(organization, id).catch((error) => {
          if (gone(error)) return undefined;
          throw error;
        });
        if (status === "accepted") return { ok: false, code: "INVITE_JOINED" };
        if (status === "pending") return UNSURE;
      }
    return (
      refusal(
        await convex.settle({
          requestId,
          invitationId,
          outcome: { kind: "TAKEN_BACK" },
        }),
      ) ?? { ok: true }
    );
  }

  async function send(
    convex: InvitationConvex,
    body: Extract<InvitationRequest, { action: "SEND" }>,
    redirectUrl: string,
  ): Promise<InvitationAnswer> {
    const { requestId, employeeId, email } = body;
    if (body.replaces !== undefined) {
      const taken = await takeBack(convex, body.replaces, `${requestId}-r`);
      if (!taken.ok) return taken;
    }
    const begun = await convex.begin({ requestId, employeeId, email });
    const refused = refusal(begun);
    if (refused !== undefined) return refused;
    const row = (begun as Extract<Answer, { ok: true }>).value as {
      documentId: string;
      clerkOrganizationId: string;
      email: string;
      status: string;
    };
    // The same request again, after it went through.
    if (row.status !== "SENDING") return { ok: true };
    const invitationId = row.documentId;
    const organization = row.clerkOrganizationId;
    let sent: SentInvitation | undefined;
    try {
      sent = await clerk.create({
        organizationId: organization,
        email: row.email,
        invitation: invitationId,
        redirectUrl,
      });
    } catch (error) {
      const problem = clerkProblem(error);
      if (problem === undefined) return UNSURE;
      // An earlier try of this same request may be what is in the way.
      if (problem === "INVITE_EMAIL_USED")
        sent = await clerk.find(organization, invitationId);
      if (sent === undefined) {
        await convex.settle({
          requestId: `${requestId}-f`,
          invitationId,
          outcome: { kind: "FAILED", problem },
        });
        return { ok: false, code: problem };
      }
    }
    const settled = refusal(
      await convex.settle({
        requestId: `${requestId}-s`,
        invitationId,
        outcome: {
          kind: "SENT",
          clerkInvitationId: sent.id,
          expiresAt: sent.expiresAt,
        },
      }),
    );
    // Taken back while Clerk was sending it: it must not stay usable.
    if (settled !== undefined && !settled.ok && settled.code === "INVITE_STALE")
      await clerk.revoke(organization, sent.id);
    return settled ?? { ok: true };
  }

  return async (request: Request): Promise<Response> => {
    const reply = (status: number, body: InvitationAnswer) =>
      Response.json(body, {
        status,
        headers: { "cache-control": "no-store" },
      });
    // The session cookie signs this request, so only our own pages may send it.
    const site = request.headers.get("sec-fetch-site");
    if (
      site === null
        ? request.headers.get("origin") !== new URL(request.url).origin
        : site !== "same-origin"
    )
      return reply(403, DENIED);
    const type = request.headers.get("content-type")?.split(";")[0]?.trim();
    const body =
      type?.toLowerCase() === "application/json"
        ? parseInvitationRequest(await request.json().catch(() => null))
        : null;
    if (body === null) return reply(422, { ok: false, code: "INVALID" });
    try {
      const token = await dependencies.authenticate();
      if (token === null) return reply(401, DENIED);
      const convex = dependencies.convex(token);
      const answer =
        body.action === "SEND"
          ? await send(
              convex,
              body,
              dependencies.signInUrl(request, body.locale),
            )
          : await takeBack(convex, body.invitationId, `${body.requestId}-t`);
      return reply(200, answer);
    } catch {
      // The row says how far it came, and it can be sent again.
      return reply(500, UNSURE);
    }
  };
}
