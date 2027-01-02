/**
 * Problems: what a customer says went wrong, the one person who looks after it
 * and what was done. It changes no stock, no job and no bill.
 *
 * A photo is there before anybody knows whose problem it is, so its file has
 * no customer until the problem is saved (`startPhoto`). One that never gets a
 * problem is removed like any upload nobody finished (`documents.ts`).
 *
 * A problem that was saved from a chat names its messages (`messages`). Their
 * photos stay in the chat and are never copied.
 */
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  chatOfKept,
  keepMessages,
  keptPhoto,
  keptPhotos,
  messagesToKeep,
  signKeptPhotos,
} from "../customerLine";
import {
  permissionHolders,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import { MEMBERSHIP_ROLE_LIMIT } from "../lib/authorization";
import { roleGrants } from "../lib/navigationGrants";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  PROBLEM_LIMITS,
  isMonth,
  monthRange,
  preview,
  summarizeMonth,
  validateFix,
  validateProblem,
  type ProblemInput,
} from "../model/customers/problems";
import { isDocumentFile } from "../model/customers/records";
import { fail, ok, type Result } from "../model/result";
import {
  childFailure,
  childOutcome,
  childWriteArgs,
  customerReadArgs,
  editCustomerRecords,
  memberNames,
  readCustomerRecords,
  readOnce,
  writeCustomerChild,
  type FieldFailure,
} from "./childWrites";
import {
  signFiles,
  signedDocument,
  startFile,
  uploadStarted,
} from "./documents";
import {
  problemFields,
  problemFix,
  problemKind,
  problemStatus,
} from "./validators";
import { readableProducts } from "./warehouseScope";

type Problem = Doc<"customerComplaints">;
type Photo = Doc<"customerDocuments">;
const TABLE = "customerComplaints";
const FILES = "customerDocuments";

const PAGE = 30;
/** Of one customer: all that is open, and the last few that are done. */
const CUSTOMER_OPEN = 50;
const CUSTOMER_DONE = 10;
/** Counted for a badge, which then reads "99+". */
const MAX_COUNTED = 99;
/** Read for one month. Past this the page says so beside every number. */
const MAX_MONTH = 1_000;
const MAX_BARS = 50;
/**
 * Products of a month that are looked up to know who may see them: about 1 KB
 * each, beside the problems, where Convex reads 16 MiB at most.
 */
const MAX_PRODUCTS = 500;
const MAX_BEHIND_A_BAR = 200;
const MAX_PEOPLE = 200;

const invalid = (field: string) => fail({ code: "FIELD_INVALID", field });
const refuse = (code: string) => fail({ code });

/** The messages whose photo belongs to the problem. */
const chatPhotos = ({ messages = [] }: Pick<Problem, "messages">) =>
  messages.flatMap(({ messageId, photo }) => (photo ? [messageId] : []));

const onProblems = { table: TABLE } as const;
const onProblem = {
  table: TABLE,
  id: ({ problemId }: { problemId: string }) => problemId,
} as const;

/* Who a problem is with. */

const person = v.object({
  userId: v.id("users"),
  name: v.union(v.string(), v.null()),
  isMe: v.boolean(),
  /** They cannot look after it any more: somebody else has to take it. */
  left: v.boolean(),
});

/** Whether a member has the right to read customers. Each role is read once. */
function customerReaders(ctx: TenantFunctionContext) {
  const gives = readOnce(async (roleId: Id<"roles">) => {
    const role = await ctx.tenantDb.get<Doc<"roles">>("roles", roleId);
    return (
      role !== null &&
      (await roleGrants(ctx.tenantDb, role, CODE.customers.read))
    );
  });
  return async (membershipId: Id<"memberships">) => {
    const held = await ctx.tenantDb
      .byIndex<Doc<"membershipRoles">>(
        "membershipRoles",
        "by_orgId_membershipId_roleId",
        [{ field: "membershipId", value: membershipId }],
      )
      .take(MEMBERSHIP_ROLE_LIMIT);
    return (
      await Promise.all(held.map(({ roleId }) => gives(roleId)))
    ).includes(true);
  };
}

