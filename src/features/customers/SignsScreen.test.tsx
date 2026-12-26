import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

import { api } from "../../../convex/_generated/api";

import { SignsScreen } from "./SignsScreen";

const world = vi.hoisted(() => {
  const customer = (
    customerId: string,
    name: string,
    version: number,
    colour?: number,
  ) => ({ customerId, name, version, ...(colour ? { colour } : {}) });
  const fresh = () => ({
    moreCustomers: false,
    others: [customer("c", "Gamma", 1)],
    companies: [
      {
        companyId: "tg",
        code: "TG",
        name: "Top Gold",
        colour: 11,
        version: 1,
        customers: [customer("a", "Alpha", 3, 1), customer("b", "Beta", 5, 2)],
      },
      {
        companyId: "mkc",
        code: "MKC",
        name: "Mongkolchai",
        colour: 5,
        version: 1,
        customers: [] as ReturnType<typeof customer>[],
      },
    ],
  });
  return { board: fresh(), fresh };
});

vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({
    isLoaded: true,
    userId: "user-1",
    orgId: "org-1",
    sessionId: "sess-1",
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/master-data/customers/signs",
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    authenticated: true,
    readiness: { kind: "READY_TO_QUERY" },
  }),
}));
vi.mock("@/hooks/useCan", () => ({ useCan: () => true }));
vi.mock("convex/react", async () => {
  const { getTestMutation } = await import("@tests/fixtures/convex-mutation");
  return {
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
    useMutation: getTestMutation,
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      args !== "skip" && getFunctionName(ref) === "customers/signs:companies"
        ? { ok: true, value: world.board }
        : undefined,
  };
});

const LOAD = "Discard my edits and load the latest";
const ok = () =>
  Promise.resolve({ ok: true, value: { ok: true, customerId: "a" } });
const conflict = { ok: true, value: { ok: false, code: "VERSION_CONFLICT" } };
const answer = (send: (args: unknown) => unknown) =>
  registerTestMutation(api.customers.signs.setCustomerSign, send);
const press = (name: string | RegExp, within_ = screen) =>
  fireEvent.click(within_.getByRole("button", { name }));
const choose = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("radio", { name }));
const noDialog = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
const inList = () => screen.findByRole("list", { name: "Choose a customer" });
const inStep = () => screen.findByRole("radio", { name: "Sky blue, free" });

beforeEach(() => {
  world.board = world.fresh();
  window.history.replaceState(null, "", "/");
});

describe("SignsScreen", () => {
  it("names who has a taken colour and swaps the two", async () => {
    const send = vi.fn(() =>
      Promise.resolve({ ok: true, value: { ok: true, customerId: "a" } }),
    );
    registerTestMutation(api.customers.signs.setCustomerSign, send);
    renderWithIntl(<SignsScreen />, { locale: "en" });

    fireEvent.click(screen.getByRole("button", { name: "Alpha, Yellow" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(
      within(sheet).getByRole("radio", { name: "Leaf green, taken by Beta" }),
    );
    expect(
      within(sheet).getByText("Beta has Leaf green. Swap the two?"),
    ).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Swap" }));

    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          customerId: "a",
          expectedVersion: 3,
          companyId: "tg",
          colour: 2,
          swapWith: { customerId: "b", expectedVersion: 5 },
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("adds a customer in two steps; Cancel and Back return to the list", async () => {
    const send = vi.fn(ok);
    answer(send);
    renderWithIntl(<SignsScreen />, { locale: "en" });
    press("Add customer");
    await inList();

    press("Gamma");
    await inStep();
    expect(within(screen.getByRole("dialog")).getByText("Gamma")).toBeVisible();
    press("Cancel");
    await inList();

    press("Gamma");
    await inStep();
    window.history.back();
    await inList();

    // Close from the list closes the sheet.
    press("Close");
    await noDialog();

    press("Add customer");
    await inList();
    press("Gamma");
    await inStep();
    choose("Sky blue, free");
    press("Save");
    await noDialog();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: "c", colour: 13 }),
    );
    // Nothing of the sheet is left in the history.
    await waitFor(() => expect(window.location.search).toBe(""));
  });

  it("closes after a removal the list shows first", async () => {
    let reply = () => {};
    answer(() => {
      world.board = structuredClone(world.board);
      const [alpha] = world.board.companies[0]!.customers.splice(0, 1);
      const { customerId, name } = alpha!;
      world.board.others.push({ customerId, name, version: 4 });
      return new Promise((resolve) => {
        reply = () => resolve(ok());
      });
    });
    const view = renderWithIntl(<SignsScreen />, {
      locale: "en",
      preserveProviders: true,
    });
    press("Alpha, Yellow");
    await screen.findByRole("dialog");
    press("Remove from company");
    const confirm = await waitFor(() => {
      const [, over] = screen.getAllByRole("dialog", { hidden: true });
      return within(over!).getByRole("button", { name: "Remove from company" });
    });
    fireEvent.click(confirm);
    // The live list arrives while the reply is still on its way.
    view.rerender(<SignsScreen />);
    await act(async () => reply());
    await noDialog();
  });

  it("can load the latest after the other one of a swap changed", async () => {
    answer(() => {
      world.board.companies[0]!.customers[1]!.version = 6;
      return Promise.resolve(conflict);
    });
    renderWithIntl(<SignsScreen />, { locale: "en" });
    press("Alpha, Yellow");
    await screen.findByRole("dialog");
    choose("Leaf green, taken by Beta");
    press("Swap");
    const load = await screen.findByRole("button", {
      name: LOAD,
    });
    await waitFor(() => expect(load).toBeEnabled());
    fireEvent.click(load);
    const send = vi.fn(ok);
    answer(send);
    choose("Leaf green, taken by Beta");
    press("Swap");
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          swapWith: { customerId: "b", expectedVersion: 6 },
        }),
      ),
    );
  });

  it("says where a picked customer went when somebody else was first", async () => {
    answer(() => {
      const [gamma] = world.board.others.splice(0, 1);
      world.board.companies[1]!.customers.push({
        ...gamma!,
        version: 2,
        colour: 4,
      });
      return Promise.resolve(conflict);
    });
    renderWithIntl(<SignsScreen />, { locale: "en" });
    press("Add customer");
    await inList();
    press("Gamma");
    await inStep();
    choose("Sky blue, free");
    press("Save");
    const load = await screen.findByRole("button", {
      name: LOAD,
    });
    await waitFor(() => expect(load).toBeEnabled());
    expect(
      screen.getByText("Now in Mongkolchai. Saving moves them here."),
    ).toBeInTheDocument();
    fireEvent.click(load);
    const send = vi.fn(ok);
    answer(send);
    choose("Sky blue, free");
    press("Save");
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: "c", expectedVersion: 2 }),
      ),
    );
  });
});
