import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetChosenCamera, useBarcodeCamera } from "./useBarcodeCamera";
import userEvent from "@testing-library/user-event";
import { BarcodeCameraBox } from "./BarcodeCameraBox";
import { renderWithIntl } from "@tests/fixtures/intl-render";

type Controls = { stop(): void; switchTorch?: (on: boolean) => Promise<void> };
type DecodeCallback = (
  result: { getText(): string } | undefined,
  error: Error | undefined,
  controls: Controls,
) => void;
const mocks = vi.hoisted(() => ({
  decode:
    vi.fn<
      (
        stream: MediaStream,
        video: HTMLVideoElement,
        callback: DecodeCallback,
      ) => Promise<Controls>
    >(),
  media: vi.fn(),
  stop: vi.fn(),
  trackStop: vi.fn(),
}));
vi.mock("@zxing/browser", () => ({
  BrowserMultiFormatReader: class {
    decodeFromStream = mocks.decode;
  },
}));
beforeEach(() => {
  vi.clearAllMocks();
  const track = { stop: mocks.trackStop, getCapabilities: () => ({}) };
  mocks.media.mockReset().mockResolvedValue({
    getTracks: () => [track],
    getVideoTracks: () => [track],
  });
  mocks.decode.mockReset().mockResolvedValue({ stop: mocks.stop });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: mocks.media } });
  resetChosenCamera();
});
afterEach(() => vi.unstubAllGlobals());
function Camera({
  active = true,
  mode = "PACKAGES",
  onCode = () => {},
}: {
  active?: boolean;
  mode?: "PACKAGES" | "LOCATION";
  onCode?: (code: string) => void;
}) {
  const { videoRef, state, error, stop } = useBarcodeCamera({
    active,
    mode,
    onCode,
  });
  return (
    <>
      <video ref={videoRef} />
      <p>
        {state}:{error}
      </p>
      <button onClick={stop}>Stop now</button>
    </>
  );
}
async function ready() {
  await waitFor(() => expect(screen.getByText("ACTIVE:")).toBeInTheDocument());
}
function emit(code: string, index = 0) {
  const callback = mocks.decode.mock.calls[index]![2];
  callback({ getText: () => code }, undefined, { stop: mocks.stop });
}
it("keeps the shared intake camera open for distinct codes and releases it on close", async () => {
  const onCode = vi.fn(),
    onClose = vi.fn();
  renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={onCode} onClose={onClose} />,
    { locale: "en" },
  );
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledTimes(1));
  act(() => {
    emit("PRODUCT-A");
    emit("PRODUCT-B");
  });
  expect(onCode.mock.calls).toEqual([["PRODUCT-A"], ["PRODUCT-B"]]);
  expect(mocks.media).toHaveBeenCalledTimes(1);
  expect(mocks.trackStop).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Stop camera" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(mocks.trackStop).toHaveBeenCalled();
  act(() => emit("LATE"));
  expect(onCode).toHaveBeenCalledTimes(2);
});
it("reads distinct codes continuously with one acquisition, preserves leading zeroes and suppresses repeats", async () => {
  const onCode = vi.fn();
  render(<Camera onCode={onCode} />);
  await ready();
  act(() => {
    emit(" 0000123 ");
    emit("0000123");
    emit("PRODUCT-B");
  });
  expect(onCode.mock.calls).toEqual([["0000123"], ["PRODUCT-B"]]);
  expect(mocks.media).toHaveBeenCalledTimes(1);
  expect(mocks.stop).not.toHaveBeenCalled();
});
it("delivers to the latest callback without reopening the camera", async () => {
  const old = vi.fn(),
    latest = vi.fn();
  const view = render(<Camera onCode={old} />);
  await ready();
  view.rerender(<Camera onCode={latest} />);
  act(() => emit("PRODUCT-A"));
  expect(old).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledWith("PRODUCT-A");
  expect(mocks.media).toHaveBeenCalledTimes(1);
});
it("releases tracks and ignores old decoder callbacks after mode changes", async () => {
  const onCode = vi.fn();
  const view = render(<Camera onCode={onCode} />);
  await ready();
  view.rerender(<Camera mode="LOCATION" onCode={onCode} />);
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledTimes(2));
  act(() => {
    emit("OLD", 0);
    emit("ZONE-A", 1);
  });
  expect(onCode.mock.calls).toEqual([["ZONE-A"]]);
  expect(mocks.trackStop).toHaveBeenCalled();
});
it("releases a media stream granted after unmount", async () => {
  let finish!: (stream: unknown) => void;
  mocks.media.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const onCode = vi.fn(),
    view = render(<Camera onCode={onCode} />);
  await waitFor(() => expect(mocks.media).toHaveBeenCalledTimes(1));
  view.unmount();
  await act(async () =>
    finish({
      getTracks: () => [{ stop: mocks.trackStop }],
      getVideoTracks: () => [],
    }),
  );
  expect(mocks.trackStop).toHaveBeenCalledTimes(1);
  expect(mocks.decode).not.toHaveBeenCalled();
  expect(onCode).not.toHaveBeenCalled();
});
it("contains a rejected decoder shutdown while always stopping the physical tracks", async () => {
  mocks.decode.mockResolvedValue({
    stop: () => Promise.reject(new Error("Torch ended")),
  });
  const view = render(<Camera />);
  await ready();
  view.unmount();
  await act(async () => {});
  expect(mocks.trackStop).toHaveBeenCalled();
});
it("reports denied permission without decoding or leaking a stream", async () => {
  mocks.media.mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
  render(<Camera />);
  expect(await screen.findByText("ERROR:PERMISSION")).toBeInTheDocument();
  expect(mocks.decode).not.toHaveBeenCalled();
});
it.each([
  ["NotFoundError", "UNAVAILABLE"],
  ["NotReadableError", "STARTUP"],
])("distinguishes %s from denied camera permission", async (name, state) => {
  mocks.media.mockRejectedValue(new DOMException("Camera failure", name));
  render(<Camera />);
  expect(await screen.findByText(`ERROR:${state}`)).toBeInTheDocument();
  expect(mocks.decode).not.toHaveBeenCalled();
});

