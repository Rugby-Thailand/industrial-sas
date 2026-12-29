import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useEffect, useState, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTestMutation,
  registerTestMutation,
} from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const state = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  upload: vi.fn(),
}));
vi.mock("convex/react", async () => {
  const { getFunctionName: name } = await import("convex/server");
  return {
    useQuery: (ref: Parameters<typeof name>[0], args: unknown) =>
      args === "skip" ? undefined : state.queries.get(name(ref)),
    useMutation: getTestMutation,
    useConvex: () => ({}),
  };
});
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({ status: "READY", identityKey: "org:actor" }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/uploadSignedFile", () => ({ uploadSignedFile: state.upload }));
// The scanner has its own tests; here it only answers or is closed.
vi.mock("@/features/finishedGoods", () => ({
  CodeCameraDialog: ({
    open,
    hint,
    onOpenChange,
    onCode,
  }: {
    open: boolean;
    hint: string;
    onOpenChange: (open: boolean) => void;
    onCode: (code: string) => void;
  }) => (
    <div hidden={!open} role="dialog" aria-label="Scanner">
      {hint}
      <button onClick={() => onCode("place-1.window.signature")}>Read</button>
      <button onClick={() => onOpenChange(false)}>Close scanner</button>
    </div>
  ),
}));

import { hrRefs } from "@/lib/convex/hrApi";
import { ClockPanel } from "./ClockPanel";
import type { ClockRules } from "./clockProof";
import type { LiveToday } from "./useClock";
import { PHOTO_WAIT_MS } from "./useProof";

const DATE = "2026-12-26";
const at = (time: string) => Date.parse(`${DATE}T${time}:00+07:00`);
const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
const HERE = { latitude: 13.67, longitude: 100.6, accuracyMeters: 12 };
const RIVERSIDE = { name: "Riverside", method: "GPS" } as const;
const DOOR = { name: "Front door", method: "QR" } as const;

const asks = (rules: Partial<ClockRules>) =>
  state.queries.set(
    getFunctionName(hrRefs.clockRequirements),
    ok({
      ok: true,
      placeRequired: false,
      selfie: "OFF",
      mobileOnly: false,
      places: [],
      ...rules,
    }),
  );
const saved = (kind: "CLOCK_IN" | "CLOCK_OUT") =>
  ok({ written: true, kind, businessDate: DATE, occurredAt: at("08:02") });
const refused = (code: string, reason?: string) =>
  ok({ written: false, error: { code, ...(reason ? { reason } : {}) } });

const day = (out: boolean) =>
  ({
    timezone: "Asia/Bangkok",
    today: DATE,
    businessDate: DATE,
    now: out ? at("17:05") : at("08:00"),
    state: out ? "CLOCKED_IN" : "NOT_CLOCKED_IN",
    nextAction: out ? "CLOCK_OUT" : "CLOCK_IN",
    ...(out ? { clockInAt: at("08:02") } : {}),
    plan: { kind: "UNSCHEDULED", reason: "NO_SHIFT" },
    corrections: [],
    employee: { id: "me", code: "E1", displayName: "Me", status: "ACTIVE" },
  }) as unknown as LiveToday;

const clockIn = vi.fn();
const clockOut = vi.fn();
const beginUpload = vi.fn();
let locate: ReturnType<typeof vi.fn>;

const found = (accuracy = 11.2) =>
  locate.mockImplementation((success: PositionCallback) =>
    success({
      coords: { latitude: 13.67, longitude: 100.6, accuracy },
    } as GeolocationPosition),
  );
const notFound = (code: 1 | 2 | 3) =>
  locate.mockImplementation((_: unknown, failure: PositionErrorCallback) =>
    failure({
      code,
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3,
    } as GeolocationPositionError),
  );

/** The page with a day that the test can replace. */
let replaceToday: (today: LiveToday) => void = () => undefined;
const show = (today: LiveToday) => act(() => replaceToday(today));
function Page({ first }: { readonly first: LiveToday }) {
  const [today, setToday] = useState(first);
  useEffect(() => {
    replaceToday = setToday;
  }, []);
  return <ClockPanel today={today} big />;
}
const open = (out = false) =>
  renderWithIntl(<Page first={day(out)} />, {
    hrWorkflow: "today",
    locale: "en",
  });
const button = () => screen.getByTestId("hr-clock-action");
const tap = () => fireEvent.click(button());
const trouble = () => screen.findByTestId("hr-clock-trouble");
/** This browser has no camera, so the photo comes from the phone's own app. */
const shoot = async () =>
  fireEvent.change(
    await screen.findByLabelText("Use camera app", { selector: "input" }),
    {
      target: {
        files: [new File(["face"], "selfie.jpg", { type: "image/jpeg" })],
      },
    },
  );
/** Long enough for everything after the tap to have been sent. */
const settled = () => act(async () => void (await new Promise(setImmediate)));

beforeEach(() => {
  window.sessionStorage.clear();
  state.queries.clear();
  clockIn.mockReset().mockResolvedValue(saved("CLOCK_IN"));
  clockOut.mockReset().mockResolvedValue(saved("CLOCK_OUT"));
  beginUpload.mockReset().mockResolvedValue(
    ok({
      written: true,
      attachmentId: "photo-1",
      uploadUrl: "https://files.example/1",
    }),
  );
  state.upload.mockReset().mockResolvedValue(undefined);
  registerTestMutation(hrRefs.clockIn, clockIn);
  registerTestMutation(hrRefs.clockOut, clockOut);
  registerTestMutation(hrRefs.beginUpload, beginUpload);
  locate = vi.fn();
  vi.stubGlobal("navigator", {
    ...window.navigator,
    userAgent: "test",
    geolocation: { getCurrentPosition: locate },
  });
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a workplace that asks for nothing", () => {
  it("sends the tap as before and never asks where the phone is", async () => {
    asks({ places: [RIVERSIDE] });
    open();
    expect(screen.queryByTestId("hr-clock-proof")).toBeNull();
    tap();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn).toHaveBeenCalledWith({
      requestId: expect.any(String),
      expectedBusinessDate: DATE,
    });
    expect(locate).not.toHaveBeenCalled();
    expect(await screen.findByTestId("hr-clock-saved")).toHaveTextContent(
      "08:02",
    );
  });

  it("holds a tap until the rules have arrived, and sends it once", async () => {
    open();
    tap();
    tap();
    expect(button()).toBeDisabled();
    await settled();
    expect(clockIn).not.toHaveBeenCalled();
    asks({ placeRequired: true, places: [RIVERSIDE] });
    found();
    show(day(false));
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn.mock.calls[0]![0]).toMatchObject({
      proof: { location: HERE },
    });
  });
});

