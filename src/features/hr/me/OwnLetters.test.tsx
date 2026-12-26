/** The warning letters written to me: reading them, and saying that I have. */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hrRefs } from "@/lib/convex/hrApi";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  answers: new Map<string, unknown>(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useQuery: (ref: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.answers.get(name(ref)),
    useMutation: getTestMutation,
  };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => window.location.pathname,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a {...props} href={href} />
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org:actor",
    permissions: ["hr.self.access"],
    sites: [],
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    today: "2026-12-26",
  }),
  useHrCan: () => true,
}));

import { HrProfileScreen } from "../ProfileScreen";

const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
const letter = (id: string, more: object = {}) => ({
  id,
  number: "WL-2026-0007",
  level: "WRITTEN",
  incidentDate: "2026-12-21",
  issuedDate: "2026-12-22",
  validUntil: "2027-12-20",
  subject: "ไม่สวมหมวกนิรภัย",
  details: "เข้าเขตยกของ\nโดยไม่สวมหมวก",
  status: "ISSUED",
  version: 1,
  attachments: [{ id: "photo", fileName: "photo.jpg" }],
  ...more,
});
const letters = (...items: object[]) =>
  state.answers.set("hr/warnings:mine", ok({ ok: true, items }));
const open = (search = "", locale: "th" | "en" = "en") => {
  window.history.replaceState({}, "", `/${locale}/hr/profile${search}`);
  return renderWithIntl(<HrProfileScreen />, { hrWorkflow: "profile", locale });
};
const button = () => screen.getByRole("button", { name: "Acknowledge" });

beforeEach(() => {
  sessionStorage.clear();
  state.answers.clear();
  state.answers.set(
    "hr/self:profile",
    ok({
      linked: true,
      timezone: "Asia/Bangkok",
      employed: true,
      employee: {
        code: "EMP-001",
        displayName: "สมชาย แก้วดี",
        employmentStartDate: "2024-07-01",
        status: "ACTIVE",
      },
    }),
  );
  letters();
});
afterEach(cleanup);

describe("the row on Me", () => {
  it("is not there for somebody without a letter", () => {
    open();
    expect(screen.getByRole("link", { name: /Documents/ })).toBeVisible();
    expect(document.body.textContent).not.toMatch(/warning/iu);
  });

  it("is marked while a letter waits, and quiet afterwards", () => {
    letters(letter("a"), letter("b", { status: "ACKNOWLEDGED" }));
    open();
    const row = () => screen.getByRole("link", { name: /Warning letters/ });
    expect(row()).toHaveTextContent("Waiting for you");
    expect(row()).toHaveAttribute("href", "/hr/profile?view=letters");
    cleanup();
    letters(letter("b", { status: "ACKNOWLEDGED" }));
    open();
    expect(row()).not.toHaveTextContent("Waiting for you");
  });
});

