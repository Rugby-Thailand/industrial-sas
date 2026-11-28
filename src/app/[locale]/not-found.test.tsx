import { fireEvent, screen, within } from "@testing-library/react";
import { createTranslator } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { messagesFor } from "@/i18n/messages";
import type { AppLocale } from "@/i18n/routing";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const request = vi.hoisted(() => ({
  locale: "th" as AppLocale,
  replace: vi.fn(),
  pathname: "/no-such-page",
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) =>
    createTranslator({
      locale: request.locale,
      messages: messagesFor(request.locale),
      namespace: namespace as never,
    }),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => request.pathname,
  useRouter: () => ({ replace: request.replace }),
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

import { retiredRouteReplacement } from "@/lib/navigation";
import LocaleNotFound from "./not-found";

async function renderNotFound(locale: AppLocale) {
  request.locale = locale;
  renderWithIntl(await LocaleNotFound(), { locale, workspace: false });
}

const originalUrl = window.location.href;
beforeEach(() => {
  request.replace.mockReset();
  request.pathname = "/no-such-page";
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
});
