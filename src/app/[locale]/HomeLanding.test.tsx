import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { clerkIdentityConfigured, readAppAccess } from "@/lib/auth/appAccess";
import { RETURN_PATH_HEADER } from "@/lib/auth/returnPath";
import { OrganizationRequired } from "@/components/auth/OrganizationRequired";
import LocaleRootPage from "./page";
import DesktopLayout from "./(desktop)/layout";
import SignInScreen from "./(auth)/sign-in/SignInScreen";

const request = vi.hoisted(() => ({ returnTo: "" }));
vi.mock("next/headers", () => ({
  headers: () => new Headers({ [RETURN_PATH_HEADER]: request.returnTo }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: () => "en",
  setRequestLocale: () => {},
  getTranslations: () => (key: string) => key,
}));
vi.mock("@/lib/auth/appAccess", () => ({
  readAppAccess: vi.fn(),
  clerkIdentityConfigured: vi.fn(),
}));
vi.mock("@/components/system/PublicInfoNav", () => ({
  PublicInfoNav: () => null,
}));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/components/shell/DesktopShell", () => ({
  DesktopShell: () => null,
}));
vi.mock("@/components/providers/WorkspaceAccessBoundary", () => ({
  WorkspaceAccessBoundary: () => null,
}));
vi.mock("@/components/ui/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("@/components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("@clerk/nextjs", () => ({
  SignIn: ({
    forceRedirectUrl,
    fallbackRedirectUrl,
  }: {
    forceRedirectUrl?: string;
    fallbackRedirectUrl: string;
  }) => <a href={forceRedirectUrl ?? fallbackRedirectUrl}>Continue</a>,
  OrganizationList: ({
    afterSelectOrganizationUrl,
    afterCreateOrganizationUrl,
  }: {
    afterSelectOrganizationUrl: string;
    afterCreateOrganizationUrl: string;
  }) => (
    <>
      <a href={afterSelectOrganizationUrl}>Select organization</a>
      <a href={afterCreateOrganizationUrl}>Create organization</a>
    </>
  ),
}));

it.each([
  [undefined, "/en/dashboard"],
  ["https://example.org/elsewhere", "/en/dashboard"],
  ["/en/hr/leave?entry=a%20b#mine", "/en/hr/leave?entry=a%20b#mine"],
])("configures the sign-in destination for %s", async (returnTo, expected) => {
  vi.mocked(clerkIdentityConfigured).mockReturnValue(true);
  render(
    await SignInScreen({
      params: Promise.resolve({ locale: "en" }),
      searchParams: Promise.resolve(returnTo === undefined ? {} : { returnTo }),
    }),
  );
  expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
    "href",
    expected,
  );
});
it("reattaches a sign-in redirect fragment to the same validated continuation", async () => {
  vi.mocked(clerkIdentityConfigured).mockReturnValue(true);
  const original = window.location.href;
  const returnTo = "/th/hr/leave?view=open&q=a%20b";
  const signIn = `/th/sign-in?returnTo=${encodeURIComponent(returnTo)}`;
  try {
    window.history.replaceState(null, "", `${signIn}#requests`);
    render(
      await SignInScreen({
        params: Promise.resolve({ locale: "th" }),
        searchParams: Promise.resolve({ returnTo }),
      }),
    );
    const continueLink = screen.getByRole("link", { name: "Continue" });
    expect(continueLink).toHaveAttribute("href", `${returnTo}#requests`);
    act(() => {
      window.history.replaceState(null, "", `${signIn}&returnTo=foreign#other`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(continueLink).toHaveAttribute("href", returnTo);
  } finally {
    window.history.replaceState(null, "", original);
  }
});
it.each(["th", "en"])(
  "lands a signed-in member on Home in %s",
  async (locale) => {
    vi.mocked(readAppAccess).mockResolvedValue("APP");
    await expect(
      LocaleRootPage({ params: Promise.resolve({ locale }) }),
    ).rejects.toMatchObject({
      digest: expect.stringContaining(`;/${locale}/dashboard;`),
    });
  },
);
it("preserves the exact private destination while the member selects an organization", async () => {
  vi.mocked(readAppAccess).mockResolvedValue("ORGANIZATION_REQUIRED");
  const params = Promise.resolve({ locale: "en" });
  await expect(LocaleRootPage({ params })).rejects.toMatchObject({
    digest: expect.stringContaining(";/en/dashboard;"),
  });
  request.returnTo = "/en/hr/requests?view=open&q=a%20b";
  const result = await DesktopLayout({ params, children: null });
  expect(result.type).toBe(OrganizationRequired);
  render(await OrganizationRequired(result.props));
  expect(screen.getByTestId("organization-required")).toBeVisible();
  expect(screen.getByText("organizationInvitation")).toBeVisible();
  for (const name of ["Select organization", "Create organization"]) {
    expect(screen.getByRole("link", { name })).toHaveAttribute(
      "href",
      request.returnTo,
    );
  }
});
it("keeps the organization chooser on a localized safe destination when the intent is invalid", async () => {
  render(await OrganizationRequired({ returnTo: "//elsewhere.example" }));
  expect(
    screen.getByRole("link", { name: "Select organization" }),
  ).toHaveAttribute("href", "/en/dashboard");
  expect(
    screen.getByRole("link", { name: "Create organization" }),
  ).toHaveAttribute("href", "/en/dashboard");
});
it("keeps the browser fragment only when it belongs to the verified organization destination", async () => {
  const original = window.location.href;
  const target = "/en/hr/requests?view=open&q=a%20b";
  try {
    window.history.replaceState(null, "", `${target}#pending`);
    render(await OrganizationRequired({ returnTo: target }));
    expect(
      screen.getByRole("link", { name: "Select organization" }),
    ).toHaveAttribute("href", `${target}#pending`);
    expect(
      screen.getByRole("link", { name: "Create organization" }),
    ).toHaveAttribute("href", `${target}#pending`);

    act(() => {
      window.history.replaceState(null, "", "/en/hr/requests?view=mine#mine");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(
      screen.getByRole("link", { name: "Select organization" }),
    ).toHaveAttribute("href", target);
  } finally {
    window.history.replaceState(null, "", original);
  }
});
it("sends a signed-out app launch back to the same localized Home after sign-in", async () => {
  vi.mocked(readAppAccess).mockResolvedValue("SIGN_IN");
  request.returnTo = "/th/dashboard?from=icon";
  const params = Promise.resolve({ locale: "th" });
  await expect(DesktopLayout({ params, children: null })).rejects.toMatchObject(
    {
      digest: expect.stringContaining(
        `;/th/sign-in?returnTo=${encodeURIComponent(request.returnTo)};`,
      ),
    },
  );
});
