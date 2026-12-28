import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ConvexReact from "convex/react";
import { useConvexAuth } from "convex/react";
import { ConvexClientProvider, TOKEN_RETRY_MS } from "./ConvexClientProvider";
import { useSessionRetry } from "./SessionRetryContext";
import { EnvironmentProvider } from "./EnvironmentProvider";
import { HUNG_MS } from "@/lib/browser/signalReturn";
import { messagesFor } from "@/i18n/messages";
import { useQuery } from "@/lib/convex/react";
import { makeFunctionReference } from "convex/server";

const state = vi.hoisted(() => ({
  isLoaded: true,
  userId: "fixture" as string | null | undefined,
  sessionId: "s1" as string | null | undefined,
  orgId: "org-a" as string | null | undefined,
  convexUrl: "https://fixture.convex.cloud",
  fieldMounts: 0,
  role: "member",
  audience: undefined as string | undefined,
  clients: [] as { close: () => Promise<void>; warm: Set<object> }[],
  getToken: vi.fn(
    async (_options: unknown): Promise<string | null> => "fixture-token",
  ),
  fetchToken: undefined as
    | undefined
    | ((args: { forceRefreshToken: boolean }) => Promise<string | null>),
}));
const clerk = {
  get session() {
    return state.sessionId
      ? { id: state.sessionId, getToken: state.getToken }
      : null;
  },
  get organization() {
    return state.orgId ? { id: state.orgId } : null;
  },
};
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    isLoaded: state.isLoaded,
    isSignedIn: state.isLoaded ? !!state.sessionId : undefined,
    userId: state.isLoaded
      ? state.sessionId
        ? state.userId
        : null
      : undefined,
    sessionId: state.isLoaded ? state.sessionId : undefined,
    orgId: state.isLoaded ? state.orgId : undefined,
    orgRole: state.isLoaded ? state.role : undefined,
    sessionClaims: state.isLoaded ? { aud: state.audience } : undefined,
  }),
  useClerk: () => clerk,
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof ConvexReact>()),
  ConvexReactClient: class {
    close = vi.fn(async () => {});
    // Open query subscriptions on this client, one entry per subscriber.
    warm = new Set<object>();
    watchQuery() {
      return {
        onUpdate: () => {
          const subscription = {};
          this.warm.add(subscription);
          return () => this.warm.delete(subscription);
        },
        localQueryResult: () => undefined,
      };
    }
    clearAuth() {}
    setAuth(
      fetchToken: NonNullable<typeof state.fetchToken>,
      confirm: (ok: boolean) => void,
    ) {
      state.fetchToken = fetchToken;
      void fetchToken({ forceRefreshToken: false }).then((token) =>
        confirm(!!token),
      );
    }
    constructor() {
      state.clients.push(this);
    }
  },
}));
function Field() {
  const [text, setText] = useState("");
  const retry = useSessionRetry();
  const { isAuthenticated, isLoading } = useConvexAuth();
  useEffect(() => {
    state.fieldMounts += 1;
  }, []);
  return (
    <>
      <output>
        {isLoading ? "loading" : isAuthenticated ? "ready" : "disconnected"}
      </output>
      <button onClick={retry}>Retry</button>
      <input
        aria-label="Draft"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
    </>
  );
}
const customers = makeFunctionReference<"query", { search: string }>(
  "customers/list:page",
);
function CustomerPage() {
  useQuery(customers, { search: "" });
  return <p>Customers</p>;
}
function Pages() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(!open)}>Navigate</button>
      {open && <CustomerPage />}
    </>
  );
}
const tree = (page: ReactNode = <Field />) => (
  <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
    <EnvironmentProvider
      environment={{
        backendConfigured: true,
        identityConfigured: true,
        convexUrl: state.convexUrl,
      }}
    >
      <ConvexClientProvider>{page}</ConvexClientProvider>
    </EnvironmentProvider>
  </NextIntlClientProvider>
);
beforeEach(() => {
  state.isLoaded = true;
  state.userId = "fixture";
  state.sessionId = "s1";
  state.orgId = "org-a";
  state.convexUrl = "https://fixture.convex.cloud";
  state.fieldMounts = 0;
  state.getToken.mockReset().mockResolvedValue("fixture-token");
  state.audience = undefined;
  state.clients.length = 0;
  state.fetchToken = undefined;
});
afterEach(() => vi.restoreAllMocks());
it.each(["online", "visibilitychange", "Retry"])(
  "recovers a failed token through %s",
  async (trigger) => {
    state.getToken.mockRejectedValueOnce(new Error("offline"));
    render(tree());
    await screen.findByText("disconnected");
    if (trigger === "Retry")
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    else
      act(() => {
        (trigger === "online" ? window : document).dispatchEvent(
          new Event(trigger),
        );
      });
    await screen.findByText("ready");
    expect(state.getToken).toHaveBeenCalledTimes(2);
    expect(state.getToken).toHaveBeenLastCalledWith({
      organizationId: "org-a",
      template: "convex",
      skipCache: true,
    });
    act(() => window.dispatchEvent(new Event("online")));
    expect(state.getToken).toHaveBeenCalledTimes(2);
  },
);
it("recovers when the browser returns online before the pending token request fails", async () => {
  let rejectToken!: (error: Error) => void;
  state.getToken.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectToken = reject;
      }),
  );
  render(tree());
  await waitFor(() => expect(state.getToken).toHaveBeenCalledOnce());
  act(() => window.dispatchEvent(new Event("online")));
  expect(state.getToken).toHaveBeenCalledOnce();
  await act(async () => rejectToken(new Error("offline request failed")));
  await screen.findByText("ready");
  expect(state.getToken).toHaveBeenCalledTimes(2);
});

