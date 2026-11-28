import type { ReactElement } from "react";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn() }),
}));
function renderIntl(ui: ReactElement) {
  return renderWithIntl(ui, {
    locale: "en",
    workspace: false,
    preserveProviders: true,
  });
}
const scanner = vi.hoisted(() => ({
  decode:
    vi.fn<
      (
        stream: MediaStream,
        video: HTMLVideoElement,
        callback: (
          result: { getText(): string } | undefined,
          error: Error | undefined,
          controls: { stop(): void },
        ) => void,
      ) => Promise<{ stop(): void }>
    >(),
}));

vi.mock("@zxing/browser", () => ({
  BrowserMultiFormatReader: class {
    decodeFromStream = scanner.decode;
  },
}));

import { DestinationScanner } from "./DestinationScanner";

beforeEach(() => {
  scanner.decode.mockReset();
  const track = { stop: vi.fn(), getCapabilities: () => ({}) };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) },
  });
});
let releaseHistory: (() => void) | undefined;
afterEach(() => {
  releaseHistory?.();
  releaseHistory = undefined;
  vi.unstubAllGlobals();
});

async function startCamera() {
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  await waitFor(() => expect(scanner.decode).toHaveBeenCalledTimes(1));
}

function emitCode(code: string, stop: () => void) {
  const call = scanner.decode.mock.calls[0];
  if (!call) throw new Error("Camera not started");
  act(() => call[2]({ getText: () => code }, undefined, { stop }));
}

