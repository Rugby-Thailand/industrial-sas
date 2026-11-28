import { render, screen } from "@testing-library/react";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { expect, it, vi } from "vitest";
import { RETURN_PATH_HEADER } from "./returnPath";

const state = vi.hoisted(() => ({ path: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ ["x-planner-return-path"]: state.path }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async () => (key: string) => key,
}));
vi.mock(import("@/lib/auth/appAccess"), async (importOriginal) => ({
  ...(await importOriginal()),
  readAppAccess: async () => "SIGN_IN" as const,
}));
vi.mock("@/components/auth/OrganizationRequired", () => ({
  OrganizationRequired: () => null,
}));
vi.mock("@/components/providers/WorkspaceAccessBoundary", () => ({
  WorkspaceAccessBoundary: () => null,
}));
vi.mock("@/components/shell/DesktopShell", () => ({
  DesktopShell: () => null,
}));
vi.mock("@clerk/nextjs", () => ({
  SignIn: ({
    forceRedirectUrl,
    fallbackRedirectUrl,
  }: {
    forceRedirectUrl?: string;
    fallbackRedirectUrl: string;
  }) => <a href={forceRedirectUrl ?? fallbackRedirectUrl}>Continue</a>,
}));
vi.mock("@/components/system/PublicInfoNav", () => ({
  PublicInfoNav: () => null,
}));
vi.mock("@/i18n/navigation", () => ({ Link: () => null }));
vi.mock("@/components/ui/PageHeader", () => ({ PageHeader: () => null }));

import DesktopLayout from "@/app/[locale]/(desktop)/layout";
import SignInScreen from "@/app/[locale]/(auth)/sign-in/SignInScreen";

it.each([
  "/th/dashboard",
  "/th/master-data/storage-layouts?floor=2",
  "/th/hr/leave",
  "/th/ai-usage?period=today&feature=search",
])(
  "retains the requested protected destination through sign-in: %s",
  async (path) => {
    expect(RETURN_PATH_HEADER).toBe("x-planner-return-path");
    state.path = path;
    let redirect = "";
    try {
      await DesktopLayout({
        children: null,
        params: Promise.resolve({ locale: "th" }),
      });
      throw new Error("The unauthenticated request did not redirect");
    } catch (error) {
      if (!isRedirectError(error)) throw error;
      redirect = getURLFromRedirectError(error) ?? "";
    }
    expect(redirect).toContain("/th/sign-in");
    const destination = new URL(redirect, "https://app.example");
    const returnTo = destination.searchParams.get("returnTo");
    vi.stubEnv(
      "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
      "pk_test_Zm9vLWJhci0xMy5jbGVyay5hY2NvdW50cy5kZXYk",
    );
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_return_path");
    try {
      const tree = await SignInScreen({
        params: Promise.resolve({ locale: "th" }),
        searchParams: Promise.resolve(returnTo === null ? {} : { returnTo }),
      });
      render(tree);
      expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
        "href",
        path,
      );
    } finally {
      vi.unstubAllEnvs();
    }
  },
);