it("keeps a failed identity within the automatic return-event budget", async () => {
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  state.getToken.mockResolvedValue(null);
  render(tree());
  await screen.findByText("disconnected");
  for (let i = 0; i < 5; i++) {
    now += 6000;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
  }
  expect(state.getToken).toHaveBeenCalledTimes(4);
  state.getToken.mockResolvedValue("fixture-token");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("ready");
  expect(state.getToken).toHaveBeenCalledTimes(5);
});
describe("a token that cannot be renewed", () => {
  const failed = (more: object = {}) =>
    Object.assign(new Error("Network error at https://clerk"), more);
  // As it comes from Clerk's own script: not the class of the package.
  const noSignal = () => failed({ code: "clerk_offline" });
  const renew = () => state.fetchToken!({ forceRefreshToken: true });
  const isOpen = () => expect(screen.getByText("ready")).toBeInTheDocument();
  const open = async () => {
    const view = render(tree());
    await screen.findByText("ready");
    return view;
  };
  const saysOnline = () =>
    act(() => void window.dispatchEvent(new Event("online")));
  afterEach(() => vi.useRealTimers());

  it.each([
    ["the browser knows that it is offline", noSignal()],
    ["the network fails and the browser does not know", failed()],
    ["a request takes too long", failed({ code: "network_error" })],
    ["the answer is a 408", failed({ status: 408 })],
    ["there were too many requests", failed({ status: 429 })],
    ["Clerk has an error", failed({ status: 500 })],
    ["Clerk is not there", failed({ status: 503 })],
    ["nothing says what it was", "?"],
  ])("keeps the open page and asks again when %s", async (_, error) => {
    await open();
    state.getToken.mockRejectedValueOnce(error);
    const answered = vi.fn();
    const renewed = renew().then(answered);
    await waitFor(() => expect(state.getToken).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(answered).not.toHaveBeenCalled();
    isOpen();
    saysOnline();
    await renewed;
    expect(answered).toHaveBeenCalledWith("fixture-token");
    isOpen();
  });

  it.each([400, 401, 403, 404, 422])(
    "takes an answer of Clerk with a %s for a no",
    async (status) => {
      await open();
      state.getToken.mockRejectedValueOnce(failed({ status }));
      await expect(renew()).resolves.toBeNull();
      expect(state.getToken).toHaveBeenCalledTimes(2);
    },
  );

  it("asks again after a while where the browser does not notice", async () => {
    await open();
    vi.useFakeTimers();
    state.getToken
      .mockRejectedValueOnce(failed())
      .mockRejectedValueOnce(failed());
    const renewed = renew();
    await vi.advanceTimersByTimeAsync(TOKEN_RETRY_MS);
    expect(state.getToken).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(TOKEN_RETRY_MS);
    await expect(renewed).resolves.toBe("fixture-token");
  });

  it("does not wait for a request that hangs once the signal is back", async () => {
    await open();
    vi.useFakeTimers();
    state.getToken.mockReturnValueOnce(new Promise(() => {}));
    const renewed = renew();
    await vi.advanceTimersByTimeAsync(HUNG_MS - 1);
    // It may still be answered, so there is no second one.
    saysOnline();
    await vi.advanceTimersByTimeAsync(1);
    expect(state.getToken).toHaveBeenCalledTimes(2);
    saysOnline();
    await expect(renewed).resolves.toBe("fixture-token");
    expect(state.getToken).toHaveBeenCalledTimes(3);
  });

  it("asks Clerk once for all who wait", async () => {
    await open();
    state.getToken.mockRejectedValueOnce(failed());
    const both = [renew(), renew()];
    await waitFor(() => expect(state.getToken).toHaveBeenCalledTimes(2));
    await act(async () => {});
    both.push(renew());
    saysOnline();
    await expect(Promise.all(both)).resolves.toEqual(
      both.map(() => "fixture-token"),
    );
    expect(state.getToken).toHaveBeenCalledTimes(3);
    await renew();
    expect(state.getToken).toHaveBeenCalledTimes(4);
  });

  it.each(["signed out", "gone to another organization"])(
    "gives no token to a person who has %s meanwhile",
    async (what) => {
      const view = await open();
      state.getToken.mockRejectedValueOnce(noSignal());
      const renewed = renew();
      await waitFor(() => expect(state.getToken).toHaveBeenCalledTimes(2));
      if (what === "signed out") state.sessionId = null;
      state.orgId = what === "signed out" ? null : "org-b";
      await act(async () => view.rerender(tree()));
      const asked = state.getToken.mock.calls.length;
      saysOnline();
      await expect(renewed).resolves.toBeNull();
      expect(state.getToken).toHaveBeenCalledTimes(asked);
    },
  );

  it("still offers to connect again where the first token does not come", async () => {
    state.getToken.mockRejectedValueOnce(failed());
    render(tree());
    await screen.findByText("disconnected");
  });
});

it("reuses the initial warming client without remounting children when Clerk finishes loading", async () => {
  state.isLoaded = false;
  state.sessionId = undefined;
  state.userId = undefined;
  state.orgId = undefined;

  const view = render(tree());
  expect(screen.getByText("loading")).toBeInTheDocument();
  expect(state.clients).toHaveLength(1);
  expect(state.fieldMounts).toBe(1);
  const initialClient = state.clients[0]!;

  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Cold-start draft" },
  });

  state.isLoaded = true;
  state.sessionId = "s1";
  state.userId = "user-1";
  state.orgId = "org-a";
  await act(async () => view.rerender(tree()));

  await screen.findByText("ready");
  expect(state.clients).toHaveLength(1);
  expect(state.clients[0]).toBe(initialClient);
  expect(initialClient.close).not.toHaveBeenCalled();
  expect(state.fieldMounts).toBe(1);
  expect(screen.getByRole("textbox")).toHaveValue("Cold-start draft");
  expect(state.getToken).toHaveBeenCalledOnce();

  state.orgId = "org-b";
  await act(async () => view.rerender(tree()));
  expect(state.clients).toHaveLength(2);
  expect(state.clients[1]).not.toBe(initialClient);
  expect(initialClient.close).toHaveBeenCalledOnce();
  expect(state.fieldMounts).toBe(2);
  expect(screen.getByRole("textbox")).toHaveValue("");
});