describe("DestinationScanner", () => {
  it("does not open the camera on mount and labels manual verification honestly", async () => {
    const onCode = vi.fn().mockResolvedValue(undefined);
    renderIntl(<DestinationScanner onCode={onCode} expectedLocation="FG-1" />);
    expect(scanner.decode).not.toHaveBeenCalled();
    expect(screen.getByText("FG-1")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Verify entered code" }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Destination code"), {
      target: { value: "  ISAS:LOCATION:1:abc  " },
    });
    fireEvent.submit(
      screen.getByLabelText("Destination code").closest("form")!,
    );
    await waitFor(() =>
      expect(onCode).toHaveBeenCalledWith("ISAS:LOCATION:1:abc", "MANUAL"),
    );
    expect(
      screen.getByText(/recorded as manual code verification/),
    ).toBeVisible();
    expect(scanner.decode).not.toHaveBeenCalled();
  });

  it("opens only on request, stops after a decode, and ignores repeated frames", async () => {
    const stop = vi.fn();
    scanner.decode.mockResolvedValue({ stop });
    const onCode = vi.fn().mockResolvedValue(undefined);
    renderIntl(<DestinationScanner onCode={onCode} expectedLocation="FG-1" />);
    await startCamera();
    emitCode("ISAS:LOCATION:1:abc", stop);
    emitCode("ISAS:LOCATION:1:abc", stop);
    await waitFor(() => expect(onCode).toHaveBeenCalledTimes(1));
    expect(onCode).toHaveBeenCalledWith("ISAS:LOCATION:1:abc", "SCAN");
    expect(stop).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Start camera" })).toBeVisible();
    expect(screen.queryByText("Destination verified")).not.toBeInTheDocument();
  });

  it("stops the scanner and media tracks when unmounted", async () => {
    const stop = vi.fn();
    const trackStop = vi.fn();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue({
      getTracks: () => [{ stop: trackStop }],
      getVideoTracks: () => [],
    } as unknown as MediaStream);
    scanner.decode.mockResolvedValue({ stop });
    const { unmount } = renderIntl(
      <DestinationScanner onCode={vi.fn()} expectedLocation="FG-1" />,
    );
    await startCamera();
    unmount();
    expect(stop).toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalled();
  });

  it("stops a late camera startup after the dialog has unmounted", async () => {
    const stop = vi.fn();
    const trackStop = vi.fn();
    let finish: ((value: { stop(): void }) => void) | undefined;
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue({
      getTracks: () => [{ stop: trackStop }],
      getVideoTracks: () => [],
    } as unknown as MediaStream);
    scanner.decode.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = (value) => {
            resolve(value);
          };
        }),
    );
    const { unmount } = renderIntl(
      <DestinationScanner onCode={vi.fn()} expectedLocation="FG-1" />,
    );
    await startCamera();
    unmount();
    await act(async () => {
      finish?.({ stop });
    });
    expect(stop).toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalled();
  });

  it("keeps manual entry and retry available when camera permission fails", async () => {
    scanner.decode.mockRejectedValue(
      new DOMException("Denied", "NotAllowedError"),
    );
    renderIntl(<DestinationScanner onCode={vi.fn()} expectedLocation="FG-1" />);
    await startCamera();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Camera access was denied",
    );
    expect(screen.getByLabelText("Destination code")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Retry camera" })).toBeEnabled();
  });

  it("handles browsers without a camera API", async () => {
    vi.stubGlobal("navigator", {});
    renderIntl(<DestinationScanner onCode={vi.fn()} expectedLocation="FG-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Camera unavailable",
    );
    expect(scanner.decode).not.toHaveBeenCalled();
  });

  it("ignores ordinary no-code frames but reports unexpected reader errors", async () => {
    const stop = vi.fn();
    scanner.decode.mockResolvedValue({ stop });
    renderIntl(<DestinationScanner onCode={vi.fn()} expectedLocation="FG-1" />);
    await startCamera();
    const call = scanner.decode.mock.calls[0];
    if (!call) throw new Error("Camera not started");
    act(() =>
      call[2](
        undefined,
        Object.assign(new Error(), { name: "NotFoundException" }),
        { stop },
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    act(() => call[2](undefined, new Error("Video read failed"), { stop }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "could not read the code",
    );
    expect(stop).toHaveBeenCalled();
  });

  it("retains entered code after failed verification and allows retry", async () => {
    const onCode = vi
      .fn()
      .mockRejectedValueOnce(new Error("Network failure"))
      .mockResolvedValue(undefined);
    renderIntl(<DestinationScanner onCode={onCode} expectedLocation="FG-1" />);
    fireEvent.change(screen.getByLabelText("Destination code"), {
      target: { value: "wrong-code" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Verify entered code" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "could not be verified",
    );
    expect(screen.getByLabelText("Destination code")).toHaveValue("wrong-code");
    fireEvent.click(
      screen.getByRole("button", { name: "Verify entered code" }),
    );
    await waitFor(() => expect(onCode).toHaveBeenCalledTimes(2));
  });

  it("explains why an already verified destination cannot be scanned when manual entry is collapsed", () => {
    renderIntl(
      <DestinationScanner
        onCode={vi.fn()}
        expectedLocation="FG-1"
        verified
        showManualEntry={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Start camera" })).toBeDisabled();
    expect(screen.getByText("Destination verified")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("stops active camera on verified state and does not offer storage confirmation", async () => {
    const stop = vi.fn();
    const onCode = vi.fn();
    scanner.decode.mockResolvedValue({ stop });
    const view = renderIntl(
      <DestinationScanner onCode={onCode} expectedLocation="FG-1" />,
    );
    await startCamera();
    view.rerender(
      <DestinationScanner onCode={onCode} expectedLocation="FG-1" verified />,
    );
    expect(stop).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Destination verified")).toBeVisible();
    expect(screen.getByLabelText("Destination code")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Confirm stored" }),
    ).not.toBeInTheDocument();
  });
  it("releases late startup after Close and returns focus to its opener", async () => {
    const stop = vi.fn();
    let finish: ((value: { stop(): void }) => void) | undefined;
    scanner.decode.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderIntl(<DestinationScanner onCode={vi.fn()} expectedLocation="FG-1" />);
    const opener = screen.getByRole("button", { name: "Start camera" });
    opener.focus();
    await startCamera();
    fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Destination code")).toBeEnabled();
    await act(async () => {
      finish?.({ stop });
    });
    expect(stop).toHaveBeenCalled();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("handles a decode arriving before camera startup resolves", async () => {
    const stop = vi.fn();
    scanner.decode.mockImplementation(async (_device, _video, callback) => {
      callback({ getText: () => "early-qr" }, undefined, { stop });
      return { stop };
    });
    const onCode = vi.fn().mockResolvedValue(undefined);
    renderIntl(<DestinationScanner onCode={onCode} expectedLocation="FG-1" />);
    await startCamera();
    await waitFor(() =>
      expect(onCode).toHaveBeenCalledWith("early-qr", "SCAN"),
    );
    expect(stop).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start camera" }),
      ).toBeEnabled(),
    );
  });
  it("lets the parent display a precise verification refusal without a second generic error", async () => {
    const onCode = vi.fn().mockRejectedValue(new Error("DESTINATION_MISMATCH"));
    renderIntl(
      <DestinationScanner
        onCode={onCode}
        expectedLocation="FG-1"
        showVerificationErrors={false}
      />,
    );
    fireEvent.change(screen.getByLabelText("Destination code"), {
      target: { value: "wrong" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Verify entered code" }),
    );
    await waitFor(() => expect(onCode).toHaveBeenCalledWith("wrong", "MANUAL"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Verify entered code" }),
      ).toBeEnabled(),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Destination code")).toHaveValue("wrong");
  });
});

it.each([
  ["DESTINATION", "Destination code"],
  ["PALLET", "Pallet code"],
  ["SOURCE", "Source code"],
  ["SUPPORT", "Supporting pallet code"],
] as const)(
  "offers one camera opener and dismissal for %s and reports camera evidence",
  async (purpose, label) => {
    const stop = vi.fn();
    scanner.decode.mockResolvedValue({ stop });
    const onCode = vi.fn().mockResolvedValue(undefined);
    renderIntl(
      <DestinationScanner
        purpose={purpose}
        onCode={onCode}
        expectedLocation="DEMO"
      />,
    );
    // The manual field stays in the verification form behind the camera dialog.
    expect(
      screen.queryByRole("button", { name: `Scan ${label}` }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Close camera" }),
    ).not.toBeInTheDocument();
    await startCamera();
    const camera = screen.getByRole("dialog", { name: `Scan ${label}` });
    expect(within(camera).getByText(/DEMO/)).toBeVisible();
    expect(
      within(camera).getByRole("button", { name: "Choose image" }),
    ).toBeEnabled();
    expect(
      screen.getByLabelText(`Scan ${label}`, { selector: "video" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /camera/i })).toEqual([
      screen.getByRole("button", { name: "Close camera" }),
    ]);
    emitCode("DEMO-CODE", stop);
    await waitFor(() =>
      expect(onCode).toHaveBeenCalledWith("DEMO-CODE", "SCAN"),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(onCode).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(label)).toHaveValue("DEMO-CODE");
    expect(screen.getAllByRole("button", { name: /camera/i })).toEqual([
      screen.getByRole("button", { name: "Start camera" }),
    ]);
  },
);

it("ends a busy camera and ignores a late frame without restarting it when unlocked", async () => {
  const onCode = vi.fn();
  scanner.decode.mockResolvedValue({ stop: vi.fn() });
  const view = renderIntl(
    <DestinationScanner onCode={onCode} expectedLocation="FG-1" />,
  );
  await startCamera();
  const old = scanner.decode.mock.calls[0]![2];
  view.rerender(
    <DestinationScanner onCode={onCode} expectedLocation="FG-1" busy />,
  );
  act(() => old({ getText: () => "LATE" }, undefined, { stop: vi.fn() }));
  view.rerender(<DestinationScanner onCode={onCode} expectedLocation="FG-1" />);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start camera" })).toBeEnabled(),
  );
  expect(scanner.decode).toHaveBeenCalledTimes(1);
  expect(onCode).not.toHaveBeenCalled();
});

it("resets verification input and rejects old frames when the expected identity changes", async () => {
  const onCode = vi.fn();
  scanner.decode.mockResolvedValue({ stop: vi.fn() });
  const view = renderIntl(
    <DestinationScanner onCode={onCode} expectedLocation="FG-1" />,
  );
  fireEvent.change(screen.getByLabelText("Destination code"), {
    target: { value: "OLD-DRAFT" },
  });
  await startCamera();
  const old = scanner.decode.mock.calls[0]![2];
  view.rerender(<DestinationScanner onCode={onCode} expectedLocation="FG-2" />);
  act(() => old({ getText: () => "OLD-LABEL" }, undefined, { stop: vi.fn() }));
  expect(screen.getByLabelText("Destination code")).toHaveValue("");
  expect(onCode).not.toHaveBeenCalled();
  expect(scanner.decode).toHaveBeenCalledTimes(1);
});

it("blocks dismissal during scan verification and ignores late frames", async () => {
  window.history.replaceState(
    { appNavigationIndex: 0 },
    "",
    "/en/finished-goods",
  );
  releaseHistory = trackAppHistory();
  const page = "/en/finished-goods/pallets/pallet-a?position=north#verify";
  window.history.pushState({}, "", page);
  const href = () =>
    window.location.pathname + window.location.search + window.location.hash;
  const stop = vi.fn();
  let finish!: () => void;
  const onCode = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        expect(stop).toHaveBeenCalled();
        finish = resolve;
      }),
  );
  scanner.decode.mockResolvedValue({ stop });
  renderIntl(<DestinationScanner onCode={onCode} expectedLocation="FG-1" />);
  await startCamera();
  const late = scanner.decode.mock.calls[0]![2];
  const cameraHref = href();
  expect(cameraHref).not.toBe(page);
  emitCode("SCANNED", stop);
  const camera = screen.getByRole("dialog", { name: "Scan Destination code" });
  expect(within(camera).getByRole("status")).toHaveTextContent("Verifying");
  fireEvent.click(within(camera).getByRole("button", { name: "Close camera" }));
  expect(camera).toBeVisible();
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await waitFor(() => expect(href()).toBe(cameraHref));
  expect(camera).toBeVisible();
  act(() => late({ getText: () => "LATE" }, undefined, { stop }));
  expect(onCode.mock.calls).toEqual([["SCANNED", "SCAN"]]);
  await act(async () => finish());
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(href()).toBe(page));
  expect(screen.getByLabelText("Destination code")).toHaveValue("SCANNED");
  expect(screen.getByRole("button", { name: "Start camera" })).toBeEnabled();
});

it("consumes the camera entry when verification finishes while Back is being restored", async () => {
  const origin = "/th/finished-goods?queue=work#selection";
  const page = "/en/finished-goods/pallets/pallet-a?position=north#verify";
  window.history.replaceState({ appNavigationIndex: 0 }, "", origin);
  releaseHistory = trackAppHistory();
  window.history.pushState({}, "", page);
  const address = () =>
    window.location.pathname + window.location.search + window.location.hash;
  const stop = vi.fn();
  scanner.decode.mockResolvedValue({ stop });
  let finish!: () => void;
  const accepted = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const verify = vi.fn(() => accepted);
  renderIntl(<DestinationScanner onCode={verify} expectedLocation="FG-1" />);
  await startCamera();
  emitCode("ACCEPTED", stop);
  expect(
    within(screen.getByRole("dialog")).getByRole("status"),
  ).toHaveTextContent("Verifying");

  let restoring!: () => void;
  const restoreRequested = new Promise<void>((resolve) => {
    restoring = resolve;
  });
  const holdForward = vi
    .spyOn(window.history, "forward")
    .mockImplementation(restoring);
  try {
    await act(async () => {
      window.history.back();
      await restoreRequested;
    });
    expect(address()).toBe(page);
    await act(async () => finish());
  } finally {
    holdForward.mockRestore();
  }
  await act(async () => {
    const restored = new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
    });
    window.history.forward();
    await restored;
  });

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(address()).toBe(page));
  expect(verify).toHaveBeenCalledOnce();
  await act(async () => {
    const left = new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
    });
    window.history.back();
    await left;
  });
  expect(address()).toBe(origin);
});

it("retries denied camera access through the camera box's Retry camera action", async () => {
  const media = vi.mocked(navigator.mediaDevices.getUserMedia);
  media.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
  const stop = vi.fn();
  scanner.decode.mockResolvedValue({ stop });
  const onCode = vi.fn().mockResolvedValue(undefined);
  renderIntl(<DestinationScanner onCode={onCode} expectedLocation="FG-1" />);
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Camera access was denied",
  );
  // Close and Retry are distinct; there is no second start control.
  expect(
    screen.queryByRole("button", { name: "Start camera" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Close camera" })).toBeVisible();
  expect(screen.getByLabelText("Destination code")).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry camera" }));
  await waitFor(() => expect(scanner.decode).toHaveBeenCalledOnce());
  expect(media).toHaveBeenCalledTimes(2);
  emitCode("RETRIED-CODE", stop);
  await waitFor(() =>
    expect(onCode).toHaveBeenCalledWith("RETRIED-CODE", "SCAN"),
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("clears the previous verification warning on camera Start while retaining the code and reporting a fresh refusal", async () => {
  const stop = vi.fn();
  let finish!: (value: { stop(): void }) => void;
  scanner.decode.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const onCode = vi.fn().mockRejectedValue(new Error("Verification failed"));
  renderIntl(
    <DestinationScanner
      onCode={onCode}
      expectedLocation="North dock"
      expectedCode="FG-1"
    />,
  );
  fireEvent.change(screen.getByLabelText("Destination code"), {
    target: { value: "OLD-CODE" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify entered code" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not be verified",
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start camera" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Destination code")).toHaveValue("OLD-CODE");
  await waitFor(() => expect(scanner.decode).toHaveBeenCalledOnce());
  await act(async () => finish({ stop }));
  emitCode("NEW-SCANNED-CODE", stop);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not be verified",
  );
  expect(onCode.mock.calls).toEqual([
    ["OLD-CODE", "MANUAL"],
    ["NEW-SCANNED-CODE", "SCAN"],
  ]);
  expect(screen.getByLabelText("Destination code")).toHaveValue(
    "NEW-SCANNED-CODE",
  );
  const dialog = screen.getByRole("dialog", { name: "Scan Destination code" });
  expect(dialog).toHaveAccessibleDescription(
    "Expected destination: North dock · FG-1",
  );
  expect(within(dialog).getByText("Scanned code")).toBeVisible();
  expect(within(dialog).getByText("NEW-SCANNED-CODE")).toBeVisible();
  expect(
    within(dialog).queryByLabelText("Scan Destination code", {
      selector: "video",
    }),
  ).toBeNull();
  expect(stop).toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(screen.getByLabelText("Destination code")).toHaveValue(
    "NEW-SCANNED-CODE",
  );
  expect(
    screen.getByRole("button", { name: "Verify entered code" }),
  ).toBeEnabled();
});

it("shows only the current camera denial after a failed verification, then retries without losing the entered code", async () => {
  const media = vi.mocked(navigator.mediaDevices.getUserMedia);
  media.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
  const stop = vi.fn();
  scanner.decode.mockResolvedValue({ stop });
  const onCode = vi
    .fn()
    .mockRejectedValueOnce(new Error("Verification failed"))
    .mockResolvedValue(undefined);
  renderIntl(<DestinationScanner onCode={onCode} expectedLocation="FG-1" />);
  fireEvent.change(screen.getByLabelText("Destination code"), {
    target: { value: "OLD-CODE" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify entered code" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not be verified",
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start camera" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  await screen.findByText(/Camera access was denied/);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Camera access was denied",
  );
  expect(screen.getByLabelText("Destination code")).toHaveValue("OLD-CODE");
  fireEvent.click(screen.getByRole("button", { name: "Retry camera" }));
  expect(screen.getByLabelText("Destination code")).toHaveValue("OLD-CODE");
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(scanner.decode).toHaveBeenCalledOnce());
  emitCode("RETRIED-CODE", stop);
  await waitFor(() =>
    expect(onCode).toHaveBeenCalledWith("RETRIED-CODE", "SCAN"),
  );
  expect(onCode).toHaveBeenCalledTimes(2);
});