/** Each person is looked up once, however many problems they have. */
function peopleOf(ctx: TenantFunctionContext) {
  const nameOf = memberNames(ctx);
  const mayRead = customerReaders(ctx);
  const canStill = readOnce(async (userId: Id<"users">) => {
    // A read has no clock, so the day somebody's time ends is not looked at.
    const membershipId = await ctx.members.activeMembership(userId);
    return membershipId !== null && (await mayRead(membershipId));
  });
  return async (userId: Id<"users">) => ({
    userId,
    name: await nameOf(userId),
    isMe: userId === ctx.tenant.actor._id,
    left: !(await canStill(userId)),
  });
}

/** Whether this member can open the customer's problems now. */
async function canLookAfter(ctx: TenantFunctionContext, userId: string) {
  const member = await ctx.members.get(userId);
  return (
    member?.active === true && (await customerReaders(ctx)(member.membershipId))
  );
}

/** Who a problem can be passed on to. `at`: now, as the screen knows it. */
export const people = queryWithOrg({
  ...readCustomerRecords,
  args: { at: v.number() },
  returns: v.object({
    people: v.array(
      v.object({ userId: v.id("users"), name: v.string(), isMe: v.boolean() }),
    ),
    more: v.boolean(),
  }),
  handler: async (ctx, { at }) => {
    const reader = tenantAccessAdministratorReader(ctx.tenantDb);
    const holders = [
      ...(await permissionHolders(reader, CODE.customers.read, at)).keys(),
    ];
    const found = await Promise.all(
      holders.slice(0, MAX_PEOPLE).map(async (id) => {
        const membership = await reader.membership(id);
        const name = membership && (await ctx.members.nameOf(membership));
        // Nor somebody whose account is off: it could not be passed to them.
        return membership &&
          name &&
          (await ctx.members.activeMembership(membership.userId)) === id
          ? [
              {
                userId: membership.userId,
                name,
                isMe: membership.userId === ctx.tenant.actor._id,
              },
            ]
          : [];
      }),
    );
    return { people: found.flat(), more: holders.length > MAX_PEOPLE };
  },
});

/* Lists. A row never holds what only the open problem shows. */

const listed = v.object({
  problemId: v.id(TABLE),
  customer: v.object({
    customerId: v.id("customers"),
    name: v.union(v.string(), v.null()),
  }),
  kind: problemKind,
  /** The start of the customer's words. */
  words: v.string(),
  quantity: v.optional(v.number()),
  receivedOn: v.string(),
  photos: v.number(),
  status: problemStatus,
  responsible: person,
  /** Of a problem that is done. */
  done: v.optional(v.object({ what: problemFix, at: v.number() })),
});

const customersOf = (ctx: TenantFunctionContext) =>
  readOnce((customerId: Id<"customers">) =>
    ctx.tenantDb.get<Doc<"customers">>("customers", customerId),
  );

function rowsOf(ctx: TenantFunctionContext) {
  const customerOf = customersOf(ctx);
  const personOf = peopleOf(ctx);
  return (problems: readonly Problem[]) =>
    Promise.all(
      problems.map(async (row) => ({
        problemId: row._id,
        customer: {
          customerId: row.customerId,
          name: (await customerOf(row.customerId))?.name ?? null,
        },
        kind: row.kind,
        words: preview(row.words),
        ...(row.quantity === undefined ? {} : { quantity: row.quantity }),
        receivedOn: row.receivedOn,
        photos: row.files.length + chatPhotos(row).length,
        status: row.status,
        responsible: await personOf(row.responsibleUserId),
        ...(row.status === "DONE" && row.done
          ? { done: { what: row.done.what, at: row.done.at } }
          : {}),
      })),
    );
}

const OPEN = { field: "status", value: "OPEN" } as const;
const DONE = { field: "status", value: "DONE" } as const;
const mine = (ctx: TenantFunctionContext) =>
  ctx.tenantDb.byIndex<Problem>(
    TABLE,
    "by_orgId_status_responsibleUserId_receivedOn",
    [OPEN, { field: "responsibleUserId", value: ctx.tenant.actor._id }],
  );

/** Open ones with the oldest first, done ones with the last first. */
export const list = queryWithOrg({
  ...readCustomerRecords,
  args: {
    view: v.union(v.literal("OPEN"), v.literal("MINE"), v.literal("DONE")),
    cursor: v.optional(v.string()),
  },
  returns: v.object({
    problems: v.array(listed),
    cursor: v.optional(v.string()),
  }),
  handler: async (ctx, { view, cursor }) => {
    const reader =
      view === "MINE"
        ? mine(ctx)
        : view === "OPEN"
          ? ctx.tenantDb.byIndex<Problem>(TABLE, "by_orgId_status_receivedOn", [
              OPEN,
            ])
          : ctx.tenantDb.byIndex<Problem>(TABLE, "by_orgId_status_updatedAt", [
              DONE,
            ]);
    const page = await reader.page({
      limit: PAGE,
      cursor,
      order: view === "DONE" ? "desc" : "asc",
    });
    return {
      problems: await rowsOf(ctx)(page.page),
      ...(page.isDone ? {} : { cursor: page.continueCursor }),
    };
  },
});