describe("only at these places", () => {
  beforeEach(() => asks({ placeRequired: true, places: [RIVERSIDE] }));

  it.each([
    ["in", false, clockIn],
    ["out", true, clockOut],
  ] as const)(
    "sends where the phone is when clocking %s",
    async (_way, out, send) => {
      found();
      open(out);
      expect(screen.getByTestId("hr-clock-proof")).toHaveTextContent(
        "Riverside",
      );
      tap();
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(send).toHaveBeenCalledWith({
        requestId: expect.any(String),
        expectedBusinessDate: DATE,
        proof: { location: HERE },
      });
    },
  );

  it.each([
    [1, "The phone blocks your position."],
    [2, "Your position was not found."],
    [3, "Your position was not found."],
  ] as const)(
    "sends nothing when the position is refused (%s), says what to do and lets the person try again",
    async (code, text) => {
      notFound(code);
      open();
      tap();
      const line = await trouble();
      expect(line).toHaveTextContent(text);
      expect(
        within(line).getByRole("link", { name: "Request a correction" }),
      ).toHaveAttribute("href", `/hr/requests?kind=fix&date=${DATE}`);
      expect(clockIn).not.toHaveBeenCalled();
      expect(button()).toBeEnabled();
      found();
      tap();
      await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId("hr-clock-trouble")).toBeNull();
    },
  );

  it("says so when the phone cannot tell its position at all", async () => {
    vi.stubGlobal("navigator", { userAgent: "test" });
    open();
    tap();
    expect(await trouble()).toHaveTextContent("Your position was not found.");
    expect(clockIn).not.toHaveBeenCalled();
  });

  it("names the place somebody is still outside of, and sends the next tap as a new one", async () => {
    found();
    clockIn.mockResolvedValueOnce(refused("CLOCK_OUTSIDE_PLACE", "Riverside"));
    open();
    tap();
    expect(await trouble()).toHaveTextContent(
      "Not at Riverside yet. Go closer and tap again.",
    );
    expect(screen.queryByTestId("hr-write-refused")).toBeNull();
    tap();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(2));
    const [first, second] = clockIn.mock.calls.map(([args]) => args);
    expect(second.requestId).not.toBe(first.requestId);
  });

  it("stops quietly when another tab has clocked in meanwhile", async () => {
    let answer: PositionCallback = () => undefined;
    locate.mockImplementation((success: PositionCallback) => {
      answer = success;
    });
    open();
    tap();
    await waitFor(() => expect(locate).toHaveBeenCalled());
    show(day(true));
    act(() =>
      answer({
        coords: { latitude: 13.67, longitude: 100.6, accuracy: 5 },
      } as GeolocationPosition),
    );
    await settled();
    expect(clockIn).not.toHaveBeenCalled();
    expect(clockOut).not.toHaveBeenCalled();
    expect(button()).toHaveAccessibleName("Clock out");
  });

  it("sends nothing after the person has left the page", async () => {
    let answer: PositionCallback = () => undefined;
    locate.mockImplementation((success: PositionCallback) => {
      answer = success;
    });
    const view = open();
    tap();
    await waitFor(() => expect(locate).toHaveBeenCalled());
    view.unmount();
    answer({
      coords: { latitude: 13.67, longitude: 100.6, accuracy: 5 },
    } as GeolocationPosition);
    await settled();
    expect(clockIn).not.toHaveBeenCalled();
  });
});

