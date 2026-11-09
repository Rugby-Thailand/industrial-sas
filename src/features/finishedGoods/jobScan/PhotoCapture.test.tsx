import { useState } from "react";
import { usePhotoSelection } from "./usePhotoSelection";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sound = vi.hoisted(() => ({
  prime: vi.fn(),
  play: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock("./playShutterSound", () => ({ createShutterSound: () => sound }));
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { MAX_PHOTOS, PhotoCapture } from "./PhotoCapture";

let blobs: Array<(blob: Blob | null) => void> = [];
let urls = 0;
let galleryId = 0;

beforeEach(() => {
  sound.prime.mockClear();
  sound.play.mockClear();
  blobs = [];
  urls = 0;
  galleryId = 0;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi
        .fn()
        .mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }),
    },
  });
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
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
    (callback) => {
      blobs.push(callback);
    },
  );
  vi.spyOn(URL, "createObjectURL").mockImplementation(
    () => `blob:photo-${urls++}`,
  );
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup() {
  const onSubmit = vi.fn();
  const onClose = vi.fn();
  const view = renderWithIntl(
    <PhotoCapture onSubmit={onSubmit} onClose={onClose} />,
    {
      locale: "en",
    },
  );
  const shutter = screen.getByRole("button", { name: "Take photo" });
  await waitFor(() => expect(shutter).toBeEnabled());
  return { onSubmit, onClose, shutter, ...view };
}
function gallery(count: number) {
  const files = Array.from({ length: count }, () => {
    const id = galleryId++;
    return new File([`ticket-${id}`], `ticket-${id}.jpg`, {
      type: "image/jpeg",
    });
  });
  fireEvent.change(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    {
      target: { files },
    },
  );
}
function shoot(shutter: HTMLElement) {
  fireEvent.click(shutter);
  act(() => blobs.shift()!(new Blob(["jpeg"], { type: "image/jpeg" })));
}

it("collects repeated captures with one shutter click each and sends them together", async () => {
  const { onSubmit, shutter, container } = await setup();
  const video = container.querySelector("video");
  expect(
    shutter.compareDocumentPosition(
      screen.getByRole("button", { name: "Read with AI (0)" }),
    ) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByText("0 photos ready · up to 20 per read")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Read with AI (0)" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Read with AI (0)" }),
  ).toHaveAccessibleDescription("Each photo creates one ticket to review.");
  shoot(shutter);
  shoot(shutter);
  expect(sound.play).toHaveBeenCalledTimes(2);
  expect(screen.getByText("2 photos ready · up to 20 per read")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
  expect(screen.getByText("1 photo ready · up to 20 per read")).toBeVisible();
  expect(container.querySelector("video")).toBe(video);
  expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
  // With photos collected, sending them sits above the camera.
  expect(
    shutter.compareDocumentPosition(
      screen.getByRole("button", { name: "Read with AI (1)" }),
    ) & Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Read with AI (1)" }));
  expect(onSubmit).toHaveBeenCalledWith([
    expect.objectContaining({ type: "image/jpeg" }),
  ]);
  expect(sound.play).toHaveBeenCalledTimes(2);
  expect(screen.getByText("0 photos ready · up to 20 per read")).toBeVisible();
});

it("never plays the shutter for gallery photos", async () => {
  await setup();
  gallery(2);
  expect(screen.getByText("2 photos ready · up to 20 per read")).toBeVisible();
  expect(sound.prime).not.toHaveBeenCalled();
  expect(sound.play).not.toHaveBeenCalled();
});

it("enforces the 20-photo limit for gallery selections and in-app captures", async () => {
  const { shutter } = await setup();
  gallery(MAX_PHOTOS - 1);
  fireEvent.click(shutter);
  // Gallery photos fill the last slot while the capture is still encoding.
  gallery(1);
  expect(screen.getByText("20 photos ready · up to 20 per read")).toBeVisible();
  act(() => blobs.shift()!(new Blob(["late"], { type: "image/jpeg" })));
  expect(sound.play).not.toHaveBeenCalled();
  expect(screen.getByText("20 photos ready · up to 20 per read")).toBeVisible();
  expect(shutter).toBeDisabled();
  expect(screen.getByRole("button", { name: "Choose photos" })).toBeDisabled();
  fireEvent.click(shutter);
  expect(blobs).toHaveLength(0);
  expect(sound.prime).toHaveBeenCalledOnce();
});

it("reports photos beyond the limit without dropping accepted ones", async () => {
  await setup();
  gallery(MAX_PHOTOS - 1);
  gallery(2);
  expect(screen.getByText("19 photos ready · up to 20 per read")).toBeVisible();
  expect(URL.createObjectURL).toHaveBeenCalledTimes(19);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "You can add up to 20 photos.",
  );
});

