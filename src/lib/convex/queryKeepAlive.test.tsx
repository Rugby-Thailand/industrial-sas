import { act, cleanup, render, screen } from "@testing-library/react";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { getFunctionName, makeFunctionReference } from "convex/server";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KEEP_WARM_MS,
  QueryKeepAlive,
  QueryKeepAliveContext,
  queryKey,
} from "./queryKeepAlive";
import { useQuery } from "./useQuery";

vi.unmock("convex/react");

type Operation =
  | { type: "Add"; queryId: number; udfPath: string; args: object[] }
  | { type: "Remove"; queryId: number };

class QuerySocket {
  static connection: QuerySocket;
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (message: { data: string }) => void;
  operations: Operation[] = [];
  private requestedVersion = 0;
  private appliedVersion = { querySet: 0, identity: 0, ts: "AAAAAAAAAAA=" };

  constructor() {
    QuerySocket.connection = this;
  }

  send(data: string) {
    const message = JSON.parse(data);
    if (message.type === "ModifyQuerySet") {
      this.operations.push(...message.modifications);
      this.requestedVersion = message.newVersion;
    }
  }

  close() {
    this.onclose?.();
  }

  respond(operations: Operation[], value: string) {
    const endVersion = {
      ...this.appliedVersion,
      querySet: this.requestedVersion,
    };
    this.onmessage?.({
      data: JSON.stringify({
        type: "Transition",
        startVersion: this.appliedVersion,
        endVersion,
        modifications: operations.map((operation) =>
          operation.type === "Add"
            ? {
                type: "QueryUpdated",
                queryId: operation.queryId,
                value,
                logLines: [],
                journal: null,
              }
            : { type: "QueryRemoved", queryId: operation.queryId },
        ),
      }),
    });
    this.appliedVersion = endVersion;
  }

  ping() {
    this.onmessage?.({ data: JSON.stringify({ type: "Ping" }) });
  }

  types() {
    return this.operations.map(({ type }) => type);
  }
}

/** Lets time pass with a healthy connection, as the server pings it. */
function wait(socket: QuerySocket, ms: number) {
  for (let left = ms; left > 0; left -= 20_000) {
    act(() => {
      vi.advanceTimersByTime(Math.min(20_000, left));
    });
    act(() => socket.ping());
  }
}

const customers = makeFunctionReference<"query", { search: string }, string>(
  "customers/list:page",
);

function CustomerPage({ search }: { search: string }) {
  const page = useQuery(customers, { search });
  return page === undefined ? <p>Skeleton</p> : <output>{page}</output>;
}

function App({ initialSearch = "" }: { initialSearch?: string }) {
  const [route, setRoute] = useState<"customers" | "detail">("customers");
  const [search, setSearch] = useState(initialSearch);
  return (
    <>
      <button onClick={() => setRoute("detail")}>Open</button>
      <button onClick={() => setRoute("customers")}>Back</button>
      <button onClick={() => setSearch("acme")}>Search</button>
      {route === "customers" ? <CustomerPage search={search} /> : <p>Detail</p>}
    </>
  );
}

const clients: ConvexReactClient[] = [];
function connect() {
  const client = new ConvexReactClient("https://keep-alive.convex.cloud", {
    webSocketConstructor: QuerySocket as unknown as typeof WebSocket,
    unsavedChangesWarning: false,
  });
  clients.push(client);
  const keepAlive = new QueryKeepAlive(client);
  const socket = () => QuerySocket.connection;
  return { client, keepAlive, socket };
}

function mount({ client, keepAlive }: ReturnType<typeof connect>) {
  return render(
    <ConvexProvider client={client}>
      <QueryKeepAliveContext.Provider value={keepAlive}>
        <App />
      </QueryKeepAliveContext.Provider>
    </ConvexProvider>,
  );
}

function click(name: string) {
  act(() => screen.getByRole("button", { name }).click());
}

function loadFirstPage(session: ReturnType<typeof connect>) {
  mount(session);
  const socket = session.socket();
  act(() => socket.onopen?.());
  expect(screen.getByText("Skeleton")).toBeInTheDocument();
  const added = socket.operations.splice(0);
  expect(added.map(({ type }) => type)).toEqual(["Add"]);
  act(() => socket.respond(added, "Acme, Beta"));
  expect(screen.getByRole("status")).toHaveTextContent("Acme, Beta");
  return { socket, added };
}

afterEach(async () => {
  cleanup();
  for (const client of clients.splice(0)) await client.close();
  vi.useRealTimers();
});

