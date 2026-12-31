import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { JobScanPhotoPreview } from "./JobScanPhotoPreview";

describe("JobScanPhotoPreview", () => {
  it.each(["close button", "Escape"])(
    "opens in a modal and returns focus after %s",
    async (action) => {
      const user = userEvent.setup();
      const { container } = renderWithIntl(
        <JobScanPhotoPreview
          src="https://example.com/ticket.jpg"
          thumbnailClassName="h-20 w-14"
          width={56}
          height={80}
        />,
        { locale: "en", workspace: false },
      );
      const trigger = screen.getByRole("button", { name: "Open photo" });
      expect(container.querySelector('a[target="_blank"]')).toBeNull();
      await user.click(trigger);
      const dialog = screen.getByRole("dialog", { name: "Open photo" });
      expect(dialog).toContainElement(
        screen.getByRole("img", { name: "Open photo" }),
      );
      expect(await axe(dialog)).toHaveNoViolations();
      if (action === "Escape") await user.keyboard("{Escape}");
      else await user.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
    },
  );

  it("goes up to the part that was read and marks it, but not half a sheet", () => {
    const photo = (
      region: Parameters<typeof JobScanPhotoPreview>[0]["region"],
    ) => (
      <JobScanPhotoPreview
        src="blob:local"
        width={240}
        height={128}
        thumbnailClassName="w-60 h-32"
        region={region}
      />
    );
    const { container, rerender } = renderWithIntl(photo(null), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const image = thumbnail();
    Object.defineProperties(image, {
      naturalWidth: { value: 300 },
      naturalHeight: { value: 600 },
    });
    fireEvent.load(image);
    const paper = container.querySelector<HTMLElement>(
      '[data-slot="photo-close-up"]',
    )!;
    const mark = () => container.querySelector('[data-slot="photo-region"]');
    // As wide as the box, with the middle of the sheet in it.
    expect(paper).toHaveStyle({
      width: "240px",
      height: "480px",
      transform: "translate(0px, -176px) scale(1)",
    });
    expect(mark()).toBeNull();

    // A barcode of 48 by 12: 2.25 times as large, in the middle of the box.
    rerender(photo({ x: 0.4, y: 0.5, width: 0.2, height: 0.025 }));
    expect(paper).toHaveStyle({
      transform: "translate(-150px, -489.5px) scale(2.25)",
    });
    expect(mark()).toHaveStyle({ left: "40%", top: "50%", width: "20%" });

    // At the edge of the sheet nothing beyond it shows.
    rerender(photo({ x: 0, y: 0, width: 0.2, height: 0.025 }));
    expect(paper).toHaveStyle({
      transform: "translate(0px, 0px) scale(2.25)",
    });

    rerender(photo({ x: 0, y: 0.2, width: 1, height: 0.5 }));
    expect(paper.style.transform).toContain("scale(1)");
    expect(mark()).toBeNull();
  });

  function thumbnail() {
    return screen
      .getByRole("button", { name: "Open photo" })
      .querySelector("img")!;
  }

  it("loads the thumbnail lazily at a fixed size and the full image only when opened", async () => {
    const user = userEvent.setup();
    const { container } = renderWithIntl(
      <JobScanPhotoPreview
        src="https://example.com/ticket.jpg"
        thumbnailClassName="h-20 w-14"
        width={56}
        height={80}
      />,
      { locale: "en", workspace: false },
    );
    expect(thumbnail()).toHaveAttribute("loading", "lazy");
    expect(thumbnail()).toHaveAttribute("decoding", "async");
    expect(thumbnail()).toHaveAttribute("width", "56");
    expect(thumbnail()).toHaveAttribute("height", "80");
    expect(thumbnail()).not.toHaveAttribute("fetchpriority");
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(screen.queryByRole("img", { name: "Open photo" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open photo" }));
    expect(screen.getByRole("img", { name: "Open photo" })).toHaveAttribute(
      "src",
      "https://example.com/ticket.jpg",
    );
  });

  it("loads a list's first thumbnail at once with high priority", () => {
    renderWithIntl(
      <JobScanPhotoPreview
        src="https://example.com/ticket.jpg"
        thumbnailClassName="h-20 w-14"
        width={56}
        height={80}
        priority
      />,
      { locale: "en", workspace: false },
    );
    expect(thumbnail()).toHaveAttribute("loading", "eager");
    expect(thumbnail()).toHaveAttribute("fetchpriority", "high");
  });

  it("holds a placeholder until each link loads and reports a failed load", () => {
    const onError = vi.fn();
    const view = (src: string) => (
      <JobScanPhotoPreview
        src={src}
        onError={onError}
        thumbnailClassName="h-20 w-14"
        width={56}
        height={80}
      />
    );
    const { rerender } = renderWithIntl(view("https://example.com/a.jpg"), {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const image = thumbnail();
    const box = image.parentElement!;
    expect(image).toHaveClass("opacity-0");
    expect(box).toHaveClass("motion-safe:animate-pulse");
    fireEvent.load(image);
    expect(image).toHaveClass("opacity-100");
    expect(box).not.toHaveClass("motion-safe:animate-pulse");

    fireEvent.error(image);
    expect(onError).toHaveBeenCalledOnce();
    rerender(view("https://example.com/b.jpg"));
    expect(thumbnail()).toBe(image);
    expect(image).toHaveClass("opacity-0");
    fireEvent.load(image);
    expect(image).toHaveClass("opacity-100");
  });

  it("stops the placeholder and shows a broken-photo icon until a new link arrives", () => {
    const view = (src: string) => (
      <JobScanPhotoPreview
        src={src}
        thumbnailClassName="h-20 w-14"
        width={56}
        height={80}
      />
    );
    const { container, rerender } = renderWithIntl(
      view("https://example.com/a.jpg"),
      { locale: "en", workspace: false, preserveProviders: true },
    );
    const image = thumbnail();
    const box = image.parentElement!;
    const icon = () => container.querySelector('[data-slot="photo-failed"]');
    fireEvent.error(image);
    expect(box).not.toHaveClass("motion-safe:animate-pulse");
    expect(icon()).not.toBeNull();

    rerender(view("https://example.com/b.jpg"));
    expect(box).toHaveClass("motion-safe:animate-pulse");
    expect(icon()).toBeNull();
  });

  // A real ThumbHash for a small photo.
  const THUMBHASH = "1QcSHQRnh493V4dIh4eXh1h4kJUI";

  it("shows the small thumbnail, falls back to the full photo once, then reports the failure", async () => {
    const user = userEvent.setup();
    const onError = vi.fn();
    const { container } = renderWithIntl(
      <JobScanPhotoPreview
        src="https://r2.example/full"
        thumbSrc="https://r2.example/thumb"
        onError={onError}
        thumbnailClassName="h-20 w-14"
        width={56}
        height={80}
      />,
      { locale: "en", workspace: false },
    );
    const image = thumbnail();
    expect(image).toHaveAttribute("src", "https://r2.example/thumb");
    fireEvent.error(image);
    expect(image).toHaveAttribute("src", "https://r2.example/full");
    expect(onError).not.toHaveBeenCalled();
    expect(container.querySelector('[data-slot="photo-failed"]')).toBeNull();
    fireEvent.error(image);
    expect(onError).toHaveBeenCalledOnce();
    expect(
      container.querySelector('[data-slot="photo-failed"]'),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Open photo" }));
    expect(screen.getByRole("img", { name: "Open photo" })).toHaveAttribute(
      "src",
      "https://r2.example/full",
    );
  });

  it("opens the full photo in the dialog while the list shows the thumbnail", async () => {
    const user = userEvent.setup();
    renderWithIntl(
      <JobScanPhotoPreview
        src="https://r2.example/full"
        thumbSrc="https://r2.example/thumb"
        thumbnailClassName="h-20 w-14"
        width={56}
        height={80}
      />,
      { locale: "en", workspace: false },
    );
    const listImage = thumbnail();
    fireEvent.load(listImage);
    await user.click(screen.getByRole("button", { name: "Open photo" }));
    expect(screen.getByRole("img", { name: "Open photo" })).toHaveAttribute(
      "src",
      "https://r2.example/full",
    );
    expect(listImage).toHaveAttribute("src", "https://r2.example/thumb");
  });

  it("draws the ThumbHash as a still placeholder instead of the pulse", () => {
    renderWithIntl(
      <JobScanPhotoPreview
        src="https://r2.example/full"
        thumbSrc="https://r2.example/thumb"
        thumbhash={THUMBHASH}
        thumbnailClassName="h-20 w-14"
        width={56}
        height={80}
      />,
      { locale: "en", workspace: false },
    );
    const box = thumbnail().parentElement!;
    expect(box).not.toHaveClass("motion-safe:animate-pulse");
    expect(box.style.backgroundImage).toMatch(
      /^url\("?data:image\/png;base64,/,
    );
    fireEvent.error(thumbnail());
    fireEvent.error(thumbnail());
    // A broken photo shows only its icon.
    expect(box.style.backgroundImage).toBe("");
  });

  it("keeps the pulse for an unreadable ThumbHash", () => {
    renderWithIntl(
      <JobScanPhotoPreview
        src="https://r2.example/full"
        thumbhash="!!"
        thumbnailClassName="h-20 w-14"
        width={56}
        height={80}
      />,
      { locale: "en", workspace: false },
    );
    const box = thumbnail().parentElement!;
    expect(box).toHaveClass("motion-safe:animate-pulse");
    expect(box.style.backgroundImage).toBe("");
  });
});
