import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { useCatalogueUrlState } from "./useCatalogueUrlState";

type View = { readonly sort: string };
const codec = {
  decode: (encoded: string | null): View => ({ sort: encoded ?? "name" }),
  encode: (view: View) => (view.sort === "name" ? null : view.sort),
  readPreference: (value: unknown): View => ({
    sort: typeof value === "string" ? value : "name",
  }),
  writePreference: (view: View) => view.sort,
};
const options = {
  parameter: "v",
  scopeField: "testViewScope",
  event: "test-view",
  codec,
};
const SCOPE = "test-view";

let stop: (() => void) | undefined;
beforeEach(() => {
  localStorage.clear();
  // This browser remembers sorting by date; the menu link carries nothing.
  localStorage.setItem(SCOPE, JSON.stringify("date"));
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/home");
  window.history.pushState(
    { appNavigationIndex: 1 },
    "",
    "/en/things?other=keep#top",
  );
  stop = trackAppHistory();
});
afterEach(() => stop?.());

it.each(["push", "replace"] as const)(
  "shows remembered preferences under a bare link and leaves the link alone by default (%s)",
  async (history) => {
    const hook = renderHook(() =>
      useCatalogueUrlState(SCOPE, { ...options, history }),
    );
    expect(hook.result.current.state).toEqual({ sort: "date" });
    // Give a deferred write its chance: none comes.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(location.search).toBe("?other=keep");
    expect(location.hash).toBe("#top");
  },
);

it("writes remembered preferences into the current entry when the page asks", async () => {
  const entries = window.history.length;
  const hook = renderHook(() =>
    useCatalogueUrlState(SCOPE, {
      ...options,
      history: "replace",
      linkRemembered: true,
    }),
  );
  expect(hook.result.current.state).toEqual({ sort: "date" });
  await waitFor(() => expect(location.search).toBe("?other=keep&v=date"));
  expect(location.hash).toBe("#top");
  expect(window.history.length).toBe(entries);
  expect(window.history.state).toMatchObject({
    appNavigationIndex: 1,
    testViewScope: SCOPE,
  });
  expect(hook.result.current.state).toEqual({ sort: "date" });
});

it("writes nothing when nothing is remembered", async () => {
  localStorage.clear();
  renderHook(() =>
    useCatalogueUrlState(SCOPE, {
      ...options,
      history: "replace",
      linkRemembered: true,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(location.search).toBe("?other=keep");
  expect(window.history.state).not.toHaveProperty("testViewScope");
});
