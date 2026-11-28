import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import type { WarehouseOption } from "@/lib/workspace/workspace";

const mocks = vi.hoisted(() => ({
  warehouses: [] as WarehouseOption[],
  complete: true,
  selectedWarehouseId: "wh-a" as string | null,
  lookupOutcome: undefined as unknown,
  lookupArgs: [] as unknown[],
}));

vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    readiness: { kind: "READY_TO_QUERY" as const },
    warehouses: mocks.warehouses,
    complete: mocks.complete,
    selectedWarehouseId: mocks.selectedWarehouseId,
    navigationPermissions: [],
    permissionsReady: true,
    authenticated: true,
    organization: { id: "org-1", name: "Org 1" },
  }),
}));

// Like Convex: useQuery throws a failed read, useQueries answers with it.
vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: unknown) => {
    mocks.lookupArgs.push(args);
    if (args !== "skip" && mocks.lookupOutcome instanceof Error)
      throw mocks.lookupOutcome;
    return args === "skip" ? undefined : mocks.lookupOutcome;
  },
  useQueries: (queries: { lookup?: { args: unknown } }) => {
    mocks.lookupArgs.push(queries.lookup?.args ?? "skip");
    return queries.lookup ? { lookup: mocks.lookupOutcome } : {};
  },
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({
    children,
    href,
    ...props
  }: React.ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { ScopedWarehouseGate } from "./ScopedWarehouseGate";

const WH_A: WarehouseOption = { id: "wh-a", code: "WH-A", name: "Alpha" };
const WH_101: WarehouseOption = {
  id: "wh-101",
  code: "WH-101",
  name: "Overflow",
};

function DraftScanner({ warehouseId }: { readonly warehouseId: string }) {
  const [ticket, setTicket] = useState("");
  return (
    <div>
      <output data-testid="active-wh">{warehouseId}</output>
      <input
        aria-label="Scan ticket"
        value={ticket}
        onChange={(event) => setTicket(event.target.value)}
      />
    </div>
  );
}

beforeEach(() => {
  mocks.warehouses = [WH_A, WH_101];
  mocks.complete = true;
  mocks.selectedWarehouseId = "wh-a";
  mocks.lookupOutcome = undefined;
  mocks.lookupArgs = [];
});

describe("ScopedWarehouseGate list-boundary stability", () => {
  it("keeps the child and its scan draft mounted when a linked warehouse crosses from listed to exact lookup", () => {
    const view = renderWithIntl(
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>,
      { locale: "en", workspace: false, preserveProviders: true },
    );
    fireEvent.change(screen.getByLabelText("Scan ticket"), {
      target: { value: "FO-9001" },
    });
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9001");

    // A newly added warehouse pushes wh-101 past the 100-item page; lookup is pending.
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = undefined;
    view.rerender(
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>,
    );
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9001");

    // Exact lookup confirms the same warehouse.
    mocks.lookupOutcome = { ok: true, value: { warehouse: WH_101 } };
    view.rerender(
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>,
    );
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9001");
    expect(screen.getByTestId("active-wh")).toHaveTextContent("wh-101");
  });

  it("keeps the child and its scan draft mounted when a linked warehouse moves from exact lookup back into the list", () => {
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = { ok: true, value: { warehouse: WH_101 } };
    const view = renderWithIntl(
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>,
      { locale: "en", workspace: false, preserveProviders: true },
    );
    fireEvent.change(screen.getByLabelText("Scan ticket"), {
      target: { value: "FO-9002" },
    });
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9002");

    // An earlier warehouse is deactivated so wh-101 now appears in the first 100.
    mocks.warehouses = [WH_A, WH_101];
    mocks.complete = true;
    view.rerender(
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>,
    );
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9002");
    expect(screen.getByTestId("active-wh")).toHaveTextContent("wh-101");
  });

  it("unmounts and shows the refusal notice when the exact lookup refuses the warehouse", () => {
    const view = renderWithIntl(
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>,
      { locale: "en", workspace: false, preserveProviders: true },
    );
    fireEvent.change(screen.getByLabelText("Scan ticket"), {
      target: { value: "FO-9003" },
    });
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = { ok: true, value: { warehouse: null } };
    view.rerender(
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>,
    );
    expect(screen.queryByLabelText("Scan ticket")).toBeNull();
    expect(
      screen.getByTestId("scoped-warehouse-unavailable"),
    ).toBeInTheDocument();
  });

  it("keeps the draft when a once-refused linked warehouse returns to the list and leaves it again", () => {
    const ui = () => (
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>
    );
    // Refused by the exact lookup first.
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = { ok: true, value: { warehouse: null } };
    const view = renderWithIntl(ui(), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    expect(
      screen.getByTestId("scoped-warehouse-unavailable"),
    ).toBeInTheDocument();
    // Access returns and the warehouse is listed: the work opens.
    mocks.warehouses = [WH_A, WH_101];
    mocks.complete = true;
    view.rerender(ui());
    fireEvent.change(screen.getByLabelText("Scan ticket"), {
      target: { value: "FO-9004" },
    });
    // It leaves the list again while the fresh lookup is still pending.
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = undefined;
    view.rerender(ui());
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9004");
    // The fresh lookup confirms it.
    mocks.lookupOutcome = { ok: true, value: { warehouse: WH_101 } };
    view.rerender(ui());
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9004");
  });

  it("keeps an authorized linked draft mounted with a retryable notice when the exact recheck fails", async () => {
    const ui = () => (
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>
    );
    const view = renderWithIntl(ui(), {
      locale: "th",
      workspace: false,
      preserveProviders: true,
    });
    fireEvent.change(screen.getByLabelText("Scan ticket"), {
      target: { value: "FO-9005" },
    });
    // The warehouse leaves the bounded list and its exact lookup fails.
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = new Error("[Request ID: x] Server Error");
    view.rerender(ui());
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9005");
    expect(screen.getByTestId("active-wh")).toHaveTextContent("wh-101");
    const notice = screen.getByTestId("scoped-warehouse-check-failed");
    expect(notice).toHaveTextContent("ตรวจสอบคลังสินค้าของลิงก์นี้ไม่สำเร็จ");
    expect(screen.queryByTestId("scoped-warehouse-unavailable")).toBeNull();

    // Retry asks again; the lookup confirms and the notice leaves.
    const asked = mocks.lookupArgs.length;
    mocks.lookupOutcome = { ok: true, value: { warehouse: WH_101 } };
    fireEvent.click(screen.getByRole("button", { name: "ลองใหม่" }));
    expect(mocks.lookupArgs.slice(asked)).toContain("skip");
    await waitFor(() =>
      expect(mocks.lookupArgs.at(-1)).toEqual({ warehouseId: "wh-101" }),
    );
    expect(screen.queryByTestId("scoped-warehouse-check-failed")).toBeNull();
    expect(screen.getByLabelText("Scan ticket")).toHaveValue("FO-9005");
  });

  it("offers a retry, not a refusal, when a first exact lookup fails", () => {
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = new Error("[Request ID: y] Server Error");
    renderWithIntl(
      <ScopedWarehouseGate requestedWarehouseId="wh-101">
        {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
      </ScopedWarehouseGate>,
      { locale: "en", workspace: false, preserveProviders: true },
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.queryByTestId("scoped-warehouse-unavailable")).toBeNull();
  });

  it.each([
    ["a first exact lookup", false],
    ["an authorized recheck", true],
  ])(
    "keeps keyboard focus inside the gate when Try again after %s fails resubscribes",
    async (_case, listedFirst) => {
      mocks.warehouses = listedFirst ? [WH_A, WH_101] : [WH_A];
      mocks.complete = false;
      const ui = () => (
        <ScopedWarehouseGate requestedWarehouseId="wh-101">
          {({ warehouseId }) => <DraftScanner warehouseId={warehouseId} />}
        </ScopedWarehouseGate>
      );
      const view = renderWithIntl(ui(), {
        locale: "en",
        workspace: false,
        preserveProviders: true,
      });
      mocks.warehouses = [WH_A];
      mocks.lookupOutcome = new Error("[Request ID: z] Server Error");
      view.rerender(ui());
      const retry = screen.getByRole("button", { name: "Try again" });
      retry.focus();
      // The read is still pending after the resubscription.
      mocks.lookupOutcome = undefined;
      fireEvent.click(retry);
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: "Try again" }),
        ).not.toBeInTheDocument(),
      );
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toHaveAttribute("data-retry-focus");
    },
  );

  it("moves focus to the page heading when Try again after a first exact lookup fails resolves", async () => {
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = new Error("[Request ID: w] Server Error");
    const ui = () => (
      <main>
        <ScopedWarehouseGate requestedWarehouseId="wh-101">
          {({ warehouseId }) => (
            <>
              <h1>Job scan</h1>
              <DraftScanner warehouseId={warehouseId} />
            </>
          )}
        </ScopedWarehouseGate>
      </main>
    );
    const view = renderWithIntl(ui(), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    mocks.lookupOutcome = { ok: true, value: { warehouse: WH_101 } };
    fireEvent.click(retry);
    view.rerender(ui());
    await waitFor(() =>
      expect(screen.getByTestId("active-wh")).toHaveTextContent("wh-101"),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Job scan" }),
      ),
    );
  });

  it("keeps the retry focus handoff until a page whose own query loads later renders its heading", async () => {
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = new Error("[Request ID: w] Server Error");
    // The page's own query: still loading when the warehouse resolves.
    const ui = (loaded: boolean) => (
      <main>
        <ScopedWarehouseGate requestedWarehouseId="wh-101">
          {({ warehouseId }) =>
            loaded ? (
              <h1>Batch labels</h1>
            ) : (
              <p data-testid="page-loading">{warehouseId}</p>
            )
          }
        </ScopedWarehouseGate>
      </main>
    );
    const view = renderWithIntl(ui(false), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    mocks.lookupOutcome = { ok: true, value: { warehouse: WH_101 } };
    fireEvent.click(retry);
    view.rerender(ui(false));
    await waitFor(() =>
      expect(screen.getByTestId("page-loading")).toHaveTextContent("wh-101"),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(document.body);
    view.rerender(ui(true));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Batch labels" }),
      ),
    );
  });

  it("drops a pending retry focus handoff once the user acts", async () => {
    mocks.warehouses = [WH_A];
    mocks.complete = false;
    mocks.lookupOutcome = new Error("[Request ID: w] Server Error");
    const ui = (loaded: boolean) => (
      <main>
        <ScopedWarehouseGate requestedWarehouseId="wh-101">
          {({ warehouseId }) =>
            loaded ? (
              <h1>Batch labels</h1>
            ) : (
              <p data-testid="page-loading">{warehouseId}</p>
            )
          }
        </ScopedWarehouseGate>
      </main>
    );
    const view = renderWithIntl(ui(false), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const retry = screen.getByRole("button", { name: "Try again" });
    retry.focus();
    mocks.lookupOutcome = { ok: true, value: { warehouse: WH_101 } };
    fireEvent.click(retry);
    view.rerender(ui(false));
    await waitFor(() =>
      expect(screen.getByTestId("page-loading")).toHaveTextContent("wh-101"),
    );
    fireEvent.keyDown(window, { key: "Tab" });
    view.rerender(ui(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(document.body);
  });
});