describe("a code to scan", () => {
  it("opens the scanner at the tap and sends the code it read", async () => {
    asks({ placeRequired: true, places: [DOOR] });
    open();
    tap();
    expect(
      await screen.findByRole("dialog", { name: "Scanner" }),
    ).toHaveTextContent("Point at the code shown at Front door");
    fireEvent.click(screen.getByRole("button", { name: "Close scanner" }));
    await settled();
    expect(clockIn).not.toHaveBeenCalled();
    expect(button()).toBeEnabled();
    tap();
    fireEvent.click(await screen.findByRole("button", { name: "Read" }));
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn.mock.calls[0]![0].proof).toEqual({
      qrCode: "place-1.window.signature",
    });
    expect(locate).not.toHaveBeenCalled();
  });

  it("is the other way in where the position does not work", async () => {
    asks({ placeRequired: true, places: [RIVERSIDE, DOOR] });
    notFound(1);
    open();
    tap();
    await trouble();
    fireEvent.click(screen.getByRole("button", { name: "Scan QR" }));
    fireEvent.click(await screen.findByRole("button", { name: "Read" }));
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn.mock.calls[0]![0].proof).toEqual({
      qrCode: "place-1.window.signature",
    });
    expect(locate).toHaveBeenCalledTimes(1);
  });

  it("asks before it ends the day early, like the big button", async () => {
    asks({ placeRequired: true, places: [RIVERSIDE, DOOR] });
    renderWithIntl(
      <Page
        first={{
          ...day(true),
          now: at("15:00"),
          expectedClockOutAt: at("17:00"),
        }}
      />,
      { hrWorkflow: "today", locale: "en" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Scan QR" }));
    const question = await screen.findByTestId("hr-clock-early");
    expect(screen.queryByRole("dialog", { name: "Scanner" })).toBeNull();
    fireEvent.click(
      within(question).getByRole("button", { name: "Clock out" }),
    );
    // The answer goes on with the code, not with the position.
    fireEvent.click(await screen.findByRole("button", { name: "Read" }));
    await waitFor(() => expect(clockOut).toHaveBeenCalledTimes(1));
    expect(clockOut.mock.calls[0]![0].proof).toEqual({
      qrCode: "place-1.window.signature",
    });
    expect(locate).not.toHaveBeenCalled();
  });

  it("asks for the code that is shown now when an old one was read", async () => {
    asks({ placeRequired: true, places: [DOOR] });
    clockIn.mockResolvedValueOnce(refused("CLOCK_QR_INVALID"));
    open();
    tap();
    fireEvent.click(await screen.findByRole("button", { name: "Read" }));
    expect(await trouble()).toHaveTextContent("Scan the code shown now.");
  });
});

