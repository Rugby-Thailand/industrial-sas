import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const answer = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock("@/lib/convex/react", () => ({
  useQuery: () => answer.value,
  useMutation: () => vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({}));

import { useBayChoice } from "./useStationPrint";

it("takes a refusal to read the bays as an answer: none, and print here", () => {
  const { result, rerender } = renderHook(() => useBayChoice("warehouse"));
  expect(result.current.loaded).toBe(false);
  answer.value = { ok: false, requestId: "r1", denial: {} };
  rerender();
  expect(result.current).toMatchObject({
    loaded: true,
    bays: [],
    bay: null,
    station: null,
  });
});
