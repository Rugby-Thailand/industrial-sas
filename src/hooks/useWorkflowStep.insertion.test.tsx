import { act, render, renderHook, waitFor } from "@testing-library/react";
import { useInsertionEffect, useSyncExternalStore } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  subscribeHistoryChanges,
  trackAppHistory,
} from "@/lib/browser/appHistory";
import { useWorkflowStep } from "./useWorkflowStep";

const PAGE = "/th/finished-goods/dashboard";
const INSERTION_ERROR = "useInsertionEffect must not schedule updates.";

/**
 * Next's router writes the committed URL from an insertion effect
 * (`HistoryUpdater`). History readers must not schedule a React update
 * from inside it.
 */
function useRouterWrite(write: (() => void) | null) {
  useInsertionEffect(() => {
    write?.();
  }, [write]);
}

function Router({ write }: { readonly write: (() => void) | null }) {
  useRouterWrite(write);
  return null;
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  vi.restoreAllMocks();
});

/** React's dev error for an update scheduled inside an insertion effect. */
const insertionErrors = (error: { mock: { calls: unknown[][] } }) =>
  error.mock.calls.filter((call) => String(call[0]).includes(INSERTION_ERROR));

it("rechecks a step after a history write made in an insertion effect", async () => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", PAGE);
  stop = trackAppHistory();
  const error = vi.spyOn(console, "error");
  const hook = renderHook<
    ReturnType<typeof useWorkflowStep>,
    { readonly write: (() => void) | null }
  >(
    ({ write }) => {
      const step = useWorkflowStep("overlayInsert", "foreground:insert", true);
      useRouterWrite(write);
      return step;
    },
    { initialProps: { write: null } },
  );
  act(() => hook.result.current.enter());
  expect(hook.result.current.active).toBe(true);
  // The router commits a URL without the step's entry.
  hook.rerender({
    write: () =>
      window.history.replaceState({ ...window.history.state }, "", PAGE),
  });
  await waitFor(() => expect(hook.result.current.active).toBe(false));
  expect(insertionErrors(error)).toEqual([]);
});

it("updates a location reader after a router push made in an insertion effect", async () => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", PAGE);
  stop = trackAppHistory();
  const error = vi.spyOn(console, "error");
  const path = () => window.location.pathname;
  function Reader({ write }: { readonly write: (() => void) | null }) {
    const href = useSyncExternalStore(subscribeHistoryChanges, path, path);
    return (
      <>
        <output>{href}</output>
        <Router write={write} />
      </>
    );
  }
  const view = render(<Reader write={null} />);
  view.rerender(
    <Reader
      write={() => window.history.pushState({}, "", "/th/finished-goods")}
    />,
  );
  await waitFor(() =>
    expect(view.container.querySelector("output")).toHaveTextContent(
      "/th/finished-goods",
    ),
  );
  expect(view.container.querySelector("output")).not.toHaveTextContent(
    "dashboard",
  );
  expect(insertionErrors(error)).toEqual([]);
});
