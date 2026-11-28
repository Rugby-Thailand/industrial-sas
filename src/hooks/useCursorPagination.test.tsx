import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearCursorPositions,
  useCursorPagination,
} from "./useCursorPagination";

beforeEach(clearCursorPositions);
describe("cursor navigation", () => {
  it("restores detail-return position but resets when criteria change", () => {
    const first = renderHook(() =>
      useCursorPagination({
        scope: "user:warehouse:products",
        criteria: { search: "" },
      }),
    );
    act(() => first.result.current.next("next-cursor"));
    first.unmount();
    const second = renderHook(
      ({ search }) =>
        useCursorPagination({
          scope: "user:warehouse:products",
          criteria: { search },
        }),
      { initialProps: { search: "" } },
    );
    expect(second.result.current.page).toBe(2);
    expect(second.result.current.cursor).toBe("next-cursor");
    second.rerender({ search: "late match" });
    expect(second.result.current.page).toBe(1);
    expect(second.result.current.cursor).toBeNull();
  });
  it("resets page size and isolates warehouse and actor positions", () => {
    const hook = renderHook(
      ({ scope }) => useCursorPagination({ scope, criteria: {} }),
      { initialProps: { scope: "user-a:warehouse-a" } },
    );
    act(() => hook.result.current.next("private-cursor"));
    act(() => hook.result.current.setPageSize(50));
    expect(hook.result.current.page).toBe(1);
    expect(hook.result.current.pageSize).toBe(50);
    act(() => hook.result.current.next("another-cursor"));
    hook.rerender({ scope: "user-b:warehouse-a" });
    expect(hook.result.current.cursor).toBeNull();
    expect(hook.result.current.pageSize).toBe(20);
  });
  it("uses recorded cursors for previous and replaces obsolete forward history", () => {
    const hook = renderHook(() =>
      useCursorPagination({ scope: "x", criteria: {} }),
    );
    act(() => hook.result.current.next("two"));
    act(() => hook.result.current.next("three"));
    act(() => hook.result.current.previous());
    expect(hook.result.current.cursor).toBe("two");
    act(() => hook.result.current.next("new-three"));
    expect(hook.result.current.cursor).toBe("new-three");
  });
});

it("keeps Next available beyond 10,000 records", () => {
  const hook = renderHook(() =>
    useCursorPagination({ scope: "large", criteria: {} }),
  );
  for (let page = 2; page <= 503; page++)
    act(() => hook.result.current.next(`cursor-${page}`));
  expect(hook.result.current.page).toBe(503);
  expect(hook.result.current.cursor).toBe("cursor-503");
  act(() => hook.result.current.reset());
  expect(hook.result.current.page).toBe(1);
});

