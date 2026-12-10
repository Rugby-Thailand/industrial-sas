import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { HOLIDAY_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";

import { HrHolidaysScreen } from "./HolidaysScreen";

const mocks = vi.hoisted(() => ({
  saveHoliday: vi.fn(),
  deleteHoliday: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/hr/holidays",
  Link: ({ href, children, ...rest }: ComponentProps<"a">) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    permissions: ["hr.self.access"],
    today: "2026-04-01",
    timezone: "Asia/Bangkok",
    timezoneSupported: true,
    employee: { code: "EMP-001", displayName: "Staff" },
    sites: [{ id: "wh-1", code: "BN", name: "Bang Na" }],
    identityKey: "org-1:user-1",
    organizationName: "Demo Co",
  }),
}));

vi.mock("@/hooks/useHrQuery", () => ({
  useHrQuery: () => ({
    ok: true,
    value: {
      ok: true,
      year: 2026,
      complete: true,
      employee: {
        site: { id: "wh-1", code: "BN", name: "Bang Na" },
      },
      nextHoliday: {
        id: "hol-songkran",
        date: "2026-04-13",
        name: "Songkran Day",
      },
      holidays: [
        {
          id: "hol-songkran",
          date: "2026-04-13",
          name: "Songkran Day",
        },
      ],
    },
  }),
}));

vi.mock("convex/react", () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref);
    if (name.endsWith(":saveHoliday")) return mocks.saveHoliday;
    if (name.endsWith(":deleteHoliday")) return mocks.deleteHoliday;
    return vi.fn();
  },
}));

const R = HOLIDAY_PERMISSION.read;
const C = HOLIDAY_PERMISSION.create;
const U = HOLIDAY_PERMISSION.update;
const D = HOLIDAY_PERMISSION.delete;
const SAVED = {
  ok: true,
  requestId: "R-OK",
  value: { written: true, documentId: "hol-new", replayed: false },
};

function renderHolidays(grantedCodes: string[], locale: "en" | "th" = "en") {
  renderWithIntl(
    <EffectiveGrantsProvider
      value={{
        ready: true,
        permissionMode: "granular",
        grantedCodes,
        switchedOffKeys: [],
      }}
    >
      <HrHolidaysScreen />
    </EffectiveGrantsProvider>,
    { locale },
  );
}

