import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createTranslator } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { messagesFor } from "@/i18n/messages";
import type { AppLocale } from "@/i18n/routing";
import {
  configuredEnvironment,
  renderWithIntl,
} from "@tests/fixtures/intl-render";

const request = vi.hoisted(() => ({
  locale: "th" as AppLocale,
  replace: vi.fn(),
  push: vi.fn(),
  pathname: "/no-such-page",
  workspace: {} as Record<string, unknown>,
  access: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) =>
    createTranslator({
      locale: request.locale,
      messages: messagesFor(request.locale),
      namespace: namespace as never,
    }),
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "user-a", orgId: "org-a", getToken: vi.fn() }),
}));
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useConvex: () => ({ query: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));
// Session state is context in the app; a store lets a test revoke it live.
const subscribeSession = (listener: () => void) => {
  request.listeners.add(listener);
  return () => request.listeners.delete(listener);
};
vi.mock("@/components/providers/WorkspaceProvider", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useWorkspace: () =>
      useSyncExternalStore(subscribeSession, () => request.workspace),
  };
});
vi.mock("@/components/providers/HrAccessProvider", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useHrAccess: () =>
      useSyncExternalStore(subscribeSession, () => request.access),
  };
});
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => request.pathname,
  useRouter: () => ({ replace: request.replace, push: request.push }),
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

import { retiredRouteReplacement } from "@/lib/navigation";
import LocaleNotFound from "./not-found";

async function renderNotFound(
  locale: AppLocale,
  environment?: typeof configuredEnvironment,
) {
  request.locale = locale;
  renderWithIntl(await LocaleNotFound(), {
    locale,
    workspace: false,
    ...(environment ? { environment } : {}),
  });
  // Search loads lazily: settle it so an absent trigger means "not offered",
  // never "not loaded yet" (the signed-in cases read it synchronously).
  await act(async () => {
    await import("@/components/system/NotFoundSearch");
  });
}

const signedOut = { authenticated: false, permissionsReady: false };
const signedIn = {
  authenticated: true,
  organization: { id: "org-a", name: "Org A" },
  permissionsReady: false,
  navigationPermissions: [],
};
const location = () =>
  window.location.pathname + window.location.search + window.location.hash;

const originalUrl = window.location.href;
beforeEach(() => {
  window.localStorage.clear();
  request.replace.mockReset();
  request.push.mockReset();
  request.pathname = "/no-such-page";
  request.workspace = signedOut;
  request.access = { status: "UNAVAILABLE", permissions: [] };
});
afterEach(() => window.history.replaceState(null, "", originalUrl));

