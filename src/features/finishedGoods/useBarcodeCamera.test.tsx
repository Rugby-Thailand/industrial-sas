import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBarcodeCamera } from "./useBarcodeCamera";
import { BarcodeCameraBox } from "./BarcodeCameraBox";
import * as barcodeDecoder from "./barcodeDecoder";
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
it.each([
  {
    portable: [],
    native: ["F1-L20-1", " F1-L20-1 "],
    expected: [["F1-L20-1"]],
  },
  { portable: [], native: ["F1-L20-1", "F1-L2-4"], expected: [] },
  { portable: ["F1-L20-1", "F1-L2-4"], native: ["F1-L20-1"], expected: [] },
])(
  "delivers one location and preserves portable ambiguity ($portable, $native)",
  async ({ portable, native, expected }) => {
    const detect = vi
      .fn()
      .mockResolvedValue(native.map((rawValue) => ({ rawValue })));
    vi.stubGlobal(
      "BarcodeDetector",
      class {
        detect = detect;
      },
    );
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
    const decodeFrame = vi
      .spyOn(barcodeDecoder, "decodeBarcodeCanvas")
      .mockResolvedValue(portable);
    const onCode = vi.fn();
    const view = render(<Camera mode="LOCATION" onCode={onCode} />);
    try {
      const video = view.container.querySelector("video")!;
      Object.defineProperties(video, {
        videoWidth: { value: 1920 },
        videoHeight: { value: 1080 },
      });
      await ready();
      await act(async () =>
        mocks.decode.mock.calls[0]![2](undefined, undefined, {
          stop: mocks.stop,
        }),
      );
      expect(decodeFrame).toHaveBeenCalledOnce();
      expect(detect).toHaveBeenCalledTimes(portable.length ? 0 : 1);
      expect(onCode.mock.calls).toEqual(expected);
    } finally {
      getContext.mockRestore();
      decodeFrame.mockRestore();
    }
  },
);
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
  await screen.findByText("Point the camera at a barcode or QR code.");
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

it("delivers each ticket label once until the operator starts another ticket", async () => {
  const onCode = vi.fn();
  renderWithIntl(
    <BarcodeCameraBox mode="PACKAGES" imageTarget="TICKET" onCode={onCode} />,
    { locale: "en" },
  );
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledOnce());
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  try {
    for (const code of ["FO12345678", "SKU-A", "FO87654321"]) {
      for (let read = 0; read < 4; read++) {
        now += 1100;
        act(() => emit(code));
      }
    }
    expect(onCode.mock.calls).toEqual([
      ["FO12345678"],
      ["SKU-A"],
      ["FO87654321"],
    ]);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Scan another ticket with the same label",
      }),
    );
    now += 1100;
    act(() => emit("FO87654321"));
    expect(onCode.mock.calls.at(-1)).toEqual(["FO87654321"]);
    expect(onCode).toHaveBeenCalledTimes(4);
  } finally {
    clock.mockRestore();
  }
});
