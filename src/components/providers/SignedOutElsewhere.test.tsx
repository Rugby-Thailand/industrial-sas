/** What a tab does when somebody signs out in another one. */
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({
  session: null as { readonly id: string } | null,
  addListener: vi.fn(),
}));
vi.mock("@clerk/nextjs", () => ({ useClerk: () => clerk }));

import { noteEndedSessions } from "@/lib/browser/endedSessions";
import { ASK_AGAIN_MS, SignedOutElsewhere } from "./SignedOutElsewhere";

const asks = vi.fn<() => Promise<unknown>>();
/** The other tab writes it down, and the browser tells this one. */
const endsElsewhere = (id = "mine") =>
  act(async () => {
    noteEndedSessions([id]);
    window.dispatchEvent(
      new StorageEvent("storage", { key: `session-ended:${id}` }),
    );
  });
const isBack = (event = "online") =>
  act(async () => void window.dispatchEvent(new Event(event)));
const isSeen = (state: DocumentVisibilityState) =>
  act(async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Clerk", { handleUnauthenticated: asks });
  window.localStorage.clear();
  clerk.session = { id: "mine" };
  // Clerk finds no session any more.
  asks.mockReset().mockImplementation(async () => void (clerk.session = null));
  clerk.addListener.mockReset().mockReturnValue(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("asks Clerk once when its session was ended", async () => {
  render(<SignedOutElsewhere />);
  await isBack();
  expect(asks).not.toHaveBeenCalled();
  await endsElsewhere();
  expect(asks).toHaveBeenCalledOnce();
  await isBack();
  await isSeen("visible");
  expect(asks).toHaveBeenCalledOnce();
});

it("leaves another session alone", async () => {
  render(<SignedOutElsewhere />);
  await endsElsewhere("somebody-before");
  await isBack("pageshow");
  expect(asks).not.toHaveBeenCalled();
});

it("keeps its page without an answer, and asks again", async () => {
  asks.mockRejectedValueOnce(new Error("offline"));
  asks.mockRejectedValueOnce(new Error("offline"));
  render(<SignedOutElsewhere />);
  await endsElsewhere();
  expect(clerk.session).toEqual({ id: "mine" });
  // The phone says that it is back, or nothing says it.
  await isBack();
  expect(asks).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(ASK_AGAIN_MS));
  expect(asks).toHaveBeenCalledTimes(3);
  expect(clerk.session).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(ASK_AGAIN_MS * 5));
  expect(asks).toHaveBeenCalledTimes(3);
});

it("finds out when it wakes up, without having heard of it", async () => {
  render(<SignedOutElsewhere />);
  noteEndedSessions(["mine"]);
  await isSeen("hidden");
  expect(asks).not.toHaveBeenCalled();
  await isSeen("visible");
  expect(asks).toHaveBeenCalledOnce();
});

it("finds out when its session loads after that", async () => {
  clerk.session = null;
  render(<SignedOutElsewhere />);
  await endsElsewhere();
  expect(asks).not.toHaveBeenCalled();
  clerk.session = { id: "mine" };
  const [[loaded]] = clerk.addListener.mock.calls as [[() => void]];
  await act(async () => loaded());
  expect(asks).toHaveBeenCalledOnce();
});

it("forgets old ones with the next sign-out", () => {
  noteEndedSessions(["long-ago"]);
  vi.advanceTimersByTime(8 * 86_400_000);
  noteEndedSessions(["mine"]);
  expect(Object.keys(window.localStorage)).toEqual(["session-ended:mine"]);
});
