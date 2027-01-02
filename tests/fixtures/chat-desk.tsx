/**
 * The screens of customer chats on a made-up server: its chats and messages
 * are plain lists that a test changes, in the shapes of the real functions.
 * What a screen asks is answered at once, and again after each `change`.
 *
 * Import this file before the screen under test. Writes still go through
 * `registerTestMutation`.
 */
import { act, fireEvent, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps, ReactElement } from "react";
import { vi } from "vitest";

import type {
  Account,
  ChatMessage,
  OpenChat,
  Viewer,
} from "@/features/customerLine/lineApi";

type Args = Record<string, unknown>;
type Answer =
  | { readonly status: "pending" }
  | { readonly status: "success"; readonly data: unknown }
  | { readonly status: "error"; readonly error: Error };

const live = vi.hoisted(() => ({
  version: 0,
  listeners: new Set<() => void>(),
  read: (_name: string, _args: unknown): unknown => ({ status: "pending" }),
  /** Nobody reads this answer any more. */
  dropped: (_key: string) => {},
  /** What is asked now, by every screen that is mounted. */
  open: new Map<string, number>(),
  auth: { isLoaded: true, userId: "user-a", orgId: "org-a", sessionId: "s-a" },
  grants: [] as string[],
  warehouse: true,
}));

vi.mock("convex/react", async (importOriginal) => {
  const { getFunctionName: nameOf } = await import("convex/server");
  const { useEffect, useSyncExternalStore } = await import("react");
  const { getTestMutation } = await import("./convex-mutation");
  type Reference = Parameters<typeof nameOf>[0];
  const subscribe = (listener: () => void) => {
    live.listeners.add(listener);
    return () => live.listeners.delete(listener);
  };
  const useAnswer = (reference: Reference, args: unknown): Answer => {
    useSyncExternalStore(subscribe, () => live.version);
    const key =
      args === "skip" ? null : `${nameOf(reference)} ${JSON.stringify(args)}`;
    useEffect(() => {
      if (key === null) return;
      live.open.set(key, (live.open.get(key) ?? 0) + 1);
      return () => {
        const left = live.open.get(key)! - 1;
        if (left > 0) live.open.set(key, left);
        else {
          live.open.delete(key);
          live.dropped(key);
        }
      };
    }, [key]);
    return args === "skip"
      ? { status: "pending" }
      : (live.read(nameOf(reference), args ?? {}) as Answer);
  };
  return {
    ...(await importOriginal<object>()),
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
    useMutation: getTestMutation,
    useAction: getTestMutation,
    useQuery: (reference: Reference, args: unknown) => {
      const answer = useAnswer(reference, args);
      if (answer.status === "error") throw answer.error;
      return answer.status === "success" ? answer.data : undefined;
    },
    useQuery_experimental: (asked: { query: Reference; args: unknown }) =>
      useAnswer(asked.query, asked.args),
  };
});
vi.mock("@clerk/nextjs", () => ({ useAuth: () => live.auth }));
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("./effective-grants")).effectiveGrantsModule(
    original as never,
    () => live.grants,
  ),
);
vi.mock("@/components/providers/WorkspaceProvider", async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => ({
    organization: { timezone: "Asia/Bangkok" },
    authenticated: true,
    readiness: { kind: live.warehouse ? "READY_TO_QUERY" : "DENIED" },
    permissionsReady: live.warehouse,
    navigationPermissions: live.warehouse ? live.grants : [],
    warehouses: [],
  }),
}));
vi.mock("@/components/providers/CustomerNavigationAccessProvider", () => ({
  useCustomerNavigationAccess: () => ({
    permissions: live.warehouse ? [] : live.grants,
    loading: false,
  }),
}));
// What Next does: the address it reads follows every change of the history.
vi.mock("next/navigation", async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    const events = ["popstate", "test:address", "app-query-state"];
    for (const event of events) window.addEventListener(event, listener);
    return () => {
      for (const event of events) window.removeEventListener(event, listener);
    };
  };
  return {
    ...(await original<object>()),
    useSearchParams: () =>
      new URLSearchParams(
        useSyncExternalStore(subscribe, () => window.location.search),
      ),
  };
});
vi.mock("@/i18n/navigation", () => {
  const go =
    (mode: "pushState" | "replaceState") =>
    (href: string, options?: { locale?: string }) => {
      const locale = options?.locale ?? window.location.pathname.split("/")[1];
      window.history[mode](window.history.state, "", `/${locale}${href}`);
      window.dispatchEvent(new Event("test:address"));
    };
  const router = {
    push: go("pushState"),
    replace: go("replaceState"),
    back: () => window.history.back(),
  };
  return {
    Link: (props: ComponentProps<"a">) => <a {...props} />,
    usePathname: () => window.location.pathname.slice(3),
    useRouter: () => router,
  };
});

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { reloadBoxes } from "@/features/customerLine/answer/answerStore";
import { lineActions, lineWrites } from "@/features/customerLine/lineApi";
import { clearSignedLinksCache } from "@/hooks/useSignedLinks";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { registerTestMutation } from "./convex-mutation";
import { configuredEnvironment, renderWithIntl } from "./intl-render";