it("closes from the single frame control", async () => {
  const { onClose } = await setup();
  fireEvent.click(screen.getByRole("button", { name: "Close Photo AI" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(
    screen.queryByRole("button", { name: /Cancel|Stop camera/ }),
  ).not.toBeInTheDocument();
});

it("skips reselected gallery duplicates while accepting the rest of a drop", async () => {
  const { container, onSubmit } = await setup();
  const first = new File(["first"], "first.jpg", { type: "image/jpeg" });
  const second = new File(["second"], "second.png", { type: "image/png" });
  const input = screen.getByLabelText("Choose photos", { selector: "input" });
  fireEvent.change(input, { target: { files: [first] } });
  expect(input).toHaveValue("");
  fireEvent.drop(container.firstElementChild!, {
    dataTransfer: { files: [first, second, second] },
  });
  expect(screen.getByText("2 photos ready · up to 20 per read")).toBeVisible();
  expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Read with AI (2)" }));
  expect(onSubmit).toHaveBeenCalledWith([first, second]);
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it("allows the same file again after removal and releases each owned preview once", async () => {
  const { unmount } = await setup();
  const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
  const input = screen.getByLabelText("Choose photos", { selector: "input" });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
  fireEvent.change(input, { target: { files: [file] } });
  expect(screen.getByText("1 photo ready · up to 20 per read")).toBeVisible();
  unmount();
  expect(vi.mocked(URL.revokeObjectURL).mock.calls).toEqual([
    ["blob:photo-0"],
    ["blob:photo-1"],
  ]);
});

it("keeps valid photos when a selection also contains invalid or empty files", async () => {
  await setup();
  fireEvent.change(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    {
      target: {
        files: [
          new File(["text"], "text.txt", { type: "text/plain" }),
          new File([], "empty.jpg", { type: "image/jpeg" }),
          new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
        ],
      },
    },
  );
  expect(screen.getByText("1 photo ready · up to 20 per read")).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose a non-empty image up to 25 MB",
  );
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
});

it("offers gallery selection after camera permission is denied", async () => {
  vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(
    new Error("denied"),
  );
  const onSubmit = vi.fn();
  renderWithIntl(<PhotoCapture onSubmit={onSubmit} onClose={vi.fn()} />, {
    locale: "en",
  });
  await screen.findByRole("button", { name: "Retry camera" });
  gallery(1);
  fireEvent.click(screen.getByRole("button", { name: "Read with AI (1)" }));
  expect(onSubmit).toHaveBeenCalledOnce();
});

it.each(["close", "submit", "unmount"])(
  "ignores a late camera encode after %s",
  async (action) => {
    const { onSubmit, shutter, unmount } = await setup();
    gallery(1);
    fireEvent.click(shutter);
    if (action === "close")
      fireEvent.click(screen.getByRole("button", { name: "Close Photo AI" }));
    else if (action === "submit")
      fireEvent.click(screen.getByRole("button", { name: "Read with AI (1)" }));
    else unmount();
    act(() => blobs.shift()!(new Blob(["late"], { type: "image/jpeg" })));
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
    expect(sound.play).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledTimes(action === "submit" ? 1 : 0);
  },
);

function RetainedPhotoCollection({
  onSubmit,
}: {
  onSubmit: (files: File[]) => void;
}) {
  const selection = usePhotoSelection();
  const [open, setOpen] = useState(true);
  return open ? (
    <PhotoCapture
      selection={selection}
      onSubmit={onSubmit}
      onClose={() => setOpen(false)}
    />
  ) : (
    <button onClick={() => setOpen(true)}>Resume photos</button>
  );
}
it("retains collected photos when acquisition closes and reopens", async () => {
  const submit = vi.fn();
  renderWithIntl(<RetainedPhotoCollection onSubmit={submit} />, {
    locale: "en",
    workspace: false,
  });
  const file = new File(["photo"], "retained.jpg", { type: "image/jpeg" });
  fireEvent.change(
    screen.getByLabelText("Choose photos", { selector: "input" }),
    { target: { files: [file] } },
  );
  expect(screen.getByText("1 photo ready · up to 20 per read")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close Photo AI" }));
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Resume photos" }));
  expect(screen.getByText("1 photo ready · up to 20 per read")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Read with AI (1)" }));
  expect(submit).toHaveBeenCalledWith([file]);
});

it("keeps collection previews when the parent refuses a photo group", async () => {
  const submit = vi.fn(() => false);
  renderWithIntl(<PhotoCapture onSubmit={submit} onClose={vi.fn()} />, {
    locale: "en",
    workspace: false,
  });
  await screen.findByRole("button", { name: "Take photo" });
  gallery(2);
  fireEvent.click(screen.getByRole("button", { name: "Read with AI (2)" }));
  expect(submit).toHaveBeenCalledOnce();
  expect(screen.getByText("2 photos ready · up to 20 per read")).toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});
