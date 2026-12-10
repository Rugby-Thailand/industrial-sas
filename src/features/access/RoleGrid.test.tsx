import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../../tests/fixtures/intl-render";

import { RoleGrid } from "./RoleGrid";
import { buildRegistryGridRows } from "./roleGridRegistry";
import {
  isReadLocked,
  toggleRoleCell,
  type RoleGridRow,
} from "./roleGridModel";

const SAMPLE_ROWS: readonly RoleGridRow[] = [
  {
    featureKey: "customers",
    label: "Customers",
    scope: "ORG",
    deleteMode: "archive",
    deleteNote: "Archive and Restore",
    alsoGatesNote: "Customer linking, catalogue and workspace",
    cells: {
      read: { code: "masterData.customer.read" },
      create: { code: "masterData.customer.create" },
      update: { code: "masterData.customer.manage" },
      delete: { code: "masterData.customer.archive" },
    },
  },
  {
    featureKey: "buildings",
    label: "Buildings",
    scope: "WAREHOUSE",
    deleteMode: "archive",
    deleteNote: "Archive only; Reactivate and Return to Draft stay on Activate",
    cells: {
      read: { code: "masterData.storageLayout.read" },
      create: { code: "masterData.storageLayout.create" },
      update: { code: "masterData.storageLayout.update" },
      delete: { code: "masterData.storageLayout.archive" },
      extra: {
        label: "Activate",
        code: "masterData.storageLayout.activate",
      },
    },
  },
  {
    featureKey: "scannedRecords",
    label: "Scanned records",
    scope: "WAREHOUSE",
    deleteMode: "permanent",
    cells: {
      read: { code: "finishedGoods.scanRecords.read" },
      create: { code: "finishedGoods.scanRecords.create" },
      update: { code: "finishedGoods.scanRecords.update" },
      delete: { code: "finishedGoods.scanRecords.delete" },
    },
  },
  {
    featureKey: "companyHolidays",
    label: "Company holidays",
    scope: "WAREHOUSE",
    deleteMode: "permanent",
    cells: {
      read: { code: "hr.holidays.read" },
      create: { code: "hr.holidays.create" },
      update: { code: "hr.holidays.update" },
      delete: { code: "hr.holidays.delete" },
    },
  },
  {
    featureKey: "purchaseRequestsOwn",
    label: "Purchase requests (own)",
    scope: "ORG",
    switchOff: true,
    deleteMode: "none",
    cells: {
      read: { code: "procurement.request.own" },
      create: { code: "procurement.request.create" },
      update: { code: "procurement.request.update" },
    },
  },
  {
    featureKey: "finishedGoodsLayoutBundled",
    label: "Finished Goods & Layout operations (bundled)",
    scope: "WAREHOUSE",
    deleteMode: "none",
    alsoGatesNote:
      "Zones, imports, named layouts, finished-goods batches, pallets, scanning and workflow",
    cells: {
      update: {
        code: "masterData.storageLayout.manage",
        requiresRead: false,
      },
    },
  },
];

function StatefulRoleGrid({
  rows = SAMPLE_ROWS,
  initialCodes = [],
  pendingApprovalCodes,
  readOnly,
  singleAdminMode,
  onCodesChange,
}: {
  readonly rows?: readonly RoleGridRow[];
  readonly initialCodes?: readonly string[];
  readonly pendingApprovalCodes?: readonly string[];
  readonly readOnly?: boolean;
  readonly singleAdminMode?: boolean;
  readonly onCodesChange?: (codes: readonly string[]) => void;
}) {
  const [codes, setCodes] = useState<readonly string[]>(initialCodes);
  return (
    <RoleGrid
      rows={rows}
      selectedCodes={codes}
      onChange={(next) => {
        setCodes(next);
        onCodesChange?.(next);
      }}
      {...(pendingApprovalCodes === undefined ? {} : { pendingApprovalCodes })}
      {...(readOnly === undefined ? {} : { readOnly })}
      {...(singleAdminMode === undefined ? {} : { singleAdminMode })}
    />
  );
}

