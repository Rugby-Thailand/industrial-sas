import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRef } from "react";
import type * as ShutterModule from "./playShutterSound";

const sound = vi.hoisted(() => ({
  prepare: vi.fn(),
  prime: vi.fn(),
  play: vi.fn(),
  dispose: vi.fn(),
  real: false,
}));
vi.mock("./playShutterSound", async (original) => {
  const actual = await original<typeof ShutterModule>();
  return {
    createShutterSound: () =>
      sound.real ? actual.createShutterSound() : sound,
  };
});
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  StillPhotoCamera,
  type StillPhotoCameraHandle,
} from "./StillPhotoCamera";

const trackStop = vi.fn();
const getUserMedia = vi.fn();
let blobs: Array<(blob: Blob | null) => void> = [];

beforeEach(() => {
  sound.real = false;
  sound.prepare.mockClear();
  sound.prime.mockClear();
  sound.play.mockClear();
  sound.dispose.mockClear();
  trackStop.mockReset();
  blobs = [];
  getUserMedia
    .mockReset()
    .mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(
    640,
  );
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(
    480,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  // Encoding is asynchronous in browsers; each test settles it explicitly.
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
    (callback) => {
      blobs.push(callback);
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const photo = () => new Blob(["jpeg"], { type: "image/jpeg" });

function simulateEncoderWorker() {
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
  };
  const bitmap = { close: vi.fn() };
  const createBitmap = vi.fn().mockResolvedValue(bitmap);
  const createWorker = vi.fn(function () {
    return worker;
  });
  vi.stubGlobal("Worker", createWorker);
  vi.stubGlobal("OffscreenCanvas", class {});
  vi.stubGlobal("createImageBitmap", createBitmap);
  return {
    worker,
    bitmap,
    createWorker,
    reply: (blob: Blob | null) =>
      worker.onmessage?.(new MessageEvent("message", { data: blob })),
  };
}

async function setup(
  props: Partial<Parameters<typeof StillPhotoCamera>[0]> = {},
) {
  const onPhoto = vi.fn();
  const ref = createRef<StillPhotoCameraHandle>();
  const view = renderWithIntl(
    <StillPhotoCamera
      ref={ref}
      onPhoto={onPhoto}
      captureLabel="Take photo"
      fileName={() => "ticket.jpg"}
      {...props}
    />,
    { locale: "en", preserveProviders: true },
  );
  const shutter = screen.getByRole("button", { name: "Take photo" });
  await waitFor(() => expect(shutter).toBeEnabled());
  return { ...view, onPhoto, ref, shutter };
}

it("plays one shutter click for every delivered photo, including repeated captures", async () => {
  const { onPhoto, shutter } = await setup();
  expect(sound.prepare).toHaveBeenCalledOnce();
  expect(sound.prime).not.toHaveBeenCalled();
  for (let shot = 1; shot <= 3; shot++) {
    fireEvent.click(shutter);
    expect(sound.prime).toHaveBeenCalledTimes(shot);
    // The click plays only once the encoded photo is valid.
    expect(sound.play).toHaveBeenCalledTimes(shot - 1);
    act(() => blobs.shift()!(photo()));
    expect(sound.play).toHaveBeenCalledTimes(shot);
    expect(onPhoto).toHaveBeenCalledTimes(shot);
  }
  expect(onPhoto).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: "ticket.jpg", type: "image/jpeg" }),
  );
  expect(trackStop).not.toHaveBeenCalled();
  expect(sound.prepare).toHaveBeenCalledOnce();
});

it("shows the captured frame and feedback before the JPEG is ready", async () => {
  const { container, onPhoto, shutter } = await setup();
  shutter.focus();

  fireEvent.click(shutter);

  const frame = container.querySelector("canvas");
  expect(frame).toBeVisible();
  expect(frame).toHaveProperty("width", 640);
  expect(frame).toHaveProperty("height", 480);
  expect(screen.getByText("Capturing photo…")).toBeVisible();
  expect(shutter).toHaveAttribute("aria-disabled", "true");
  expect(shutter).toHaveFocus();
  expect(onPhoto).not.toHaveBeenCalled();

  act(() => blobs.shift()!(photo()));

  expect(frame).not.toBeVisible();
  expect(screen.queryByText("Capturing photo…")).not.toBeInTheDocument();
  expect(shutter).not.toHaveAttribute("aria-disabled");
  expect(shutter).toHaveFocus();
  expect(onPhoto).toHaveBeenCalledOnce();
});

