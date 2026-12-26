import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  sites: [] as unknown[],
  lists: {} as Record<string, unknown>,
  savePlace: vi.fn(),
  saveSettings: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: { warehouseId: string }) => ({
    ok: true,
    requestId: "q",
    value: state.lists[args.warehouseId],
  }),
  useMutation: getTestMutation,
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({
    status: "READY",
    identityKey: "org-a:user-a",
    sites: state.sites,
    sitesComplete: true,
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { hrRefs } from "@/lib/convex/hrApi";
import { ClockPlaces } from "./ClockPlaces";

const saved = { ok: true, value: { written: true, documentId: "p1" } };
const site = (id: string, name: string) => ({ id, code: id, name });
const places = (items: readonly unknown[], settings: object = {}) => ({
  ok: true,
  qrAvailable: true,
  settings: { placeRequired: false, selfie: "OFF", version: 0, ...settings },
  items,
});
const gate = {
  id: "gate",
  name: "Front gate",
  method: "GPS",
  placeType: "FACTORY",
  status: "ACTIVE",
  latitude: 13.7563,
  longitude: 100.5018,
  radiusMeters: 200,
  version: 3,
};
const show = () =>
  renderWithIntl(
    <NavigationGuardProvider>
      <ClockPlaces />
    </NavigationGuardProvider>,
    { locale: "en", preserveProviders: true },
  );
const click = (name: string | RegExp, role = "button") =>
  fireEvent.click(screen.getByRole(role, { name }));
const field = (name: string | RegExp) => screen.getByRole("textbox", { name });

/** The device answers with this position, or refuses. */
const device = (answer: { accuracy: number } | "DENIED") =>
  vi.stubGlobal("navigator", {
    ...navigator,
    userAgent: navigator.userAgent,
    geolocation: {
      getCurrentPosition: (
        found: (value: unknown) => void,
        failed: (value: unknown) => void,
      ) =>
        answer === "DENIED"
          ? failed({ code: 1, PERMISSION_DENIED: 1 })
          : found({
              coords: {
                latitude: 13.1,
                longitude: 101.2,
                accuracy: answer.accuracy,
              },
            }),
    },
  });

beforeEach(() => {
  vi.clearAllMocks();
  registerTestMutation(hrRefs.saveClockPlace, state.savePlace);
  registerTestMutation(hrRefs.saveClockSettings, state.saveSettings);
  sessionStorage.clear();
  state.sites = [site("bangna", "Bang Na")];
  state.lists = { bangna: places([]) };
  state.savePlace.mockResolvedValue(saved);
  state.saveSettings.mockResolvedValue(saved);
  window.history.replaceState(null, "", "/en/hr/settings?section=places");
});
afterEach(() => vi.unstubAllGlobals());

it("fills in where the person stands and says how exact it is", async () => {
  device({ accuracy: 24.2 });
  show();
  expect(screen.getByText("No clock place yet")).toBeVisible();
  click("Use where I am");
  const dialog = await screen.findByRole("dialog");
  expect(field(/Position/)).toHaveValue("13.100000, 101.200000");
  expect(within(dialog).getByText("Accurate to 25 m")).toBeVisible();

  click("Save");
  expect(state.savePlace).not.toHaveBeenCalled();
  expect(field(/Name/)).toHaveFocus();
  fireEvent.change(field(/Name/), { target: { value: " Front gate " } });
  click("Save");
  await waitFor(() => expect(state.savePlace).toHaveBeenCalledOnce());
  expect(state.savePlace.mock.calls[0]![0]).toMatchObject({
    warehouseId: "bangna",
    expectedVersion: 0,
    name: "Front gate",
    method: "GPS",
    status: "ACTIVE",
    latitude: 13.1,
    longitude: 101.2,
    radiusMeters: 100,
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("warns about a vague position and takes a pasted one when location is refused", async () => {
  device({ accuracy: 900 });
  const view = show();
  click("Use where I am");
  expect(await screen.findByText(/may be 900 m off/)).toBeVisible();
  view.unmount();

  device("DENIED");
  show();
  click("Use where I am");
  expect(await screen.findByText(/does not share your location/)).toBeVisible();
  fireEvent.change(field(/Position/), {
    target: { value: "13.7563, 100.5018" },
  });
  expect(field(/Position/)).toHaveValue("13.7563, 100.5018");
});

it("keeps how a saved place works and leaves its last place on", async () => {
  state.lists = { bangna: places([gate], { placeRequired: true, version: 2 }) };
  show();
  click(/Front gate/);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).queryByRole("radiogroup")).toBeNull();
  expect(within(dialog).getByRole("switch", { name: "In use" })).toBeDisabled();
  expect(
    within(dialog).getByText(/Without it nobody could clock in/),
  ).toBeVisible();
  fireEvent.change(
    within(dialog).getByRole("slider", { name: "Can clock in within" }),
    { target: { value: "8" } },
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(state.savePlace).toHaveBeenCalledOnce());
  expect(state.savePlace.mock.calls[0]![0]).toMatchObject({
    placeId: "gate",
    expectedVersion: 3,
    radiusMeters: 1000,
    latitude: 13.7563,
  });
});

it("says nobody could clock in before it is saved", async () => {
  state.lists = { bangna: places([{ ...gate, status: "INACTIVE" }]) };
  const view = show();
  click("Only at these places", "switch");
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  expect(save).toHaveAccessibleDescription(
    "No place is on, so nobody could clock in.",
  );
  view.unmount();

  state.lists = { bangna: places([gate], { version: 4 }) };
  show();
  click("Only at these places", "switch");
  click("Required", "radio");
  click("Save");
  await waitFor(() => expect(state.saveSettings).toHaveBeenCalledOnce());
  expect(state.saveSettings.mock.calls[0]![0]).toMatchObject({
    warehouseId: "bangna",
    expectedVersion: 4,
    placeRequired: true,
    selfie: "REQUIRED",
  });
});

it("asks before unsaved changes are left for another workplace", async () => {
  state.sites = [site("bangna", "Bang Na"), site("rayong", "Rayong")];
  state.lists = { bangna: places([gate]), rayong: places([]) };
  show();
  click("Only at these places", "switch");
  click("Rayong", "tab");
  click("Keep editing");
  await waitFor(() =>
    expect(screen.getByRole("tab", { name: "Bang Na" })).toHaveAttribute(
      "aria-selected",
      "true",
    ),
  );
  expect(
    screen.getByRole("switch", { name: "Only at these places" }),
  ).toBeChecked();
});

it("names the choice when there are too many workplaces for tabs", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  state.sites = ids.map((id) => site(id, `Site ${id}`));
  state.lists = Object.fromEntries(ids.map((id) => [id, places([])]));
  show();
  expect(screen.getByRole("combobox", { name: "Workplace" })).toHaveTextContent(
    "a · Site a",
  );
});
