import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

import { api } from "../../../convex/_generated/api";

import { SignsScreen } from "./SignsScreen";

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
        ? {
            ok: true,
            value: {
              moreCustomers: false,
              others: [],
              companies: [
                {
                  companyId: "tg",
                  code: "TG",
                  name: "Top Gold",
                  colour: 11,
                  version: 1,
                  customers: [
                    { customerId: "a", name: "Alpha", colour: 1, version: 3 },
                    { customerId: "b", name: "Beta", colour: 2, version: 5 },
                  ],
                },
              ],
            },
          }
        : undefined,
  };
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
});