it("starts one worker with the camera and encodes successive full-size frames", async () => {
  const { bitmap, createWorker, worker, reply } = simulateEncoderWorker();
  const { onPhoto, shutter } = await setup();
  expect(createWorker).toHaveBeenCalledOnce();

  for (let count = 1; count <= 2; count++) {
    fireEvent.click(shutter);
    await waitFor(() =>
      expect(worker.postMessage).toHaveBeenCalledTimes(count),
    );
    expect(worker.postMessage).toHaveBeenLastCalledWith(
      { bitmap, options: { type: "image/jpeg", quality: 0.9 } },
      [bitmap],
    );
    expect(blobs).toHaveLength(0);
    await act(async () => reply(photo()));
    expect(onPhoto).toHaveBeenCalledTimes(count);
  }
  expect(createWorker).toHaveBeenCalledOnce();
});

it("uses the captured canvas if the worker cannot encode it", async () => {
  const { worker, reply } = simulateEncoderWorker();
  const { onPhoto, shutter } = await setup();
  fireEvent.click(shutter);
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());

  await act(async () => reply(null));
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(screen.getByText("Capturing photo…")).toBeVisible();
  act(() => blobs.shift()!(photo()));
  expect(onPhoto).toHaveBeenCalledOnce();
});

it("terminates a pending worker on close without starting the fallback", async () => {
  const { worker, reply } = simulateEncoderWorker();
  const { onPhoto, ref, shutter } = await setup();
  fireEvent.click(shutter);
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());

  await act(async () => {
    ref.current!.stop();
    reply(photo());
  });
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(onPhoto).not.toHaveBeenCalled();
  expect(blobs).toHaveLength(0);
  expect(screen.queryByText("Capturing photo…")).not.toBeInTheDocument();
});

it("releases a frame that finishes copying after the camera closes", async () => {
  const { bitmap, worker } = simulateEncoderWorker();
  const { onPhoto, ref, shutter } = await setup();

  await act(async () => {
    fireEvent.click(shutter);
    ref.current!.stop();
  });

  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(blobs).toHaveLength(0);
  expect(onPhoto).not.toHaveBeenCalled();
});

it("falls back when the worker starts encoding and never replies", async () => {
  const { worker } = simulateEncoderWorker();
  const { onPhoto, shutter } = await setup();
  vi.useFakeTimers();
  try {
    await act(async () => fireEvent.click(shutter));
    expect(worker.postMessage).toHaveBeenCalledOnce();

    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(worker.terminate).toHaveBeenCalledOnce();
    act(() => blobs.shift()!(photo()));
    expect(onPhoto).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("ignores rapid presses while one photo is still encoding", async () => {
  const { onPhoto, shutter } = await setup();
  fireEvent.click(shutter);
  fireEvent.click(shutter);
  fireEvent.click(shutter);
  expect(blobs).toHaveLength(1);
  act(() => blobs.shift()!(photo()));
  expect(sound.play).toHaveBeenCalledOnce();
  expect(onPhoto).toHaveBeenCalledOnce();
  fireEvent.click(shutter);
  expect(blobs).toHaveLength(1);
});

it("stays silent and reports a failed encode without delivering a photo", async () => {
  const { onPhoto, shutter } = await setup();
  fireEvent.click(shutter);
  act(() => blobs.shift()!(null));
  expect(sound.play).not.toHaveBeenCalled();
  expect(onPhoto).not.toHaveBeenCalled();
  expect(trackStop).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert")).toHaveTextContent("Camera unavailable");
  expect(screen.getByRole("button", { name: "Retry camera" })).toBeVisible();
});

it.each([
  ["empty JPEG", () => new Blob([], { type: "image/jpeg" })],
  ["PNG fallback", () => new Blob(["png"], { type: "image/png" })],
  ["untyped", () => new Blob(["raw"])],
])(
  "rejects an %s blob at the canvas delivery boundary without labeling it JPEG",
  async (_kind, makeBlob) => {
    const { onPhoto, shutter } = await setup();
    fireEvent.click(shutter);
    act(() => blobs.shift()!(makeBlob()));
    expect(sound.play).not.toHaveBeenCalled();
    expect(onPhoto).not.toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalledOnce();
    expect(screen.queryByText("Capturing photo…")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Camera unavailable");
    expect(screen.getByRole("button", { name: "Retry camera" })).toBeVisible();
  },
);

it.each([
  ["empty JPEG", () => new Blob([], { type: "image/jpeg" })],
  ["PNG", () => new Blob(["png"], { type: "image/png" })],
])(
  "falls back to canvas when the worker returns an invalid %s blob and delivers a valid JPEG",
  async (_kind, makeInvalid) => {
    const { worker, reply } = simulateEncoderWorker();
    const { onPhoto, shutter } = await setup();
    fireEvent.click(shutter);
    await waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());

    await act(async () => reply(makeInvalid()));
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(onPhoto).not.toHaveBeenCalled();
    expect(blobs).toHaveLength(1);
    act(() => blobs.shift()!(photo()));
    expect(sound.play).toHaveBeenCalledOnce();
    expect(onPhoto).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: "ticket.jpg", type: "image/jpeg" }),
    );
  },
);

