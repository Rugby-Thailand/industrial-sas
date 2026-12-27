import { act, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";

const page = vi.hoisted(() => ({ path: "/dashboard" }));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  usePathname: () => page.path,
}));

import {
  ConnectionStallContext,
  type ConnectionStall,
} from "@/components/system/connectionStall";
import {
  ScanOwnerContext,
  setSenderMissing,
} from "@/components/system/keptScans";
import {
  addScan,
  type KeptScan,
  type NewScan,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";
import { ROUTES } from "@/lib/navigation";

import { ConnectionNotice } from "./ConnectionNotice";
import { useKeptNotice } from "./useKeptNotice";

const NOK: ScanOwner = { organizationId: "org-a", userId: "user-nok" };
const keep = (kind: KeptScan["kind"], more: Partial<NewScan> = {}) =>
  addScan(NOK, {
    warehouseId: "warehouse-1",
    kind,
    requestId: crypto.randomUUID(),
    content: {},
    kept: true,
    tried: false,
    ...more,
  });
function Strip() {
  return <ConnectionNotice focusFallbackId="page" instead={useKeptNotice()} />;
}
const show = (
  stall: ConnectionStall = null,
  { owner = NOK as ScanOwner | null, locale = "en" as "en" | "th" } = {},
) =>
  renderWithIntl(
    <ConnectionStallContext value={stall}>
      <ScanOwnerContext value={owner}>
        <Strip />
        <main id="page" tabIndex={-1} />
      </ScanOwnerContext>
    </ConnectionStallContext>,
    { locale, workspace: false },
  );
const strip = () => screen.queryByTestId("connection-notice");

beforeEach(() => {
  window.localStorage.clear();
  page.path = "/dashboard";
});

it("says nothing when nothing waits, or while a page only sends", () => {
  keep("put", { kept: false });
  show();
  expect(strip()).toBeNull();
});

it("says nothing of somebody else's scans", () => {
  keep("put");
  show(null, { owner: { ...NOK, userId: "user-dao" } });
  expect(strip()).toBeNull();
});

describe("without a signal", () => {
  it("counts what is kept, on every page, and says to keep the app open", () => {
    keep("put");
    keep("putAway");
    show("dropped");
    expect(strip()).toHaveTextContent(
      "No signal. 2 scans are kept. Keep the app open.",
    );
    // A reload could not load the page again.
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("No signal.");
  });

  it("leaves the hint to the page whose scans they are", () => {
    page.path = ROUTES.palletLoading;
    keep("put");
    show("dropped");
    expect(strip()).toHaveTextContent(/^No signal. 1 scan is kept.$/);
  });

  it("says it in Thai", () => {
    keep("put");
    show("dropped", { locale: "th" });
    expect(strip()).toHaveTextContent("ไม่มีสัญญาณ เก็บสแกนไว้ 1 รายการ");
  });

  it("says what it said before when nothing is kept", () => {
    show("dropped");
    expect(strip()).not.toBeNull();
    expect(strip()).not.toHaveTextContent("kept");
  });
});

describe("with a signal", () => {
  it("says that they go out", () => {
    keep("put");
    show();
    expect(strip()).toHaveTextContent(/^Sending 1 kept scan$/);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each([
    ["put", ROUTES.palletLoading],
    ["putAway", ROUTES.palletStore],
    ["confirm", ROUTES.palletStore],
  ] as const)("leads to the page that asks about a %s", (kind, href) => {
    keep(kind, { stopped: "ON_HOLD" });
    keep("put");
    show();
    expect(strip()).toHaveTextContent(
      "A kept scan needs an answer. 2 scans wait on this phone.",
    );
    expect(screen.getByRole("link", { name: "Go to it" })).toHaveAttribute(
      "href",
      href,
    );
  });

  it("does not lead to the page somebody is on", () => {
    page.path = ROUTES.palletStore;
    keep("putAway", { stopped: "PLACE_FULL" });
    show();
    expect(strip()).toHaveTextContent("A kept scan needs an answer.");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("offers to load the page again when nothing can send them", () => {
    keep("put");
    show();
    act(() => setSenderMissing(true));
    expect(strip()).toHaveTextContent(
      "There is a new version of the app. Load the page again to send 1 kept scan.",
    );
    expect(screen.getByRole("button", { name: "Reload page" })).toBeEnabled();
    act(() => setSenderMissing(false));
    expect(strip()).toHaveTextContent(/^Sending 1 kept scan$/);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("tells about one that is older than a day", () => {
    vi.spyOn(Date, "now").mockReturnValueOnce(Date.now() - 25 * 3_600_000);
    keep("put");
    show();
    expect(strip()).toHaveTextContent("A kept scan is older than a day.");
    expect(screen.getByRole("link", { name: "Go to it" })).toBeVisible();
    vi.restoreAllMocks();
  });
});