/** How many open ones wait for the reader. */
export const waitingCount = queryWithOrg({
  ...readCustomerRecords,
  args: {},
  returns: v.object({ count: v.number(), more: v.boolean() }),
  handler: async (ctx) => {
    const { rows, truncated } = await mine(ctx).upTo(MAX_COUNTED);
    return { count: rows.length, more: truncated };
  },
});

export const listOfCustomer = queryWithOrg({
  ...readCustomerRecords,
  args: customerReadArgs,
  returns: v.object({
    open: v.array(listed),
    openMore: v.boolean(),
    done: v.array(listed),
    doneMore: v.boolean(),
  }),
  handler: async (ctx, { customerId }) => {
    const [open, done] = await Promise.all([
      ctx.tenantDb
        .byIndex<Problem>(TABLE, "by_orgId_customerId_status_receivedOn", [
          { field: "customerId", value: customerId },
          OPEN,
        ])
        .take(CUSTOMER_OPEN + 1),
      ctx.tenantDb
        .byIndex<Problem>(TABLE, "by_orgId_customerId_status_receivedOn", [
          { field: "customerId", value: customerId },
          DONE,
        ])
        .take(CUSTOMER_DONE + 1, "desc"),
    ]);
    const rows = rowsOf(ctx);
    return {
      open: await rows(open.slice(0, CUSTOMER_OPEN)),
      openMore: open.length > CUSTOMER_OPEN,
      done: await rows(done.slice(0, CUSTOMER_DONE)),
      doneMore: done.length > CUSTOMER_DONE,
    };
  },
});

/** One problem with all there is to it; null when it is not there. */
export const get = queryWithOrg({
  ...readCustomerRecords,
  args: { problemId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      problemId: v.id(TABLE),
      customer: v.object({
        customerId: v.id("customers"),
        code: v.string(),
        name: v.string(),
        archived: v.boolean(),
      }),
      kind: problemKind,
      words: v.string(),
      quantity: v.optional(v.number()),
      receivedOn: v.string(),
      jobs: v.array(v.string()),
      products: v.array(
        v.object({
          productId: v.id("finishedGoodsProducts"),
          /** Absent when its warehouse is outside the reader's access. */
          name: v.optional(v.string()),
        }),
      ),
      files: v.array(v.id(FILES)),
      /** Photos that stay in the chat it was saved from. */
      chatPhotos: v.array(keptPhoto),
      /** That chat, for whoever may read it. */
      chatId: v.optional(v.id("customerLineChats")),
      status: problemStatus,
      responsible: person,
      /** On an open problem: what was done before it was opened again. */
      done: v.optional(
        v.object({
          what: problemFix,
          words: v.optional(v.string()),
          at: v.number(),
          by: v.union(v.string(), v.null()),
        }),
      ),
      version: v.number(),
      createdAt: v.number(),
      createdBy: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { problemId }) => {
    const row = await ctx.tenantDb.get<Problem>(TABLE, problemId);
    const customer =
      row &&
      (await ctx.tenantDb.get<Doc<"customers">>("customers", row.customerId));
    if (!row || !customer) return null;
    const nameOf = memberNames(ctx);
    const productOf = readableProducts(ctx);
    const chatId =
      row.messages?.[0] && (await chatOfKept(ctx, row.messages[0].messageId));
    return {
      problemId: row._id,
      customer: {
        customerId: customer._id,
        code: customer.code,
        name: customer.name,
        archived: customer.status === "ARCHIVED",
      },
      kind: row.kind,
      words: row.words,
      ...(row.quantity === undefined ? {} : { quantity: row.quantity }),
      receivedOn: row.receivedOn,
      jobs: row.jobs,
      products: await Promise.all(
        row.productIds.map(async (productId) => {
          const product = await productOf(productId);
          return { productId, ...(product ? { name: product.name } : {}) };
        }),
      ),
      files: row.files,
      chatPhotos: await keptPhotos(ctx, chatPhotos(row)),
      ...(chatId ? { chatId } : {}),
      status: row.status,
      responsible: await peopleOf(ctx)(row.responsibleUserId),
      ...(row.done
        ? {
            done: {
              what: row.done.what,
              ...(row.done.words ? { words: row.done.words } : {}),
              at: row.done.at,
              by: await nameOf(row.done.byUserId),
            },
          }
        : {}),
      version: row.version,
      createdAt: row.createdAt,
      createdBy: await nameOf(row.createdByUserId),
    };
  },
});

