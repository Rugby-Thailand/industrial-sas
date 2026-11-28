import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { updateBrowserQuery } from "@/lib/browser/history";
import { useWorkflowStep } from "./useWorkflowStep";

it("keeps the latest query and hash when an invalidated foreground's native Back is delayed", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/th/finished-goods/scan/records?source=keep#original",
  );
  const stop = trackAppHistory();
  const view = renderHook(
    ({ available }) => useWorkflowStep("picker", "records:scope", available),
    { initialProps: { available: true } },
  );
  const nativeBack = window.history.back.bind(window.history);
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  try {
    act(() => view.result.current.enter());
    expect(view.result.current.active).toBe(true);
    act(() => updateBrowserQuery((query) => query.set("search", "F")));
    view.rerender({ available: false });
    await waitFor(() => expect(back).toHaveBeenCalledOnce());
    act(() =>
      updateBrowserQuery((query) => query.set("search", "FO00"), {
        hash: "#latest",
      }),
    );
    act(() => nativeBack());
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).has("picker")).toBe(
        false,
      ),
    );
    expect(window.location.pathname).toBe("/th/finished-goods/scan/records");
    expect(new URLSearchParams(window.location.search).get("search")).toBe(
      "FO00",
    );
    expect(new URLSearchParams(window.location.search).get("source")).toBe(
      "keep",
    );
    expect(window.location.hash).toBe("#latest");
    expect(window.history.state.appNavigationIndex).toBe(0);
  } finally {
    view.unmount();
    back.mockRestore();
    stop();
  }
});

it("a copied foreground URL owns no step, so the next open creates a real entry", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/no-such?from=mail&overlayCopied=1#top",
  );
  const stop = trackAppHistory();
  const view = renderHook(() =>
    useWorkflowStep("overlayCopied", "foreground:copied", true),
  );
  try {
    expect(view.result.current.active).toBe(false);
    await waitFor(() => expect(window.location.search).toBe("?from=mail"));
    expect(window.location.hash).toBe("#top");
    act(() => view.result.current.enter());
    await waitFor(() => expect(view.result.current.active).toBe(true));
    expect(window.history.state.appNavigationIndex).toBe(1);
    expect(window.history.state.overlayCopiedOriginIndex).toBe(0);
  } finally {
    view.unmount();
    stop();
  }
});

it("another document's foreground entry is consumed on Forward even when its key has a live controller", async () => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/no-such");
  const stop = trackAppHistory();
  const view = renderHook(() =>
    useWorkflowStep("overlayForeign", "foreground:foreign", true),
  );
  const go = vi.spyOn(window.history, "go").mockImplementation(() => {});
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  try {
    act(() => {
      // Forward lands on an entry an earlier document wrote with the same key.
      window.history.replaceState(
        {
          appNavigationIndex: 1,
          overlayForeignOrigin: "foreground:foreign",
          overlayForeignOriginIndex: 0,
          overlayForeignEntry: "earlierdoc.1:1",
        },
        "",
        "/en/no-such?overlayForeign=1",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(view.result.current.active).toBe(false);
    // Its mounted controller consumes it once; the tracker leaves it alone.
    await waitFor(() => expect(back).toHaveBeenCalledOnce());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(back).toHaveBeenCalledOnce();
    expect(go).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    go.mockRestore();
    back.mockRestore();
    stop();
  }
});

it("an open foreground keeps an earlier document's entry for its step after a reload", async () => {
  window.history.replaceState(
    {
      appNavigationIndex: 1,
      overlayKept: "foreground:kept",
      overlayKeptOrigin: "foreground:kept",
      overlayKeptOriginIndex: 0,
      overlayKeptEntry: "earlierdoc.1:1",
    },
    "",
    "/en/batch?overlayKept=1",
  );
  const stop = trackAppHistory();
  const go = vi.spyOn(window.history, "go").mockImplementation(() => {});
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  const view = renderHook(() =>
    useWorkflowStep("overlayKept", "foreground:kept", true, undefined, {
      open: true,
    }),
  );
  try {
    expect(view.result.current.active).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(go).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    expect(view.result.current.active).toBe(true);
  } finally {
    view.unmount();
    go.mockRestore();
    back.mockRestore();
    stop();
  }
});
