import { beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { BarcodeCameraBox } from "./BarcodeCameraBox";
import type * as BarcodeImage from "./barcodeImage";

const mocks = vi.hoisted(() => ({
  decode: vi.fn<(...args: unknown[]) => Promise<string[]>>(),
  stop: vi.fn(),
  start: vi.fn(),
  state: "ERROR",
  error: "STARTUP" as string | null,
}));
vi.mock("./barcodeImage", async (original) => ({
  ...(await original<typeof BarcodeImage>()),
  readBarcodeImage: (...args: unknown[]) =>
    mocks.decode(...args).then((codes) => ({
      codes,
      reviewRequired: false,
      attempts: 1,
      elapsedMs: 1,
    })),
}));

vi.mock("./useBarcodeCamera", () => ({
  useBarcodeCamera: () => ({
    videoRef: { current: null },
    state: mocks.state,
    error: mocks.error,
    torchAvailable: false,
    torchOn: false,
    toggleTorch: vi.fn(),
    start: mocks.start,
    stop: mocks.stop,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = "ERROR";
  mocks.error = "STARTUP";
  mocks.decode.mockReset().mockResolvedValue(["F2-L28-1"]);
  URL.createObjectURL = vi.fn(() => "blob:barcode-fixture");
  URL.revokeObjectURL = vi.fn();
});

function setup(props: Partial<Parameters<typeof BarcodeCameraBox>[0]> = {}) {
  const onCode = vi.fn(),
    onClose = vi.fn();
  const view = renderWithIntl(
    <BarcodeCameraBox
      mode="LOCATION"
      onCode={onCode}
      onClose={onClose}
      {...props}
    />,
    { locale: "en", preserveProviders: true },
  );
  return { ...view, onCode, onClose };
}
function select(name = "location.webp", type = "image/webp") {
  const file = new File(["photo"], name, { type });
  fireEvent.change(screen.getByLabelText("Choose image"), {
    target: { files: [file] },
  });
  return file;
}

it("offers image selection when the camera is unavailable", () => {
  mocks.error = "UNAVAILABLE";
  setup({ preferCameraFallback: true });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "No usable camera was found.",
  );
  expect(screen.getByRole("button", { name: "Use photo" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Retry camera" })).toBeNull();
});

it("notifies its owner on explicit Start and Retry attempts, while disabled attempts stay silent", () => {
  const onStart = vi.fn();
  const { rerender, onCode } = setup({ startOnMount: false, onStart });
  expect(onStart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  expect(onStart).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Retry camera" }));
  expect(onStart).toHaveBeenCalledTimes(2);
  expect(mocks.start).toHaveBeenCalledOnce();
  rerender(
    <BarcodeCameraBox
      mode="LOCATION"
      onCode={onCode}
      startOnMount={false}
      onStart={onStart}
      disabled
    />,
  );
  expect(screen.getByRole("button", { name: "Start camera" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  expect(onStart).toHaveBeenCalledTimes(2);
});

it("pauses the camera without closing the location session and applies the image result", async () => {
  const { onCode, onClose } = setup();
  select();
  fireEvent.click(
    await screen.findByRole("button", { name: "Use scanned code(s)" }),
  );
  await waitFor(() => expect(onCode).toHaveBeenCalledWith("F2-L28-1"));
  expect(onCode).toHaveBeenCalledOnce();
  expect(mocks.stop).toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("returns directly to the live camera when scanning again after image review", async () => {
  const onStart = vi.fn();
  const { onCode, onClose } = setup({ onStart });
  select();
  fireEvent.click(await screen.findByRole("button", { name: "Scan again" }));
  expect(onStart).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Start camera" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Use scanned code(s)" }),
  ).toBeNull();
  expect(onCode).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("keeps the reviewed image until the previous camera startup has settled", async () => {
  mocks.state = "STARTING";
  const onStart = vi.fn();
  const { rerender, onCode } = setup({ onStart });
  select();
  const again = await screen.findByRole("button", { name: "Scan again" });
  expect(again).toBeDisabled();
  fireEvent.click(again);
  expect(
    screen.getByRole("button", { name: "Use scanned code(s)" }),
  ).toBeEnabled();
  expect(onStart).not.toHaveBeenCalled();
  mocks.state = "OFF";
  rerender(
    <BarcodeCameraBox mode="LOCATION" onCode={onCode} onStart={onStart} />,
  );
  fireEvent.click(again);
  expect(onStart).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Start camera" })).toBeNull();
});

it("cancels a pending image before switching back to the camera", async () => {
  let finish!: (codes: string[]) => void;
  mocks.decode.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { onCode } = setup();
  select();
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Start camera" }));
  await act(async () => finish(["LATE"]));
  expect(onCode).not.toHaveBeenCalled();
});

it("discards the earlier image when another file is selected", async () => {
  let finish!: (codes: string[]) => void;
  mocks.decode.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { onCode } = setup();
  select();
  await waitFor(() => expect(mocks.decode).toHaveBeenCalledOnce());
  select("another.png", "image/png");
  fireEvent.click(
    await screen.findByRole("button", { name: "Use scanned code(s)" }),
  );
  await waitFor(() => expect(onCode).toHaveBeenCalledWith("F2-L28-1"));
  await act(async () => finish(["OLD"]));
  expect(onCode).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).toHaveBeenCalled();
});

it.each(["cancel", "unmount", "disable"])(
  "ignores an image result after %s",
  async (action) => {
    let finish!: (codes: string[]) => void;
    mocks.decode.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { onCode, unmount, rerender } = setup();
    select();
    await waitFor(() => expect(mocks.decode).toHaveBeenCalledOnce());
    if (action === "cancel")
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    else if (action === "unmount") unmount();
    else
      rerender(<BarcodeCameraBox mode="LOCATION" onCode={onCode} disabled />);
    await act(async () => finish(["LATE"]));
    expect(onCode).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
    if (action === "disable") {
      rerender(<BarcodeCameraBox mode="LOCATION" onCode={onCode} />);
      expect(mocks.decode).toHaveBeenCalledOnce();
    }
  },
);

it("requires a choice when a photo contains distinct codes", async () => {
  mocks.decode.mockResolvedValue(["F2-L28-1", "F2-L28-18"]);
  const { onCode } = setup();
  select();
  await screen.findByText(/Several codes found/);
  expect(onCode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("radio", { name: "F2-L28-18" }));
  expect(onCode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use selected code" }));
  expect(onCode).toHaveBeenCalledWith("F2-L28-18");
});

it("reports invalid files and unreadable barcodes without applying a value", async () => {
  const { onCode } = setup();
  select("image.gif", "image/gif");
  expect(screen.getByRole("alert")).toHaveTextContent("JPEG, PNG or WebP");
  expect(mocks.decode).not.toHaveBeenCalled();
  mocks.decode.mockResolvedValue([]);
  select();
  await screen.findByText(/Could not read a barcode/);
  expect(onCode).not.toHaveBeenCalled();
});

it("allows selecting the same file again and preserves single-result shutdown", async () => {
  const { onCode, onClose } = setup({ stopAfterScan: true });
  select();
  fireEvent.click(
    await screen.findByRole("button", { name: "Use scanned code(s)" }),
  );
  await waitFor(() => expect(onCode).toHaveBeenCalledOnce());
  expect(onClose).toHaveBeenCalledOnce();
  select();
  fireEvent.click(
    await screen.findByRole("button", { name: "Use scanned code(s)" }),
  );
  await waitFor(() => expect(onCode).toHaveBeenCalledTimes(2));
  expect(onClose).toHaveBeenCalledTimes(2);
});

it("keeps photo and manual recovery available after denied permission without starting the camera again", async () => {
  mocks.error = "PERMISSION";
  const onTypeCode = vi.fn();
  const { onCode } = setup({ onTypeCode });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "browser’s site settings",
  );
  expect(screen.getByRole("button", { name: "Use photo" })).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: /Start camera|Retry camera/ }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Type code" }));
  expect(onTypeCode).toHaveBeenCalledOnce();
  expect(mocks.start).not.toHaveBeenCalled();
  expect(onCode).not.toHaveBeenCalled();
});

it("keeps both new-session reader scans when an earlier lookup finishes after reopening reader mode", async () => {
  let finishOld!: () => void;
  const onCode = vi.fn((code: string) => {
    if (code === "OLD-1")
      return new Promise<void>((resolve) => {
        finishOld = resolve;
      });
    return undefined;
  });
  setup({ connectedReader: true, startOnMount: false, onCode });
  fireEvent.click(
    screen.getByRole("button", { name: "Scan with connected reader" }),
  );
  const scan = (value: string) => {
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  scan("OLD-1");
  await waitFor(() => expect(onCode).toHaveBeenCalledWith("OLD-1"));
  fireEvent.click(screen.getByRole("button", { name: "Exit reader mode" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Scan with connected reader" }),
  );
  scan("NEW-1");
  scan("NEW-2");
  await act(async () => {
    finishOld();
    await Promise.resolve();
  });
  await waitFor(() => expect(onCode).toHaveBeenCalledTimes(3));
  expect(onCode.mock.calls.map(([code]) => code)).toEqual([
    "OLD-1",
    "NEW-1",
    "NEW-2",
  ]);
});

it("retires queued reader scans synchronously when stopCamera closes the box before effects flush", async () => {
  let finishFirst!: () => void;
  let stopCamera!: () => void;
  const onCode = vi.fn((code: string) => {
    if (code === "FIRST")
      return new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
    return undefined;
  });
  setup({
    connectedReader: true,
    startOnMount: false,
    onCode,
    children: (controls) => {
      stopCamera = controls.stopCamera;
      return null;
    },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Scan with connected reader" }),
  );
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "FIRST" } });
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.change(input, { target: { value: "SECOND" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(onCode).toHaveBeenCalledWith("FIRST"));
  // Closing and resolving the in-flight scan in the same turn must not deliver SECOND.
  await act(async () => {
    stopCamera();
    finishFirst();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(onCode.mock.calls.map(([code]) => code)).toEqual(["FIRST"]);
});

it("delivers a rescan of a reader code that was retired from the queue before it reached intake", async () => {
  let finishFirst!: () => void;
  const onCode = vi.fn((code: string) => {
    if (code === "A")
      return new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
    return undefined;
  });
  setup({ connectedReader: true, startOnMount: false, onCode });
  const open = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Scan with connected reader" }),
    );
  const scan = (value: string) => {
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  open();
  scan("A");
  // B waits behind A's lookup, then reader mode closes and retires it.
  scan("B");
  await waitFor(() => expect(onCode).toHaveBeenCalledWith("A"));
  fireEvent.click(screen.getByRole("button", { name: "Exit reader mode" }));
  await act(async () => {
    finishFirst();
    await Promise.resolve();
  });
  open();
  // Well within the 1 s repeat window: B never reached intake, so it counts.
  scan("B");
  await waitFor(() => expect(onCode).toHaveBeenCalledWith("B"));
  expect(onCode.mock.calls.map(([code]) => code)).toEqual(["A", "B"]);
});
