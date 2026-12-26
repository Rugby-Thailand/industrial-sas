import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({ items: [] as unknown[], save: vi.fn() }));
vi.mock("convex/react", () => ({
  useQuery: () => ({
    ok: true,
    requestId: "q",
    value: { ok: true, items: state.items },
  }),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({ status: "READY", identityKey: "org-a:user-a" }),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { hrRefs } from "@/lib/convex/hrApi";
import { RequestTypes } from "./RequestTypes";

const row = (key: string, enabled: boolean, more: object = {}) => ({
  key,
  enabled,
  reasonRequired: true,
  attachmentRequired: false,
  version: 0,
  ...more,
});

beforeEach(() => {
  vi.clearAllMocks();
  registerTestMutation(hrRefs.saveRequestSetting, state.save);
  sessionStorage.clear();
  state.save.mockResolvedValue({
    ok: true,
    value: { written: true, documentId: "s1" },
  });
  state.items = [
    row("OVERTIME", true),
    row("OFFSITE", true, {
      _id: "s1",
      _creationTime: 1,
      orgId: "org",
      updatedAt: 1,
      maxPerWeek: 2,
      version: 4,
    }),
    row("SHIFT_SWAP", false),
    row("SHIFT_CHANGE", true),
    row("HOLIDAY_CHANGE", true),
    row("EXPENSE", true),
    row("ADVANCE", true),
    row("LEAVE:SICK", true),
    row("LEAVE:UNPAID_PERSONAL", false),
    row("LEAVE:UNPAID_SICK", false),
    row("LEAVE:UNPAID_MATERNITY", false),
    row("LEAVE:ORDINATION", false, { name: "ลาบวชและพิธี" }),
  ];
});

it("locks leave and time fix, and gives the other seven a switch", () => {
  renderWithIntl(<RequestTypes />, { locale: "en" });
  const types = screen.getByRole("list", { name: "Request types" });
  expect(
    [...types.children].map((item) => [
      item.textContent,
      item.querySelector("[role=switch]")?.getAttribute("aria-checked"),
    ]),
  ).toEqual([
    ["LeaveAlways on", undefined],
    ["Time fixAlways on", undefined],
    ["OT", "true"],
    ["Off-site", "true"],
    ["Swap shift", "false"],
    ["Change shift", "true"],
    ["Move holiday", "true"],
    ["Expense", "true"],
    ["Advance", "true"],
  ]);
});

it("switches one type and sends its other rules back as they were", async () => {
  renderWithIntl(<RequestTypes />, { locale: "en" });
  fireEvent.click(screen.getByRole("switch", { name: "Off-site" }));
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  const { requestId, ...sent } = state.save.mock.calls[0]![0] as Record<
    string,
    unknown
  >;
  expect(requestId).toBeTruthy();
  expect(sent).toEqual({
    key: "OFFSITE",
    enabled: false,
    reasonRequired: true,
    attachmentRequired: false,
    maxPerWeek: 2,
    expectedVersion: 4,
  });
});

it("keeps the leave a company may add in its own list, by the name it gave", async () => {
  renderWithIntl(<RequestTypes />, { locale: "th" });
  expect(
    screen.queryByRole("switch", { name: "ลาป่วย" }),
  ).not.toBeInTheDocument();
  const ordination = screen.getByRole("switch", { name: "ลาบวชและพิธี" });
  expect(ordination).toHaveAttribute("aria-checked", "false");
  fireEvent.click(ordination);
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.calls[0]![0]).toMatchObject({
    key: "LEAVE:ORDINATION",
    enabled: true,
    name: "ลาบวชและพิธี",
  });
});

it("says why a switch did not move", async () => {
  state.save.mockResolvedValue({
    ok: true,
    value: { written: false, error: { code: "VERSION_CONFLICT" } },
  });
  renderWithIntl(<RequestTypes />, { locale: "en" });
  fireEvent.click(screen.getByRole("switch", { name: "OT" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This changed while you were editing",
  );
});
