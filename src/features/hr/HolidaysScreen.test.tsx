import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { hrRefs } from "@/lib/convex/hrApi";
import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { CODE } from "../../../convex/model/authorization/featureRegistry";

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

const songkran = {
  id: "hol-songkran",
  date: "2026-04-13",
  name: "Songkran Day",
  type: "COMPANY",
  workBasisPoints: 30_000,
  overtimeBasisPoints: null,
};
const outside = vi.hoisted(() => ({ rows: [] as readonly object[] }));
vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery: (
    ref: Parameters<typeof getFunctionName>[0],
    args: { readonly year?: number } | "skip",
  ) => {
    if (args === "skip") return undefined;
    const rows = args.year === 2026 ? [songkran] : [];
    if (getFunctionName(ref) === "hr/holidayCalendars:siteHolidays")
      return {
        ok: true,
        value: {
          ok: true,
          items: rows,
          ...(outside.rows.length === 0 ? {} : { outside: outside.rows }),
        },
      };
    if (getFunctionName(ref) === "hr/self:holidays")
      return {
        ok: true,
        value: {
          ok: true,
          holidays: rows,
          employee: { site: { id: "wh-1", code: "BN", name: "Bang Na" } },
        },
      };
    return undefined;
  },
}));

const R = CODE.companyHolidays.read;
const C = CODE.companyHolidays.create;
const U = CODE.companyHolidays.update;
const D = CODE.companyHolidays.delete;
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
        grantedCodes,
      }}
    >
      <HrHolidaysScreen />
    </EffectiveGrantsProvider>,
    { locale },
  );
}

const NAME = /^Name(?! in English)/;
const openForm = () =>
  fireEvent.click(screen.getByRole("button", { name: "Add a holiday" }));

describe("HolidaysScreen granular action gating (E3.2, E3.3, E3.4)", () => {
  beforeEach(() => {
    mocks.saveHoliday.mockReset();
    mocks.deleteHoliday.mockReset();
    mocks.saveHoliday.mockResolvedValue(SAVED);
    mocks.deleteHoliday.mockResolvedValue(SAVED);
    registerTestMutation(hrRefs.saveHoliday, mocks.saveHoliday);
    registerTestMutation(hrRefs.deleteHoliday, mocks.deleteHoliday);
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
      renderHolidays(grantedCodes);

      const addBtn = screen.queryByRole("button", { name: "Add a holiday" });
      if (expectSaveForm) expect(addBtn).toBeVisible();
      else expect(addBtn).toBeNull();

      // A whole year is made of new dates.
      const yearBtn = screen.queryByRole("button", { name: "Set 2026" });
      if (grantedCodes.includes(C)) expect(yearBtn).toBeVisible();
      else expect(yearBtn).toBeNull();

      const editBtn = screen.queryByRole("button", {
        name: "Rename Songkran Day",
      });
      if (expectEditRow) expect(editBtn).toBeVisible();
      else expect(editBtn).toBeNull();

      const removeBtn = screen.queryByRole("button", {
        name: "Remove Songkran Day",
      });
      if (expectDeleteRow) expect(removeBtn).toBeVisible();
      else expect(removeBtn).toBeNull();
    },
  );

  it("keeps existing holiday name strictly read-only for R+C without Update, while allowing a new date (E3.3)", async () => {
    renderHolidays([R, C]);
    openForm();

    const dateInput = screen.getByLabelText(/^Date/);
    const nameInput = screen.getByLabelText(NAME);
    const saveButton = screen.getByTestId("company-holiday-save");

    // Choosing an existing holiday date locks the name field as read-only and blocks saving
    fireEvent.change(dateInput, { target: { value: "2026-04-13" } });
    expect(nameInput).toHaveValue("Songkran Day");
    expect(nameInput).toHaveAttribute("readonly");
    expect(saveButton).toBeDisabled();
    expect(
      screen.getByText("This date has a holiday. You may not change its name."),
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
      screen.getByRole("button", { name: "Remove Songkran Day" }),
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
      text: "You don't have Remove Songkran Day on Company holidays · R-HOL-9",
    },
    {
      locale: "th" as const,
      text: "คุณไม่มีสิทธิ์ลบ Songkran Dayในวันหยุดบริษัท · R-HOL-9",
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
    openForm();

    fireEvent.change(screen.getByLabelText(/^Date/), {
      target: { value: "2026-05-01" },
    });
    fireEvent.change(screen.getByLabelText(NAME), {
      target: { value: "Labour Day" },
    });
    fireEvent.click(screen.getByTestId("company-holiday-save"));

    await waitFor(() => expect(mocks.saveHoliday).toHaveBeenCalled());
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByLabelText(NAME)).toHaveValue("Labour Day");
  });
});

it("shows an employee without the holiday right only their own year to read", () => {
  renderHolidays([]);
  expect(screen.getByRole("group", { name: "Next holiday" })).toHaveTextContent(
    "Songkran Day",
  );
  expect(screen.getByText("in 12 days")).toBeVisible();
  expect(
    screen.getAllByRole("button").map((button) => button.ariaLabel),
  ).toEqual(["Previous year", "Next year", "Download list"]);
});

it("removes a date at once and puts it back on Undo", async () => {
  const remove = vi.fn().mockResolvedValue(SAVED);
  const save = vi.fn().mockResolvedValue(SAVED);
  registerTestMutation(hrRefs.deleteHoliday, remove);
  registerTestMutation(hrRefs.saveHoliday, save);
  renderHolidays([R, C, D]);
  fireEvent.click(screen.getByRole("button", { name: "Remove Songkran Day" }));
  expect(await screen.findByText("Songkran Day removed")).toBeVisible();
  expect(remove).toHaveBeenCalledWith(
    expect.objectContaining({ holidayId: "hol-songkran" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Put back")).toBeVisible();
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      warehouseId: "wh-1",
      date: "2026-04-13",
      name: "Songkran Day",
      // With the kind and the pay that were agreed for it.
      restore: { type: "COMPANY", workBasisPoints: 30_000 },
    }),
  );
});

describe("a year in the wrong calendar", () => {
  const save = vi.fn();
  beforeEach(() => {
    save.mockReset().mockResolvedValue(SAVED);
    registerTestMutation(hrRefs.saveHoliday, save);
  });
  const add = (date: string) => {
    fireEvent.change(screen.getByLabelText(/^Date/), {
      target: { value: date },
    });
    fireEvent.change(screen.getByLabelText(NAME), {
      target: { value: "Labour Day" },
    });
    fireEvent.click(screen.getByTestId("company-holiday-save"));
  };

  it("saves 2569 as 2026 and refuses a year no page shows", async () => {
    renderHolidays([R, C]);
    openForm();
    add("1999-05-01");
    expect(screen.getByText("Choose a year from 2000 to 2200")).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    add("2569-05-01");
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ date: "2026-05-01" }),
      ),
    );
  });

  it("shows a date that was saved so before, to be removed for good", async () => {
    outside.rows = [{ id: "hol-2570", date: "2570-05-01", name: "Labour Day" }];
    const remove = vi.fn().mockResolvedValue(SAVED);
    registerTestMutation(hrRefs.deleteHoliday, remove);
    renderHolidays([R, C, D]);
    outside.rows = [];
    expect(screen.getByText("Wrong year")).toBeVisible();
    expect(screen.getByText(/1 May 2570/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Remove Labour Day" }));
    expect(await screen.findByText("Labour Day removed")).toBeVisible();
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({ holidayId: "hol-2570" }),
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