describe("a photo", () => {
  it("is offered but never stands in the way", async () => {
    asks({ selfie: "OPTIONAL" });
    open();
    expect(screen.getByRole("button", { name: "Add photo" })).toBeEnabled();
    tap();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn.mock.calls[0]![0]).not.toHaveProperty("proof");
    expect(beginUpload).not.toHaveBeenCalled();
  });

  it("goes with the tap once taken, and can be taken back", async () => {
    asks({ selfie: "OPTIONAL" });
    open();
    const add = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add photo" }));
      await shoot();
      expect(await screen.findByRole("img", { name: "Photo" })).toBeVisible();
    };
    await add();
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    await add();
    expect(clockIn).not.toHaveBeenCalled();
    tap();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn.mock.calls[0]![0].proof).toEqual({ selfieId: "photo-1" });
    expect(beginUpload).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: "CLOCK_SELFIE" }),
    );
  });

  it("does not hold up the time when nobody demanded it and it cannot be sent", async () => {
    asks({ selfie: "OPTIONAL" });
    state.upload.mockRejectedValue(new Error("offline"));
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add photo" }));
    await shoot();
    await screen.findByRole("img", { name: "Photo" });
    tap();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn.mock.calls[0]![0]).not.toHaveProperty("proof");
    expect(
      await screen.findByText("Time saved, but the photo was not sent"),
    ).toBeVisible();
  });

  it("lets the time go without the photo when sending it takes too long", async () => {
    asks({ selfie: "OPTIONAL" });
    state.upload.mockReturnValue(new Promise(() => undefined));
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add photo" }));
    await shoot();
    await screen.findByRole("img", { name: "Photo" });
    vi.useFakeTimers();
    try {
      tap();
      await act(() => vi.advanceTimersByTimeAsync(PHOTO_WAIT_MS - 1));
      expect(clockIn).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(clockIn).toHaveBeenCalledTimes(1);
      expect(clockIn.mock.calls[0]![0]).not.toHaveProperty("proof");
      expect(
        screen.getByText("Time saved, but the photo was not sent"),
      ).toBeVisible();
      expect(state.upload.mock.calls[0]![2].aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is taken at the tap where it is demanded; closing the camera sends nothing", async () => {
    asks({
      placeRequired: true,
      selfie: "REQUIRED",
      places: [RIVERSIDE],
    });
    found();
    open();
    tap();
    fireEvent.click(
      await screen.findByRole("button", { name: "Close camera" }),
    );
    await settled();
    expect(clockIn).not.toHaveBeenCalled();
    tap();
    await shoot();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn.mock.calls[0]![0].proof).toEqual({
      location: HERE,
      selfieId: "photo-1",
    });
  });

  it("is kept for the next tap when it could not be sent or the time was refused", async () => {
    asks({ selfie: "REQUIRED" });
    state.upload.mockRejectedValueOnce(new Error("offline"));
    clockIn.mockResolvedValueOnce(refused("CLOCK_REPEATED"));
    open();
    tap();
    await shoot();
    expect(await trouble()).toHaveTextContent("The photo was not sent.");
    expect(clockIn).not.toHaveBeenCalled();
    tap();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(await trouble()).toHaveTextContent("Wait a moment");
    tap();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(2));
    expect(clockIn.mock.calls[1]![0].proof).toEqual({ selfieId: "photo-1" });
    // Taken once, sent twice, because the first sending failed.
    expect(beginUpload).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(screen.queryByRole("img", { name: "Photo" })).toBeNull(),
    );
  });

  it("is taken again when the kept one can no longer be used", async () => {
    asks({ selfie: "REQUIRED" });
    clockIn.mockResolvedValueOnce(refused("ATTACHMENT_INVALID"));
    open();
    tap();
    await shoot();
    await screen.findByTestId("hr-write-refused");
    tap();
    expect(
      await screen.findByRole("dialog", { name: "Take a photo of your face" }),
    ).toBeVisible();
  });
});

describe("a connection that drops after the tap", () => {
  it("repeats the same tap with the same proof, also after a reload, and never sends a second one", async () => {
    asks({
      placeRequired: true,
      selfie: "REQUIRED",
      places: [RIVERSIDE],
    });
    found();
    clockIn
      .mockRejectedValueOnce(new Error("Lost response"))
      .mockRejectedValueOnce(new Error("Lost response"));
    const view = open();
    tap();
    await shoot();
    await screen.findByTestId("hr-write-uncertain");
    expect(button()).toBeDisabled();
    tap();
    fireEvent.click(screen.getByRole("button", { name: "Try again safely" }));
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(2));
    await screen.findByTestId("hr-write-uncertain");
    view.unmount();
    // The phone has moved on; what is repeated is still the first tap.
    notFound(1);
    open();
    expect(button()).toBeDisabled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Try again safely" }),
    );
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(3));
    const sent = clockIn.mock.calls.map(([args]) => args);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual(sent[0]);
    expect(sent[0].proof).toEqual({ location: HERE, selfieId: "photo-1" });
    expect(await screen.findByTestId("hr-clock-saved")).toBeVisible();
    expect(locate).toHaveBeenCalledTimes(1);
    expect(beginUpload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem("hr-clock-command:v1")).toBeNull();
  });
});

describe("no way to clock in from here", () => {
  it("turns the button off on a computer where only phones count", () => {
    asks({ mobileOnly: true });
    open();
    expect(button()).toBeDisabled();
    const line = screen.getByTestId("hr-clock-trouble");
    expect(line).toHaveTextContent("Clock in from a phone here");
    expect(within(line).getByRole("link")).toHaveAttribute(
      "href",
      `/hr/requests?kind=fix&date=${DATE}`,
    );
  });

  it("tells a phone apart and says so in what it sends", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: coarse)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    asks({ mobileOnly: true });
    open();
    tap();
    await waitFor(() => expect(clockIn).toHaveBeenCalledTimes(1));
    expect(clockIn.mock.calls[0]![0].proof).toEqual({ device: "MOBILE" });
  });

  it("says whom to tell when a place is demanded but none is open", () => {
    asks({ placeRequired: true });
    open();
    expect(button()).toBeDisabled();
    expect(screen.getByTestId("hr-clock-trouble")).toHaveTextContent(
      "No clock-in place is open yet. Tell HR, and ask for a time fix for now.",
    );
  });
});