/** A Friday, at noon in Bangkok. */
export const NOON = Date.parse("2026-11-27T05:00:00Z");
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const EVERYTHING: Viewer = {
  canRead: true,
  canManageGroups: true,
  canSend: true,
  canManageConnection: true,
};
export const ACCOUNT = {
  _id: "account" as Account["_id"],
  name: "Siam Care",
  basicId: "@siam-care",
  state: "active",
  webhookPath: "/webhooks/customer-line/1",
  identityVerifiedAt: NOON - DAY,
  webhookVerifiedAt: NOON - DAY + MINUTE,
  testSentAt: NOON - DAY + 2 * MINUTE,
  defaultNote: "We save the messages of this chat.",
} as const satisfies Account;
const THAI_BOX = {
  customerId: "customer-1",
  name: "Thai Box",
  archived: false,
} as NonNullable<OpenChat["customer"]>;

/** `undefined` takes a fact away. */
type ChatFields = {
  readonly [Field in keyof OpenChat]?: OpenChat[Field] | undefined;
};
export const chat = (id: string, fields: ChatFields = {}) =>
  ({
    _id: id,
    kind: "GROUP",
    state: "LINKED",
    customer: THAI_BOX,
    away: false,
    reminded: false,
    lastAt: NOON - HOUR,
    version: 3,
    ...fields,
  }) as OpenChat;
export const message = (
  id: string,
  fields: Partial<ChatMessage> = {},
): ChatMessage => ({
  _id: id as ChatMessage["_id"],
  at: NOON - 10 * MINUTE,
  from: "CUSTOMER",
  kind: "TEXT",
  by: "Wipa",
  personId: "person-1" as NonNullable<ChatMessage["personId"]>,
  mine: false,
  text: `Words of ${id}`,
  files: [],
  deleted: false,
  ...fields,
});
/** One that the company sent. */
export const ours = (id: string, fields: Partial<ChatMessage> = {}) => {
  const { personId: _person, ...rest } = message(id, {
    from: "STAFF",
    by: "Nok",
    state: "SENT",
    ...fields,
  });
  return rest;
};

/** What the app says of a delivery by itself: a note, or the question. */
export const byApp = (
  id: string,
  delivery: Partial<NonNullable<ChatMessage["delivery"]>> = {},
  fields: Partial<ChatMessage> = {},
) => {
  const { text: _text, state: _state, ...row } = ours(id, { from: "APP" });
  return {
    ...row,
    ...(delivery.about
      ? { kind: "NOTE" as const }
      : {
          kind: "QUESTION" as const,
          state: "SENT" as const,
          text: "Did everything arrive?",
        }),
    delivery: {
      dispatchId: `sending-${id}` as never,
      number: "S-0012",
      pallets: 2,
      ...delivery,
    },
    ...fields,
  } satisfies ChatMessage;
};

const start = () => ({
  viewer: EVERYTHING,
  /** In any order: the lists sort them as the server does. */
  chats: [] as OpenChat[],
  /** Of each chat, the oldest first. */
  messages: {} as Record<string, ChatMessage[]>,
  account: ACCOUNT as Account | null,
  /** How many chats, and how many messages, one page has. */
  pageSize: 25,
  messagePage: 30,
  /** Functions that do not answer, that failed and that say no. */
  silent: new Set<string>(),
  failed: new Set<string>(),
  denied: new Set<string>(),
  customers: [
    { customerId: "customer-1", code: "C-1", name: "Thai Box" },
    { customerId: "customer-2", code: "C-2", name: "Nakhon Tools" },
  ],
  /** What left last. Null: the reader has no warehouse. */
  delivery: null as {
    last: { at: number; jobs: number; factoryOrders: string[] } | null;
  } | null,
  /** Open problems of a customer, and whether there are more. */
  problems: [] as { words: string }[],
  moreProblems: false,
});
export let desk = start();