describe("roleGridModel", () => {
  const customersRow = SAMPLE_ROWS[0]!;
  const purchaseRequestsRow = SAMPLE_ROWS[4]!;
  const buildingsRow = SAMPLE_ROWS[1]!;

  it("auto-ticks Read when a write cell is ticked and keeps Update independent of Delete", () => {
    const afterUpdate = toggleRoleCell([], customersRow, "update");
    expect(afterUpdate.blockedReason).toBeUndefined();
    expect(afterUpdate.codes).toEqual([
      "masterData.customer.manage",
      "masterData.customer.read",
    ]);
    expect(afterUpdate.codes).not.toContain("masterData.customer.archive");
    expect(isReadLocked(afterUpdate.codes, customersRow)).toBe(true);
  });

  it("blocks clearing Read while any requiresRead write cell is selected", () => {
    const selected = ["masterData.customer.read", "masterData.customer.manage"];
    const attempt = toggleRoleCell(selected, customersRow, "read");
    expect(attempt.blockedReason).toBe("READ_REQUIRED");
    expect(attempt.codes).toEqual(selected);
  });

  it("allows clearing Read once all requiresRead write cells are cleared", () => {
    const withoutUpdate = toggleRoleCell(
      ["masterData.customer.read", "masterData.customer.manage"],
      customersRow,
      "update",
    );
    expect(isReadLocked(withoutUpdate.codes, customersRow)).toBe(false);

    const withoutRead = toggleRoleCell(
      withoutUpdate.codes,
      customersRow,
      "read",
    );
    expect(withoutRead.blockedReason).toBeUndefined();
    expect(withoutRead.codes).toEqual([]);
  });

  it("auto-ticks Read for requiresRead extra actions and respects requiresRead: false opt-out", () => {
    const withActivate = toggleRoleCell([], buildingsRow, "extra");
    expect(withActivate.codes).toEqual([
      "masterData.storageLayout.activate",
      "masterData.storageLayout.read",
    ]);
    expect(isReadLocked(withActivate.codes, buildingsRow)).toBe(true);

    const optOutRow: RoleGridRow = {
      ...buildingsRow,
      cells: {
        ...buildingsRow.cells,
        extra: {
          label: "Activate",
          code: "masterData.storageLayout.activate",
          requiresRead: false,
        },
      },
    };
    const withoutRead = toggleRoleCell([], optOutRow, "extra");
    expect(withoutRead.codes).toEqual(["masterData.storageLayout.activate"]);
    expect(isReadLocked(withoutRead.codes, optOutRow)).toBe(false);
  });

  it("ignores toggling Delete on a row with deleteMode none", () => {
    const res = toggleRoleCell([], purchaseRequestsRow, "delete");
    expect(res.codes).toEqual([]);
    expect(res.blockedReason).toBeUndefined();
  });
});

