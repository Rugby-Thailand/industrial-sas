import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as ConvexReact from "convex/react";
import { useConvexAuth } from "convex/react";
import { ConvexClientProvider } from "./ConvexClientProvider";
import { useSessionRetry } from "./SessionRetryContext";
import { EnvironmentProvider } from "./EnvironmentProvider";
import { messagesFor } from "@/i18n/messages";

const state = vi.hoisted(() => ({
  sessionId: "s1" as string | null,
  orgId: "org-a",
  role: "member",
  audience: undefined as string | undefined,
  clients: [] as { close: () => Promise<void> }[],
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
    return { id: state.orgId };
  },
};
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: !!state.sessionId,
    userId: state.sessionId ? "fixture" : null,
    sessionId: state.sessionId,
    orgId: state.orgId,
    orgRole: state.role,
    sessionClaims: { aud: state.audience },
  }),
  useClerk: () => clerk,
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof ConvexReact>()),
  ConvexReactClient: class {
    close = vi.fn(async () => {});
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
const tree = () => (
  <NextIntlClientProvider locale="en" messages={messagesFor("en")}>
    <EnvironmentProvider
      environment={{
        backendConfigured: true,
        identityConfigured: true,
        convexUrl: "https://fixture.convex.cloud",
      }}
    >
      <ConvexClientProvider>
        <Field />
      </ConvexClientProvider>
    </EnvironmentProvider>
  </NextIntlClientProvider>
);
beforeEach(() => {
  state.sessionId = "s1";
  state.orgId = "org-a";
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
it.each(["sign out", "change organization", "change session"])(
  "retires the old client and draft on %s",
  async (change) => {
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
    if (change === "sign out") state.sessionId = null;
    if (change === "change organization") state.orgId = "org-b";
    if (change === "change session") state.sessionId = "s2";
    await act(async () => view.rerender(tree()));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(state.clients.at(-1)).not.toBe(original);
    expect(original.close).toHaveBeenCalledOnce();
  },
);