describe("HolidaysScreen granular action gating (E3.2, E3.3, E3.4)", () => {
  beforeEach(() => {
    mocks.saveHoliday.mockReset();
    mocks.deleteHoliday.mockReset();
    mocks.saveHoliday.mockResolvedValue(SAVED);
    mocks.deleteHoliday.mockResolvedValue(SAVED);
  });

  it.each([
    {
      label: "R (read only)",
      grantedCodes: [R],
      expectSaveForm: false,
      expectEditRow: false,
      expectDeleteRow: false,
    },
    {
      label: "R+C",
      grantedCodes: [R, C],
      expectSaveForm: true,
      expectEditRow: false,
      expectDeleteRow: false,
    },
    {
      label: "R+U",
      grantedCodes: [R, U],
      expectSaveForm: true,
      expectEditRow: true,
      expectDeleteRow: false,
    },
    {
      label: "R+D",
      grantedCodes: [R, D],
      expectSaveForm: false,
      expectEditRow: false,
      expectDeleteRow: true,
    },
    {
      label: "R+C+U+D",
      grantedCodes: [R, C, U, D],
      expectSaveForm: true,
      expectEditRow: true,
      expectDeleteRow: true,
    },
  ])(
    "shows exact granted buttons for $label",
    ({ grantedCodes, expectSaveForm, expectEditRow, expectDeleteRow }) => {
      renderWithIntl(
        <EffectiveGrantsProvider
          value={{
            ready: true,
            permissionMode: "granular",
            grantedCodes,
            switchedOffKeys: [],
          }}
        >
          <HrHolidaysScreen />
        </EffectiveGrantsProvider>,
        { locale: "en" },
      );

      const saveBtn = screen.queryByTestId("company-holiday-save");
      if (expectSaveForm) expect(saveBtn).toBeVisible();
      else expect(saveBtn).toBeNull();

      const editBtn = screen.queryByRole("button", {
        name: "Edit Songkran Day",
      });
      if (expectEditRow) expect(editBtn).toBeVisible();
      else expect(editBtn).toBeNull();

      const removeBtn = screen.queryByRole("button", {
        name: "Remove holiday Songkran Day",
      });
      if (expectDeleteRow) expect(removeBtn).toBeVisible();
      else expect(removeBtn).toBeNull();
    },
  );

  it("keeps existing holiday name strictly read-only for R+C without Update, while allowing a new date (E3.3)", async () => {
    renderWithIntl(
      <EffectiveGrantsProvider
        value={{
          ready: true,
          permissionMode: "granular",
          grantedCodes: [R, C],
          switchedOffKeys: [],
        }}
      >
        <HrHolidaysScreen />
      </EffectiveGrantsProvider>,
      { locale: "en" },
    );

    const dateInput = screen.getByLabelText(/^Date/);
    const nameInput = screen.getByLabelText(/^Holiday name/);
    const saveButton = screen.getByTestId("company-holiday-save");

    // Choosing an existing holiday date locks the name field as read-only and blocks saving
    fireEvent.change(dateInput, { target: { value: "2026-04-13" } });
    expect(nameInput).toHaveValue("Songkran Day");
    expect(nameInput).toHaveAttribute("readonly");
    expect(saveButton).toBeDisabled();
    expect(
      screen.getByText(
        "Existing holiday names are read-only without Update permission.",
      ),
    ).toBeVisible();

    // Switching to a brand-new date unlocks the name field and saves cleanly
    fireEvent.change(dateInput, { target: { value: "2026-05-01" } });
    expect(nameInput).not.toHaveAttribute("readonly");
    fireEvent.change(nameInput, { target: { value: "Labour Day" } });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await waitFor(() =>
      expect(mocks.saveHoliday).toHaveBeenCalledWith(
        expect.objectContaining({
          warehouseId: "wh-1",
          date: "2026-05-01",
          name: "Labour Day",
        }),
      ),
    );
  });

  it("states a closing period refusal with its request ID (E3.4)", async () => {
    mocks.deleteHoliday.mockResolvedValue({
      ok: true,
      requestId: "R-HOL-77",
      value: {
        written: false,
        error: { code: "HR_PERIOD_CLOSING", field: "holidayId" },
      },
    });
    renderHolidays([R, D]);

    fireEvent.click(
      screen.getByRole("button", { name: "Remove holiday Songkran Day" }),
    );
    expect(
      await screen.findByText(
        "This HR period is closing and cannot be changed · R-HOL-77",
      ),
    ).toBeVisible();
  });

  it.each([
    {
      locale: "en" as const,
      text: "You don't have Remove holiday Songkran Day on Company holidays · R-HOL-9",
    },
    {
      locale: "th" as const,
      text: "คุณไม่มีสิทธิ์ลบวันหยุด Songkran Dayในวันหยุดบริษัท · R-HOL-9",
    },
  ])(
    "names the refused action and feature in $locale (E3.4)",
    async ({ locale, text }) => {
      mocks.deleteHoliday.mockResolvedValue({
        ok: false,
        requestId: "R-HOL-9",
        denial: {
          kind: "AUTHORIZATION_DENIED",
          code: "AUTHORIZATION_DENIED",
          reason: "NO_PERMISSION",
          requestId: "R-HOL-9",
        },
      });
      renderHolidays([R, D], locale);

      fireEvent.click(screen.getByRole("button", { name: /Songkran Day/ }));
      expect(await screen.findByText(text)).toBeVisible();
    },
  );

  it("keeps the form when the server refuses a save instead of reporting it saved", async () => {
    mocks.saveHoliday.mockResolvedValue({
      ok: true,
      requestId: "R-HOL-5",
      value: { written: false, error: { code: "DATE_INVALID", field: "date" } },
    });
    renderHolidays([R, C]);

    fireEvent.change(screen.getByLabelText(/^Date/), {
      target: { value: "2026-05-01" },
    });
    fireEvent.change(screen.getByLabelText(/^Holiday name/), {
      target: { value: "Labour Day" },
    });
    fireEvent.click(screen.getByTestId("company-holiday-save"));

    await waitFor(() => expect(mocks.saveHoliday).toHaveBeenCalled());
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByLabelText(/^Holiday name/)).toHaveValue("Labour Day");
  });
});