describe("RoleGrid", () => {
  it("E1.3: displays the 5 registry Delete labels and prevents selecting Delete on Purchase requests", () => {
    renderWithIntl(<StatefulRoleGrid />, { locale: "en" });

    const customersRow = screen.getByTestId("role-grid-row-customers");
    expect(within(customersRow).getByText("Archive")).toBeInTheDocument();
    expect(
      within(customersRow).getByText("Archive and Restore"),
    ).toBeInTheDocument();
    expect(
      within(customersRow).getByText(
        "Also gates: Customer linking, catalogue and workspace",
      ),
    ).toBeInTheDocument();

    const buildingsRow = screen.getByTestId("role-grid-row-buildings");
    expect(within(buildingsRow).getByText("Archive")).toBeInTheDocument();
    expect(
      within(buildingsRow).getByText(
        "Archive only; Reactivate and Return to Draft stay on Activate",
      ),
    ).toBeInTheDocument();

    const scannedRow = screen.getByTestId("role-grid-row-scannedRecords");
    expect(within(scannedRow).getByText("Permanent")).toBeInTheDocument();

    const holidaysRow = screen.getByTestId("role-grid-row-companyHolidays");
    expect(within(holidaysRow).getByText("Permanent")).toBeInTheDocument();

    const prRow = screen.getByTestId("role-grid-row-purchaseRequestsOwn");
    expect(within(prRow).getByText("Not offered")).toBeInTheDocument();
    expect(
      within(prRow).queryByRole("checkbox", {
        name: /Delete on Purchase requests/i,
      }),
    ).toBeNull();

    const bundledRow = screen.getByTestId(
      "role-grid-row-finishedGoodsLayoutBundled",
    );
    expect(
      within(bundledRow).getByText(
        "Finished Goods & Layout operations (bundled)",
      ),
    ).toBeInTheDocument();
    expect(
      within(bundledRow).getByText(/Zones, imports, named layouts/),
    ).toBeInTheDocument();
  });

  it("E1.4: ticking Update on Customers auto-ticks Read, blocks clearing Read with hint, and keeps Delete independent", async () => {
    const user = userEvent.setup();
    const onCodesChange = vi.fn();
    renderWithIntl(<StatefulRoleGrid onCodesChange={onCodesChange} />, {
      locale: "en",
    });

    const customersRow = screen.getByTestId("role-grid-row-customers");
    const readBox = within(customersRow).getByRole("checkbox", {
      name: /Read on Customers/i,
    });
    const updateBox = within(customersRow).getByRole("checkbox", {
      name: /Update on Customers/i,
    });
    const deleteBox = within(customersRow).getByRole("checkbox", {
      name: /Delete on Customers/i,
    });

    expect(readBox).not.toBeChecked();
    expect(updateBox).not.toBeChecked();
    expect(deleteBox).not.toBeChecked();

    await user.click(updateBox);

    expect(updateBox).toBeChecked();
    expect(readBox).toBeChecked();
    expect(readBox).toHaveAttribute("aria-disabled", "true");
    expect(deleteBox).not.toBeChecked();
    expect(onCodesChange).toHaveBeenLastCalledWith([
      "masterData.customer.manage",
      "masterData.customer.read",
    ]);

    // Try to clear Read while Update is ticked.
    await user.click(readBox);

    expect(readBox).toBeChecked();
    const hint = screen.getByTestId("role-grid-read-locked-hint-customers");
    expect(hint).toHaveAttribute("role", "status");
    expect(hint).toHaveTextContent(
      "Read stays selected on Customers while write permissions are enabled.",
    );
    expect(deleteBox).not.toBeChecked();

    // Clearing Update unlocks Read so Read can be cleared cleanly.
    await user.click(updateBox);
    expect(updateBox).not.toBeChecked();
    expect(readBox).toBeChecked();
    expect(readBox).not.toHaveAttribute("aria-disabled");

    await user.click(readBox);
    expect(readBox).not.toBeChecked();
  });

  it("E5.2: displays Off badge on switched-off rows while keeping their cells editable", async () => {
    const user = userEvent.setup();
    const onCodesChange = vi.fn();
    renderWithIntl(<StatefulRoleGrid onCodesChange={onCodesChange} />, {
      locale: "en",
    });

    const prRow = screen.getByTestId("role-grid-row-purchaseRequestsOwn");
    expect(within(prRow).getByText("Off")).toBeInTheDocument();

    const createBox = within(prRow).getByRole("checkbox", {
      name: /Create on Purchase requests/i,
    });
    const readBox = within(prRow).getByRole("checkbox", {
      name: /Read on Purchase requests/i,
    });

    expect(createBox).toBeEnabled();
    await user.click(createBox);

    expect(createBox).toBeChecked();
    expect(readBox).toBeChecked();
    expect(onCodesChange).toHaveBeenLastCalledWith([
      "procurement.request.create",
      "procurement.request.own",
    ]);
  });

  it("Q4: marks cells awaiting second-administrator approval and shows single-admin warning when enabled", () => {
    renderWithIntl(
      <StatefulRoleGrid
        initialCodes={[
          "finishedGoods.scanRecords.read",
          "finishedGoods.scanRecords.delete",
        ]}
        pendingApprovalCodes={["finishedGoods.scanRecords.delete"]}
        singleAdminMode
      />,
      { locale: "en" },
    );

    const scannedRow = screen.getByTestId("role-grid-row-scannedRecords");
    expect(
      within(scannedRow).getByText(
        "Pending 2nd admin approval · expires in 48h",
      ),
    ).toBeInTheDocument();
    expect(
      within(scannedRow).getByRole("checkbox", {
        name: /Delete on Scanned records \(pending 2nd admin approval\)/i,
      }),
    ).toBeChecked();

    expect(
      screen.getByTestId("role-grid-single-admin-warning"),
    ).toHaveTextContent(/only 1 active access administrator/i);
  });

  it("E2.2: renders seeded built-in roles in readOnly mode with disabled controls", async () => {
    const user = userEvent.setup();
    const onCodesChange = vi.fn();
    renderWithIntl(
      <StatefulRoleGrid
        initialCodes={["masterData.customer.read"]}
        readOnly
        onCodesChange={onCodesChange}
      />,
      { locale: "en" },
    );

    expect(screen.getByTestId("role-grid-readonly-notice")).toHaveTextContent(
      /Built-in roles are fixed templates/i,
    );

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes.length).toBeGreaterThan(0);
    for (const checkbox of checkboxes) {
      expect(checkbox).toBeDisabled();
    }

    await user.click(checkboxes[0]!);
    expect(onCodesChange).not.toHaveBeenCalled();
  });

  it("renders localized Thai copy cleanly", () => {
    renderWithIntl(
      <StatefulRoleGrid
        pendingApprovalCodes={["finishedGoods.scanRecords.delete"]}
      />,
      { locale: "th" },
    );

    expect(
      screen.getByRole("region", { name: "ตารางสิทธิ์ของบทบาท" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("ลบถาวร").length).toBeGreaterThan(0);
    expect(screen.getAllByText("เก็บถาวร").length).toBeGreaterThan(0);
    expect(screen.getAllByText("ไม่มีให้ใช้งาน").length).toBeGreaterThan(0);
    expect(screen.getByText("ปิดใช้งาน")).toBeInTheDocument();
    expect(
      screen.getByText("รอผู้ดูแลคนที่ 2 อนุมัติ · หมดอายุใน 48 ชม."),
    ).toBeInTheDocument();
  });
});

/** The grid exactly as the Roles tab builds it from the feature registry. */
function RegistryRoleGrid({
  switchedOffKeys,
  onCodesChange,
}: {
  readonly switchedOffKeys: readonly string[];
  readonly onCodesChange?: (codes: readonly string[]) => void;
}) {
  const t = useTranslations("Access");
  const rows = useMemo(
    () => buildRegistryGridRows((key) => t(key as never), switchedOffKeys),
    [t, switchedOffKeys],
  );
  return (
    <StatefulRoleGrid
      rows={rows}
      {...(onCodesChange === undefined ? {} : { onCodesChange })}
    />
  );
}

describe("RoleGrid built from the feature registry", () => {
  it("E1.3, E1.4, E5.2: shows the registry Delete labels, ticks Read with writes, and keeps a switched-off row editable", async () => {
    const user = userEvent.setup();
    const onCodesChange = vi.fn();
    renderWithIntl(
      <RegistryRoleGrid
        switchedOffKeys={["finishedGoods.scanRecords"]}
        onCodesChange={onCodesChange}
      />,
      { locale: "en" },
    );
    const row = (key: string) => screen.getByTestId(`role-grid-row-${key}`);

    expect(within(row("customers")).getByText("Archive")).toBeVisible();
    expect(within(row("buildings")).getByText("Archive")).toBeVisible();
    expect(within(row("scanRecords")).getByText("Permanent")).toBeVisible();
    expect(within(row("companyHolidays")).getByText("Permanent")).toBeVisible();
    expect(
      within(row("purchaseRequestsOwn")).getByText("Not offered"),
    ).toBeVisible();
    expect(
      within(row("purchaseRequestsOwn")).queryByRole("checkbox", {
        name: /^Delete on/,
      }),
    ).toBeNull();

    // Only the switched-off feature is badged, and its cells stay editable.
    expect(within(row("scanRecords")).getByText("Off")).toBeVisible();
    expect(within(row("buildings")).queryByText("Off")).toBeNull();
    const scanned = within(row("scanRecords"));
    await user.click(scanned.getByRole("checkbox", { name: /^Update on/ }));
    expect(scanned.getByRole("checkbox", { name: /^Read on/ })).toBeChecked();
    expect(
      scanned.getByRole("checkbox", { name: /^Delete on/ }),
    ).not.toBeChecked();
    expect([...onCodesChange.mock.lastCall![0]].sort()).toEqual([
      "finishedGoods.scanRecords.read",
      "finishedGoods.scanRecords.update",
    ]);
  });
});