it.each([
  "sign out",
  "change organization",
  "change user",
  "change session",
  "change url",
])("retires the old client and draft on %s", async (change) => {
  state.audience = "convex";
  const view = render(tree());
  await waitFor(() =>
    expect(state.getToken).toHaveBeenCalledWith({
      organizationId: "org-a",
      skipCache: false,
    }),
  );
  const original = state.clients[0]!;
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Private draft" },
  });
  if (change === "sign out") {
    state.sessionId = null;
    state.orgId = null;
  }
  if (change === "change organization") state.orgId = "org-b";
  if (change === "change user") state.userId = "user-2";
  if (change === "change session") state.sessionId = "s2";
  if (change === "change url") state.convexUrl = "https://other.convex.cloud";
  await act(async () => view.rerender(tree()));
  expect(screen.getByRole("textbox")).toHaveValue("");
  expect(state.clients.at(-1)).not.toBe(original);
  expect(original.close).toHaveBeenCalledOnce();
  expect(state.fieldMounts).toBe(2);
});

it.each(["sign out", "change organization", "change user"])(
  "keeps a page's queries warm only on its own client and ends them on %s",
  async (change) => {
    const view = render(tree(<Pages />));
    await waitFor(() => expect(state.getToken).toHaveBeenCalled());
    const original = state.clients[0]!;
    // The page's own subscription and the keep-alive's.
    expect(original.warm.size).toBe(2);

    // Leaving the page keeps its query subscribed on this client.
    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    expect(screen.queryByText("Customers")).not.toBeInTheDocument();
    expect(original.warm.size).toBe(1);

    if (change === "sign out") {
      state.sessionId = null;
      state.orgId = null;
    }
    if (change === "change organization") state.orgId = "org-b";
    if (change === "change user") state.userId = "user-2";
    await act(async () => view.rerender(tree(<Pages />)));

    const next = state.clients.at(-1)!;
    expect(next).not.toBe(original);
    expect(original.close).toHaveBeenCalledOnce();
    expect(original.warm.size).toBe(0);
    // The remounted page subscribes afresh on the new client.
    expect(screen.getByText("Customers")).toBeInTheDocument();
    expect(next.warm.size).toBe(2);
  },
);
