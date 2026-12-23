import { act, fireEvent, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "../../../tests/fixtures/intl-render";
import { CopyButton } from "./CopyButton";
import { Textarea } from "./textarea";

const writeText = vi.fn<(text: string) => Promise<void>>();

function Example({
  shownIn = "code",
  text = "https://example.test/hook",
}: {
  readonly shownIn?: "code" | "input" | "textarea";
  readonly text?: string;
}) {
  const code = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      {shownIn === "input" ? (
        <input ref={input} readOnly aria-label="ID" value="@line-id" />
      ) : shownIn === "textarea" ? (
        <Textarea ref={area} readOnly aria-label="ID" value="@line-id" />
      ) : (
        <code ref={code}>https://example.test/hook</code>
      )}
      <CopyButton
        text={text}
        label="Copy URL"
        source={{ code, input, textarea: area }[shownIn]}
      />
    </>
  );
}

/** A clipboard write that answers only when told to. */
function pendingWrite() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  writeText.mockImplementationOnce(
    () =>
      new Promise<void>((yes, no) => {
        resolve = yes;
        reject = no;
      }),
  );
  return {
    resolve: () => act(async () => resolve()),
    reject: () => act(async () => reject(new Error("denied"))),
  };
}

const press = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await act(async () => {});
};

describe("CopyButton", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    writeText.mockReset().mockResolvedValue();
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("copies, says so on the button and to a screen reader, then resets", async () => {
    renderWithIntl(<Example />, { locale: "en" });
    await press("Copy URL");
    expect(writeText).toHaveBeenCalledWith("https://example.test/hook");
    expect(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Copied");
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeVisible();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it.each([
    ["refuses", () => writeText.mockRejectedValue(new Error("denied"))],
    ["has no clipboard", () => vi.stubGlobal("navigator", {})],
  ])("selects the text when the browser %s", async (_, given) => {
    given();
    renderWithIntl(<Example />, { locale: "en" });
    await press("Copy URL");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Selected. Copy it by hand.",
    );
    expect(window.getSelection()?.toString()).toBe("https://example.test/hook");
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeVisible();
  });

  it.each(["input", "textarea"] as const)(
    "focuses and selects a field (%s)",
    async (shownIn) => {
      writeText.mockRejectedValue(new Error("denied"));
      renderWithIntl(<Example shownIn={shownIn} />, { locale: "en" });
      await press("Copy URL");
      const field = screen.getByRole<HTMLInputElement | HTMLTextAreaElement>(
        "textbox",
        { name: "ID" },
      );
      expect(field).toHaveFocus();
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, 8]);
    },
  );

  it("says it failed when the text cannot be selected either", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    const getSelection = vi
      .spyOn(window, "getSelection")
      .mockImplementation(() => {
        throw new Error("no selection");
      });
    renderWithIntl(<Example />, { locale: "en" });
    await press("Copy URL");
    expect(screen.getByRole("status")).not.toBeEmptyDOMElement();
    expect(screen.getByRole("status")).not.toHaveTextContent("Selected");
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeVisible();
    getSelection.mockRestore();
  });

  it("keeps Copied for two seconds from the last of two quick presses", async () => {
    const first = pendingWrite();
    const second = pendingWrite();
    renderWithIntl(<Example />, { locale: "en" });
    await press("Copy URL");
    await press("Copy URL");
    await second.resolve();
    expect(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    act(() => void vi.advanceTimersByTime(1500));
    // The first press answers late: it neither restarts nor ends the notice.
    await first.reject();
    expect(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(vi.getTimerCount()).toBe(1);
    act(() => void vi.advanceTimersByTime(500));
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeVisible();
  });

  it("restarts the two seconds when pressed again", async () => {
    renderWithIntl(<Example />, { locale: "en" });
    await press("Copy URL");
    act(() => void vi.advanceTimersByTime(1500));
    await press("Copied");
    act(() => void vi.advanceTimersByTime(1500));
    expect(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    act(() => void vi.advanceTimersByTime(500));
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeVisible();
  });

  it("leaves no timer and selects nothing when it unmounts while copying", async () => {
    const write = pendingWrite();
    const { unmount } = renderWithIntl(<Example />, { locale: "en" });
    await press("Copy URL");
    unmount();
    await write.resolve();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts over when the text changes", async () => {
    const { rerender } = renderWithIntl(<Example />, {
      locale: "en",
      preserveProviders: true,
    });
    await press("Copy URL");
    expect(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    rerender(<Example text="https://example.test/other" />);
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeVisible();
    expect(vi.getTimerCount()).toBe(0);
    // A press for the old text does not answer for the new one.
    const write = pendingWrite();
    await press("Copy URL");
    rerender(<Example />);
    await write.resolve();
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeVisible();
  });
});