function pageOf<T>(all: readonly T[], size: number, cursor: unknown) {
  const from = cursor === undefined ? 0 : Number(String(cursor).slice(1));
  const next = from + size;
  return {
    page: all.slice(from, next),
    continueCursor: next < all.length ? `c${next}` : null,
  };
}
const waiting = () =>
  desk.chats
    .filter(({ waitingSince }) => waitingSince !== undefined)
    .sort((a, b) => a.waitingSince! - b.waitingSince!);
const later = () =>
  desk.chats
    .filter((one) => one.remindAt !== undefined && !one.waitingSince)
    .sort((a, b) => a.remindAt! - b.remindAt!);

const server: Record<string, (args: Args) => unknown> = {
  "customerLine/connection:viewer": () => desk.viewer,
  "customerLine/connection:getPrimaryConnection": () => desk.account,
  "customerLine/connection:getPrimaryConnectionSummary": () =>
    desk.account && {
      name: desk.account.name,
      basicId: desk.account.basicId,
      state: desk.account.state,
    },
  "customerLine/chats:counts": () => ({
    needsYou: { count: waiting().length, more: false },
    followUp: { count: later().length, more: false },
  }),
  "customerLine/chats:list": ({ view, customerId, cursor }) =>
    pageOf(
      view === "NEEDS_YOU"
        ? waiting()
        : view === "FOLLOW_UP"
          ? later()
          : desk.chats
              .filter(
                (one) =>
                  (one.state === "NOT_CUSTOMER") ===
                    (view === "NOT_CUSTOMER") &&
                  (customerId === undefined ||
                    one.customer?.customerId === customerId),
              )
              .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)),
      desk.pageSize,
      cursor,
    ),
  "customerLine/chats:get": ({ chatId }) =>
    desk.chats.find(({ _id }) => _id === chatId) ?? null,
  // A cursor is a place counted from the oldest, so a page stays as it is.
  "customerLine/chatMessages:list": ({ chatId, cursor }) => {
    const all = desk.messages[chatId as string] ?? [];
    const end = cursor === undefined ? all.length : Number(cursor);
    const from = Math.max(0, end - desk.messagePage);
    return {
      page: all.slice(from, end).reverse(),
      continueCursor: from === 0 ? null : String(from),
    };
  },
  "customers/linking:searchCustomerOptions": ({ search }) => ({
    items: desk.customers.filter(({ name }) =>
      name.toLowerCase().includes(String(search ?? "").toLowerCase()),
    ),
    hasMore: false,
  }),
  "customers/records:listCustomerProductChoices": () => ({
    products: [],
    complete: true,
  }),
  // The reader has no warehouse.
  "customers/due:getCustomerWork": () => null,
  "customers/activity:getLastDelivery": () => desk.delivery,
  "customers/problems:listOfCustomer": () => ({
    open: desk.problems,
    openMore: desk.moreProblems,
    done: [{ words: "Late" }],
    doneMore: false,
  }),
};

let answers = new Map<string, Answer>();
live.read = (name, args) => {
  const key = `${name} ${JSON.stringify(args)}`;
  let answer = answers.get(key);
  if (answer) return answer;
  const ask = server[name];
  if (!ask) throw new Error(`Unexpected test query: ${name}`);
  answer = desk.silent.has(name)
    ? { status: "pending" }
    : desk.failed.has(name)
      ? { status: "error", error: new Error("offline") }
      : {
          status: "success",
          data: desk.denied.has(name)
            ? { ok: false }
            : { ok: true, value: ask(args as Args) },
        };
  // What did not change is the same object again, as from Convex.
  answers.set(key, answer);
  return answer;
};
// As in the app: an answer stays for a while, and a failure does not.
live.dropped = (key) => {
  if (answers.get(key)?.status === "error") answers.delete(key);
};

/** Changes what the server has, and tells the screens. For its own writes. */
export function commit(next: (now: typeof desk) => void) {
  const before = answers;
  next(desk);
  answers = new Map();
  for (const [key, known] of before) {
    const space = key.indexOf(" ");
    const fresh = live.read(
      key.slice(0, space),
      JSON.parse(key.slice(space + 1)),
    ) as Answer;
    if (JSON.stringify(fresh) === JSON.stringify(known))
      answers.set(key, known);
  }
  live.version += 1;
  for (const listener of live.listeners) listener();
}
export const commitChat = (id: string, fields: ChatFields) =>
  commit((now) => {
    now.chats = now.chats.map((one) =>
      one._id === id ? chat(id, { ...one, ...fields }) : one,
    );
  });
