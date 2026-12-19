import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useKeptResult } from "./useKeptResult";

type Props = {
  live: { rows: string[] } | undefined;
  scope: string | null;
  request: string;
};
const kept = (initialProps: Props) =>
  renderHook(
    (props: Props) => useKeptResult(props.live, props.scope, props.request),
    { initialProps },
  );

it("keeps the last result, marked stale, while another request loads", () => {
  const first = { rows: ["Acme"] };
  const view = kept({ live: first, scope: "warehouse-1", request: "" });
  expect(view.result.current).toEqual({ data: first, stale: false });

  view.rerender({ live: undefined, scope: "warehouse-1", request: "ac" });
  expect(view.result.current).toEqual({ data: first, stale: true });

  const next = { rows: ["Acme Co"] };
  view.rerender({ live: next, scope: "warehouse-1", request: "ac" });
  expect(view.result.current).toEqual({ data: next, stale: false });
});

it("shows the loading state when the same request loads again", () => {
  const view = kept({ live: { rows: ["Acme"] }, scope: "s", request: "a" });
  view.rerender({ live: undefined, scope: "s", request: "a" });
  expect(view.result.current).toEqual({ data: undefined, stale: false });
});

it.each(["warehouse-2", null])(
  "forgets results across a scope change or denial (%s)",
  (scope) => {
    const view = kept({
      live: { rows: ["Acme"] },
      scope: "warehouse-1",
      request: "",
    });
    view.rerender({ live: undefined, scope, request: "" });
    expect(view.result.current).toEqual({ data: undefined, stale: false });
    view.rerender({ live: undefined, scope: "warehouse-1", request: "a" });
    expect(view.result.current).toEqual({ data: undefined, stale: false });
  },
);

it("settles when each render brings an equal answer in a new object", () => {
  let renders = 0;
  const view = renderHook(
    (props: Props) => {
      renders += 1;
      return useKeptResult(
        props.live && { ...props.live },
        props.scope,
        props.request,
      );
    },
    { initialProps: { live: { rows: ["Acme"] }, scope: "s", request: "" } },
  );
  const settled = renders;
  view.rerender({ live: { rows: ["Acme"] }, scope: "s", request: "" });
  expect(renders).toBe(settled + 1);
  expect(view.result.current.stale).toBe(false);
});
