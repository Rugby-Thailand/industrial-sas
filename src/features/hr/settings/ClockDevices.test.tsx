import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

type Ref = Parameters<typeof getFunctionName>[0];
const state = vi.hoisted(() => ({
  permissions: [] as string[],
  answers: {} as Record<string, unknown>,
  saveDevice: vi.fn(),
  enroll: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Ref, args: unknown) =>
    args === "skip"
      ? undefined
      : {
          ok: true,
          requestId: "q",
          value: state.answers[getFunctionName(ref)],
        },
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org-a:user-a",
    permissions: state.permissions,
    timezone: "Asia/Bangkok",
    sites: [{ id: "bangna", code: "BN", name: "Bang Na" }],
    sitesComplete: true,
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { ClockDevices } from "./ClockDevices";

const saved = { ok: true, value: { written: true, documentId: "d" } };
const refused = (code: string) => ({
  ok: true,
  value: { written: false, error: { code, field: "employeeId" } },
});
const person = (id: string, displayName: string) => ({
  id,
  displayName,
  code: id.toUpperCase(),
});
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <ClockDevices />
    </NavigationGuardProvider>,
    { locale: "en", preserveProviders: true },
  );
const people = async () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "People on Gate" }));
  return within(await screen.findByRole("dialog"));
};

beforeEach(() => {
  vi.clearAllMocks();
  registerTestMutation(hrRefs.saveClockDevice, state.saveDevice);
  registerTestMutation(hrRefs.saveDeviceUser, state.enroll);
  sessionStorage.clear();
  state.permissions = [HR_CODES.rules, HR_CODES.peopleRead];
  state.saveDevice.mockResolvedValue(saved);
  state.enroll.mockResolvedValue(saved);
  state.answers = {
    "hr/clockDevices:list": {
      ok: true,
      items: [
        {
          id: "gate",
          name: "Gate",
          serial: "ZK-1",
          status: "INACTIVE",
          lastImportAt: Date.UTC(2026, 11, 25, 18),
          version: 2,
        },
      ],
    },
    "hr/clockDevices:enrollments": {
      ok: true,
      items: [
        {
          id: "e1",
          deviceUserCode: "12",
          employeeId: "wipa",
          employeeCode: "WIPA",
          employeeName: "Wipa",
        },
      ],
    },
    "hr/setup:employeesPage": {
      ok: true,
      status: "ready",
      page: [person("wipa", "Wipa"), person("somchai", "Somchai")],
      isDone: true,
      continueCursor: "",
      sitesComplete: true,
    },
  };
});

it("says when a device was last read, in the company's own day, and edits it", async () => {
  show();
  expect(screen.getByRole("listitem")).toHaveTextContent(
    /ZK-1 · Last read 26 Dec/,
  );
  expect(screen.getByRole("listitem")).toHaveTextContent("Off");
  fireEvent.click(screen.getByRole("button", { name: /^Gate/ }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("switch", { name: "In use" }));
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.saveDevice).toHaveBeenCalledOnce());
  expect(state.saveDevice.mock.calls[0]![0]).toMatchObject({
    warehouseId: "bangna",
    deviceId: "gate",
    expectedVersion: 2,
    serial: "ZK-1",
    status: "ACTIVE",
  });
});

it("links a number to a person in one tap, and never takes one from somebody else", async () => {
  const dialog = await people();
  const number = dialog.getByRole("textbox", { name: "Number on the device" });
  fireEvent.change(dialog.getByLabelText("Search for a person, then choose"), {
    target: { value: "som" },
  });
  const somchai = await dialog.findByRole("button", { name: /Somchai/ });
  expect(
    dialog.getByRole("button", { name: /Wipa.*Number 12/ }),
  ).toBeDisabled();

  fireEvent.click(somchai);
  expect(number).toHaveFocus();
  expect(number).toHaveAccessibleDescription(/Enter the number/);
  fireEvent.change(number, { target: { value: "12" } });
  fireEvent.click(somchai);
  expect(number).toHaveAccessibleDescription(/belongs to Wipa/);
  expect(state.enroll).not.toHaveBeenCalled();

  fireEvent.change(number, { target: { value: "13" } });
  fireEvent.click(somchai);
  await waitFor(() => expect(number).toHaveValue(""));
  expect(state.enroll.mock.calls[0]![0]).toMatchObject({
    deviceId: "gate",
    deviceUserCode: "13",
    employeeId: "somchai",
  });
});

it("says why nobody adds their own number, and takes a number off", async () => {
  const dialog = await people();
  state.enroll.mockResolvedValueOnce(refused("SELF_REVIEW"));
  fireEvent.change(
    dialog.getByRole("textbox", { name: "Number on the device" }),
    { target: { value: "13" } },
  );
  fireEvent.change(dialog.getByLabelText("Search for a person, then choose"), {
    target: { value: "som" },
  });
  fireEvent.click(await dialog.findByRole("button", { name: /Somchai/ }));
  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "You cannot add your own number",
  );

  fireEvent.click(
    dialog.getByRole("button", { name: "Take Wipa off this device" }),
  );
  await waitFor(() => expect(state.enroll).toHaveBeenCalledTimes(2));
  const sent = state.enroll.mock.calls[1]![0] as Record<string, unknown>;
  expect(sent).toMatchObject({ deviceId: "gate", deviceUserCode: "12" });
  expect(sent).not.toHaveProperty("employeeId");
});

it("shows the numbers without a search to somebody who may not see employees", async () => {
  state.permissions = ["something.else"];
  const dialog = await people();
  expect(dialog.queryByRole("textbox")).toBeNull();
  expect(dialog.getByText(/needs the right to see employees/)).toBeVisible();
  expect(dialog.getByText("Wipa")).toBeVisible();
});