describe("locale not-found page", () => {
  it.each([
    [
      "th",
      "ไม่พบหน้าที่ต้องการ",
      "ลิงก์อาจพิมพ์ผิด หรือหน้านี้ถูกย้ายหรือลบไปแล้ว ตรวจลิงก์อีกครั้ง หรือไปหน้าเริ่มต้นแล้วเลือกจากเมนู",
      "ไปหน้าเริ่มต้น",
    ],
    [
      "en",
      "Page not found",
      "The link may be mistyped, or the page may have moved or been removed. Check the link, or go to the start page and pick from the menu.",
      "Go to start page",
    ],
  ] as const)(
    "asks a %s reader to check the link and offers the start page",
    async (locale, title, body, action) => {
      await renderNotFound(locale);
      expect(
        screen.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible();
      expect(screen.getByText(body)).toBeVisible();
      expect(screen.queryByText(/ที่อยู่|address/)).toBeNull();
      expect(screen.getByRole("link", { name: action })).toHaveAttribute(
        "href",
        "/dashboard",
      );
    },
  );

  it.each([
    ["th", "เปลี่ยนภาษาเป็น English", "en"],
    ["en", "Switch language to ไทย", "th"],
  ] as const)(
    "opens the same address in the other language from a %s page",
    async (locale, name, next) => {
      window.history.replaceState(
        null,
        "",
        `/${locale}/no-such-page?from=mail#top`,
      );
      await renderNotFound(locale);

      fireEvent.click(screen.getByRole("button", { name }));

      expect(request.replace).toHaveBeenCalledExactlyOnceWith(
        "/no-such-page?from=mail#top",
        { locale: next },
      );
    },
  );

  it.each([
    ["en", "/handheld/attendance", "Open Today", "/hr/today"],
    [
      "th",
      "/master-data/locations/LOC-1",
      "เปิด อาคารและจุดจัดเก็บ",
      "/master-data/storage-layouts",
    ],
  ] as const)(
    "leads a %s reader from retired %s to its audited hub",
    async (locale, pathname, action, href) => {
      request.pathname = pathname;
      await renderNotFound(locale);
      expect(screen.getByRole("link", { name: action })).toHaveAttribute(
        "href",
        href,
      );
      // The start page stays available as the secondary way out.
      expect(screen.getByTestId("not-found-action")).toHaveAttribute(
        "href",
        "/dashboard",
      );
      expect(screen.queryByText(/LOC-1/)).toBeNull();
    },
  );

  it("offers public pages that need no account, and no hub for unknown addresses", async () => {
    request.pathname = "/handheldish";
    await renderNotFound("en");
    expect(screen.queryByTestId("not-found-replacement")).toBeNull();
    // A live dynamic route owns these; not-found never claims them.
    expect(
      retiredRouteReplacement("/master-data/storage-layouts/demo"),
    ).toBeUndefined();
    const links = screen.getByRole("navigation", {
      name: "Application information",
    });
    expect(
      within(links)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/about", "/privacy", "/terms"]);
  });

  it("keeps only the public ways out when the reader is signed out or identity is unconfigured", async () => {
    await renderNotFound("en");
    expect(screen.queryByTestId("not-found-search")).toBeNull();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers no search to a signed-out reader on a configured app", async () => {
    await renderNotFound("th", configuredEnvironment);
    expect(screen.queryByTestId("not-found-search")).toBeNull();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("not-found-action")).toHaveAttribute(
      "href",
      "/dashboard",
    );
  });

  describe("signed in", () => {
    beforeEach(() => {
      request.workspace = signedIn;
      request.access = {
        status: "READY",
        permissions: ["hr.self.access", "hr.admin.manage"],
        identityKey: "org-a:user-a",
      };
      window.history.replaceState(null, "", "/en/hr/today");
    });

    it.each([
      ["en", "Search pages or employees", "/en/no-such-page?from=mail#top"],
      ["th", "ค้นหาเมนูหรือพนักงาน", "/th/no-such-page?from=mail#top"],
    ] as const)(
      "lets a signed-in %s reader search from an unknown address, and Back dismisses search before leaving",
      async (locale, name, address) => {
        window.history.pushState(null, "", address);
        await renderNotFound(locale, configuredEnvironment);

        const trigger = screen.getByRole("button", { name });
        expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
        fireEvent.click(trigger);
        expect(await screen.findByRole("dialog")).toBeVisible();
        expect(screen.getByRole("combobox")).toHaveFocus();
        // The address itself is never offered or copied into the search.
        expect(screen.getByRole("combobox")).toHaveValue("");

        act(() => window.history.back());
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(location()).toBe(address);
        await waitFor(() => expect(trigger).toHaveFocus());

        act(() => window.history.back());
        await waitFor(() => expect(location()).toBe("/en/hr/today"));
        expect(request.push).not.toHaveBeenCalled();
      },
    );

    it("opens a permitted result only after search consumes its own entry", async () => {
      window.history.pushState(null, "", "/en/no-such-page#top");
      await renderNotFound("en", configuredEnvironment);
      fireEvent.click(
        screen.getByRole("button", { name: "Search pages or employees" }),
      );
      await screen.findByRole("dialog");
      fireEvent.change(screen.getByRole("combobox"), {
        target: { value: "วันหยุด" },
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      fireEvent.click(screen.getByRole("option", { name: /Holidays/ }));
      await waitFor(() =>
        expect(request.push).toHaveBeenCalledExactlyOnceWith(
          "/hr/settings?section=holidays",
        ),
      );
      expect(location()).toBe("/en/no-such-page#top");
    });

    it("closes search through its own entry when the reader signs out", async () => {
      window.history.pushState(null, "", "/en/no-such-page?from=mail");
      await renderNotFound("en", configuredEnvironment);
      fireEvent.click(
        screen.getByRole("button", { name: "Search pages or employees" }),
      );
      await screen.findByRole("dialog");

      act(() => {
        request.workspace = signedOut;
        request.access = { status: "UNAVAILABLE", permissions: [] };
        for (const listener of request.listeners) listener();
      });

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() =>
        expect(location()).toBe("/en/no-such-page?from=mail"),
      );
      expect(screen.queryByTestId("not-found-search")).toBeNull();
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(request.push).not.toHaveBeenCalled();

      // Forward after sign-out must not land on a dead invisible overlay step.
      await act(async () => {
        const pop = new Promise<void>((resolve) =>
          window.addEventListener("popstate", () => resolve(), { once: true }),
        );
        window.history.forward();
        await pop;
      });
      await waitFor(() =>
        expect(location()).toBe("/en/no-such-page?from=mail"),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it.each([
      ["en", "Search pages or employees", "/en/no-such-page?from=mail#top"],
      ["th", "ค้นหาเมนูหรือพนักงาน", "/th/no-such-page?from=mail#top"],
    ] as const)(
      "closes %s search through its own entry when the active organization is removed",
      async (locale, name, address) => {
        window.history.pushState(null, "", address);
        await renderNotFound(locale, configuredEnvironment);
        fireEvent.click(screen.getByRole("button", { name }));
        await screen.findByRole("dialog");

        // Still signed in, but the membership's organization is gone.
        act(() => {
          request.workspace = { ...signedIn, organization: undefined };
          for (const listener of request.listeners) listener();
        });

        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        await waitFor(() => expect(location()).toBe(address));
        expect(screen.queryByTestId("not-found-search")).toBeNull();
        fireEvent.keyDown(window, { key: "k", metaKey: true });
        expect(screen.queryByRole("dialog")).toBeNull();
        act(() => window.history.back());
        await waitFor(() => expect(location()).toBe("/en/hr/today"));
        expect(request.push).not.toHaveBeenCalled();
      },
    );

    it("keeps unrelated overlay-prefixed query parameters and hash intact on 404", async () => {
      const address =
        "/en/no-such-page?from=mail&overlay=help&overlayCampaign=summer#top";
      window.history.pushState(null, "", address);
      await renderNotFound("en", configuredEnvironment);
      await act(
        () =>
          new Promise<void>((resolve) =>
            window.requestAnimationFrame(() => window.setTimeout(resolve, 0)),
          ),
      );
      expect(location()).toBe(address);
    });
  });
});