describe("Back within the keep-alive window", () => {
  it("renders the page's last result at once, with no skeleton and no new request", () => {
    vi.useFakeTimers();
    const session = connect();
    const { socket, added } = loadFirstPage(session);

    click("Open");
    expect(screen.getByText("Detail")).toBeInTheDocument();
    wait(socket, KEEP_WARM_MS - 1);
    expect(socket.operations).toEqual([]);
    expect(session.keepAlive.idle).toBe(1);

    click("Back");
    expect(screen.queryByText("Skeleton")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Acme, Beta");
    expect(socket.operations).toEqual([]);
    expect(session.keepAlive.idle).toBe(0);

    // The warm result is the live subscription: a server update still lands.
    act(() => socket.respond(added, "Acme, Beta, Cobalt"));
    expect(screen.getByRole("status")).toHaveTextContent("Acme, Beta, Cobalt");
  });

  it("drops the subscription once the window expires, so a later Back loads again", () => {
    vi.useFakeTimers();
    const session = connect();
    const { socket } = loadFirstPage(session);

    click("Open");
    wait(socket, KEEP_WARM_MS);
    expect(socket.types()).toEqual(["Remove"]);
    expect(session.keepAlive.size).toBe(0);
    act(() => socket.respond(socket.operations.splice(0), ""));

    click("Back");
    expect(screen.getByText("Skeleton")).toBeInTheDocument();
    expect(socket.types()).toEqual(["Add"]);
  });

  it("drops the previous arguments at once when the page changes them", () => {
    const session = connect();
    const { socket } = loadFirstPage(session);

    click("Search");
    expect(socket.types()).toEqual(["Add", "Remove"]);
    expect(session.keepAlive.size).toBe(1);
    expect(session.keepAlive.idle).toBe(0);
  });

  it("keeps nothing across clients: a new session client starts cold", () => {
    const first = connect();
    loadFirstPage(first);
    click("Open");
    expect(first.keepAlive.idle).toBe(1);
    // ConvexClientProvider remounts with a new client and keep-alive when the
    // Clerk user or organization changes, and disposes the old pair.
    first.keepAlive.dispose();
    expect(first.keepAlive.size).toBe(0);
    cleanup();

    const second = connect();
    mount(second);
    const socket = second.socket();
    act(() => socket.onopen?.());
    expect(screen.getByText("Skeleton")).toBeInTheDocument();
    expect(socket.types()).toEqual(["Add"]);
  });
});

describe("QueryKeepAlive", () => {
  function fakeClient({ failing = false } = {}) {
    const active = new Set<string>();
    return {
      active,
      watchQuery(
        reference: Parameters<typeof getFunctionName>[0],
        args: Record<string, unknown>,
      ) {
        const key = `${getFunctionName(reference)}:${JSON.stringify(args)}`;
        return {
          onUpdate: () => {
            active.add(key);
            return () => active.delete(key);
          },
          localQueryResult: () => {
            if (failing) throw new Error("boom");
            return "ok";
          },
          localQueryLogs: () => undefined,
          journal: () => undefined,
        };
      },
    };
  }

  it("evicts the least recently idle query beyond the cap", () => {
    vi.useFakeTimers();
    const client = fakeClient();
    const keepAlive = new QueryKeepAlive(
      client as unknown as ConvexReactClient,
      { maxIdle: 2 },
    );
    const releases = ["a", "b", "c"].map((name) =>
      keepAlive.retain(`list:${name}`, "{}"),
    );
    expect(keepAlive.size).toBe(3);
    for (const release of releases) release();
    expect(keepAlive.idle).toBe(2);
    expect(keepAlive.size).toBe(2);

    // A reader coming back refreshes its place in the queue.
    const again = keepAlive.retain("list:b", "{}");
    again();
    keepAlive.retain("list:d", "{}")();
    expect(keepAlive.size).toBe(2);
    keepAlive.discard(queryKey("list:b", "{}"));
    expect(keepAlive.size).toBe(1);
    keepAlive.dispose();
    expect(client.active.size).toBe(0);
  });

  it("does not keep an error result warm", () => {
    const client = fakeClient({ failing: true });
    const keepAlive = new QueryKeepAlive(
      client as unknown as ConvexReactClient,
    );
    const release = keepAlive.retain("list:a", "{}");
    expect(client.active.size).toBe(1);
    release();
    release();
    expect(keepAlive.size).toBe(0);
    expect(client.active.size).toBe(0);
  });

  it("does nothing after dispose", () => {
    const client = fakeClient();
    const keepAlive = new QueryKeepAlive(
      client as unknown as ConvexReactClient,
    );
    keepAlive.dispose();
    keepAlive.retain("list:a", "{}")();
    expect(client.active.size).toBe(0);
  });
});