it("reports unexpected decoder errors and closes the stream", async () => {
  render(<Camera />);
  await ready();
  act(() =>
    mocks.decode.mock.calls[0]![2](undefined, new Error("Read failed"), {
      stop: mocks.stop,
    }),
  );
  expect(screen.getByText("ERROR:DECODER")).toBeInTheDocument();
  expect(mocks.trackStop).toHaveBeenCalled();
});
it("offers one close control on an active frame and a flashlight only with hardware support", async () => {
  const onClose = vi.fn();
  const view = renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} onClose={onClose} />,
    { locale: "en", preserveProviders: true },
  );
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledOnce());
  // One prompt on the frame (decorative) and one announcement in the dock.
  expect(await screen.findByTestId("camera-aim")).toHaveTextContent(
    "Center the barcode in the frame",
  );
  expect(screen.getByTestId("camera-aim")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(
    screen
      .getAllByRole("status")
      .filter((node) =>
        node.textContent?.includes("Center the barcode in the frame"),
      ),
  ).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: /camera/i })).toEqual([
    screen.getByRole("button", { name: "Stop camera" }),
  ]);
  expect(
    screen.queryByRole("button", { name: "Flashlight" }),
  ).not.toBeInTheDocument();
  view.unmount();

  const torch = {
    stop: mocks.trackStop,
    getCapabilities: () => ({ torch: true }),
  };
  mocks.media.mockResolvedValue({
    getTracks: () => [torch],
    getVideoTracks: () => [torch],
  });
  mocks.decode.mockResolvedValue({
    stop: mocks.stop,
    switchTorch: vi.fn().mockResolvedValue(undefined),
  });
  renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} onClose={onClose} />,
    { locale: "en", preserveProviders: true },
  );
  expect(
    await screen.findByRole("button", { name: "Flashlight" }),
  ).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(screen.getByRole("button", { name: "Stop camera" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Start camera" })).toBeVisible();
});

function devices(
  list: { deviceId: string; label: string; kind?: string }[],
  current: string,
) {
  const tracks = new Map<string, { stop: () => void }>();
  mocks.media.mockImplementation(
    async (constraints: { video: { deviceId?: { exact: string } } }) => {
      const id = constraints.video.deviceId?.exact ?? current;
      if (!list.some((device) => device.deviceId === id))
        throw Object.assign(new Error("gone"), {
          name: "OverconstrainedError",
        });
      const track = {
        stop: vi.fn(),
        getCapabilities: () => ({}),
        getSettings: () => ({ deviceId: id }),
      };
      tracks.set(id, track);
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    },
  );
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: mocks.media,
      enumerateDevices: async () =>
        list.map((device) => ({ kind: "videoinput", ...device })),
    },
  });
  return tracks;
}