/* Photos. */

export const startPhoto = mutationWithOrg({
  permissionCode: CODE.customers.update,
  target: onProblems,
  args: { contentType: v.string(), size: v.number() },
  returns: uploadStarted,
  handler: async (ctx, file) =>
    file.contentType.startsWith("image/") &&
    isDocumentFile(file.contentType, file.size)
      ? startFile(
          ctx,
          file,
          { kind: "OTHER", title: "" },
          { key: "customers.problemPhoto", limit: 200, windowMs: 86_400_000 },
        )
      : {
          status: "refused" as const,
          code: "FIELD_INVALID",
          field: "file",
        },
});

/** A photo this person added just now and has not saved with a problem yet. */
const isMyNewPhoto = (ctx: TenantFunctionContext, row: Photo, now: number) =>
  row.state === "PENDING" &&
  row.customerId === undefined &&
  row.createdByUserId === ctx.tenant.actor._id &&
  (row.expiresAt ?? 0) > now;

/** A mutation, so a link is never served from a query cache after it expires. */
export const signPhotos = mutationWithOrg({
  ...readCustomerRecords,
  target: onProblems,
  args: { fileIds: v.array(v.id(FILES)) },
  returns: v.array(signedDocument),
  handler: (ctx, { fileIds }) => {
    const now = Date.now();
    return signFiles(
      ctx,
      fileIds,
      (row) => row.state === "PROBLEM" || isMyNewPhoto(ctx, row, now),
    );
  },
});

