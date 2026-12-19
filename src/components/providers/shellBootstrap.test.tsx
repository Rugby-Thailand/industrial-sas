import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { failureCodeOf } from "@/lib/convex/ledgerState";
import {
  deniedSection,
  failedSection,
  shellBootstrap,
} from "@tests/fixtures/shell-bootstrap";

import { shellBootstrapRef, useShellSection } from "./shellBootstrap";

const query = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({ useQuery_experimental: query }));

const hrAccess = { ok: true, requestId: "req_hr", value: { permissions: [] } };

beforeEach(() => {
  query.mockReset().mockReturnValue({
    status: "success",
    data: shellBootstrap({ hrAccess }),
  });
});

it("asks every section of the same bootstrap query with the caller's arguments", () => {
  renderHook(() => useShellSection("hrAccess", {}));
  renderHook(() => useShellSection("workspace", { refreshKey: 2 }));
  renderHook(() => useShellSection("aiUsageAccess", "skip"));
  expect(query.mock.calls.map(([options]) => options)).toEqual([
    { query: shellBootstrapRef, args: {} },
    { query: shellBootstrapRef, args: { refreshKey: 2 } },
    { query: shellBootstrapRef, args: "skip" },
  ]);
});

it("answers a section in its standalone query's shape", () => {
  const { result } = renderHook(() => useShellSection("hrAccess", {}));
  expect(result.current).toEqual({ status: "success", data: hrAccess });
  const denied = renderHook(() => useShellSection("workspace", {}));
  expect(denied.result.current).toEqual({
    status: "success",
    data: deniedSection(),
  });
});

it("keeps one answer object while the bootstrap answer is unchanged", () => {
  const data = shellBootstrap({ hrAccess });
  query.mockReturnValue({ status: "success", data });
  const { result, rerender } = renderHook(() =>
    useShellSection("hrAccess", {}),
  );
  const first = result.current;
  query.mockReturnValue({ status: "success", data });
  rerender();
  expect(result.current).toBe(first);
});

it("passes pending and whole-query errors and Home-gate refusals through", () => {
  query.mockReturnValue({ status: "pending" });
  expect(
    renderHook(() => useShellSection("hrAccess", {})).result.current,
  ).toEqual({ status: "pending" });

  const error = new Error("ACTIVE_ORGANIZATION_MISSING");
  query.mockReturnValue({ status: "error", error });
  expect(
    renderHook(() => useShellSection("hrAccess", {})).result.current,
  ).toEqual({ status: "error", error });

  const refused = deniedSection("req_home_gate");
  query.mockReturnValue({ status: "success", data: refused });
  expect(
    renderHook(() => useShellSection("effectiveGrants", {})).result.current,
  ).toEqual({ status: "success", data: refused });
});

it("turns a failed section into an error with the code its query would have thrown", () => {
  query.mockReturnValue({
    status: "success",
    data: shellBootstrap({ aiUsageAccess: failedSection("TENANT_DB_LIMIT") }),
  });
  const { result } = renderHook(() => useShellSection("aiUsageAccess", {}));
  expect(result.current.status).toBe("error");
  expect(
    failureCodeOf((result.current as { status: "error"; error: Error }).error),
  ).toBe("TENANT_DB_LIMIT");
});