/** The same, while somebody looks at the screen. */
export const change = (next: (now: typeof desk) => void) =>
  act(async () => commit(next));
export const changeChat = (id: string, fields: ChatFields) =>
  act(async () => commitChat(id, fields));
export const say = (chatId: string, ...more: ChatMessage[]) =>
  change((now) => {
    now.messages[chatId] = [...(now.messages[chatId] ?? []), ...more];
  });

/** What is asked now of one function: the arguments of each question. */
export const askedNow = (reference: Parameters<typeof getFunctionName>[0]) => {
  const name = `${getFunctionName(reference)} `;
  return [...live.open.keys()]
    .filter((key) => key.startsWith(name))
    .map((key) => JSON.parse(key.slice(name.length)) as Args);
};

const screenNow = { width: 1440, touch: false };
/** The screen people hold: a phone, or a computer. */
export function onPhone() {
  screenNow.width = 375;
  screenNow.touch = true;
}
/** Not as wide as the customer's facts need beside the chat. */
export const onTablet = () => {
  screenNow.width = 900;
};
export const signedInAs = (userId: string) => {
  live.auth = { ...live.auth, userId };
};
/** Somebody of the office who has no warehouse. */
export const withoutWarehouse = () => {
  live.warehouse = false;
};
export const grant = (...permissions: string[]) => {
  live.grants = [...live.grants, ...permissions];
};

const CHATS = "/en/master-data/customers/line";
let stopHistory = () => {};
/** The person came from `from`; without it, by a link. */
export function openAt(search = "", from?: string, path = CHATS) {
  stopHistory();
  const href = `${path}${search}`;
  window.history.replaceState({ appNavigationIndex: 0 }, "", from ?? href);
  stopHistory = trackAppHistory();
  if (from !== undefined) window.history.pushState({}, "", href);
}
export const address = () =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`;
export const openChatNow = () =>
  new URLSearchParams(window.location.search).get("chat");

export function show(ui: ReactElement, locale: "en" | "th" = "en") {
  answers = new Map();
  return renderWithIntl(
    <NavigationGuardProvider>{ui}</NavigationGuardProvider>,
    {
      locale,
      environment: configuredEnvironment,
      workspace: false,
      preserveProviders: true,
    },
  );
}

/** `beforeEach`: an empty server, at noon, on a computer. */
export function openDesk() {
  vi.useFakeTimers({ toFake: ["Date"], now: NOON });
  desk = start();
  answers = new Map();
  live.open.clear();
  live.auth = { ...live.auth, userId: "user-a" };
  live.grants = ["masterData.customer.read"];
  live.warehouse = true;
  Object.assign(screenNow, { width: 1440, touch: false });
  reloadBoxes();
  window.sessionStorage.clear();
  clearSignedLinksCache();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("pointer")
      ? screenNow.touch
      : screenNow.width >= 16 * Number(/([\d.]+)rem/.exec(query)?.[1] ?? 0),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  openAt();
  registerTestMutation(
    lineWrites.files,
    async ({ messageIds }: { messageIds: string[] }) => ({
      ok: true,
      value: messageIds.flatMap((messageId) =>
        Object.values(desk.messages)
          .flat()
          .filter(({ _id }) => _id === messageId)
          .flatMap(({ files }) =>
            files.map((_file, place) => ({
              messageId,
              place,
              url: `https://files.test/${messageId}/${place}`,
              expiresAt: Date.now() + HOUR,
            })),
          ),
      ),
    }),
  );
  registerTestMutation(lineActions.checkLimit, async () => ({
    ok: true,
    value: { room: "ENOUGH", left: 400, needs: 5 },
  }));
}
/** `afterEach`. */
export function closeDesk() {
  stopHistory();
  stopHistory = () => {};
  vi.unstubAllGlobals();
  vi.useRealTimers();
}

/** An answer of the server that the test gives when it wants to. */
export function held<T>() {
  let give!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    give = resolve;
    fail = reject;
  });
  return {
    promise,
    give: (value: T) => act(async () => give(value)),
    fail: () => act(async () => fail(new Error("offline"))),
  };
}

/** Chooses from a menu. What it does comes once the menu has closed. */
export async function chooseFrom(button: string, action: string) {
  await act(async () => {
    fireEvent.keyDown(screen.getByRole("button", { name: button }), {
      key: "Enter",
    });
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