describe("the letters", () => {
  it("lists each with its kind, day and whether it waits", () => {
    letters(
      letter("a/1"),
      letter("b", { status: "ACKNOWLEDGED", subject: "มาสาย" }),
      letter("c", { status: "CANCELLED", subject: "ลืมบัตร" }),
    );
    open("?view=letters", "th");
    expect(
      screen.getByRole("heading", { level: 1, name: "หนังสือเตือน" }),
    ).toBeVisible();
    const [first, second, third] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent(
      /ไม่สวมหมวกนิรภัยตักเตือนเป็นหนังสือ · 22 ธ\.ค\. 2569รอรับทราบ/u,
    );
    expect(second).toHaveTextContent("รับทราบแล้ว");
    expect(third).toHaveTextContent("ยกเลิกแล้ว");
    expect(screen.getAllByRole("link")[0]).toHaveAttribute(
      "href",
      "/hr/profile?view=letters&letter=a%2F1",
    );
  });

  it("opens the letter that a link names, or says it is not there", () => {
    letters(letter("a"));
    open("?view=letters&letter=a");
    expect(
      screen.getByRole("heading", { level: 2, name: "ไม่สวมหมวกนิรภัย" }),
    ).toBeVisible();
    expect(screen.getByText("Written warning · WL-2026-0007")).toBeVisible();
    expect(
      screen.getByText("This says you have read it, not that you agree"),
    ).toBeVisible();
    expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    cleanup();
    open("?view=letters&letter=gone");
    expect(screen.getByTestId("hr-error")).toBeVisible();
  });

  it("acknowledges once, with the person's own words, and then shows both", async () => {
    let finish = (_: unknown) => {};
    const acknowledge = vi.fn(
      (_: object) => new Promise((resolve) => (finish = resolve)),
    );
    registerTestMutation(hrRefs.acknowledgeWarning, acknowledge as never);
    letters(letter("a", { version: 3 }));
    open("?view=letters&letter=a");
    fireEvent.change(screen.getByRole("textbox", { name: "Your statement" }), {
      target: { value: "  หมวกอยู่ที่ช่าง  " },
    });
    fireEvent.click(button());
    fireEvent.click(screen.getByRole("button", { name: /Saving|Acknowledge/ }));
    expect(acknowledge).toHaveBeenCalledTimes(1);
    expect(acknowledge).toHaveBeenCalledWith({
      requestId: expect.any(String),
      warningId: "a",
      expectedVersion: 3,
      statement: "หมวกอยู่ที่ช่าง",
    });
    letters(
      letter("a", {
        version: 4,
        status: "ACKNOWLEDGED",
        acknowledgedAt: Date.parse("2026-12-26T09:30:00+07:00"),
        employeeStatement: "หมวกอยู่ที่ช่าง",
      }),
    );
    await act(async () => finish(ok({ written: true, documentId: "a" })));
    cleanup();
    open("?view=letters&letter=a");
    expect(screen.queryByRole("button", { name: "Acknowledge" })).toBeNull();
    expect(screen.getByText("หมวกอยู่ที่ช่าง")).toBeVisible();
    expect(screen.getAllByText("Acknowledged")).toHaveLength(2);
    expect(screen.getByText(/26 Dec 2026.*09:30/)).toBeVisible();
  });

  it("sends no empty statement, and says why it was refused", async () => {
    const acknowledge = vi.fn(async (_: object) =>
      ok({ written: false, error: { code: "WARNING_NOT_OPEN" } }),
    );
    registerTestMutation(hrRefs.acknowledgeWarning, acknowledge as never);
    letters(letter("a"));
    open("?view=letters&letter=a");
    fireEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This letter was already acknowledged or cancelled",
    );
    expect(acknowledge.mock.calls[0]?.[0]).not.toHaveProperty("statement");
  });

  it("says that a cancelled letter no longer counts, and asks nothing", () => {
    letters(letter("a", { status: "CANCELLED" }));
    open("?view=letters&letter=a");
    expect(screen.getByText("This letter no longer counts")).toBeVisible();
    expect(screen.queryByText("Counts until")).toBeNull();
    expect(screen.queryByRole("button", { name: "Acknowledge" })).toBeNull();
  });

  it("opens a file of the letter in a tab of its own", async () => {
    const tab = { opener: {}, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as never);
    const sign = vi.fn(async (_: object) =>
      ok({ written: true, url: "https://files.test/photo" }),
    );
    registerTestMutation(hrRefs.openMyWarningFile, sign as never);
    letters(letter("a"));
    open("?view=letters&letter=a");
    fireEvent.click(screen.getByRole("button", { name: "Open photo.jpg" }));
    await waitFor(() =>
      expect(tab.location.replace).toHaveBeenCalledWith(
        "https://files.test/photo",
      ),
    );
    expect(sign).toHaveBeenCalledWith({
      warningId: "a",
      attachmentId: "photo",
    });
  });
});
