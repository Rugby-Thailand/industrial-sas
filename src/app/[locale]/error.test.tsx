import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useObservability } from "@/components/providers/ObservabilityProvider";
import type { ObservabilityEvent } from "@/lib/observability/event";
import type { ObservabilityPort } from "@/lib/observability/port";
import { APPLICATION_RENDER_ERROR_CODE } from "@/lib/observability/applicationError";
import { renderWithIntl } from "../../../tests/fixtures/intl-render";

const navigation = vi.hoisted(() => ({ pathname: "/finished-goods" }));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

import LocaleError from "./error";

vi.mock("@/components/providers/ObservabilityProvider", () => ({
  useObservability: vi.fn(),
}));

const recordingPort = (): ObservabilityPort & {
  readonly events: ObservabilityEvent[];
} => {
  const events: ObservabilityEvent[] = [];
  return { events, record: (event) => void events.push(event) };
};

describe("locale error boundary", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("renders Thai recovery copy, retries, and reports no error text", () => {
    navigation.pathname = "/finished-goods";
    const port = recordingPort();
    vi.mocked(useObservability).mockReturnValue(port);
    const retry = vi.fn();
    const error = new Error("SKU BOLT-M8 failed for tenant secret");

    renderWithIntl(<LocaleError error={error} retry={retry} />);

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "เกิดข้อผิดพลาดที่ไม่คาดคิด",
      }),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "หน้าจอนี้ทำงานต่อไม่ได้",
    );
    // Access is unknown outside the shell, so the start page is named
    // neutrally; the start route redirects each member by permission.
    const start = screen.getByRole("link", { name: "ไปหน้าเริ่มต้น" });
    expect(start).toHaveAttribute("href", "/dashboard");
    // Retrying is the primary action; the start page is the way out.
    const again = screen.getByRole("button", { name: "ลองใหม่" });
    expect(again).toHaveAttribute("data-variant", "default");
    expect(start).toHaveAttribute("data-variant", "outline");
    expect(
      again.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(again);
    expect(retry).toHaveBeenCalledOnce();
    expect(port.events).toHaveLength(1);
    expect(port.events[0]).toMatchObject({
      code: APPLICATION_RENDER_ERROR_CODE,
      severity: "error",
      dimensions: { boundary: "locale" },
    });
    expect(JSON.stringify(port.events)).not.toContain("BOLT-M8");
    expect(JSON.stringify(port.events)).not.toContain("tenant secret");
  });

  it("offers no self-link when the start page itself failed", () => {
    navigation.pathname = "/dashboard";
    vi.mocked(useObservability).mockReturnValue(recordingPort());
    renderWithIntl(<LocaleError error={new Error("boom")} retry={vi.fn()} />, {
      locale: "en",
    });

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toHaveAttribute(
      "data-variant",
      "default",
    );
  });

  it("copies a safe support reference when a private route keeps failing", async () => {
    navigation.pathname = "/finished-goods/batches/private-customer";
    const port = recordingPort();
    vi.mocked(useObservability).mockReturnValue(port);
    const retry = vi.fn();
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderWithIntl(
      <LocaleError error={new Error("private record data")} retry={retry} />,
      { locale: "en" },
    );
    const again = screen.getByRole("button", { name: "Try again" });
    again.focus();
    fireEvent.click(again);
    expect(again).toHaveFocus();
    expect(retry).toHaveBeenCalledOnce();
    fireEvent.click(
      screen.getByRole("button", { name: "Copy support reference" }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const copied = String(writeText.mock.calls[0]);
    expect(copied).toContain("/finished-goods/batches/[id]");
    expect(copied).not.toMatch(/private|record data/);
    expect(port.events[0]?.dimensions).toMatchObject({
      route: "finished-goods.batches.[id]",
    });
  });
});
