import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const sender = vi.hoisted(() => ({
  loaded: 0,
  send: vi.fn(async (..._args: unknown[]) => {}),
}));
vi.mock("@/features/pallets/kept/sendKept", () => {
  sender.loaded++;
  return { sendKept: sender.send };
});
vi.mock("convex/react", () => ({ useConvex: () => "client" }));

import {
  ConnectionStallContext,
  type ConnectionStall,
} from "@/components/system/connectionStall";
import { ScanOwnerContext } from "@/components/system/keptScans";
import {
  addScan,
  listScans,
  removeScan,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";

import { KeptScansGate } from "./KeptScansGate";

const NOK: ScanOwner = { organizationId: "org-a", userId: "user-nok" };
const keep = (kept = true) =>
  act(async () => {
    addScan(NOK, {
      warehouseId: "warehouse-1",
      kind: "put",
      requestId: crypto.randomUUID(),
      content: {},
      kept,
      tried: false,
    });
  });
const page = (stall: ConnectionStall, owner: ScanOwner | null = NOK) => (
  <ConnectionStallContext value={stall}>
    <ScanOwnerContext value={owner}>
      <KeptScansGate />
    </ScanOwnerContext>
  </ConnectionStallContext>
);
const signalOf = (call = 0) => sender.send.mock.calls[call]![2] as AbortSignal;

beforeEach(() => {
  window.localStorage.clear();
  sender.send.mockClear();
});

it("loads the sender only when something waits and there is a signal", async () => {
  const { rerender } = render(page("dropped"));
  // A page that only sends is not waited for.
  await keep(false);
  await keep();
  expect(sender.loaded).toBe(0);
  rerender(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledOnce());
  expect(sender.loaded).toBe(1);
  expect(sender.send).toHaveBeenCalledWith("client", NOK, signalOf());
});

it("goes on with what is kept meanwhile, one sending at a time", async () => {
  let done = () => {};
  sender.send.mockImplementationOnce(
    () => new Promise<void>((resolve) => (done = resolve)),
  );
  await keep();
  render(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledOnce());
  await keep();
  await keep();
  expect(sender.send).toHaveBeenCalledOnce();
  await act(async () => done());
  await waitFor(() => expect(sender.send).toHaveBeenCalledTimes(2));
});

it("ends when the signal goes, somebody else signs in or nothing is left", async () => {
  await keep();
  const { rerender } = render(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledOnce());
  rerender(page("dropped"));
  expect(signalOf().aborted).toBe(true);

  rerender(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledTimes(2));
  rerender(page(null, { ...NOK, userId: "user-dao" }));
  expect(signalOf(1).aborted).toBe(true);
  expect(sender.send).toHaveBeenCalledTimes(2);

  rerender(page(null));
  await waitFor(() => expect(sender.send).toHaveBeenCalledTimes(3));
  await act(async () =>
    listScans(NOK).forEach((scan) => removeScan(NOK, scan)),
  );
  expect(signalOf(sender.send.mock.calls.length - 1).aborted).toBe(true);
});