it("restores the recorded cursor from browser history", () => {
  const hook = renderHook(
    ({ search }) =>
      useCursorPagination({ scope: "history", criteria: { search } }),
    { initialProps: { search: "first" } },
  );
  act(() => hook.result.current.next("page-two"));
  const saved = window.history.state;
  hook.rerender({ search: "other" });
  expect(hook.result.current.page).toBe(1);
  act(() => {
    window.history.replaceState(saved, "", window.location.href);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  hook.rerender({ search: "first" });
  expect(hook.result.current.cursor).toBe("page-two");
  expect(hook.result.current.page).toBe(2);
});

it("preserves Next router state without scheduling an unchanged URL restore", () => {
  const tree = { tree: ["finished-goods"] };
  window.history.replaceState(
    { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: tree },
    "",
    "/finished-goods",
  );
  const replace = vi.spyOn(window.history, "replaceState");
  const hook = renderHook(() =>
    useCursorPagination({ scope: "next-history", criteria: {} }),
  );
  act(() => hook.result.current.next("next-page"));
  expect(replace).toHaveBeenLastCalledWith(
    expect.objectContaining({
      __NA: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: tree,
    }),
    "",
  );
  expect(window.location.pathname).toBe("/finished-goods");
  replace.mockRestore();
});

it("restores concurrent list and selector positions after a cold restart", () => {
  const usePagers = () =>
    [
      useCursorPagination({ scope: "actor:employees", criteria: {} }),
      useCursorPagination({ scope: "actor:account", criteria: {} }),
      useCursorPagination({ scope: "actor:supervisor", criteria: {} }),
    ] as const;
  const first = renderHook(usePagers);
  act(() => first.result.current[0].next("employees-two"));
  act(() => first.result.current[1].next("accounts-two"));
  act(() => first.result.current[2].next("supervisors-two"));
  act(() => first.result.current[2].next("supervisors-three"));
  const saved = window.history.state;
  first.unmount();
  clearCursorPositions();
  window.history.replaceState(saved, "");
  const restored = renderHook(usePagers);
  expect(
    restored.result.current.map(({ cursor, page }) => ({ cursor, page })),
  ).toEqual([
    { cursor: "employees-two", page: 2 },
    { cursor: "accounts-two", page: 2 },
    { cursor: "supervisors-three", page: 3 },
  ]);
  const otherActor = renderHook(() =>
    useCursorPagination({ scope: "other:employees", criteria: {} }),
  );
  expect(otherActor.result.current.cursor).toBeNull();
});

it("bounds persisted scopes and clears them on identity reset", () => {
  const hook = renderHook(
    ({ scope }) => useCursorPagination({ scope, criteria: {} }),
    {
      initialProps: { scope: "scope-0" },
    },
  );
  for (let index = 0; index < 25; index++) {
    hook.rerender({ scope: `scope-${index}` });
    act(() => hook.result.current.next(`cursor-${index}`));
  }
  const entries = window.history.state.cataloguePaginationScopes;
  expect(entries).toHaveLength(24);
  expect(entries[0].scope).toBe("scope-1");
  expect(entries.at(-1).scope).toBe("scope-24");
  clearCursorPositions();
  expect(window.history.state.cataloguePaginationScopes).toBeUndefined();
  expect(window.history.state.cataloguePagination).toBeUndefined();
});

it("reads legacy history entries and preserves them when another scope is saved", () => {
  window.history.replaceState(
    {
      cataloguePagination: {
        scope: "legacy",
        value: {
          criteria: "{}",
          size: 50,
          cursors: [null, "legacy-two"],
          index: 1,
          offset: 0,
        },
      },
    },
    "",
  );
  const legacy = renderHook(() =>
    useCursorPagination({ scope: "legacy", criteria: {} }),
  );
  expect(legacy.result.current.cursor).toBe("legacy-two");
  expect(legacy.result.current.pageSize).toBe(50);
  const other = renderHook(() =>
    useCursorPagination({ scope: "other", criteria: {} }),
  );
  act(() => other.result.current.next("other-two"));
  expect(
    window.history.state.cataloguePaginationScopes.map(
      (entry: { scope: string }) => entry.scope,
    ),
  ).toEqual(["legacy", "other"]);
});

describe("remembered page size", () => {
  const listeners = new Set<() => void>();
  let wideNow = true;
  beforeEach(() => {
    localStorage.clear();
    listeners.clear();
    wideNow = true;
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          get matches() {
            return query.includes("min-width") && wideNow;
          },
          media: query,
          addEventListener: (_: string, listener: () => void) =>
            listeners.add(listener),
          removeEventListener: (_: string, listener: () => void) =>
            listeners.delete(listener),
        }) as unknown as MediaQueryList,
    );
  });
  const resize = (wide: boolean) =>
    act(() => {
      wideNow = wide;
      for (const listener of [...listeners]) listener();
    });
  const list = "customers:null:anonymous";
  const mount = (criteria: unknown = {}) =>
    renderHook(() =>
      useCursorPagination({ scope: list, criteria, rememberSizeAs: list }),
    );

  it("rescopes size and cursor by viewport class on a live change and on remount without clearing cached positions", () => {
    const hook = mount();
    act(() => hook.result.current.setPageSize(50));
    act(() => hook.result.current.next("wide-2"));
    expect(hook.result.current.page).toBe(2);

    resize(false);
    expect(hook.result.current.pageSize).toBe(20);
    expect(hook.result.current.cursor).toBeNull();
    expect(hook.result.current.page).toBe(1);
    act(() => hook.result.current.setPageSize(100));
    act(() => hook.result.current.next("compact-2"));

    resize(true);
    expect(hook.result.current.pageSize).toBe(50);
    expect(hook.result.current.cursor).toBe("wide-2");
    hook.unmount();

    // No clearCursorPositions(): the cached wide position must not leak.
    resize(false);
    const again = mount();
    expect(again.result.current.pageSize).toBe(100);
    expect(again.result.current.cursor).toBe("compact-2");
    again.unmount();
    resize(true);
    const wideAgain = mount();
    expect(wideAgain.result.current.pageSize).toBe(50);
    expect(wideAgain.result.current.cursor).toBe("wide-2");
  });

  it("starts changed criteria at page 1 with the class's saved size", () => {
    localStorage.setItem(`yongkit.pageSize.v1:${list}:wide`, "50");
    const hook = mount({ search: "shared link criteria" });
    expect(hook.result.current.pageSize).toBe(50);
    expect(hook.result.current.page).toBe(1);
    expect(hook.result.current.cursor).toBeNull();
  });

  it("falls back from an unsupported saved size and ignores lists that did not opt in", () => {
    localStorage.setItem(`yongkit.pageSize.v1:${list}:wide`, "37");
    const fallback = mount();
    expect(fallback.result.current.pageSize).toBe(20);
    fallback.unmount();

    const plain = renderHook(() =>
      useCursorPagination({ scope: "pallet-moves:wh:p1", criteria: {} }),
    );
    act(() => plain.result.current.setPageSize(100));
    resize(false);
    // A list that did not opt in keeps one position across viewport classes.
    expect(plain.result.current.pageSize).toBe(100);
    expect(
      Object.keys(localStorage).filter((key) => key.includes("pageSize")),
    ).toEqual([`yongkit.pageSize.v1:${list}:wide`]);
  });

  it("keeps another member's size separate", () => {
    localStorage.setItem(
      "yongkit.pageSize.v1:customers:org-a:user-a:wide",
      "100",
    );
    const other = renderHook(() =>
      useCursorPagination({
        scope: "customers:org-a:user-b",
        criteria: {},
        rememberSizeAs: "customers:org-a:user-b",
      }),
    );
    expect(other.result.current.pageSize).toBe(20);
  });
});
