import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { startApprovals } from "@tests/fixtures/hr-approvals";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";

import { HrLeaveReviewScreen } from "../LeaveReviewScreen";
import { HrReviewScreen } from "../ReviewScreen";

it.each([
  ["review", HrReviewScreen],
  ["leave", HrLeaveReviewScreen],
] as const)(
  "the older %s page leads to everything that waits",
  (workflow, Screen) => {
    startApprovals();
    renderWithIntl(
      <NavigationGuardProvider>
        <Screen />
      </NavigationGuardProvider>,
      { locale: "th", hrWorkflow: workflow, workspace: false },
    );
    expect(
      screen.getByRole("link", { name: "ดูทุกอย่างที่รอคุณ" }),
    ).toHaveAttribute("href", "/hr/approvals");
  },
);