/** The same for the photos that stay in a chat: who reads the problem sees them. */
export const signChatPhotos = mutationWithOrg({
  ...readCustomerRecords,
  target: onProblem,
  args: { problemId: v.id(TABLE) },
  returns: v.array(
    v.object({
      messageId: v.id("customerLineMessages"),
      url: v.string(),
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx, { problemId }) => {
    const row = await ctx.tenantDb.get<Problem>(TABLE, problemId);
    return row ? signKeptPhotos(ctx, chatPhotos(row)) : [];
  },
});

const MESSAGE_NOT_THERE = "MESSAGE_NOT_THERE";
type MessageId = Id<"customerLineMessages">;
/** The messages a new problem comes from. A saved one keeps those it has. */
async function messagesOf(
  ctx: TenantFunctionContext,
  wanted: readonly MessageId[] = [],
  before: Problem | null,
  /** Called with those it has to go on without. */
  onGone: (messageIds: MessageId[]) => void,
): Promise<Result<NonNullable<Problem["messages"]>, FieldFailure>> {
  if (before)
    return wanted.length ? invalid("messageIds") : ok(before.messages ?? []);
  const messageIds = [...new Set(wanted)];
  if (messageIds.length === 0) return ok([]);
  if (messageIds.length > PROBLEM_LIMITS.messages) return invalid("messageIds");
  const { taken, gone } = await messagesToKeep(ctx, messageIds);
  if (gone.length === 0) return ok(taken);
  onGone(gone);
  return refuse(MESSAGE_NOT_THERE);
}

/** What the problem's photos become, and what has to change for it. */
async function photosOf(
  ctx: TenantFunctionContext,
  wanted: readonly Id<typeof FILES>[],
  before: Problem | null,
  /** How many it has from a chat: one limit for both. */
  inChat: number,
  now: number,
): Promise<Result<{ files: Id<typeof FILES>[] }, FieldFailure>> {
  const files = [...new Set(wanted)];
  if (files.length + inChat > PROBLEM_LIMITS.files) return invalid("files");
  const added = await Promise.all(
    files
      .filter((id) => !before?.files.includes(id))
      .map((id) => ctx.tenantDb.get<Photo>(FILES, id)),
  );
  return added.every((row) => row !== null && isMyNewPhoto(ctx, row, now))
    ? ok({ files })
    : refuse("UPLOAD_EXPIRED");
}

/* Writing. */

/** Refused when somebody else finished it, or opened it again, before. */
const onlyWhile = (status: Problem["status"]) => (before: Problem) =>
  before.status === status
    ? undefined
    : before.status === "DONE"
      ? "PROBLEM_DONE"
      : "PROBLEM_OPEN";

export const save = mutationWithOrg({
  ...editCustomerRecords,
  args: {
    ...childWriteArgs,
    problemId: v.optional(v.id(TABLE)),
    /** Of a new one: the customer's messages it is saved from. */
    messageIds: v.optional(v.array(v.id("customerLineMessages"))),
    ...problemFields,
  },
  returns: v.union(
    childOutcome,
    v.object({
      ok: v.literal(false),
      code: v.literal(MESSAGE_NOT_THERE),
      /** What the form leaves out: a page of old messages is not live. */
      gone: v.array(v.id("customerLineMessages")),
    }),
  ),
  handler: async (ctx, args) => {
    let was: Problem | null = null;
    let gone: MessageId[] = [];
    let messages: NonNullable<Problem["messages"]> = [];
    const answer = await writeCustomerChild<Problem>(ctx, args, {
      table: TABLE,
      operation: "customer.problem.save",
      documentId: args.problemId,
      // A chat is easily read as the wrong customer's.
      moves: true,
      refusal: onlyWhile("OPEN"),
      fields: async (before, now) => {
        was = before;
        const valid = validateProblem(args as ProblemInput, now);
        if (!valid.ok) return valid;
        const productIds = await productsOf(ctx, args, before);
        if (!productIds.ok) return productIds;
        const fromChat = await messagesOf(
          ctx,
          args.messageIds,
          before,
          (messageIds) => (gone = messageIds),
        );
        if (!fromChat.ok) return fromChat;
        messages = fromChat.value;
        const photos = await photosOf(
          ctx,
          args.files,
          before,
          chatPhotos({ messages }).length,
          now,
        );
        if (!photos.ok) return photos;
        return ok({
          ...valid.value,
          productIds: productIds.value,
          files: photos.value.files,
          ...(before
            ? {}
            : {
                status: "OPEN",
                responsibleUserId: ctx.tenant.actor._id,
                ...(messages.length ? { messages } : {}),
              }),
        });
      },
      after: async (_problemId, now) => {
        const moved = was?.customerId !== args.customerId;
        await Promise.all([
          ...(was
            ? []
            : [
                keepMessages(
                  ctx,
                  messages.map(({ messageId }) => messageId),
                ),
              ]),
          ...args.files
            .filter((id) => moved || !was?.files.includes(id))
            .map((id) =>
              ctx.tenantDb.patch(FILES, id, {
                customerId: args.customerId,
                state: "PROBLEM",
                expiresAt: undefined,
              }),
            ),
          // Taken out: the next clean-up removes it.
          ...(was?.files ?? [])
            .filter((id) => !args.files.includes(id))
            .map((id) =>
              ctx.tenantDb.patch(FILES, id, {
                customerId: undefined,
                state: "PENDING",
                expiresAt: now,
              }),
            ),
        ]);
      },
    });
    return answer.ok || gone.length === 0
      ? answer
      : { ok: false as const, code: MESSAGE_NOT_THERE, gone };
  },
});

/** The products it is about: the customer's, and seen by whoever adds them. */
async function productsOf(
  ctx: TenantFunctionContext,
  {
    customerId,
    productIds: wanted,
  }: {
    readonly customerId: Id<"customers">;
    readonly productIds: readonly Id<"finishedGoodsProducts">[];
  },
  before: Problem | null,
): Promise<Result<Id<"finishedGoodsProducts">[], FieldFailure>> {
  const productIds = [...new Set(wanted)];
  if (productIds.length > PROBLEM_LIMITS.products) return invalid("productIds");
  const productOf = readableProducts(ctx);
  const added = await Promise.all(
    productIds
      .filter(
        // One already on the problem stays, whoever edits it now.
        (id) =>
          before?.customerId !== customerId || !before.productIds.includes(id),
      )
      .map(productOf),
  );
  return added.every((product) => product?.customerId === customerId)
    ? ok(productIds)
    : invalid("productIds");
}

const stepArgs = {
  problemId: v.id(TABLE),
  requestId: v.string(),
  expectedVersion: v.number(),
};

/** One step of a saved problem, also of a customer who was archived since. */
async function step(
  ctx: TenantFunctionContext,
  args: {
    readonly problemId: Id<typeof TABLE>;
    readonly requestId: string;
    readonly expectedVersion: number;
  },
  operation: string,
  from: Problem["status"],
  fields: (
    before: Problem,
    now: number,
  ) => Promise<Result<Record<string, unknown>, FieldFailure>>,
) {
  const problem = await ctx.tenantDb.get<Problem>(TABLE, args.problemId);
  if (!problem) return childFailure({ code: "NOT_FOUND" });
  return writeCustomerChild<Problem>(
    ctx,
    { ...args, customerId: problem.customerId },
    {
      table: TABLE,
      operation,
      documentId: args.problemId,
      evenArchived: true,
      refusal: onlyWhile(from),
      fields: async (before, now) =>
        before ? fields(before, now) : refuse("NOT_FOUND"),
    },
  );
}

/** Somebody writes what was done, and it waits for nobody any more. */
export const finish = mutationWithOrg({
  permissionCode: CODE.customers.update,
  target: onProblem,
  args: { ...stepArgs, what: problemFix, words: v.optional(v.string()) },
  returns: childOutcome,
  handler: (ctx, args) =>
    step(ctx, args, "customer.problem.done", "OPEN", async (_before, now) => {
      const fix = validateFix(args);
      return fix.ok
        ? ok({
            status: "DONE",
            done: { ...fix.value, at: now, byUserId: ctx.tenant.actor._id },
          })
        : fix;
    }),
});

/** With whom it was, or with whoever opens it when that person cannot. */
export const reopen = mutationWithOrg({
  permissionCode: CODE.customers.update,
  target: onProblem,
  args: stepArgs,
  returns: childOutcome,
  handler: (ctx, args) =>
    step(ctx, args, "customer.problem.reopen", "DONE", async (before) =>
      ok({
        status: "OPEN",
        ...((await canLookAfter(ctx, before.responsibleUserId))
          ? {}
          : { responsibleUserId: ctx.tenant.actor._id }),
      }),
    ),
});

export const passOn = mutationWithOrg({
  permissionCode: CODE.customers.update,
  target: onProblem,
  args: { ...stepArgs, userId: v.id("users") },
  returns: childOutcome,
  handler: (ctx, args) =>
    step(ctx, args, "customer.problem.passOn", "OPEN", async () =>
      (await canLookAfter(ctx, args.userId))
        ? ok({ responsibleUserId: args.userId })
        : invalid("userId"),
    ),
});

/* The month. */

/** The same rows for the numbers and for what is behind them. */
async function readMonth(ctx: TenantFunctionContext, month: string) {
  // "2026" would be a whole year.
  if (!isMonth(month))
    return { rows: [], truncated: false, counts: summarizeMonth([]) };
  const { first, last } = monthRange(month);
  const { rows, truncated } = await ctx.tenantDb
    .byIndex<Problem>(TABLE, "by_orgId_receivedOn", [], {
      field: "receivedOn",
      lower: { value: first, inclusive: true },
      upper: { value: last, inclusive: true },
    })
    .upTo(MAX_MONTH);
  return { rows, truncated, counts: summarizeMonth(rows) };
}

/** The products with the most problems, apart from those not to be named. */
async function monthProducts(
  ctx: TenantFunctionContext,
  { rows, counts }: Awaited<ReturnType<typeof readMonth>>,
) {
  const productOf = readableProducts(ctx);
  const found = await Promise.all(
    counts.products.slice(0, MAX_PRODUCTS).map(async ({ key, problems }) => {
      const productId = key as Id<"finishedGoodsProducts">;
      return { productId, problems, name: (await productOf(productId))?.name };
    }),
  );
  const seen = found.flatMap(({ name, ...bar }) =>
    name === undefined ? [] : [{ ...bar, name }],
  );
  const hidden = new Set<string>(
    found.flatMap(({ productId, name }) =>
      name === undefined ? [productId] : [],
    ),
  );
  return {
    products: seen.slice(0, MAX_BARS),
    more: Math.max(0, seen.length - MAX_BARS),
    /** Nobody looked at the others, so there may be more of both. */
    truncated: counts.products.length > MAX_PRODUCTS,
    hidden: rows.filter(({ productIds }) =>
      productIds.some((id) => hidden.has(id)),
    ),
  };
}

const counted = { problems: v.number(), pieces: v.number() };

export const month = queryWithOrg({
  ...readCustomerRecords,
  args: { month: v.string() },
  returns: v.object({
    ...counted,
    /** Problems that say no number of pieces. */
    withoutPieces: v.number(),
    /** There were more; every number counts only the first of the month. */
    truncated: v.boolean(),
    kinds: v.array(v.object({ kind: problemKind, ...counted })),
    customers: v.array(
      v.object({
        customerId: v.id("customers"),
        name: v.union(v.string(), v.null()),
        ...counted,
      }),
    ),
    moreCustomers: v.number(),
    /** A problem about two products counts for both. */
    products: v.array(
      v.object({
        productId: v.id("finishedGoodsProducts"),
        name: v.string(),
        problems: v.number(),
      }),
    ),
    moreProducts: v.number(),
    /** Problems about a product in a warehouse the reader has no access to. */
    hiddenProducts: v.number(),
    /** Not all were looked up: both numbers before may be higher. */
    productsTruncated: v.boolean(),
    noProduct: v.number(),
  }),
  handler: async (ctx, args) => {
    const found = await readMonth(ctx, args.month);
    const { counts } = found;
    const products = await monthProducts(ctx, found);
    const customerOf = customersOf(ctx);
    return {
      problems: counts.problems,
      pieces: counts.pieces,
      withoutPieces: counts.withoutPieces,
      truncated: found.truncated,
      kinds: counts.kinds.map(({ key, ...bar }) => ({ kind: key, ...bar })),
      customers: await Promise.all(
        counts.customers.slice(0, MAX_BARS).map(async ({ key, ...bar }) => {
          const customerId = key as Id<"customers">;
          const name = (await customerOf(customerId))?.name ?? null;
          return { customerId, name, ...bar };
        }),
      ),
      moreCustomers: Math.max(0, counts.customers.length - MAX_BARS),
      products: products.products,
      moreProducts: products.more,
      hiddenProducts: products.hidden.length,
      productsTruncated: products.truncated,
      noProduct: counts.noProduct,
    };
  },
});

const oneNumber = v.union(
  v.object({ of: v.literal("ALL") }),
  v.object({ of: v.literal("KIND"), kind: problemKind }),
  v.object({ of: v.literal("CUSTOMER"), customerId: v.string() }),
  v.object({ of: v.literal("PRODUCT"), productId: v.string() }),
  v.object({ of: v.literal("HIDDEN_PRODUCTS") }),
  v.object({ of: v.literal("NO_PRODUCT") }),
);

/** The problems behind one number of the month, the newest first. */
export const listOfMonth = queryWithOrg({
  ...readCustomerRecords,
  args: {
    month: v.string(),
    behind: oneNumber,
    take: v.number(),
  },
  returns: v.object({
    problems: v.array(listed),
    total: v.number(),
    /** There were more in the month: only so many, the first, were read. */
    ofFirst: v.optional(v.number()),
  }),
  handler: async (ctx, { behind, take, ...args }) => {
    const found = await readMonth(ctx, args.month);
    const rows = await rowsBehind(ctx, found, behind);
    const limit = Math.min(Math.max(1, Math.trunc(take)), MAX_BEHIND_A_BAR);
    return {
      problems: await rowsOf(ctx)([...rows].reverse().slice(0, limit)),
      total: rows.length,
      ...(found.truncated ? { ofFirst: found.rows.length } : {}),
    };
  },
});

async function rowsBehind(
  ctx: TenantFunctionContext,
  found: Awaited<ReturnType<typeof readMonth>>,
  behind: Infer<typeof oneNumber>,
): Promise<readonly Problem[]> {
  const { rows } = found;
  switch (behind.of) {
    case "ALL":
      return rows;
    case "KIND":
      return rows.filter(({ kind }) => kind === behind.kind);
    case "CUSTOMER":
      return rows.filter(({ customerId }) => customerId === behind.customerId);
    case "PRODUCT": {
      const product = await readableProducts(ctx)(
        behind.productId as Id<"finishedGoodsProducts">,
      );
      return product
        ? rows.filter(({ productIds }) => productIds.includes(product._id))
        : [];
    }
    case "HIDDEN_PRODUCTS":
      return (await monthProducts(ctx, found)).hidden;
    case "NO_PRODUCT":
      return rows.filter(({ productIds }) => productIds.length === 0);
  }
}