it("offers Switch camera only with another video input, releases the old stream and remembers the choice for the session", async () => {
  devices([{ deviceId: "back", label: "Back Camera" }], "back");
  const single = renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} />,
    { locale: "en", preserveProviders: true },
  );
  await screen.findByTestId("camera-aim");
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button", { name: "Switch camera" })).toBeNull();
  single.unmount();

  mocks.decode.mockClear();
  mocks.media.mockClear();
  const tracks = devices(
    [
      { deviceId: "front", label: "Front Camera" },
      { deviceId: "back", label: "Back Camera" },
      { deviceId: "mic", label: "Mic", kind: "audioinput" },
    ],
    "back",
  );
  const onCode = vi.fn();
  const view = renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={onCode} />,
    { locale: "en", preserveProviders: true },
  );
  fireEvent.click(await screen.findByRole("button", { name: "Switch camera" }));
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledTimes(2));
  expect(mocks.media.mock.calls[1]![0].video.deviceId).toEqual({
    exact: "front",
  });
  expect(tracks.get("back")!.stop).toHaveBeenCalled();
  // A late code from the released stream is never applied.
  act(() => {
    emit("LATE", 0);
    emit("FO-101", 1);
  });
  expect(onCode.mock.calls).toEqual([["FO-101"]]);
  view.unmount();

  // The explicit choice persists for this session...
  renderWithIntl(<BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} />, {
    locale: "en",
    preserveProviders: true,
  });
  await waitFor(() => expect(mocks.media).toHaveBeenCalledTimes(3));
  expect(mocks.media.mock.calls[2]![0].video.deviceId).toEqual({
    exact: "front",
  });
});

it("reverts to the default rear camera when a remembered camera disappears", async () => {
  devices(
    [
      { deviceId: "front", label: "Front Camera" },
      { deviceId: "back", label: "Back Camera" },
    ],
    "back",
  );
  const view = renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} />,
    { locale: "en", preserveProviders: true },
  );
  fireEvent.click(await screen.findByRole("button", { name: "Switch camera" }));
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledTimes(2));
  view.unmount();
  mocks.media.mockClear();
  devices([{ deviceId: "back", label: "Back Camera" }], "back");
  renderWithIntl(<BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} />, {
    locale: "en",
    preserveProviders: true,
  });
  expect(await screen.findByTestId("camera-aim")).toBeInTheDocument();
  expect(mocks.media.mock.calls.map(([args]) => args.video.deviceId)).toEqual([
    { exact: "front" },
    undefined,
  ]);
  expect(mocks.media.mock.calls[1]![0].video.facingMode).toEqual({
    ideal: "environment",
  });
});

it("reads a connected reader only from its focused input, deduplicates a repeated trigger and restores focus on exit", async () => {
  const user = userEvent.setup();
  const onCode = vi.fn();
  renderWithIntl(
    <>
      <input aria-label="Other editor" />
      <BarcodeCameraBox mode="PACKAGES" onCode={onCode} connectedReader />
    </>,
    { locale: "en", preserveProviders: true },
  );
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledOnce());
  const opener = screen.getByRole("button", {
    name: "Scan with connected reader",
  });
  await user.click(opener);
  // The camera stream is released while the reader owns acquisition.
  expect(mocks.trackStop).toHaveBeenCalled();
  const reader = screen.getByRole("textbox", {
    name: "Connected reader · ready",
  });
  expect(reader).toHaveFocus();
  await user.keyboard("FO-101{Enter}");
  await user.keyboard("FO-101{Enter}");
  await user.keyboard("LOC-7{Tab}");
  expect(onCode.mock.calls).toEqual([["FO-101"], ["LOC-7"]]);
  expect(reader).toHaveValue("");
  // Ordinary typing elsewhere never becomes inventory input.
  await user.click(screen.getByRole("textbox", { name: "Other editor" }));
  await user.keyboard("FO-999{Enter}");
  expect(onCode).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole("button", { name: "Exit reader mode" }));
  expect(
    screen.queryByRole("textbox", { name: "Connected reader · ready" }),
  ).toBeNull();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Scan with connected reader" }),
    ).toHaveFocus(),
  );
});

