import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { messagesFor } from "@/i18n/messages";
import { LOCALES } from "@/i18n/routing";
import { renderWithIntl } from "../../../tests/fixtures/intl-render";
import {
  FEATURE_CELLS,
  FEATURE_KEYS,
  STANDARD_ACTIONS,
} from "../../../convex/model/authorization/featureRegistry";

import { RoleGrid } from "./RoleGrid";

function StatefulRoleGrid({
  initialCodes = [],
  pendingApprovalCodes,
  readOnly,
  singleAdminMode,
  onCodesChange,
}: {
  readonly initialCodes?: readonly string[];
  readonly pendingApprovalCodes?: readonly string[];
  readonly readOnly?: boolean;
  readonly singleAdminMode?: boolean;
  readonly onCodesChange?: (codes: readonly string[]) => void;
}) {
  const [codes, setCodes] = useState<readonly string[]>(initialCodes);
  return (
    <RoleGrid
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

const row = (key: string) => screen.getByTestId(`role-grid-row-${key}`);

describe("RoleGrid", () => {
  it("hides both Staff LINE and Chat by default", () => {
    renderWithIntl(<StatefulRoleGrid />, { locale: "en" });
    expect(screen.queryByRole("columnheader", { name: "Chat" })).toBeNull();
    expect(screen.queryByText("Staff LINE")).toBeNull();
  });

  it("shows Thai Chat levels read-only on a built-in role and marks absent topics", () => {
    renderWithIntl(
      <RoleGrid
        selectedCodes={["staffLine.read", "staffLine.manage"]}
        staffLineEnabled
        readOnly
        chatLevels={[
          { topic: "stock", level: "ask", max: "ask" },
          { topic: "teamLeave", level: "askAndDo", max: "askAndDo" },
          { topic: "today", level: "off", max: "ask" },
        ]}
      />,
      { locale: "th" },
    );
    expect(screen.getByRole("columnheader", { name: "แชต" })).toBeVisible();
    expect(within(row("staffLine")).getByText("LINE พนักงาน")).toBeVisible();
    for (const cell of within(row("staffLine")).getAllByRole("checkbox")) {
      expect(cell).toBeChecked();
      expect(cell).toBeDisabled();
    }
    expect(within(row("buildings")).getByText("ถามได้")).toBeVisible();
    expect(within(row("hrTeamReview")).getByText("ถามและทำได้")).toBeVisible();
    expect(within(row("inventoryDashboard")).getByText("ปิด")).toBeVisible();
    expect(
      within(row("purchaseApprovals")).getByText("ไม่มีในแชต"),
    ).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("labels every feature and extra action in both languages", () => {
    const extras = FEATURE_CELLS.map(({ action }) => action).filter(
      (action) => !(STANDARD_ACTIONS as readonly string[]).includes(action),
    );
    for (const locale of LOCALES) {
      const { features, actions } = messagesFor(locale).Access as {
        features: Record<string, string>;
        actions: Record<string, string>;
      };
      const missing = [
        ...FEATURE_KEYS.filter((key) => !features[key]).map(
          (key) => `features.${key}`,
        ),
        ...extras
          .filter((action) => !actions[action])
          .map((action) => `actions.${action}`),
      ];
      expect([locale, missing]).toEqual([locale, []]);
    }
  });

  it("E1.3: shows each row's Delete label and notes, and offers no Delete on Purchase requests", () => {
    renderWithIntl(<StatefulRoleGrid />, { locale: "en" });

    const customers = within(row("customers"));
    expect(customers.getByText("Archive")).toBeVisible();
    expect(customers.getByText("Archive and Restore")).toBeVisible();
    expect(
      customers.getByText(
        "Also gates: Customer linking, catalogue and workspace",
      ),
    ).toBeVisible();

    const buildings = within(row("buildings"));
    expect(buildings.getByText("Archive")).toBeVisible();
    expect(
      buildings.getByText(
        "Archive only; Reactivate and Return to Draft stay on Activate",
      ),
    ).toBeVisible();

    expect(within(row("scanRecords")).getByText("Permanent")).toBeVisible();
    expect(within(row("companyHolidays")).getByText("Permanent")).toBeVisible();

    const requests = within(row("purchaseRequestsOwn"));
    expect(requests.getByText("Not offered")).toBeVisible();
    expect(requests.queryByRole("checkbox", { name: /^Delete on/ })).toBeNull();

    const layouts = within(row("buildingLayouts"));
    expect(layouts.getByText("Building layouts")).toBeVisible();
    expect(
      layouts.getByText(
        "Also gates: Zones and storage spots, layout imports and named locations",
      ),
    ).toBeVisible();
    const operations = within(row("finishedGoodsOperations"));
    expect(operations.getByText("Finished Goods operations")).toBeVisible();
    expect(
      operations.getByText(/Packing and batches, products, pallet measuring/),
    ).toBeVisible();
    expect(screen.queryByText(/\(bundled\)/)).toBeNull();

    // A second extra action gets a row of its own.
    expect(
      within(row("customerLine.manageConnection")).getByRole("checkbox", {
        name: "Manage connection on Customer LINE · Manage connection",
      }),
    ).toBeVisible();
  });

  it("E1.4: ticking Update on Customers auto-ticks Read, blocks clearing Read with hint, and keeps Delete independent", async () => {
    const user = userEvent.setup();
    const onCodesChange = vi.fn();
    renderWithIntl(<StatefulRoleGrid onCodesChange={onCodesChange} />, {
      locale: "en",
    });

    const customers = within(row("customers"));
    const readBox = customers.getByRole("checkbox", { name: /^Read on/ });
    const updateBox = customers.getByRole("checkbox", { name: /^Update on/ });
    const deleteBox = customers.getByRole("checkbox", { name: /^Delete on/ });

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

    // Clearing Update unlocks Read so Read can be cleared cleanly.
    await user.click(updateBox);
    expect(readBox).toBeChecked();
    expect(readBox).not.toHaveAttribute("aria-disabled");
    await user.click(readBox);
    expect(readBox).not.toBeChecked();
    expect(onCodesChange).toHaveBeenLastCalledWith([]);
  });

  it("ticks Buildings Read with Activate and with Building layouts", async () => {
    const user = userEvent.setup();
    const onCodesChange = vi.fn();
    renderWithIntl(<StatefulRoleGrid onCodesChange={onCodesChange} />, {
      locale: "en",
    });

    await user.click(
      within(row("buildings")).getByRole("checkbox", { name: /^Activate on/ }),
    );
    expect(onCodesChange).toHaveBeenLastCalledWith([
      "masterData.storageLayout.activate",
      "masterData.storageLayout.read",
    ]);
    await user.click(within(row("buildingLayouts")).getByRole("checkbox"));
    expect(onCodesChange).toHaveBeenLastCalledWith([
      "masterData.storageLayout.activate",
      "masterData.storageLayout.read",
      "masterData.storageLayout.manage",
    ]);
  });

  it("#353: gives floor staff Finished Goods operations without layout editing", async () => {
    const user = userEvent.setup();
    const onCodesChange = vi.fn();
    renderWithIntl(<StatefulRoleGrid onCodesChange={onCodesChange} />, {
      locale: "th",
    });

    const operations = within(row("finishedGoodsOperations"));
    expect(operations.getByText("การปฏิบัติงานสินค้าสำเร็จรูป")).toBeVisible();
    await user.click(operations.getByRole("checkbox"));
    expect(onCodesChange).toHaveBeenLastCalledWith([
      "finishedGoods.operations.manage",
      "masterData.storageLayout.read",
    ]);
    expect(
      within(row("buildingLayouts")).getByRole("checkbox"),
    ).not.toBeChecked();
    // Buildings Read, the first cell of its row, is locked on.
    const [buildingsRead] = within(row("buildings")).getAllByRole("checkbox");
    expect(buildingsRead).toBeChecked();
    expect(buildingsRead).toHaveAttribute("aria-disabled", "true");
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

    const scanned = within(row("scanRecords"));
    expect(
      scanned.getByText("Pending 2nd admin approval · expires in 48h"),
    ).toBeVisible();
    expect(
      scanned.getByRole("checkbox", {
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
    for (const checkbox of checkboxes) expect(checkbox).toBeDisabled();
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
    expect(
      screen.getByText("รอผู้ดูแลคนที่ 2 อนุมัติ · หมดอายุใน 48 ชม."),
    ).toBeInTheDocument();
  });
});
