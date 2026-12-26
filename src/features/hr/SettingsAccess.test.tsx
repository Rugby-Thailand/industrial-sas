import { screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const at = vi.hoisted(() => ({
  codes: [] as string[],
  search: "",
  replace: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/EffectiveGrantsContext", async (original) =>
  (await import("@tests/fixtures/effective-grants")).effectiveGrantsModule(
    original,
    () => at.codes,
  ),
);
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: at.codes,
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-12-26",
    identityKey: "org:user",
    sites: [],
  }),
  useHrCan: (code: string) => at.codes.includes(code),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(at.search),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: at.replace }),
}));

import { HR_CODES } from "@/lib/navigation";

import { HrSettingsScreen } from "./SettingsScreen";

const ACCESS = "access.roles.read";
const show = (search: string, codes: string[]) => {
  at.search = search;
  at.codes = codes;
  renderWithIntl(<HrSettingsScreen />, {
    locale: "en",
    hrWorkflow: "settings",
  });
};
beforeEach(() => void at.replace.mockReset());

it("has a row for the Access page, for whoever may read roles", () => {
  show("section=rest", [HR_CODES.rules, ACCESS]);
  expect(screen.getByRole("link", { name: /^Access/ })).toHaveAttribute(
    "href",
    "/access",
  );
});

it("has none for somebody who gives the basic roles only", () => {
  show("section=rest", [HR_CODES.schedule, HR_CODES.basicRoles]);
  expect(screen.getByRole("link", { name: /System facts/ })).toBeVisible();
  expect(document.body).not.toHaveTextContent(/access/i);
});

it.each([
  ["the Access page for whoever may read roles", [ACCESS], "/access"],
  ["the people for an HR officer", [HR_CODES.basicRoles], "/hr/employees"],
])("an old link to the list leads to %s", async (_where, codes, address) => {
  show("section=access", [HR_CODES.schedule, ...codes]);
  await waitFor(() =>
    expect(at.replace).toHaveBeenCalledExactlyOnceWith(address),
  );
  // Nothing of settings shows on the way.
  expect(screen.queryByRole("heading")).not.toBeInTheDocument();
});