it("ignores a stale invalid fallback blob after close without corrupting the session", async () => {
  const { onPhoto, ref, shutter } = await setup();
  fireEvent.click(shutter);
  const stale = blobs.shift()!;
  act(() => ref.current!.stop());
  act(() => stale(new Blob(["png"], { type: "image/png" })));
  expect(sound.play).not.toHaveBeenCalled();
  expect(onPhoto).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each(["close", "unmount"])(
  "drops a capture that finishes after %s",
  async (change) => {
    const { onPhoto, shutter, ref, unmount } = await setup();
    fireEvent.click(shutter);
    if (change === "close") act(() => ref.current!.stop());
    else unmount();
    act(() => blobs.shift()!(photo()));
    expect(sound.play).not.toHaveBeenCalled();
    expect(onPhoto).not.toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalledOnce();
    if (change === "unmount") expect(sound.dispose).toHaveBeenCalledOnce();
  },
);

it("drops a capture after a source switch replaces the session", async () => {
  const { onPhoto, shutter, rerender } = await setup();
  fireEvent.click(shutter);
  const late = blobs.shift()!;
  // A different source owns the area now; the old session is unmounted.
  rerender(<p>Gallery photo selected</p>);
  act(() => late(photo()));
  expect(sound.play).not.toHaveBeenCalled();
  expect(onPhoto).not.toHaveBeenCalled();
});

it("does nothing for disabled or over-limit presses and drops a photo that lands after the limit fills", async () => {
  let allowed = true;
  const { onPhoto, shutter, rerender } = await setup({
    canCapture: () => allowed,
  });
  fireEvent.click(shutter);
  allowed = false;
  act(() => blobs.shift()!(photo()));
  expect(sound.play).not.toHaveBeenCalled();
  expect(onPhoto).not.toHaveBeenCalled();
  fireEvent.click(shutter);
  expect(sound.prime).toHaveBeenCalledOnce();
  expect(blobs).toHaveLength(0);
  rerender(
    <StillPhotoCamera
      onPhoto={onPhoto}
      captureLabel="Take photo"
      fileName={() => "ticket.jpg"}
      captureDisabled
    />,
  );
  expect(screen.getByRole("button", { name: "Take photo" })).toBeDisabled();
});

it.each(["blocked", "rejected"])(
  "still delivers the photo when audio is %s",
  async (kind) => {
    sound.real = true;
    vi.stubGlobal(
      "AudioContext",
      kind === "blocked"
        ? class {
            constructor() {
              throw new DOMException("Blocked", "NotAllowedError");
            }
          }
        : class {
            state = "suspended";
            currentTime = 0;
            sampleRate = 44_100;
            resume = () =>
              Promise.reject(new DOMException("No", "NotAllowedError"));
            close = () => Promise.resolve();
            createBuffer() {
              throw new Error("No audio");
            }
          },
    );
    const { onPhoto, shutter } = await setup();
    fireEvent.click(shutter);
    await act(async () => blobs.shift()!(photo()));
    expect(onPhoto).toHaveBeenCalledOnce();
  },
);
