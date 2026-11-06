import { useRef, useState } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { BarcodeCropControls, BarcodeCropOverlay } from "./BarcodeCropControls";

function CropFixture({ disabled = false }: { disabled?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const [crop, setCrop] = useState({
    x: 0.1,
    y: 0.25,
    width: 0.8,
    height: 0.5,
  });
  return (
    <div ref={frame}>
      <BarcodeCropOverlay
        frame={frame}
        crop={crop}
        onChange={setCrop}
        disabled={disabled}
      />
      <BarcodeCropControls crop={crop} onChange={setCrop} disabled={disabled} />
    </div>
  );
}
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 200, 100),
  );
});
afterEach(() => vi.restoreAllMocks());
function pointer(element: HTMLElement, type: string, x: number, y: number) {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  fireEvent(element, event);
}
it("moving the crop clamps to the image without changing its size and stops on pointer release", () => {
  renderWithIntl(<CropFixture />, { locale: "en" });
  const move = screen.getByRole("button", { name: /Move crop/ });
  pointer(move, "pointerdown", 20, 25);
  pointer(move, "pointermove", 600, 600);
  expect(screen.getByRole("slider", { name: /Left/ })).toHaveValue("20");
  expect(screen.getByRole("slider", { name: /Top/ })).toHaveValue("50");
  expect(screen.getByRole("slider", { name: /Width/ })).toHaveValue("80");
  expect(screen.getByRole("slider", { name: /Height/ })).toHaveValue("50");
  pointer(move, "pointerup", 600, 600);
  pointer(move, "pointermove", -600, -600);
  expect(screen.getByRole("slider", { name: /Left/ })).toHaveValue("20");
});
it("resizing retains the five-percent minimum and pointer cancellation ends the adjustment", () => {
  renderWithIntl(<CropFixture />, { locale: "en" });
  const resize = screen.getByRole("button", { name: /Resize crop/ });
  pointer(resize, "pointerdown", 180, 75);
  pointer(resize, "pointermove", -200, -200);
  expect(screen.getByRole("slider", { name: /Width/ })).toHaveValue("5");
  expect(screen.getByRole("slider", { name: /Height/ })).toHaveValue("5");
  pointer(resize, "pointercancel", -200, -200);
  pointer(resize, "pointermove", 600, 600);
  expect(screen.getByRole("slider", { name: /Width/ })).toHaveValue("5");
});
it("keyboard handles and sliders edit the same normalized crop while disabled controls stay unchanged", () => {
  const view = renderWithIntl(<CropFixture />, {
    locale: "en",
    preserveProviders: true,
  });
  fireEvent.keyDown(screen.getByRole("button", { name: /Move crop/ }), {
    key: "ArrowRight",
  });
  fireEvent.keyDown(screen.getByRole("button", { name: /Resize crop/ }), {
    key: "ArrowDown",
  });
  expect(screen.getByRole("slider", { name: /Left/ })).toHaveValue("11");
  expect(screen.getByRole("slider", { name: /Height/ })).toHaveValue("51");
  view.rerender(<CropFixture disabled />);
  const move = screen.getByRole("button", { name: /Move crop/ });
  expect(move).toBeDisabled();
  pointer(move, "pointerdown", 20, 25);
  pointer(move, "pointermove", 60, 60);
  fireEvent.keyDown(move, { key: "ArrowRight" });
  expect(screen.getByRole("slider", { name: /Left/ })).toHaveValue("11");
});
