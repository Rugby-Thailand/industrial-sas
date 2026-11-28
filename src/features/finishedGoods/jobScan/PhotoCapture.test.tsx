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
  const { onSubmit, shutter } = await setup();
  expect(
    screen.getByRole("button", { name: "Read 0 photos with AI" }),
  ).toBeDisabled();
  shoot(shutter);
  shoot(shutter);
  expect(sound.play).toHaveBeenCalledTimes(2);
  expect(screen.getByText("2 / 20 photos")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Read 1 photo with AI" }));
  expect(onSubmit).toHaveBeenCalledWith([
    expect.objectContaining({ type: "image/jpeg" }),
  ]);
  expect(sound.play).toHaveBeenCalledTimes(2);
});

it("never plays the shutter for gallery photos", async () => {
  await setup();
  gallery(2);
  expect(screen.getByText("2 / 20 photos")).toBeVisible();
  expect(sound.prime).not.toHaveBeenCalled();
  expect(sound.play).not.toHaveBeenCalled();
});

it("enforces the 20-photo limit for gallery selections and in-app captures", async () => {
  const { shutter } = await setup();
  gallery(MAX_PHOTOS - 1);
  fireEvent.click(shutter);
  // Gallery photos fill the last slot while the capture is still encoding.
  gallery(1);
  expect(screen.getByText("20 / 20 photos")).toBeVisible();
  act(() => blobs.shift()!(new Blob(["late"], { type: "image/jpeg" })));
  expect(sound.play).not.toHaveBeenCalled();
  expect(screen.getByText("20 / 20 photos")).toBeVisible();
  expect(shutter).toBeDisabled();
  expect(screen.getByRole("button", { name: "Choose photos" })).toBeDisabled();
  fireEvent.click(shutter);
  expect(blobs).toHaveLength(0);
  expect(sound.prime).toHaveBeenCalledOnce();
});

it("chooses which overflowing gallery photos to add without changing the queued order", async () => {
  const { onSubmit, shutter } = await setup();
  gallery(MAX_PHOTOS - 2);
  gallery(3);
  expect(screen.getByText("18 / 20 photos")).toBeVisible();
  expect(screen.getByText("0 selected · 2 slots available")).toBeVisible();
  expect(shutter).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add 0 photos" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: "ticket-20.jpg" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "ticket-18.jpg" }));
  expect(
    screen.getByRole("checkbox", { name: "ticket-19.jpg" }),
  ).toBeDisabled();

  fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
  expect(screen.getByText("2 selected · 3 slots available")).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "ticket-19.jpg" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Add 2 photos" }));
  expect(
    screen.queryByRole("heading", { name: "Choose which photos to add" }),
  ).toBeNull();
  expect(screen.getByText("19 / 20 photos")).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Read 19 photos with AI" }),
  );
  expect(onSubmit.mock.calls[0]?.[0].map((file: File) => file.name)).toEqual([
    ...Array.from({ length: 17 }, (_, i) => `ticket-${i + 1}.jpg`),
    "ticket-18.jpg",
    "ticket-20.jpg",
  ]);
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
  expect(screen.getByText("2 / 20 photos")).toBeVisible();
  expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
  fireEvent.click(
    screen.getByRole("button", { name: "Read 2 photos with AI" }),
  );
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
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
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
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose a non-empty image up to 25 MB",
  );
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
});

it.each([
  ["NotAllowedError", "Camera access was denied"],
  ["SecurityError", "Camera access was denied"],
  ["NotReadableError", "The camera could not start"],
  ["NotFoundError", "No usable camera was found"],
])(
  "shows the right camera error for %s and keeps gallery available",
  async (error, message) => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(
      new DOMException("Cannot open the camera", error),
    );
    const onSubmit = vi.fn();
    renderWithIntl(<PhotoCapture onSubmit={onSubmit} onClose={vi.fn()} />, {
      locale: "en",
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    const retry = screen.queryByRole("button", { name: "Retry camera" });
    if (error === "NotReadableError") expect(retry).toBeVisible();
    else expect(retry).toBeNull();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    gallery(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Read 1 photo with AI" }),
    );
    expect(onSubmit).toHaveBeenCalledOnce();
  },
);

it.each(["close", "submit", "unmount"])(
  "ignores a late camera encode after %s",
  async (action) => {
    const { onSubmit, shutter, unmount } = await setup();
    gallery(1);
    fireEvent.click(shutter);
    if (action === "close")
      fireEvent.click(screen.getByRole("button", { name: "Close Photo AI" }));
    else if (action === "submit")
      fireEvent.click(
        screen.getByRole("button", { name: "Read 1 photo with AI" }),
      );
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
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close Photo AI" }));
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Resume photos" }));
  expect(screen.getByText("1 / 20 photos")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Read 1 photo with AI" }));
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
  fireEvent.click(
    screen.getByRole("button", { name: "Read 2 photos with AI" }),
  );
  expect(submit).toHaveBeenCalledOnce();
  expect(screen.getByText("2 / 20 photos")).toBeVisible();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});
