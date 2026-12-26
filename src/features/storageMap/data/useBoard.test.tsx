import { render, renderHook, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stockBoardRefs } from "@/lib/convex/stockApi";
import { AskAhead } from "./AskAhead";
import { useBoard } from "./useBoard";
import { waitingQueries } from "./waitingQueries";

type Query = FunctionReference<"query">;
type Args = Readonly<Record<string, unknown>>;
const server = vi.hoisted(() => ({
  asked: [] as string[],
  answers: new Map<string, (args: Args) => unknown>(),
}));
const ask = vi.hoisted(() => ({
  one: undefined as unknown as (query: Query, args: Args) => unknown,
}));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/lib/convex/react", async () => {
  const { useMemo } = await import("react");
  return {
    useQuery: (query: Query, args: Args) => ask.one(query, args),
    useQueries: (all: Record<string, { query: Query; args: Args }>) =>
      useMemo(
        () =>
          Object.fromEntries(
            Object.entries(all).map(([key, { query, args }]) => [
              key,
              ask.one(query, args),
            ]),
          ),
        [all],
      ),
  };
});

const AT = { warehouseId: "w1", buildingId: "b1" };
const TODAY = "2027-01-10";
const kept = new Map<string, unknown>();
beforeEach(() => {
  server.asked.length = 0;
  server.answers.clear();
  kept.clear();
  ask.one = (query, args) => {
    const name = getFunctionName(query);
    const key = `${name} ${JSON.stringify(Object.entries(args).sort())}`;
    server.asked.push(key);
    const answer = server.answers.get(name);
    if (!kept.has(key) && answer)
      kept.set(key, { ok: true, requestId: "r1", value: answer(args) });
    return kept.get(key);
  };
});
const asked = () => [...new Set(server.asked)].sort();

describe("the board of a building", () => {
  it("is asked for early with the same questions it asks itself", () => {
    // Another question would be a second answer, which nobody reads.
    const layout = { places: [{ zoneId: "z1" }, { zoneId: "z2" }] };
    server.answers.set("stock/board:layout", () => layout);
    renderHook(() => useBoard(AT.warehouseId, AT.buildingId));
    const board = asked();
    // Five about the building, and one for its stock.
    expect(board).toHaveLength(6);
    ask.one(stockBoardRefs.buildings, { warehouseId: AT.warehouseId });
    for (const { query, args } of Object.values(waitingQueries(AT, TODAY)))
      ask.one(query, args);
    const all = asked();
    server.asked.length = 0;
    render(<AskAhead {...AT} today={TODAY} parts={[["z1", "z2"]]} />);
    expect(asked()).toEqual(all);
  });

  it("does not stop at a question the server refuses", () => {
    ask.one = () => new Error("not here");
    expect(() =>
      render(<AskAhead {...AT} buildingId="gone" today={TODAY} />),
    ).not.toThrow();
  });

  it("reads all products, one part after another", async () => {
    const part = (id: string, next: number | null) => ({
      products: [{ id, name: id }],
      next,
    });
    server.answers.set("stock/board:layout", () => ({ places: [] }));
    server.answers.set("stock/board:products", ({ from }) =>
      from === undefined
        ? part("film", 10)
        : from === 10
          ? part("tea", 20)
          : part("salt", null),
    );
    const { result } = renderHook(() =>
      useBoard(AT.warehouseId, AT.buildingId),
    );
    await waitFor(() =>
      expect(result.current).toMatchObject({
        kind: "ready",
        board: { productsLoading: false },
      }),
    );
    const { current } = result;
    if (current.kind !== "ready") throw new Error("not ready");
    expect([...current.board.products.keys()]).toEqual(["film", "tea", "salt"]);
  });
});
