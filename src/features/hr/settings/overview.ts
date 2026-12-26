import type { FlowChoice } from "../../../../convex/model/hr/flowChoice";

/** What `settingsOverview.current` says beside each row. */
export interface SettingsRules {
  readonly late: {
    readonly after: number;
    readonly absentAfter: number | null;
  } | null;
  readonly overtime: {
    readonly workday: number;
    readonly holidayOvertime: number;
  } | null;
  readonly reminders: {
    readonly in: number | null;
    readonly out: number | null;
  };
  readonly approvals: {
    readonly kinds: readonly {
      readonly kind: string;
      readonly choice: FlowChoice | "CUSTOM";
    }[];
    readonly departments: number;
  };
  readonly requestsOn: number;
  readonly requestsTotal: number;
  readonly places: readonly { readonly name: string; readonly set: boolean }[];
  readonly devices: number;
  readonly leavers: { readonly from: string | null; readonly days: number };
  readonly money: { readonly expenseTypes: number; readonly advances: boolean };
  readonly company: string | null;
  readonly branches: number;
  readonly departments: number;
  readonly positions: number;
  readonly documentExample: string;
  readonly policies: {
    readonly leave: string | null;
    readonly notices: string | null;
    readonly payslips: string | null;
  } | null;
}
export interface SettingsOverview {
  readonly ok: true;
  readonly rules: SettingsRules | null;
  readonly shifts: number | null;
  readonly holiday: { readonly date: string; readonly name: string } | null;
}
export type OverviewOutcome =
  | undefined
  | { readonly ok: false; readonly requestId: string }
  | {
      readonly ok: true;
      readonly value: SettingsOverview | { readonly ok: false };
    };
