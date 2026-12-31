import { beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { BarcodeCameraBox } from "./BarcodeCameraBox";
import { LOCALES } from "@/i18n/routing";
import { messagesFor } from "@/i18n/messages";
import type * as BarcodeImage from "./barcodeImage";

const mocks = vi.hoisted(() => ({
  decode: vi.fn<(...args: unknown[]) => Promise<string[]>>(),
  stop: vi.fn(),
  start: vi.fn(),
  state: "UNAVAILABLE",
  error: "UNAVAILABLE" as string | null,
  read: (_code: string) => {},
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
  useBarcodeCamera: ({ onCode }: { onCode: (code: string) => void }) => {
    mocks.read = onCode;
    return {
      videoRef: { current: null },
      state: mocks.state,
      error: mocks.error,
      torchAvailable: false,
      torchOn: false,
      toggleTorch: vi.fn(),
      start: mocks.start,
      stop: mocks.stop,
    };
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = "UNAVAILABLE";
  mocks.error = "UNAVAILABLE";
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
    {
      finishedGoodsWorkflow: "jobScan",
      locale: "en",
      preserveProviders: true,
    },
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
  renderWithIntl(<BarcodeCameraBox mode="LOCATION" onCode={vi.fn()} />, {
    finishedGoodsWorkflow: "jobScan",
    locale: "en",
  });
  expect(screen.getByRole("button", { name: "Choose image" })).toBeEnabled();
});

it.each(LOCALES)(
  "translates an asynchronous image scanner failure with job scan messages in %s",
  async (locale) => {
    const { JobScan } = messagesFor(locale);
    mocks.decode.mockRejectedValueOnce(new Error("Worker failed"));
    renderWithIntl(<BarcodeCameraBox mode="PACKAGES" onCode={vi.fn()} />, {
      finishedGoodsWorkflow: "jobScan",
      locale,
    });
    fireEvent.change(screen.getByLabelText(JobScan.chooseBarcodeImage), {
      target: {
        files: [new File(["photo"], "label.webp", { type: "image/webp" })],
      },
    });
    expect(await screen.findByText(JobScan.barcodeImageDECODER)).toBeVisible();
  },
);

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
  fireEvent.click(screen.getByRole("button", { name: "F2-L28-18" }));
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

it("shows the number that was read, and only a tick for what says nothing to people", () => {
  mocks.state = "ACTIVE";
  mocks.error = null;
  const complain = vi.spyOn(console, "error").mockImplementation(() => {});
  const { container, onCode } = setup({
    presentation: "fullscreen",
    videoLabel: "Scan with the camera",
    // What the code before this one did.
    feedback: "P-000417 is on",
    nameOf: (code) => (code.endsWith(":known") ? "P-000418" : undefined),
  });
  const caught = (code: string) => {
    act(() => mocks.read(code));
    expect(onCode).toHaveBeenLastCalledWith(code);
    const label = container.querySelector(".scan-catch")!;
    expect(label.querySelector("svg")).not.toBeNull();
    return label.textContent;
  };
  expect(container.querySelector(".scan-catch")).toBeNull();
  expect(caught("F2-L28-1")).toBe("F2-L28-1");
  expect(caught("ISAS:PALLET:1:known")).toBe("P-000418");
  expect(caught("ISAS:PALLET:1:rh7eq99arthz4f047xp4q4wjz58n27f4")).toBe("");
  expect(caught("https://example.com/t/8c1f")).toBe("");
  expect(caught("example.com/t/8c1f")).toBe("");
  expect(container.querySelectorAll(".scan-catch")).toHaveLength(1);
  expect(complain).not.toHaveBeenCalled();
  complain.mockRestore();
});

it("catches a label once while it is held in front of the camera", () => {
  vi.useFakeTimers();
  try {
    mocks.state = "ACTIVE";
    mocks.error = null;
    const { container, onCode } = setup({ presentation: "fullscreen" });
    const caught = (code: string) => {
      act(() => mocks.read(code));
      return container.querySelector(".scan-catch");
    };
    const first = caught("F2-L28-1");
    vi.advanceTimersByTime(1_600);
    expect(caught("F2-L28-1")).toBe(first);
    expect(onCode).toHaveBeenCalledTimes(2);
    const other = caught("F2-L28-2");
    expect(other).not.toBe(first);
    vi.advanceTimersByTime(3_000);
    expect(caught("F2-L28-2")).not.toBe(other);
  } finally {
    vi.useRealTimers();
  }
});