it("suppresses an interleaved A/B/A reader repeat within one second per code, like the camera", async () => {
  const user = userEvent.setup();
  const onCode = vi.fn();
  renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={onCode} connectedReader />,
    { locale: "en", preserveProviders: true },
  );
  await user.click(
    screen.getByRole("button", { name: "Scan with connected reader" }),
  );
  await user.keyboard("CODE-A{Enter}CODE-B{Enter}CODE-A{Enter}");
  expect(onCode.mock.calls).toEqual([["CODE-A"], ["CODE-B"]]);
  // After the window, the same code is accepted again.
  const reader = screen.getByRole("textbox", {
    name: "Connected reader · ready",
  });
  fireEvent.change(reader, { target: { value: "CODE-A" } });
  const later = new KeyboardEvent("keydown", { key: "Enter", bubbles: true });
  Object.defineProperty(later, "timeStamp", {
    value: later.timeStamp + 5000,
  });
  act(() => {
    reader.dispatchEvent(later);
  });
  expect(onCode.mock.calls.at(-1)).toEqual(["CODE-A"]);
});

it("queues a fast second reader scan behind a pending lookup and never suppresses a refused code", async () => {
  const user = userEvent.setup();
  const pending: ((accepted?: boolean) => void)[] = [];
  const onCode = vi.fn(
    () =>
      new Promise<boolean | undefined>((resolve) => {
        pending.push((accepted) => resolve(accepted));
      }),
  );
  renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={onCode} connectedReader />,
    { locale: "en", preserveProviders: true },
  );
  await user.click(
    screen.getByRole("button", { name: "Scan with connected reader" }),
  );
  await user.keyboard("PKG-A{Enter}PKG-B{Enter}");
  // The second code waits for the first lookup instead of being dropped.
  expect(onCode.mock.calls).toEqual([["PKG-A"]]);
  await act(async () => pending.shift()!());
  await waitFor(() =>
    expect(onCode.mock.calls).toEqual([["PKG-A"], ["PKG-B"]]),
  );
  // The intake refuses PKG-B (busy): an immediate rescan is accepted.
  await act(async () => pending.shift()!(false));
  await user.keyboard("PKG-B{Enter}");
  await waitFor(() => expect(onCode).toHaveBeenCalledTimes(3));
  expect(onCode.mock.calls[2]).toEqual(["PKG-B"]);
});

it("never delivers codes queued in a reader session after Exit reader mode or switching to the camera", async () => {
  const user = userEvent.setup();
  const pending: (() => void)[] = [];
  const onCode = vi.fn(
    (_code: string) =>
      new Promise<void>((resolve) => {
        pending.push(resolve);
      }),
  );
  renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" onCode={onCode} connectedReader />,
    { locale: "en", preserveProviders: true },
  );
  const enterReader = () =>
    user.click(
      screen.getByRole("button", { name: "Scan with connected reader" }),
    );
  await enterReader();
  await user.keyboard("PKG-A{Enter}PKG-B{Enter}");
  expect(onCode.mock.calls).toEqual([["PKG-A"]]);
  await user.click(screen.getByRole("button", { name: "Exit reader mode" }));
  await act(async () => pending.shift()!());
  // PKG-B belonged to the exited session.
  expect(onCode.mock.calls).toEqual([["PKG-A"]]);
  // Same through switching to the camera.
  await enterReader();
  await user.keyboard("PKG-C{Enter}PKG-D{Enter}");
  expect(onCode.mock.calls.at(-1)).toEqual(["PKG-C"]);
  await user.click(screen.getByRole("button", { name: "Start camera" }));
  await act(async () => pending.shift()!());
  expect(onCode.mock.calls.map(([code]) => code)).toEqual(["PKG-A", "PKG-C"]);
  // A new reader session works normally afterwards.
  await enterReader();
  await user.keyboard("PKG-E{Enter}");
  await waitFor(() => expect(onCode.mock.calls.at(-1)).toEqual(["PKG-E"]));
});
