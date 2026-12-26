import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithIntl } from "@tests/fixtures/intl-render";
import { SelfieCamera } from "./SelfieCamera";

const photo = vi.fn();
const closed = vi.fn();
const stop = vi.fn();
let ask: ReturnType<typeof vi.fn>;

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <SelfieCamera
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) closed();
        }}
        onPhoto={(file) => {
          setOpen(false);
          photo(file);
        }}
      />
    </>
  );
}
const show = () => {
  renderWithIntl(<Page />, { hrWorkflow: "today", locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  return within(screen.getByRole("dialog"));
};

beforeEach(() => {
  for (const spy of [photo, closed, stop]) spy.mockReset();
  ask = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  vi.stubGlobal("navigator", {
    userAgent: "test",
    mediaDevices: { getUserMedia: ask },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(
    1280,
  );
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(
    960,
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("takes one small square photo with the front camera and lets the camera go", async () => {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
    (done, type) => done(new Blob(["face"], { type: type ?? "" })),
  );
  const camera = show();
  const shutter = await camera.findByRole("button", { name: "Take photo" });
  await waitFor(() => expect(shutter).toBeEnabled());
  expect(ask).toHaveBeenCalledWith(
    expect.objectContaining({
      audio: false,
      video: expect.objectContaining({ facingMode: "user" }),
    }),
  );
  fireEvent.click(shutter);
  await waitFor(() => expect(photo).toHaveBeenCalledTimes(1));
  const file = photo.mock.calls[0]![0] as File;
  expect([file.name, file.type]).toEqual(["selfie.jpg", "image/jpeg"]);
  // The middle 960 × 960 of the picture, drawn at 720 × 720.
  expect(drawImage).toHaveBeenCalledWith(
    expect.anything(),
    160,
    0,
    960,
    960,
    0,
    0,
    720,
    720,
  );
  expect(closed).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("says how to go on when the camera is blocked, and tries again", async () => {
  ask.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
  const camera = show();
  expect(await camera.findByRole("alert")).toHaveTextContent(
    "The browser blocks the camera.",
  );
  fireEvent.click(camera.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(camera.getByRole("button", { name: "Take photo" })).toBeEnabled(),
  );
  expect(ask).toHaveBeenCalledTimes(2);
});

it("lets go of a camera that answers after the person has closed it", async () => {
  let answer: (stream: unknown) => void = () => undefined;
  ask.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const camera = show();
  fireEvent.click(camera.getByRole("button", { name: "Close camera" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(closed).toHaveBeenCalledTimes(1);
  answer({ getTracks: () => [{ stop }] });
  await waitFor(() => expect(stop).toHaveBeenCalled());
  expect(photo).not.toHaveBeenCalled();
});
